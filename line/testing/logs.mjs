// Test helper: builds event logs that are valid in form and in order, so that a test changes one thing and looks at
// its effect.

const PERSON = "person:orders-owner";

/** Collects events, numbering and timing them as the tool would. */
export function logBuilder() {
  const events = [];
  let round = null;
  const add = (type, fields = {}) => {
    const at = new Date(Date.UTC(2026, 11, 7, 9, 0, events.length)).toISOString().replace(".000Z", "Z");
    const event = { seq: events.length + 1, at, type, actor: "tool", ...fields };
    if (round !== null && event.round === undefined) event.round = round;
    events.push(event);
    return event;
  };
  return {
    events,
    add,
    /** Starts a phase; a cause that starts a new round moves the builder to it. */
    start(phase, cause = "chain") {
      if (round === null) round = 1;
      if (["rework", "merge-conflict", "spec-change"].includes(cause)) round += 1;
      const reason = cause === "chain" ? {} : { reason: `restart: ${cause}` };
      return add("phase-started", { phase, round, actor: "supervisor", data: { cause }, ...reason });
    },
    end(phase, outcome = "passed") {
      return add("phase-ended", { phase, outcome, ...(outcome === "passed" ? {} : { reason: `${phase} ${outcome}` }) });
    },
  };
}

/** Entry, declarations, proposal and confirmation of a task, up to the chain being set. */
export function intake(log, { threshold = "low", chain, by = "tool", floor = threshold, rules = [] } = {}) {
  log.add("task-entered", {
    actor: PERSON,
    data: { title: "Cancel an order twice without an error", source: "github#128", category: "orders", depends_on: ["t-0040"] },
  });
  log.add("declared", {
    actor: "agent:intake",
    data: {
      decisions: ["dh-0027"],
      canonical: ["patterns/aggregate-access"],
      paths: ["src/Orders/**", "Directory.Packages.props"],
      size: 180,
      changes_line: false,
    },
  });
  log.add("threshold-proposed", { actor: "agent:intake", data: { floor, rules, proposed: threshold } });
  log.add("threshold-confirmed", { actor: by, outcome: "approved", data: { threshold } });
  log.add("chain-changed", { reason: `treatment of threshold ${threshold}`, data: { chain } });
  return log;
}

/** One implementation round that passes its gate. */
export function implement(log, cause = "chain") {
  log.start("implementation", cause);
  log.add("gate-checked", { phase: "implementation", outcome: "passed", data: { gate: "implementation-exit", attempt: 1 } });
  log.end("implementation");
}

/** One review round with the verdicts of the checks and of the independent reviewer. */
export function review(log, outcome = "passed") {
  log.start("review");
  log.add("review-verdict", { phase: "review", outcome: "passed", data: { reviewer: "checks", findings: 0 } });
  const criteria =
    outcome === "passed"
      ? [{ id: "ac-1", verdict: "satisfied", evidence: "evidence/r1-ac-1.txt" }]
      : [{ id: "ac-1", verdict: "not-satisfied" }];
  const reason = outcome === "passed" ? {} : { reason: "criterion ac-1 has no passing proof" };
  log.add("review-verdict", {
    phase: "review",
    actor: "agent:reviewer",
    outcome,
    ...reason,
    data: { reviewer: "independent", findings: 0, criteria },
  });
  log.end("review", outcome);
}

/** The merge phase of a treatment that asks for a pull request, up to the task being closed. */
export function merge(log) {
  log.start("merge");
  log.add("approval-requested", { phase: "merge", data: { subject: "pull-request" } });
  log.add("approval", { phase: "merge", actor: PERSON, outcome: "approved", data: { subject: "pull-request" } });
  log.add("merge-queued", { phase: "merge" });
  log.add("gate-checked", { phase: "merge", outcome: "passed", data: { gate: "merge-queue", attempt: 1 } });
  log.add("merged", { phase: "merge", data: { commit: "3f2a9c1" } });
  log.end("merge");
  log.add("closed");
}

/** A whole task of the lowest threshold: confirmed by the tool, one round, closed. */
export function lowTaskLog() {
  const log = intake(logBuilder(), { chain: ["specification", "implementation", "review", "merge"] });
  log.start("specification");
  log.end("specification");
  implement(log);
  review(log);
  merge(log);
  return log.events;
}

/**
 * The task of the formats document's examples: threshold high, confirmed by a person, review failed in round 1,
 * implementation running in round 2.
 */
export function highTaskInRework() {
  const log = intake(logBuilder(), {
    threshold: "high",
    by: PERSON,
    rules: ["fr-canonical", "fr-dependencies"],
    chain: ["analysis", "specification", "implementation", "review", "human-review", "merge"],
  });
  log.start("analysis");
  log.end("analysis");
  log.start("specification");
  log.add("approval-requested", { phase: "specification", data: { subject: "phase" } });
  log.add("approval", { phase: "specification", actor: PERSON, outcome: "approved", data: { subject: "phase" } });
  log.end("specification");
  implement(log);
  review(log, "failed");
  log.start("implementation", "rework");
  return log.events;
}
