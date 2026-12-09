import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { end } from "./chain.mjs";
import { COMMANDS, EXIT, run } from "./cli.mjs";
import { HOOKS, stateGuard, subagentStop } from "./hooks.mjs";
import { checkState, readTask } from "./tasks.mjs";
import { change, commit, implementing } from "./testing/implementing.mjs";
import { makeProject } from "./testing/repos.mjs";

async function hook(name, input, cwd) {
  const out = [];
  const status = await run(["line", "hook", name], { stdout: (text) => out.push(text), stderr: (text) => out.push(text), cwd, stdin: typeof input === "string" ? input : JSON.stringify(input) });
  return { status, out: out.join("") };
}

describe("the hook on the stop of the implementation station", () => {
  it("keeps the station at work when the gate holds, with the reason, and records the hold", async (t) => {
    const { line, id, worktree, checkout } = implementing(t);
    writeFileSync(join(worktree, "left.txt"), "x\n");
    const { status, out } = await hook("subagent-stop", { hook_event_name: "SubagentStop", cwd: worktree, agent_type: "filierai:line-implementation" }, checkout);
    assert.equal(status, EXIT.ok);
    const answer = JSON.parse(out);
    assert.equal(answer.decision, "block");
    assert.match(answer.reason, /^The gate at the end of the implementation of t-0001 holds \(hold 1 of 3\):\nwork that is not committed: left.txt\n/);
    const { events } = readTask(line, id);
    assert.deepEqual([events.at(-1).type, events.at(-1).actor, events.at(-1).outcome], ["gate-checked", "hook", "held"]);
  });

  it("says nothing when the gate passes, and the tool checks again", async (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    assert.equal(subagentStop({ cwd: worktree }), null);
    assert.equal(end(line, id, "implementation").gate.attempt, 2);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("lets the station stop once the gate has held as often as the line allows", (t) => {
    const { line, id, worktree } = implementing(t, { files: change("max_holds: 3", "max_holds: 1") });
    writeFileSync(join(worktree, "left.txt"), "x\n");
    assert.equal(subagentStop({ cwd: worktree }).decision, "block");
    assert.equal(subagentStop({ cwd: worktree }), null);
    assert.equal(readTask(line, id).state.exitAttempts, 1);
  });

  it("says nothing when no task, or a task that waits for a person, is in implementation", (t) => {
    const { line, id, worktree } = implementing(t);
    commit(worktree, { "docs/intro.md": "# Intro\n\nMore.\n" });
    assert.equal(end(line, id, "implementation").waits, "declarations");
    writeFileSync(join(worktree, "left.txt"), "x\n");
    assert.equal(subagentStop({ cwd: worktree }), null);
  });

  it("says nothing, and does not fail, where there is no line or the input cannot be read", async (t) => {
    const { checkout } = makeProject(t, { remote: false });
    for (const input of [{ cwd: checkout }, "not json", ""]) {
      assert.deepEqual(await hook("subagent-stop", input, checkout), { status: EXIT.ok, out: "" });
    }
  });
});

describe("the guard on the line's state", () => {
  const denied = (answer) => answer?.hookSpecificOutput.permissionDecision;

  it("refuses an edit of a file in the state worktree, existing or new, and tells to call the tool", async (t) => {
    const { checkout } = implementing(t);
    const state = join(checkout, ".filierai/line/filierai/work");
    for (const file_path of [join(state, "t-0001-cancel-an-order-twice/events.yml"), join(state, "t-0009-new/notes/plan.md")]) {
      assert.equal(denied(stateGuard({ tool_name: "Write", tool_input: { file_path } })), "deny");
    }
    const { out } = await hook("state-guard", { tool_name: "NotebookEdit", tool_input: { notebook_path: join(state, "x.ipynb") } }, checkout);
    assert.match(JSON.parse(out).hookSpecificOutput.permissionDecisionReason, /only the tool writes: run a command of "filierai line"/);
  });

  it("lets through every other file: the project's, a task's worktree, a folder that only has the name", async (t) => {
    const { checkout, worktree } = implementing(t);
    const { checkout: plain } = makeProject(t, { remote: false });
    for (const file_path of [join(checkout, "src/Billing/Invoice.cs"), join(worktree, "src/Billing/Refund.cs"), join(plain, ".filierai/line/notes.md"), "relative.md"]) {
      assert.equal(stateGuard({ tool_input: { file_path } }), null, file_path);
    }
    assert.equal(stateGuard({ tool_input: { command: "ls" } }), null);
  });
});

describe("the plugin's hooks file", () => {
  const file = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const entries = Object.values(file.hooks).flat();

  it("calls a hook the tool answers, through the plugin's own folder, with a time limit", () => {
    assert.ok(Object.hasOwn(COMMANDS, "hook"));
    for (const handler of entries.flatMap((entry) => entry.hooks)) {
      const called = /^"\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/filierai" line hook ([a-z-]+)$/.exec(handler.command);
      assert.ok(called, handler.command);
      assert.ok(Object.hasOwn(HOOKS, called[1]), called[1]);
      assert.ok(Number.isInteger(handler.timeout));
    }
  });

  it("matches the stop of the implementation station only, and the tools that edit files", () => {
    const [stop] = file.hooks.SubagentStop;
    assert.ok(new RegExp(stop.matcher).test("filierai:line-implementation"));
    assert.ok(!new RegExp(stop.matcher).test("filierai:line-reviewer"));
    assert.ok(!new RegExp(stop.matcher).test(""));
    assert.equal(file.hooks.PreToolUse[0].matcher, "Edit|Write|MultiEdit|NotebookEdit");
  });
});
