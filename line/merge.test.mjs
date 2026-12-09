import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { answer, end, next, restart, start } from "./chain.mjs";
import { merge, publish } from "./merge.mjs";
import { github, readPullRequest, standIn } from "./platform.mjs";
import { checks, verdict } from "./review.mjs";
import { checkState, readTask } from "./tasks.mjs";
import { AS_OWNER, change, commit, implementing } from "./testing/implementing.mjs";
import { OWNER, gitIn } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const types = (result) => result.events.map((event) => event.type);
const BRANCH = "task/t-0001-cancel-an-order-twice";
const LOW_MERGE = "approvals: []\n    merge: pull-request";

/** A task whose implementation ended on one commit, with the platform that got its branch. */
function implemented(t, options = {}) {
  const { account = OWNER.account, ...rest } = options;
  const made = implementing(t, { remote: true, ...rest });
  const platform = standIn(account, { repo: made.bare });
  commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
  const ended = end(made.line, made.id, "implementation", { platform });
  return { ...made, platform, ended };
}

/** The same task, taken through its review to the start of the merge phase. */
function merging(t, options) {
  const made = implemented(t, options);
  const { line, id, platform } = made;
  start(line, id, "review");
  checks(line, id);
  const dir = mkdtempSync(join(tmpdir(), "filierai-verdict-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const criteria = ["ac-1", "ac-2", "ac-3"].map((criterion) => {
    writeFileSync(join(dir, `${criterion}.txt`), "proof\n");
    return { id: criterion, verdict: "satisfied", evidence: `${criterion}.txt` };
  });
  verdict(line, platform, id, `---\n${JSON.stringify({ task: id, reviewer: "independent", findings: 0, criteria })}\n---\n`, { dir });
  start(line, id, "merge");
  return made;
}

describe("a task's branch, once its implementation has passed", () => {
  it("is pushed, and gets a draft pull request to the integration branch", (t) => {
    const { ended, bare, worktree, platform } = implemented(t);
    const head = gitIn(worktree, "rev-parse", "HEAD");
    assert.equal(gitIn(bare, "rev-parse", BRANCH), head);
    assert.deepEqual([ended.pullRequest.state, ended.pullRequest.draft, ended.pullRequest.head], ["open", true, head]);
    assert.equal(platform.pullRequest(BRANCH).number, ended.pullRequest.number);
  });

  it("keeps its pull request when it is published again", (t) => {
    const { line, id, platform, ended } = implemented(t);
    assert.equal(publish(line, platform, id).number, ended.pullRequest.number);
  });

  it("is published again after a rework that rewrote it, in the same pull request", (t) => {
    const { line, id, platform, worktree, bare } = merging(t);
    merge(line, platform, id);
    answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: false, reason: "rebase it" });
    start(line, id);
    gitIn(worktree, "commit", "--quiet", "--amend", "-m", "the refund, again");
    const ended = end(line, id, "implementation", { platform });
    const head = gitIn(worktree, "rev-parse", "HEAD");
    assert.deepEqual([ended.notes, ended.pullRequest.number, ended.pullRequest.head, gitIn(bare, "rev-parse", BRANCH)], [[], 1, head, head]);
  });

  it("is pushed from its own worktree, where the project's hook finds the task's code", (t) => {
    const made = implementing(t, { remote: true });
    const platform = standIn(OWNER.account, { repo: made.bare });
    const hooks = join(made.checkout, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "pre-push"), `#!/bin/sh\ngit rev-parse --abbrev-ref HEAD > "${made.root}/pushed-from"\n`, { mode: 0o755 });
    commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    end(made.line, made.id, "implementation", { platform });
    assert.equal(readFileSync(join(made.root, "pushed-from"), "utf8").trim(), BRANCH);
  });

  it("gets a new pull request when the one it had was merged or closed at another commit", (t) => {
    const { line, id, platform, worktree } = merging(t);
    merge(line, platform, id);
    platform.settle(BRANCH, "merged");
    assert.equal(publish(line, platform, id).state, "merged");
    answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: false, reason: "merged by mistake, and wrong" });
    start(line, id);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund { }\n" });
    const ended = end(line, id, "implementation", { platform });
    assert.deepEqual([ended.pullRequest.number, ended.pullRequest.state, ended.pullRequest.draft], [2, "open", true]);
  });

  it("leaves a note, and the phase ended, when the platform cannot be reached", (t) => {
    const made = implementing(t);
    commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    const unreachable = { ...standIn(OWNER.account), pullRequest: () => { throw Object.assign(new Error("GitHub did not answer"), { expected: true }); } };
    const ended = end(made.line, made.id, "implementation", { platform: unreachable });
    assert.equal(ended.ended, true);
    assert.match(ended.notes.at(-1), /the branch is not published yet: GitHub did not answer/);
  });

  it("is not published at another commit than the one the implementation ended on", (t) => {
    const { line, id, platform, worktree } = implemented(t);
    commit(worktree, { "src/Billing/Late.cs": "class Late {}\n" });
    assert.throws(() => publish(line, platform, id), refuses(/moved after its implementation ended/));
  });
});

