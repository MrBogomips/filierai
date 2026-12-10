// Replays a task's event log: what state the task is in after its events, and whether each event was allowed
// where it stands. The rules are those of docs/design/line-formats.md ("Rules on the path of a task", "Gates and
// hooks"). The form of a single event is checked in events.mjs; limits that come from the configuration, such as
// the number of reworks, belong to the commands.

import { isDeepStrictEqual } from "node:util";

export const NEW_ROUND_CAUSES = ["rework", "merge-conflict", "spec-change"];

/**
 * Replays a log from its first event.
 *
 * @param {object[]} events - The events, each already valid in form.
 * @param {{ thresholds?: string[] }} [options] - The thresholds from lowest to highest, to compare a threshold with
 *   a floor. Without them those comparisons are skipped.
 * @returns {{ state: object, problems: string[] }} The state after the last event, and one sentence for every
 *   event the log should not hold where it does.
 */
export function replay(events, options = {}) {
  const state = initialState();
  const problems = [];
  for (const event of events) {
    for (const problem of refusals(state, event, options)) problems.push(`event ${event.seq} (${event.type}) ${problem}`);
    apply(state, event);
  }
  return { state, problems };
}

/**
 * Says why an event cannot follow a log.
 *
 * @param {object} state - The state `replay` returned for the log.
 * @param {object} event - The event to add.
 * @param {{ thresholds?: string[] }} [options]
 * @returns {string[]} The reasons; empty when the event is allowed.
 */
export function refusals(state, event, options = {}) {
  if (state.closed || state.abandoned) return ["comes after the task left the line"];
  if (event.type === "task-entered") return state.entered ? ["repeats the entry of the task"] : [];
  if (!state.entered) return ["comes before task-entered"];
  return RULES[event.type]?.(state, event, options) ?? [];
}

function initialState() {
  return {
    entered: null, // the task-entered event's data
    declares: null,
    proposal: null, // { floor, rules, proposed, reason }
    proposalOpen: false,
    personConfirmed: false, // a person has confirmed a threshold of this task: the tool confirms none after that
    proposalStale: false, // the declarations changed after the proposal, before the chain started
    confirmed: null, // { threshold, by, at }
    reassessments: 0,
    reassessmentOpen: null, // { from, to, trigger }
    chain: [],
    chainStarted: false,
    phase: null,
    round: 1,
    steps: new Map(), // phase -> pending | active | passed | failed | skipped
    // { phase, outcome, rejected }: rejected is what a person rejected when that ended the phase, the subject of
    // the request or "raise"; false when the phase ended for another reason. The tool ends such a phase itself,
    // right after the answer.
    lastEnded: null,
    atWork: false, // from the start of an implementation until the review after it has passed
    phaseApproved: false, // a person approved the running phase
    pullRequestApproved: false, // a person approved the pull request in the running merge
    reworks: 0, // phases started with the cause rework
    conflicts: 0, // phases started with the cause merge-conflict
    approvalOpen: null, // the subject
    checksAsked: null, // the checks map a person is asked to read, while the request is open
    checksChanged: null, // { added, changed, removed }: the IDs of the checks in that map that the task changes
    checksRead: null, // the last checks map a person approved: its checks run as the task wrote them
    checksToRun: false, // a person approved the checks map, and the gate has not run since
    blocked: null, // the ids that hold the task
    suspended: new Map(), // divergence -> scope
    escalated: false,
    exitGatePassed: false,
    exitHead: null, // the commit of the task's branch that the tool's gate passed
    implementedHead: null, // the commit the last implementation that passed ended on: what the review judges
    exitAttempts: 0, // runs of the implementation-exit gate since the implementation started
    exitHolds: 0, // those that held
    undeclared: null, // the data of the last undeclared-diff since the implementation started
    verdicts: new Map(), // reviewer -> outcome, in the current round
    reviewRun: 0, // how many times the review has started in the current round
    mergeAttempts: 0, // runs of the merge-queue gate since the merge started
    mergeGateBase: null, // the commit of the integration branch that the last passed merge-queue gate checked
    mergeQueued: false,
    mergeGatePassed: false,
    merged: false,
    closed: false,
    abandoned: false,
    recent: [], // the last two events, as type and outcome
  };
}

