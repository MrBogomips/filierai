// The merge queue: one task at a time. The tool merges the integration branch into a copy of the task's
// branch, runs the project's checks on the result, and only then lets the platform merge the pull request.
//
// Two things must hold together. What is merged is the commit the implementation ended on, which the platform
// is told to match. And the integration branch that was checked is the one merged into: it is fetched again
// before the platform merges, and a branch that moved is checked again.

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { projectCheck } from "./gates.mjs";
import { GitError, Refusal, git, tryGit } from "./git.mjs";
import { readTask, readTasksOnLine, recordEvents } from "./tasks.mjs";
import { branchOf, uncommittedIn, workspaceOf } from "./workspace.mjs";

const PHASE = "merge";
const GATE = "merge-queue";
const TRIALS = ".filierai/merge";
const MAX_MOVES = 3;
const at = (state) => ({ phase: PHASE, round: state.round });
// The trailers of a friction, as the project's `frictions` command reads them.
const FRICTION_TRAILERS = ["Filierai-Divergence", "Filierai-Cause"];
const short = (commit) => commit.slice(0, 12);

/**
 * Takes an approved task through the queue to the integration branch, and closes it.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {import("./platform.mjs").Platform} platform
 * @param {string} id - The task, in the merge phase, with its pull request approved where it needs to be.
 * @param {import("./platform.mjs").PullRequest} request - Its pull request, at the commit the implementation
 *   ended on.
 * @param {{ check?: (root: string, base: string, approved: string | null) => string[], now?: () => Date }} [options] -
 *   `check`: the project's checks, which return what is not green; `approved` is the checks map a person read.
 * @returns {{ events: object[], header: object, notes: string[], failed?: boolean, waits: string | null,
 *   merged?: string }} Every event recorded, the task's header after the last, and `merged`, the commit on the
 *   integration branch. `failed` when the task did not merge: a conflict, or checks that fail.
 */
