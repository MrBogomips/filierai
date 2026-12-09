// The board and the view of one task: what the line holds, read from the logs in the state worktree. Nothing
// here writes.

import { nextStep, upcoming } from "./chain.mjs";
import { stateCommit } from "./state.mjs";
import { listTasks, readTask } from "./tasks.mjs";

const INTAKE = "intake";
// From the closest to the integration branch to the farthest: what is nearly done comes first.
const GROUPS = ["merge", "human-review", "review", "implementation", "specification", "analysis", INTAKE];
const LEFT = { closed: "closed today", abandoned: "abandoned today" };

const last = (events, type) => events.findLast((event) => event.type === type);
const sameDay = (one, other) => one.toDateString() === other.toDateString();
const firstLine = (text) => String(text ?? "").split("\n")[0];

/** Where a task is on the line: its running phase, else the one it starts next, else the intake. */
function placeOf(state) {
  if (state.phase) return state.phase;
  if (!state.confirmed) return INTAKE;
  return upcoming(state)?.phase ?? state.lastEnded?.phase ?? INTAKE;
}

/** What a task's status is about, in a few words. */
function detailOf(state, header, events) {
  if (state.proposalOpen) return "threshold proposed";
  if (state.reassessmentOpen) return "raise proposed";
  if (state.approvalOpen) return `approval of the ${state.approvalOpen}`;
  if (header.status === "escalated") return last(events, "escalated")?.data.limit ?? "";
  if (header.status === "suspended") return header.suspended_for.join(", ");
  if (header.status === "blocked") {
    const blocked = last(events, "blocked");
    return blocked?.data.by?.length > 0 ? `by ${blocked.data.by.join(", ")}` : (blocked?.data.cause ?? "");
  }
  return `round ${state.round}`;
}

/** The threshold as the board shows it: confirmed, or proposed in brackets. */
function thresholdOf(header) {
  const { confirmed, proposed } = header.threshold;
  return confirmed ?? (proposed ? `(${proposed})` : "–");
}

/**
 * The tasks on the line, grouped by where they are, and those that left it today.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {{ now?: () => Date }} [options]
 * @returns {{ state: string, integration: string, max_parallel: number, groups: { name: string, tasks: { id:
 *   string, threshold: string, status: string, detail: string, title: string }[] }[], problems: string[] }}
 *   The groups that hold a task, in the order they are shown. `problems`: tasks whose log cannot be read.
 */
export function board(line, { now = () => new Date() } = {}) {
  const today = now();
  const rows = new Map([...GROUPS, ...Object.values(LEFT)].map((name) => [name, []]));
  const problems = [];
  for (const { id, archived } of listTasks(line.work)) {
    let read;
    try {
      read = readTask(line, id);
    } catch (error) {
      if (!error?.expected && error?.name !== "FormatError") throw error;
      problems.push(`${id}: ${firstLine(error.message)}`);
      continue;
    }
    const { state, header, events } = read;
    if (archived && !(events.length > 0 && sameDay(new Date(events.at(-1).at), today))) continue;
    const group = archived ? (LEFT[header.status] ?? LEFT.closed) : placeOf(state);
    rows.get(group).push({ id, threshold: thresholdOf(header), status: header.status, detail: detailOf(state, header, events), title: header.title ?? "" });
  }
  const groups = [...rows].filter(([, tasks]) => tasks.length > 0).map(([name, tasks]) => ({ name, tasks }));
  return { state: stateCommit(line), integration: line.integration, max_parallel: line.config.max_parallel, groups, problems };
}

/** The board as text. */
export function formatBoard(shown) {
  const tasks = shown.groups.flatMap((group) => group.tasks);
  const width = (field) => Math.max(0, ...tasks.map((task) => task[field].length));
  const lines = [`line state ${shown.state} · integration branch ${shown.integration} · ${shown.max_parallel} task${shown.max_parallel === 1 ? "" : "s"} at a time`];
  if (tasks.length === 0) lines.push("", "no task on the line");
  for (const group of shown.groups) {
    lines.push("", group.name.toUpperCase());
    for (const task of group.tasks) {
      const cells = ["threshold", "status", "detail"].map((field) => task[field].padEnd(width(field)));
      lines.push(`  ${[task.id, ...cells, task.title].join("  ").trimEnd()}`);
    }
  }
  if (shown.problems.length > 0) lines.push("", "NOT READABLE", ...shown.problems.map((problem) => `  ${problem}`));
  return lines.join("\n");
}

/**
 * One task: its steps, its threshold, how its rounds went and what it needs now.
 *
 * @param {object} line
 * @param {string} id - The task, on the line or archived.
 * @returns {object} `header`; `folder`, the task's folder in the state worktree; `steps`, each with `phase`,
 *   `state` and, where they apply, `round` and `approved_by`; `failures`, the phases that failed, each with
 *   `round`, `phase` and `reason`; `next`, what the task needs now, or null when it has left the line.
 */
export function show(line, id) {
  const { task, state, header, events } = readTask(line, id);
  const approvals = events.filter((event) => event.type === "approval" && event.outcome === "approved" && event.data.subject === "phase");
  const steps = header.steps.map((step) => {
    const approval = approvals.findLast((event) => event.phase === step.phase);
    return { ...step, ...(approval && step.state !== "pending" ? { approved_by: approval.actor.replace(/^person:/, "") } : {}) };
  });
  const failures = events
    .filter((event) => event.type === "phase-ended" && event.outcome === "failed")
    .map((event) => ({ round: event.round, phase: event.phase, reason: firstLine(event.reason) }));
  return { header, folder: task.dir, steps, failures, next: task.archived ? null : nextStep(line, state, id) };
}

const when = (timestamp) => new Date(timestamp).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(",", "");

/** One task as text. */
export function formatTask({ header, steps, failures, next }) {
  const { threshold } = header;
  const floor = threshold.floor ? ` (floor ${threshold.floor}${threshold.rules.length > 0 ? `: ${threshold.rules.join(", ")}` : ""})` : "";
  const level = threshold.confirmed
    ? `${threshold.confirmed}${floor} · confirmed by ${String(threshold.confirmed_by).replace(/^person:/, "")}, ${when(threshold.confirmed_at)}`
    : threshold.proposed
      ? `${threshold.proposed} proposed${floor} · not confirmed`
      : "not proposed";
  const width = Math.max(0, ...steps.map((step) => step.phase.length));
  const lines = [
    `${header.id}  ${header.title}  ·  ${header.source} · ${header.category}`,
    `status     ${header.status}`,
    `threshold  ${level}`,
    ...(header.depends_on.length > 0 ? [`depends on ${header.depends_on.join(", ")}`] : []),
    "",
    ...steps.map((step) => {
      const notes = [step.round && step.state !== "pending" ? `round ${step.round}` : "", step.approved_by ? `approved by ${step.approved_by}` : ""].filter(Boolean);
      return `  ${step.phase.padEnd(width)}  ${step.state.padEnd(7)}  ${notes.join(" · ")}`.trimEnd();
    }),
    ...(failures.length > 0 ? ["", ...failures.map((failure) => `round ${failure.round}  ${failure.phase} failed: ${failure.reason}`)] : []),
    ...(next ? ["", `next  ${next.waits_for}: ${next.action}${next.command ? ` (${next.command})` : ""}`] : []),
  ];
  return lines.join("\n");
}
