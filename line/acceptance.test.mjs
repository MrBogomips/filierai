// The whole path, without agents: three tasks, one for each treatment, go from their entry to the integration
// branch through the commands alone, moved by a scripted supervisor that asks the tool what comes next.

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { standIn } from "./platform.mjs";
import { openLine } from "./state.mjs";
import { readTask } from "./tasks.mjs";
import { INTEGRATION, OWNER, gitIn, makeProject, projectFiles } from "./testing/repos.mjs";
import { cliIn, commitIn, planFile, specFile, supervise, verdictFile } from "./testing/supervisor.mjs";

const CHECK = { "check.sh": "#!/bin/sh\ntest ! -f src/broken\n" };
const typesOf = (line, id) => readTask(line, id).events.map((event) => event.type);

async function project(t) {
  const { checkout, remote } = makeProject(t, { files: { ...projectFiles(), ...CHECK } });
  chmodSync(join(checkout, "check.sh"), 0o755);
  gitIn(checkout, "add", "check.sh");
  gitIn(checkout, "commit", "--quiet", "-m", "the check runs");
  gitIn(checkout, "push", "--quiet");
  const dir = mkdtempSync(join(tmpdir(), "filierai-stations-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = cliIn(checkout, standIn(OWNER.account, { repo: remote }));
  assert.equal((await cli("init", INTEGRATION)).code, 0);
  // The state is sound after every command, not only at the end.
  const each = async () => assert.deepEqual((await cli("check")).code, 0);
  const enter = async (title, source) => (await cli("enter", "--title", title, "--source", source, "--category", "orders", "--role", OWNER.role)).data.id;
  return { cli, dir, each, enter, remote, checkout, line: () => openLine(checkout) };
}

describe("three tasks through the line, one for each treatment", () => {
  it("merges each with the steps its threshold asks for, and the logs say what happened", async (t) => {
    const { cli, dir, each, enter, remote, line } = await project(t);

    // A change of a few lines, away from canonical files: nobody before the pull request.
    const low = await enter("Fix the typo in the invoice footer", "github#101");
    const lowRan = await supervise(cli, low, {
      dir,
      each,
      declares: { paths: ["src/Billing/**"] },
      threshold: "low",
      implement: (worktree) => commitIn(worktree, { "src/Billing/Invoice.cs": "class Invoice { /* footer */ }\n" }),
    });
    assert.deepEqual(lowRan, [
      "declare",
      "propose low",
      "start",
      "store spec",
      "end specification",
      "start",
      "end implementation",
      "start",
      "checks",
      "verdict",
      "start",
      "merge",
      "answer pull-request --approve --role orders-owner",
      "merge",
    ]);
    assert.deepEqual(typesOf(line(), low), [
      "task-entered",
      "declared",
      "threshold-proposed",
      "threshold-confirmed",
      "chain-changed",
      "phase-started",
      "phase-ended",
      "phase-started",
      "gate-checked",
      "phase-ended",
      "phase-started",
      "review-verdict",
      "review-verdict",
      "phase-ended",
      "phase-started",
      "approval-requested",
      "approval",
      "merge-queued",
      "gate-checked",
      "merged",
      "phase-ended",
      "closed",
    ]);

    // A change that touches a dependency manifest: the floor is medium, and a person confirms it.
    const medium = await enter("Update the JSON package", "github#102");
    assert.equal((await cli("declare", medium, planFile(dir, medium, { paths: ["Directory.Packages.props", "src/Billing/**"] }))).code, 0);
    const refused = await cli("propose", medium, "low");
    assert.equal(refused.code, 1);
    assert.match(refused.data.error, /fr-dependencies/);
    const mediumRan = await supervise(cli, medium, {
      dir,
      each,
      declares: { paths: ["Directory.Packages.props", "src/Billing/**"] },
      threshold: "medium",
      implement: (worktree) => commitIn(worktree, { "Directory.Packages.props": "<Project><!-- json 9 --></Project>\n", "src/Billing/Tax.cs": "class Tax {}\n" }),
    });
    assert.deepEqual(mediumRan.slice(0, 5), ["propose medium", "confirm --role orders-owner", "start", "end analysis", "start"]);
    const mediumLog = readTask(line(), medium).events;
    assert.deepEqual(mediumLog.find((event) => event.type === "threshold-proposed").data.rules, ["fr-dependencies"]);
    assert.equal(mediumLog.find((event) => event.type === "threshold-confirmed").actor, `person:${OWNER.role}`);
    const domain = mediumLog.find((event) => event.type === "review-verdict" && event.data.reviewer === "domain");
    assert.deepEqual([domain.actor, domain.outcome], ["tool", "passed"]);
    assert.equal(mediumLog.at(-1).type, "closed");

    // A change to a canonical file: the specification is approved, a review fails, a person reviews.
    const high = await enter("Cancel an order twice without an error", "github#103");
    const highRan = await supervise(cli, high, {
      dir,
      each,
      declares: { canonical: ["patterns/aggregate-access"], paths: ["src/Orders/Order.cs"] },
      threshold: "high",
      implement: (worktree, round) => commitIn(worktree, { "src/Orders/Order.cs": `class Order { /* round ${round} */ }\n` }),
      failing: (round) => (round === 1 ? "ac-2" : null),
    });
    assert.deepEqual(highRan, [
      "declare",
      "propose high",
      "confirm --role orders-owner",
      "start",
      "end analysis",
      "start",
      "store spec",
      "request phase",
      "answer phase --approve --role orders-owner",
      "end specification",
      "start",
      "end implementation",
      "start",
      "checks",
      "verdict",
      "start",
      "end implementation",
      "start",
      "checks",
      "verdict",
      "start",
      "request phase",
      "answer phase --approve --role orders-owner",
      "end human-review",
      "start",
      "merge",
      "answer pull-request --approve --role orders-owner",
      "merge",
    ]);
    const highLog = readTask(line(), high).events;
    assert.deepEqual(highLog.find((event) => event.type === "threshold-proposed").data.rules, ["fr-canonical"]);
    const rounds = highLog.filter((event) => event.type === "phase-started").map(({ phase, round, data }) => `${phase} ${round} ${data.cause}`);
    assert.deepEqual(rounds, [
      "analysis 1 chain",
      "specification 1 chain",
      "implementation 1 chain",
      "review 1 chain",
      "implementation 2 rework",
      "review 2 chain",
      "human-review 2 chain",
      "merge 2 chain",
    ]);
    const failed = highLog.find((event) => event.type === "phase-ended" && event.outcome === "failed");
    assert.deepEqual([failed.phase, failed.round], ["review", 1]);
    assert.equal(failed.reason, "failed for: independent");
    const finding = highLog.find((event) => event.type === "review-verdict" && event.outcome === "failed");
    assert.deepEqual([finding.data.reviewer, finding.round], ["independent", 1]);
    assert.match(finding.reason, /ac-2/);

    // The three changes are on the integration branch, and the board shows the three tasks closed today.
    assert.equal(gitIn(remote, "show", `${INTEGRATION}:src/Orders/Order.cs`), "class Order { /* round 2 */ }");
    assert.equal(gitIn(remote, "show", `${INTEGRATION}:src/Billing/Invoice.cs`), "class Invoice { /* footer */ }");
    const board = (await cli("board")).data;
    assert.deepEqual(board.groups.map((group) => [group.name, group.tasks.map((task) => `${task.id} ${task.threshold} ${task.status}`)]), [
      ["closed today", [`${low} low closed`, `${medium} medium closed`, `${high} high closed`]],
    ]);
  });
});

/** A log as one line per event: its type and what tells it from the others of its type. */
function told(line, id) {
  return readTask(line, id).events.map((event) => {
    const detail = event.data?.cause ?? event.data?.limit ?? event.data?.subject ?? event.data?.gate ?? event.data?.reviewer;
    return [event.type, event.phase, event.round, event.outcome, detail].filter((part) => part !== undefined).join(" ");
  });
}

// What the log of that task must hold, one line per event.
const EXPECTED = [
  "task-entered",
  "declared",
  "threshold-proposed",
  "threshold-confirmed approved",
  "chain-changed",
  "phase-started specification 1 chain",
  "phase-ended specification 1 passed",
  "phase-started implementation 1 chain",
  "gate-checked implementation 1 held implementation-exit",
  "gate-checked implementation 1 held implementation-exit",
  "gate-checked implementation 1 held implementation-exit",
  "gate-checked implementation 1 held implementation-exit",
  "phase-ended implementation 1 failed",
  "escalated 1 max-holds",
  "phase-started implementation 1 person",
  "phase-ended implementation 1 failed",
  "phase-started specification 2 spec-change",
  "phase-ended specification 2 passed",
  "phase-started implementation 2 chain",
  "gate-checked implementation 2 passed implementation-exit",
  "undeclared-diff implementation 2",
  "approval-requested implementation 2 declarations",
  "approval implementation 2 approved declarations",
  "declared implementation 2",
  "phase-ended implementation 2 passed",
  "phase-started review 2 chain",
  "review-verdict review 2 passed checks",
  "review-verdict review 2 failed independent",
  "phase-ended review 2 failed",
  "phase-started implementation 3 rework",
  "gate-checked implementation 3 passed implementation-exit",
  "phase-ended implementation 3 passed",
  "phase-started review 3 chain",
  "review-verdict review 3 passed checks",
  "review-verdict review 3 failed independent",
  "phase-ended review 3 failed",
  "phase-started implementation 4 rework",
  "gate-checked implementation 4 passed implementation-exit",
  "phase-ended implementation 4 passed",
  "phase-started review 4 chain",
  "review-verdict review 4 passed checks",
  "review-verdict review 4 failed independent",
  "phase-ended review 4 failed",
  "escalated 4 max-reworks",
  "phase-started review 4 person",
  "review-verdict review 4 passed checks",
  "review-verdict review 4 passed independent",
  "phase-ended review 4 passed",
  "phase-started merge 4 chain",
  "approval-requested merge 4 pull-request",
  "approval merge 4 approved pull-request",
  "merge-queued merge 4",
  "merge-conflict merge 4",
  "phase-ended merge 4 failed",
  "phase-started implementation 5 merge-conflict",
  "gate-checked implementation 5 passed implementation-exit",
  "phase-ended implementation 5 passed",
  "phase-started review 5 chain",
  "review-verdict review 5 passed checks",
  "review-verdict review 5 passed independent",
  "phase-ended review 5 passed",
  "phase-started merge 5 chain",
  "approval-requested merge 5 pull-request",
  "approval merge 5 approved pull-request",
  "merge-queued merge 5",
  "merge-conflict merge 5",
  "phase-ended merge 5 failed",
  "escalated 5 conflict",
  "abandoned 5",
];

describe("the paths the three tasks do not take", () => {
  it("holds, escalates, changes a criterion, asks about an undeclared diff, reworks to the limit and conflicts twice", async (t) => {
    const { cli, dir, each, enter, checkout, line } = await project(t);
    const role = ["--role", OWNER.role];
    const ok = async (...args) => {
      const result = await cli(...args);
      assert.equal(result.code, 0, `${args.join(" ")}: ${JSON.stringify(result.data)}`);
      await each();
      return result.data;
    };
    const fails = async (...args) => {
      const result = await cli(...args);
      assert.equal(result.code, 1, args.join(" "));
      await each();
      return result.data;
    };
    const round = async (id) => (await cli("show", id)).data.header.round;
    const review = async (id, folder, failing) => {
      await ok("checks", id);
      await ok("verdict", id, verdictFile(join(dir, folder), id, await round(id), failing));
    };

    const id = await enter("Round the invoice total", "github#104");
    await ok("declare", id, planFile(dir, id, { paths: ["src/Billing/**"] }));
    await ok("propose", id, "low");
    await ok("start", id);
    await ok("store", id, "spec", specFile(dir, id));
    await ok("end", id, "specification");
    const worktree = (await ok("start", id)).workspace.path;

    // The gate holds on work that is not committed; past the limit the task waits for a person.
    writeFileSync(join(worktree, "left.txt"), "x\n");
    for (let attempt = 1; attempt <= 4; attempt += 1) await fails("end", id, "implementation");
    assert.equal((await cli("next", id)).data.status, "escalated");
    rmSync(join(worktree, "left.txt"));
    await ok("restart", id, "implementation", ...role, "--reason", "the file is gone");

    // A criterion cannot stand as written: the task goes back to its specification.
    await ok("end", id, "implementation", "--spec-change", "--reason", "ac-3 cannot be shown");
    await ok("start", id);
    const spec = specFile(dir, id);
    writeFileSync(spec, readFileSync(spec, "utf8").replace("with no cancel button", "and offers no way to cancel it"));
    await ok("store", id, "spec", spec);
    await ok("end", id, "specification");
    await ok("start", id);

    // The diff touches a file no declared path covers: a person answers before the phase ends.
    commitIn(worktree, { "src/Billing/Invoice.cs": "class Invoice { int total; }\n", "docs/intro.md": "# Intro, changed\n" });
    await ok("end", id, "implementation");
    assert.equal((await cli("next", id)).data.command, `answer ${id} declarations`);
    await ok("answer", id, "declarations", "--approve", ...role);

    // The review fails once more than the treatment allows reworks; a person restarts it.
    for (let failure = 1; failure <= 3; failure += 1) {
      await ok("start", id);
      await review(id, "failing", "ac-1");
      if (failure === 3) break;
      await ok("start", id);
      commitIn(worktree, { "src/Billing/Invoice.cs": `class Invoice { int total${failure}; }\n` });
      await ok("end", id, "implementation");
    }
    assert.equal((await cli("next", id)).data.status, "escalated");
    await ok("restart", id, "review", ...role, "--reason", "the proof of ac-1 was there");
    await review(id, "passing", null);

    // The integration branch changes the same lines: a conflict, then a second one, which escalates.
    await ok("start", id);
    await ok("merge", id);
    await ok("answer", id, "pull-request", "--approve", ...role);
    const someoneElse = (content) => {
      commitIn(checkout, { "src/Billing/Invoice.cs": content });
      gitIn(checkout, "push", "--quiet");
    };
    someoneElse("class Invoice { string currency; }\n");
    await fails("merge", id);
    await ok("start", id);
    commitIn(worktree, { "src/Billing/Invoice.cs": "class Invoice { int total9; }\n" });
    await ok("end", id, "implementation");
    await ok("start", id);
    await review(id, "passing", null);
    await ok("start", id);
    await ok("merge", id);
    await ok("answer", id, "pull-request", "--approve", ...role);
    await fails("merge", id);
    assert.equal((await cli("next", id)).data.status, "escalated");
    await ok("abandon", id, ...role, "--reason", "the invoice is being rewritten");

    assert.deepEqual(told(line(), id), EXPECTED);
  });
});
