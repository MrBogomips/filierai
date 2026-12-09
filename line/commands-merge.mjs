// The command of the merge phase.

import { read, recorded, withNotes } from "./command-helpers.mjs";
import * as queue from "./merge.mjs";
import { openLine } from "./state.mjs";

export const merge = {
  summary: "Takes a task in the merge phase one step further; run it again until the task leaves the phase: merge <task>",
  async run({ args, cwd, platform }) {
    const [task] = read(args).positionals;
    const result = queue.merge(openLine(cwd), platform, task);
    const approved = result.events.find((event) => event.type === "approval");
    const lines = [
      `pull request: ${result.pullRequest.url}`,
      ...(approved ? [`approved by ${approved.actor}`] : []),
      ...(result.waits ? [`${task} waits for ${result.waits}`] : []),
      recorded(result),
    ];
    return { text: withNotes(lines, result.notes), data: result };
  },
};
