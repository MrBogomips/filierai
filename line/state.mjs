// The state branch and its worktree: where the line's state is kept, and the only way it is written. The rules are
// those of "The state branch" in docs/design/line-single-task.md: one writer at a time, one commit per call of the
// tool, never a merge or a forced push.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLineConfig, unsupportedSettings } from "./config.mjs";
import { parseRoleMap } from "./documents.mjs";
import { Refusal, git, tryGit } from "./git.mjs";

/** The folder of the state worktree, from the root of the main checkout. */
export const STATE_WORKTREE = ".filierai/line";
/** The folder of the tasks, from the root of the state branch. */
export const WORK_FOLDER = "filierai/work";
/** The key of the checkout's git configuration that names the integration branch. */
export const INTEGRATION_KEY = "filierai.integration";

const CONFIG_FILE = "filierai/line.md";
const ROLES_FILE = "filierai/roles.md";
const LOCK_FILE = "filierai-line.lock";
const EXCLUDE_LINE = "/.filierai/";

/**
 * Sets a checkout up for the line: the state branch, its worktree, and the note of the integration branch. Running
 * it again on a checkout that is already set up changes nothing.
 *
 * @param {string} cwd - A folder of the project's checkout, or of one of its worktrees.
 * @param {string} branch - The integration branch.
 * @returns {{ integration: string, stateBranch: string, worktree: string, created: boolean, notes: string[] }}
 *   `created`: the project had no state branch and now has one. `notes`: what a person should know, such as a push
 *   that failed.
 * @throws {Refusal} When the branch or its configuration is missing or wrong; nothing is created then.
 */
export function initLine(cwd, branch) {
  const { checkout, commonDir } = locate(cwd);
  if (!branch) throw new Refusal("name the integration branch: filierai line init <branch>");
  if (!tryGit(checkout, ["check-ref-format", "--branch", branch]).ok) throw new Refusal(`"${branch}" is not a branch name`);

  const remote = remoteOf(checkout, branch);
  const { config } = readConfiguration(checkout, remote, branch);
  const stateBranch = config.state_branch;
  const worktree = join(checkout, STATE_WORKTREE);
  const notes = [];

  let created = false;
  if (!hasRef(checkout, `refs/heads/${stateBranch}`)) {
    const tracking = `refs/remotes/${remote}/${stateBranch}`;
    const reached = remote ? fetchState(checkout, remote, stateBranch) : null;
    if (remote && hasRef(checkout, tracking)) git(checkout, ["branch", "--quiet", "--no-track", stateBranch, tracking]);
    else if (reached && !reached.ok) {
      // The remote may hold a state branch already: a second one would share no history with it.
      throw new Refusal(`the remote ${remote} could not be reached, so the tool cannot tell whether the project has a state branch: run init again when it can (${reached.detail})`);
    } else {
      createStateBranch(checkout, stateBranch);
      created = true;
    }
  }

  if (existsSync(join(worktree, ".git"))) requireOnBranch(worktree, stateBranch);
  else {
    // A worktree whose folder was deleted is still on git's list until it is pruned.
    git(checkout, ["worktree", "prune"]);
    const added = tryGit(checkout, ["worktree", "add", "--quiet", worktree, stateBranch]);
    if (!added.ok) throw new Refusal(`the state worktree ${STATE_WORKTREE} could not be created (${lastLine(added.stderr)})`);
  }

  exclude(commonDir);
  git(checkout, ["config", "--local", INTEGRATION_KEY, branch]);
  if (remote) push(worktree, remote, stateBranch, notes);
  return { integration: branch, stateBranch, worktree, created, notes };
}

/**
 * Opens the line of a checkout that `initLine` set up.
 *
 * @param {string} cwd - A folder of the project's checkout, or of one of its worktrees.
 * @returns {object} The line: `checkout`, `commonDir`, `integration`, `integrationRef` (the ref the configuration
 *   was read from), `remote` (null without one), `config`, `roles`,
 *   `stateBranch`, `worktree` and `work`, the folder of the tasks in the worktree.
 * @throws {Refusal} When the checkout is not set up, or the configuration cannot run.
 */
export function openLine(cwd) {
  const { checkout, commonDir } = locate(cwd);
  const noted = tryGit(checkout, ["config", "--local", "--get", INTEGRATION_KEY]);
  if (!noted.ok || noted.stdout === "") throw new Refusal("this checkout is not set up for the line: run filierai line init <integration branch>");
  const integration = noted.stdout;
  const remote = remoteOf(checkout, integration);
  const { config, roles, ref } = readConfiguration(checkout, remote, integration);
  const worktree = join(checkout, STATE_WORKTREE);
  if (!existsSync(join(worktree, ".git"))) {
    throw new Refusal(`the state worktree ${STATE_WORKTREE} is missing: run filierai line init ${integration}`);
  }
  requireOnBranch(worktree, config.state_branch);
  return Object.freeze({
    checkout,
    commonDir,
    integration,
    integrationRef: ref,
    remote,
    config,
    roles,
    stateBranch: config.state_branch,
    worktree,
    work: join(worktree, WORK_FOLDER),
  });
}

