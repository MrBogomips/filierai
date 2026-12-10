import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { answer, end, next, restart, start } from "./chain.mjs";
import { exitGate } from "./gates.mjs";
import { openLine } from "./state.mjs";
import { checkState, recordEvents } from "./tasks.mjs";
import { AS_OWNER, change, commit, implementing, owner } from "./testing/implementing.mjs";
import { INTEGRATION, gitIn } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const types = (result) => result.events.map((event) => event.type);

describe("the task's workspace", () => {
  it("is a branch from the integration branch and a worktree, created when implementation starts", (t) => {
    const { line, id, checkout, worktree, started } = implementing(t);
    assert.deepEqual([started.workspace.branch, started.workspace.created], ["task/t-0001-cancel-an-order-twice", true]);
    assert.equal(worktree, join(checkout, ".filierai/tasks/t-0001-cancel-an-order-twice"));
    assert.equal(gitIn(worktree, "rev-parse", "HEAD"), gitIn(checkout, "rev-parse", INTEGRATION));
    assert.equal(gitIn(checkout, "status", "--porcelain"), "");
    assert.throws(() => gitIn(worktree, "rev-parse", "--abbrev-ref", "@{upstream}"), /no upstream configured/);
    assert.equal(next(line, id).worktree, worktree);
  });

  it("is put back by start when its folder is gone, with the work that was committed", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    rmSync(worktree, { recursive: true, force: true });
    assert.throws(() => end(line, id, "implementation"), refuses(/has no worktree .* run filierai line start t-0001/));

    const restored = start(line, id);
    assert.deepEqual([restored.started, restored.events, restored.workspace.created], [false, [], true]);
    assert.ok(existsSync(join(worktree, "src/Billing/Refund.cs")));
    assert.throws(() => start(line, id), refuses(/is in implementation/));
  });

  it("refuses, and does not crash, when git cannot create it; start creates it once the cause is gone", (t) => {
    const { line, id, worktree, checkout } = implementing(t);
    gitIn(checkout, "worktree", "remove", "--force", worktree);
    gitIn(checkout, "branch", "-D", "task/t-0001-cancel-an-order-twice");
    gitIn(checkout, "branch", "task");
    assert.throws(() => start(line, id), refuses(/cannot be created[\s\S]*then run filierai line start t-0001/));
    gitIn(checkout, "branch", "-D", "task");
    assert.equal(start(line, id).workspace.created, true);
  });

  it("serves the tool when it is called from inside it", (t) => {
    const { id, worktree } = implementing(t);
    assert.equal(next(openLine(worktree), id).phase, "implementation");
  });
});

