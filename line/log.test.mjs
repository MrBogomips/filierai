import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkEvents } from "./events.mjs";
import { refusals, replay } from "./log.mjs";
import { highTaskInRework, implement, intake, logBuilder, lowTaskLog, merge, review } from "./testing/logs.mjs";

const THRESHOLDS = ["low", "medium", "high", "structural"];
const LOW_CHAIN = ["specification", "implementation", "review", "merge"];
const PERSON = "person:orders-owner";

/** The problems of a log, after checking that every event is valid in form. */
function problemsOf(events) {
  checkEvents(events, "events.yml", { thresholds: THRESHOLDS, excerpt: true });
  return replay(events, { thresholds: THRESHOLDS }).problems;
}

/** A log of the lowest threshold with its specification done, ready for implementation. */
function specified() {
  const log = intake(logBuilder(), { chain: LOW_CHAIN });
  log.start("specification");
  log.end("specification");
  return log;
}

/** The same log without the first event of a type, renumbered. */
function without(events, type) {
  const index = events.findIndex((event) => event.type === type);
  return events.filter((_, position) => position !== index).map((event, position) => ({ ...event, seq: position + 1 }));
}

describe("whole logs", () => {
  it("accepts a task that goes from entry to closed in one round", () => {
    assert.deepEqual(problemsOf(lowTaskLog()), []);
  });

  it("accepts a task with a failed review and a rework", () => {
    const events = highTaskInRework();
    assert.deepEqual(problemsOf(events), []);
    const { state } = replay(events);
    assert.equal(state.round, 2);
    assert.equal(state.phase, "implementation");
  });

  it("accepts nothing after the task is closed or abandoned", () => {
    const closed = logBuilder();
    closed.events.push(...lowTaskLog());
    closed.add("blocked", { reason: "late", data: { cause: "capacity", by: [] } });
    assert.deepEqual(problemsOf(closed.events), ["event 23 (blocked) comes after the task left the line"]);

    const abandoned = intake(logBuilder(), { chain: LOW_CHAIN });
    abandoned.add("abandoned", { actor: PERSON, reason: "not needed" });
    abandoned.start("specification");
    assert.deepEqual(problemsOf(abandoned.events), ["event 7 (phase-started) comes after the task left the line"]);
  });

  it("wants task-entered first, and once", () => {
    const [entered, ...rest] = lowTaskLog();
    assert.match(problemsOf(rest.map((event, index) => ({ ...event, seq: index + 1 })))[0], /event 1 \(declared\) comes before task-entered/);
    assert.deepEqual(problemsOf([entered, { ...entered, seq: 2 }]), ["event 2 (task-entered) repeats the entry of the task"]);
  });
});

