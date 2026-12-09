// The way to the integration branch: the task's branch is pushed and gets a draft pull request when its
// implementation passes; in the merge phase a person approves the pull request, where the treatment asks for it.
//
// Everything here is about one commit, the one the last implementation ended on: it is what is pushed, what the
// pull request shows, and what an approval is on.

import { pastReworks, treatmentOf } from "./chain-rules.mjs";
import { rolesOf } from "./documents.mjs";
import { GitError, Refusal, git } from "./git.mjs";
import { cleanUp, land, leftBehind } from "./queue.mjs";
import { readTask, recordEvents } from "./tasks.mjs";
import { branchOf, headOf, requireWorkspace, uncommittedIn } from "./workspace.mjs";

const PHASE = "merge";
const SUBJECT = "pull-request";
const at = (state) => ({ phase: PHASE, round: state.round });

/**
 * The commit a task's merge is about, which must be what its worktree holds.
 *
 * @throws {Refusal} When no implementation has passed, or the worktree is at another commit or holds more.
 */
function implemented(line, state, task) {
  const id = task.id;
  if (state.implementedHead === null) {
    throw new Refusal(`no implementation of ${id} has passed its gate since the last one started: there is no commit to merge; a person restarts it from implementation`);
  }
  const path = requireWorkspace(line, task);
  const back = `bring the branch back to ${state.implementedHead.slice(0, 12)}`;
  if (headOf(path) !== state.implementedHead) throw new Refusal(`the branch of ${id} moved after its implementation ended: ${back}`);
  const uncommitted = uncommittedIn(path);
  if (uncommitted.length > 0) throw new Refusal(`the worktree of ${id} holds work that is not committed (${uncommitted.slice(0, 5).join(", ")}): remove it`);
  return { head: state.implementedHead, path };
}

/**
 * Pushes a task's branch and makes sure it has an open pull request to the integration branch, a draft when it
 * is new. Running it again pushes what is new and opens nothing.
 *
 * The branch on the remote is the line's: the push replaces what is there, so a rework that rebased the branch
 * is published like any other.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {import("./platform.mjs").Platform} platform
 * @param {string} id - The task.
 * @returns {import("./platform.mjs").PullRequest} The pull request, at the commit the implementation ended on.
 * @throws {Refusal} When there is no commit to publish, the push fails, or the platform does.
 */
export function publish(line, platform, id) {
  const { state, task, header } = readTask(line, id);
  const { head, path } = implemented(line, state, task);
  const branch = branchOf(task);
  const found = platform.pullRequest(branch);
  // A pull request merged on the platform at this commit is the task's; one merged at another is an earlier
  // round's. Nothing is pushed after the merge: the platform may have removed the branch.
  if (found?.state === "merged" && found.head === head) return found;
  if (line.remote) {
    try {
      // The project's hooks run for this push, in the task's worktree: it is the project's code, not the line's
      // state, and a hook that tests the working tree must test the task's.
      git(path, ["push", "--quiet", "--force", line.remote, `${head}:refs/heads/${branch}`], { hooks: true });
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      throw new Refusal(`the branch ${branch} could not be pushed to ${line.remote}: ${error.message}`);
    }
  }
  // The platform shows the push a moment later: the pull request is read again after it.
  const shown = line.remote ? platform.pullRequest(branch) : found;
  const request = shown?.state === "open" ? shown : platform.openPullRequest({ branch, base: line.integration, title: header.title, body: describe(id, header) });
  if (request.head !== head) throw new Refusal(`the pull request ${request.url} is at ${request.head.slice(0, 12)}, not at the commit the implementation ended on, ${head.slice(0, 12)}`);
  return request;
}

/** The text of a task's pull request. */
function describe(id, header) {
  return [`Task ${id} of the line: ${header.title}`, "", `- Source: ${header.source}`, `- Area: ${header.category}`, `- Threshold: ${header.threshold.confirmed}`].join("\n");
}

/**
 * `merge`: takes a task in the merge phase one step further, and is run again until the task leaves the phase.
 * Where the treatment asks for a pull request, it marks the request ready and asks for the approval, then reads
 * the approving reviews from the platform.
 *
 * @param {object} line
 * @param {import("./platform.mjs").Platform} platform
 * @param {string} id - The task.
 * Once the pull request is approved, or at once where the treatment asks for no approval, the task goes through
 * the merge queue and closes: see `land`.
 *
 * @param {{ now?: () => Date, check?: (root: string, base: string) => string[] }} [options]
 * @returns {object} What `recordEvents` returns, with `pullRequest` and `waits`: what the task waits for, in
 *   words, or null; `failed` when the task did not merge; `merged`, the commit on the integration branch.
 */
