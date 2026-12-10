// A task's event log, events.yml: the form of each event. The format is section 3 of docs/design/line-formats.md.
// What a log may hold after what (a phase that ends before it starts, a merge without its gate) is not checked here:
// this module looks at one event at a time, and at the numbering.

import { readChain } from "./config.mjs";
import { PATTERN_REFERENCE, readDeclarations } from "./documents.mjs";
import { readYaml } from "./front-matter.mjs";
import { ID, Problems, TASK_ID, isObject, isText, matches, reader } from "./validate.mjs";
import { APPROVAL_SUBJECTS, CRITERION_VERDICTS, GATES, PHASES, REVIEWERS, STATIONS } from "./vocabulary.mjs";

const ACTOR = new RegExp(`^(?:person:${ID.source.slice(1, -1)}|supervisor|agent:(?:${STATIONS.join("|")})|tool|hook)$`);
const DIVERGENCE = /^dv-\d+$/;
const FLOOR_RULE = /^fr-[a-z0-9-]+$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const TASK = [matches(TASK_ID), "a task ID such as t-0042"];

const PERSON = { kinds: ["person"], text: "a person" };
const ALWAYS = { when: () => true, text: "is required" };
const WHEN_REJECTED = { when: (event) => event.outcome === "rejected", text: "is required when rejected" };

/** What each event type asks for beyond the common fields. */
const TYPES = {
  "task-entered": {
    actors: PERSON,
    data(fields) {
      fields.text("title");
      fields.text("source");
      fields.like("category", ID, "a lowercase name with hyphens");
      fields.list("depends_on", ...TASK, { fallback: [] });
    },
  },
  declared: { data: (fields, context) => readDeclarations(context.problems, context.event.data, fields.base) },
  "threshold-proposed": {
    reason: {
      when: (event, context) => context.above(event.data?.proposed, event.data?.floor),
      text: "is required when the proposed threshold is above the floor",
    },
    data(fields, context) {
      const floor = context.threshold(fields, "floor");
      fields.list("rules", matches(FLOOR_RULE), "a floor rule ID");
      const proposed = context.threshold(fields, "proposed");
      if (context.above(floor, proposed)) context.problems.add(fields.at("proposed"), "must not be below the floor");
    },
  },
  "threshold-confirmed": {
    actors: { kinds: ["person", "tool"], text: "a person or the tool" },
    outcomes: ["approved"],
    data: (fields, context) => context.threshold(fields, "threshold"),
  },
  "reassessment-proposed": {
    reason: ALWAYS,
    data(fields, context) {
      const from = context.threshold(fields, "from");
      const to = context.threshold(fields, "to");
      fields.oneOf("trigger", ["escalation", "friction", "undeclared-diff", "declarations"]);
      if (from !== undefined && to !== undefined && context.thresholds && !context.above(to, from)) {
        context.problems.add(fields.at("to"), "must be above from");
      }
    },
  },
  "threshold-reassessed": {
    actors: PERSON,
    outcomes: ["approved", "rejected"],
    reason: WHEN_REJECTED,
    data: (fields, context) => context.threshold(fields, "threshold"),
  },
  "chain-changed": {
    reason: ALWAYS,
    data: (fields, context) => readChain(context.problems, fields),
  },
  "phase-started": {
    phase: "required",
    reason: { when: (event) => event.data?.cause !== "chain", text: "is required unless the cause is chain" },
    data: (fields) => fields.oneOf("cause", ["chain", "rework", "merge-conflict", "rejected-approval", "spec-change", "person"]),
  },
  "phase-ended": {
    phase: "required",
    outcomes: ["passed", "failed", "skipped"],
    reason: {
      when: (event) => event.outcome === "failed" || event.outcome === "skipped",
      text: "is required unless the outcome is passed",
    },
  },
  "gate-checked": {
    actors: { kinds: ["tool", "hook"], text: "the tool or a hook" },
    outcomes: ["passed", "held"],
    reason: { when: (event) => event.outcome === "held", text: "is required when the gate holds" },
    data(fields) {
      fields.oneOf("gate", GATES);
      fields.integer("attempt", 1);
      fields.like("head", COMMIT, "a commit hash", null);
      fields.like("base", COMMIT, "a commit hash", null);
    },
  },
  "review-verdict": {
    phase: "review",
    outcomes: ["passed", "failed"],
    reason: { when: (event) => event.outcome === "failed", text: "is required when failed" },
    data: readVerdict,
  },
  "approval-requested": { data: readRequest },
  approval: { actors: PERSON, outcomes: ["approved", "rejected"], reason: WHEN_REJECTED, data: readSubject },
  "undeclared-diff": {
    reason: ALWAYS,
    data(fields, context) {
      fields.list("decisions", matches(ID), "a decision ID");
      fields.list("canonical", matches(PATTERN_REFERENCE), "a pattern reference such as patterns/aggregate-access");
      fields.list("paths", isText, "a path");
      context.threshold(fields, "floor");
      fields.list("rules", matches(FLOOR_RULE), "a floor rule ID");
    },
  },
  blocked: {
    reason: ALWAYS,
    data(fields, context) {
      const cause = fields.oneOf("cause", ["task-lock", "depends-on", "decision", "capacity"]);
      const by = fields.list("by", matches(ID), "a task or decision ID");
      if (cause === undefined || by === undefined) return;
      if (cause === "capacity" && by.length > 0) context.problems.add(fields.at("by"), "must be empty for capacity");
      if (cause !== "capacity" && by.length === 0) context.problems.add(fields.at("by"), "must name what holds the task");
    },
  },
  unblocked: {},
  suspended: {
    reason: ALWAYS,
    data(fields) {
      fields.like("divergence", DIVERGENCE, "dv- and a number");
      const scope = fields.oneOf("scope", ["task", "part"]);
      if (scope === "part") fields.list("criteria", matches(/^ac-\d+$/), "a criterion ID", { min: 1 });
    },
  },
  resumed: { reason: ALWAYS, data: (fields) => fields.like("divergence", DIVERGENCE, "dv- and a number") },
  escalated: { reason: ALWAYS, data: (fields) => fields.oneOf("limit", ["max-reworks", "max-holds", "conflict"]) },
  "merge-queued": {},
  "merge-conflict": {
    reason: ALWAYS,
    optionalData: true,
    data: (fields) => fields.list("with", ...TASK, { fallback: [] }),
  },
  merged: { data: (fields) => fields.like("commit", COMMIT, "a commit hash") },
  closed: {},
  abandoned: { actors: PERSON, reason: ALWAYS },
};

