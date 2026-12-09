// What the commands of the chain share: the treatment in force, where an event happened, and the limit of reworks.

// A person always answers for this phase, whatever the treatment's approvals say.
const ALWAYS_APPROVED = ["human-review"];
// The failures that send a task back to implementation as a rework.
const REWORKED = ["review", "human-review"];

export const treatmentOf = (line, state) => line.config.treatments[state.confirmed.threshold];

/** The fields that say where in the chain an event happened. */
export const where = (state) => (state.chainStarted ? { ...(state.phase ? { phase: state.phase } : {}), round: state.round } : {});

export const needsApproval = (line, state, phase) => ALWAYS_APPROVED.includes(phase) || treatmentOf(line, state).approvals.includes(phase);

/**
 * The escalation that follows a failure that asks for a rework, when the task has had all those its treatment
 * allows.
 *
 * @param {string} what - What failed, for the reason.
 * @returns {object[]} The `escalated` event, or nothing.
 */
export function pastReworks(line, state, what) {
  const { max_reworks: limit } = treatmentOf(line, state);
  if (state.reworks < limit) return [];
  return [{ type: "escalated", actor: "tool", round: state.round, reason: `${what} failed after ${limit} reworks, the most the treatment allows`, data: { limit: "max-reworks" } }];
}

/** The escalation that follows the failure of a phase, if that failure is a rework past the limit. */
export const escalation = (line, state, failedPhase) => (REWORKED.includes(failedPhase) ? pastReworks(line, state, failedPhase) : []);