describe("the approval of the pull request", () => {
  it("is asked for when the merge starts, on a pull request that is no longer a draft", (t) => {
    const { line, id, platform } = merging(t);
    const asked = merge(line, platform, id);
    assert.deepEqual([types(asked), asked.events[0].data, asked.header.status], [["approval-requested"], { subject: "pull-request" }, "waiting"]);
    assert.equal(platform.pullRequest(BRANCH).draft, false);
    assert.match(asked.waits, /an approving review on stand-in:\/\/pull\/1 from an account that holds a role, or answer t-0001 pull-request/);
    assert.equal(next(line, id).command, `merge ${id} | answer ${id} pull-request`);
    assert.deepEqual(types(merge(line, platform, id)), []);
  });

  it("is read from the platform: a review on the implemented commit, by an account that holds a role", (t) => {
    const { line, id, platform, worktree } = merging(t, { account: "the-author" });
    merge(line, platform, id);
    platform.review(BRANCH, "a-passer-by");
    platform.review(BRANCH, OWNER.account);
    platform.withdraw(BRANCH, OWNER.account);
    platform.review(BRANCH, OWNER.account, "0000000000000000000000000000000000000000");
    assert.deepEqual(types(merge(line, platform, id)), []);

    platform.review(BRANCH, OWNER.account, gitIn(worktree, "rev-parse", "HEAD"));
    const approved = merge(line, platform, id);
    assert.deepEqual(types(approved), ["approval"]);
    assert.deepEqual([approved.events[0].actor, approved.events[0].outcome], [`person:${OWNER.role}`, "approved"]);
    assert.equal(readTask(line, id).state.pullRequestApproved, true);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("is given to the tool by a person who holds a role", (t) => {
    const { line, id, platform } = merging(t);
    assert.throws(() => answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: true }), refuses(/has no request about its pull request/));
    merge(line, platform, id);
    const approved = answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: true });
    assert.deepEqual([types(approved), approved.events[0].actor], [["approval"], `person:${OWNER.role}`]);
  });

  it("when rejected, sends the task back to implementation as a rework, not as a conflict", (t) => {
    const { line, id, platform } = merging(t);
    merge(line, platform, id);
    const rejected = answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: false, reason: "the name is wrong" });
    assert.deepEqual(types(rejected), ["approval", "phase-ended"]);
    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => [phase, round, data.cause]), [["implementation", 2, "rework"]]);
    assert.equal(readTask(line, id).state.conflicts, 0);
  });

  it("with code owners, waits for the reviews the platform requires, and an answer to the tool is not enough", (t) => {
    const { line, id, platform } = merging(t, { files: change(LOW_MERGE, "approvals: []\n    merge: pull-request-codeowners") });
    assert.match(merge(line, platform, id).waits, /the reviews the code owners file requires/);
    assert.equal(next(line, id).command, `merge ${id}`);
    assert.throws(() => answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: true }), refuses(/approved by the code owners on the platform/));
    platform.review(BRANCH, OWNER.account);
    assert.deepEqual(types(merge(line, platform, id)), []);
    platform.require(BRANCH);
    assert.deepEqual(types(merge(line, platform, id)), ["approval"]);
  });

  it("is not asked for where the treatment merges without a person", (t) => {
    const auto = (files) => change(LOW_MERGE, "approvals: []\n    merge: auto")(change("confirm: auto", "confirm: person")(files));
    const { line, id, platform } = merging(t, { files: auto });
    const result = merge(line, platform, id);
    assert.deepEqual([types(result), result.waits, platform.pullRequest(BRANCH).draft], [[], null, false]);
  });

  it("is refused outside the merge phase", (t) => {
    const { line, id, platform } = implemented(t);
    assert.throws(() => merge(line, platform, id), refuses(/is not in merge/));
  });

  it("is refused for a task a person restarted into merge with no implemented commit", (t) => {
    const made = implementing(t, { remote: true, files: change("max_holds: 3", "max_holds: 1") });
    const platform = standIn(OWNER.account, { repo: made.bare });
    writeFileSync(join(made.worktree, "left.txt"), "x\n");
    end(made.line, made.id, "implementation");
    end(made.line, made.id, "implementation");
    restart(made.line, platform, made.id, "merge", { ...AS_OWNER, reason: "skip it all" });
    assert.throws(() => merge(made.line, platform, made.id), refuses(/no implementation of t-0001 has passed its gate/));
  });
});

