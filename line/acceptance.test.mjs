// The whole path, without agents: three tasks, one for each treatment, go from their entry to the integration
// branch through the commands alone, moved by a scripted supervisor that asks the tool what comes next.

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { standIn } from "./platform.mjs";
import { openLine } from "./state.mjs";
import { readTask } from "./tasks.mjs";
import { INTEGRATION, OWNER, gitIn, makeProject, projectFiles } from "./testing/repos.mjs";
import { cliIn, commitIn, planFile, supervise } from "./testing/supervisor.mjs";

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
  return { cli, dir, each, enter, remote, line: () => openLine(checkout) };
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