const step = (state, phase) => state.steps.get(phase) ?? "pending";
const isDone = (state, phase) => ["passed", "skipped"].includes(step(state, phase));
const rank = (thresholds, name) => (thresholds ? thresholds.indexOf(name) : -1);

/** The first phase of the chain that still has to run, when every phase before it is done. */
export function nextInChain(state) {
  return state.chain.find((phase) => !isDone(state, phase)) ?? null;
}

const AFTER_MERGE = "comes after the change was merged";

const RULES = {
  "threshold-proposed"(state) {
    if (state.declares === null) return ["comes before any declared event"];
    if (state.chainStarted) return ["proposes a threshold after the chain has started: a raise is a reassessment"];
    const settled = state.proposal !== null && !state.proposalOpen && !state.proposalStale;
    return settled ? ["proposes again a threshold that is confirmed: only new declarations reopen it"] : [];
  },

  "threshold-confirmed"(state, event, { thresholds }) {
    if (!state.proposalOpen) return ["answers no proposal"];
    if (state.proposalStale) return ["confirms a proposal made before the declarations changed"];
    const problems = [];
    const { threshold } = event.data;
    const differs = threshold !== state.proposal.proposed;
    if (thresholds && rank(thresholds, threshold) < rank(thresholds, state.proposal.floor)) problems.push("confirms a threshold below the floor");
    if (differs && event.actor === "tool") problems.push("is an automatic confirmation of a threshold that was not proposed");
    if (event.actor === "tool" && state.personConfirmed) problems.push("is an automatic confirmation after a person confirmed the task's threshold");
    if (differs && !event.reason) problems.push("needs a reason, because the threshold differs from the proposal");
    return problems;
  },

  "chain-changed"(state, event) {
    if (state.confirmed === null) return ["sets a chain before the threshold is confirmed"];
    // Before the chain starts nothing has run, and the chain is simply that of the confirmed threshold.
    if (!state.chainStarted) return [];
    const removed = state.chain.filter((phase) => !event.data.chain.includes(phase));
    return removed.length > 0 ? [`removes ${removed.join(", ")} from the chain: a phase that will not run is skipped`] : [];
  },

  "reassessment-proposed"(state, event) {
    if (!state.chainStarted) return ["proposes a raise before the chain has started"];
    if (state.reassessmentOpen) return ["proposes a raise while another waits for its answer"];
    return event.data.from === state.confirmed?.threshold ? [] : ["starts from a threshold that is not the one in force"];
  },

  "threshold-reassessed"(state, event) {
    if (!state.reassessmentOpen) return ["answers no proposed raise"];
    const expected = event.outcome === "approved" ? state.reassessmentOpen.to : state.reassessmentOpen.from;
    return event.data.threshold === expected ? [] : [`must leave the threshold at ${expected}`];
  },

  "phase-started": phaseStarted,
  "phase-ended": phaseEnded,

  "gate-checked"(state, event) {
    if (event.data.gate === "implementation-exit") {
      if (state.phase !== "implementation") return ["checks the end of an implementation that is not running"];
      const attempt = state.exitAttempts + 1;
      return event.data.attempt === attempt ? [] : [`must be attempt ${attempt} of the gate since the implementation started`];
    }
    return state.phase === "merge" && state.mergeQueued ? [] : ["checks a merge that is not queued"];
  },

  "review-verdict"(state, event) {
    if (state.phase !== "review") return ["is a verdict outside the review phase"];
    return state.verdicts.has(event.data.reviewer) ? [`is a second verdict of ${event.data.reviewer} in the round`] : [];
  },

  "approval-requested"(state, event) {
    if (state.approvalOpen) return ["asks while another request waits for its answer"];
    const implementing = state.phase === "implementation";
    const needs = { phase: state.phase !== null, "pull-request": state.phase === "merge", declarations: implementing, checks: implementing };
    return needs[event.data.subject] ? [] : [`asks about ${event.data.subject} in a phase that does not have it`];
  },

  approval(state, event) {
    return state.approvalOpen === event.data.subject ? [] : ["answers no request"];
  },

  "undeclared-diff"(state) {
    return state.phase === "implementation" ? [] : ["reports a diff outside the implementation phase"];
  },

  blocked: (state) => (state.blocked ? ["blocks a task that is already blocked"] : []),
  unblocked: (state) => (state.blocked ? [] : ["unblocks a task that is not blocked"]),

  suspended(state, event) {
    return state.suspended.has(event.data.divergence) ? ["repeats an open divergence"] : [];
  },

  resumed(state, event) {
    return state.suspended.has(event.data.divergence) ? [] : ["settles a divergence that is not open"];
  },

  escalated(state) {
    if (state.escalated) return ["escalates a task that is already escalated"];
    return state.phase === null ? [] : ["escalates while a phase is running: the phase ends first"];
  },

  "merge-queued"(state) {
    if (state.merged) return [AFTER_MERGE];
    if (state.phase !== "merge") return ["queues a merge outside the merge phase"];
    return state.approvalOpen ? ["queues a merge while a request waits for its answer"] : [];
  },

  "merge-conflict"(state) {
    if (state.merged) return [AFTER_MERGE];
    return state.phase === "merge" && state.mergeQueued ? [] : ["reports a conflict of a merge that is not queued"];
  },

  merged(state) {
    if (state.merged) return [AFTER_MERGE];
    if (state.phase !== "merge" || !state.mergeQueued) return ["merges a task that is not queued"];
    return state.mergeGatePassed ? [] : ["merges without a passed merge-queue gate of the tool after the task was queued"];
  },

  closed(state) {
    const [merged, ended] = state.recent;
    const sound = merged?.type === "merged" && ended?.type === "phase-ended" && ended.phase === "merge" && ended.outcome === "passed";
    return sound ? [] : ["must follow merged and the end of the merge phase, with nothing in between"];
  },
};

