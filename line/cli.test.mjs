import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { EXIT, run } from "./cli.mjs";

const BIN = fileURLToPath(new URL("../bin/filierai", import.meta.url));
const MANIFEST = fileURLToPath(new URL("../.claude-plugin/plugin.json", import.meta.url));
const pluginVersion = JSON.parse(readFileSync(MANIFEST, "utf8")).version;

function capture() {
  const out = [];
  const err = [];
  return {
    io: { stdout: (text) => out.push(text), stderr: (text) => err.push(text) },
    out: () => out.join(""),
    err: () => err.join(""),
  };
}

async function runWith(argv, commands) {
  const sink = capture();
  const status = await run(argv, sink.io, commands);
  return { status, out: sink.out(), err: sink.err() };
}

describe("usage", () => {
  it("exits with a usage error when no group is given", async () => {
    const result = await runWith([]);
    assert.equal(result.status, EXIT.usage);
    assert.match(result.err, /usage: filierai line <command>/);
    assert.equal(result.out, "");
  });

  it("rejects a group other than line", async () => {
    const result = await runWith(["setup"]);
    assert.equal(result.status, EXIT.usage);
    assert.match(result.err, /unknown group "setup"/);
  });

  it("rejects an unknown command and lists the known ones", async () => {
    const commands = { board: { summary: "Print the board.", run: async () => ({}) } };
    const result = await runWith(["line", "nope"], commands);
    assert.equal(result.status, EXIT.usage);
    assert.match(result.err, /unknown command "nope"/);
    assert.match(result.err, /board/);
  });

  it("prints the commands with --help and exits 0", async () => {
    const commands = { board: { summary: "Print the board.", run: async () => ({}) } };
    const result = await runWith(["line", "--help"], commands);
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /board\s+Print the board\./);
  });

  it("prints one command's summary with --help after its name, without running it", async () => {
    let ran = false;
    const commands = { echo: { summary: "Prints its arguments: echo <task>", run: async () => ((ran = true), { text: "", data: {} }) } };
    const result = await runWith(["line", "echo", "t-0042", "--help"], commands);
    assert.deepEqual([result.status, ran], [EXIT.ok, false]);
    assert.equal(result.out, "filierai line echo: Prints its arguments: echo <task>\n");
  });

  it("prints the plugin's version with --version", async () => {
    const result = await runWith(["line", "--version"]);
    assert.equal(result.status, EXIT.ok);
    assert.equal(result.out, `${pluginVersion}\n`);
  });
});

describe("commands", () => {
  const commands = {
    echo: {
      summary: "Return its arguments.",
      run: async ({ args, json }) => ({ text: `got ${args.join(" ")}`, data: { args, json } }),
    },
    refuse: {
      summary: "Always fail.",
      run: async () => {
        throw Object.assign(new Error("the task does not exist"), { expected: true });
      },
    },
    crash: {
      summary: "Fail unexpectedly.",
      run: async () => {
        throw new TypeError("boom");
      },
    },
  };

  it("passes the remaining arguments and prints the text result", async () => {
    const result = await runWith(["line", "echo", "t-0042", "high"], commands);
    assert.equal(result.status, EXIT.ok);
    assert.equal(result.out, "got t-0042 high\n");
  });

  it("prints the data as JSON with --json, wherever the flag stands", async () => {
    const result = await runWith(["line", "echo", "--json", "t-0042"], commands);
    assert.equal(result.status, EXIT.ok);
    assert.deepEqual(JSON.parse(result.out), { args: ["t-0042"], json: true });
  });

  it("takes everything after -- as arguments, --json included", async () => {
    const result = await runWith(["line", "echo", "t-0042", "--", "--json", "--help"], commands);
    assert.equal(result.status, EXIT.ok);
    assert.equal(result.out, "got t-0042 -- --json --help\n");
  });

  it("reports a refusal on stderr and exits 1", async () => {
    const result = await runWith(["line", "refuse"], commands);
    assert.equal(result.status, EXIT.failed);
    assert.equal(result.err, "filierai line refuse: the task does not exist\n");
    assert.equal(result.out, "");
  });

  it("reports a refusal as JSON with --json", async () => {
    const result = await runWith(["line", "refuse", "--json"], commands);
    assert.equal(result.status, EXIT.failed);
    assert.deepEqual(JSON.parse(result.out), { error: "the task does not exist" });
  });

  it("does not hide an unexpected error", async () => {
    await assert.rejects(runWith(["line", "crash"], commands), TypeError);
  });
});

describe("executable", () => {
  it("is executable and answers --version", () => {
    accessSync(BIN, constants.X_OK);
    const result = spawnSync(BIN, ["line", "--version"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${pluginVersion}\n`);
  });

  it("answers --version without a group", () => {
    const result = spawnSync(BIN, ["--version"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${pluginVersion}\n`);
  });

  it("lists --version in its help", () => {
    const result = spawnSync(BIN, ["--help"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /--version/);
  });

  it("exits 2 on a usage error", () => {
    const result = spawnSync(BIN, [], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage: filierai line/);
  });
});
