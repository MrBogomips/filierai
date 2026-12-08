import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseEventLog } from "./events.mjs";
import { formatStatus, projectHeader } from "./projection.mjs";
import { initLine, openLine } from "./state.mjs";
import { checkState, findTask, listTasks, rebuildHeader, recordEvents } from "./tasks.mjs";
import { highTaskInRework, lowTaskLog } from "./testing/logs.mjs";
import { INTEGRATION, STATE, gitIn, makeProject } from "./testing/repos.mjs";

const ID = "t-0042";
const FOLDER = "t-0042-cancel-order";
const NOW = () => new Date("2026-12-07T09:40:11.250Z");
const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const draft = ({ seq, at, ...rest }) => rest;
const subjects = (line) => gitIn(line.worktree, "log", "--format=%s", STATE).split("\n");

function lineOf(t) {
  const { checkout } = makeProject(t, { remote: false });
  initLine(checkout, INTEGRATION);
  return openLine(checkout);
}

/** Records a log one event per call, as the commands will. */
function play(line, events, { id = ID, folder = FOLDER } = {}) {
  events.forEach((event, index) => recordEvents(line, id, [draft(event)], index === 0 ? { folder, now: NOW } : { now: NOW }));
}

/** Changes a file of the state by hand and commits it, as nobody should. */
function tamper(line, path, change) {
  const file = join(line.work, path);
  writeFileSync(file, change(readFileSync(file, "utf8")));
  gitIn(line.worktree, "add", "--all");
  gitIn(line.worktree, "commit", "--quiet", "-m", "by hand");
}

/** Adds an event that is sound in form and has no place in the log. */
const outOfPlace = (text) => `${text}- seq: 6\n  at: 2026-12-07T09:41:00Z\n  type: unblocked\n  actor: tool\n`;

