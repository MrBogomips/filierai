// The commands that only read: the board and one task.

import * as views from "./board.mjs";
import { read } from "./command-helpers.mjs";
import { Refusal } from "./git.mjs";
import { openLine } from "./state.mjs";

export const board = {
  summary: "Prints the tasks on the line, grouped by where they are",
  async run({ args, cwd }) {
    read(args);
    const shown = views.board(openLine(cwd));
    return { text: views.formatBoard(shown), data: shown };
  },
};

export const show = {
  summary: "Prints one task: its steps, its threshold, its rounds and what it needs now: show <task> [--path]",
  async run({ args, cwd }) {
    const { values, positionals } = read(args, { path: { type: "boolean" } });
    const [task] = positionals;
    if (!task) throw new Refusal("show <task> [--path]");
    const shown = views.show(openLine(cwd), task);
    return { text: values.path ? shown.folder : views.formatTask(shown), data: shown };
  },
};
