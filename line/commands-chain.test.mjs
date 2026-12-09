import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { COMMANDS, EXIT, run } from "./cli.mjs";
import { standIn } from "./platform.mjs";
import { docExample } from "./testing/doc-examples.mjs";
import { INTEGRATION, OWNER, makeProject, projectFiles } from "./testing/repos.mjs";

async function line(cwd, ...argv) {
  const out = [];
  const err = [];
  const io = { stdout: (text) => out.push(text), stderr: (text) => err.push(text), cwd, platform: standIn(OWNER.account) };
  const status = await run(["line", ...argv], io);
  return { status, out: out.join(""), err: err.join("") };
}

/** A project with one task whose threshold, `high`, a person confirmed. */
async function project(t) {
  const { checkout, root } = makeProject(t, { remote: false, files: projectFiles() });
  const file = (name, content) => {
    writeFileSync(join(root, name), content);
    return join(root, name);
  };
  await line(checkout, "init", INTEGRATION);
  await line(checkout, "enter", "--title", "Cancel an order twice", "--source", "github#128", "--category", "orders", "--role", OWNER.role);
  await line(checkout, "declare", "t-0001", file("plan.md", '---\ntask: t-0001\ndeclares: {decisions: [], canonical: [], paths: ["docs/**"], size: 10}\n---\n'));
  await line(checkout, "propose", "t-0001", "high", "--reason", "touches the checkout flow");
  await line(checkout, "confirm", "t-0001", "--role", OWNER.role);
  return { checkout, spec: file("spec.md", docExample("4. Specification criteria").replace("t-0042", "t-0001")) };
}

const ok = (result) => {
  assert.equal(result.status, EXIT.ok, result.err);
  return result.out;
};

describe("the commands of the chain", () => {
  it("are all in the tool's list", () => {
    for (const name of ["abandon", "answer", "end", "next", "request", "restart", "start", "store"]) assert.ok(Object.hasOwn(COMMANDS, name), name);
  });

  it("take a task through its first phases, with a person's approval", async (t) => {
    const { checkout, spec } = await project(t);

    assert.match(ok(await line(checkout, "next", "t-0001")), /^t-0001 is queued\nnext: start analysis\ncommand: filierai line start t-0001 analysis\n$/);
    assert.match(ok(await line(checkout, "start", "t-0001")), /^t-0001 is in analysis, round 1\nrecorded phase-started/);
    assert.match(ok(await line(checkout, "end", "t-0001", "analysis")), /^analysis of t-0001 ended passed\n/);

    ok(await line(checkout, "start", "t-0001", "specification"));
    assert.match(ok(await line(checkout, "store", "t-0001", "spec", spec)), /^stored the specification of t-0001, \d+ criteria \(state [0-9a-f]+\)\n$/);
    assert.match(ok(await line(checkout, "store", "t-0001", "spec", spec)), /already stored/);
    assert.match(ok(await line(checkout, "request", "t-0001", "phase")), /^t-0001 waits for a person to approve its specification\n/);
    assert.match(ok(await line(checkout, "next", "t-0001")), /waits for a person: a person answers the request about the phase/);

    const answered = ok(await line(checkout, "answer", "t-0001", "phase", "--approve", "--role", OWNER.role));
    assert.match(answered, /^the phase of t-0001 is approved; the task is active\n/);
    ok(await line(checkout, "end", "t-0001", "specification"));
    assert.equal(JSON.parse(ok(await line(checkout, "next", "t-0001", "--json"))).command, "start t-0001 implementation");
    ok(await line(checkout, "check"));
  });

  it("refuse an answer that is both, a store without its file, and a phase that is not the next", async (t) => {
    const { checkout } = await project(t);
    for (const [argv, message] of [
      [["answer", "t-0001", "phase", "--approve", "--reject", "--role", OWNER.role], /--approve or --reject, not both/],
      [["store", "t-0001", "spec"], /name what to store and its file/],
      [["start", "t-0001", "implementation"], /the next phase of t-0001 is analysis/],
      [["end", "t-0001"], /t-0001 is in no phase/],
      [["next"], /"" is not a task ID/],
      [["restart", "t-0001", "analysis", "--role", OWNER.role, "--reason", "x"], /is not escalated/],
    ]) {
      const result = await line(checkout, ...argv);
      assert.equal(result.status, EXIT.failed, argv.join(" "));
      assert.match(result.err, message);
    }
  });

  it("let a person abandon a task", async (t) => {
    const { checkout } = await project(t);
    const result = await line(checkout, "abandon", "t-0001", "--role", OWNER.role, "--reason", "withdrawn");
    assert.match(ok(result), /^t-0001 is abandoned\nrecorded abandoned/);
    assert.match(ok(await line(checkout, "next", "t-0001")), /nothing to do: the task is abandoned/);
  });
});

describe("the gate, as a command", () => {
  it("fails when the gate holds, after recording the hold, and tells the worktree at the start", async (t) => {
    const { checkout, spec } = await project(t);
    ok(await line(checkout, "start", "t-0001"));
    ok(await line(checkout, "end", "t-0001", "analysis"));
    ok(await line(checkout, "start", "t-0001"));
    ok(await line(checkout, "store", "t-0001", "spec", spec));
    ok(await line(checkout, "request", "t-0001", "phase"));
    ok(await line(checkout, "answer", "t-0001", "phase", "--approve", "--role", OWNER.role));
    ok(await line(checkout, "end", "t-0001", "specification"));

    const started = ok(await line(checkout, "start", "t-0001"));
    assert.match(started, /\nworktree: .*\.filierai\/tasks\/t-0001-cancel-an-order-twice \(branch task\/t-0001-cancel-an-order-twice\)\n/);
    const worktree = join(checkout, ".filierai/tasks/t-0001-cancel-an-order-twice");
    writeFileSync(join(worktree, "left.txt"), "x\n");

    for (const argv of [["gate", "t-0001", "implementation-exit", "--hook"], ["end", "t-0001", "implementation"]]) {
      const held = await line(checkout, ...argv);
      assert.equal(held.status, EXIT.failed);
      assert.match(held.out, /^the gate of t-0001 holds \(attempt \d, hold \d\):\nwork that is not committed: left.txt\nrecorded gate-checked/);
    }
    assert.match((await line(checkout, "gate", "t-0001", "merge-queue")).err, /is not a gate to run by hand/);
    ok(await line(checkout, "check"));
  });
});
