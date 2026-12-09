// The hosting platform, behind one small module: what the line asks of it, and GitHub's answer through its
// command-line client. Tests and scripted runs replace it with a stand-in, so that none needs the network.

import { spawnSync } from "node:child_process";
import { Refusal, tryGit } from "./git.mjs";

/**
 * @typedef {object} PullRequest
 * @property {number} number
 * @property {string} url
 * @property {"open" | "merged" | "closed"} state
 * @property {boolean} draft
 * @property {string} head - The commit the pull request is at.
 * @property {string | null} mergeCommit - The commit on the base branch, once merged.
 * @property {{ login: string, commit: string }[]} approvals - The approving reviews, each with the commit it is on.
 * @property {boolean} required - The reviews the platform requires for the base branch are all given.
 *
 * @typedef {object} Platform
 * @property {string} name
 * @property {() => string} account - The login of the account that is signed in.
 * @property {(branch: string) => PullRequest | null} pullRequest - The pull request of a branch: the open one,
 *   else the latest.
 * @property {(request: { branch: string, base: string, title: string, body: string }) => PullRequest}
 *   openPullRequest - Opens a draft pull request.
 * @property {(number: number) => void} markReady - Takes a pull request out of draft.
 * @property {(number: number, how: { method: "squash" | "merge" | "rebase", head: string, body?: string }) => void}
 *   mergePullRequest - Merges a pull request, only if it is at `head`. The task's branch is left alone. `body`,
 *   when given, is the body of the merge's commit; without it the platform writes its own.
 */

const GH_TIMEOUT_MS = 60_000;
const FIELDS = "number,url,state,isDraft,headRefOid,mergeCommit,reviews,reviewDecision,isCrossRepository";

/** Runs the platform's client; it gets no standard input, and a call that hangs is given up. */
function client(cwd, args) {
  const result = spawnSync("gh", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: GH_TIMEOUT_MS });
  return { ok: result.status === 0, stdout: result.stdout ?? "", detail: result.error?.message ?? result.stderr?.trim().split("\n").at(-1) ?? "" };
}

/** The approving reviews that still stand: for each account its last review that says something, when it approves. */
function standingApprovals(reviews) {
  const last = new Map();
  const inOrder = [...reviews].sort((one, other) => String(one.submittedAt ?? "").localeCompare(String(other.submittedAt ?? "")));
  for (const review of inOrder) {
    if (review.author?.login && review.state !== "COMMENTED" && review.state !== "PENDING") last.set(review.author.login, review);
  }
  return [...last.values()].filter((review) => review.state === "APPROVED").map((review) => ({ login: review.author.login, commit: review.commit?.oid ?? "" }));
}

/** A pull request as the line reads it, from the client's JSON. */
export function readPullRequest(found) {
  return {
    number: found.number,
    url: found.url,
    state: found.state.toLowerCase(),
    draft: found.isDraft === true,
    head: found.headRefOid,
    mergeCommit: found.mergeCommit?.oid ?? null,
    approvals: standingApprovals(found.reviews ?? []),
    required: found.reviewDecision === "APPROVED",
  };
}

/**
 * GitHub, through `gh`.
 *
 * @param {string} cwd - The folder `gh` runs in.
 * @param {(cwd: string, args: string[]) => { ok: boolean, stdout: string, detail: string }} [run] - How to run
 *   the client.
 * @returns {Platform}
 */
export function github(cwd, run = client) {
  const ask = (what, args) => {
    const result = run(cwd, args);
    if (!result.ok) throw new Refusal(`GitHub did not ${what}${result.detail ? `: ${result.detail}` : ""}`);
    return result.stdout;
  };
  const platform = {
    name: "github",
    account() {
      const result = run(cwd, ["api", "user", "--jq", ".login"]);
      const login = result.ok ? result.stdout.trim() : "";
      if (login === "") {
        throw new Refusal(`the tool cannot tell which GitHub account is signed in: run gh auth status${result.detail ? ` (${result.detail})` : ""}`);
      }
      return login;
    },
    pullRequest(branch) {
      const answer = ask(`list the pull requests of ${branch}`, ["pr", "list", "--head", branch, "--state", "all", "--limit", "50", "--json", FIELDS]);
      let all;
      try {
        all = JSON.parse(answer);
      } catch {
        throw new Refusal(`GitHub did not list the pull requests of ${branch}: its answer cannot be read (${answer.slice(0, 200)})`);
      }
      if (!Array.isArray(all)) throw new Refusal(`GitHub did not list the pull requests of ${branch}: its answer is not a list`);
      // The filter is by branch name alone: a fork's branch of the same name is not the task's.
      const listed = all.filter((entry) => entry.isCrossRepository !== true);
      const found = listed.find((entry) => entry.state === "OPEN") ?? listed.sort((one, other) => other.number - one.number)[0];
      return found ? readPullRequest(found) : null;
    },
    openPullRequest({ branch, base, title, body }) {
      ask(`open a pull request for ${branch}`, ["pr", "create", "--draft", "--head", branch, "--base", base, "--title", title, "--body", body]);
      const opened = platform.pullRequest(branch);
      if (opened?.state !== "open") throw new Refusal(`GitHub shows no open pull request for ${branch} after opening one`);
      return opened;
    },
    markReady(number) {
      ask(`mark the pull request ${number} ready`, ["pr", "ready", String(number)]);
    },
    mergePullRequest(number, { method, head, body }) {
      ask(`merge the pull request ${number}`, ["pr", "merge", String(number), `--${method}`, "--match-head-commit", head, ...(body ? ["--body", body] : [])]);
    },
  };
  return platform;
}