describe("intake", () => {
  it("wants the declarations before a proposal, and a proposal before a confirmation", () => {
    assert.match(problemsOf(without(lowTaskLog(), "declared"))[0], /threshold-proposed\) comes before any declared event/);
    assert.match(problemsOf(without(lowTaskLog(), "threshold-proposed"))[0], /threshold-confirmed\) answers no proposal/);
  });

  it("rejects a confirmation below the floor", () => {
    const events = intake(logBuilder(), { threshold: "medium", floor: "medium", chain: LOW_CHAIN }).events;
    events[3] = { ...events[3], actor: PERSON, reason: "it is small", data: { threshold: "low" } };
    assert.deepEqual(problemsOf(events), ["event 4 (threshold-confirmed) confirms a threshold below the floor"]);
  });

  it("wants a reason when a person confirms another threshold, and never lets the tool do it", () => {
    const events = intake(logBuilder(), { chain: LOW_CHAIN }).events;
    events[3] = { ...events[3], actor: PERSON, data: { threshold: "high" } };
    assert.deepEqual(problemsOf(events), ["event 4 (threshold-confirmed) needs a reason, because the threshold differs from the proposal"]);
    events[3] = { ...events[3], actor: "tool", reason: "why not" };
    assert.deepEqual(problemsOf(events), [
      "event 4 (threshold-confirmed) is an automatic confirmation of a threshold that was not proposed",
    ]);
  });

  it("does not start the chain before the threshold is confirmed", () => {
    const events = without(lowTaskLog(), "threshold-confirmed").slice(0, 5);
    assert.deepEqual(problemsOf(events), [
      "event 4 (chain-changed) sets a chain before the threshold is confirmed",
      "event 5 (phase-started) starts a phase while a proposed threshold waits for its confirmation",
    ]);
  });

  it("sets a shorter chain when the declarations change before the chain starts", () => {
    const log = intake(logBuilder(), { threshold: "high", by: PERSON, chain: ["analysis", ...LOW_CHAIN] });
    log.add("declared", { actor: "agent:intake", data: { decisions: [], canonical: [], paths: ["docs/**"], size: 5 } });
    log.add("threshold-proposed", { actor: "agent:intake", data: { floor: "low", rules: [], proposed: "low" } });
    log.add("threshold-confirmed", { actor: PERSON, outcome: "approved", data: { threshold: "low" } });
    log.add("chain-changed", { reason: "treatment of threshold low", data: { chain: LOW_CHAIN } });
    log.start("specification");
    assert.deepEqual(problemsOf(log.events), []);
  });

  it("never lets the tool confirm a threshold after a person confirmed one", () => {
    const log = intake(logBuilder(), { threshold: "high", by: PERSON, chain: ["analysis", ...LOW_CHAIN] });
    log.add("declared", { actor: "agent:intake", data: { decisions: [], canonical: [], paths: ["docs/**"], size: 5 } });
    log.add("threshold-proposed", { actor: "agent:intake", data: { floor: "low", rules: [], proposed: "low" } });
    log.add("threshold-confirmed", { outcome: "approved", data: { threshold: "low" } });
    assert.deepEqual(problemsOf(log.events), [
      "event 8 (threshold-confirmed) is an automatic confirmation after a person confirmed the task's threshold",
    ]);
  });

  it("takes no new proposal for a confirmed threshold while the declarations stand", () => {
    const log = intake(logBuilder(), { threshold: "high", by: PERSON, chain: ["analysis", ...LOW_CHAIN] });
    const { actor, data } = log.events[1];
    log.add("declared", { actor, data: structuredClone(data) });
    log.add("threshold-proposed", { actor: "agent:intake", data: { floor: "low", rules: [], proposed: "low" } });
    assert.deepEqual(problemsOf(log.events), [
      "event 7 (threshold-proposed) proposes again a threshold that is confirmed: only new declarations reopen it",
    ]);
  });

  it("wants a new proposal when the declarations change before the chain starts", () => {
    const declared = { actor: "agent:intake", data: { decisions: [], canonical: [], paths: ["docs/**"], size: 5 } };
    const started = intake(logBuilder(), { chain: LOW_CHAIN });
    started.add("declared", declared);
    started.start("specification");
    assert.deepEqual(problemsOf(started.events), [
      "event 7 (phase-started) starts a phase while the declarations changed after the threshold was proposed",
    ]);

    const confirmed = logBuilder();
    confirmed.add("task-entered", { actor: PERSON, data: { title: "A task", source: "folder", category: "orders" } });
    confirmed.add("declared", declared);
    confirmed.add("threshold-proposed", { actor: "agent:intake", data: { floor: "medium", rules: [], proposed: "medium" } });
    confirmed.add("declared", { ...declared, data: { ...declared.data, size: 6 } });
    confirmed.add("threshold-confirmed", { actor: PERSON, outcome: "approved", data: { threshold: "medium" } });
    assert.deepEqual(problemsOf(confirmed.events), ["event 5 (threshold-confirmed) confirms a proposal made before the declarations changed"]);
  });

  it("lets the declarations change once the chain has started", () => {
    const log = specified();
    log.add("declared", { actor: "agent:specification", data: { decisions: [], canonical: [], paths: ["docs/**"], size: 5 } });
    log.start("implementation");
    assert.deepEqual(problemsOf(log.events), []);
  });

  it("never removes a phase from the chain", () => {
    const log = specified();
    log.add("chain-changed", { reason: "shorter", data: { chain: ["implementation", "merge"] } });
    assert.deepEqual(problemsOf(log.events), [
      "event 8 (chain-changed) removes specification, review from the chain: a phase that will not run is skipped",
    ]);
  });
});

