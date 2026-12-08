// The commands of intake: enter, declare, propose, confirm. Each reads its arguments, calls intake.mjs and says
// what was recorded.

import { TEXT, read, readHandedFile, recorded, withNotes as text } from "./command-helpers.mjs";
import * as intake from "./intake.mjs";
import { openLine } from "./state.mjs";

export const enter = {
  summary: "Enters a task: enter --title <title> --source <source> --category <area> --role <role> [--depends-on <task>]...",
  async run({ args, cwd, platform }) {
    const { values } = read(args, { title: TEXT, source: TEXT, category: TEXT, role: TEXT, "depends-on": { type: "string", multiple: true } });
    const result = intake.enter(openLine(cwd), platform, { ...values, dependsOn: values["depends-on"] ?? [] });
    return { text: text([`entered ${result.id}: ${result.header.title}`, recorded(result)], result.notes), data: result };
  },
};

export const declare = {
  summary: "Stores a task's plan and records what it declares: declare <task> <plan file>",
  async run({ args, cwd }) {
    const { positionals } = read(args);
    const [task, file] = positionals;
    const plan = readHandedFile(cwd, file, "name the plan file: declare <task> <plan file>");
    const result = intake.declare(openLine(cwd), task, plan);
    const raise = result.events.find((event) => event.type === "reassessment-proposed");
    const lines = [recorded(result), ...(raise ? [`the declarations raise the floor to ${raise.data.to}: a person answers the proposed raise`] : [])];
    return { text: text(lines, result.notes), data: result };
  },
};

export const propose = {
  summary: "Proposes a task's threshold, with the floor the tool computes: propose <task> <threshold> [--reason <text>]",
  async run({ args, cwd }) {
    const { values, positionals } = read(args, { reason: TEXT });
    const [task, threshold] = positionals;
    const result = intake.propose(openLine(cwd), task, threshold, { reason: values.reason });
    const { floor, rules } = result.header.threshold;
    const lines = [
      `the floor of ${task} is ${floor}${rules.length > 0 ? ` (${rules.join(", ")})` : ""}`,
      result.confirmed ? `the tool confirmed ${threshold}: the chain is ${result.header.chain.join(", ")}` : `${threshold} waits for a person to confirm it`,
      recorded(result),
    ];
    return { text: text(lines, result.notes), data: result };
  },
};

export const confirm = {
  summary: "Confirms a task's threshold, as a person: confirm <task> [<threshold>] --role <role> [--reason <text>]",
  async run({ args, cwd, platform }) {
    const { values, positionals } = read(args, { role: TEXT, reason: TEXT });
    const [task, threshold] = positionals;
    const result = intake.confirm(openLine(cwd), platform, task, { threshold, role: values.role, reason: values.reason });
    const lines = [`${task} is confirmed at ${result.header.threshold.confirmed}: the chain is ${result.header.chain.join(", ")}`, recorded(result)];
    return { text: text(lines, result.notes), data: result };
  },
};
