import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { answer, end, next, start } from "./chain.mjs";
import { merge } from "./merge.mjs";
import { checks, verdict } from "./review.mjs";
import { checkState, readTask } from "./tasks.mjs";
import { AS_OWNER, addTask, change, commit } from "./testing/implementing.mjs";
import { BRANCH, merging, passedVerdict } from "./testing/merging.mjs";
import { INTEGRATION, OWNER, gitIn } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const types = (result) => result.events.map((event) => event.type);
const AUTO = (files) => change("approvals: []\n    merge: pull-request", "approvals: []\n    merge: auto")(change("confirm: auto", "confirm: person")(files));
const ARCHIVED = ".filierai/line/filierai/work/archive/t-0001-cancel-an-order-twice";

/** A task ready to merge with no approval to wait for. */
const ready = (t, options = {}) => merging(t, { files: AUTO, ...options });

/** Someone else's commit on the integration branch, pushed to the remote. */
function moveIntegration(checkout, files, message = "someone else's work") {
  commit(checkout, files, message);
  gitIn(checkout, "push", "--quiet");
}

describe("the merge queue", () => {
  it("checks the merged code, merges the pull request at the implemented commit, and closes the task", (t) => {
    const { line, id, platform, checkout, bare, worktree } = ready(t);
    const head = gitIn(worktree, "rev-parse", "HEAD");
    const seen = [];
    const result = merge(line, platform, id, { check: (root, base) => (seen.push([existsSync(join(root, "src/Billing/Refund.cs")), base]), []) });

    assert.deepEqual(types(result), ["merge-queued", "gate-checked", "merged", "phase-ended", "closed"]);
    assert.equal(result.commit, gitIn(join(checkout, ".filierai/line"), "rev-parse", "--short", "HEAD"));
    const tip = gitIn(bare, "rev-parse", INTEGRATION);
    assert.deepEqual([result.merged, result.events[2].data.commit, result.header.status], [tip, tip, "closed"]);
    assert.deepEqual(result.events[1].data, { gate: "merge-queue", attempt: 1, head, base: gitIn(checkout, "rev-parse", INTEGRATION) });
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], true);
    assert.equal(gitIn(bare, "show", `${INTEGRATION}:src/Billing/Refund.cs`), "class Refund {}");

    const closure = readFileSync(join(checkout, ARCHIVED, "closure.md"), "utf8");
    assert.match(closure, new RegExp(`Merged as: ${tip}[\\s\\S]*Pull request: stand-in://pull/1[\\s\\S]*\\| 1 \\| review \\| passed \\|`));
    assert.equal(existsSync(worktree), false);
    assert.equal(gitIn(checkout, "branch", "--list", BRANCH), "");
    assert.equal(gitIn(checkout, "rev-parse", `origin/${INTEGRATION}`), tip);
    assert.deepEqual(checkState(line).problems, []);
    assert.throws(() => merge(line, platform, id), refuses(/has left the line/));
  });

  it("carries the friction trailers of the task's commits into the commit of a squash", (t) => {
    const friction = "Filierai-Divergence: patterns/endpoint\nFilierai-Cause: reference-not-followed";
    const { line, id, platform, bare } = ready(t, { message: `fix: follow the endpoint pattern\n\nBuilt by hand before.\n\n${friction}` });
    merge(line, platform, id, { check: () => [] });

    assert.equal(gitIn(bare, "log", "-1", "--format=%b", INTEGRATION).trim(), friction);
  });

  it("leaves the message of a squash to the platform when the task recorded no friction", (t) => {
    const { line, id, platform, bare } = ready(t, { message: "feat: refunds\n\nA body the platform may keep." });
    merge(line, platform, id, { check: () => [] });

    assert.equal(gitIn(bare, "log", "-1", "--format=%b", INTEGRATION).trim(), "");
  });

  it("leaves a worktree that holds uncommitted work, and removes it at a later run", (t) => {
    const { line, id, platform, worktree, checkout } = ready(t);
    const result = merge(line, platform, id, { check: () => (writeFileSync(join(worktree, "notes.txt"), "mine\n"), []) });
    assert.equal(result.header.status, "closed");
    assert.match(result.notes.join("\n"), /holds work that is not committed \(notes.txt\): it stays/);
    assert.equal(readFileSync(join(worktree, "notes.txt"), "utf8"), "mine\n");

    rmSync(join(worktree, "notes.txt"));
    const cleaned = merge(line, platform, id);
    assert.deepEqual([cleaned.cleaned, cleaned.events, existsSync(worktree), gitIn(checkout, "branch", "--list", BRANCH)], [true, [], false, ""]);
  });

  it("runs the project's own checks on the merge of the two branches", (t) => {
    const { line, id, platform, checkout, bare } = ready(t);
    moveIntegration(checkout, { "docs/notes.md": "a note\n" });
    const result = merge(line, platform, id);
    assert.deepEqual(types(result), ["merge-queued", "gate-checked", "merged", "phase-ended", "closed"]);
    assert.equal(gitIn(bare, "show", `${INTEGRATION}:docs/notes.md`), "a note");
    assert.equal(existsSync(join(checkout, ".filierai/merge")) && existsSync(join(checkout, ".filierai/merge/t-0001-cancel-an-order-twice")), false);
  });

  it("sends the task back to implementation when the branches conflict, and escalates the second time", (t) => {
    const { line, id, platform, checkout, worktree } = ready(t);
    moveIntegration(checkout, { "src/Billing/Refund.cs": "class Refund { int amount; }\n" });
    const first = merge(line, platform, id, { check: () => assert.fail("the checks ran on a conflict") });
    assert.deepEqual([types(first), first.failed], [["merge-queued", "merge-conflict", "phase-ended"], true]);
    assert.match(first.events[1].reason, /conflicts with dev at [0-9a-f]{12}: src\/Billing\/Refund.cs/);
    assert.equal(platform.pullRequest(BRANCH).state, "open");

    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => [phase, round, data.cause]), [["implementation", 2, "merge-conflict"]]);
    commit(worktree, { "src/Billing/Other.cs": "class Other {}\n" });
    end(line, id, "implementation", { platform });
    start(line, id, "review");
    checks(line, id);
    const { dir, file } = passedVerdict(t, id);
    verdict(line, platform, id, file, { dir });
    start(line, id, "merge");
    const second = merge(line, platform, id);
    assert.deepEqual(types(second), ["merge-queued", "merge-conflict", "phase-ended", "escalated"]);
    assert.equal(second.events[3].data.limit, "conflict");
    assert.deepEqual(checkState(line).problems, []);
  });

  it("treats merged code that fails its checks as a conflict", (t) => {
    const { line, id, platform } = ready(t);
    const result = merge(line, platform, id, { check: () => ["the tests of Billing fail"] });
    assert.deepEqual([types(result), result.failed], [["merge-queued", "gate-checked", "merge-conflict", "phase-ended"], true]);
    assert.deepEqual([result.events[1].outcome, result.events[1].reason], ["held", "the tests of Billing fail"]);
    assert.match(result.events[2].reason, /merged with dev at [0-9a-f]{12}, the code fails its checks:\nthe tests of Billing fail/);
    assert.equal(platform.pullRequest(BRANCH).state, "open");
    assert.equal(next(line, id).command, `start ${id} implementation`);
  });

  it("checks again when the integration branch moves while the checks run", (t) => {
    const { line, id, platform, checkout, bare } = ready(t);
    const bases = [];
    const result = merge(line, platform, id, {
      check(root, base) {
        if (bases.push(base) === 1) moveIntegration(checkout, { "docs/notes.md": "a note\n" });
        return [];
      },
    });
    assert.deepEqual(types(result), ["merge-queued", "gate-checked", "gate-checked", "merged", "phase-ended", "closed"]);
    assert.deepEqual([result.events[1].data.attempt, result.events[2].data.attempt], [1, 2]);
    assert.notEqual(bases[0], bases[1]);
    assert.equal(gitIn(bare, "show", `${INTEGRATION}:docs/notes.md`), "a note");
  });

  it("gives up, without failing the task, when the integration branch keeps moving", (t) => {
    const { line, id, platform, checkout } = ready(t);
    let moves = 0;
    const result = merge(line, platform, id, { check: () => (moveIntegration(checkout, { [`docs/${(moves += 1)}.md`]: "a note\n" }), []) });
    assert.deepEqual([types(result), result.failed, moves], [["merge-queued", "gate-checked", "gate-checked", "gate-checked"], undefined, 3]);
    assert.match(result.waits, /dev to stay still/);
    assert.deepEqual(types(merge(line, platform, id, { check: () => [] })), ["gate-checked", "merged", "phase-ended", "closed"]);
  });

  it("checks the integration branch when a person merged after a gate that passed on an older commit", (t) => {
    const { line, id, platform, checkout } = ready(t);
    const stuck = { ...platform, mergePullRequest: () => { throw Object.assign(new Error("HTTP 502"), { name: "Refusal", expected: true }); } };
    assert.throws(() => merge(line, stuck, id, { check: () => [] }), refuses(/HTTP 502/));
    moveIntegration(checkout, { "docs/notes.md": "a note\n" });
    platform.settle(BRANCH, "merged");
    let ran = 0;
    const result = merge(line, platform, id, { check: () => ((ran += 1), []) });
    assert.deepEqual([ran, types(result)], [1, ["gate-checked", "merged", "phase-ended", "closed"]]);
  });

  it("takes one task at a time", (t) => {
    const { line, id, platform } = ready(t);
    const stuck = { ...platform, mergePullRequest: () => { throw Object.assign(new Error("GitHub did not merge the pull request 1: HTTP 502"), { name: "Refusal", expected: true }); } };
    assert.throws(() => merge(line, stuck, id, { check: () => [] }), refuses(/HTTP 502/));

    const other = addTask(line, { title: "Refund an order", source: "github#129", category: "orders", role: OWNER.role }, { paths: ["src/Shipping/**"] });
    commit(other.worktree, { "src/Shipping/Label.cs": "class Label {}\n" });
    end(line, other.id, "implementation", { platform });
    start(line, other.id, "review");
    checks(line, other.id);
    const { dir, file } = passedVerdict(t, other.id);
    verdict(line, platform, other.id, file, { dir });
    start(line, other.id, "merge");
    assert.throws(() => merge(line, platform, other.id, { check: () => [] }), refuses(/t-0001 is in the merge queue, which takes one task at a time: run merge t-0001 first/));

    merge(line, platform, id, { check: () => [] });
    assert.equal(merge(line, platform, other.id, { check: () => [] }).header.status, "closed");
  });

  it("goes on with a new run of the checks after the platform failed to merge", (t) => {
    const { line, id, platform } = ready(t);
    const stuck = { ...platform, mergePullRequest: () => { throw Object.assign(new Error("GitHub did not merge the pull request 1: HTTP 502"), { name: "Refusal", expected: true }); } };
    assert.throws(() => merge(line, stuck, id, { check: () => [] }), refuses(/HTTP 502/));
    const { state } = readTask(line, id);
    assert.deepEqual([state.mergeQueued, state.mergeGatePassed], [true, true]);
    // The same task goes on from where it stopped, with a new run of its checks.
    const result = merge(line, platform, id, { check: () => [] });
    assert.deepEqual(types(result), ["gate-checked", "merged", "phase-ended", "closed"]);
  });

  it("closes a task whose pull request was merged on the platform, once the integration branch passes its checks", (t) => {
    const { line, id, platform, bare } = merging(t);
    merge(line, platform, id);
    answerApproved(line, platform, id);
    platform.settle(BRANCH, "merged");
    const bases = [];
    const held = merge(line, platform, id, { check: (root, base) => (bases.push(base), ["the build is red"]) });
    assert.deepEqual([types(held), held.failed], [["merge-queued", "gate-checked"], true]);
    assert.match(held.waits, /was merged on the platform and the code fails them; fix dev and run merge t-0001 again/);
    const tip = gitIn(bare, "rev-parse", INTEGRATION);
    assert.deepEqual(bases, [gitIn(bare, "rev-parse", `${tip}^`)]);

    const closed = merge(line, platform, id, { check: () => [] });
    assert.deepEqual([types(closed), closed.merged], [["gate-checked", "merged", "phase-ended", "closed"], tip]);
  });

  it("finishes a merge that was interrupted after the platform merged", (t) => {
    const { line, id, platform, bare } = ready(t);
    let calls = 0;
    const dying = { ...platform, mergePullRequest(...given) { platform.mergePullRequest(...given); calls += 1; throw Object.assign(new Error("the connection dropped"), { name: "Refusal", expected: true }); } };
    assert.throws(() => merge(line, dying, id, { check: () => [] }), refuses(/the connection dropped/));
    assert.equal(calls, 1);
    const result = merge(line, platform, id, { check: () => assert.fail("the checks ran again") });
    assert.deepEqual([types(result), result.merged], [["merged", "phase-ended", "closed"], gitIn(bare, "rev-parse", INTEGRATION)]);
  });
});

function answerApproved(line, platform, id) {
  return answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: true });
}