describe("phases", () => {
  it("starts the phases in the order of the chain", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("implementation");
    assert.deepEqual(problemsOf(log.events), ["event 6 (phase-started) cannot start implementation with the cause chain here"]);
  });

  it("runs one phase at a time and ends only the one that runs", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("specification");
    log.start("implementation");
    log.end("review");
    assert.deepEqual(problemsOf(log.events), [
      "event 7 (phase-started) starts implementation while specification is running",
      "event 8 (phase-ended) ends review, which is not running",
    ]);
  });

  it("rejects a phase that is not in the chain", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("analysis");
    assert.deepEqual(problemsOf(log.events), ["event 6 (phase-started) starts analysis, which is not in the chain"]);
  });

  it("lets a skipped phase stand alone, and the chain go on after it", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.end("specification", "skipped");
    implement(log);
    assert.deepEqual(problemsOf(log.events), []);
    log.end("implementation", "skipped");
    assert.match(problemsOf(log.events).at(-1), /skips implementation, which has already run/);
  });

  it("passes implementation only after the tool's gate passed in the round", () => {
    const viaHook = specified();
    viaHook.start("implementation");
    viaHook.add("gate-checked", { phase: "implementation", actor: "hook", outcome: "passed", data: { gate: "implementation-exit", attempt: 1 } });
    viaHook.end("implementation");
    assert.deepEqual(problemsOf(viaHook.events), [
      "event 10 (phase-ended) passes implementation without a passed implementation-exit gate of the tool in the round",
    ]);

    const heldLast = specified();
    heldLast.start("implementation");
    heldLast.add("gate-checked", { phase: "implementation", outcome: "passed", data: { gate: "implementation-exit", attempt: 1 } });
    heldLast.add("gate-checked", { phase: "implementation", outcome: "held", reason: "red", data: { gate: "implementation-exit", attempt: 2 } });
    heldLast.end("implementation");
    assert.equal(problemsOf(heldLast.events).length, 1);
  });

  it("keeps the round unless the cause starts a new one", () => {
    const log = specified();
    implement(log);
    review(log, "failed");
    log.add("phase-started", { phase: "implementation", round: 1, actor: "supervisor", reason: "again", data: { cause: "rework" } });
    assert.deepEqual(problemsOf(log.events), ["event 15 (phase-started) must be in round 2"]);
  });

  it("allows a rework only after a failure, and a merge-conflict restart only after a failed merge", () => {
    const log = specified();
    implement(log);
    log.start("implementation", "rework");
    assert.deepEqual(problemsOf(log.events), ["event 11 (phase-started) cannot start implementation with the cause rework here"]);

    const conflict = specified();
    implement(conflict);
    review(conflict);
    conflict.start("merge");
    conflict.add("merge-queued", { phase: "merge" });
    conflict.add("merge-conflict", { phase: "merge", reason: "src/Orders/Order.cs" });
    conflict.end("merge", "failed");
    conflict.start("implementation", "merge-conflict");
    assert.deepEqual(problemsOf(conflict.events), []);
    assert.equal(replay(conflict.events).state.round, 2);
  });

  it("does not restart a failed phase as if the chain went on", () => {
    const log = specified();
    log.start("implementation");
    log.end("implementation", "failed");
    log.start("implementation");
    assert.deepEqual(problemsOf(log.events), ["event 10 (phase-started) cannot start implementation with the cause chain here"]);
  });

  it("restarts with the cause rejected-approval only after a rejected approval", () => {
    const log = specified();
    implement(log);
    review(log, "failed");
    log.start("review", "rejected-approval");
    assert.deepEqual(problemsOf(log.events), ["event 15 (phase-started) cannot start review with the cause rejected-approval here"]);
  });

  it("restarts a phase after a rejected approval in the same round", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("specification");
    log.add("approval-requested", { phase: "specification", data: { subject: "phase" } });
    log.add("approval", { phase: "specification", actor: PERSON, outcome: "rejected", reason: "too vague", data: { subject: "phase" } });
    log.end("specification", "failed");
    log.start("specification", "rejected-approval");
    assert.deepEqual(problemsOf(log.events), []);
    assert.equal(replay(log.events).state.round, 1);
  });

  it("goes back to the specification in a new round when a criterion must change", () => {
    const log = specified();
    log.start("implementation");
    log.end("implementation", "failed");
    log.start("specification", "spec-change");
    assert.deepEqual(problemsOf(log.events), []);
    const { state } = replay(log.events);
    assert.equal(state.round, 2);
    assert.equal(state.steps.get("implementation"), "pending");
  });
});