export function land(line, platform, id, request, { check = projectCheck, ...options } = {}) {
  const { state: before, task, header, events: past } = readTask(line, id);
  const head = before.implementedHead;
  const done = { events: [], header, notes: [], waits: null };
  const record = (drafts, extra = {}) => {
    const result = recordEvents(line, id, (state, ...rest) => {
      if (state.phase !== PHASE || state.round !== before.round || state.implementedHead !== head) throw new Refusal(`${id} moved meanwhile: run the command again`);
      return drafts(state, ...rest);
    }, { ...options, ...extra });
    done.events.push(...result.events);
    if (result.commit) done.commit = result.commit;
    done.header = result.header;
    done.notes.push(...result.notes);
    return result;
  };
  const close = (commit) => {
    const closure = closureReport({ id, header, request, commit, past, state: before });
    record((state) => [
      { type: "merged", actor: "tool", ...at(state), data: { commit } },
      { type: "phase-ended", actor: "tool", ...at(state), outcome: "passed" },
      { type: "closed", actor: "tool", round: state.round },
    ], { files: { "closure.md": closure } });
    done.notes.push(...cleanUp(line, task));
    return { ...done, merged: commit };
  };

  if (!before.mergeQueued) {
    record((state, _task, work) => {
      const ahead = readTasksOnLine(line, work).filter((other) => other.task.id !== id && other.state.phase === PHASE && other.state.mergeQueued);
      // Another run of this command may have queued the task meanwhile.
      if (state.mergeQueued) return [];
      if (ahead.length > 0) throw new Refusal(`${ahead.map((other) => other.task.id).join(", ")} is in the merge queue, which takes one task at a time: run merge ${ahead[0].task.id} first`);
      return [{ type: "merge-queued", actor: "tool", ...at(state) }];
    });
  }

  if (request.state === "merged") {
    if (!request.mergeCommit) throw new Refusal(`the platform does not show yet the commit ${request.url} was merged as: run merge ${id} again`);
    // Only a merge onto the commit the gate checked is the one this tool asked for and did not record.
    const tip = integrationTip(line);
    const onto = tryGit(line.checkout, ["rev-parse", "--verify", "--quiet", `${request.mergeCommit}^^{commit}`]);
    if (before.mergeGatePassed && before.mergeGateBase !== null && onto.ok && onto.stdout === before.mergeGateBase) return close(request.mergeCommit);
    return afterAMergeOnThePlatform(tip);
  }

  for (let moves = 0; moves < MAX_MOVES; moves += 1) {
    const tip = integrationTip(line);
    const trial = trialMerge(line, task, head, tip);
    let problems;
    try {
      if (trial.conflicts) return conflict(`the branch conflicts with ${line.integration} at ${short(tip)}: ${trial.conflicts.join(", ")}`);
      problems = check(trial.path, tip, before.checksRead);
    } finally {
      trial.remove();
    }
    if (problems.length > 0) {
      return conflict(`merged with ${line.integration} at ${short(tip)}, the code fails its checks:\n${problems.join("\n")}`, problems.join("\n"));
    }
    record((state) => [gateChecked(state, "passed", undefined, tip)]);
    if (integrationTip(line) !== tip) continue;
    const { method } = line.config.integration;
    platform.mergePullRequest(request.number, { method, head, ...(method === "squash" ? frictionBody(line, tip, head) : {}) });
    const merged = platform.pullRequest(branchOf(task));
    if (merged?.state !== "merged" || !merged.mergeCommit) throw new Refusal(`the platform does not show ${request.url} as merged yet: run merge ${id} again`);
    return close(merged.mergeCommit);
  }
  return { ...done, waits: `${line.integration} to stay still: it moved ${MAX_MOVES} times while the merged code was checked; run merge ${id} again` };

  function gateChecked(state, outcome, reason, base) {
    const data = { gate: GATE, attempt: state.mergeAttempts + 1, head, ...(base ? { base } : {}) };
    return { type: "gate-checked", actor: "tool", ...at(state), outcome, ...(reason ? { reason } : {}), data };
  }

  /** The task does not merge: it goes back to implementation, or to a person the second time. */
  function conflict(reason, held) {
    record((state) => [
      ...(held ? [gateChecked(state, "held", held)] : []),
      { type: "merge-conflict", actor: "tool", ...at(state), reason },
      { type: "phase-ended", actor: "tool", ...at(state), outcome: "failed", reason },
      ...(state.conflicts >= 1 ? [{ type: "escalated", actor: "tool", round: state.round, reason: `${id} did not merge a second time`, data: { limit: "conflict" } }] : []),
    ]);
    return { ...done, failed: true };
  }

  /** A person merged the pull request on the platform: the checks run on the integration branch as it is. */
  function afterAMergeOnThePlatform(tip) {
    if (!tryGit(line.checkout, ["merge-base", "--is-ancestor", request.mergeCommit, tip]).ok) {
      throw new Refusal(`${request.url} was merged as ${short(request.mergeCommit)}, which is not on ${line.integration}: the tool cannot check the merged code`);
    }
    const trial = trialWorktree(line, task, tip);
    let problems;
    try {
      // From where the task's branch left the integration branch: everything the merge brought, whatever the
      // method, and never less.
      const fork = tryGit(line.checkout, ["merge-base", head, request.mergeCommit]);
      if (!fork.ok) throw new Refusal(`the tool cannot tell what ${request.url} brought to ${line.integration}: ${short(head)} and ${short(request.mergeCommit)} share no history`);
      problems = check(trial.path, fork.stdout, before.checksRead);
    } finally {
      trial.remove();
    }
    if (problems.length === 0) {
      record((state) => [gateChecked(state, "passed")]);
      return close(request.mergeCommit);
    }
    record((state) => [gateChecked(state, "held", problems.join("\n"))]);
    const waits = `${line.integration} to pass its checks: ${request.url} was merged on the platform and the code fails them; fix ${line.integration} and run merge ${id} again, or a person abandons the task`;
    return { ...done, failed: true, waits };
  }
}

/** The tip of the integration branch, fetched when the line has a remote. */
/**
 * The body of a squash's commit for a task that recorded frictions: a squash keeps one message, and the platform's
 * own may leave the trailers out of its last paragraph, where the project's `frictions` command reads them.
 *
 * @returns {{ body?: string }} The trailers of the task's commits, oldest first; nothing when there are none.
 */
function frictionBody(line, tip, head) {
  const format = `--format=%(trailers:${FRICTION_TRAILERS.map((key) => `key=${key}`).join(",")},only=true,unfold=true)`;
  const trailers = git(line.checkout, ["log", "--reverse", format, `${tip}..${head}`]).split("\n").filter((text) => text.trim() !== "");
  return trailers.length > 0 ? { body: trailers.join("\n") } : {};
}

function integrationTip(line) {
  if (line.remote) {
    const fetched = tryGit(line.checkout, ["fetch", "--quiet", line.remote, `+refs/heads/${line.integration}:refs/remotes/${line.remote}/${line.integration}`]);
    if (!fetched.ok) throw new Refusal(`${line.integration} could not be fetched from ${line.remote}, so the tool cannot check what the task merges into: ${fetched.stderr.trim().split("\n").at(-1)}`);
  }
  return git(line.checkout, ["rev-parse", "--verify", `${line.integrationRef}^{commit}`]);
}