export function merge(line, platform, id, { check, ...options } = {}) {
  const { state: before, task, header } = readTask(line, id);
  if (task.archived) {
    // A run that stopped after the task closed left its worktree and branch: this one removes them.
    if (header.status !== "closed" || !leftBehind(line, task)) throw new Refusal(`the task ${id} has left the line`);
    return { events: [], header, notes: cleanUp(line, task), pullRequest: null, waits: null, cleaned: true };
  }
  if (before.phase !== PHASE) throw new Refusal(`${id} is not in ${PHASE}: start ${id} ${PHASE} comes first`);
  const request = publish(line, platform, id);
  const mode = treatmentOf(line, before).merge;
  const needsApproval = mode !== "auto" && !before.pullRequestApproved;

  // Ready in every mode: the platform merges no draft.
  if (request.state === "open" && request.draft) platform.markReady(request.number);
  let waits = null;
  const result = recordEvents(
    line,
    id,
    (state) => {
      if (state.phase !== PHASE || state.round !== before.round) throw new Refusal(`${id} moved meanwhile: run the command again`);
      if (mode === "auto" || state.pullRequestApproved) return [];
      if (state.approvalOpen !== SUBJECT) {
        waits = waitingFor(mode, id, request);
        return [{ type: "approval-requested", actor: "tool", ...at(state), data: { subject: SUBJECT } }];
      }
      const approver = approverOf(line, request, state.implementedHead);
      if (approver === null || (mode === "pull-request-codeowners" && !request.required)) {
        waits = waitingFor(mode, id, request);
        return [];
      }
      return [{ type: "approval", actor: `person:${approver.role}`, ...at(state), outcome: "approved", reason: `review of ${approver.login} on ${request.url}`, data: { subject: SUBJECT } }];
    },
    options,
  );
  if (waits !== null || result.events.some((event) => event.type === "approval-requested")) return { ...result, pullRequest: request, waits };
  const landed = land(line, platform, id, request, { ...options, ...(check ? { check } : {}) });
  return { ...landed, events: [...result.events, ...landed.events], notes: [...result.notes, ...landed.notes], pullRequest: request };
}

const waitingFor = (mode, id, request) =>
  mode === "pull-request-codeowners"
    ? `the reviews the code owners file requires on ${request.url}, one of them from an account that holds a role`
    : `an approving review on ${request.url} from an account that holds a role, or answer ${id} pull-request from a person`;

/** The first approving review on the commit from an account that holds a role, as login and role; or null. */
function approverOf(line, request, head) {
  for (const { login, commit } of request.approvals) {
    const [role] = rolesOf(line.roles, login);
    if (commit === head && role) return { login, role };
  }
  return null;
}

/**
 * A person's answer about the pull request, given to the tool instead of on the platform: what a project with
 * one maintainer uses, since the platform does not let the author of a pull request approve it.
 */
export function pullRequestAnswer(line, platform, state, id, { actor, approve, reason }) {
  if (state.approvalOpen !== SUBJECT) throw new Refusal(`${id} has no request about its pull request waiting for an answer`);
  const approval = { type: "approval", actor, ...at(state), outcome: approve ? "approved" : "rejected", ...(reason ? { reason } : {}), data: { subject: SUBJECT } };
  if (!approve) {
    const failed = { type: "phase-ended", actor: "tool", ...at(state), outcome: "failed", reason: `the pull request was rejected: ${reason}` };
    return [approval, failed, ...pastReworks(line, state, "the pull request")];
  }
  if (treatmentOf(line, state).merge === "pull-request-codeowners") {
    throw new Refusal(`the pull request of ${id} is approved by the code owners on the platform: run merge ${id} again when they have`);
  }
  const { task } = readTask(line, id);
  const request = platform.pullRequest(branchOf(task));
  const { head } = implemented(line, state, task);
  if (!["open", "merged"].includes(request?.state) || request.head !== head) {
    throw new Refusal(`the pull request of ${id} is not open at ${head.slice(0, 12)}, the commit the implementation ended on: run merge ${id}`);
  }
  return [approval];
}
