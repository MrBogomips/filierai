// A task's workspace: its branch, which starts from the integration branch, and the worktree the implementation
// works in. The tool creates both when the first implementation starts, and every later round goes on in them.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { GitError, Refusal, git, tryGit } from "./git.mjs";

/** Where the worktrees of the tasks are, in the main checkout. The line's own exclude line covers it. */
export const WORKSPACES = ".filierai/tasks";
/** The folder of the line's state: a task's branch carries the task's code only. */
export const STATE_FOLDER = "filierai/work";

export const branchOf = (task) => `task/${task.folder}`;
export const workspaceOf = (line, task) => join(line.checkout, WORKSPACES, task.folder);

/**
 * Makes sure a task has its branch and its worktree. Running it again changes nothing.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {{ folder: string }} task - The task, from `findTask`.
 * @returns {{ path: string, branch: string, created: boolean }} `created` is false when the worktree was there.
 * @throws {Refusal} When the branch is checked out elsewhere, or the folder holds something else.
 */
export function ensureWorkspace(line, task) {
  const branch = branchOf(task);
  const path = workspaceOf(line, task);
  const at = worktreeOn(line, branch);
  if (at === path && existsSync(path)) return { path, branch, created: false };
  if (at !== null && at !== path && existsSync(at)) {
    throw new Refusal(`the branch ${branch} is checked out in ${at}: the tool keeps it in ${WORKSPACES}/${task.folder}`);
  }
  // A worktree whose folder is gone is still on git's list: without it the branch can be checked out again.
  git(line.checkout, ["worktree", "prune"]);
  if (existsSync(path)) throw new Refusal(`${WORKSPACES}/${task.folder} exists and is not the worktree of ${branch}: move it away`);

  const exists = tryGit(line.checkout, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok;
  // No upstream: a branch that tracked the integration branch would push to it.
  const create = exists ? [path, branch] : ["--no-track", "-b", branch, path, line.integrationRef];
  try {
    git(line.checkout, ["worktree", "add", "--quiet", ...create]);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw new Refusal(`the worktree of ${branch} cannot be created at ${WORKSPACES}/${task.folder}: ${error.message}\nfix what git reports, then run filierai line start ${task.id}`);
  }
  return { path, branch, created: true };
}

/** The worktree a branch is checked out in, or null. */
function worktreeOn(line, branch) {
  const blocks = git(line.checkout, ["worktree", "list", "--porcelain"]).split("\n\n");
  const block = blocks.find((text) => text.split("\n").includes(`branch refs/heads/${branch}`));
  return block ? block.split("\n")[0].replace(/^worktree /, "") : null;
}

/**
 * The task's workspace, which must be there.
 *
 * @throws {Refusal} When the worktree is missing, with the command that puts it back.
 */
export function requireWorkspace(line, task) {
  const path = workspaceOf(line, task);
  if (worktreeOn(line, branchOf(task)) !== path || !existsSync(path)) {
    throw new Refusal(`${task.id} has no worktree at ${WORKSPACES}/${task.folder}: run filierai line start ${task.id} to put it back`);
  }
  return path;
}

/**
 * Reads what a task's branch changes: the diff from the point where it left the integration branch, so that what
 * moved on the integration branch since is not the task's.
 *
 * @param {object} line
 * @param {string} path - The task's worktree.
 * @returns {{ base: string, paths: string[], size: number, uncommitted: string[] }} `paths`: the files the
 *   commits of the branch change, a renamed file under both names; `size`: the lines they add and remove;
 *   `uncommitted`: the files with work that is not committed, untracked ones included.
 */
export function readDiff(line, path) {
  let base;
  try {
    base = git(path, ["merge-base", line.integrationRef, "HEAD"]).trim();
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw new Refusal(`the branch in ${path} shares no history with ${line.integration}`);
  }
  const fields = git(path, ["diff", "--no-renames", "--numstat", "-z", base, "HEAD"]).split("\0").filter(Boolean);
  // A file's name may hold a tab: it is everything after the two counts.
  const changes = fields.map((field) => {
    const [added, removed, ...name] = field.split("\t");
    return [added, removed, name.join("\t")];
  });
  // A binary file has no line count: it counts as changed, with no lines.
  const lines = (count) => (count === "-" ? 0 : Number(count));
  return {
    base,
    head: headOf(path),
    paths: changes.map(([, , file]) => file),
    size: changes.reduce((sum, [added, removed]) => sum + lines(added) + lines(removed), 0),
    uncommitted: uncommittedIn(path),
  };
}

/** The commit a worktree is at. */
export const headOf = (path) => git(path, ["rev-parse", "HEAD"]).trim();

/** The files of a worktree with work that is not committed, untracked ones included. */
export function uncommittedIn(path) {
  const entries = tryGit(path, ["status", "--porcelain", "-z", "--untracked-files=all"]);
  if (!entries.ok) throw new Refusal(`git cannot read the state of ${path}: ${entries.stderr}`);
  const files = [];
  const fields = entries.stdout.split("\0").filter(Boolean);
  for (let index = 0; index < fields.length; index += 1) {
    files.push(fields[index].slice(3));
    // A rename or a copy is followed by the name the file had, as a field of its own.
    if (/^[RC]|^.[RC]/.test(fields[index])) index += 1;
  }
  return files;
}
