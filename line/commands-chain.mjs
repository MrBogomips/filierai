// The commands of the chain: next, start, end, store, request, answer, abandon, restart. Each reads its
// arguments, calls chain.mjs and says what was recorded.

import * as chain from "./chain.mjs";
import { FLAG, TEXT, read, readHandedFile, recorded, withNotes } from "./command-helpers.mjs";
import { exitGate } from "./gates.mjs";
import { Refusal } from "./git.mjs";
import { openLine } from "./state.mjs";

const PERSON = { role: TEXT, reason: TEXT };

export const next = {
  summary: "Says what a task needs now: next <task>",
  async run({ args, cwd }) {
    const [task] = read(args).positionals;
    const result = chain.next(openLine(cwd), task);
    const who = { nobody: "nothing to do", person: "waits for a person", supervisor: "next" }[result.waits_for];
    const lines = [`${result.id} is ${result.status}`, `${who}: ${result.action}`, ...(result.command ? [`command: filierai line ${result.command}`] : []), ...(result.station && result.waits_for === "supervisor" ? [`station: ${result.station}, on ${result.model}`] : [])];
    return { text: lines.join("\n"), data: result };
  },
};

export const start = {
  summary: "Starts a task's next phase, or records what holds it: start <task> [<phase>]",
  async run({ args, cwd }) {
    const [task, phase] = read(args).positionals;
    const result = chain.start(openLine(cwd), task, phase);
    const line = result.started
      ? `${task} is in ${result.header.phase}, round ${result.header.round}`
      : `${task} is held (${result.held.cause}): ${result.held.reason}`;
    const lines = [
      result.workspace?.created && !result.started ? `put back the worktree of ${task}` : line,
      ...(result.workspace ? [`worktree: ${result.workspace.path} (branch ${result.workspace.branch})`] : []),
      recorded(result),
    ];
    return { text: withNotes(lines, result.notes), data: result };
  },
};

export const end = {
  summary: "Ends a task's running phase; an implementation through its gate: end <task> <phase> [--spec-change --reason <text>]",
  async run({ args, cwd, platform }) {
    const { values, positionals } = read(args, { "spec-change": FLAG, reason: TEXT });
    const [task, phase] = positionals;
    const result = chain.end(openLine(cwd), task, phase, { specChange: values["spec-change"] === true, reason: values.reason, platform });
    const ended = result.events.findLast((event) => event.type === "phase-ended");
    const lines = [
      ...(result.gate ? [gateLine(task, result.gate)] : []),
      ...(result.waits === "checks" ? [checksLine(task, result.gate.change)] : []),
      ...(result.waits && result.waits !== "checks" ? [`the diff of ${task} is beyond the task: a person answers with answer ${task} ${result.waits}`] : []),
      ...(ended ? [`${phase} of ${task} ended ${ended.outcome}`] : []),
      ...(result.pullRequest ? [`pull request: ${result.pullRequest.url}`] : []),
      ...(result.header.status === "escalated" ? [`${task} is escalated: a person restarts it or abandons it`] : []),
      recorded(result),
    ];
    return { text: withNotes(lines, result.notes), data: result, failed: result.gate?.outcome === "held" };
  },
};

// What a person reads before answering: each check the task adds, rewrites or removes, whole.
function checksLine(task, change) {
  const show = (check) => `runs ${JSON.stringify(check?.runs)} when touching ${JSON.stringify(check?.when_touching ?? [])}`;
  const { added = [], changed = [], removed = [] } = change.details ?? {};
  return [
    `${task} changes the checks map: a person reads these checks, then answers with answer ${task} checks`,
    ...added.map((check) => `  ADDED ${check.id}: ${show(check)}`),
    ...changed.map(({ id, before, after }) => `  CHANGED ${id}: ${show(before)}\n    now ${show(after)}`),
    ...removed.map((check) => `  REMOVED ${check.id}: ${show(check)}`),
  ].join("\n");
}

