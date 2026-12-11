// The chain: a task goes from one phase to the next, waits for a person where its treatment says so, and goes back
// after a failure. The rules are "Rules on the path of a task" in docs/design/line-formats.md; each exported
// function but `nextStep` is one command of the tool. The gates, the review and the merge have their own modules.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSpec } from "./documents.mjs";
import { Refusal, git, tryGit, GitError } from "./git.mjs";
import { personActing } from "./intake.mjs";
import { escalation, needsApproval, treatmentOf, where } from "./chain-rules.mjs";
import { answerAboutDiff, checksAnswer, declarationsAnswer, endImplementation } from "./implementation.mjs";
import { NEW_ROUND_CAUSES, nextInChain } from "./log.mjs";
import { publish, pullRequestAnswer } from "./merge.mjs";
import { statusOf } from "./projection.mjs";
import { stillToAnswer } from "./review.mjs";
import { readRuleSources } from "./sources.mjs";
import { findTask, listTasks, readTask, readTasksOnLine, recordEvents, storeDocument } from "./tasks.mjs";
import { ensureWorkspace, workspaceOf } from "./workspace.mjs";
import { DEFAULT_MODEL, PHASES } from "./vocabulary.mjs";

const SPEC_FILE = "spec.md";
const EVENTS_FILE = "events.yml";
const STATION_OF = { analysis: "analysis", specification: "specification", implementation: "implementation", review: "reviewer" };
// Phases that end through a command of their own.
const ENDED_BY = { review: "verdict", merge: "merge" };


/**
 * The phase a task starts next, and why.
 *
 * @param {object} state - The task's state, from `replay`.
 * @returns {{ phase: string, cause: string, round: number, reason?: string } | null} Null when the chain is done.
 */
export function upcoming(state) {
  const failed = state.lastEnded?.outcome === "failed" ? state.lastEnded.phase : null;
  const after = (phase, cause, reason) => ({
    phase,
    cause,
    round: NEW_ROUND_CAUSES.includes(cause) ? state.round + 1 : state.round,
    ...(reason ? { reason } : {}),
  });
  if (failed === null) {
    const phase = nextInChain(state);
    return phase ? after(phase, "chain") : null;
  }
  const failure = `${failed} failed in round ${state.round}`;
  const { rejected } = state.lastEnded;
  // A person who rejects the pull request asks for a rework; any other failed merge is a conflict.
  if (failed === "merge") return rejected ? after("implementation", "rework", "the pull request was rejected") : after("implementation", "merge-conflict", failure);
  if (failed === "review" || failed === "human-review") return after("implementation", "rework", failure);
  if (failed !== "implementation" || rejected === "phase") return after(failed, "rejected-approval", `the approval of ${failed} was rejected`);
  // A person rejected what the implementation asked, and it takes that out; otherwise a criterion could not
  // stand, and the specification is written again.
  return rejected ? after("implementation", "rework", failure) : after("specification", "spec-change", "a criterion must change");
}

/**
 * Says what a task needs now. It decides nothing and records nothing.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {object} state - The task's state.
 * @param {string} id - The task's ID, for the commands it suggests.
 * @returns {{ status: string, waits_for: "nobody" | "person" | "supervisor", action: string, command?: string,
 *   phase?: string, cause?: string, station?: string, model?: string }} `waits_for` says who moves next; `command`
 *   is the tool's command that moves the task, where there is one; `model` is the model the station runs on.
 */
