import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { board, formatBoard, formatTask, show } from "./board.mjs";
import { abandon, answer, end, start } from "./chain.mjs";
import { run } from "./cli.mjs";
import { enter, propose, declare } from "./intake.mjs";
import { merge } from "./merge.mjs";
import { stateCommit } from "./state.mjs";
import { AS_OWNER, addTask, change, commit, implementing, owner } from "./testing/implementing.mjs";
import { merging } from "./testing/merging.mjs";
import { OWNER } from "./testing/repos.mjs";

const AUTO = (files) => change("approvals: []\n    merge: pull-request", "approvals: []\n    merge: auto")(change("confirm: auto", "confirm: person")(files));
const TITLE = "Cancel an order twice";
const groupsOf = (shown) => shown.groups.map((group) => [group.name, group.tasks.map((task) => [task.id, task.threshold, task.status, task.detail])]);

describe("the board", () => {
  it("groups the tasks by where they are, the closest to the integration branch first", (t) => {
    const { line, id } = implementing(t);
    const second = addTask(line, { title: "Refund an order", source: "github#129", category: "orders", role: OWNER.role }, { paths: ["src/Shipping/**"] }).id;
    const third = enter(line, owner, { title: "Rename the labels", source: "github#130", category: "orders", role: OWNER.role }).id;
    declare(line, third, `---\ntask: ${third}\ndeclares: ${JSON.stringify({ decisions: [], canonical: [], paths: ["src/Labels/**"], size: 5 })}\n---\n`);
    propose(line, third, "medium", { reason: "it touches many screens" });
    const fourth = enter(line, owner, { title: "Not planned yet", source: "github#131", category: "orders", role: OWNER.role }).id;

    const shown = board(line);
    assert.deepEqual(groupsOf(shown), [
      ["implementation", [[id, "low", "active", "round 1"], [second, "low", "blocked", "capacity"]]],
      ["intake", [[third, "(medium)", "waiting", "threshold proposed"], [fourth, "–", "queued", "round 1"]]],
    ]);
    assert.deepEqual([shown.state, shown.integration, shown.max_parallel, shown.problems], [stateCommit(line), "dev", 1, []]);
    assert.equal(
      formatBoard(shown),
      [
        `line state ${shown.state} · integration branch dev · 1 task at a time`,
        "",
        "IMPLEMENTATION",
        `  ${id}  low       active   round 1             ${TITLE}`,
        `  ${second}  low       blocked  capacity            Refund an order`,
        "",
        "INTAKE",
        `  ${third}  (medium)  waiting  threshold proposed  Rename the labels`,
        `  ${fourth}  –         queued   round 1             Not planned yet`,
      ].join("\n"),
    );
  });

  it("shows a task that left the line on the day it left, and not after", (t) => {
    const { line, id, platform } = merging(t, { files: AUTO });
    assert.deepEqual(groupsOf(board(line)), [["merge", [[id, "low", "active", "round 1"]]]]);
    merge(line, platform, id, { check: () => [] });
    assert.deepEqual(groupsOf(board(line)), [["closed today", [[id, "low", "closed", "round 1"]]]]);
    const tomorrow = new Date(Date.now() + 36 * 3600 * 1000);
    const later = board(line, { now: () => tomorrow });
    assert.deepEqual(later.groups, []);
    assert.match(formatBoard(later), /no task on the line/);
  });

  it("says what a waiting task waits for, and where a failed one goes next", (t) => {
    const { line, id, platform } = merging(t);
    merge(line, platform, id);
    assert.deepEqual(groupsOf(board(line)), [["merge", [[id, "low", "waiting", "approval of the pull-request"]]]]);
    answer(line, platform, id, "pull-request", { ...AS_OWNER, approve: false, reason: "the name is wrong\nand more" });
    assert.deepEqual(groupsOf(board(line)), [["implementation", [[id, "low", "queued", "round 1"]]]]);

    const shown = show(line, id);
    assert.deepEqual(shown.failures, [{ round: 1, phase: "merge", reason: "the pull request was rejected: the name is wrong" }]);
    assert.match(formatTask(shown), /round 1 {2}merge failed: the pull request was rejected: the name is wrong\n\nnext {2}supervisor: start implementation \(start t-0001 implementation\)/);
  });

  it("lists a task whose log cannot be read, and still shows the others", (t) => {
    const { line, checkout } = implementing(t);
    const broken = enter(line, owner, { title: "Broken", source: "github#140", category: "orders", role: OWNER.role }).id;
    const empty = enter(line, owner, { title: "Empty", source: "github#141", category: "orders", role: OWNER.role }).id;
    writeFileSync(join(checkout, `.filierai/line/filierai/work/${broken}-broken/events.yml`), "- not: an event\n");
    writeFileSync(join(checkout, `.filierai/line/filierai/work/${empty}-empty/events.yml`), "");
    const shown = board(line);
    assert.deepEqual([groupsOf(shown).map(([name]) => name), shown.problems.length], [["implementation"], 2]);
    assert.match(formatBoard(shown), new RegExp(`NOT READABLE\\n {2}${broken}: .*[a-z]{4}.*\\n {2}${empty}: has no events$`));
    assert.throws(() => show(line, empty), /has no events/);
  });
});

