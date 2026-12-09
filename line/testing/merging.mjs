// A task taken to the merge phase, for the tests of the pull request and of the merge queue.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { end, start } from "../chain.mjs";
import { standIn } from "../platform.mjs";
import { checks, verdict } from "../review.mjs";
import { commit, implementing } from "./implementing.mjs";
import { OWNER, writeFiles } from "./repos.mjs";

export const BRANCH = "task/t-0001-cancel-an-order-twice";

/** A task whose implementation ended on one commit, with the platform that got its branch. */
export function implemented(t, options = {}) {
  const { account = OWNER.account, message, ...rest } = options;
  const made = implementing(t, { remote: true, ...rest });
  const platform = standIn(account, { repo: made.bare });
  commit(made.worktree, { "src/Billing/Refund.cs": "class Refund {}\n" }, message);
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
  return { dir, file: independentVerdict(dir, id) };
}

/**
 * The text of the independent reviewer's verdict file for the criteria of the formats document, after writing
 * the proofs under `dir`; `failing` names a criterion that is not satisfied.
 */
export function independentVerdict(dir, id, failing = null) {
  const criteria = ["ac-1", "ac-2", "ac-3"].map((criterion) => {
    if (criterion === failing) return { id: criterion, verdict: "not-satisfied" };
    writeFiles(dir, { [`${criterion}.txt`]: "proof\n" });
    return { id: criterion, verdict: "satisfied", evidence: `${criterion}.txt` };
  });
  const body = failing ? `${failing} has no passing proof.` : "Every criterion has its proof.";
  return `---\n${JSON.stringify({ task: id, reviewer: "independent", findings: failing ? 1 : 0, criteria })}\n---\n\n${body}\n`;
}