export function nextStep(line, state, id) {
  const status = statusOf(state);
  const step = (waits_for, action, rest = {}) => ({ status, waits_for, action, ...rest });
  if (state.closed || state.abandoned) return step("nobody", `the task is ${status}`);
  if (state.escalated) return step("person", "a person restarts the task or abandons it", { command: `restart ${id} <phase> | abandon ${id}` });
  if (state.reassessmentOpen) {
    return step("person", `a person answers the proposed raise to ${state.reassessmentOpen.to}`, { command: `answer ${id} raise` });
  }
  if (state.approvalOpen === "pull-request") {
    // The approval may be on the platform, where only merge reads it.
    if (treatmentOf(line, state).merge === "pull-request-codeowners") {
      return step("person", "the code owners approve the pull request on the platform; answer only rejects it", { command: `merge ${id}` });
    }
    return step("person", "a person approves the pull request, on the platform or with answer", { command: `merge ${id} | answer ${id} pull-request` });
  }
  if (state.approvalOpen === "checks") {
    const { added, changed, removed } = state.checksChanged ?? { added: [], changed: [], removed: [] };
    const which = [["adds", added], ["rewrites", changed], ["removes", removed]].filter(([, ids]) => ids.length > 0).map(([verb, ids]) => `${verb} ${ids.join(", ")}`);
    const show = `filierai project checks --base ${line.integrationRef} --root <worktree>`;
    return step("person", `a person reads the checks the task ${which.join("; ")} in filierai/checks.md (${show} prints them), and answers`, { command: `answer ${id} checks` });
  }
  if (state.approvalOpen) return step("person", `a person answers the request about the ${state.approvalOpen}`, { command: `answer ${id} ${state.approvalOpen}` });
  if (!state.chainStarted) {
    if (!state.declares) return step("supervisor", "the intake station drafts the plan", { ...stationOf(line, "intake"), command: `declare ${id} <plan file>` });
    if (!state.proposal || state.proposalStale) {
      return step("supervisor", "the intake station proposes a threshold", { ...stationOf(line, "intake"), command: `propose ${id} <threshold>` });
    }
    if (state.proposalOpen) return step("person", `a person confirms the threshold ${state.proposal.proposed}`, { command: `confirm ${id}` });
  }
  if (state.phase) return runningStep(line, state, id, step);

  const next = upcoming(state);
  if (!next) return step("nobody", "the chain has no phase left");
  const held = state.blocked ? " when what holds it has ended" : "";
  return step("supervisor", `start ${next.phase}${held}`, { command: `start ${id} ${next.phase}`, phase: next.phase, cause: next.cause });
}

// A station, with the model line.md gives it: the supervisor starts its subagent on that model.
const stationOf = (line, station) => ({ station, model: line.config.models?.[station] ?? DEFAULT_MODEL });

function runningStep(line, state, id, step) {
  const { phase } = state;
  const rest = { phase, ...(STATION_OF[phase] ? stationOf(line, STATION_OF[phase]) : {}) };
  if (phase === "review") {
    const waiting = stillToAnswer(line, state);
    // The tool answers first: its checks also say which domain reviewers the diff asks for. Where the treatment
    // has no checks reviewer, only the tool's run tells whether the domain reviewers are its own to answer for.
    const hasChecks = treatmentOf(line, state).reviewers.includes("checks");
    const tools = waiting.includes("checks") || (!hasChecks && waiting.includes("domain"));
    const command = tools ? `checks ${id}` : `verdict ${id} <verdict file>`;
    const then = tools && !waiting.includes("checks") ? "; when checks has named the domain reviewers, verdict takes their file" : "";
    const later = treatmentOf(line, state).reviewers.includes("area-owner") && !waiting.includes("area-owner") && !state.verdicts.has("area-owner")
      ? "; the area's owner once they have passed"
      : "";
    if (waiting.length === 1 && waiting[0] === "area-owner") {
      return step("person", "every automatic reviewer passed: the owner of the task's area reviews it", { ...rest, reviewers: waiting, command: `verdict ${id} <verdict file> --role <role>` });
    }
    return step("supervisor", `the reviewers still to answer: ${waiting.join(", ")}${later}${then}`, { ...rest, reviewers: waiting, command });
  }
  // The checks a person read run now: the gate runs again, and the station has nothing to do before it.
  if (phase === "implementation" && state.checksToRun) {
    return step("supervisor", "a person read the checks the task changes: the gate runs them", { phase, command: `end ${id} ${phase}` });
  }
  if (ENDED_BY[phase]) return step("supervisor", `the ${phase} goes on`, { ...rest, command: `${ENDED_BY[phase]} ${id}` });
  if (needsApproval(line, state, phase) && !state.phaseApproved) {
    const work = STATION_OF[phase] ? `the ${phase} station works, then ` : "";
    return step("supervisor", `${work}a person is asked to approve the ${phase}`, { ...rest, command: `request ${id} phase` });
  }
  return step("supervisor", `the ${phase} station works, then the phase ends`, { ...rest, command: `end ${id} ${phase}` });
}

