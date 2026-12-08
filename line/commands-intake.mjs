// The commands of intake: enter, declare, propose, confirm. Each reads its arguments, calls intake.mjs and says
// what was recorded.

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Refusal } from "./git.mjs";
import * as intake from "./intake.mjs";
import { openLine } from "./state.mjs";

/** Reads a command's options and positional arguments; an unknown option is a refusal, not a crash. */
export function read(args, options = {}) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new Refusal(error.message);
  }
}

const TEXT = { type: "string" };
const recorded = (result) => `recorded ${result.events.map((event) => event.type).join(", ")} (state ${result.commit})`;
const text = (lines, notes) => [...lines, ...notes.map((note) => `note: ${note}`)].join("\n");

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
    if (!file) throw new Refusal("name the plan file: declare <task> <plan file>");
    const path = resolve(cwd, file);
    if (!existsSync(path) || !statSync(path).isFile()) throw new Refusal(`there is no file ${file}`);
    const result = intake.declare(openLine(cwd), task, readFileSync(path, "utf8"));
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
