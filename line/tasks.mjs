// The tasks' folders on the state branch: recording events, rebuilding a header from its log, and checking that
// every folder holds what its log says. The layout is "Where the files live" in docs/design/line-formats.md.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { stringify } from "yaml";
import { checkEvents, parseEventLog } from "./events.mjs";
import { Refusal } from "./git.mjs";
import { refusals, replay } from "./log.mjs";
import { formatStatus, projectHeader } from "./projection.mjs";
import { isDirty, writeState } from "./state.mjs";
import { TASK_ID } from "./validate.mjs";

const ARCHIVE = "archive";
const EVENTS_FILE = "events.yml";
const STATUS_FILE = "status.md";
const RESERVED_FILES = [EVENTS_FILE, STATUS_FILE];
// A document of a task's folder: a file of the folder itself, or of one of the folders the tool keeps in it.
const DOCUMENT = /^(?:(?:evidence|reviews)\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SLUG_LENGTH = 40;
const FOLDER = /^(t-\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Folders the tool keeps in the folder of the tasks that are not tasks.
const NOT_TASKS = [ARCHIVE, ".gitkeep"];
const LEFT_THE_LINE = ["closed", "abandoned"];
// The order of an event's fields in the file, as the formats document writes them.
const FIELD_ORDER = ["seq", "at", "type", "phase", "round", "outcome", "actor", "reason", "data"];

/**
 * Lists the tasks' folders, on the line and archived.
 *
 * @param {string} work - The folder of the tasks in the state worktree.
 * @returns {{ id: string, folder: string, dir: string, archived: boolean }[]} In the order of the IDs.
 */
export function listTasks(work) {
  const inFolder = (dir, archived) =>
    namesIn(dir)
      .filter((name) => FOLDER.test(name))
      .map((folder) => ({ id: FOLDER.exec(folder)[1], folder, dir: join(dir, folder), archived }));
  return [...inFolder(work, false), ...inFolder(join(work, ARCHIVE), true)].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Finds a task's folder by its ID.
 *
 * @throws {Refusal} When the ID is not one, or no folder or more than one has it.
 */
export function findTask(work, id) {
  if (!TASK_ID.test(id ?? "")) throw new Refusal(`"${id ?? ""}" is not a task ID such as t-0042`);
  const found = listTasks(work).filter((task) => task.id === id);
  if (found.length === 0) throw new Refusal(`there is no task ${id}`);
  if (found.length > 1) throw new Refusal(`${found.map((task) => task.folder).join(" and ")} share the ID ${id}: run filierai line check`);
  return found[0];
}

/**
 * Records events in a task's log and rebuilds its header, as one commit of the state branch. Every event is checked
 * in form and against the log before anything is written; when one is refused, none is recorded.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} id - The task's ID.
 * @param {object[] | ((state: object, task: object, work: string) => object[])} drafts - The events without `seq`
 *   and `at`, which the tool gives them; or a function that decides them from the task's state, read under the
 *   lock. No event means no commit.
 * @param {{ now?: () => Date, folder?: string, files?: Record<string, string> }} [options] - `now`: the clock.
 *   `folder`: the name of the folder to create, for the events that enter a new task. `files`: documents to store
 *   in the task's folder in the same commit, by name.
 * @returns {{ id: string, events: object[], header: object, commit: string, notes: string[] }} The events as
 *   recorded, the task's header after them, the commit and what a person should know.
 * @throws {Refusal} When the log does not allow an event, with the reason.
 */
export function recordEvents(line, id, drafts, { now, folder, files } = {}) {
  const written = writeState(line, (work) => {
    const task = folder ? newTask(work, id, folder) : findTask(work, id);
    return append(line, work, task, drafts, { now, files });
  });
  return { ...written.value, commit: written.commit, notes: written.notes };
}

/**
 * Enters a new task: gives it the next free ID, creates its folder and records its first events. The ID is chosen
 * under the lock and after the state is brought up to date, so two checkouts that reach the remote never give the
 * same one; two that could not would stop at the next command, on the diverged state.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} title - The task's title, which the folder's slug comes from.
 * @param {(id: string, work: string) => object[]} drafts - The events of the new task, once its ID is known.
 * @param {{ now?: () => Date }} [options]
 * @returns {{ id: string, events: object[], header: object, commit: string, notes: string[] }}
 */
export function enterTask(line, title, drafts, { now } = {}) {
  const written = writeState(line, (work) => {
    const id = nextId(work);
    const task = newTask(work, id, `${id}-${slugOf(title)}`);
    return append(line, work, task, () => drafts(id, work), { now });
  });
  return { ...written.value, commit: written.commit, notes: written.notes };
}

/** The slug of a folder, from a title: lowercase words of letters and digits, not too long. */
export function slugOf(title) {
  const words = String(title)
    .normalize("NFKD")
    // An accented letter is now the letter and its mark: without the mark it stays a letter of the word.
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  let slug = "";
  for (const word of words) {
    if (slug !== "" && slug.length + 1 + word.length > SLUG_LENGTH) break;
    slug = slug === "" ? word.slice(0, SLUG_LENGTH) : `${slug}-${word}`;
  }
  return slug || "task";
}

function nextId(work) {
  const last = listTasks(work).reduce((highest, task) => Math.max(highest, Number(task.id.slice(2))), 0);
  if (last >= 9999) throw new Refusal("the line has no task ID left: t-9999 is taken");
  return `t-${String(last + 1).padStart(4, "0")}`;
}

/** The body of a change of state that adds events, and documents, to one task. */
function append(line, work, task, drafts, { now = () => new Date(), files = {} } = {}) {
  const thresholds = line.config.thresholds;
  const { id } = task;
  if (task.archived) throw new Refusal(`the task ${id} has left the line`);
  const log = readLog(task, thresholds);
  const before = replay(log.events, { thresholds });
  if (before.problems.length > 0) {
    throw new Refusal(`the log of ${id} holds what its rules do not allow: run filierai line check`);
  }
  const wanted = typeof drafts === "function" ? drafts(before.state, task, work) : drafts;
  // A command that finds nothing to record, such as a task that is still blocked, changes nothing.
  if (wanted.length === 0) {
    return { message: "", value: { id, events: [], header: projectHeader(task.folder, log.events, { thresholds }).header } };
  }

  const at = now().toISOString().replace(/\.\d{3}Z$/, "Z");
  const events = [...log.events];
  const added = [];
  for (const draft of wanted) {
    const event = inOrder({ ...draft, seq: events.length + 1, at });
    // The form first: the rules on the order read the fields of an event that has them.
    checkEvents([...events, event], `${task.folder}/${EVENTS_FILE}`, { thresholds });
    const reasons = refusals(replay(events, { thresholds }).state, event, { thresholds });
    if (reasons.length > 0) throw new Refusal(`${id}: ${event.type} ${reasons.join("; ")}`);
    events.push(event);
    added.push(event);
  }

  const { header } = projectHeader(task.folder, events, { thresholds });
  mkdirSync(task.dir, { recursive: true });
  // The log is append-only: what is already in the file is never written again.
  const text = `${log.text}${log.text === "" || log.text.endsWith("\n") ? "" : "\n"}${stringify(added, { lineWidth: 0 })}`;
  if (!isDeepStrictEqual(parseEventLog(text, `${task.folder}/${EVENTS_FILE}`, { thresholds }), events)) {
    throw new Error(`${task.folder}/${EVENTS_FILE} would not read back as the events it should hold`);
  }
  writeFileSync(join(task.dir, EVENTS_FILE), text);
  writeFileSync(join(task.dir, STATUS_FILE), formatStatus(header));
  for (const [name, content] of Object.entries(files)) {
    if (!DOCUMENT.test(name) || RESERVED_FILES.includes(name)) throw new Error(`"${name}" is not a document of a task's folder`);
    mkdirSync(dirname(join(task.dir, name)), { recursive: true });
    writeFileSync(join(task.dir, name), content);
  }
  if (LEFT_THE_LINE.includes(header.status)) {
    mkdirSync(join(work, ARCHIVE), { recursive: true });
    renameSync(task.dir, join(work, ARCHIVE, task.folder));
  }
  return { message: `${id} ${describe(added)}`, value: { id, events: added, header } };
}

/**
 * Stores a document in a task's folder, as one commit with no event.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} id - The task's ID.
 * @param {string} name - The document's name in the folder, such as `spec.md`.
 * @param {string} content - Its content, already validated.
 * @param {(state: object) => void} [check] - Throws a refusal when the task's state does not allow the document.
 * @returns {{ commit: string | null, notes: string[] }} `commit` is null when the folder already held that content.
 */
export function storeDocument(line, id, name, content, check = () => {}) {
  if (RESERVED_FILES.includes(name) || name.includes("/")) throw new Error(`"${name}" is not a document of a task's folder`);
  const written = writeState(line, (work) => {
    const task = findTask(work, id);
    if (task.archived) throw new Refusal(`the task ${id} has left the line`);
    check(readTask(line, id, work).state);
    writeFileSync(join(task.dir, name), content);
    return { message: `${id} ${name} stored` };
  });
  return { commit: written.commit, notes: written.notes };
}

/**
 * Reads a task: its folder, its events, the state they replay to and its header. It writes nothing.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {string} id - The task's ID.
 * @param {string} [work] - The folder of the tasks, when it is not the line's.
 * @returns {{ task: object, events: object[], state: object, header: object, problems: string[] }}
 */
export function readTask(line, id, work = line.work) {
  const thresholds = line.config.thresholds;
  const task = findTask(work, id);
  const { events } = readLog(task, thresholds);
  const { state, problems } = replay(events, { thresholds });
  return { task, events, state, header: projectHeader(task.folder, events, { thresholds }).header, problems };
}

/** Reads every task that is on the line, as `readTask` does. */
export function readTasksOnLine(line, work = line.work) {
  return listTasks(work)
    .filter((task) => !task.archived)
    .map((task) => readTask(line, task.id, work));
}

/**
 * Rewrites a task's header from its log, as one commit.
 *
 * @returns {{ rebuilt: boolean, commit: string | null, notes: string[] }} `rebuilt` is false when the header
 *   already matched the log, and nothing was committed.
 * @throws {Refusal} When the log itself has a problem: a header is rebuilt only from a sound log.
 */
export function rebuildHeader(line, id) {
  const thresholds = line.config.thresholds;
  const written = writeState(line, (work) => {
    const task = findTask(work, id);
    const { events } = readLog(task, thresholds);
    const { header, problems } = projectHeader(task.folder, events, { thresholds });
    if (problems.length > 0) throw new Refusal(`the log of ${id} holds what its rules do not allow:\n  - ${problems.join("\n  - ")}`);
    const file = join(task.dir, STATUS_FILE);
    const status = formatStatus(header);
    if (existsSync(file) && readFileSync(file, "utf8") === status) return null;
    writeFileSync(file, status);
    return { message: `${id} header rebuilt (seq ${events.length})` };
  });
  return { rebuilt: written.commit !== null, commit: written.commit, notes: written.notes };
}

/**
 * Checks the state: every task's log in form and in order, its header against the log, and the folder it is in.
 * It writes nothing.
 *
 * @param {object} line - The line, from `openLine`.
 * @returns {{ tasks: number, problems: string[] }} How many tasks were read, and one sentence per problem.
 */
export function checkState(line) {
  const thresholds = line.config.thresholds;
  const problems = [];
  if (isDirty(line.worktree)) {
    problems.push("the state worktree holds changes that are not a commit: a write was interrupted, or a file was edited by hand");
  }
  for (const name of namesIn(line.work)) {
    if (!FOLDER.test(name) && !NOT_TASKS.includes(name)) problems.push(`${name}: is not a task's folder (an ID and a slug, such as t-0042-cancel-order)`);
  }

  const tasks = listTasks(line.work);
  const seen = new Map();
  for (const task of tasks) {
    if (seen.has(task.id)) problems.push(`${task.folder}: shares the ID ${task.id} with ${seen.get(task.id)}`);
    seen.set(task.id, task.folder);
    problems.push(...checkTask(task, thresholds).map((problem) => `${task.folder}: ${problem}`));
  }
  return { tasks: tasks.length, problems };
}

function checkTask(task, thresholds) {
  let events;
  try {
    events = readLog(task, thresholds).events;
  } catch (error) {
    if (error.name !== "FormatError") throw error;
    return error.problems ?? [error.message];
  }
  if (events.length === 0) return ["has no events"];

  const { header, problems } = projectHeader(task.folder, events, { thresholds });
  const file = join(task.dir, STATUS_FILE);
  if (!existsSync(file)) problems.push(`has no ${STATUS_FILE}: run filierai line rebuild ${task.id}`);
  else if (readFileSync(file, "utf8") !== formatStatus(header)) {
    problems.push(`${STATUS_FILE} does not match the log: run filierai line rebuild ${task.id}`);
  }
  const left = LEFT_THE_LINE.includes(header.status);
  if (left && !task.archived) problems.push(`is ${header.status} and not in ${ARCHIVE}/`);
  if (!left && task.archived) problems.push(`is in ${ARCHIVE}/ and its log does not end the task`);
  return problems;
}

function namesIn(dir) {
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

function newTask(work, id, folder) {
  if (FOLDER.exec(folder)?.[1] !== id) throw new Refusal(`"${folder}" is not a folder name for ${id}: the ID and a slug, such as ${id}-cancel-order`);
  if (listTasks(work).some((task) => task.id === id)) throw new Refusal(`there is already a task ${id}`);
  return { id, folder, dir: join(work, folder), archived: false };
}

function readLog(task, thresholds) {
  const file = join(task.dir, EVENTS_FILE);
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  return { text, events: parseEventLog(text, `${task.folder}/${EVENTS_FILE}`, { thresholds }) };
}

function inOrder(event) {
  const known = FIELD_ORDER.filter((field) => event[field] !== undefined).map((field) => [field, event[field]]);
  const others = Object.entries(event).filter(([field]) => !FIELD_ORDER.includes(field));
  return Object.fromEntries([...known, ...others]);
}

/** The commit message's account of the events: `phase-started implementation round 2 (seq 24)`. */
function describe(events) {
  const one = (event) => [event.type, event.phase, event.round ? `round ${event.round}` : null].filter(Boolean).join(" ");
  const first = events[0].seq;
  const last = events.at(-1).seq;
  return `${events.map(one).join(", ")} (seq ${first === last ? first : `${first}-${last}`})`;
}
