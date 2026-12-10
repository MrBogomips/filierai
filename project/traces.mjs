// Reads the execution traces the suite's plugins write where the harness names a place for them: one JSON Lines
// file per plugin, `<plugin>.jsonl`, in the folder of the environment variable HARNESS_TRACE_DIR. The plugins only
// write the traces; FilierAI, which set the place, reads them.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

/** The environment variable that names the folder of the traces. */
export const TRACE_VARIABLE = "HARNESS_TRACE_DIR";

/** The outcomes of a run: `not_run` is never counted as `ok`. */
export const TRACE_OUTCOMES = Object.freeze(["ok", "failed", "not_run"]);

const SUFFIX = ".jsonl";
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * @typedef {{ plugin: string, version: string, skill?: string, script?: string, start: string,
 *   duration_ms: number, outcome: "ok" | "failed" | "not_run" }} TraceEvent
 * @typedef {{ plugin: string, skill: string | null, script: string | null, runs: number, ok: number, failed: number,
 *   not_run: number, duration_ms: number, versions: string[], last: string }} TraceRow
 */

/**
 * Says why one line is not an event of the trace of `plugin`, or null when it is one. Fields the format does not
 * name are ignored.
 *
 * @param {string} line - One line of the file, without its line feed.
 * @param {string} plugin - The plugin whose file holds the line.
 * @returns {{ event: TraceEvent | null, problem: string | null }} The event, or the problem.
 */
export function readEvent(line, plugin) {
  if (line.endsWith("\r")) return { event: null, problem: "the line ends with CRLF" };
  if (line.trim() === "") return { event: null, problem: "blank line" };
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return { event: null, problem: "not valid JSON" };
  }
  if (event === null || typeof event !== "object" || Array.isArray(event)) return { event: null, problem: "not a JSON object" };
  const problem = eventProblem(event, plugin);
  return problem ? { event: null, problem } : { event, problem: null };
}

function eventProblem(event, plugin) {
  if (typeof event.plugin !== "string" || !NAME.test(event.plugin)) return "plugin must be a plugin's name";
  if (event.plugin !== plugin) return `plugin "${event.plugin}" differs from the file name`;
  if (typeof event.version !== "string" || event.version === "") return "version is missing";
  if (event.skill === undefined && event.script === undefined) return "the event names neither a skill nor a script";
  if (event.skill !== undefined && (typeof event.skill !== "string" || !NAME.test(event.skill))) return "skill must be a skill's folder name";
  if (event.script !== undefined && !isPluginPath(event.script)) {
    return "script must be a path relative to the plugin root, with / as the separator";
  }
  if (!isUtcTime(event.start)) return "start must be a UTC time, YYYY-MM-DDThh:mm:ssZ";
  if (!Number.isInteger(event.duration_ms) || event.duration_ms < 0) return "duration_ms must be whole milliseconds";
  if (!TRACE_OUTCOMES.includes(event.outcome)) return `outcome must be one of: ${TRACE_OUTCOMES.join(", ")}`;
  return null;
}

// A path relative to the plugin root, with / as the separator, that stays inside the root.
function isPluginPath(script) {
  if (typeof script !== "string" || script === "" || script.startsWith("/") || script.includes("\\")) return false;
  return script.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

// A time the format allows, and a real one: the calendar date and the clock survive a round trip through Date.
function isUtcTime(start) {
  if (typeof start !== "string" || !START.test(start)) return false;
  const time = Date.parse(start);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === start.slice(0, 19);
}

/**
 * Reads every `<plugin>.jsonl` file of a folder, and sums the runs by plugin, skill and script.
 *
 * @param {string} dir - The folder of the traces, an absolute path.
 * @returns {{ dir: string, files: string[], events: number, rows: TraceRow[],
 *   malformed: { file: string, line: number, problem: string }[] }} What the traces say. A line that is not an
 *   event is counted apart and never read as a run.
 */
export function readTraces(dir) {
  const files = traceFiles(dir);
  const rows = new Map();
  const malformed = [];
  let events = 0;
  for (const file of files) {
    const plugin = basename(file, SUFFIX);
    const lines = readFileSync(join(dir, file), "utf8").split("\n");
    // A last line without its line feed is an event not written whole: it is reported and never read as a run.
    if (lines.at(-1) === "") lines.pop();
    else {
      malformed.push({ file, line: lines.length, problem: "the last event does not end with a line feed" });
      lines.pop();
    }
    lines.forEach((line, index) => {
      const { event, problem } = readEvent(line, plugin);
      if (problem) {
        malformed.push({ file, line: index + 1, problem });
        return;
      }
      events += 1;
      add(rows, event);
    });
  }
  const ordered = [...rows.values()].sort((a, b) => key(a).localeCompare(key(b)));
  return { dir, files, events, rows: ordered, malformed };
}

function traceFiles(dir) {
  if (!isAbsolute(dir)) throw new Error(`${TRACE_VARIABLE} must be an absolute path, not "${dir}"`);
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new Error(`cannot read the traces folder ${dir}: ${error.message}`);
  }
  return names.filter((name) => name.endsWith(SUFFIX) && statSync(join(dir, name)).isFile()).sort();
}

const key = (row) => `${row.plugin}\u0000${row.skill ?? ""}\u0000${row.script ?? ""}`;

function add(rows, event) {
  const row = { plugin: event.plugin, skill: event.skill ?? null, script: event.script ?? null };
  const id = key(row);
  const current = rows.get(id) ?? { ...row, runs: 0, ok: 0, failed: 0, not_run: 0, duration_ms: 0, versions: [], last: null };
  const versions = current.versions.includes(event.version) ? current.versions : [...current.versions, event.version];
  rows.set(id, {
    ...current,
    runs: current.runs + 1,
    [event.outcome]: current[event.outcome] + 1,
    duration_ms: current.duration_ms + event.duration_ms,
    versions,
    last: current.last === null || Date.parse(event.start) > Date.parse(current.last) ? event.start : current.last,
  });
}