function phaseStarted(state, event) {
  const { phase } = event;
  const cause = event.data.cause;
  if (state.phase !== null) return [`starts ${phase} while ${state.phase} is running`];
  if (state.chain.length === 0) return ["starts a phase before the chain is set"];
  if (!state.chain.includes(phase)) return [`starts ${phase}, which is not in the chain`];

  const waits = [
    [state.proposalOpen, "a proposed threshold waits for its confirmation"],
    [state.proposalStale, "the declarations changed after the threshold was proposed"],
    [state.reassessmentOpen, "a proposed raise waits for its answer"],
    [state.approvalOpen, "a request waits for its answer"],
    [state.blocked, "the task is blocked"],
    [[...state.suspended.values()].includes("task"), "a divergence suspends the task"],
    [state.escalated && cause !== "person", "the task is escalated: only a person restarts it"],
    [!state.escalated && cause === "person", "the task is not escalated"],
  ];
  const problems = waits.filter(([holds]) => holds).map(([, text]) => `starts a phase while ${text}`);

  const failed = state.lastEnded?.outcome === "failed" ? state.lastEnded.phase : null;
  const allowed = {
    chain: failed === null && phase === nextInChain(state),
    rework: phase === "implementation" && (["review", "human-review"].includes(failed) || (["implementation", "merge"].includes(failed) && Boolean(state.lastEnded.rejected))),
    "merge-conflict": phase === "implementation" && failed === "merge" && !state.lastEnded.rejected,
    "rejected-approval": phase === failed && state.lastEnded.rejected === "phase",
    "spec-change": phase === "specification" && failed === "implementation" && !state.lastEnded.rejected,
    person: true,
  };
  if (!allowed[cause]) problems.push(`cannot start ${phase} with the cause ${cause} here`);

  const expected = NEW_ROUND_CAUSES.includes(cause) ? state.round + 1 : state.round;
  const personMayAdvance = cause === "person" && event.round === state.round + 1;
  if (event.round !== expected && !personMayAdvance) problems.push(`must be in round ${expected}`);
  return problems;
}