describe("requests to a person", () => {
  it("holds the phase until the request is answered", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("specification");
    log.add("approval-requested", { phase: "specification", data: { subject: "phase" } });
    log.end("specification");
    assert.deepEqual(problemsOf(log.events), ["event 8 (phase-ended) ends a phase while a request waits for its answer"]);
  });

  it("rejects an answer to a request that was not made", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("specification");
    log.add("approval", { phase: "specification", actor: PERSON, outcome: "approved", data: { subject: "phase" } });
    assert.deepEqual(problemsOf(log.events), ["event 7 (approval) answers no request"]);
  });

  it("keeps implementation open while a raise after an undeclared diff waits, then passes it", () => {
    const log = specified();
    log.start("implementation");
    log.add("gate-checked", { phase: "implementation", outcome: "passed", data: { gate: "implementation-exit", attempt: 1 } });
    const diff = { decisions: [], canonical: ["patterns/aggregate-access"], paths: [], floor: "high", rules: ["fr-canonical"] };
    log.add("undeclared-diff", { phase: "implementation", reason: "the diff touches a canonical file", data: diff });
    log.add("reassessment-proposed", { phase: "implementation", reason: "floor of the diff", data: { from: "low", to: "high", trigger: "undeclared-diff" } });
    const waiting = [...log.events];
    log.end("implementation");
    assert.deepEqual(problemsOf(log.events), ["event 12 (phase-ended) ends a phase while a proposed raise waits for its answer"]);

    const answered = logBuilder();
    answered.events.push(...waiting);
    answered.add("threshold-reassessed", { phase: "implementation", round: 1, actor: PERSON, outcome: "approved", data: { threshold: "high" } });
    answered.add("phase-ended", { phase: "implementation", round: 1, outcome: "passed" });
    assert.deepEqual(problemsOf(answered.events), []);
    const { state } = replay(answered.events);
    assert.equal(state.confirmed.threshold, "high");
    assert.equal(state.reassessments, 1);
  });

  it("checks that the answer to a raise leaves the right threshold", () => {
    const log = specified();
    log.start("implementation");
    log.add("reassessment-proposed", { phase: "implementation", reason: "r", data: { from: "low", to: "high", trigger: "declarations" } });
    log.add("threshold-reassessed", { phase: "implementation", actor: PERSON, outcome: "rejected", reason: "no", data: { threshold: "high" } });
    assert.deepEqual(problemsOf(log.events), ["event 10 (threshold-reassessed) must leave the threshold at low"]);
  });
});

describe("review", () => {
  it("takes one verdict per reviewer in a round, inside the review phase", () => {
    const log = specified();
    implement(log);
    log.add("review-verdict", { phase: "review", outcome: "passed", data: { reviewer: "checks", findings: 0 } });
    log.start("review");
    log.add("review-verdict", { phase: "review", outcome: "passed", data: { reviewer: "checks", findings: 0 } });
    log.add("review-verdict", { phase: "review", outcome: "passed", data: { reviewer: "checks", findings: 0 } });
    assert.deepEqual(problemsOf(log.events), [
      "event 11 (review-verdict) is a verdict outside the review phase",
      "event 14 (review-verdict) is a second verdict of checks in the round",
    ]);
  });

  it("does not pass with a failed verdict, or with none", () => {
    const none = specified();
    implement(none);
    none.start("review");
    none.end("review");
    assert.deepEqual(problemsOf(none.events), ["event 12 (phase-ended) passes review without a verdict"]);

    const failed = specified();
    implement(failed);
    review(failed, "failed");
    failed.events.at(-1).outcome = "passed";
    delete failed.events.at(-1).reason;
    assert.deepEqual(problemsOf(failed.events), ["event 14 (phase-ended) passes review with a failed verdict"]);
  });
});