/**
 * A stand-in for tests and scripted runs. It keeps its pull requests in memory and reads their commits from a
 * local repository, which a real platform would have been pushed to.
 *
 * @param {string} account - The account that is signed in.
 * @param {{ repo?: string }} [options] - `repo`: the repository whose branches the pull requests are of.
 * @returns {Platform & { review: (branch: string, login: string, commit?: string) => void, withdraw: (branch:
 *   string, login: string) => void, require: (branch: string) => void, settle: (branch: string, state: "merged"
 *   | "closed") => void }} With `review`, which gives a pull request an approving review; `withdraw`, which
 *   replaces an account's review with a request for changes; `require`, which marks the reviews the platform
 *   requires as given; `settle`, which merges or closes a pull request as a person would on the platform.
 */
export function standIn(account, { repo } = {}) {
  const requests = new Map();
  let count = 0;
  const plumbing = (args) => {
    const result = tryGit(repo, ["-c", "user.name=stand-in", "-c", "user.email=stand-in@localhost", ...args]);
    if (!result.ok) throw new Refusal(`the stand-in platform could not merge: ${result.stderr.trim() || result.stdout.trim()}`);
    return result.stdout;
  };
  // What the platform does at a merge, on the repository it was given: one commit on the base branch, with the
  // task's branch as a second parent only for the `merge` method.
  const landOn = (kept, head, method, body) => {
    const base = plumbing(["rev-parse", "--verify", `refs/heads/${kept.base}^{commit}`]);
    const tree = plumbing(["merge-tree", "--write-tree", base, head]).split("\n")[0];
    const parents = method === "merge" ? ["-p", base, "-p", head] : ["-p", base];
    const commit = plumbing(["commit-tree", tree, ...parents, "-m", `${kept.title} (#${kept.number})`, ...(body ? ["-m", body] : [])]);
    plumbing(["update-ref", `refs/heads/${kept.base}`, commit, base]);
    Object.assign(kept, { state: "merged", head, mergeCommit: commit });
  };
  const headOf = (branch) => {
    if (!repo) throw new Refusal("the stand-in platform was given no repository, so it holds no pull requests");
    const head = tryGit(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    if (!head.ok) throw new Refusal(`the stand-in platform has no branch ${branch}`);
    return head.stdout;
  };
  const shown = (branch) => {
    const kept = requests.get(branch);
    if (!kept) return null;
    const { base: _base, title: _title, ...seen } = kept;
    return { ...seen, head: kept.state === "open" ? headOf(branch) : kept.head, approvals: [...kept.approvals] };
  };
  const byNumber = (number) => [...requests.values()].find((kept) => kept.number === number);
  return {
    name: "stand-in",
    account: () => account,
    pullRequest: shown,
    openPullRequest({ branch, base, title }) {
      count += 1;
      const number = count;
      requests.set(branch, { base, title, number, url: `stand-in://pull/${number}`, state: "open", draft: true, head: headOf(branch), mergeCommit: null, approvals: [], required: false });
      return shown(branch);
    },
    markReady(number) {
      byNumber(number).draft = false;
    },
    mergePullRequest(number, { method, head, body }) {
      const kept = byNumber(number);
      const branch = [...requests.keys()].find((name) => requests.get(name) === kept);
      if (kept.state !== "open" || kept.draft) throw new Refusal(`the stand-in platform does not merge the pull request ${number}: it is ${kept.draft ? "a draft" : kept.state}`);
      if (headOf(branch) !== head) throw new Refusal(`the stand-in platform does not merge the pull request ${number}: its head is not ${head}`);
      landOn(kept, head, method, body);
    },
    review(branch, login, commit = headOf(branch)) {
      requests.get(branch).approvals.push({ login, commit });
    },
    withdraw(branch, login) {
      const kept = requests.get(branch);
      kept.approvals = kept.approvals.filter((approval) => approval.login !== login);
    },
    require(branch) {
      requests.get(branch).required = true;
    },
    settle(branch, state) {
      const kept = requests.get(branch);
      if (state === "merged") landOn(kept, headOf(branch), "squash");
      else Object.assign(kept, { state, head: headOf(branch) });
    },
  };
}
