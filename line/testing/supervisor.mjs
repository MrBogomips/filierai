// A scripted supervisor: it moves a task as the real one does, by asking the tool what comes next and running
// the command it names, with a script in place of the stations and of the person. No agent, no network.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { run } from "../cli.mjs";
import { docExample } from "./doc-examples.mjs";
import { OWNER, gitIn } from "./repos.mjs";

const MAX_STEPS = 80;

/**
 * Runs commands of the tool in a checkout, as JSON.
 *
 * @returns {(...args: string[]) => Promise<{ code: number, data: any }>}
 */
export function cliIn(cwd, platform) {
  return async (...args) => {
    const out = [];
    const code = await run(["line", ...args, "--json"], { stdout: (text) => out.push(text), stderr: (text) => out.push(text), cwd, platform });
    const text = out.join("");
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { text };
    }
    return { code, data };
  };
}

/** The plan a station hands over, as a file. */
export function planFile(dir, id, declares) {
  const fields = { decisions: [], canonical: [], size: 10, ...declares };
  return write(dir, `${id}-plan.md`, `---\ntask: ${id}\ndeclares: ${JSON.stringify(fields)}\n---\n\nThe plan.\n`);
}

/** The specification of the formats document, for a task. */
export function specFile(dir, id) {
  return write(dir, `${id}-spec.md`, docExample("4. Specification criteria").replace("t-0042", id));
}

/** The independent reviewer's verdict file, with the proofs beside it; `failing` names a criterion not satisfied. */
export function verdictFile(dir, id, round, failing = null) {
  const criteria = ["ac-1", "ac-2", "ac-3"].map((criterion) => {
    if (criterion === failing) return { id: criterion, verdict: "not-satisfied" };
    write(dir, `${id}-r${round}/${criterion}.txt`, "proof\n");
    return { id: criterion, verdict: "satisfied", evidence: `${criterion}.txt` };
  });
  const header = { task: id, reviewer: "independent", findings: failing ? 1 : 0, criteria };
  return write(dir, `${id}-r${round}/verdict.md`, `---\n${JSON.stringify(header)}\n---\n\n${failing ? `${failing} has no passing proof.` : "Every criterion has its proof."}\n`);
}

function write(dir, name, content) {
  const path = join(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

/** Writes files in a worktree and commits them, as the implementation station does. */
export function commitIn(worktree, files, message = "work") {
  for (const [name, content] of Object.entries(files)) write(worktree, name, content);
  gitIn(worktree, "add", "--all");
  gitIn(worktree, "commit", "--quiet", "-m", message);
}

/**
 * Moves one task until nobody has anything to do for it.
 *
 * @param {ReturnType<typeof cliIn>} cli
 * @param {string} id - The task.
 * @param {object} script - What the stations and the person do: `dir`, a folder for the files handed to the
 *   tool; `declares`, the plan's declarations; `threshold`, and `reason` when it is above the floor;
 *   `implement(worktree, round)`, which commits the work of a round; `failing(round)`, the criterion the
 *   independent reviewer finds not satisfied in a round, or null; `each()`, called after every command.
 * @returns {Promise<string[]>} The commands that were run, without the task's ID.
 */
export async function supervise(cli, id, script) {
  const ran = [];
  const role = ["--role", OWNER.role];
  const must = async (...args) => {
    const result = await cli(...args);
    if (result.code !== 0) throw new Error(`${args.join(" ")} failed: ${JSON.stringify(result.data)}`);
    ran.push(args.filter((argument) => argument !== id && !argument.startsWith(script.dir)).join(" "));
    await script.each?.();
    return result.data;
  };
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const next = (await cli("next", id)).data;
    const [command, , subject] = (next.command ?? "").split(" ");
    if (next.waits_for === "nobody" || !command) return ran;
    if (command === "declare") await must("declare", id, planFile(script.dir, id, script.declares));
    else if (command === "propose") await must("propose", id, script.threshold, ...(script.reason ? ["--reason", script.reason] : []));
    else if (command === "confirm") await must("confirm", id, ...role);
    else if (command === "start") {
      const started = await must("start", id);
      const { phase, round } = started.events.at(-1);
      if (started.events.at(-1).type !== "phase-started") return ran; // held: blocked by another task
      if (phase === "specification") await must("store", id, "spec", specFile(script.dir, id));
      if (phase === "implementation") await script.implement(started.workspace.path, round);
    } else if (command === "end") await must("end", id, subject);
    else if (command === "request") await must("request", id, "phase");
    else if (command === "answer") await must("answer", id, subject, "--approve", ...role);
    else if (command === "checks") await must("checks", id);
    else if (command === "verdict") await must("verdict", id, verdictFile(script.dir, id, next.round ?? (await cli("show", id)).data.header.round, script.failing?.((await cli("show", id)).data.header.round) ?? null));
    else if (command === "merge") await must(...(next.waits_for === "person" ? ["answer", id, "pull-request", "--approve", ...role] : ["merge", id]));
    else throw new Error(`the scripted supervisor does not know what to do with: ${JSON.stringify(next)}`);
  }
  throw new Error(`${id} did not come to rest in ${MAX_STEPS} steps: ${ran.join(" · ")}`);
}