/**
 * Makes one change of state: takes the lock, brings the state worktree up to date, lets `change` write, commits and
 * pushes. Either the whole change is one commit, or nothing of it is left.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {(work: string) => { message: string, value?: unknown } | null} change - Writes the files under `work`,
 *   the folder of the tasks, and returns the commit message. Null, or no changed file, means there is nothing to
 *   commit. When it throws, what it wrote is discarded.
 * @returns {{ commit: string | null, value: unknown, notes: string[] }} The new commit of the state branch, what
 *   `change` returned as `value`, and what a person should know.
 * @throws {Refusal} When another command is writing, or the local and the remote state have diverged.
 */
export function writeState(line, change) {
  const release = lock(line.commonDir);
  try {
    const notes = [];
    requireOnBranch(line.worktree, line.stateBranch);
    if (isDirty(line.worktree)) {
      discard(line.worktree);
      notes.push("an earlier write was interrupted before its commit: its changes were discarded");
    }
    if (line.remote) bringUpToDate(line, notes);

    let outcome;
    let commit = null;
    try {
      outcome = change(line.work) ?? null;
      git(line.worktree, ["add", "--all", "--", WORK_FOLDER]);
      const staged = !tryGit(line.worktree, ["diff", "--cached", "--quiet"]).ok;
      if (outcome !== null && staged) {
        // The project's commit hooks are for its code, not for the line's state.
        git(line.worktree, ["commit", "--quiet", "--no-verify", "-m", outcome.message]);
        commit = git(line.worktree, ["rev-parse", "--short", "HEAD"]);
      }
      if (isDirty(line.worktree)) discard(line.worktree);
    } catch (error) {
      discard(line.worktree);
      throw error;
    }
    if (line.remote) push(line.worktree, line.remote, line.stateBranch, notes);
    return { commit, value: outcome?.value, notes };
  } finally {
    release();
  }
}

/** Says whether the state worktree holds changes that are not a commit. */
export function isDirty(worktree) {
  return git(worktree, ["status", "--porcelain", "--untracked-files=all"]) !== "";
}

/** The short hash of the last commit of the state. */
export function stateCommit(line) {
  return git(line.worktree, ["rev-parse", "--short", "HEAD"]);
}

function locate(cwd) {
  const common = tryGit(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common.ok) throw new Refusal(`${cwd} is not inside a git repository`);
  // The first worktree git lists is the main checkout, also when the command runs in another one.
  const listed = git(cwd, ["worktree", "list", "--porcelain"]).split("\n");
  if (listed[1] === "bare") throw new Refusal("the repository is bare: the line needs a checkout");
  return { checkout: listed[0].replace(/^worktree /, ""), commonDir: common.stdout };
}

const hasRef = (checkout, ref) => tryGit(checkout, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).ok;

/** The remote the line pushes its state to: the integration branch's, or `origin`; null when there is none. */
function remoteOf(checkout, branch) {
  const tracked = tryGit(checkout, ["config", "--get", `branch.${branch}.remote`]);
  if (tracked.ok && tracked.stdout !== "" && tracked.stdout !== ".") return tracked.stdout;
  return git(checkout, ["remote"]).split("\n").includes("origin") ? "origin" : null;
}

/**
 * Reads `line.md` and `roles.md` from the integration branch: as the remote has it at the last fetch, or the local
 * branch where there is no remote copy.
 */
function readConfiguration(checkout, remote, branch) {
  const candidates = [...(remote ? [`refs/remotes/${remote}/${branch}`] : []), `refs/heads/${branch}`];
  const ref = candidates.find((candidate) => hasRef(checkout, candidate));
  if (!ref) throw new Refusal(`there is no branch ${branch} in this checkout`);

  const read = (file) => {
    const shown = tryGit(checkout, ["show", `${ref}:${file}`]);
    if (!shown.ok) throw new Refusal(`the branch ${branch} has no ${file}`);
    return `${shown.stdout}\n`;
  };
  const config = parseLineConfig(read(CONFIG_FILE), CONFIG_FILE);
  if (config.integration.branch !== branch) {
    throw new Refusal(`${CONFIG_FILE} on ${branch} names ${config.integration.branch} as the integration branch`);
  }
  const unsupported = unsupportedSettings(config);
  if (unsupported.length > 0) throw new Refusal(`${CONFIG_FILE} asks for what this version does not do: ${unsupported.join("; ")}`);
  return { config, roles: parseRoleMap(read(ROLES_FILE), ROLES_FILE), ref };
}