/** `next`: reads a task and says what it needs. */
export function next(line, id) {
  const { state, header, task } = readTask(line, id);
  const worktree = state.phase === "implementation" ? { worktree: workspaceOf(line, task) } : {};
  return { id, title: header.title, ...nextStep(line, state, id), ...worktree };
}

/**
 * Starts the task's next phase, or records what holds it: a task it depends on, a decision that is not
 * confirmed, or the limit of tasks at work.
 *
 * @param {object} line
 * @param {string} id - The task.
 * @param {string} [phase] - The phase the supervisor means to start; it must be the next one.
 * @param {{ now?: () => Date }} [options]
 * @returns {object} What `recordEvents` returns, with `started` and, when the task is held, `held`: the cause
 *   and what holds it.
 */
export function start(line, id, phase, options) {
  const restored = restoreWorkspace(line, id);
  if (restored) return restored;
  let held = null;
  let sources = null;
  const result = recordEvents(
    line,
    id,
    (state, task, work) => {
      if (state.phase) throw new Refusal(`${id} is in ${state.phase}: the phase ends first`);
      refuseWhileWaiting(state, id);
      if (!state.confirmed || state.chain.length === 0) throw new Refusal(`${id} has no confirmed threshold yet: its chain is not set`);
      const next = upcoming(state);
      if (!next) throw new Refusal(`${id} has no phase left to start`);
      if (phase && phase !== next.phase) throw new Refusal(`the next phase of ${id} is ${next.phase}, not ${phase}`);

      const treatment = treatmentOf(line, state);
      if (treatment.requires_decision && next.phase === "implementation") sources ??= readRuleSources(line);
      held = holdOn(line, state, task, work, next, sources);
      if (held) {
        const same = state.blocked && sameMembers(state.blocked, held.by);
        if (same) return [];
        const blocked = { type: "blocked", actor: "tool", ...where(state), reason: held.reason, data: { cause: held.cause, by: held.by } };
        return state.blocked ? [{ type: "unblocked", actor: "tool", ...where(state) }, blocked] : [blocked];
      }
      const started = {
        type: "phase-started",
        actor: "supervisor",
        phase: next.phase,
        round: next.round,
        ...(next.reason ? { reason: next.reason } : {}),
        data: { cause: next.cause },
      };
      return state.blocked ? [{ type: "unblocked", actor: "tool", ...where(state) }, started] : [started];
    },
    options,
  );
  const started = held === null;
  const begins = result.events.some((event) => event.type === "phase-started" && event.phase === "implementation");
  // The phase is recorded first: when the worktree cannot be created, running start again puts it back.
  return { ...result, started, held, ...(begins ? { workspace: ensureWorkspace(line, findTask(line.work, id)) } : {}) };
}

/** For a task in implementation whose worktree is gone: puts it back, and records nothing. */
function restoreWorkspace(line, id) {
  const { state, header, task } = readTask(line, id);
  if (state.phase !== "implementation") return null;
  const workspace = ensureWorkspace(line, task);
  if (!workspace.created) return null;
  return { id, events: [], header, commit: null, notes: [], started: false, held: null, workspace };
}

/** A task that waits for a person starts nothing, and records no hold either. */
function refuseWhileWaiting(state, id) {
  const waits = [
    [state.escalated, `is escalated: a person restarts it with restart ${id} <phase>, or abandons it`],
    [state.reassessmentOpen, "has a proposed raise that waits for a person's answer"],
    [state.approvalOpen, "has a request that waits for a person's answer"],
    [[...state.suspended.values()].includes("task"), "is suspended by a divergence"],
  ];
  const wait = waits.find(([holds]) => holds);
  if (wait) throw new Refusal(`${id} ${wait[1]}`);
}

const sameMembers = (one, other) => one.length === other.length && one.every((member) => other.includes(member));