describe("merge", () => {
  /** A log with the merge phase started and the task queued. */
  function queued() {
    const log = specified();
    implement(log);
    review(log);
    log.start("merge");
    log.add("merge-queued", { phase: "merge" });
    return log;
  }

  it("merges only after the tool's gate passed since the task was queued", () => {
    const log = queued();
    log.add("merged", { phase: "merge", data: { commit: "3f2a9c1" } });
    assert.deepEqual(problemsOf(log.events), [
      "event 17 (merged) merges without a passed merge-queue gate of the tool after the task was queued",
    ]);
  });

  it("forgets a passed gate when the task is queued again", () => {
    const log = queued();
    log.add("gate-checked", { phase: "merge", outcome: "passed", data: { gate: "merge-queue", attempt: 1 } });
    log.add("merge-queued", { phase: "merge" });
    log.add("merged", { phase: "merge", data: { commit: "3f2a9c1" } });
    assert.equal(problemsOf(log.events).length, 1);
  });

  it("closes only right after merged and the end of the merge phase", () => {
    const events = lowTaskLog();
    const closed = events.pop();
    const extra = { ...closed, type: "unblocked" };
    assert.deepEqual(problemsOf([...events, extra, { ...closed, seq: closed.seq + 1 }]).slice(-1), [
      "event 23 (closed) must follow merged and the end of the merge phase, with nothing in between",
    ]);
  });

  it("accepts nothing but the end of the phase after the change is merged", () => {
    const log = queued();
    log.add("gate-checked", { phase: "merge", outcome: "passed", data: { gate: "merge-queue", attempt: 1 } });
    log.add("merged", { phase: "merge", data: { commit: "3f2a9c1" } });
    log.add("merged", { phase: "merge", data: { commit: "3f2a9c1" } });
    log.add("merge-conflict", { phase: "merge", reason: "late" });
    log.add("merge-queued", { phase: "merge" });
    log.end("merge", "failed");
    assert.deepEqual(problemsOf(log.events), [
      "event 19 (merged) comes after the change was merged",
      "event 20 (merge-conflict) comes after the change was merged",
      "event 21 (merge-queued) comes after the change was merged",
      "event 22 (phase-ended) fails merge after the change was merged",
    ]);
  });

  it("does not pass the merge phase before the change is merged", () => {
    const log = queued();
    log.end("merge");
    assert.deepEqual(problemsOf(log.events), ["event 17 (phase-ended) passes merge before the change is merged"]);
  });

  it("uses the merge helper's whole path without problems", () => {
    const log = specified();
    implement(log);
    review(log);
    merge(log);
    assert.deepEqual(problemsOf(log.events), []);
  });
});

describe("holds", () => {
  it("does not start a phase while the task is blocked, suspended or escalated", () => {
    const blocked = intake(logBuilder(), { chain: LOW_CHAIN });
    blocked.add("blocked", { reason: "t-0040 is not merged", data: { cause: "depends-on", by: ["t-0040"] } });
    blocked.start("specification");
    assert.deepEqual(problemsOf(blocked.events), ["event 7 (phase-started) starts a phase while the task is blocked"]);

    const suspended = intake(logBuilder(), { chain: LOW_CHAIN });
    suspended.add("suspended", { reason: "the decision and the issue disagree", data: { divergence: "dv-1", scope: "task" } });
    suspended.start("specification");
    assert.deepEqual(problemsOf(suspended.events), ["event 7 (phase-started) starts a phase while a divergence suspends the task"]);

    const escalated = specified();
    escalated.start("implementation");
    escalated.end("implementation", "failed");
    escalated.add("escalated", { reason: "the gate held four times", data: { limit: "max-holds" } });
    escalated.start("implementation", "rework");
    assert.deepEqual(problemsOf(escalated.events), [
      "event 11 (phase-started) starts a phase while the task is escalated: only a person restarts it",
      "event 11 (phase-started) cannot start implementation with the cause rework here",
    ]);
  });

  it("lets a person restart an escalated task, and only an escalated one", () => {
    const log = specified();
    log.start("implementation");
    log.end("implementation", "failed");
    log.add("escalated", { reason: "the gate held four times", data: { limit: "max-holds" } });
    log.start("implementation", "person");
    assert.deepEqual(problemsOf(log.events), []);

    const calm = specified();
    calm.start("implementation", "person");
    assert.deepEqual(problemsOf(calm.events), ["event 8 (phase-started) starts a phase while the task is not escalated"]);
  });

  it("pairs unblocked with blocked and resumed with suspended", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.add("unblocked");
    log.add("resumed", { reason: "settled", data: { divergence: "dv-1" } });
    assert.deepEqual(problemsOf(log.events), [
      "event 6 (unblocked) unblocks a task that is not blocked",
      "event 7 (resumed) settles a divergence that is not open",
    ]);
  });
});

describe("the state", () => {
  it("holds copies, so that changing it does not change the events", () => {
    const events = intake(logBuilder(), { chain: LOW_CHAIN }).events;
    const { state } = replay(events);
    state.chain.push("deploy");
    state.entered.depends_on.push("t-9999");
    state.declares.paths.push("x");
    assert.deepEqual(events[4].data.chain, LOW_CHAIN);
    assert.deepEqual(events[0].data.depends_on, ["t-0040"]);
    assert.equal(events[1].data.paths.length, 2);
  });
});

describe("refusals", () => {
  it("says why an event cannot follow a log, without changing the state", () => {
    const { state } = replay(specified().events);
    const event = { seq: 8, type: "phase-started", phase: "review", round: 1, data: { cause: "chain" } };
    assert.deepEqual(refusals(state, event), ["cannot start review with the cause chain here"]);
    assert.equal(state.phase, null);
    assert.deepEqual(refusals(state, { ...event, phase: "implementation" }), []);
  });
});