describe("the view of one task", () => {
  it("prints its steps, its threshold with who confirmed it, and what it needs now", (t) => {
    const { line, id } = implementing(t, { files: change("confirm: auto", "confirm: person") });
    const shown = show(line, id);
    assert.deepEqual(shown.steps, [
      { phase: "specification", state: "passed" },
      { phase: "implementation", state: "active", round: 1 },
      { phase: "review", state: "pending", round: 1 },
      { phase: "merge", state: "pending" },
    ]);
    const text = formatTask(shown).split("\n");
    assert.equal(text[0], `${id}  ${TITLE}  ·  github#128 · orders`);
    assert.equal(text[1], "status     active");
    assert.match(text[2], new RegExp(`^threshold {2}low \\(floor low\\) · confirmed by ${OWNER.role}, \\d{1,2} \\w{3} \\d\\d:\\d\\d$`));
    assert.deepEqual(text.slice(4, 8), ["  specification   passed", "  implementation  active   round 1", "  review          pending", "  merge           pending"]);
    assert.equal(text.at(-1), `next  supervisor: the implementation station works, then the phase ends (end ${id} implementation) · implementation station on sonnet`);
    assert.equal(shown.folder.endsWith(`.filierai/line/filierai/work/${id}-cancel-an-order-twice`), true);
  });

  it("names who approved a phase, for the run that was approved and no other", (t) => {
    const { line, id } = implementing(t, { files: change("approvals: []\n    merge: pull-request", "approvals: [specification]\n    merge: pull-request") });
    const specification = () => show(line, id).steps.find((step) => step.phase === "specification");
    assert.equal(specification().approved_by, OWNER.role);
    assert.match(formatTask(show(line, id)), /\n {2}specification {3}passed {3}approved by orders-owner\n/);
    end(line, id, "implementation", { specChange: true, reason: "ac-2 cannot stand" });
    start(line, id);
    assert.deepEqual(specification(), { phase: "specification", state: "active" });
  });

  it("puts an escalated task where it stopped, and an abandoned one among those that left today", (t) => {
    const { line, id, worktree } = implementing(t, { files: change("max_holds: 3", "max_holds: 1") });
    writeFileSync(join(worktree, "left.txt"), "x\n");
    end(line, id, "implementation");
    end(line, id, "implementation");
    assert.deepEqual(groupsOf(board(line)), [["implementation", [[id, "low", "escalated", "max-holds"]]]]);
    abandon(line, owner, id, { ...AS_OWNER, reason: "not needed" });
    assert.deepEqual(groupsOf(board(line)), [["abandoned today", [[id, "low", "abandoned", "round 1"]]]]);
    assert.equal(show(line, id).next, null);
  });

  it("shows the phases that failed, with the round and the reason", (t) => {
    const { line, id, platform, worktree } = merging(t, { files: AUTO });
    merge(line, platform, id, { check: () => ["the tests of Billing fail"] });
    start(line, id);
    commit(worktree, { "src/Billing/Fix.cs": "class Fix {}\n" });
    end(line, id, "implementation", { platform });
    const shown = show(line, id);
    assert.match(shown.failures[0].reason, /^merged with dev at [0-9a-f]{12}, the code fails its checks:$/);
    assert.deepEqual(shown.steps[1], { phase: "implementation", state: "passed", round: 2 });
  });

  it("is printed by the commands, which write nothing", async (t) => {
    const { line, id, checkout } = implementing(t);
    const before = stateCommit(line);
    const out = [];
    const io = { stdout: (text) => out.push(text), stderr: (text) => out.push(text), cwd: checkout };
    assert.equal(await run(["line", "board"], io), 0);
    assert.match(out.join(""), /IMPLEMENTATION\n {2}t-0001 {2}low {2}active {2}round 1/);
    out.length = 0;
    assert.equal(await run(["line", "show", id, "--path"], io), 0);
    assert.match(out.join("").trim(), /\.filierai\/line\/filierai\/work\/t-0001-cancel-an-order-twice$/);
    out.length = 0;
    assert.equal(await run(["line", "show", id, "--json"], io), 0);
    assert.equal(JSON.parse(out.join("")).header.id, id);
    assert.equal(await run(["line", "show", "t-0099"], io), 1);
    assert.equal(stateCommit(line), before);

    // A write that was interrupted is not theirs to discard.
    writeFileSync(join(checkout, ".filierai/line/left-by-a-write.txt"), "x\n");
    assert.equal(await run(["line", "board"], io), 0);
    assert.equal(existsSync(join(checkout, ".filierai/line/left-by-a-write.txt")), true);
  });
});