/** What holds a task that is about to start a phase, or null. */
function holdOn(line, state, task, work, next, sources) {
  if (!state.chainStarted) {
    const left = new Map(
      listTasks(work)
        .filter((other) => other.archived)
        .map((other) => [other.id, readTask(line, other.id, work).header.status]),
    );
    const needed = state.entered.depends_on ?? [];
    const abandoned = needed.filter((other) => left.get(other) === "abandoned");
    if (abandoned.length > 0) {
      throw new Refusal(`${task.id} depends on ${abandoned.join(", ")}, abandoned: a person abandons ${task.id}, or enters it again without that dependency`);
    }
    const open = needed.filter((other) => left.get(other) !== "closed");
    if (open.length > 0) return { cause: "depends-on", by: open, reason: `${open.join(", ")} must be on the integration branch first` };
  }
  if (next.phase !== "implementation") return null;

  if (sources) {
    const unconfirmed = (state.declares?.decisions ?? []).filter((decision) => sources.decisions.get(decision)?.status !== "confirmed");
    if (unconfirmed.length > 0) return { cause: "decision", by: unconfirmed, reason: `${unconfirmed.join(", ")} must be confirmed before implementation starts` };
  }
  const atWork = readTasksOnLine(line, work).filter((other) => other.task.id !== task.id && other.state.atWork);
  if (atWork.length >= line.config.max_parallel) {
    const who = atWork.map((other) => other.task.id).join(", ");
    return { cause: "capacity", by: [], reason: `${who} is between its implementation and a passed review, and the line runs ${line.config.max_parallel} at a time` };
  }
  return null;
}

/**
 * Ends the running phase of a task.
 *
 * @param {object} line
 * @param {string} id - The task.
 * @param {string} phase - The phase the supervisor means to end; it must be the running one.
 * @param {{ specChange?: boolean, reason?: string, now?: () => Date }} [options] - `specChange`: the
 *   implementation ends `failed` because a criterion cannot stand as written, with the reason.
 */
export function end(line, id, phase, { specChange = false, reason, ...options } = {}) {
  // An implementation ends through its gate and the comparison of its diff, unless a criterion must change.
  if (phase === "implementation" && !specChange) return published(line, options.platform, id, endImplementation(line, id, options));
  return recordEvents(
    line,
    id,
    (state, task) => {
      if (state.phase !== phase) throw new Refusal(state.phase ? `${id} is in ${state.phase}, not in ${phase ?? "the phase to end"}` : `${id} is in no phase`);
      if (ENDED_BY[phase]) throw new Refusal(`the ${phase} phase ends through the ${ENDED_BY[phase]} command`);
      const ended = { type: "phase-ended", actor: "supervisor", phase, round: state.round };
      if (specChange) {
        if (phase !== "implementation") throw new Refusal("only implementation ends because a criterion must change");
        if (!reason) throw new Refusal("say which criterion must change, and why, with --reason");
        return [{ ...ended, outcome: "failed", reason: `a criterion must change: ${reason}` }];
      }
      if (needsApproval(line, state, phase) && !state.phaseApproved) {
        throw new Refusal(`a person approves the ${phase} of ${id} before it ends: run request ${id} phase`);
      }
      if (phase === "specification") requireSpec(line, task, id);
      return [{ ...ended, outcome: "passed" }];
    },
    options,
  );
}

function requireSpec(line, task, id) {
  const handIt = `hand the tool the file with store ${id} spec <file>`;
  try {
    storedSpec(task, id);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Refusal(`${id} has no specification yet: ${handIt}`);
  }
  // A specification that starts again is written again: the one of the run before does not end this one.
  const lastCommit = (...search) => git(line.work, ["log", "-1", "--format=%H", ...search]).trim();
  const started = lastCommit("-G", "^ *type: phase-started$", "--", `${task.folder}/${EVENTS_FILE}`);
  const stored = lastCommit("--", `${task.folder}/${SPEC_FILE}`);
  const since = started !== stored && tryGit(line.work, ["merge-base", "--is-ancestor", started, stored]).ok;
  if (!since) throw new Refusal(`the specification of ${id} has not changed since the phase started again: ${handIt}`);
}

