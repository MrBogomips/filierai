import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { end, next, restart, start } from "./chain.mjs";
import { checks, parseVerdict, verdict } from "./review.mjs";
import { standIn } from "./platform.mjs";
import { checkState } from "./tasks.mjs";
import { AS_OWNER, change, commit, implementing, owner } from "./testing/implementing.mjs";
import { OWNER } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const types = (result) => result.events.map((event) => event.type);
const green = () => ({ problems: [], reviewers: [] });
const LOW_REVIEWERS = "reviewers: [checks, independent]";

/** A task in review: its implementation ended on one committed change. */
function reviewing(t, options) {
  const made = implementing(t, options);
  commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
  assert.equal(end(made.line, made.id, "implementation").ended, true);
  start(made.line, made.id, "review");
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "filierai-verdict-")));
  t.after(() => import("node:fs").then(({ rmSync }) => rmSync(dir, { recursive: true, force: true })));
  return { ...made, dir };
}

/** A verdict file of the independent reviewer, with a proof for each satisfied criterion. */
function independent(dir, id, { verdicts = {}, findings = 0 } = {}) {
  const criteria = ["ac-1", "ac-2", "ac-3"].map((criterion) => {
    const judged = verdicts[criterion] ?? "satisfied";
    if (judged !== "satisfied") return { id: criterion, verdict: judged };
    const proof = criterion === "ac-3" ? "shot.PNG" : `${criterion}.txt`;
    writeFileSync(join(dir, proof), `proof of ${criterion}\n`);
    return { id: criterion, verdict: judged, evidence: proof };
  });
  return `---\n${JSON.stringify({ task: id, reviewer: "independent", findings, criteria })}\n---\n\n# Review\n\nWhat was found.\n`;
}

const other = (id, reviewer, findings = 0) => `---\ntask: ${id}\nreviewer: ${reviewer}\nfindings: ${findings}\n---\n\nThe report.\n`;

describe("the tool's part of a review", () => {
  it("runs the project's checks on the task's diff and gives the verdict of the checks reviewer", (t) => {
    const { line, id } = reviewing(t);
    assert.deepEqual([next(line, id).command, next(line, id).reviewers], [`checks ${id}`, ["checks", "independent"]]);
    const result = checks(line, id);
    assert.deepEqual(types(result), ["review-verdict"]);
    assert.deepEqual([result.events[0].actor, result.events[0].outcome, result.events[0].data], ["tool", "passed", { reviewer: "checks", findings: 0 }]);
    assert.equal(next(line, id).command, `verdict ${id} <verdict file>`);
    assert.throws(() => checks(line, id), refuses(/the tool has no verdict left to give/));
  });

  it("fails the verdict with what is not green, one finding each", (t) => {
    const { line, id } = reviewing(t);
    const result = checks(line, id, { run: () => ({ problems: ["c-build-test failed: ./check.sh", "c-lint: the task removes this check"], reviewers: [] }) });
    assert.deepEqual([result.events[0].outcome, result.events[0].data.findings], ["failed", 2]);
    assert.match(result.events[0].reason, /^c-build-test failed: \.\/check\.sh\nc-lint/);
  });

  it("fails the verdict, without running the checks, when the branch moved after the implementation ended", (t) => {
    const { line, id, worktree } = reviewing(t);
    commit(worktree, { "src/Billing/Late.cs": "class Late {}\n" });
    const result = checks(line, id, { run: () => assert.fail("the checks ran") });
    assert.equal(result.events[0].outcome, "failed");
    assert.match(result.events[0].reason, /the branch moved after the implementation ended on [0-9a-f]{12}/);
  });

  it("answers for the domain reviewers when the checks map selects none, and names them when it selects some", (t) => {
    const withDomain = change(LOW_REVIEWERS, "reviewers: [checks, independent, domain]");
    const none = reviewing(t, { files: withDomain });
    const answered = checks(none.line, none.id);
    assert.deepEqual(answered.events.map((event) => [event.data.reviewer, event.outcome, event.actor]), [["checks", "passed", "tool"], ["domain", "passed", "tool"]]);
    assert.match(answered.events[1].reason, /selects no domain reviewer/);

    const some = reviewing(t, { files: withDomain });
    const reviewers = [{ id: "c-ddd", agent: "eng-skills:ddd-reviewer", paths: ["src/Billing/Refund.cs"] }];
    const asked = checks(some.line, some.id, { run: () => ({ problems: [], reviewers }) });
    assert.deepEqual([asked.events.map((event) => event.data.reviewer), asked.domain], [["checks"], reviewers]);
    verdict(some.line, owner, some.id, independent(some.dir, some.id), { dir: some.dir });
    const last = verdict(some.line, owner, some.id, other(some.id, "domain"), { dir: some.dir });
    assert.deepEqual(types(last), ["review-verdict", "phase-ended"]);
  });

  it("does not answer for the domain reviewers when the checks did not run", (t) => {
    const { line, id } = reviewing(t, { files: change(LOW_REVIEWERS, "reviewers: [independent, domain]") });
    const result = checks(line, id, { run: () => ({ problems: ["the checks of the project did not run: no map"], reviewers: null }) });
    assert.deepEqual([types(result), next(line, id).command], [[], `checks ${id}`]);
  });

  it("fails the verdict when no implementation passed its gate before the review", (t) => {
    const { line, id, worktree } = implementing(t, { files: change("max_holds: 3", "max_holds: 1") });
    writeFileSync(join(worktree, "left.txt"), "x\n");
    end(line, id, "implementation");
    end(line, id, "implementation");
    restart(line, owner, id, "review", { ...AS_OWNER, reason: "look at it anyway" });
    const result = checks(line, id, { run: () => assert.fail("the checks ran") });
    assert.match(result.events[0].reason, /no implementation has passed its gate/);
  });

  it("is refused outside the review", (t) => {
    const { line, id } = implementing(t);
    assert.throws(() => checks(line, id), refuses(/is not in review/));
  });
});

