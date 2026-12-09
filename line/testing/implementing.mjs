import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { answer, end, request, start, store } from "../chain.mjs";
import { confirm, declare, enter, propose } from "../intake.mjs";
import { standIn } from "../platform.mjs";
import { initLine, openLine } from "../state.mjs";
import { docExample } from "./doc-examples.mjs";
import { INTEGRATION, OWNER, gitIn, makeProject, projectFiles } from "./repos.mjs";

// A task taken to its implementation, for the tests of what happens there.

export const owner = standIn(OWNER.account);
export const AS_OWNER = { role: OWNER.role };
const TASK = { title: "Cancel an order twice", source: "github#128", category: "orders", role: OWNER.role };
export const change = (from, to) => (files) => {
  assert.ok(files["filierai/line.md"].includes(from), from);
  return { ...files, "filierai/line.md": files["filierai/line.md"].replace(from, to) };
};
// The project's check runs this script for a change under src/: it is green until the change breaks it.
const CHECK = { "check.sh": "#!/bin/sh\ntest ! -f src/broken\n" };

/** A task in implementation, with its worktree. */
export function implementing(t, { files = (given) => given, threshold = "low", declares = {}, remote = false } = {}) {
  const { checkout, root, remote: bare } = makeProject(t, { remote, files: files({ ...projectFiles(), ...CHECK }) });
  chmodSync(join(checkout, "check.sh"), 0o755);
  gitIn(checkout, "add", "check.sh");
  gitIn(checkout, "commit", "--quiet", "-m", "the check runs");
  if (remote) gitIn(checkout, "push", "--quiet");
  initLine(checkout, INTEGRATION);
  const line = openLine(checkout);
  const added = addTask(line, TASK, declares, threshold);
  return { line, checkout, root, bare, ...added };
}

/** Enters a task and takes it to its implementation. */
export function addTask(line, task, declares = {}, threshold = "low") {
  const { id } = enter(line, owner, task);
  const fields = { decisions: [], canonical: [], paths: ["src/Billing/**"], size: 10, ...declares };
  declare(line, id, `---\ntask: ${id}\ndeclares: ${JSON.stringify(fields)}\n---\n`);
  const proposed = propose(line, id, threshold, threshold === "low" ? {} : { reason: "for the test" });
  if (!proposed.confirmed) confirm(line, owner, id, AS_OWNER);
  start(line, id, "specification");
  store(line, id, "spec", docExample("4. Specification criteria").replace("t-0042", id));
  // Where the treatment asks a person to approve the specification, the owner does.
  if (line.config.treatments[threshold].approvals.includes("specification")) {
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: true });
  }
  end(line, id, "specification");
  const started = start(line, id, "implementation");
  return { id, worktree: started.workspace?.path, started };
}

/** Writes files in the task's worktree and commits them. */
export function commit(worktree, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(worktree, name)), { recursive: true });
    writeFileSync(join(worktree, name), content);
  }
  gitIn(worktree, "add", "--all");
  gitIn(worktree, "commit", "--quiet", "-m", "work");
}