function storedSpec(task, id) {
  const spec = parseSpec(readFileSync(join(task.dir, SPEC_FILE), "utf8"), `${task.folder}/${SPEC_FILE}`);
  if (spec.task !== id) throw new Refusal(`${task.folder}/${SPEC_FILE} is of ${spec.task}`);
  return spec;
}

/**
 * Stores a task's specification after validating its criteria.
 *
 * @param {object} line
 * @param {string} id - The task.
 * @param {string} kind - What is stored; `spec` is the only kind.
 * @param {string} text - The content of the file the specification station handed over.
 */
export function store(line, id, kind, text) {
  if (kind !== "spec") throw new Refusal(`"${kind ?? ""}" is not something the tool stores: store ${id} spec <file>`);
  const spec = parseSpec(text, SPEC_FILE);
  if (spec.task !== id) throw new Refusal(`the specification is of ${spec.task}, not of ${id}`);
  const stored = storeDocument(line, id, SPEC_FILE, text, (state) => {
    if (state.phase !== "specification") throw new Refusal(`a specification is stored while ${id} is in the specification phase`);
    if (state.approvalOpen) throw new Refusal(`the specification of ${id} waits for a person's answer: it does not change meanwhile`);
    if (state.phaseApproved) throw new Refusal(`the specification of ${id} is approved: a change goes back through a new specification phase`);
  });
  return { id, criteria: spec.criteria.length, ...stored };
}

/**
 * Asks a person to approve the running phase.
 *
 * @param {object} line
 * @param {string} id - The task.
 * @param {string} subject - What is asked about; `phase` is the only subject the supervisor asks about itself.
 */
export function request(line, id, subject, options) {
  if (subject !== "phase") throw new Refusal(`"${subject ?? ""}" is not something the supervisor asks about: request ${id} phase`);
  return recordEvents(
    line,
    id,
    (state) => {
      if (!state.phase) throw new Refusal(`${id} is in no phase`);
      if (ENDED_BY[state.phase] || !needsApproval(line, state, state.phase)) {
        throw new Refusal(`the ${state.phase} of ${id} does not take a person's approval`);
      }
      if (state.phaseApproved) throw new Refusal(`the ${state.phase} of ${id} is already approved`);
      return [{ type: "approval-requested", actor: "supervisor", ...where(state), data: { subject } }];
    },
    options,
  );
}

/**
 * Records a person's answer: to a request about the running phase, or to a proposed raise of the threshold.
 *
 * @param {object} line
 * @param {import("./platform.mjs").Platform} platform
 * @param {string} id - The task.
 * @param {string} subject - `phase` or `raise`.
 * @param {{ approve: boolean, role: string, reason?: string, now?: () => Date }} answer - `reason`: required with a
 *   rejection.
 */
export function answer(line, platform, id, subject, { approve, role, reason, ...options }) {
  const actor = personActing(line, platform, role);
  if (typeof approve !== "boolean") throw new Refusal("say what the answer is: --approve or --reject");
  if (!approve && !reason) throw new Refusal("a rejection says why: --reason <text>");
  const forPullRequest = (given, state, task, choice) => pullRequestAnswer(given, platform, state, task, choice);
  const answers = { phase: phaseAnswer, raise: raiseAnswer, declarations: declarationsAnswer, checks: checksAnswer, "pull-request": forPullRequest };
  if (!Object.hasOwn(answers, subject)) throw new Refusal(`"${subject ?? ""}" is not something a person answers here: phase, raise, declarations, checks or pull-request`);
  const result = recordEvents(line, id, (state) => answers[subject](line, state, id, { actor, approve, reason }), options);
  return published(line, platform, id, result);
}

function phaseAnswer(line, state, id, { actor, approve, reason }) {
  if (state.approvalOpen !== "phase") throw new Refusal(`${id} has no request about its phase waiting for an answer`);
  const approval = {
    type: "approval",
    actor,
    ...where(state),
    outcome: approve ? "approved" : "rejected",
    ...(reason ? { reason } : {}),
    data: { subject: "phase" },
  };
  if (approve) return [approval];
  const ended = { type: "phase-ended", actor: "tool", ...where(state), outcome: "failed", reason: `the approval was rejected: ${reason}` };
  return [approval, ended, ...escalation(line, state, state.phase)];
}