describe("the gate at the end of implementation", () => {
  it("passes a committed change whose checks are green, and the phase ends", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    const ended = end(line, id, "implementation");
    assert.deepEqual(types(ended), ["gate-checked", "phase-ended"]);
    assert.deepEqual([ended.gate.outcome, ended.gate.attempt, ended.ended, ended.waits], ["passed", 1, true, null]);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("holds work that is not committed, and the phase stays open", (t) => {
    const { line, id, worktree } = implementing(t);
    writeFileSync(join(worktree, "src/Billing/Refund.cs"), "class Refund {}\n");
    const held = end(line, id, "implementation");
    assert.deepEqual(types(held), ["gate-checked"]);
    assert.deepEqual([held.gate.outcome, held.gate.holds, held.ended, held.header.phase], ["held", 1, false, "implementation"]);
    assert.match(held.gate.reason, /work that is not committed: src\/Billing\/Refund.cs/);
  });

  it("holds a red check of the project, with its output", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/broken": "x\n" });
    const held = exitGate(line, id);
    assert.equal(held.gate.outcome, "held");
    assert.match(held.gate.reason, /the checks of the project are not green:\n[\s\S]*FAILED\s+c-build-test/);
  });

  it("holds a branch that changes the folder of the line's state", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "filierai/work/t-0001/notes.md": "x\n" });
    assert.match(exitGate(line, id).gate.reason, /the branch changes filierai\/work\//);
  });

  it("counts the runs of a hook and of the tool together, and only the tool's lets the phase end", (t) => {
    const { line, id } = implementing(t);
    const byHook = exitGate(line, id, { actor: "hook" });
    assert.deepEqual([byHook.events[0].actor, byHook.gate.attempt], ["hook", 1]);
    assert.equal(end(line, id, "implementation").gate.attempt, 2);
  });

  it("escalates the task at the hold past the most the line allows", (t) => {
    const { line, id, worktree } = implementing(t, { files: change("max_holds: 3", "max_holds: 1") });
    writeFileSync(join(worktree, "left.txt"), "x\n");
    assert.deepEqual(types(end(line, id, "implementation")), ["gate-checked"]);
    const last = end(line, id, "implementation");
    assert.deepEqual(types(last), ["gate-checked", "phase-ended", "escalated"]);
    assert.deepEqual([last.events[1].outcome, last.events[2].data.limit, last.header.status], ["failed", "max-holds", "escalated"]);

    const again = restart(line, owner, id, "implementation", { ...AS_OWNER, reason: "the file is gone now" });
    assert.equal(again.header.status, "active");
    rmSync(join(worktree, "left.txt"));
    assert.equal(end(line, id, "implementation").gate.attempt, 1);
  });

  it("records nothing when the branch moves, or a file is left, while the checks run", (t) => {
    const { line, id, worktree } = implementing(t);
    const moves = () => {
      commit(worktree, { "src/broken": "x\n" });
      return [];
    };
    assert.throws(() => end(line, id, "implementation", { check: moves }), refuses(/the worktree of t-0001 changed while its gate ran/));
    const leaves = () => {
      writeFileSync(join(worktree, "build.log"), "x\n");
      return [];
    };
    assert.throws(() => end(line, id, "implementation", { check: leaves }), refuses(/changed while its gate ran/));
    assert.equal(next(line, id).status, "active");
    assert.deepEqual(checkState(line).problems, []);
  });

  it("does not let the phase end on a hook's pass", (t) => {
    const { line, id } = implementing(t);
    assert.equal(exitGate(line, id, { actor: "hook" }).gate.outcome, "passed");
    const passed = { type: "phase-ended", actor: "supervisor", phase: "implementation", round: 1, outcome: "passed" };
    assert.throws(() => recordEvents(line, id, [passed]), refuses(/without a passed implementation-exit gate of the tool/));
  });

  it("runs from inside the task's worktree", (t) => {
    const { id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    assert.equal(end(openLine(worktree), id, "implementation").ended, true);
  });

  it("is refused for a task that is not in implementation", (t) => {
    const { line, id } = implementing(t);
    end(line, id, "implementation");
    assert.throws(() => exitGate(line, id), refuses(/is not in implementation/));
  });
});

