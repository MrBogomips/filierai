// The hooks of the agent runtime that the line answers. A hook brings the tool's answer to a session sooner; it
// decides nothing the tool does not check again, so whenever it cannot tell it lets the session go on.
//
// Each function takes the hook's input, as the runtime gives it, and returns what the hook prints: an object for
// the runtime, or null to say nothing.

import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, sep } from "node:path";
import { exitGate, maxHolds } from "./gates.mjs";
import { STATE_WORKTREE, openLine } from "./state.mjs";
import { readTasksOnLine } from "./tasks.mjs";

/** The implementation station, as the runtime names an agent of the plugin. */
export const IMPLEMENTATION_STATION = "filierai:line-implementation";

/**
 * When the implementation station is about to stop: runs the gate at the end of implementation and, if it holds,
 * keeps the station at work with the reason.
 *
 * The hook is not told which task the station works on. With one task at a time it is the only one in
 * implementation; with none or several, the hook says nothing.
 *
 * @param {{ cwd?: string }} input - The hook's input; `cwd` is where the session is.
 * @param {{ check?: Function }} [options] - `check`: the project's check, as in `exitGate`.
 * @returns {{ decision: "block", reason: string } | null}
 */
export function subagentStop(input, options = {}) {
  // The hooks file matches the station; a hook wired otherwise must not run a gate for another agent.
  if (input.agent_type !== undefined && input.agent_type !== IMPLEMENTATION_STATION) return null;
  const line = openLine(input.cwd ?? process.cwd());
  const running = readTasksOnLine(line).filter(({ state }) => state.phase === "implementation" && !state.approvalOpen && !state.reassessmentOpen);
  if (running.length !== 1) return null;
  const [{ task, state }] = running;
  // Past the holds the line allows, the station stops: the tool's own check ends the round.
  if (state.exitHolds >= maxHolds(line)) return null;

  const { gate } = exitGate(line, task.id, { ...options, actor: "hook" });
  if (gate.outcome !== "held") return null;
  const reason = `The gate at the end of the implementation of ${task.id} holds (hold ${gate.holds} of ${maxHolds(line)}):\n${gate.reason}\n${
    gate.holds < maxHolds(line)
      ? "Fix it and commit the work; the gate runs again when you stop."
      : "Fix it and commit the work. This was the last hold: when you stop, the supervisor runs the gate, and one more hold escalates the task."
  }`;
  return { decision: "block", reason };
}

/**
 * Before an agent edits a file: refuses a file of the line's state, which only the tool writes.
 *
 * It is a courtesy to the agent, not the protection: the tool's check finds a state that was edited by hand.
 *
 * @param {{ tool_input?: { file_path?: string, notebook_path?: string } }} input - The hook's input.
 * @returns {object | null} The refusal, in the shape the runtime reads for this hook.
 */
export function stateGuard(input) {
  const file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (typeof file !== "string" || !isAbsolute(file)) return null;
  const worktree = stateWorktreeOf(file);
  if (worktree === null) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: `${worktree} holds the state of the line, which only the tool writes: run a command of "filierai line" instead (filierai line --help lists them).`,
    },
  };
}

/** The state worktree a file is in, or null: a folder `.filierai/line` that is a git worktree. */
function stateWorktreeOf(file) {
  const marker = `${sep}${STATE_WORKTREE.split("/").join(sep)}`;
  // The file may not exist yet: its nearest folder that does says where it really is.
  // A file that exists may itself be a link into the state.
  let folder = existsSync(file) ? file : dirname(file);
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  // The native call gives the names as they are on disk, whatever case the path was written in.
  const real = `${realpathSync.native(folder)}${sep}`;
  const at = real.indexOf(`${marker}${sep}`);
  if (at === -1) return null;
  const worktree = real.slice(0, at + marker.length);
  return existsSync(join(worktree, ".git")) ? worktree : null;
}

export const HOOKS = Object.freeze({ "subagent-stop": subagentStop, "state-guard": stateGuard });