describe("a reviewer's verdict", () => {
  it("stores the proofs and the report by round, and ends the review when it is the last", (t) => {
    const { line, id, dir, checkout } = reviewing(t);
    checks(line, id);
    const result = verdict(line, owner, id, independent(dir, id), { dir });
    assert.deepEqual(types(result), ["review-verdict", "phase-ended"]);
    assert.deepEqual([result.outcome, result.events[0].actor, result.events[1].outcome], ["passed", "agent:reviewer", "passed"]);
    assert.deepEqual(result.events[0].data.criteria, [
      { id: "ac-1", verdict: "satisfied", evidence: "evidence/r1-ac-1.txt" },
      { id: "ac-2", verdict: "satisfied", evidence: "evidence/r1-ac-2.txt" },
      { id: "ac-3", verdict: "satisfied", evidence: "evidence/r1-ac-3.png" },
    ]);
    const folder = join(checkout, ".filierai/line/filierai/work/t-0001-cancel-an-order-twice");
    assert.equal(readFileSync(join(folder, "evidence/r1-ac-1.txt"), "utf8"), "proof of ac-1\n");
    assert.match(readFileSync(join(folder, "reviews/r1-independent.md"), "utf8"), /# Review/);
    assert.equal(next(line, id).command, `start ${id} merge`);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("is not taken when the worktree is no longer the commit that was implemented", (t) => {
    const { line, id, dir, worktree } = reviewing(t);
    checks(line, id);
    writeFileSync(join(worktree, "left.txt"), "x\n");
    assert.throws(() => verdict(line, owner, id, independent(dir, id), { dir }), refuses(/judges another commit[\s\S]*work that is not committed: left.txt/));
    commit(worktree, { "left.txt": "x\n" });
    assert.throws(() => verdict(line, owner, id, independent(dir, id), { dir }), refuses(/the branch moved after the implementation ended/));
  });

  it("takes a proof only from under the folder of the verdict file", (t) => {
    const { line, id, dir, root } = reviewing(t);
    writeFileSync(join(root, "secret.txt"), "not a proof\n");
    const file = independent(dir, id);
    for (const path of [join(root, "secret.txt"), "../" + root.split("/").at(-1) + "/secret.txt"]) {
      assert.throws(() => verdict(line, owner, id, file.replace("ac-1.txt", path), { dir }), refuses(/is not (under the folder of the verdict file|a file)/));
    }
    symlinkSync(join(root, "secret.txt"), join(dir, "linked.txt"));
    assert.throws(() => verdict(line, owner, id, file.replace("ac-1.txt", "linked.txt"), { dir }), refuses(/is not under the folder of the verdict file/));
  });

  it("keeps the files of a review that a person restarts in the same round", (t) => {
    const { line, id, dir, checkout } = reviewing(t, { files: change("max_reworks: 2", "max_reworks: 0") });
    checks(line, id);
    verdict(line, owner, id, independent(dir, id, { findings: 1 }), { dir });
    restart(line, owner, id, "review", { ...AS_OWNER, reason: "the finding was a mistake" });
    checks(line, id);
    verdict(line, owner, id, independent(dir, id), { dir });
    const folder = join(checkout, ".filierai/line/filierai/work/t-0001-cancel-an-order-twice");
    assert.match(readFileSync(join(folder, "reviews/r1-independent.md"), "utf8"), /"findings":1/);
    assert.ok(existsSync(join(folder, "reviews/r1.2-independent.md")) && existsSync(join(folder, "evidence/r1.2-ac-1.txt")));
  });

  it("fails on a criterion that is not satisfied or could not be verified, and on findings", (t) => {
    const { line, id, dir } = reviewing(t);
    const result = verdict(line, owner, id, independent(dir, id, { verdicts: { "ac-2": "not-satisfied", "ac-3": "not-verifiable" }, findings: 1 }), { dir });
    assert.equal(result.outcome, "failed");
    assert.equal(result.events[0].reason, "1 findings, ac-2 not-satisfied, ac-3 not-verifiable: see reviews/r1-independent.md");
  });

  it("after a failed review, sends the task to a rework, whose review stores its files under the new round", (t) => {
    const { line, id, dir, worktree, checkout } = reviewing(t);
    checks(line, id);
    const failed = verdict(line, owner, id, independent(dir, id, { verdicts: { "ac-1": "not-satisfied" } }), { dir });
    assert.deepEqual([types(failed), failed.events[1].outcome, failed.events[1].reason], [["review-verdict", "phase-ended"], "failed", "failed for: independent"]);

    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => [phase, round, data.cause]), [["implementation", 2, "rework"]]);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund { }\n" });
    end(line, id, "implementation");
    start(line, id, "review");
    checks(line, id);
    assert.equal(verdict(line, owner, id, independent(dir, id), { dir }).events[1].outcome, "passed");
    const folder = join(checkout, ".filierai/line/filierai/work/t-0001-cancel-an-order-twice");
    assert.ok(existsSync(join(folder, "evidence/r2-ac-1.txt")) && existsSync(join(folder, "reviews/r1-independent.md")));
  });

  it("escalates the task when the review fails after the reworks the treatment allows", (t) => {
    const { line, id, dir } = reviewing(t, { files: change("max_reworks: 2", "max_reworks: 0") });
    checks(line, id);
    const failed = verdict(line, owner, id, independent(dir, id, { findings: 2 }), { dir });
    assert.deepEqual([types(failed), failed.header.status], [["review-verdict", "phase-ended", "escalated"], "escalated"]);
  });

  it("is refused when it does not match the specification's criteria, or a proof is not a file", (t) => {
    const { line, id, dir } = reviewing(t);
    const file = independent(dir, id);
    assert.throws(() => verdict(line, owner, id, file.replace('{"id":"ac-2","verdict":"satisfied","evidence":"ac-2.txt"},', ""), { dir }), refuses(/no verdict on ac-2/));
    assert.throws(() => verdict(line, owner, id, file.replace('"ac-3"', '"ac-9"'), { dir }), refuses(/no verdict on ac-3; ac-9 not in the specification/));
    assert.throws(() => verdict(line, owner, id, file.replace("ac-1.txt", "missing.txt"), { dir }), refuses(/the evidence of ac-1 is not a file: missing.txt/));
    assert.throws(() => verdict(line, owner, "t-0002", file, { dir }), refuses(/the verdict is of t-0001, not of t-0002/));
    assert.throws(() => verdict(line, owner, id, other(id, "domain"), { dir }), refuses(/has no domain reviewer/));
    verdict(line, owner, id, file, { dir });
    assert.throws(() => verdict(line, owner, id, file, { dir }), refuses(/has already answered on t-0001 in round 1/));
  });

  it("of the area's owner is a person's, under the role that owns the task's area", (t) => {
    const roles = (files) => ({ ...files, "filierai/roles.md": files["filierai/roles.md"].replace("---\n", '---\nroles:\n  - {id: billing-owner, handles: ["@example-user"], areas: [billing]}\n').replace("\nroles:\n  - id:", "\n  - id:") });
    const { line, id, dir } = reviewing(t, { files: (files) => roles(change(LOW_REVIEWERS, "reviewers: [checks, area-owner]")(files)) });
    checks(line, id);
    const file = other(id, "area-owner");
    assert.throws(() => verdict(line, owner, id, file, { dir }), refuses(/name the role you act under/));
    assert.throws(() => verdict(line, standIn("someone-else"), id, file, { dir, ...AS_OWNER }), refuses(/does not hold the role/));
    assert.throws(() => verdict(line, owner, id, file, { dir, role: "billing-owner" }), refuses(/the role billing-owner does not own the area orders/));
    const result = verdict(line, owner, id, file, { dir, ...AS_OWNER });
    assert.deepEqual([result.events[0].actor, types(result)], [`person:${OWNER.role}`, ["review-verdict", "phase-ended"]]);
  });
});

describe("the order of the reviewers", () => {
  it("waits for every automatic reviewer, then ends the review with all their failures", (t) => {
    const { line, id, dir } = reviewing(t);
    const result = checks(line, id, { run: () => ({ problems: ["c-build-test failed: ./check.sh"], reviewers: [] }) });
    assert.deepEqual(types(result), ["review-verdict"]);
    assert.deepEqual(next(line, id).reviewers, ["independent"]);
    const ended = verdict(line, owner, id, independent(dir, id, { findings: 1 }), { dir });
    assert.deepEqual(types(ended), ["review-verdict", "phase-ended"]);
    assert.deepEqual([ended.events[1].outcome, ended.events[1].reason], ["failed", "failed for: checks, independent"]);
    assert.deepEqual([next(line, id).command, next(line, id).cause], [`start ${id} implementation`, "rework"]);
  });

  it("asks the area's owner only once every automatic reviewer has passed", (t) => {
    const { line, id, dir } = reviewing(t, { files: change(LOW_REVIEWERS, "reviewers: [checks, independent, area-owner]") });
    assert.deepEqual(next(line, id).reviewers, ["checks", "independent"]);
    checks(line, id);
    assert.deepEqual(next(line, id).reviewers, ["independent"]);
    assert.throws(() => verdict(line, owner, id, other(id, "area-owner"), { dir, ...AS_OWNER }), refuses(/once the automatic reviewers have passed: still to pass, independent/));
    const passed = verdict(line, owner, id, independent(dir, id), { dir });
    assert.deepEqual(types(passed), ["review-verdict"]);
    assert.deepEqual(next(line, id).reviewers, ["area-owner"]);
    assert.deepEqual(types(verdict(line, owner, id, other(id, "area-owner"), { dir, ...AS_OWNER })), ["review-verdict", "phase-ended"]);
  });

  it("does not ask the area's owner when an automatic reviewer fails", (t) => {
    const { line, id, dir } = reviewing(t, { files: change(LOW_REVIEWERS, "reviewers: [checks, independent, area-owner]") });
    checks(line, id);
    const failed = verdict(line, owner, id, independent(dir, id, { findings: 1 }), { dir });
    assert.deepEqual([types(failed), failed.events[1].reason], [["review-verdict", "phase-ended"], "failed for: independent"]);
    assert.equal(next(line, id).cause, "rework");
  });
});

describe("a verdict file", () => {
  it("names every problem of its header", () => {
    const read = (header) => () => parseVerdict(`---\n${header}\n---\n`);
    assert.throws(read("task: t-1\nreviewer: checks\nfindings: -1"), (error) => {
      assert.deepEqual(error.problems, ["task must be a task ID such as t-0042", "reviewer must be one of: independent, domain, area-owner", "findings must be an integer of at least 0"]);
      return true;
    });
    assert.throws(read("task: t-0001\nreviewer: independent\nfindings: 0\ncriteria: [{id: ac-1, verdict: satisfied}, {id: ac-1, verdict: maybe}]"), (error) => {
      assert.deepEqual(error.problems, ["criteria[0].evidence is required when satisfied", 'criteria[1].id repeats "ac-1"', "criteria[1].verdict must be one of: satisfied, not-satisfied, not-verifiable"]);
      return true;
    });
    assert.throws(read("task: t-0001\nreviewer: domain\nfindings: 0\ncriteria: []"), /is given by the independent reviewer only/);
  });
});
