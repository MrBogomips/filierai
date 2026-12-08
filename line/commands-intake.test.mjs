import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { EXIT, run } from "./cli.mjs";
import { standIn } from "./platform.mjs";
import { INTEGRATION, OWNER, makeProject, projectFiles } from "./testing/repos.mjs";

async function line(cwd, ...argv) {
  const out = [];
  const err = [];
  const io = { stdout: (text) => out.push(text), stderr: (text) => err.push(text), cwd, platform: standIn(OWNER.account) };
  const status = await run(["line", ...argv], io);
  return { status, out: out.join(""), err: err.join("") };
}

async function project(t) {
  const { checkout, root } = makeProject(t, { remote: false, files: projectFiles() });
  await line(checkout, "init", INTEGRATION);
  const plan = (name, paths) => {
    writeFileSync(join(root, name), `---\ntask: t-0001\ndeclares: {decisions: [], canonical: [], paths: ${JSON.stringify(paths)}, size: 10}\n---\n`);
    return join(root, name);
  };
  return { checkout, plan };
}

const ENTER = ["enter", "--title", "Fix the typo in the invoice footer", "--source", "github#131", "--category", "billing", "--role", OWNER.role];

describe("the commands of intake", () => {
  it("take a task of the lowest threshold from entry to its chain with no person after the entry", async (t) => {
    const { checkout, plan } = await project(t);

    const entered = await line(checkout, ...ENTER);
    assert.equal(entered.status, EXIT.ok, entered.err);
    assert.match(entered.out, /^entered t-0001: Fix the typo in the invoice footer\nrecorded task-entered \(state [0-9a-f]+\)\n$/);

    const declared = await line(checkout, "declare", "t-0001", plan("plan.md", ["docs/**"]));
    assert.match(declared.out, /^recorded declared/);

    const proposed = await line(checkout, "propose", "t-0001", "low");
    assert.match(proposed.out, /the floor of t-0001 is low\nthe tool confirmed low: the chain is specification, implementation, review, merge\n/);
    assert.equal((await line(checkout, "check")).status, EXIT.ok);
  });

  it("leave a task above the lowest threshold waiting for a person, who confirms it", async (t) => {
    const { checkout, plan } = await project(t);
    await line(checkout, ...ENTER, "--json");
    await line(checkout, "declare", "t-0001", plan("plan.md", ["Directory.Packages.props"]));

    const refused = await line(checkout, "propose", "t-0001", "low");
    assert.equal(refused.status, EXIT.failed);
    assert.match(refused.err, /the floor of t-0001 is medium \(fr-dependencies\)/);

    const proposed = await line(checkout, "propose", "t-0001", "medium");
    assert.match(proposed.out, /medium waits for a person to confirm it/);

    const confirmed = JSON.parse((await line(checkout, "confirm", "t-0001", "--role", OWNER.role, "--json")).out);
    assert.equal(confirmed.header.threshold.confirmed_by, "person:orders-owner");
    assert.deepEqual(confirmed.header.chain, ["analysis", "specification", "implementation", "review", "merge"]);
  });

  it("answer in JSON with the new task's ID", async (t) => {
    const { checkout } = await project(t);
    const data = JSON.parse((await line(checkout, ...ENTER, "--depends-on", "t-0009", "--json")).out);
    assert.match(data.error, /t-0009, which the task would depend on/);
    assert.equal(JSON.parse((await line(checkout, ...ENTER, "--json")).out).id, "t-0001");
  });

  it("refuse an option they do not have, a missing plan file and a missing role", async (t) => {
    const { checkout } = await project(t);
    await line(checkout, ...ENTER);
    for (const [argv, message] of [
      [["enter", "--titel", "x"], /Unknown option '--titel'/],
      [["declare", "t-0001"], /name the plan file/],
      [["declare", "t-0001", "nowhere.md"], /there is no file nowhere\.md/],
      [["declare", "t-0001", "."], /there is no file \./],
      [["declare", "t-0001", "--", "-plan.md"], /there is no file -plan\.md/],
      [["confirm", "t-0001"], /--role <role>/],
      [["propose", "t-0001"], /"" is not a threshold of the line/],
    ]) {
      const result = await line(checkout, ...argv);
      assert.equal(result.status, EXIT.failed, argv.join(" "));
      assert.match(result.err, message);
    }
  });
});