describe("recording events", () => {
  it("creates the task's folder with the log and the header, as one commit", (t) => {
    const line = lineOf(t);
    const [entered] = lowTaskLog();
    const result = recordEvents(line, ID, [draft(entered)], { folder: FOLDER, now: NOW });

    assert.deepEqual(subjects(line), ["t-0042 task-entered (seq 1)", "start the line's state"]);
    assert.equal(result.commit, gitIn(line.worktree, "rev-parse", "--short", "HEAD"));
    assert.deepEqual(result.events, [{ ...entered, seq: 1, at: "2026-12-07T09:40:11Z" }]);
    assert.equal(result.header.status, "queued");

    const dir = join(line.work, FOLDER);
    assert.deepEqual(parseEventLog(readFileSync(join(dir, "events.yml"), "utf8")), result.events);
    assert.equal(readFileSync(join(dir, "status.md"), "utf8"), formatStatus(result.header));
  });

  it("writes an event's fields in the order of the formats document", (t) => {
    const line = lineOf(t);
    play(line, highTaskInRework());
    const text = readFileSync(join(line.work, FOLDER, "events.yml"), "utf8");
    const gate = text.slice(text.indexOf("type: gate-checked") - 60).split("\n- ")[1];
    assert.deepEqual(
      gate.split("\n").filter((row) => /^ {2}[a-z]/.test(row) || /^[a-z]/.test(row)).map((row) => row.trim().split(":")[0]),
      ["seq", "at", "type", "phase", "round", "outcome", "actor", "data"],
    );
  });

  it("records the events of one call as one commit, numbered in a row", (t) => {
    const line = lineOf(t);
    const [entered, declared, proposed] = lowTaskLog();
    recordEvents(line, ID, [draft(entered)], { folder: FOLDER, now: NOW });
    const result = recordEvents(line, ID, [draft(declared), draft(proposed)], { now: NOW });

    assert.deepEqual(result.events.map((event) => event.seq), [2, 3]);
    assert.equal(subjects(line)[0], "t-0042 declared, threshold-proposed (seq 2-3)");
    assert.equal(subjects(line).length, 3);
  });

  it("names the phase and the round in the commit message", (t) => {
    const line = lineOf(t);
    play(line, highTaskInRework());
    assert.equal(subjects(line)[0], "t-0042 phase-started implementation round 2 (seq 19)");
  });

  it("only ever adds to the log", (t) => {
    const line = lineOf(t);
    const events = lowTaskLog().slice(0, 6);
    const file = join(line.work, FOLDER, "events.yml");
    let before = "";
    events.forEach((event, index) => {
      recordEvents(line, ID, [draft(event)], index === 0 ? { folder: FOLDER, now: NOW } : { now: NOW });
      const after = readFileSync(file, "utf8");
      assert.ok(after.startsWith(before) && after.length > before.length);
      before = after;
    });
  });

  it("adds after a log whose last line was left open", (t) => {
    const line = lineOf(t);
    const events = lowTaskLog();
    play(line, events.slice(0, 2));
    tamper(line, `${FOLDER}/events.yml`, (text) => text.trimEnd());

    recordEvents(line, ID, [draft(events[2])], { now: NOW });
    assert.equal(parseEventLog(readFileSync(join(line.work, FOLDER, "events.yml"), "utf8")).length, 3);
    assert.deepEqual(checkState(line), { tasks: 1, problems: [] });
  });

  it("keeps the header in step with the log through a whole task", (t) => {
    const line = lineOf(t);
    const events = highTaskInRework();
    play(line, events);
    const recorded = parseEventLog(readFileSync(join(line.work, FOLDER, "events.yml"), "utf8"));
    const { header } = projectHeader(FOLDER, recorded, { thresholds: line.config.thresholds });
    assert.equal(header.status, "active");
    assert.equal(header.round, 2);
    assert.equal(readFileSync(join(line.work, FOLDER, "status.md"), "utf8"), formatStatus(header));
    assert.deepEqual(checkState(line), { tasks: 1, problems: [] });
  });

  it("refuses an event the log does not allow, and records none of the call", (t) => {
    const line = lineOf(t);
    const [entered, declared] = lowTaskLog();
    recordEvents(line, ID, [draft(entered)], { folder: FOLDER, now: NOW });
    const text = readFileSync(join(line.work, FOLDER, "events.yml"), "utf8");

    assert.throws(() => recordEvents(line, ID, [draft(declared), draft(entered)], { now: NOW }), refuses(/t-0042: task-entered repeats the entry/));
    assert.equal(readFileSync(join(line.work, FOLDER, "events.yml"), "utf8"), text);
    assert.equal(subjects(line).length, 2);
  });

  it("refuses an event that is wrong in form before it looks at the order", (t) => {
    const line = lineOf(t);
    const [entered] = lowTaskLog();
    recordEvents(line, ID, [draft(entered)], { folder: FOLDER, now: NOW });
    assert.throws(
      () => recordEvents(line, ID, [{ type: "threshold-confirmed", actor: "tool", outcome: "approved" }], { now: NOW }),
      (error) => error.name === "FormatError" && /data/.test(error.message),
    );
    assert.equal(subjects(line).length, 2);
  });

  it("refuses a second task with the ID of another, and a folder name that is not the ID's", (t) => {
    const line = lineOf(t);
    const [entered] = lowTaskLog();
    recordEvents(line, ID, [draft(entered)], { folder: FOLDER, now: NOW });
    assert.throws(() => recordEvents(line, ID, [draft(entered)], { folder: "t-0042-again", now: NOW }), refuses(/already a task t-0042/));
    assert.throws(() => recordEvents(line, "t-0043", [draft(entered)], { folder: FOLDER, now: NOW }), refuses(/not a folder name for t-0043/));
    assert.throws(() => recordEvents(line, "t-0043", [draft(entered)], { now: NOW }), refuses(/no task t-0043/));
  });

  it("moves the folder of a task that leaves the line to the archive, unchanged", (t) => {
    const line = lineOf(t);
    play(line, lowTaskLog());

    assert.equal(existsSync(join(line.work, FOLDER)), false);
    const [task] = listTasks(line.work);
    assert.deepEqual({ id: task.id, folder: task.folder, archived: task.archived }, { id: ID, folder: FOLDER, archived: true });
    assert.match(readFileSync(join(task.dir, "status.md"), "utf8"), /^status: closed$/m);
    assert.deepEqual(checkState(line), { tasks: 1, problems: [] });
    assert.equal(gitIn(line.worktree, "status", "--porcelain"), "");
  });

  it("records nothing on a task that has left the line", (t) => {
    const line = lineOf(t);
    const events = lowTaskLog();
    play(line, events);
    assert.throws(() => recordEvents(line, ID, [draft(events[1])], { now: NOW }), refuses(/has left the line/));
  });

  it("refuses to add to a log that already breaks its rules", (t) => {
    const line = lineOf(t);
    const events = lowTaskLog();
    play(line, events.slice(0, 5));
    tamper(line, `${FOLDER}/events.yml`, outOfPlace);
    assert.throws(() => recordEvents(line, ID, [draft(events[5])], { now: NOW }), refuses(/run filierai line check/));
  });
});

