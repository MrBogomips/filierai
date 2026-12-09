// The review: each reviewer of the treatment gives one verdict per round, and the phase ends when all have
// answered. The tool answers for the `checks` reviewer itself, and for the domain reviewers when the checks map
// selects none; the others hand the tool a verdict file.

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { escalation, treatmentOf } from "./chain-rules.mjs";
import { parseSpec } from "./documents.mjs";
import { readFrontMatter } from "./front-matter.mjs";
import { runProject } from "./gates.mjs";
import { Refusal } from "./git.mjs";
import { personActing } from "./intake.mjs";
import { readTask, recordEvents } from "./tasks.mjs";
import { Problems, TASK_ID, isObject, reader } from "./validate.mjs";
import { CRITERION_VERDICTS } from "./vocabulary.mjs";
import { headOf, requireWorkspace, uncommittedIn } from "./workspace.mjs";

const PHASE = "review";
const SPEC_FILE = "spec.md";
// The reviewers that hand the tool a verdict file.
const WITH_A_FILE = ["independent", "domain", "area-owner"];
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const LISTED = 5;

const listed = (names) => (names.length > LISTED ? `${names.slice(0, LISTED).join(", ")} and ${names.length - LISTED} more` : names.join(", "));
const at = (state) => ({ phase: PHASE, round: state.round });

/** The reviewers of the treatment that have not answered in the round. */
export const stillToAnswer = (line, state) => treatmentOf(line, state).reviewers.filter((reviewer) => !state.verdicts.has(reviewer));

/**
 * The end of the review, once the verdicts just given are the last: the phase passes when every verdict of the
 * round passed, and a failure past the reworks the treatment allows escalates the task.
 *
 * @param {object} line
 * @param {object} state - The task's state before the new verdicts.
 * @param {{ reviewer: string, outcome: string }[]} given - The verdicts this call records.
 * @returns {object[]} The events after the verdicts; none while a reviewer has still to answer.
 */
function endIfAllAnswered(line, state, given) {
  const outcomes = new Map([...state.verdicts, ...given.map((verdict) => [verdict.reviewer, verdict.outcome])]);
  const { reviewers } = treatmentOf(line, state);
  if (!reviewers.every((reviewer) => outcomes.has(reviewer))) return [];
  const failed = reviewers.filter((reviewer) => outcomes.get(reviewer) === "failed");
  if (failed.length === 0) return [{ type: "phase-ended", actor: "tool", ...at(state), outcome: "passed" }];
  const ended = { type: "phase-ended", actor: "tool", ...at(state), outcome: "failed", reason: `failed for: ${failed.join(", ")}` };
  return [ended, ...escalation(line, state, PHASE)];
}

/**
 * Runs the project's checks for a diff and reads what they say.
 *
 * @param {string} root - The task's worktree.
 * @param {string} base - The ref of the integration branch.
 * @returns {{ problems: string[], reviewers: { id: string, agent: string, paths: string[] }[] }} What is not
 *   green, one line each, and the domain reviewers the checks map selects for the diff.
 */
