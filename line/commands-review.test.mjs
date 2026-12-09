import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { end, start } from "./chain.mjs";
import { COMMANDS, EXIT, run } from "./cli.mjs";
import { standIn } from "./platform.mjs";
import { commit, implementing } from "./testing/implementing.mjs";
import { OWNER } from "./testing/repos.mjs";

async function line(cwd, ...argv) {
  const out = [];
  const err = [];
  const status = await run(["line", ...argv], { stdout: (text) => out.push(text), stderr: (text) => err.push(text), cwd, platform: standIn(OWNER.account) });
  return { status, out: out.join(""), err: err.join("") };
}

describe("the commands of the review", () => {
  it("give the tool's verdict, then take a reviewer's file from the folder the tool is called in", async (t) => {
    const { line: opened, id, worktree, checkout, root } = implementing(t);
    commit(worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
    end(opened, id, "implementation");
    start(opened, id, "review");
    assert.ok(Object.hasOwn(COMMANDS, "checks") && Object.hasOwn(COMMANDS, "verdict"));

    const checked = await line(checkout, "checks", id);
    assert.equal(checked.status, EXIT.ok, checked.err);
    assert.match(checked.out, /^checks: passed\nrecorded review-verdict \(state [0-9a-f]+\)\n$/);

    for (const criterion of ["ac-1", "ac-2", "ac-3"]) writeFileSync(join(root, `${criterion}.txt`), "proof\n");
    const criteria = ["ac-1", "ac-2", "ac-3"].map((criterion) => `  - {id: ${criterion}, verdict: satisfied, evidence: ${criterion}.txt}`).join("\n");
    writeFileSync(join(root, "verdict.md"), `---\ntask: ${id}\nreviewer: independent\nfindings: 0\ncriteria:\n${criteria}\n---\n`);
    const given = await line(worktree, "verdict", id, join(root, "verdict.md"));
    assert.equal(given.status, EXIT.ok, given.err);
    assert.match(given.out, /^independent: passed\nreview of t-0001 ended passed\nrecorded review-verdict, phase-ended/);

    const missing = await line(checkout, "verdict", id);
    assert.deepEqual([missing.status, /name the task and the verdict file/.test(missing.err)], [EXIT.failed, true]);
  });
});
