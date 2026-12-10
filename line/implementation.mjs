// The end of an implementation: the gate, then the diff against what the task declared and against its
// threshold. A diff beyond either waits for a person, whose answer ends the phase.

import { needsApproval, pastReworks } from "./chain-rules.mjs";
import { LINE_FOLDER_PATHS, matchFloor } from "./floor.mjs";
import { exitGate, maxHolds } from "./gates.mjs";
import { Refusal } from "./git.mjs";
import { isLiteral, matchesAny } from "./globs.mjs";
import { readRuleSources } from "./sources.mjs";
import { findTask, readTask, recordEvents } from "./tasks.mjs";
import { headOf, requireWorkspace, uncommittedIn } from "./workspace.mjs";

const PHASE = "implementation";
// A decision's file is named after its ID; another file of the register is a path like any other.
const DECISIONS = /^filierai\/decisions\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.md$/;

const rank = (line, threshold) => line.config.thresholds.indexOf(threshold);
const union = (one, other) => [...new Set([...one, ...other])];

/**
 * What a diff touches that the task did not declare.
 *
 * - A path: a changed file that no declared glob matches and no declared folder holds.
 * - A pattern: one in force whose canonical file the diff changes.
 * - A decision: one whose file in the register the diff changes.
 *
 * @param {object} declares - The task's declarations.
 * @param {string[]} paths - The files the diff changes.
 * @param {object} sources - From `readRuleSources`.
 * @returns {{ decisions: string[], canonical: string[], paths: string[] }}
 */
export function beyondDeclarations(declares, paths, sources) {
  const folders = declares.paths.filter(isLiteral);
  const declared = (file) => matchesAny(file, declares.paths) || folders.some((folder) => file.startsWith(`${folder}/`));
  const patterns = [...sources.patterns].filter(([, pattern]) => pattern.status !== "retired" && pattern.files.some((file) => paths.includes(file)));
  const decisions = paths.map((file) => DECISIONS.exec(file)?.[1]).filter(Boolean);
  return {
    decisions: decisions.filter((id) => !declares.decisions.includes(id)),
    canonical: patterns.map(([reference]) => reference).filter((reference) => !declares.canonical.includes(reference)),
    paths: paths.filter((file) => !declared(file)),
  };
}

const isBeyond = (beyond) => beyond.decisions.length + beyond.canonical.length + beyond.paths.length > 0;

/**
 * Ends a task's implementation: runs the gate, and when it passes compares the diff with the task's threshold and
 * declarations.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} id - The task.
 * @param {{ check?: Function, now?: () => Date }} [options] - `check`: the project's check, as in `exitGate`.
 * @returns {object} What `exitGate` returns, with `ended`: whether the phase ended, and `waits`: `raise`,
 *   `declarations` or `checks` when the phase stays open for a person's answer, else null.
 * @throws {Refusal} When the task is not in implementation, or waits for an answer.
 */
export function endImplementation(line, id, options = {}) {
  const { state } = readTask(line, id);
  if (state.phase !== PHASE) throw new Refusal(state.phase ? `${id} is in ${state.phase}, not in ${PHASE}` : `${id} is in no phase`);
  if (state.reassessmentOpen || state.approvalOpen) throw new Refusal(`${id} waits for a person's answer: its ${PHASE} ends with it`);
  if (needsApproval(line, state, PHASE) && !state.phaseApproved) {
    throw new Refusal(`a person approves the ${PHASE} of ${id} before it ends: run request ${id} phase`);
  }
  const sources = readRuleSources(line);
  const result = exitGate(line, id, { ...options, actor: "tool", then: (now, gate, diff) => afterGate(line, now, gate, diff, sources) });
  if (result.gate.outcome === "waits") return { ...askAboutChecks(line, id, result, options), ended: false, waits: "checks" };
  const types = result.events.map((event) => event.type);
  const waits = types.includes("reassessment-proposed") ? "raise" : types.includes("approval-requested") ? "declarations" : null;
  return { ...result, ended: types.includes("phase-ended"), waits };
}

function afterGate(line, state, gate, diff, sources) {
  const at = { phase: PHASE, round: state.round };
  if (gate.outcome === "held") {
    const limit = maxHolds(line);
    if (gate.holds <= limit) return [];
    const reason = `the gate held ${gate.holds} times, more than the ${limit} the line allows`;
    return [
      { type: "phase-ended", actor: "tool", ...at, outcome: "failed", reason },
      { type: "escalated", actor: "tool", round: state.round, reason, data: { limit: "max-holds" } },
    ];
  }

  const passed = { type: "phase-ended", actor: "supervisor", ...at, outcome: "passed" };
  const { floor, rules } = matchFloor(line.config, { paths: diff.paths, size: diff.size }, sources);
  const beyond = beyondDeclarations(state.declares, diff.paths, sources);
  const above = rank(line, floor) > rank(line, state.confirmed.threshold);
  if (!above && !isBeyond(beyond)) return [passed];

  const what = [
    ...(above ? [`its floor is ${floor} (${rules.join(", ")}), above the threshold ${state.confirmed.threshold}`] : []),
    ...(isBeyond(beyond) ? [`it touches what the task did not declare: ${[...beyond.decisions, ...beyond.canonical, ...beyond.paths].join(", ")}`] : []),
  ];
  const undeclared = { type: "undeclared-diff", actor: "tool", ...at, reason: `the diff is beyond the task: ${what.join("; ")}`, data: { ...beyond, floor, rules } };
  if (above) {
    const raise = { from: state.confirmed.threshold, to: floor, trigger: "undeclared-diff" };
    return [undeclared, { type: "reassessment-proposed", actor: "tool", ...at, reason: `the diff matches ${rules.join(", ")}`, data: raise }];
  }
  // Without locks on what tasks declare, a diff beyond the declarations is only recorded.
  if (line.config.conflict_strategy.mode !== "decision-locks") return [undeclared, passed];
  return [undeclared, { type: "approval-requested", actor: "tool", ...at, data: { subject: "declarations" } }];
}