function raiseAnswer(line, state, id, { actor, approve, reason }) {
  const raise = state.reassessmentOpen;
  if (!raise) throw new Refusal(`${id} has no proposed raise waiting for an answer`);
  const reassessed = {
    type: "threshold-reassessed",
    actor,
    ...where(state),
    outcome: approve ? "approved" : "rejected",
    ...(reason ? { reason } : {}),
    data: { threshold: approve ? raise.to : raise.from },
  };
  // The answer to a raise that a diff asked for ends the implementation that waited for it.
  const ends = raise.trigger === "undeclared-diff" ? answerAboutDiff(line, state, id, approve, reason) : [];
  if (!approve) return [reassessed, ...ends];

  // The chain only grows: the phases of the new treatment are added to those the task already has.
  const added = line.config.treatments[raise.to].chain.filter((phase) => !state.chain.includes(phase));
  const chain = PHASES.filter((phase) => state.chain.includes(phase) || added.includes(phase));
  // A phase the raise adds is skipped only when the task has run a later one: a task between two phases still
  // goes through what comes after the last it ended.
  const here = PHASES.indexOf(state.phase ?? state.lastEnded?.phase ?? PHASES[0]);
  const passedBy = added.filter((phase) => PHASES.indexOf(phase) < here);
  return [
    reassessed,
    { type: "chain-changed", actor: "tool", ...where(state), reason: `treatment of threshold ${raise.to}`, data: { chain } },
    ...passedBy.map((phase) => ({
      type: "phase-ended",
      actor: "tool",
      phase,
      round: state.round,
      outcome: "skipped",
      reason: `added by the raise to ${raise.to} when the task was already past it`,
    })),
    ...ends,
  ];
}

/**
 * After a call that let an implementation pass: pushes the task's branch and opens its draft pull request, where
 * reviewers and people read the change. The merge phase does it again, so a failure here is only a note.
 */
function published(line, platform, id, result) {
  const passed = result.events.some((event) => event.type === "phase-ended" && event.phase === "implementation" && event.outcome === "passed");
  if (!passed || !platform) return result;
  try {
    return { ...result, pullRequest: publish(line, platform, id) };
  } catch (error) {
    if (!error?.expected && !(error instanceof GitError)) throw error;
    return { ...result, notes: [...result.notes, `the branch is not published yet: ${error.message}`] };
  }
}

/** `abandon`: a person takes the task off the line, with the reason. */
export function abandon(line, platform, id, { role, reason, ...options }) {
  const actor = personActing(line, platform, role);
  if (!reason) throw new Refusal("say why the task is abandoned: --reason <text>");
  return recordEvents(line, id, (state) => [{ type: "abandoned", actor, ...where(state), reason }], options);
}

/**
 * `restart`: a person restarts an escalated task from a phase of its chain.
 *
 * @param {{ role: string, reason: string, newRound?: boolean, now?: () => Date }} choice - `newRound`: the phase
 *   starts a new round instead of going on in the current one.
 */
export function restart(line, platform, id, phase, { role, reason, newRound = false, ...options }) {
  const actor = personActing(line, platform, role);
  if (!reason) throw new Refusal("say why the task restarts from there: --reason <text>");
  return recordEvents(
    line,
    id,
    (state) => {
      if (!state.escalated) throw new Refusal(`${id} is not escalated: only an escalated task is restarted by a person`);
      if (!state.chain.includes(phase)) throw new Refusal(`"${phase ?? ""}" is not a phase of the chain of ${id}: ${state.chain.join(", ")}`);
      const started = { type: "phase-started", actor, phase, round: state.round + (newRound ? 1 : 0), reason, data: { cause: "person" } };
      return state.blocked ? [{ type: "unblocked", actor: "tool", round: state.round }, started] : [started];
    },
    options,
  );
}