/** The names of the event types. */
export const EVENT_TYPES = Object.freeze(Object.keys(TYPES));

/**
 * Reads and checks a task's event log.
 *
 * @param {string} text - The content of events.yml.
 * @param {string} [file] - Its path, for the error messages.
 * @param {{ thresholds?: string[], excerpt?: boolean }} [options] - `thresholds`: the configuration's thresholds, from
 *   lowest to highest; without them a threshold is only checked to be a name. `excerpt`: the numbers may skip, as
 *   in an example that leaves events out.
 * @returns {object[]} The events, in order.
 * @throws {FormatError} With every problem of the file.
 */
export function parseEventLog(text, file = "events.yml", options = {}) {
  const events = readYaml(text, file) ?? [];
  if (!Array.isArray(events)) {
    const problems = new Problems(file);
    problems.add("the file", "must be a sequence of events");
    problems.throwIfAny();
  }
  return checkEvents(events, file, options);
}

/** Checks a log that is already parsed. See {@link parseEventLog}. */
export function checkEvents(events, file, { thresholds, excerpt = false } = {}) {
  const problems = new Problems(file);
  let previous = 0;
  events.forEach((event, index) => {
    const path = `events[${index}]`;
    checkEvent(problems, event, path, thresholds);
    if (!Number.isInteger(event?.seq)) return;
    // Each number is compared with the one before it, so that one gap is one problem.
    if (!excerpt && event.seq !== previous + 1) problems.add(`${path}.seq`, `must be ${previous + 1}`);
    if (excerpt && event.seq <= previous) problems.add(`${path}.seq`, `must be above ${previous}`);
    previous = event.seq;
  });
  problems.throwIfAny();
  return events;
}