describe("finding a task", () => {
  it("refuses what is not an ID, and an ID no folder has", (t) => {
    const line = lineOf(t);
    assert.throws(() => findTask(line.work, "42"), refuses(/"42" is not a task ID/));
    assert.throws(() => findTask(line.work, undefined), refuses(/not a task ID/));
    assert.throws(() => findTask(line.work, "t-0042"), refuses(/no task t-0042/));
  });
});

describe("rebuilding a header", () => {
  it("rewrites a header that no longer matches its log, as one commit", (t) => {
    const line = lineOf(t);
    play(line, lowTaskLog().slice(0, 5));
    const sound = readFileSync(join(line.work, FOLDER, "status.md"), "utf8");
    tamper(line, `${FOLDER}/status.md`, (text) => text.replace("status: queued", "status: closed"));

    const result = rebuildHeader(line, ID);
    assert.equal(result.rebuilt, true);
    assert.equal(readFileSync(join(line.work, FOLDER, "status.md"), "utf8"), sound);
    assert.equal(subjects(line)[0], "t-0042 header rebuilt (seq 5)");
  });

  it("commits nothing when the header already matches", (t) => {
    const line = lineOf(t);
    play(line, lowTaskLog().slice(0, 5));
    assert.deepEqual(rebuildHeader(line, ID), { rebuilt: false, commit: null, notes: [] });
    assert.equal(subjects(line).length, 6);
  });

  it("refuses to rebuild from a log that breaks its rules", (t) => {
    const line = lineOf(t);
    play(line, lowTaskLog().slice(0, 5));
    tamper(line, `${FOLDER}/events.yml`, outOfPlace);
    assert.throws(() => rebuildHeader(line, ID), refuses(/unblocks a task that is not blocked/));
  });
});

describe("checking the state", () => {
  function started(t) {
    const line = lineOf(t);
    play(line, lowTaskLog().slice(0, 5));
    return line;
  }
  const problemsOf = (line) => checkState(line).problems.join("\n");

  it("finds nothing in a line with no tasks", (t) => {
    assert.deepEqual(checkState(lineOf(t)), { tasks: 0, problems: [] });
  });

  it("finds a header edited by hand", (t) => {
    const line = started(t);
    tamper(line, `${FOLDER}/status.md`, (text) => text.replace("status: queued", "status: closed"));
    assert.match(problemsOf(line), /t-0042-cancel-order: status\.md does not match the log: run filierai line rebuild t-0042/);
  });

  it("finds a log with a broken sequence", (t) => {
    const line = started(t);
    tamper(line, `${FOLDER}/events.yml`, (text) => text.replace("seq: 3", "seq: 7"));
    assert.match(problemsOf(line), /t-0042-cancel-order: events\[2\]\.seq must be 3/);
  });

  it("finds a log that is not YAML", (t) => {
    const line = started(t);
    tamper(line, `${FOLDER}/events.yml`, (text) => `${text}  - : [\n`);
    assert.match(problemsOf(line), /t-0042-cancel-order: .*line \d+/);
  });

  it("finds an event out of place", (t) => {
    const line = started(t);
    tamper(line, `${FOLDER}/events.yml`, outOfPlace);
    assert.match(problemsOf(line), /event 6 \(unblocked\) unblocks a task that is not blocked/);
  });

  it("finds a change that is not a commit", (t) => {
    const line = started(t);
    writeFileSync(join(line.work, FOLDER, "status.md"), "edited\n");
    assert.match(problemsOf(line), /changes that are not a commit/);
  });

  it("finds a folder that is not a task's, and a task with no log", (t) => {
    const line = started(t);
    mkdirSync(join(line.work, "notes"));
    mkdirSync(join(line.work, "t-0050-empty"));
    const problems = problemsOf(line);
    assert.match(problems, /notes: is not a task's folder/);
    assert.match(problems, /t-0050-empty: has no events/);
  });

  it("finds a task in the wrong place, and two folders with one ID", (t) => {
    const line = started(t);
    mkdirSync(join(line.work, "archive"));
    gitIn(line.worktree, "mv", `filierai/work/${FOLDER}`, `filierai/work/archive/${FOLDER}`);
    gitIn(line.worktree, "commit", "--quiet", "-m", "by hand");
    assert.match(problemsOf(line), /is in archive\/ and its log does not end the task/);

    mkdirSync(join(line.work, "t-0042-twin"));
    assert.match(problemsOf(line), /t-0042-cancel-order: shares the ID t-0042 with t-0042-twin/);
    assert.throws(() => findTask(line.work, ID), refuses(/share the ID t-0042/));
  });
});
