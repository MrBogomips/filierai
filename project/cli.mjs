// Entry of the commands that read a project's `filierai/` folder: `filierai project <command>`. Each command returns
// a text for a person, the same result as data for `--json`, and whether it failed.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readFrontMatter } from "../line/front-matter.mjs";
import { compareMaps, mapShapeProblem, runChecks, selectChecks } from "./checks.mjs";
import { FOLDER, readFolder } from "./folder.mjs";
import { gatherFrictions, readCommits, readTrailers } from "./frictions.mjs";
import { listInstalled, listSessionDirs, readDeclarations, retiredNodes, SUITE_PLUGINS } from "./plugins.mjs";
import { applicableInstalls, compareSource, describePin, preferEnabled, readProjectSources } from "./sources.mjs";
import { coverage, readTaxonomy } from "./taxonomy.mjs";
import { readTraces, TRACE_VARIABLE } from "./traces.mjs";
import { validateFolder } from "./validate.mjs";

export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2 });

const GROUP = "project";
const USAGE = `usage: filierai ${GROUP} <command> [--json] [options]`;

/** An error the person can fix, reported as a refusal and not as a crash. */
function refuse(message) {
  const error = new Error(message);
  error.expected = true;
  return error;
}

export const COMMANDS = Object.freeze({
  check: {
    summary: "validate the filierai/ folder: fields, values, references, roles, budgets [--root <dir>]",
    run: commandCheck,
  },
  coverage: {
    summary: "show how far the interview reached each node of the taxonomy [--root <dir>]",
    run: commandCoverage,
  },
  checks: {
    summary: "select the checks a change needs, and run the computational ones with --run [--base <rev>] [--approved <map>]",
    run: commandChecks,
  },
  plugins: {
    summary: "read the declarations of the suite's installed domain plugins [--from <plugin list JSON>]",
    run: commandPlugins,
  },
  traces: {
    summary: "sum the runs the suite's plugins traced in HARNESS_TRACE_DIR, by plugin, skill and script [--dir <dir>]",
    run: commandTraces,
  },
  frictions: {
    summary: "gather the frictions recorded in commits [--range <range>], or check one --message-file <file>",
    run: commandFrictions,
  },
});

/**
 * Runs a command.
 *
 * @param {string[]} argv - The arguments after the executable's name, starting with the group.
 * @param {{ stdout: (text: string) => void, stderr: (text: string) => void }} io - Where the output goes.
 * @returns {Promise<number>} The exit status: 0 done, 1 the command failed or refused, 2 the call was malformed.
 */
export async function run(argv, io) {
  const [group, name, ...rest] = argv;
  if (group !== GROUP) return usageError(io, group === undefined ? null : `unknown group "${group}"`);
  if (name === undefined) return usageError(io, null);
  if (name === "--help") {
    io.stdout(`${USAGE}\n\n${listCommands()}`);
    return EXIT.ok;
  }
  if (!Object.hasOwn(COMMANDS, name)) return usageError(io, `unknown command "${name}"`);

  let options;
  try {
    options = parseOptions(rest);
  } catch (error) {
    return usageError(io, error.message);
  }
  try {
    const result = await COMMANDS[name].run(options);
    io.stdout(options.json ? `${JSON.stringify(result.data)}\n` : `${result.text}\n`);
    return result.failed ? EXIT.failed : EXIT.ok;
  } catch (error) {
    if (!error?.expected) throw error;
    if (options.json) io.stdout(`${JSON.stringify({ error: error.message })}\n`);
    else io.stderr(`filierai ${GROUP} ${name}: ${error.message}\n`);
    return EXIT.failed;
  }
}

const VALUED = new Set(["--root", "--base", "--range", "--message-file", "--from", "--approved", "--dir"]);
const FLAGS = new Set(["--json", "--run"]);

function parseOptions(args) {
  const options = { json: false, run: false, root: process.cwd() };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (FLAGS.has(arg)) options[arg.slice(2)] = true;
    else if (VALUED.has(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      options[camel(arg.slice(2))] = value;
      i += 1;
    } else throw new Error(`unknown option "${arg}"`);
  }
  options.root = resolve(options.root);
  return options;
}

async function commandCheck({ root }) {
  const findings = validateFolder(readFolder(root), readTaxonomy(), {
    changedSince: (c, p) => changedSince(root, c, p),
    reachable: (c) => reachable(root, c),
  });
  const errors = findings.filter((finding) => finding.level === "error");
  const signals = findings.filter((finding) => finding.level === "signal");
  const lines = [
    ...errors.map((finding) => `ERROR   ${finding.file}: ${finding.message}`),
    ...signals.map((finding) => `SIGNAL  ${finding.file}: ${finding.message}`),
    `FilierAI check: ${errors.length === 0 ? "passed" : "failed"} (${errors.length} errors, ${signals.length} signals)`,
  ];
  return { text: lines.join("\n"), data: { passed: errors.length === 0, findings }, failed: errors.length > 0 };
}