/**
 * Asks a person to read the checks a task adds, rewrites or removes. The phase stays open; once they are approved,
 * the gate runs again and runs them as the task wrote them.
 */
function askAboutChecks(line, id, result, options) {
  const { gate, diff } = result;
  const { map, added, changed, removed } = gate.change;
  const path = requireWorkspace(line, findTask(line.work, id));
  const { state: before } = readTask(line, id);
  const recorded = recordEvents(
    line,
    id,
    (state) => {
      if (state.phase !== PHASE || state.round !== before.round || state.approvalOpen || state.reassessmentOpen || headOf(path) !== diff.head) {
        throw new Refusal(`${id} moved while its checks map was read: run the command again`);
      }
      const data = { subject: "checks", map, added, changed, removed };
      return [{ type: "approval-requested", actor: "tool", phase: PHASE, round: state.round, data }];
    },
    options,
  );
  return { ...recorded, gate, diff };
}

/**
 * A person's answer to the request about the checks a task adds, rewrites or removes. Approved, the gate runs them
 * next, as the task wrote them; rejected, the phase fails and the next implementation takes them out.
 */
export function checksAnswer(line, state, id, { actor, approve, reason }) {
  if (state.approvalOpen !== "checks") throw new Refusal(`${id} has no request about its checks map waiting for an answer`);
  const approval = {
    type: "approval",
    actor,
    phase: PHASE,
    round: state.round,
    outcome: approve ? "approved" : "rejected",
    ...(reason ? { reason } : {}),
    data: { subject: "checks" },
  };
  if (approve) return [approval];
  const failed = { type: "phase-ended", actor: "tool", phase: PHASE, round: state.round, outcome: "failed", reason: `the checks the task changes were rejected: ${reason}` };
  return [approval, failed, ...pastReworks(line, state, PHASE)];
}

/**
 * What follows a person's answer about a diff that was beyond the task: the answer ends the implementation.
 * Approved, the task declares what the diff touched and the phase passes; rejected, the phase fails and the next
 * implementation takes out of the diff what was not accepted.
 *
 * @param {object} line
 * @param {object} state - The task's state before the answer.
 * @param {boolean} approve
 * @param {string} [reason] - The person's reason, with a rejection.
 * @returns {object[]} The events after the answer's own.
 */
export function answerAboutDiff(line, state, id, approve, reason) {
  const at = { phase: PHASE, round: state.round };
  if (!approve) {
    const failed = { type: "phase-ended", actor: "tool", ...at, outcome: "failed", reason: `the diff beyond the task was rejected: ${reason}` };
    return [failed, ...pastReworks(line, state, PHASE)];
  }
  requireUnmoved(line, state, id);
  const { declares, undeclared: beyond } = state;
  const paths = union(declares.paths, beyond.paths);
  const data = {
    decisions: union(declares.decisions, beyond.decisions),
    canonical: union(declares.canonical, beyond.canonical),
    paths,
    size: declares.size,
    ...(declares.changes_line || beyond.paths.some((file) => matchesAny(file, LINE_FOLDER_PATHS)) ? { changes_line: true } : {}),
  };
  const declared = isBeyond(beyond) ? [{ type: "declared", actor: "tool", ...at, reason: "a person accepted what the diff touches", data }] : [];
  return [...declared, { type: "phase-ended", actor: "tool", ...at, outcome: "passed" }];
}

/**
 * An approval ends the phase on the diff the gate passed and the person was asked about: the branch must still be
 * at that commit, with nothing uncommitted.
 */
function requireUnmoved(line, state, id) {
  const path = requireWorkspace(line, findTask(line.work, id));
  const back = `bring the branch back to ${state.exitHead?.slice(0, 12)}, or reject the diff: the next implementation ends through its gate again`;
  if (!state.exitGatePassed || headOf(path) !== state.exitHead) throw new Refusal(`the branch of ${id} moved after its gate passed: ${back}`);
  const uncommitted = uncommittedIn(path);
  if (uncommitted.length > 0) throw new Refusal(`the worktree of ${id} holds work that is not committed (${uncommitted.slice(0, 5).join(", ")}): ${back}`);
}

/** A person's answer to the request about the declarations a diff went beyond. */
export function declarationsAnswer(line, state, id, { actor, approve, reason }) {
  if (state.approvalOpen !== "declarations") throw new Refusal(`${id} has no request about its declarations waiting for an answer`);
  const approval = {
    type: "approval",
    actor,
    phase: PHASE,
    round: state.round,
    outcome: approve ? "approved" : "rejected",
    ...(reason ? { reason } : {}),
    data: { subject: "declarations" },
  };
  return [approval, ...answerAboutDiff(line, state, id, approve, reason)];
}
