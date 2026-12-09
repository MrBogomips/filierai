// A task taken to the merge phase, for the tests of the pull request and of the merge queue.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { end, start } from "../chain.mjs";
import { standIn } from "../platform.mjs";
import { checks, verdict } from "../review.mjs";
import { commit, implementing } from "./implementing.mjs";
import { OWNER } from "./repos.mjs";

export const BRANCH = "task/t-0001-cancel-an-order-twice";

/** A task whose implementation ended on one commit, with the platform that got its branch. */
export function implemented(t, options = {}) {
  const { account = OWNER.account, ...rest } = options;
  const made = implementing(t, { remote: true, ...rest });
  const platform = standIn(account, { repo: made.bare });
  commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n" });
  const ended = end(made.line, made.id, "implementation", { platform });
  return { ...made, platform, ended };
}

/** The same task, taken through its review to the start of the merge phase. */
export function merging(t, options) {
  const made = implemented(t, options);
  const { line, id, platform } = made;
  start(line, id, "review");
  checks(line, id);
  const { dir, file } = passedVerdict(t, id);
  verdict(line, platform, id, file, { dir });
  start(line, id, "merge");
  return made;
}


/** A verdict file of the independent reviewer with every criterion satisfied, and the folder of its proofs. */
export function passedVerdict(t, id) {
  const dir = mkdtempSync(join(tmpdir(), "filierai-verdict-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const criteria = ["ac-1", "ac-2", "ac-3"].map((criterion) => {
    writeFileSync(join(dir, `${criterion}.txt`), "proof\n");
    return { id: criterion, verdict: "satisfied", evidence: `${criterion}.txt` };
  });
  return { dir, file: `---\n${JSON.stringify({ task: id, reviewer: "independent", findings: 0, criteria })}\n---\n` };
}