/** A worktree of its own at a commit, on no branch, for a check that must not touch the task's. */
function trialWorktree(line, task, commit) {
  const path = join(line.checkout, TRIALS, task.folder);
  const remove = () => {
    tryGit(line.checkout, ["worktree", "remove", "--force", path]);
    if (existsSync(path)) rmSync(path, { recursive: true, force: true });
    tryGit(line.checkout, ["worktree", "prune"]);
  };
  remove();
  try {
    git(line.checkout, ["worktree", "add", "--quiet", "--detach", path, commit]);
  } catch (error) {
    if (!(error instanceof GitError)) throw error;
    throw new Refusal(`the worktree for the merged code cannot be created at ${TRIALS}/${task.folder}: ${error.message}`);
  }
  return { path, remove };
}

/**
 * Merges the integration branch into a copy of the task's branch, as a commit: the project's checks compare
 * the code with the integration branch from that commit.
 *
 * @returns {{ path: string, conflicts: string[] | null, remove: () => void }}
 */
function trialMerge(line, task, head, tip) {
  const trial = trialWorktree(line, task, head);
  // The commit is thrown away with the worktree: it needs no signature.
  const identity = ["-c", "user.name=filierai line", "-c", "user.email=filierai-line@localhost", "-c", "commit.gpgsign=false"];
  const merged = tryGit(trial.path, [...identity, "merge", "--quiet", "--no-ff", "--no-edit", "-m", `Trial merge of ${line.integration}`, tip]);
  if (merged.ok) return { ...trial, conflicts: null };
  const unmerged = tryGit(trial.path, ["diff", "--name-only", "--diff-filter=U"]).stdout.split("\n").filter(Boolean);
  if (unmerged.length === 0) {
    trial.remove();
    throw new Refusal(`${line.integration} could not be merged into a copy of ${branchOf(task)}: ${merged.stderr.trim().split("\n").at(-1)}`);
  }
  return { ...trial, conflicts: unmerged };
}

/** What a closed task still has in the checkout: its worktree, its local branch. */
export function leftBehind(line, task) {
  return existsSync(workspaceOf(line, task)) || tryGit(line.checkout, ["rev-parse", "--verify", "--quiet", `refs/heads/${branchOf(task)}`]).ok;
}

/**
 * After the merge: the task's worktree and local branch go, and the checkout learns the new integration branch.
 * A worktree that holds work nobody committed stays, with its branch.
 *
 * @returns {string[]} Notes on what could not be done.
 */
export function cleanUp(line, task) {
  const notes = [];
  const path = workspaceOf(line, task);
  const branch = branchOf(task);
  const kept = existsSync(path) ? uncommittedIn(path) : [];
  if (kept.length > 0) notes.push(`the worktree ${path} holds work that is not committed (${kept.slice(0, 5).join(", ")}): it stays, with the branch ${branch}; remove them when the work is saved, or run merge ${task.id} again`);
  else if (existsSync(path) && !tryGit(line.checkout, ["worktree", "remove", "--force", path]).ok) notes.push(`the worktree ${path} could not be removed: remove it with git worktree remove`);
  else if (tryGit(line.checkout, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok && !tryGit(line.checkout, ["branch", "--quiet", "-D", branch]).ok) {
    notes.push(`the local branch ${branch} could not be deleted`);
  }
  try {
    integrationTip(line);
  } catch (error) {
    if (!error?.expected && !(error instanceof GitError)) throw error;
    notes.push(error.message);
  }
  return notes;
}

/** `closure.md`: what a reader needs to find the change, and how the task went. */
function closureReport({ id, header, request, commit, past, state }) {
  const ended = past.filter((event) => event.type === "phase-ended");
  const count = (type) => past.filter((event) => event.type === type).length;
  const failedReviews = ended.filter((event) => event.outcome === "failed" && ["review", "human-review"].includes(event.phase)).length;
  return [
    `# ${id} · ${header.title}`,
    "",
    `- Merged as: ${commit}`,
    `- Pull request: ${request.url}`,
    `- Source: ${header.source}`,
    `- Area: ${header.category}`,
    `- Threshold: ${header.threshold.confirmed}`,
    `- Rounds: ${state.round}`,
    `- Reviews failed: ${failedReviews}`,
    `- Merge conflicts: ${count("merge-conflict")}`,
    `- Escalations: ${count("escalated")}`,
    "",
    "## Phases",
    "",
    "| Round | Phase | Outcome | Ended |",
    "|---|---|---|---|",
    ...ended.map((event) => `| ${event.round} | ${event.phase} | ${event.outcome} | ${event.at} |`),
    `| ${state.round} | ${PHASE} | passed | – |`,
    "",
  ].join("\n");
}
