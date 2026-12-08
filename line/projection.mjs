// The task header, status.md, as a projection of the event log. The format is section 2 of
// docs/design/line-formats.md; "Header from events" there says which event writes which field.

import { stringify } from "yaml";
import { FormatError } from "./front-matter.mjs";
import { replay } from "./log.mjs";

const FOLDER = /^(t-\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ROUND_PHASES = ["implementation", "review"];

/**
 * Builds a task's header from its folder name and its events.
 *
 * @param {string} folder - The name of the task's folder, such as "t-0042-cancel-order".
 * @param {object[]} events - The task's events, each valid in form.
 * @param {{ thresholds?: string[] }} [options] - As for `replay`.
 * @returns {{ header: object, problems: string[] }} The header, and what the log holds that its rules do not allow.
 * @throws {FormatError} When the folder name is not a task ID and a slug.
 */
export function projectHeader(folder, events, options) {
  const match = FOLDER.exec(folder);
  if (!match) throw new FormatError(`${folder}: a task's folder is named with its ID and a slug, such as t-0042-cancel-order`);
  const { state, problems } = replay(events, options);
  return { header: headerOf(match[1], folder, state), problems };
}

function headerOf(id, folder, state) {
  const entered = state.entered ?? {};
  return {
    id,
    title: entered.title ?? null,
    source: entered.source ?? null,
    category: entered.category ?? null,
    status: statusOf(state),
    threshold: {
      floor: state.proposal?.floor ?? null,
      rules: state.proposal?.rules ?? [],
      proposed: state.proposal?.proposed ?? null,
      reason: state.proposal?.reason ?? null,
      confirmed: state.confirmed?.threshold ?? null,
      confirmed_by: state.confirmed?.by ?? null,
      confirmed_at: state.confirmed?.at ?? null,
      reassessments: state.reassessments,
    },
    chain: state.chain,
    phase: state.phase,
    round: state.round,
    steps: state.chain.map((phase) => ({
      phase,
      state: state.steps.get(phase) ?? "pending",
      ...(ROUND_PHASES.includes(phase) ? { round: state.round } : {}),
    })),
    depends_on: entered.depends_on ?? [],
    blocked_by: state.blocked ?? [],
    declares: state.declares,
    branch: `task/${folder}`,
    suspended_for: [...state.suspended.keys()],
  };
}

/** The status of a task: the first row of the format's table that applies. */
export function statusOf(state) {
  if (state.closed) return "closed";
  if (state.abandoned) return "abandoned";
  if (state.escalated) return "escalated";
  if (state.proposalOpen || state.reassessmentOpen || state.approvalOpen) return "waiting";
  if ([...state.suspended.values()].includes("task")) return "suspended";
  if (state.blocked) return "blocked";
  if (state.phase !== null) return "active";
  return "queued";
}

/**
 * Writes a header as the content of status.md: the YAML header and a one-line summary for readers.
 *
 * @param {object} header - A header from `projectHeader`.
 * @returns {string} The file's content.
 */
export function formatStatus(header) {
  const where = header.phase ? `, in ${header.phase}, round ${header.round}` : "";
  return `---\n${stringify(header, { lineWidth: 0 })}---\n\n# ${header.id} · ${header.title ?? "untitled"}\n\nStatus: ${header.status}${where}.\n`;
}
