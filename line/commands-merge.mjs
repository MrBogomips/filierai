// The command of the merge phase.

import { read, recorded, withNotes } from "./command-helpers.mjs";
import * as queue from "./merge.mjs";
import { openLine } from "./state.mjs";

export const merge = {
  summary: "Takes a task in the merge phase one step further; run it again until the task leaves the phase: merge <task>",
  async run({ args, cwd, platform }) {
    const [task] = read(args).positionals;
    const result = queue.merge(openLine(cwd), platform, task);
    const of = (type) => result.events.find((event) => event.type === type);
    const lines = [
      ...(result.pullRequest ? [`pull request: ${result.pullRequest.url}`] : []),
      ...(result.cleaned ? [`${task} is closed: what it left in the checkout is removed`] : []),
      ...(of("approval") ? [`approved by ${of("approval").actor}`] : []),
      ...(of("merge-conflict") ? [`${task} did not merge: ${of("merge-conflict").reason}`] : []),
      ...(of("escalated") ? [`${task} is escalated: ${of("escalated").reason}`] : []),
      ...(result.merged ? [`${task} is merged as ${result.merged}, and closed`] : []),
      ...(result.waits ? [`${task} waits for ${result.waits}`] : []),
      recorded(result),
    ];
    return { text: withNotes(lines, result.notes), data: result, failed: result.failed === true };
  },
};
