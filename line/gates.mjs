// The gates: checks of the tool that a task passes before it goes on. A hook may run one sooner, to tell a
// session at once; the run that counts is the tool's own. This module has the gate at the end of implementation.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { INHERITED, Refusal } from "./git.mjs";
import { findTask, readTask, recordEvents } from "./tasks.mjs";
import { STATE_FOLDER, headOf, readDiff, requireWorkspace, uncommittedIn } from "./workspace.mjs";

const TOOL = fileURLToPath(new URL("../bin/filierai", import.meta.url));
const EXIT_GATE = "implementation-exit";
// Enough of a failed check's output to see what failed.
const SHOWN = 2000;
// A project's checks may build and test everything; past this, for all of them together, they are taken as
// hanging, and the gate holds. The hook that runs the gate has a time limit just above it: see hooks/hooks.json.
const CHECK_TIMEOUT_MS = 30 * 60 * 1000;
const MAP_CHANGED = /^(ADDED|CHANGED|REMOVED) /m;
const LISTED = 5;

const listed = (names) => (names.length > LISTED ? `${names.slice(0, LISTED).join(", ")} and ${names.length - LISTED} more` : names.join(", "));

/**
 * Runs the project's FilierAI check in a worktree: the `filierai/` folder is valid, and the checks the map selects
 * for the diff from the integration branch are green.
 *
 * @param {string} root - The worktree.
 * @param {string} base - The ref of the integration branch.
 * @returns {string[]} What is not green; empty when all is.
 */
export function projectCheck(root, base) {
  const deadline = Date.now() + CHECK_TIMEOUT_MS;
  const run = (...args) => runProject(root, args, deadline);
  const problems = [];
  for (const [what, args] of [
    ["the filierai/ folder is not valid", ["check"]],
    ["the checks of the project are not green", ["checks", "--run", "--base", base]],
  ]) {
    const result = run(...args);
    if (result.status === 0) continue;
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`.trim();
    const timedOut = result.error?.code === "ETIMEDOUT" ? `\nthe check did not end in ${CHECK_TIMEOUT_MS / 60000} minutes` : "";
    // A person rules on a change of the checks map; the line has no step for that yet.
    const map = MAP_CHANGED.test(output) ? "\nthe task changes the checks map: the line cannot take such a change yet, a person makes it outside the line" : "";
    problems.push(`${what}:\n${output.length > SHOWN ? `${output.slice(0, SHOWN)}\n…` : output}${timedOut}${map}`);
  }
  return problems;
}

/**
 * Runs a command of the tool's `project` group in a worktree.
 *
 * @param {string} root - The worktree.
 * @param {string[]} args - The command and its options.
 * @param {number} [deadline] - When the command is given up, as a time in milliseconds.
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function runProject(root, args, deadline = Date.now() + CHECK_TIMEOUT_MS) {
  const env = { ...process.env };
  for (const name of INHERITED) delete env[name];
  return spawnSync(process.execPath, [TOOL, "project", ...args, "--root", root], {
    cwd: root,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: Math.max(1, deadline - Date.now()),
  });
}

/**
 * Runs the gate at the end of implementation, in the task's worktree, and records how it went: no work left
 * uncommitted, no path of the line's state in the diff, the project's FilierAI check green.
 *
 * The checks run before the state is locked, because they take the time the project's commands take; the event
 * is recorded only if the task is still in the same implementation.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} id - The task.
 * @param {{
 *   actor?: "tool" | "hook",
 *   check?: (root: string, base: string) => string[],
 *   then?: (state: object, gate: { outcome: string, holds: number }, diff: object) => object[],
 *   now?: () => Date,
 * }} [options] - `check`: the project's check. `then`: what the caller records after the gate, in the same
 *   commit, from the state before the gate's event; `holds` counts this run.
 * @returns {object} What `recordEvents` returns, with `gate`: the `outcome`, `passed` or `held`, the `attempt`,
 *   the `holds` since the implementation started and, when held, the `reason`; and `diff`.
 * @throws {Refusal} When the task is not in implementation, or has no worktree.
 */
export function exitGate(line, id, { actor = "tool", check = projectCheck, then = () => [], ...options } = {}) {
  const { state: before } = readTask(line, id);
  if (before.phase !== "implementation") throw new Refusal(`${id} is not in implementation: its gate has nothing to check`);
  if (before.reassessmentOpen || before.approvalOpen) throw new Refusal(`${id} waits for a person's answer: its gate runs again in the next implementation`);
  const path = requireWorkspace(line, findTask(line.work, id));

  const diff = readDiff(line, path);
  const problems = [];
  if (diff.uncommitted.length > 0) problems.push(`work that is not committed: ${listed(diff.uncommitted)}`);
  const ofTheState = diff.paths.filter((file) => file.startsWith(`${STATE_FOLDER}/`));
  if (ofTheState.length > 0) problems.push(`the branch changes ${STATE_FOLDER}/, which only the tool writes, on its own branch: ${listed(ofTheState)}`);
  problems.push(...check(path, line.integrationRef));
  const outcome = problems.length === 0 ? "passed" : "held";
  const reason = problems.join("\n");

  let gate = null;
  const result = recordEvents(
    line,
    id,
    (state) => {
      if (state.phase !== "implementation" || state.round !== before.round || state.exitAttempts !== before.exitAttempts) {
        throw new Refusal(`${id} moved while its gate ran: run the command again`);
      }
      // What was checked is what is recorded: a commit, or a file a check left behind, asks for a new run.
      if (headOf(path) !== diff.head || (outcome === "passed" && uncommittedIn(path).length > 0)) {
        throw new Refusal(`the worktree of ${id} changed while its gate ran: commit or remove what changed, and run the command again`);
      }
      gate = { outcome, attempt: state.exitAttempts + 1, holds: state.exitHolds + (outcome === "held" ? 1 : 0), ...(reason ? { reason } : {}) };
      const checked = {
        type: "gate-checked",
        actor,
        phase: "implementation",
        round: state.round,
        outcome,
        ...(reason ? { reason } : {}),
        data: { gate: EXIT_GATE, attempt: gate.attempt, head: diff.head },
      };
      return [checked, ...then(state, gate, diff)];
    },
    options,
  );
  return { ...result, gate, diff };
}

/** How many times the gate may hold an implementation before the task is escalated. */
export const maxHolds = (line) => line.config.gates[EXIT_GATE].max_holds;