describe("a diff beyond the task", () => {
  it("with a floor above the threshold, waits for a person, whose approval raises the threshold and ends the phase", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "Directory.Packages.props": "<Project><!-- a package --></Project>\n" });
    const ended = end(line, id, "implementation");
    assert.deepEqual(types(ended), ["gate-checked", "undeclared-diff", "reassessment-proposed"]);
    assert.deepEqual(ended.events[1].data, { decisions: [], canonical: [], paths: ["Directory.Packages.props"], floor: "medium", rules: ["fr-dependencies"] });
    assert.deepEqual(ended.events[2].data, { from: "low", to: "medium", trigger: "undeclared-diff" });
    assert.deepEqual([ended.ended, ended.waits, ended.header.status], [false, "raise", "waiting"]);
    assert.throws(() => end(line, id, "implementation"), refuses(/waits for a person's answer/));

    const answered = answer(line, owner, id, "raise", { ...AS_OWNER, approve: true });
    assert.deepEqual(types(answered), ["threshold-reassessed", "chain-changed", "phase-ended", "declared", "phase-ended"]);
    assert.deepEqual(answered.header.declares.paths, ["src/Billing/**", "Directory.Packages.props"]);
    assert.deepEqual([answered.header.threshold.confirmed, next(line, id).command], ["medium", `start ${id} review`]);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("refuses an approval when the branch moved after its gate, and still takes a rejection", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "docs/intro.md": "# Intro\n\nMore.\n" });
    end(line, id, "implementation");
    assert.throws(() => exitGate(line, id), refuses(/waits for a person's answer/));
    writeFileSync(join(worktree, "left.txt"), "x\n");
    assert.throws(() => answer(line, owner, id, "declarations", { ...AS_OWNER, approve: true }), refuses(/holds work that is not committed \(left.txt\)/));
    commit(worktree, { "src/broken": "x\n" });
    assert.throws(() => answer(line, owner, id, "declarations", { ...AS_OWNER, approve: true }), refuses(/moved after its gate passed/));
    assert.deepEqual(types(answer(line, owner, id, "declarations", { ...AS_OWNER, approve: false, reason: "it moved" })), ["approval", "phase-ended"]);
  });

  it("takes a file of the register that is not a decision as a path like any other", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "filierai/decisions/README.md": "# Decisions\n" });
    const ended = end(line, id, "implementation", { check: () => [] });
    assert.deepEqual([ended.events[1].data.decisions, ended.events[1].data.paths], [[], ["filierai/decisions/README.md"]]);
  });

  it("when the raise is rejected, goes back to implementation as a rework", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "Directory.Packages.props": "<Project><!-- a package --></Project>\n" });
    end(line, id, "implementation");
    const answered = answer(line, owner, id, "raise", { ...AS_OWNER, approve: false, reason: "no new package" });
    assert.deepEqual(types(answered), ["threshold-reassessed", "phase-ended"]);
    assert.equal(answered.events[1].outcome, "failed");
    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => [phase, round, data.cause]), [["implementation", 2, "rework"]]);
    assert.equal(again.workspace.created, false);
  });

  it("escalates when the rejected diff comes after the reworks the treatment allows", (t) => {
    const { line, id, worktree } = implementing(t, { files: change("max_reworks: 2", "max_reworks: 0") });
    commit(worktree, { "Directory.Packages.props": "<Project><!-- a package --></Project>\n" });
    end(line, id, "implementation");
    const answered = answer(line, owner, id, "raise", { ...AS_OWNER, approve: false, reason: "no new package" });
    assert.deepEqual(types(answered), ["threshold-reassessed", "phase-ended", "escalated"]);
  });

  it("within the threshold, under locks, asks a person about the declarations", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "docs/intro.md": "# Intro\n\nMore.\n" });
    const ended = end(line, id, "implementation");
    assert.deepEqual(types(ended), ["gate-checked", "undeclared-diff", "approval-requested"]);
    assert.deepEqual([ended.waits, ended.events[1].data.paths], ["declarations", ["docs/intro.md"]]);

    const answered = answer(line, owner, id, "declarations", { ...AS_OWNER, approve: true });
    assert.deepEqual(types(answered), ["approval", "declared", "phase-ended"]);
    assert.deepEqual([answered.events[2].outcome, answered.header.declares.paths], ["passed", ["src/Billing/**", "docs/intro.md"]]);
  });

  it("when the declarations are rejected, goes back to implementation as a rework", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "docs/intro.md": "# Intro\n\nMore.\n" });
    end(line, id, "implementation");
    assert.throws(() => answer(line, owner, id, "declarations", { ...AS_OWNER, approve: false }), refuses(/a rejection says why/));
    answer(line, owner, id, "declarations", { ...AS_OWNER, approve: false, reason: "not in this task" });
    assert.equal(next(line, id).cause, "rework");
  });

  it("names the pattern and the decision the diff touches without declaring them", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Orders/Order.cs": "class Order { }\n", "filierai/decisions/dh-0027.md": "---\nid: dh-0027\n---\n" });
    const ended = end(line, id, "implementation", { check: () => [] });
    const { decisions, canonical, floor } = ended.events[1].data;
    assert.deepEqual([decisions, canonical, floor], [["dh-0027"], ["patterns/aggregate-access"], "high"]);
  });

  it("without locks, records the diff beyond the declarations and ends the phase", (t) => {
    const { line, id, worktree } = implementing(t, { files: change("mode: decision-locks", "mode: optimistic") });
    commit(worktree, { "docs/intro.md": "# Intro\n\nMore.\n" });
    assert.deepEqual(types(end(line, id, "implementation")), ["gate-checked", "undeclared-diff", "phase-ended"]);
  });
});