const gateLine = (task, gate) =>
  gate.outcome === "waits"
    ? `the gate of ${task} waits: the task changes checks of the map that no person has read (${[...gate.change.added, ...gate.change.changed, ...gate.change.removed].join(", ")}); end asks a person to read them`
    : gate.outcome === "passed"
    ? `the gate of ${task} passed (attempt ${gate.attempt})`
    : `the gate of ${task} holds (attempt ${gate.attempt}, hold ${gate.holds}):\n${gate.reason}`;

export const gate = {
  summary: "Runs the gate at the end of a task's implementation: gate <task> implementation-exit [--hook]",
  async run({ args, cwd }) {
    const { values, positionals } = read(args, { hook: FLAG });
    const [task, name] = positionals;
    if (name !== "implementation-exit") throw new Refusal(`"${name ?? ""}" is not a gate to run by hand: gate <task> implementation-exit`);
    const result = exitGate(openLine(cwd), task, { actor: values.hook ? "hook" : "tool" });
    return { text: withNotes([gateLine(task, result.gate), recorded(result)], result.notes), data: result, failed: result.gate.outcome === "held" };
  },
};

export const store = {
  summary: "Stores a task's specification after validating its criteria: store <task> spec <file>",
  async run({ args, cwd }) {
    const [task, kind, file] = read(args).positionals;
    const text = readHandedFile(cwd, file, "name what to store and its file: store <task> spec <file>");
    const result = chain.store(openLine(cwd), task, kind, text);
    const line = result.commit ? `stored the specification of ${task}, ${result.criteria} criteria (state ${result.commit})` : `the specification of ${task} is already stored`;
    return { text: withNotes([line], result.notes), data: result };
  },
};

export const request = {
  summary: "Asks a person to approve a task's running phase: request <task> phase",
  async run({ args, cwd }) {
    const [task, subject] = read(args).positionals;
    const result = chain.request(openLine(cwd), task, subject);
    return { text: withNotes([`${task} waits for a person to approve its ${result.header.phase}`, recorded(result)], result.notes), data: result };
  },
};

export const answer = {
  summary: "Records a person's answer: answer <task> phase|raise|declarations|checks|pull-request --approve|--reject --role <role> [--reason <text>]",
  async run({ args, cwd, platform }) {
    const { values, positionals } = read(args, { ...PERSON, approve: FLAG, reject: FLAG });
    const [task, subject] = positionals;
    if (values.approve && values.reject) throw new Refusal("an answer is --approve or --reject, not both");
    const approve = values.approve ? true : values.reject ? false : undefined;
    const result = chain.answer(openLine(cwd), platform, task, subject, { approve, role: values.role, reason: values.reason });
    const line = `${{ raise: "the raise", declarations: "what the diff touches beyond the declarations", checks: "the checks the task changes", "pull-request": "the pull request" }[subject] ?? "the phase"} of ${task} is ${approve ? "approved" : "rejected"}; the task is ${result.header.status}`;
    return { text: withNotes([line, recorded(result)], result.notes), data: result };
  },
};

export const abandon = {
  summary: "Takes a task off the line, as a person: abandon <task> --role <role> --reason <text>",
  async run({ args, cwd, platform }) {
    const { values, positionals } = read(args, PERSON);
    const [task] = positionals;
    const result = chain.abandon(openLine(cwd), platform, task, values);
    return { text: withNotes([`${task} is abandoned`, recorded(result)], result.notes), data: result };
  },
};

export const restart = {
  summary: "Restarts an escalated task, as a person: restart <task> <phase> --role <role> --reason <text> [--new-round]",
  async run({ args, cwd, platform }) {
    const { values, positionals } = read(args, { ...PERSON, "new-round": FLAG });
    const [task, phase] = positionals;
    const result = chain.restart(openLine(cwd), platform, task, phase, { role: values.role, reason: values.reason, newRound: values["new-round"] === true });
    return { text: withNotes([`${task} is in ${result.header.phase}, round ${result.header.round}`, recorded(result)], result.notes), data: result };
  },
};