export function projectChecks(root, base) {
  const result = runProject(root, ["checks", "--run", "--base", base, "--json"]);
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`.trim();
    return { problems: [`the checks of the project did not run: ${output.slice(0, 500)}`], reviewers: [] };
  }
  if (data.error) return { problems: [`the checks of the project did not run: ${data.error}`], reviewers: [] };
  const problems = [
    ...data.results.filter((check) => check.outcome !== "passed").map((check) => `${check.id} ${check.outcome}: ${check.runs}`),
    ...data.changed.map((check) => `${check}: the task rewrites this check`),
    ...data.removed.map((check) => `${check}: the task removes this check`),
  ];
  if (problems.length === 0 && result.status !== 0) problems.push("the checks of the project failed without saying which");
  return { problems, reviewers: data.reviewers };
}

/**
 * `checks`: the tool's own part of a review. It runs the checks the map selects for the task's diff and records
 * the verdict of the `checks` reviewer; where the map selects no domain reviewer, it records that verdict too,
 * as passed.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} id - The task.
 * @param {{ run?: typeof projectChecks, now?: () => Date }} [options]
 * @returns {object} What `recordEvents` returns, with `problems`, what is not green, and `domain`, the domain
 *   reviewers the supervisor starts.
 * @throws {Refusal} When the task is not in review, or the tool has nothing left to answer.
 */
export function checks(line, id, { run = projectChecks, ...options } = {}) {
  const { state: before, task } = readTask(line, id);
  if (before.phase !== PHASE) throw new Refusal(`${id} is not in ${PHASE}`);
  const mine = (state) => ["checks", "domain"].filter((reviewer) => treatmentOf(line, state).reviewers.includes(reviewer) && !state.verdicts.has(reviewer));
  if (mine(before).length === 0) throw new Refusal(`the tool has no verdict left to give on ${id} in this round`);

  const path = requireWorkspace(line, task);
  // The review judges the commit the implementation ended on, with nothing else in the worktree.
  const moved = before.implementedHead !== null && headOf(path) !== before.implementedHead;
  const uncommitted = uncommittedIn(path);
  const stale = [
    ...(moved ? [`the branch moved after the implementation ended on ${before.implementedHead.slice(0, 12)}`] : []),
    ...(uncommitted.length > 0 ? [`work that is not committed: ${listed(uncommitted)}`] : []),
  ];
  const ran = stale.length > 0 ? { problems: stale, reviewers: null } : run(path, line.integrationRef);

  const result = recordEvents(
    line,
    id,
    (state) => {
      if (state.phase !== PHASE || state.round !== before.round) throw new Refusal(`${id} moved while its checks ran: run the command again`);
      const given = [];
      const verdict = (reviewer, outcome, findings, reason) => {
        given.push({ reviewer, outcome });
        return { type: "review-verdict", actor: "tool", ...at(state), outcome, ...(reason ? { reason } : {}), data: { reviewer, findings } };
      };
      const events = [];
      const waiting = mine(state);
      if (waiting.includes("checks")) {
        const failed = ran.problems.length > 0;
        events.push(verdict("checks", failed ? "failed" : "passed", ran.problems.length, failed ? ran.problems.join("\n") : undefined));
      }
      if (waiting.includes("domain") && ran.reviewers?.length === 0) {
        events.push(verdict("domain", "passed", 0, "the checks map selects no domain reviewer for the diff"));
      }
      return [...events, ...endIfAllAnswered(line, state, given)];
    },
    options,
  );
  return { ...result, problems: ran.problems, domain: ran.reviewers ?? [] };
}

/**
 * Reads a verdict file: what a reviewer hands the tool.
 *
 * @param {string} text - The file: a header with `task`, `reviewer`, `findings` and, from the independent
 *   reviewer, `criteria`; the body is the reviewer's report.
 * @returns {{ task: string, reviewer: string, findings: number, criteria?: { id: string, verdict: string,
 *   evidence?: string }[] }}
 * @throws {FormatError} With every problem of the file.
 */
export function parseVerdict(text, file = "verdict file") {
  const problems = new Problems(file);
  const top = reader(problems, readFrontMatter(text, file).header);
  const verdict = { task: top.like("task", TASK_ID, "a task ID such as t-0042"), reviewer: top.oneOf("reviewer", WITH_A_FILE), findings: top.integer("findings", 0) };
  if (verdict.reviewer === "independent") {
    const ids = new Set();
    verdict.criteria = (top.list("criteria", isObject, "a mapping", { min: 1 }) ?? []).map((entry, index) => {
      const item = reader(problems, entry, `criteria[${index}]`);
      const id = item.like("id", /^ac-\d+$/, "ac- and a number");
      if (id !== undefined && ids.has(id)) problems.add(item.at("id"), `repeats "${id}"`);
      ids.add(id);
      const judged = item.oneOf("verdict", CRITERION_VERDICTS);
      const evidence = item.text("evidence", null);
      if (judged === "satisfied" && evidence === null) problems.add(item.at("evidence"), "is required when satisfied");
      return { id, verdict: judged, ...(evidence === null ? {} : { evidence }) };
    });
  } else if (top.has("criteria")) problems.add(top.at("criteria"), "is given by the independent reviewer only");
  problems.throwIfAny();
  return verdict;
}

/**
 * `verdict`: records the verdict a reviewer hands over, with the proofs it collected.
 *
 * @param {object} line
 * @param {import("./platform.mjs").Platform} platform
 * @param {string} id - The task.
 * @param {string} text - The verdict file.
 * @param {{ dir: string, role?: string, now?: () => Date }} options - `dir`: the folder the evidence paths of
 *   the file are written from. `role`: the role of the person who answers as `area-owner`.
 * @returns {object} What `recordEvents` returns, with `reviewer` and `outcome`.
 */
export function verdict(line, platform, id, text, { dir, role, ...options }) {
  const given = parseVerdict(text);
  if (given.task !== id) throw new Refusal(`the verdict is of ${given.task}, not of ${id}`);
  const { reviewer } = given;
  const actor = reviewer === "area-owner" ? personActing(line, platform, role) : "agent:reviewer";
  if (reviewer !== "area-owner" && role) throw new Refusal(`--role is for the area-owner reviewer: the ${reviewer} reviewer is an agent`);

  const files = {};
  let outcome = null;
  const result = recordEvents(
    line,
    id,
    (state, task) => {
      if (state.phase !== PHASE) throw new Refusal(`${id} is not in ${PHASE}`);
      if (!treatmentOf(line, state).reviewers.includes(reviewer)) throw new Refusal(`the treatment of ${id} has no ${reviewer} reviewer`);
      if (state.verdicts.has(reviewer)) throw new Refusal(`the ${reviewer} reviewer has already answered on ${id} in round ${state.round}`);
      if (reviewer === "area-owner") requireOwner(line, state, role, id);

      const prefix = `r${state.round}`;
      const criteria = reviewer === "independent" ? collect(given.criteria, criteriaOf(task, id), dir, prefix, files) : null;
      const open = (criteria ?? []).filter((criterion) => criterion.verdict !== "satisfied");
      outcome = given.findings === 0 && open.length === 0 ? "passed" : "failed";
      const why = [
        ...(given.findings > 0 ? [`${given.findings} findings`] : []),
        ...open.map((criterion) => `${criterion.id} ${criterion.verdict}`),
      ];
      files[`reviews/${prefix}-${reviewer}.md`] = text;
      const event = {
        type: "review-verdict",
        actor,
        ...at(state),
        outcome,
        ...(outcome === "failed" ? { reason: `${why.join(", ")}: see reviews/${prefix}-${reviewer}.md` } : {}),
        data: { reviewer, findings: given.findings, ...(criteria ? { criteria } : {}) },
      };
      return [event, ...endIfAllAnswered(line, state, [{ reviewer, outcome }])];
    },
    { ...options, files },
  );
  return { ...result, reviewer, outcome };
}

function requireOwner(line, state, role, id) {
  const area = state.entered.category;
  const owns = line.roles.roles.find((entry) => entry.id === role)?.areas ?? [];
  if (!owns.includes(area)) throw new Refusal(`the role ${role} does not own the area ${area} of ${id}: its owner reviews it`);
}

function criteriaOf(task, id) {
  const file = resolve(task.dir, SPEC_FILE);
  if (!existsSync(file)) throw new Refusal(`${id} has no specification: its criteria cannot be judged`);
  return parseSpec(readFileSync(file, "utf8"), `${task.folder}/${SPEC_FILE}`).criteria.map((criterion) => criterion.id);
}

/**
 * Checks that the verdicts are those of the specification's criteria, one each, and takes in the proofs.
 *
 * @param {object[]} judged - The criteria of the verdict file.
 * @param {string[]} expected - The IDs of the specification's criteria.
 * @param {string} dir - The folder the evidence paths are written from.
 * @param {string} prefix - `r` and the round, which starts the name of each stored proof.
 * @param {Record<string, Buffer>} files - Filled with the proofs to store, by their name in the task's folder.
 * @returns {object[]} The criteria as the event holds them, with the stored paths.
 */
function collect(judged, expected, dir, prefix, files) {
  const ids = judged.map((criterion) => criterion.id);
  const missing = expected.filter((id) => !ids.includes(id));
  const unknown = ids.filter((id) => !expected.includes(id));
  if (missing.length + unknown.length > 0) {
    const parts = [...(missing.length ? [`no verdict on ${missing.join(", ")}`] : []), ...(unknown.length ? [`${unknown.join(", ")} not in the specification`] : [])];
    throw new Refusal(`the verdict does not match the criteria of the specification: ${parts.join("; ")}`);
  }
  return judged.map(({ id, verdict: judgedAs, evidence }) => {
    if (evidence === undefined) return { id, verdict: judgedAs };
    const source = resolve(dir, evidence);
    if (!existsSync(source) || !statSync(source).isFile()) throw new Refusal(`the evidence of ${id} is not a file: ${evidence}`);
    if (statSync(source).size > MAX_EVIDENCE_BYTES) throw new Refusal(`the evidence of ${id} is larger than ${MAX_EVIDENCE_BYTES / (1024 * 1024)} MB: ${evidence}`);
    const extension = /^\.[A-Za-z0-9]+$/.test(extname(source)) ? extname(source).toLowerCase() : "";
    const stored = `evidence/${prefix}-${id}${extension}`;
    files[stored] = readFileSync(source);
    return { id, verdict: judgedAs, evidence: stored };
  });
}