describe("GitHub, through its client", () => {
  const listed = [
    { number: 4, url: "https://example.test/pull/4", state: "CLOSED", isDraft: false, headRefOid: "a".repeat(40), mergeCommit: null, reviews: [], reviewDecision: "" },
    {
      number: 7,
      url: "https://example.test/pull/7",
      state: "OPEN",
      isDraft: true,
      headRefOid: "b".repeat(40),
      mergeCommit: null,
      reviews: [
        { author: { login: "example-user" }, state: "APPROVED", commit: { oid: "b".repeat(40) } },
        { author: { login: "someone" }, state: "CHANGES_REQUESTED", commit: { oid: "b".repeat(40) } },
        { author: { login: "fickle" }, state: "APPROVED", submittedAt: "2026-01-02T10:00:00Z", commit: { oid: "b".repeat(40) } },
        { author: { login: "fickle" }, state: "COMMENTED", submittedAt: "2026-01-02T12:00:00Z", commit: { oid: "b".repeat(40) } },
        { author: { login: "fickle" }, state: "CHANGES_REQUESTED", submittedAt: "2026-01-02T11:00:00Z", commit: { oid: "b".repeat(40) } },
      ],
      reviewDecision: "APPROVED",
    },
  ];

  it("reads the open pull request of a branch, with its approving reviews", () => {
    const calls = [];
    const platform = github("/project", (cwd, args) => {
      calls.push(args);
      return { ok: true, stdout: JSON.stringify(listed), detail: "" };
    });
    const found = platform.pullRequest("task/t-0001-x");
    assert.deepEqual(calls[0].slice(0, 6), ["pr", "list", "--head", "task/t-0001-x", "--state", "all"]);
    assert.deepEqual(found, { number: 7, url: "https://example.test/pull/7", state: "open", draft: true, head: "b".repeat(40), mergeCommit: null, approvals: [{ login: "example-user", commit: "b".repeat(40) }], required: true });
    assert.equal(readPullRequest(listed[0]).required, false);
  });

  it("opens a draft, marks it ready, and refuses with what the client says when it fails", () => {
    const calls = [];
    const platform = github("/project", (cwd, args) => {
      calls.push(args);
      return { ok: true, stdout: JSON.stringify(listed), detail: "" };
    });
    platform.openPullRequest({ branch: "task/t-0001-x", base: "dev", title: "Cancel twice", body: "Task t-0001" });
    assert.deepEqual(calls[0], ["pr", "create", "--draft", "--head", "task/t-0001-x", "--base", "dev", "--title", "Cancel twice", "--body", "Task t-0001"]);
    platform.markReady(7);
    assert.deepEqual(calls.at(-1), ["pr", "ready", "7"]);

    const failing = github("/project", () => ({ ok: false, stdout: "", detail: "HTTP 401" }));
    assert.throws(() => failing.pullRequest("task/t-0001-x"), refuses(/GitHub did not list the pull requests of task\/t-0001-x: HTTP 401/));
    assert.throws(() => failing.account(), refuses(/cannot tell which GitHub account is signed in/));
    assert.equal(github("/project", () => ({ ok: true, stdout: "[]", detail: "" })).pullRequest("x"), null);
    assert.throws(() => github("/project", () => ({ ok: true, stdout: "not json", detail: "" })).pullRequest("x"), refuses(/its answer cannot be read/));
  });

  it("leaves aside the pull request of a fork's branch of the same name", () => {
    const fromFork = [{ ...listed[1], number: 9, isCrossRepository: true }, { ...listed[0], isCrossRepository: false }];
    assert.equal(github("/project", () => ({ ok: true, stdout: JSON.stringify(fromFork), detail: "" })).pullRequest("x").number, 4);
  });
});