function checkEvent(problems, event, path, thresholds) {
  if (!isObject(event)) {
    problems.add(path, "must be a mapping");
    return;
  }
  const fields = reader(problems, event, path);
  fields.integer("seq", 1);
  fields.timestamp("at");
  const type = fields.oneOf("type", EVENT_TYPES);
  const actor = fields.like("actor", ACTOR, "person:<role>, supervisor, agent:<station>, tool or hook");
  const phase = fields.oneOf("phase", PHASES, null);
  fields.integer("round", 1, null);
  if (type === undefined) return;

  const spec = TYPES[type];
  const order = thresholds ?? [];
  const context = {
    problems,
    event,
    eventPath: path,
    thresholds,
    threshold: (source, key) => (thresholds ? source.oneOf(key, thresholds) : source.like(key, ID, "a threshold")),
    // True when both are known thresholds and the first is the higher one.
    above: (higher, lower) => order.includes(higher) && order.includes(lower) && order.indexOf(higher) > order.indexOf(lower),
  };

  if (spec.actors && actor !== undefined && !spec.actors.kinds.includes(actor.split(":")[0])) {
    problems.add(fields.at("actor"), `must be ${spec.actors.text} for ${type}`);
  }
  if (spec.phase === "required" && phase === null) problems.add(fields.at("phase"), "is required");
  if (spec.phase === "review" && phase !== "review") problems.add(fields.at("phase"), "must be review");

  if (spec.outcomes) fields.oneOf("outcome", spec.outcomes);
  else if (fields.has("outcome")) problems.add(fields.at("outcome"), `is not used by ${type}`);

  if (fields.has("reason")) fields.text("reason");
  else if (spec.reason?.when(event, context)) problems.add(fields.at("reason"), spec.reason.text);

  if (!spec.data) return;
  if (isObject(event.data)) spec.data(reader(problems, event.data, `${path}.data`), context);
  else if (!spec.optionalData) problems.add(fields.at("data"), fields.has("data") ? "must be a mapping" : "is required");
}

function readSubject(fields) {
  return fields.oneOf("subject", APPROVAL_SUBJECTS);
}

// A request about the checks map names the map a person is asked to read, and the checks it adds, rewrites or
// removes.
function readRequest(fields) {
  if (readSubject(fields) !== "checks") return;
  fields.text("map");
  for (const key of ["added", "changed", "removed"]) fields.list(key, isText, "a check ID", { fallback: [] });
}

// The tool answers for the domain reviewers too, when the checks map selects none for the diff.
const REVIEWER_ACTORS = { checks: ["tool"], independent: ["agent:reviewer"], domain: ["agent:reviewer", "tool"] };

function readVerdict(fields, { problems, event, eventPath }) {
  const reviewer = fields.oneOf("reviewer", REVIEWERS);
  const findings = fields.integer("findings", 0);
  if (reviewer === undefined) return;

  const expected = REVIEWER_ACTORS[reviewer];
  const actor = typeof event.actor === "string" ? event.actor : null; // A missing actor is already reported.
  if (actor !== null && expected && !expected.includes(actor)) {
    problems.add(`${eventPath}.actor`, `must be ${expected.join(" or ")} for the ${reviewer} reviewer`);
  }
  if (actor !== null && !expected && !actor.startsWith("person:")) {
    problems.add(`${eventPath}.actor`, `must be a person for the ${reviewer} reviewer`);
  }
  if (findings > 0 && event.outcome === "passed") problems.add(`${eventPath}.outcome`, "must be failed when there are findings");

  if (reviewer !== "independent") {
    if (fields.has("criteria")) problems.add(fields.at("criteria"), "is given by the independent reviewer only");
    return;
  }
  const criteria = fields.list("criteria", isObject, "a mapping", { min: 1 }) ?? [];
  const ids = new Set();
  const verdicts = criteria.map((criterion, index) => {
    const item = reader(problems, criterion, `${fields.at("criteria")}[${index}]`);
    const id = item.like("id", /^ac-\d+$/, "ac- and a number");
    if (id !== undefined && ids.has(id)) problems.add(item.at("id"), `repeats "${id}"`);
    ids.add(id);
    const verdict = item.oneOf("verdict", CRITERION_VERDICTS);
    if (verdict === "satisfied" && !item.has("evidence")) problems.add(item.at("evidence"), "is required when satisfied");
    else item.text("evidence", null);
    return verdict;
  });
  if (event.outcome === "passed" && verdicts.some((verdict) => verdict !== undefined && verdict !== "satisfied")) {
    problems.add(`${eventPath}.outcome`, "must be failed when a criterion is not satisfied");
  }
}
