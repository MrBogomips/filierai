// A task that changes the checks map, past the gate: what the person is shown, the hook and the gate command, and
// the approved map in the review and in the merge queue.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { answer, end, next, start } from "./chain.mjs";
import { EXIT, run } from "./cli.mjs";
import { exitGate } from "./gates.mjs";
import { subagentStop } from "./hooks.mjs";
import { merge } from "./merge.mjs";
import { standIn } from "./platform.mjs";
import { checks, verdict } from "./review.mjs";
import { checkState, readTask } from "./tasks.mjs";
import { AS_OWNER, change, commit, implementing, owner } from "./testing/implementing.mjs";
import { passedVerdict } from "./testing/merging.mjs";
import { INTEGRATION, OWNER, gitIn } from "./testing/repos.mjs";

const MAP = "filierai/checks.md";
const types = (result) => result.events.map((event) => event.type);

/** The task's checks map with one more check, under src/. */
function withCheck(root, runs = "exit 0", id = "c-added") {
  const text = readFileSync(join(root, MAP), "utf8");
  const added = `  - {id: ${id}, when_touching: ["src/**"], runs: "${runs}", type: computational, decisions: [dh-0027]}\n`;
  return { [MAP]: text.replace("structural:", `${added}structural:`) };
}

// A change of filierai/ stays within the low threshold, and the task declares the map, so that the gate's
// answer is about the checks only. The merge needs no approval.
const LOW = (files) =>
  change("approvals: []\n    merge: pull-request", "approvals: []\n    merge: auto")(
    change("confirm: auto", "confirm: person")(change("when: line-folder\n    floor: high", "when: line-folder\n    floor: low")(files)),
  );
const DECLARES = { paths: ["src/Billing/**", MAP], changes_line: true };

/** A task whose implementation added a check that a person has not read yet. */
function asking(t, options = {}) {
  const made = implementing(t, { files: LOW, declares: DECLARES, ...options });
  commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n", ...withCheck(made.worktree) });
  return made;
}

describe("a request about the checks map", () => {
  it("names the checks and how to print them", (t) => {
    const { line, id } = asking(t);
    end(line, id, "implementation");
    const step = next(line, id);
    assert.equal(step.waits_for, "person");
    assert.match(step.action, /adds c-added/);
    assert.match(step.action, /filierai project checks --base \S+ --root <worktree>/);
  });

  it("holds first on what the station can fix, without running the checks", (t) => {
    const { line, id, worktree } = asking(t);
    writeFileSync(join(worktree, "left.txt"), "x\n");
    const held = end(line, id, "implementation");
    assert.equal(held.gate.outcome, "held");
    assert.match(held.gate.reason, /work that is not committed: left.txt/);
    assert.doesNotMatch(held.gate.reason, /NOT-RUN|ADDED/);
  });

  it("holds, without running the checks, when the maps cannot be compared", (t) => {
    const { line, id } = asking(t);
    let ran = false;
    const held = exitGate(line, id, { readMap: () => ({ failed: "spawn git EAGAIN" }), check: () => ((ran = true), []) });
    assert.equal(held.gate.outcome, "held");
    assert.match(held.gate.reason, /could not be compared[\s\S]*EAGAIN/);
    assert.equal(ran, false);
  });

  it("lets the station stop through the hook, and records nothing", (t) => {
    const { line, id, worktree } = asking(t);
    const before = readTask(line, id).events.length;
    assert.equal(subagentStop({ cwd: worktree }), null);
    assert.equal(readTask(line, id).events.length, before);
  });

  it("is not recorded by the gate command, which says that end asks", async (t) => {
    const { line, id, checkout } = asking(t);
    const out = [];
    const status = await run(["line", "gate", id, "implementation-exit"], { stdout: (text) => out.push(text), stderr: (text) => out.push(text), cwd: checkout });
    assert.equal(status, EXIT.ok, out.join(""));
    assert.match(out.join(""), /waits: the task changes checks of the map that no person has read \(c-added\)/);
    assert.equal(exitGate(line, id).gate.outcome, "waits");
    assert.equal(readTask(line, id).state.approvalOpen, null);
  });
});

describe("an approved checks map", () => {
  /** The same task, with the map approved and the implementation ended. */
  function approved(t, options) {
    const made = asking(t, options);
    const { line, id } = made;
    assert.equal(end(line, id, "implementation").waits, "checks");
    answer(line, owner, id, "checks", { ...AS_OWNER, approve: true });
    assert.equal(end(line, id, "implementation").ended, true);
    return made;
  }

  it("runs its checks in the review, as the task wrote them", (t) => {
    const { line, id } = approved(t);
    start(line, id, "review");
    const reviewed = checks(line, id);
    assert.deepEqual(reviewed.problems, []);
    assert.equal(reviewed.events[0].outcome, "passed");
  });

  /** The task through its review to the merge phase, with its platform. */
  function merging(t) {
    const made = approved(t, { remote: true });
    const { line, id, bare } = made;
    const platform = standIn(OWNER.account, { repo: bare });
    start(line, id, "review");
    checks(line, id);
    const { dir, file } = passedVerdict(t, id);
    verdict(line, platform, id, file, { dir });
    start(line, id, "merge");
    return { ...made, platform };
  }

  it("runs its checks in the merge queue, on the merged code", (t) => {
    const { line, id, platform } = merging(t);
    const merged = merge(line, platform, id);
    assert.deepEqual(types(merged).slice(-3), ["merged", "phase-ended", "closed"]);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("is a new map once the integration branch changes the checks too, which a person reads again", (t) => {
    const { line, id, platform, checkout, worktree } = merging(t);
    commit(checkout, withCheck(checkout, "exit 0", "c-theirs"), "their check");
    gitIn(checkout, "push", "--quiet");
    const merged = merge(line, platform, id);
    assert.equal(merged.failed, true);
    assert.ok(types(merged).includes("merge-conflict"));

    start(line, id, "implementation");
    const theirs = gitIn(checkout, "rev-parse", INTEGRATION);
    try {
      gitIn(worktree, "merge", "--quiet", "--no-edit", theirs);
    } catch {
      // Both sides added a line before structural: keep both checks.
      const text = readFileSync(join(worktree, MAP), "utf8").replace(/^(<<<<<<<|=======|>>>>>>>).*\n/gm, "");
      commit(worktree, { [MAP]: text }, "merge the integration branch");
    }
    const again = end(line, id, "implementation");
    assert.deepEqual([again.waits, types(again)], ["checks", ["approval-requested"]]);
    assert.deepEqual(checkState(line).problems, []);
  });
});
