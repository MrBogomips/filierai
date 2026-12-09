// The commands of the review: checks and verdict.

import { dirname, resolve } from "node:path";
import { TEXT, read, readHandedFile, recorded, withNotes } from "./command-helpers.mjs";
import * as review from "./review.mjs";
import { openLine } from "./state.mjs";

/** The lines on how a review stands after a call. */
function standing(task, result) {
  const ended = result.events.find((event) => event.type === "phase-ended");
  return [
    ...(ended ? [`review of ${task} ended ${ended.outcome}`] : []),
    ...(result.header.status === "escalated" ? [`${task} is escalated: a person restarts it or abandons it`] : []),
    recorded(result),
  ];
}

export const checks = {
  summary: "Runs the checks the map selects for a task's diff, and gives the tool's verdicts in a review: checks <task>",
  async run({ args, cwd }) {
    const [task] = read(args).positionals;
    const result = review.checks(openLine(cwd), task);
    const verdicts = result.events.filter((event) => event.type === "review-verdict");
    const lines = [
      ...verdicts.map((event) => `${event.data.reviewer}: ${event.outcome}${event.reason ? `\n${event.reason}` : ""}`),
      ...result.domain.map((reviewer) => `domain reviewer to start: ${reviewer.agent} (${reviewer.id})`),
      ...standing(task, result),
    ];
    return { text: withNotes(lines, result.notes), data: result };
  },
};

export const verdict = {
  summary: "Records a reviewer's verdict, with its evidence: verdict <task> <verdict file> [--role <role>]",
  async run({ args, cwd, platform }) {
    const { values, positionals } = read(args, { role: TEXT });
    const [task, file] = positionals;
    const text = readHandedFile(cwd, file, "name the task and the verdict file: verdict <task> <verdict file>");
    const result = review.verdict(openLine(cwd), platform, task, text, { dir: dirname(resolve(cwd, file)), role: values.role });
    return { text: withNotes([`${result.reviewer}: ${result.outcome}`, ...standing(task, result)], result.notes), data: result };
  },
};
