// Runs git for the tool. Every call names the folder it runs in: the tool never depends on the folder or on the
// repository of the process that called it.

import { spawnSync } from "node:child_process";

// A hook or another git command may have set these for its own repository.
export const INHERITED = Object.freeze([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
  "GIT_NAMESPACE",
]);

// The project's git hooks are for the project's own commits and pushes: none runs for what the tool does.
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

/** A request the tool refuses: the message says what is missing. The command line reports it without a trace. */
export class Refusal extends Error {
  constructor(message) {
    super(message);
    this.name = "Refusal";
    this.expected = true;
  }
}

/** A git command that failed where the tool expected it to work. */
export class GitError extends Error {
  constructor(args, result) {
    const detail = result.error?.message ?? result.stderr.trim();
    super(`git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
    this.name = "GitError";
    this.stderr = result.stderr ?? "";
  }
}

function environment() {
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
  for (const name of INHERITED) delete env[name];
  return env;
}

/**
 * Runs git and reports how it went, without throwing when git itself fails.
 *
 * @param {string} cwd - The folder git runs in.
 * @param {string[]} args - The arguments.
 * @param {{ input?: string, hooks?: boolean }} [options] - `input`: what git reads from its standard input.
 *   `hooks`: let the project's git hooks run, as for a push of the project's own code; the tool's commits and
 *   pushes of the state run none.
 * @returns {{ ok: boolean, stdout: string, stderr: string }} The output, without the final line break.
 * @throws {GitError} When git cannot be started.
 */
export function tryGit(cwd, args, { input, hooks = false } = {}) {
  // Without an input git gets no standard input at all: the session's own, a hook's for one, is never git's to read.
  const stdio = [input === undefined ? "ignore" : "pipe", "pipe", "pipe"];
  const result = spawnSync("git", [...(hooks ? [] : NO_HOOKS), ...args], { cwd, env: environment(), input, stdio, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new GitError(args, { ...result, stderr: "" });
  return { ok: result.status === 0, stdout: result.stdout.replace(/\r?\n$/, ""), stderr: result.stderr };
}

/**
 * Runs git where it must succeed.
 *
 * @returns {string} What git printed, without the final line break.
 * @throws {GitError} When git fails.
 */
export function git(cwd, args, options) {
  const result = tryGit(cwd, args, options);
  if (!result.ok) throw new GitError(args, result);
  return result.stdout;
}
