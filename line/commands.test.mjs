import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { COMMANDS, EXIT, run } from "./cli.mjs";
import { openLine } from "./state.mjs";
import { recordEvents } from "./tasks.mjs";
import { lowTaskLog } from "./testing/logs.mjs";
import { INTEGRATION, STATE, gitIn, makeProject } from "./testing/repos.mjs";

const BIN = fileURLToPath(new URL("../bin/filierai", import.meta.url));

async function line(cwd, ...argv) {
  const out = [];
  const err = [];
  const status = await run(["line", ...argv], { stdout: (text) => out.push(text), stderr: (text) => err.push(text), cwd });
  return { status, out: out.join(""), err: err.join("") };
}

async function withTask(t) {
  const { checkout } = makeProject(t, { remote: false });
  await line(checkout, "init", INTEGRATION);
  const state = openLine(checkout);
  const [{ seq, at, ...entered }] = lowTaskLog();
  recordEvents(state, "t-0042", [entered], { folder: "t-0042-cancel-order" });
  return { checkout, state, header: join(state.work, "t-0042-cancel-order", "status.md") };
}

describe("the command table", () => {
  it("lists every command with a summary", async () => {
    const { out } = await line(process.cwd(), "--help");
    for (const name of Object.keys(COMMANDS)) assert.match(out, new RegExp(`^  ${name}\\s+\\S`, "m"));
  });
});

describe("init", () => {
  it("sets the checkout up and says what it did", async (t) => {
    const { checkout } = makeProject(t);
    const result = await line(checkout, "init", INTEGRATION);
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /created the state branch filierai-line/);
    assert.match(result.out, /the integration branch is dev/);
    assert.equal(gitIn(checkout, "rev-list", "--count", STATE), "1");
  });

  it("answers in JSON when asked", async (t) => {
    const { checkout } = makeProject(t, { remote: false });
    const data = JSON.parse((await line(checkout, "init", INTEGRATION, "--json")).out);
    assert.deepEqual({ created: data.created, integration: data.integration, stateBranch: data.stateBranch }, { created: true, integration: INTEGRATION, stateBranch: STATE });
  });

  it("refuses a call without a branch", async (t) => {
    const { checkout } = makeProject(t, { remote: false });
    const result = await line(checkout, "init");
    assert.equal(result.status, EXIT.failed);
    assert.match(result.err, /filierai line init: name the integration branch/);
  });

  it("works through the executable, from the folder it is called in", (t) => {
    const { checkout } = makeProject(t, { remote: false });
    const result = spawnSync(process.execPath, [BIN, "line", "init", INTEGRATION], { cwd: checkout, encoding: "utf8" });
    assert.equal(result.status, EXIT.ok, result.stderr);
    assert.equal(gitIn(checkout, "rev-list", "--count", STATE), "1");
  });
});

describe("check", () => {
  it("passes on a sound line and names the state it read", async (t) => {
    const { checkout, state } = await withTask(t);
    const result = await line(checkout, "check");
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /the role map and 1 task are sound/);
    const data = JSON.parse((await line(checkout, "check", "--json")).out);
    assert.deepEqual(data, { ok: true, tasks: 1, state: gitIn(state.worktree, "rev-parse", "--short", "HEAD") });
  });

  it("fails with every problem when the state was edited by hand", async (t) => {
    const { checkout, header } = await withTask(t);
    writeFileSync(header, readFileSync(header, "utf8").replace("status: queued", "status: closed"));
    const result = await line(checkout, "check");
    assert.equal(result.status, EXIT.failed);
    assert.match(result.err, /changes that are not a commit/);
    assert.match(result.err, /status\.md does not match the log/);
  });

  it("refuses a checkout that is not set up", async (t) => {
    const { checkout } = makeProject(t, { remote: false });
    const result = await line(checkout, "check");
    assert.equal(result.status, EXIT.failed);
    assert.match(result.err, /run filierai line init/);
  });

  it("fails on a configuration that became invalid on the integration branch", async (t) => {
    const { checkout } = await withTask(t);
    const file = join(checkout, "filierai/roles.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("id: orders-owner", "id: Orders Owner"));
    gitIn(checkout, "commit", "--quiet", "--all", "-m", "break the role map");
    const result = await line(checkout, "check");
    assert.equal(result.status, EXIT.failed);
    assert.match(result.err, /filierai\/roles\.md/);
  });
});

describe("rebuild", () => {
  it("rewrites a header edited by hand, and then has nothing to do", async (t) => {
    const { checkout, state, header } = await withTask(t);
    const sound = readFileSync(header, "utf8");
    writeFileSync(header, sound.replace("status: queued", "status: closed"));
    gitIn(state.worktree, "commit", "--quiet", "--all", "-m", "by hand");

    const result = await line(checkout, "rebuild", "t-0042");
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /rebuilt the header of t-0042/);
    assert.equal(readFileSync(header, "utf8"), sound);
    assert.match((await line(checkout, "rebuild", "t-0042")).out, /already matches its log/);
    assert.equal((await line(checkout, "check")).status, EXIT.ok);
  });

  it("refuses a call without a task", async (t) => {
    const { checkout } = await withTask(t);
    const result = await line(checkout, "rebuild");
    assert.equal(result.status, EXIT.failed);
    assert.match(result.err, /is not a task ID/);
  });
});