/** Creates the state branch with no parent and nothing but an empty folder of tasks. */
function createStateBranch(checkout, stateBranch) {
  const blob = git(checkout, ["hash-object", "-w", "-t", "blob", "/dev/null"]);
  let tree = git(checkout, ["mktree"], { input: `100644 blob ${blob}\t.gitkeep\n` });
  for (const folder of WORK_FOLDER.split("/").reverse()) {
    tree = git(checkout, ["mktree"], { input: `040000 tree ${tree}\t${folder}\n` });
  }
  const commit = git(checkout, ["commit-tree", tree, "-m", "start the line's state"]);
  git(checkout, ["update-ref", `refs/heads/${stateBranch}`, commit]);
}

function requireOnBranch(worktree, stateBranch) {
  const head = tryGit(worktree, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!head.ok || head.stdout !== stateBranch) {
    throw new Refusal(`the state worktree ${STATE_WORKTREE} is not on the branch ${stateBranch}: nothing but the tool should change it`);
  }
}

function exclude(commonDir) {
  const file = join(commonDir, "info", "exclude");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  if (lines.includes(EXCLUDE_LINE)) return;
  mkdirSync(join(commonDir, "info"), { recursive: true });
  const separator = lines.length > 0 && lines.at(-1) !== "" ? "\n" : "";
  appendFileSync(file, `${separator}${EXCLUDE_LINE}\n`);
}

function discard(worktree) {
  git(worktree, ["reset", "--quiet", "--hard"]);
  git(worktree, ["clean", "--quiet", "--force", "-d"]);
}

const lastLine = (text) => text.trim().split("\n").at(-1) ?? "";

/**
 * Fetches the remote state branch. A remote that has no such branch yet has answered: only one out of reach is
 * not ok.
 */
function fetchState(checkout, remote, stateBranch) {
  const refspec = `+refs/heads/${stateBranch}:refs/remotes/${remote}/${stateBranch}`;
  const fetched = tryGit(checkout, ["fetch", "--quiet", remote, refspec]);
  const ok = fetched.ok || /couldn't find remote ref/i.test(fetched.stderr);
  return { ok, detail: ok ? "" : lastLine(fetched.stderr) };
}

function bringUpToDate(line, notes) {
  const { worktree, remote, stateBranch } = line;
  const reached = fetchState(worktree, remote, stateBranch);
  if (!reached.ok) notes.push(`the remote ${remote} could not be reached, and the state was not brought up to date (${reached.detail})`);
  const theirs = `refs/remotes/${remote}/${stateBranch}`;
  if (!hasRef(worktree, theirs)) return;
  const isAncestor = (older, newer) => tryGit(worktree, ["merge-base", "--is-ancestor", older, newer]).ok;
  if (isAncestor(theirs, "HEAD")) return;
  if (!isAncestor("HEAD", theirs)) {
    throw new Refusal(
      `the state branch ${stateBranch} and its copy on ${remote} have diverged: two writers changed the state. ` +
        "The tool never merges or forces the state: a person decides which history stands",
    );
  }
  git(worktree, ["merge", "--quiet", "--ff-only", theirs]);
}

/** Pushes the state. A push that fails undoes nothing: the commit stays and the next command tries again. */
function push(worktree, remote, stateBranch, notes) {
  const pushed = tryGit(worktree, ["push", "--quiet", remote, `refs/heads/${stateBranch}:refs/heads/${stateBranch}`]);
  if (pushed.ok) return;
  notes.push(`the state could not be pushed to ${remote}: the commit stays, and the next command tries again (${lastLine(pushed.stderr)})`);
}

function lock(commonDir) {
  const file = join(commonDir, LOCK_FILE);
  const take = () => writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: "wx" });
  try {
    take();
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const holder = readLock(file);
    if (!holder) {
      throw new Refusal(`the lock of the line's state, ${file}, cannot be read: remove it if no command of the tool is running`);
    }
    if (isRunning(holder.pid)) {
      throw new Refusal(`another command is writing the line's state (process ${holder.pid}, since ${holder.at}): run this one again when it has finished`);
    }
    takeOver(file, holder);
    take();
  }
  return () => rmSync(file, { force: true });
}

/**
 * Removes the lock of a command that is gone without releasing it. The lock is moved aside first, so that of two
 * commands that find it only one removes it, and a lock that another command took in the meantime is put back.
 */
function takeOver(file, holder) {
  const aside = `${file}.${process.pid}`;
  const busy = new Refusal("another command has just taken the lock of the line's state: run this one again when it has finished");
  try {
    renameSync(file, aside);
  } catch (error) {
    if (error.code === "ENOENT") throw busy;
    throw error;
  }
  const moved = readLock(aside);
  if (moved?.pid !== holder.pid || moved?.at !== holder.at) {
    renameSync(aside, file);
    throw busy;
  }
  rmSync(aside, { force: true });
}

function readLock(file) {
  try {
    const holder = JSON.parse(readFileSync(file, "utf8"));
    return Number.isInteger(holder?.pid) ? holder : null;
  } catch {
    return null;
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