async function commandCoverage({ root }) {
  const folder = readFolder(root);
  if (!folder.present) throw refuse("the project has no filierai/ folder");
  const taxonomy = readTaxonomy();
  // Sessions are read in date order, so a later answer to the same node replaces an earlier one.
  const answers = folder.interviews.map((entry) => entry.header);
  const rows = coverage(taxonomy.nodes, answers);
  const counts = {};
  for (const row of rows) counts[row.state] = (counts[row.state] ?? 0) + 1;
  const width = Math.max(...rows.map((row) => row.node.length));
  const lines = rows.map((row) => `${row.node.padEnd(width)}  ${row.state}${row.by ? ` (by ${row.by})` : ""}`);
  const summary = Object.entries(counts).map(([state, count]) => `${count} ${state}`).join(", ");
  lines.push(`Taxonomy ${taxonomy.version}: ${summary}`);
  return { text: lines.join("\n"), data: { taxonomy: taxonomy.version, counts, nodes: rows }, failed: false };
}

async function commandChecks({ root, base, run: execute, approved }) {
  const folder = readFolder(root);
  if (!folder.checks) throw refuse("the project has no filierai/checks.md");
  const since = base ?? "HEAD";
  const paths = changedPaths(root, since);
  const problem = mapShapeProblem(folder.checks.header);
  if (problem) throw refuse(`filierai/checks.md: ${problem}; run "filierai project check"`);
  // A base map that cannot be read trusts nothing: every check of the change waits for a person to read it.
  const read = baseChecksMap(root, since);
  const baseMap = read && !mapShapeProblem(read) ? read : null;
  const map = mapId(root, since);
  const isApproved = approved !== undefined && approved === map;
  const comparison = compareMaps(baseMap, folder.checks.header);
  const compared = isApproved ? readByAPerson(comparison, folder.checks.header) : comparison;
  const selection = selectChecks(compared.map, paths, folder.decisions.map((entry) => entry.header));
  const trusted = selection.computational.filter((check) => compared.trusted.includes(check.id));
  const ran = execute ? runChecks(trusted, root) : [];
  const unread = execute
    ? selection.computational
        .filter((check) => !compared.trusted.includes(check.id))
        .map((check) => ({ id: check.id, runs: check.runs, outcome: "not-run", status: null,
          output: "added by the change: run it after a person has read it" }))
    : [];
  const results = [...ran, ...unread];
  const deviation = compared.changed.length + compared.removed.length > 0;
  const failed = deviation || results.some((result) => result.outcome !== "passed");
  const lines = [`${paths.length} paths changed since ${since}.`];
  if (isApproved) lines.push(`A person read this checks map (${map}): its checks run as the change wrote them.`);
  else if (approved !== undefined) lines.push(`The checks map changed since a person read it (${approved}): it is ${map} now.`);
  for (const check of selection.computational) {
    const result = results.find((item) => item.id === check.id);
    lines.push(`${(result?.outcome ?? "selected").toUpperCase().padEnd(8)} ${check.id}: ${check.runs}`);
  }
  for (const reviewer of selection.reviewers) lines.push(`REVIEWER ${reviewer.id}: ${reviewer.agent}`);
  for (const area of selection.structural) {
    const covered = area.decisions.length ? `covered by ${area.decisions.join(", ")}` : "no decision covers it";
    lines.push(`STRUCTURAL ${area.category}: ${area.paths.length} paths, ${covered}`);
  }
  const details = differences(baseMap, folder.checks.header, compared);
  for (const check of details.added) lines.push(`ADDED ${check.id}: the change adds this check: ${summarize(check)}`);
  for (const { id, before, after } of details.changed) {
    lines.push(`CHANGED ${id}: the change rewrites this check; the base's version ran\n  before: ${summarize(before)}\n  after:  ${summarize(after)}`);
  }
  for (const check of details.removed) lines.push(`REMOVED ${check.id}: the change removes this check; the base's version ran: ${summarize(check)}`);
  if (selection.computational.length + selection.reviewers.length === 0) lines.push("No check selected.");
  const { added, changed, removed } = compared;
  const data = { base: since, paths, ...selection, results, added, changed, removed, map, approved: isApproved, details };
  return { text: lines.join("\n"), data, failed };
}