function phaseEnded(state, event) {
  const { phase, outcome } = event;
  if (outcome === "skipped") {
    if (!state.chain.includes(phase)) return [`skips ${phase}, which is not in the chain`];
    return step(state, phase) === "pending" && state.phase !== phase ? [] : [`skips ${phase}, which has already run`];
  }
  if (state.phase !== phase) return [`ends ${phase}, which is not running`];

  const problems = [];
  if (state.approvalOpen) problems.push("ends a phase while a request waits for its answer");
  if (state.reassessmentOpen) problems.push("ends a phase while a proposed raise waits for its answer");
  if (outcome !== "passed") {
    if (phase === "merge" && state.merged) problems.push("fails merge after the change was merged");
    return problems;
  }

  if (phase === "implementation" && !state.exitGatePassed) {
    problems.push("passes implementation without a passed implementation-exit gate of the tool in the round");
  }
  if (phase === "review") {
    const outcomes = [...state.verdicts.values()];
    if (outcomes.length === 0) problems.push("passes review without a verdict");
    if (outcomes.includes("failed")) problems.push("passes review with a failed verdict");
  }
  if (phase === "merge" && !state.merged) problems.push("passes merge before the change is merged");
  return problems;
}

const APPLY = {
  // The state holds copies: whoever changes it does not change the events.
  "task-entered": (state, event) => (state.entered = structuredClone(event.data)),
  declared(state, event) {
    const declares = { changes_line: false, ...structuredClone(event.data) };
    // Before the chain starts, declarations that changed ask for a new match of the floor rules and a new proposal.
    const changed = !isDeepStrictEqual(declares, state.declares);
    if (changed && state.proposal !== null && !state.chainStarted) state.proposalStale = true;
    state.declares = declares;
  },
  "threshold-proposed"(state, event) {
    state.proposal = { ...structuredClone(event.data), reason: event.reason ?? null };
    state.proposalOpen = true;
    state.proposalStale = false;
  },
  "threshold-confirmed"(state, event) {
    state.confirmed = { threshold: event.data.threshold, by: event.actor, at: event.at };
    state.proposalOpen = false;
    if (event.actor !== "tool") state.personConfirmed = true;
  },
  "reassessment-proposed": (state, event) => (state.reassessmentOpen = { from: event.data.from, to: event.data.to, trigger: event.data.trigger }),
  "threshold-reassessed"(state, event) {
    state.reassessmentOpen = null;
    if (event.outcome !== "approved") return;
    state.confirmed = { threshold: event.data.threshold, by: event.actor, at: event.at };
    state.reassessments += 1;
  },
  "chain-changed": (state, event) => (state.chain = [...event.data.chain]),
  "phase-started"(state, event) {
    state.phase = event.phase;
    if ((event.round ?? state.round) !== state.round) state.reviewRun = 0;
    if (event.phase === "review") state.reviewRun += 1;
    // What an earlier implementation ended on is not what the next review judges.
    if (event.phase === "implementation") state.implementedHead = null;
    state.round = event.round ?? state.round;
    state.chainStarted = true;
    state.phaseApproved = false;
    state.pullRequestApproved = false;
    if (event.phase === "implementation") state.atWork = true;
    if (event.data.cause === "rework") state.reworks += 1;
    if (event.data.cause === "merge-conflict") state.conflicts += 1;
    state.escalated = false;
    state.exitGatePassed = false;
    state.exitHead = null;
    state.exitAttempts = 0;
    state.exitHolds = 0;
    state.undeclared = null;
    state.mergeQueued = false;
    state.mergeGatePassed = false;
    state.mergeAttempts = 0;
    state.mergeGateBase = null;
    state.merged = false;
    if (event.phase === "review") state.verdicts.clear();
    // The phases after the one that starts will run again, unless they are skipped.
    const later = state.chain.slice(state.chain.indexOf(event.phase) + 1);
    for (const phase of later) if (step(state, phase) !== "skipped") state.steps.set(phase, "pending");
    state.steps.set(event.phase, "active");
  },
  "phase-ended"(state, event) {
    state.steps.set(event.phase, event.outcome);
    if (event.outcome === "skipped") return;
    state.phase = null;
    state.checksToRun = false;
    if (event.phase === "implementation" && event.outcome === "passed") state.implementedHead = state.exitHead;
    state.lastEnded = { phase: event.phase, outcome: event.outcome, rejected: event.actor === "tool" && rejectionBefore(state) };
    // A chain without a review gives the place back when its implementation has passed.
    const releases = state.chain.includes("review") ? "review" : "implementation";
    if (event.phase === releases && event.outcome === "passed") state.atWork = false;
  },
  "gate-checked"(state, event) {
    const passed = event.outcome === "passed";
    if (event.data.gate === "implementation-exit") state.checksToRun = false;
    if (event.data.gate === "implementation-exit") {
      state.exitAttempts = event.data.attempt;
      if (!passed) state.exitHolds += 1;
    } else state.mergeAttempts = event.data.attempt;
    // Only the tool's own check counts for what comes after a gate.
    if (event.actor !== "tool") return;
    if (event.data.gate === "implementation-exit") {
      state.exitGatePassed = passed;
      state.exitHead = passed ? (event.data.head ?? null) : null;
    } else {
      state.mergeGatePassed = passed;
      state.mergeGateBase = passed ? (event.data.base ?? null) : null;
    }
  },
  "undeclared-diff": (state, event) => (state.undeclared = structuredClone(event.data)),
  "review-verdict": (state, event) => state.verdicts.set(event.data.reviewer, event.outcome),
  "approval-requested"(state, event) {
    state.approvalOpen = event.data.subject;
    if (event.data.subject === "checks") {
      state.checksAsked = event.data.map;
      const { added = [], changed = [], removed = [] } = event.data;
      state.checksChanged = { added, changed, removed };
    }
  },
  approval(state, event) {
    state.approvalOpen = null;
    if (event.data.subject === "checks") {
      if (event.outcome !== "rejected") {
        state.checksRead = state.checksAsked;
        state.checksToRun = true;
      }
      state.checksAsked = null;
      state.checksChanged = null;
    }
    if (event.outcome !== "rejected" && event.data.subject === "phase") state.phaseApproved = true;
    if (event.outcome !== "rejected" && event.data.subject === "pull-request") state.pullRequestApproved = true;
  },
  blocked: (state, event) => (state.blocked = [...event.data.by]),
  unblocked: (state) => (state.blocked = null),
  suspended: (state, event) => state.suspended.set(event.data.divergence, event.data.scope),
  resumed: (state, event) => state.suspended.delete(event.data.divergence),
  escalated: (state) => (state.escalated = true),
  "merge-queued"(state) {
    state.mergeQueued = true;
    state.mergeGatePassed = false;
    state.mergeGateBase = null;
  },
  merged: (state) => (state.merged = true),
  closed: (state) => (state.closed = true),
  abandoned: (state) => (state.abandoned = true),
};

/** What a person rejected in the event just before this one, or false: a rejection ends a phase only from there. */
function rejectionBefore(state) {
  const before = state.recent.at(-1);
  if (before?.outcome !== "rejected") return false;
  if (before.type === "approval") return before.subject;
  return before.type === "threshold-reassessed" ? "raise" : false;
}

function apply(state, event) {
  APPLY[event.type]?.(state, event);
  const last = { type: event.type, phase: event.phase, outcome: event.outcome, subject: event.data?.subject };
  state.recent = [state.recent.at(-1), last].filter(Boolean);
}
