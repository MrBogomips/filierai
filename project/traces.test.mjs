import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { run } from "./cli.mjs";
import { readEvent, readTraces } from "./traces.mjs";

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), "filierai-traces-"));
  roots.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}

const event = (values = {}) => ({
  plugin: "eng-skills", version: "0.12.0", skill: "adr", start: "2026-12-10T09:30:00Z", duration_ms: 400, outcome: "ok", ...values,
});
const lines = (...events) => events.map((e) => (typeof e === "string" ? e : JSON.stringify(e))).join("\n") + "\n";

async function cli(args, env = {}) {
  const out = [];
  const saved = process.env.HARNESS_TRACE_DIR;
  if ("HARNESS_TRACE_DIR" in env) process.env.HARNESS_TRACE_DIR = env.HARNESS_TRACE_DIR;
  else delete process.env.HARNESS_TRACE_DIR;
  try {
    const status = await run(["project", "traces", ...args], { stdout: (t) => out.push(t), stderr: (t) => out.push(t) });
    return { status, text: out.join("") };
  } finally {
    if (saved === undefined) delete process.env.HARNESS_TRACE_DIR;
    else process.env.HARNESS_TRACE_DIR = saved;
  }
}

describe("one event of a trace", () => {
  it("reads an event and ignores the fields it does not know", () => {
    const { event: read, problem } = readEvent(JSON.stringify(event({ tokens: 12 })), "eng-skills");
    assert.equal(problem, null);
    assert.equal(read.skill, "adr");
  });

  it("refuses what the format does not allow", () => {
    const cases = [
      ["{", "eng-skills", /not valid JSON/],
      ["[1]", "eng-skills", /not a JSON object/],
      [JSON.stringify(event()), "ui-skills", /differs from the file name/],
      [JSON.stringify(event({ skill: undefined })), "eng-skills", /neither a skill nor a script/],
      [JSON.stringify(event({ outcome: "skipped" })), "eng-skills", /outcome must be/],
      [JSON.stringify(event({ duration_ms: 1.5 })), "eng-skills", /whole milliseconds/],
      [JSON.stringify(event({ start: "2026-12-10 09:30" })), "eng-skills", /UTC time/],
      [JSON.stringify(event({ script: "/abs/run.py" })), "eng-skills", /relative to the plugin root/],
      [`${JSON.stringify(event())}\r`, "eng-skills", /CRLF/],
    ];
    for (const [line, plugin, problem] of cases) assert.match(readEvent(line, plugin).problem, problem, line);
  });
});

describe("the traces of a folder", () => {
  it("sums the runs by plugin, skill and script, and keeps the runs that could not run apart", () => {
    const dir = folder({
      "eng-skills.jsonl": lines(
        event(),
        event({ outcome: "failed", duration_ms: 100, start: "2026-12-10T10:00:00Z" }),
        event({ outcome: "not_run", duration_ms: 0, version: "0.13.0" }),
        event({ script: "skills/adr/scripts/adr_index.py", duration_ms: 12 }),
      ),
      "notes.txt": "not a trace\n",
    });
    const traces = readTraces(dir);
    assert.deepEqual(traces.files, ["eng-skills.jsonl"]);
    assert.equal(traces.events, 4);
    const adr = traces.rows.find((row) => row.skill === "adr" && row.script === null);
    assert.deepEqual([adr.runs, adr.ok, adr.failed, adr.not_run, adr.duration_ms], [3, 1, 1, 1, 500]);
    assert.deepEqual(adr.versions, ["0.12.0", "0.13.0"]);
    assert.equal(adr.last, "2026-12-10T10:00:00Z");
    assert.equal(traces.rows.length, 2);
  });

  it("compares the start of runs as times, with or without fractions of a second", () => {
    const dir = folder({
      "eng-skills.jsonl": lines(event({ start: "2026-12-10T09:30:00.250Z" }), event({ start: "2026-12-10T09:30:00Z" })),
    });
    assert.equal(readTraces(dir).rows[0].last, "2026-12-10T09:30:00.250Z");
  });

  it("refuses a start that is not a real time", () => {
    const { problem } = readEvent(JSON.stringify(event({ start: "2026-13-45T09:30:00Z" })), "eng-skills");
    assert.match(problem, /start must be a UTC time/);
  });

  it("counts the lines it cannot read, and still reads the others", () => {
    const dir = folder({ "eng-skills.jsonl": `${lines(event(), "garbage", "")}${JSON.stringify(event())}` });
    const traces = readTraces(dir);
    assert.equal(traces.events, 1);
    assert.deepEqual(
      traces.malformed.map((m) => [m.line, m.problem]),
      [[4, "the last event does not end with a line feed"], [2, "not valid JSON"], [3, "blank line"]],
    );
  });

  it("refuses a script path that leaves the plugin root", () => {
    for (const script of ["../x.py", "skills/../../x.py", "./x.py"]) {
      assert.match(readEvent(JSON.stringify(event({ script })), "eng-skills").problem, /script must be a path/, script);
    }
  });

  it("reads a folder that does not exist yet as one with no traces", () => {
    const traces = readTraces(join(folder({}), "missing"));
    assert.deepEqual([traces.files, traces.events], [[], 0]);
  });

  it("refuses a relative folder", () => {
    assert.throws(() => readTraces("traces"), /absolute path/);
  });
});

describe("filierai project traces", () => {
  it("reads the folder HARNESS_TRACE_DIR names", async () => {
    const dir = folder({ "eng-skills.jsonl": lines(event(), "{") });
    const { status, text } = await cli([], { HARNESS_TRACE_DIR: dir });
    assert.equal(status, 0);
    assert.match(text, /eng-skills adr: 1 runs, 1 ok, 0 failed, 0 not run, 0\.4s/);
    assert.match(text, /MALFORMED eng-skills\.jsonl:2: not valid JSON/);
    assert.match(text, /Traces: 1 events in 1 files of .*, 1 lines not read/);
  });

  it("takes --dir over the variable, and prints JSON", async () => {
    const dir = folder({ "eng-skills.jsonl": lines(event()) });
    const { status, text } = await cli(["--dir", dir, "--json"], { HARNESS_TRACE_DIR: "/nowhere" });
    assert.equal(status, 0);
    assert.equal(JSON.parse(text).events, 1);
  });

  it("refuses when no folder is named", async () => {
    const { status, text } = await cli([]);
    assert.equal(status, 1);
    assert.match(text, /HARNESS_TRACE_DIR is not set/);
  });
});