describe("a task that changes the checks map", () => {
  const MAP = "filierai/checks.md";
  const withCheck = (worktree, runs, when = "src/**") => {
    const text = readFileSync(join(worktree, MAP), "utf8");
    const added = `  - {id: c-added, when_touching: ["${when}"], runs: "${runs}", type: computational, decisions: [dh-0027]}\n`;
    return { [MAP]: text.replace("structural:", `${added}structural:`) };
  };

  it("asks a person to read the checks it adds, without a hold and without running them", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n", ...withCheck(worktree, "exit 1") });
    const ended = end(line, id, "implementation");
    assert.deepEqual(types(ended), ["approval-requested"]);
    assert.deepEqual([ended.waits, ended.ended, ended.gate.outcome], ["checks", false, "waits"]);
    assert.deepEqual(ended.events[0].data.added, ["c-added"]);
    assert.equal(ended.header.status, "waiting");
    assert.deepEqual([next(line, id).waits_for, next(line, id).command], ["person", `answer ${id} checks`]);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("asks also for a check the diff does not select", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n", ...withCheck(worktree, "exit 0", "elsewhere/**") });
    assert.equal(end(line, id, "implementation").waits, "checks");
  });

  it("does not hold the station when the hook runs the gate", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n", ...withCheck(worktree, "exit 0") });
    const gate = exitGate(line, id, { actor: "hook" });
    assert.deepEqual([gate.gate.outcome, gate.events], ["waits", []]);
  });

  it("once approved, runs the gate again with the checks as the task wrote them", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n", ...withCheck(worktree, "exit 4") });
    end(line, id, "implementation");
    const approved = answer(line, owner, id, "checks", { ...AS_OWNER, approve: true });
    assert.deepEqual(types(approved), ["approval"]);
    const step = next(line, id);
    assert.deepEqual([step.waits_for, step.command, step.station], ["supervisor", `end ${id} implementation`, undefined]);

    const held = end(line, id, "implementation");
    assert.equal(held.gate.outcome, "held");
    assert.match(held.gate.reason, /FAILED\s+c-added/);
    assert.match(held.gate.reason, /--approved [0-9a-f]+\/[0-9a-f]+/);
    assert.equal(next(line, id).station, "implementation");

    commit(worktree, { [MAP]: readFileSync(join(worktree, MAP), "utf8").replace("exit 4", "exit 0") });
    const again = end(line, id, "implementation");
    assert.deepEqual([again.waits, types(again)], ["checks", ["approval-requested"]]);
    answer(line, owner, id, "checks", { ...AS_OWNER, approve: true });
    // The gate passes; a change of the filierai/ folder is also above the low threshold, by the line-folder rule.
    const passed = end(line, id, "implementation");
    assert.equal(passed.gate.outcome, "passed");
    assert.deepEqual(types(passed), ["gate-checked", "undeclared-diff", "reassessment-proposed"]);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("when rejected, goes back to implementation as a rework", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n", ...withCheck(worktree, "exit 0") });
    end(line, id, "implementation");
    answer(line, owner, id, "checks", { ...AS_OWNER, approve: false, reason: "a check of its own is out of scope" });
    assert.equal(next(line, id).cause, "rework");
    assert.deepEqual(checkState(line).problems, []);
  });
});
