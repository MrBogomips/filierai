// The commands of the tool that set the line up and look after its state. Each returns a text for a person and
// the same result as data.

import { read } from "./commands-intake.mjs";
import { initLine, openLine, stateCommit } from "./state.mjs";
import { Refusal } from "./git.mjs";
import { checkState, rebuildHeader } from "./tasks.mjs";

const withNotes = (lines, notes) => [...lines, ...notes.map((note) => `note: ${note}`)].join("\n");

export const init = {
  summary: "Sets this checkout up for the line: init <integration branch>",
  async run({ args, cwd }) {
    const [branch] = read(args).positionals;
    const result = initLine(cwd, branch);
    const lines = [
      result.created ? `created the state branch ${result.stateBranch}` : `the state branch is ${result.stateBranch}`,
      `the state worktree is ${result.worktree}`,
      `the integration branch is ${result.integration}`,
    ];
    return { text: withNotes(lines, result.notes), data: result };
  },
};

export const check = {
  summary: "Validates the configuration, the role map and every task's log and header",
  async run({ cwd }) {
    const line = openLine(cwd);
    const { tasks, problems } = checkState(line);
    if (problems.length > 0) throw new Refusal(`the line's state has problems:\n  - ${problems.join("\n  - ")}`);
    const data = { ok: true, tasks, state: stateCommit(line) };
    const count = tasks === 1 ? "1 task" : `${tasks} tasks`;
    return { text: `the configuration, the role map and ${count} are sound (state ${data.state})`, data };
  },
};

export const rebuild = {
  summary: "Rewrites a task's header from its log: rebuild <task>",
  async run({ args, cwd }) {
    const [task] = read(args).positionals;
    const result = rebuildHeader(openLine(cwd), task);
    const line = result.rebuilt ? `rebuilt the header of ${task} (state ${result.commit})` : `the header of ${task} already matches its log`;
    return { text: withNotes([line], result.notes), data: result };
  },
};