// What identifies a checks map a person read: the Git object IDs of the file as the change holds it and as the
// base holds it, since the person read the differences between the two. `none` for a base without the file.
function mapId(root, base) {
  const change = git(root, ["hash-object", "--", `${FOLDER}/checks.md`]).trim();
  const rev = git(root, ["merge-base", base, "HEAD"]).trim();
  const atBase = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${rev}:./${FOLDER}/checks.md`], { cwd: root, encoding: "utf8" });
  return `${change}/${atBase.status === 0 ? atBase.stdout.trim() : "none"}`;
}

// A map a person read: its checks run as the change wrote them. Its structural categories stay as the comparison
// left them, because the person was asked about the checks only.
function readByAPerson(compared, change) {
  const checks = change.checks ?? [];
  return { map: { ...compared.map, checks }, trusted: checks.map((check) => check.id), added: [], changed: [], removed: [] };
}

// The checks the change added, rewrote or removed, whole, for the person who reads them.
function differences(base, change, compared) {
  const byId = (map) => new Map((map?.checks ?? []).map((check) => [check.id, check]));
  const before = byId(base);
  const after = byId(change);
  return {
    added: compared.added.map((id) => after.get(id)),
    changed: compared.changed.map((id) => ({ id, before: before.get(id), after: after.get(id) })),
    removed: compared.removed.map((id) => before.get(id)),
  };
}

const summarize = (check) => `runs ${JSON.stringify(check.runs)} when touching ${JSON.stringify(check.when_touching ?? [])}`;

// The checks map at the merge base of the change, or null when the base has none.
function baseChecksMap(root, base) {
  const rev = git(root, ["merge-base", base, "HEAD"]).trim();
  const shown = spawnSync("git", ["show", `${rev}:./${FOLDER}/checks.md`], { cwd: root, encoding: "utf8" });
  if (shown.status !== 0) return null;
  try {
    return readFrontMatter(shown.stdout).header;
  } catch (error) {
    if (!error?.expected) throw error;
    return null;
  }
}

async function commandPlugins({ root, from }) {
  let plugins;
  let listError = null;
  // Whether the installed plugins could be listed: when not, a plugin shown as not installed may well be.
  let listed = true;
  if (from) {
    try {
      plugins = JSON.parse(readFileSync(from, "utf8"));
    } catch (error) {
      throw refuse(`cannot read the plugin list ${from}: ${error.message}`);
    }
  } else {
    const installed = listInstalled();
    listed = installed.error === null;
    const session = listSessionDirs();
    plugins = [...session.plugins, ...installed.plugins];
    const unseen = session.error
      ? `${session.error}: plugins loaded with --plugin-dir are not seen; list them with --from <file>`
      : null;
    listError = [installed.error, unseen].filter(Boolean).join("; ") || null;
  }
  const sources = readProjectSources(root, SUITE_PLUGINS);
  // The folders the session loads keep their precedence; among the installs, the project's own come first.
  const isFolder = (plugin) => String(plugin.id).endsWith("@plugin-dir");
  const applicable = [
    ...plugins.filter(isFolder),
    ...preferEnabled(applicableInstalls(plugins.filter((plugin) => !isFolder(plugin)), root), sources.enabled),
  ];
  const { nodes } = readTaxonomy();
  const declarations = readDeclarations(applicable).map((d) => ({
    ...d,
    retired: retiredNodes(d, nodes),
    project: compareSource(sources.enabled.find((entry) => entry.name === d.name),
      applicable.filter((plugin) => String(plugin.id).split("@")[0] === d.name)),
  }));
  const sourceWarnings = declarations.map(sourceWarning).filter(Boolean);
  const lines = declarations.flatMap((d) => {
    const versions = d.contract ? ` contract ${d.contract}, principles ${d.principles}, taxonomy ${d.taxonomy}` : "";
    return [`${d.name.padEnd(10)} ${(d.version ?? "-").padEnd(8)} ${d.status}${versions}`, ...d.retired.map(retiredLine(d.name))];
  });
  const warnings = [listError, ...sources.problems, ...declarations.map((d) => d.warning), ...sourceWarnings].filter(Boolean);
  lines.push(...warnings.map((warning) => `WARNING ${warning}`));
  return {
    text: lines.join("\n"),
    data: { plugins: declarations, warnings, listed, sourceProblems: sources.problems },
    failed: false,
  };
}

// A retired node a plugin still declares, and the node its method counts for.
function retiredLine(plugin) {
  return ({ skill, node, replaced_by: to }) =>
    `  ${plugin}:${skill} declares ${node}, retired: ${to ? `read as ${to}` : "not read, the node has no replacement"}`;
}

// What the project enables, against what is installed: nothing when they agree.
function sourceWarning({ name, project }) {
  if (!project || project.state === "installed") return null;
  const pin = describePin(project.pin);
  const wanted = `${project.id}${pin ? ` (pinned at ${pin})` : ""}`;
  const elsewhere = project.installed.map((i) => `${i.marketplace}${i.version ? ` ${i.version}` : ""}`).join(", ");
  switch (project.state) {
    case "not-installed":
      return `${name}: the project enables ${wanted}, which is not installed`;
    case "other-source":
      return `${name}: the project enables ${wanted}, which is not installed; installed from ${elsewhere} instead`;
    case "other-version":
      return `${name}: installed from ${project.marketplace} at ${project.installed[0].version}, the project pins ${pin}`;
    default:
      return `${name}: ${project.id} is installed but not enabled`;
  }
}

async function commandFrictions({ root, range, messageFile }) {
  if (messageFile) {
    const { frictions, problems } = readTrailers(readFileSync(messageFile, "utf8"));
    const text = problems.length
      ? problems.map((problem) => `ERROR   ${problem}`).join("\n")
      : frictions.length > 0
        ? frictions.map(({ divergence, cause }) => `Friction: ${divergence} (${cause})`).join("\n")
        : "No friction in this message.";
    return { text, data: { frictions, problems }, failed: problems.length > 0 };
  }
  const result = gatherFrictions(readCommits(root, range ?? "HEAD"));
  const lines = result.byEntry.map((entry) => {
    const causes = Object.entries(entry.causes).map(([cause, n]) => `${cause} ${n}`).join(", ");
    return `${String(entry.count).padStart(3)}  ${entry.entry}  (${causes})`;
  });
  for (const bad of result.malformed) lines.push(`MALFORMED ${bad.hash.slice(0, 7)}: ${bad.problems.join("; ")}`);
  if (lines.length === 0) lines.push("No frictions recorded in this range.");
  return { text: lines.join("\n"), data: result, failed: false };
}

// The paths a change touches, from the project root: committed since the merge base with `base`, uncommitted, and
// untracked.
function changedPaths(root, base) {
  const diff = git(root, ["diff", "--name-only", "--relative", "--merge-base", base]);
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard"]);
  return [...new Set([...lines(diff), ...lines(untracked)])].sort();
}

// Whether a commit is in the history of HEAD; null when git cannot tell.
function reachable(root, commit) {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", commit, "HEAD"], { cwd: root });
  if (result.status === 0) return true;
  return result.status === 1 ? false : null;
}

function changedSince(root, commit, path) {
  const known = spawnSync("git", ["cat-file", "-e", `${commit}^{commit}`], { cwd: root });
  if (known.status !== 0) return null;
  const diff = spawnSync("git", ["diff", "--quiet", commit, "--", path], { cwd: root });
  if (diff.status === 0) return false;
  return diff.status === 1 ? true : null;
}

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw refuse(`git ${args.join(" ")}: ${result.stderr.trim() || "failed"}`);
  return result.stdout;
}

function lines(text) {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

function camel(name) {
  return name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

async function commandTraces({ dir = process.env[TRACE_VARIABLE] }) {
  if (!dir) throw refuse(`${TRACE_VARIABLE} is not set: the setup sets it in the project's .claude/settings.local.json, or give --dir`);
  let traces;
  try {
    traces = readTraces(dir);
  } catch (error) {
    throw refuse(error.message);
  }
  const lines = traces.rows.map((row) => {
    const what = [row.skill, row.script].filter(Boolean).join(" ");
    const time = `${(row.duration_ms / 1000).toFixed(1)}s`;
    return `${row.plugin} ${what}: ${row.runs} runs, ${row.ok} ok, ${row.failed} failed, ${row.not_run} not run, ${time}, last ${row.last}`;
  });
  lines.push(...traces.malformed.map((m) => `MALFORMED ${m.file}:${m.line}: ${m.problem}`));
  const files = traces.files.length;
  lines.push(`Traces: ${traces.events} events in ${files} files of ${dir}${traces.malformed.length ? `, ${traces.malformed.length} lines not read` : ""}`);
  return { text: lines.join("\n"), data: traces, failed: false };
}

function usageError(io, problem) {
  const head = problem ? [`filierai: ${problem}`, USAGE] : [USAGE];
  io.stderr(`${head.join("\n")}\n\n${listCommands()}`);
  return EXIT.usage;
}

function listCommands() {
  const names = Object.keys(COMMANDS).sort();
  const width = Math.max(...names.map((name) => name.length));
  return `Commands:\n${names.map((name) => `  ${name.padEnd(width)}  ${COMMANDS[name].summary}\n`).join("")}`;
}
