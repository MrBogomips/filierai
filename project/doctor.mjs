// `filierai doctor`: checks that FilierAI is installed and can work in this project, and proposes the command that
// fixes each problem without running it. It imports only Node's own modules, so that it still answers when the
// plugin's dependency is missing: the commands it reuses run as child processes, and their failure is a finding.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const OUTCOME = Object.freeze({ ok: "ok", warning: "warning", error: "error", notRun: "not-run" });
export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2 });

const MARKETPLACE = "mrbogomips";
const MIN_NODE = 24;
const REQUIRED_PLUGIN = "eng-skills";
/**
 * The taxonomy versions of the contracts FilierAI follows, oldest first; the last is its own copy's. Each only adds
 * nodes to the one before: a plugin on an earlier one lacks the new nodes and declares nothing FilierAI misreads.
 */
export const COMPATIBLE_TAXONOMIES = Object.freeze(["0.6", "0.7"]);
const USAGE = "usage: filierai doctor [--json] [--root <dir>]";

/**
 * @typedef {{ status: number | null, stdout: string, stderr: string, error?: Error }} ExecResult
 * @typedef {{
 *   exec: (command: string, args: string[], options?: { cwd?: string }) => ExecResult,
 *   pluginRoot: string, root: string, home: string, nodeVersion: string, shell?: string, user?: string,
 * }} Context
 * @typedef {{ id: string, outcome: string, detail: string, remedy?: string }} Finding
 */

/**
 * Runs every check, in order: a check whose prerequisite failed is reported as not run, with the reason.
 *
 * @param {Context} ctx - Where to look and how to run commands.
 * @returns {{ checks: Finding[], summary: Record<string, number>, passed: boolean }} The findings.
 */
export function diagnose(ctx) {
  const checks = [checkNode(ctx)];
  const tool = checkTool(ctx);
  checks.push(tool, checkPath(ctx), ...checkGit(ctx), checkGh(ctx));
  const plugins = tool.outcome === OUTCOME.ok ? readPlugins(ctx) : null;
  checks.push(...checkPlugins(ctx, plugins, tool), checkHooks(ctx), checkFolder(ctx, tool));
  const summary = Object.fromEntries(Object.values(OUTCOME).map((o) => [o, checks.filter((c) => c.outcome === o).length]));
  // A check that did not run is no pass: the run passes only when every check ran and none found an error.
  return { checks, summary, passed: summary.error === 0 && summary["not-run"] === 0 };
}

function finding(id, outcome, detail, remedy) {
  return remedy && outcome !== OUTCOME.ok ? { id, outcome, detail, remedy } : { id, outcome, detail };
}

function checkNode({ nodeVersion }) {
  const major = Number(String(nodeVersion).split(".")[0]);
  if (major >= MIN_NODE) return finding("node", OUTCOME.ok, `Node ${nodeVersion}`);
  return finding("node", OUTCOME.error, `Node ${nodeVersion}; FilierAI needs Node ${MIN_NODE} or later`,
    `install Node ${MIN_NODE} or later, then start Claude Code again`);
}

// The tool starts when its `project` group loads, which is where the dependency is first imported.
function checkTool(ctx) {
  const result = filierai(ctx, ["project", "--help"]);
  if (result.status === 0) return finding("tool", OUTCOME.ok, "filierai starts, with its dependencies");
  const missing = /ERR_MODULE_NOT_FOUND|Cannot find (package|module)/.test(`${result.stderr}${result.stdout}`);
  return finding("tool", OUTCOME.error,
    missing ? "filierai does not start: a dependency is not installed" : `filierai does not start: ${firstLine(result)}`,
    `cd "${ctx.pluginRoot}" && npm ci --ignore-scripts`);
}

// Claude Code puts the plugin's bin/ folder on the command path of its own shell only. The person's shell is started
// afresh, as a login and interactive shell with a clean environment, so that it reads only the person's own files.
const SHELL_TIMEOUT_MS = 10_000;

function checkPath(ctx) {
  if (!ctx.shell) {
    return finding("path", OUTCOME.warning, "the person's shell is not known (SHELL is not set): whether filierai is on its command path is not checked");
  }
  const env = [`HOME=${ctx.home}`, `USER=${ctx.user ?? ""}`, `SHELL=${ctx.shell}`, "TERM=dumb"];
  const result = ctx.exec("env", ["-i", ...env, ctx.shell, "-ilc", "command -v filierai"], { timeout: SHELL_TIMEOUT_MS });
  if (result.error) {
    return finding("path", OUTCOME.warning, `the person's shell, ${ctx.shell}, did not answer: whether filierai is on its command path is not checked`);
  }
  // An interactive shell may print its own lines first: the path is the last line, and an absolute one.
  const found = result.status === 0 ? String(result.stdout).trim().split("\n").at(-1).trim() : "";
  if (found.startsWith("/")) return finding("path", OUTCOME.ok, `filierai is on the command path of ${ctx.shell}: ${found}`);
  const bin = join(ctx.pluginRoot, "bin", "filierai");
  return finding("path", OUTCOME.warning,
    `filierai is not on the command path of ${ctx.shell}: it runs in Claude Code's shell only, and a command given to the person fails in theirs`,
    `mkdir -p ~/.local/bin && ln -sf "${bin}" ~/.local/bin/filierai, with ~/.local/bin on the PATH of ${ctx.shell}; the link names this version's folder, so run filierai doctor again after an update of the plugin`);
}

function checkGit(ctx) {
  const version = ctx.exec("git", ["--version"]);
  if (version.status !== 0) {
    return [finding("git", OUTCOME.error, "git is not on the command path", "install git")];
  }
  const top = ctx.exec("git", ["rev-parse", "--show-toplevel"], { cwd: ctx.root });
  if (top.status !== 0) {
    return [finding("git", OUTCOME.error, `${ctx.root} is not in a git repository`, `git init "${ctx.root}"`)];
  }
  return [finding("git", OUTCOME.ok, version.stdout.trim())];
}

// Only the exit status of `gh auth status` is read: its output names the account, which the report must not carry.
function checkGh(ctx) {
  const version = ctx.exec("gh", ["--version"]);
  if (version.status !== 0) {
    return finding("gh", OUTCOME.warning, "gh is not on the command path: the skills cannot read pull requests", "install the GitHub CLI, gh");
  }
  const auth = ctx.exec("gh", ["auth", "status"]);
  if (auth.status !== 0) return finding("gh", OUTCOME.warning, "gh is not signed in", "gh auth login");
  return finding("gh", OUTCOME.ok, "gh is signed in");
}

function readPlugins(ctx) {
  const result = filierai(ctx, ["project", "plugins", "--json"]);
  try {
    return result.status === 0 ? JSON.parse(result.stdout) : { failure: firstLine(result) };
  } catch {
    return { failure: "filierai project plugins did not print JSON" };
  }
}

function checkPlugins(ctx, data, tool) {
  if (!data || data.failure) {
    const reason = data?.failure ? `filierai project plugins failed: ${data.failure}` : `not run: ${tool.id} failed`;
    return ["plugins", "contract"].map((id) => finding(id, OUTCOME.notRun, reason));
  }
  const rows = data.plugins.map((plugin) => pluginFinding(plugin, data.listed));
  const unread = Array.isArray(data.sourceProblems) && data.sourceProblems.length > 0
    ? [finding("plugin-sources", OUTCOME.notRun, `which plugins the project enables is not known: ${data.sourceProblems.join("; ")}`)]
    : [];
  return [...rows, ...unread, checkContract(ctx, data)];
}

function pluginFinding(plugin, listed) {
  const base = installFinding(plugin, listed);
  const source = plugin.project;
  if (base.outcome === OUTCOME.notRun || !source || source.state === "installed") return base;
  const issue = sourceIssue(plugin.name, source);
  const outcome = base.outcome === OUTCOME.error ? OUTCOME.error : OUTCOME.warning;
  // When nothing of the plugin is installed, the base finding adds only its consequence.
  const also = base.outcome === OUTCOME.ok ? ""
    : plugin.status === "not-installed" ? base.detail.replace(/^.*? is not installed/, "") : `; ${base.detail}`;
  return finding(base.id, outcome, issue.detail + also, source.safe ? issue.remedy : undefined);
}

// The project enables the plugin from a marketplace of its own: whether that is what is installed.
function sourceIssue(name, source) {
  const pin = describePin(source.pin);
  const wanted = `${source.id}${pin ? ` (pinned at ${pin})` : ""}`;
  const elsewhere = source.installed.map((i) => `${i.marketplace}${i.version ? ` ${i.version}` : ""}`).join(", ");
  const install = `claude plugin install ${source.id} --scope project`;
  switch (source.state) {
    case "not-installed":
      return { detail: `the project enables ${wanted}, which is not installed`, remedy: install };
    case "other-source":
      return { detail: `the project enables ${wanted}, which is not installed; ${name} is installed from ${elsewhere} instead`, remedy: install };
    case "other-version":
      return {
        detail: `${name} is installed from ${source.marketplace} at ${source.installed[0].version}, the project pins ${pin}`,
        remedy: `claude plugin marketplace update ${source.marketplace} && claude plugin update ${source.id} --scope project`,
      };
    default:
      return { detail: `${source.id} is installed but not enabled`, remedy: `claude plugin enable ${source.id} --scope project` };
  }
}

function describePin(pin) {
  if (!pin) return null;
  if (pin.version) return pin.version;
  if (pin.ref) return `ref ${pin.ref}`;
  return pin.sha ? `commit ${String(pin.sha).slice(0, 7)}` : null;
}

function installFinding(plugin, listed) {
  const id = `plugin:${plugin.name}`;
  const required = plugin.name === REQUIRED_PLUGIN;
  // The marketplace the install came from, when its name is safe to paste in a command.
  const marketplace = marketplaceOf(plugin);
  const install = `claude plugin install ${plugin.name}@${MARKETPLACE}`;
  const version = plugin.version ? ` ${plugin.version}` : "";
  switch (plugin.status) {
    case "ok":
      // A plugin on an earlier contract FilierAI still reads: it works, and an update brings it to the current one.
      if (plugin.warning) return earlierContract(plugin, version);
      return finding(id, OUTCOME.ok, `${plugin.name}${version}, contract ${plugin.contract}`);
    case "not-installed":
      if (!listed) return finding(id, OUTCOME.notRun, `${plugin.name}: the installed plugins could not be listed (claude plugin list)`);
      return finding(id, required ? OUTCOME.error : OUTCOME.warning,
        `${plugin.name} is not installed${required ? ": FilierAI depends on it" : ": its topics keep only their guiding question"}`, install);
    case "disabled":
      return finding(id, required ? OUTCOME.error : OUTCOME.warning, `${plugin.name}${version} is installed but not enabled`,
        `claude plugin enable ${plugin.name}@${marketplace}`);
    case "no-declaration":
      return finding(id, OUTCOME.warning, `${plugin.name}${version} has no filierai.yml: which topics it covers is unknown`,
        `claude plugin update ${plugin.name}@${marketplace}`);
    default:
      return finding(id, OUTCOME.error, plugin.warning ?? `${plugin.name}${version}: ${plugin.status}`,
        `claude plugin update ${plugin.name}@${marketplace}`);
  }
}

// A plugin on an earlier contract FilierAI still reads. Installed from the project's own marketplace, it updates in
// the project's scope, and only as far as the project's pin.
function earlierContract(plugin, version) {
  const pin = plugin.project?.state === "installed" ? describePin(plugin.project.pin) : null;
  const held = pin ? `; the project's marketplace pins it at ${pin}: an update needs a new pin first` : "";
  const refresh = plugin.project?.state === "installed" ? `claude plugin marketplace update ${marketplaceOf(plugin)} && ` : "";
  return finding(`plugin:${plugin.name}`, OUTCOME.warning, `${plugin.name}${version}: ${plugin.warning.replace(/^\S+ /, "")}${held}`,
    refresh + updateCommand(plugin));
}

// The command that updates a plugin, in the project's scope when the project enables it from its own marketplace.
function updateCommand(plugin) {
  const scope = plugin.project?.state === "installed" ? " --scope project" : "";
  return `claude plugin update ${plugin.name}@${marketplaceOf(plugin)}${scope}`;
}

// The marketplace an install came from, when its name is safe to paste in a command; FilierAI's own otherwise.
function marketplaceOf(plugin) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(plugin?.source ?? "") ? plugin.source : MARKETPLACE;
}

// The contract version itself is judged by `filierai project plugins`; this adds what only FilierAI's own copies and
// manifest can say: the taxonomy and principles versions, and the range of the required dependency.
function checkContract(ctx, data) {
  if (!data.plugins.some((p) => p.status === "ok")) {
    return finding("contract", OUTCOME.notRun, "no installed plugin has a declaration to compare");
  }
  const copies = readCopies(ctx.pluginRoot);
  const problems = [];
  const behind = new Map();
  for (const plugin of data.plugins.filter((p) => p.status === "ok")) {
    const before = problems.length;
    if (copies.taxonomy && !readsTaxonomy(copies.taxonomy, plugin.taxonomy)) problems.push(`${plugin.name} declares taxonomy ${plugin.taxonomy}, FilierAI has ${copies.taxonomy}`);
    if (copies.principles && plugin.principles !== copies.principles) problems.push(`${plugin.name} declares principles ${plugin.principles}, FilierAI has ${copies.principles}`);
    if (problems.length > before) behind.set(plugin.name, updateCommand(plugin));
  }
  const required = data.plugins.find((p) => p.name === REQUIRED_PLUGIN);
  const range = copies.range;
  if (required?.version && range) {
    const inRange = satisfies(required.version, range);
    if (inRange === false) {
      problems.push(`${REQUIRED_PLUGIN} ${required.version} is outside the range FilierAI accepts, ${range}`);
      behind.set(REQUIRED_PLUGIN, updateCommand(required));
    }
    if (inRange === null) problems.push(`the range ${range} could not be read`);
  }
  if (problems.length === 0) {
    return finding("contract", OUTCOME.ok, `taxonomy ${copies.taxonomy ?? "?"}, principles ${copies.principles ?? "?"}`);
  }
  const updates = [...behind.values(), `claude plugin update filierai@${MARKETPLACE}`].join(" && ");
  return finding("contract", OUTCOME.warning, problems.join("; "), updates);
}

function readsTaxonomy(own, declared) {
  return declared === own || (COMPATIBLE_TAXONOMIES.includes(own) && COMPATIBLE_TAXONOMIES.includes(declared));
}

function readCopies(pluginRoot) {
  const text = (path) => {
    try {
      return readFileSync(join(pluginRoot, path), "utf8");
    } catch {
      return "";
    }
  };
  const taxonomy = text("taxonomy/index.yml").match(/^\s+taxonomy:\s*['"]?([\d.]+)/m)?.[1] ?? null;
  const principles = text("PRINCIPLES.md").match(/^Principles version:\s*([\d.]+)/m)?.[1] ?? null;
  let range = null;
  try {
    const manifest = JSON.parse(text(".claude-plugin/plugin.json"));
    range = manifest.dependencies?.find((d) => d?.name === REQUIRED_PLUGIN)?.version ?? null;
  } catch {
    range = null;
  }
  return { taxonomy, principles, range };
}

/**
 * Says whether a version satisfies a range of plain comparators (`>=0.9.0 <1.0.0`, sets joined by `||`).
 *
 * @returns {boolean | null} Null when the range uses a form this reader does not know.
 */
export function satisfies(version, range) {
  const v = parseVersion(version);
  if (!v) return null;
  let known = true;
  const result = range.split("||").some((set) => set.trim().split(/\s+/).every((comparator) => {
    const match = comparator.match(/^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/);
    if (!match) {
      known = false;
      return false;
    }
    const order = compare(v, parseVersion(match[2]));
    return { ">=": order >= 0, "<=": order <= 0, ">": order > 0, "<": order < 0, "=": order === 0 }[match[1] ?? "="];
  }));
  return known ? result : null;
}

const parseVersion = (text) => String(text).match(/^(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number) ?? null;
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// What a script can see of the hooks: the plugin's hooks file parses and names commands that exist, and no settings
// file turns every hook off. Whether the running session loaded them only Claude Code knows.
function checkHooks(ctx) {
  const file = join(ctx.pluginRoot, "hooks", "hooks.json");
  if (!existsSync(file)) return finding("hooks", OUTCOME.ok, "the plugin declares no hooks");
  let hooks;
  try {
    hooks = JSON.parse(readFileSync(file, "utf8")).hooks;
  } catch {
    return finding("hooks", OUTCOME.error, "hooks/hooks.json is not valid JSON", `claude plugin update filierai@${MARKETPLACE}`);
  }
  const commands = Object.values(hooks ?? {}).flat().flatMap((group) => group?.hooks ?? []).map((hook) => hook?.command ?? "");
  const missing = commands.filter((command) => {
    const bin = command.match(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/)?.[1];
    return bin && !existsSync(join(ctx.pluginRoot, bin));
  });
  if (missing.length) return finding("hooks", OUTCOME.error, `a hook names a command the plugin lacks: ${missing[0]}`, `claude plugin update filierai@${MARKETPLACE}`);
  const off = settingsFiles(ctx).find((path) => readJson(path)?.disableAllHooks === true);
  if (off) return finding("hooks", OUTCOME.error, `${off} sets disableAllHooks: the line's hooks do not run`, `remove "disableAllHooks" from ${off}`);
  return finding("hooks", OUTCOME.ok, `${commands.length} hooks declared, none turned off by the settings`);
}

function settingsFiles({ home, root }) {
  return [join(home, ".claude", "settings.json"), join(root, ".claude", "settings.json"), join(root, ".claude", "settings.local.json")];
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function checkFolder(ctx, tool) {
  if (!existsSync(join(ctx.root, "filierai"))) {
    return finding("folder", OUTCOME.warning, "the project has no filierai/ folder yet", "/filierai:setup");
  }
  if (tool.outcome !== OUTCOME.ok) return finding("folder", OUTCOME.notRun, `not run: ${tool.id} failed`);
  const result = filierai(ctx, ["project", "check", "--json", "--root", ctx.root]);
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    return finding("folder", OUTCOME.notRun, `filierai project check did not print JSON: ${firstLine(result)}`);
  }
  if (!Array.isArray(data?.findings)) {
    return finding("folder", OUTCOME.notRun, `filierai project check did not check the folder: ${data?.error ?? firstLine(result)}`);
  }
  const errors = data.findings.filter((f) => f.level === "error").length;
  const signals = data.findings.filter((f) => f.level === "signal").length;
  const detail = `filierai/: ${errors} errors, ${signals} signals`;
  if (errors) return finding("folder", OUTCOME.error, detail, "filierai project check");
  if (signals) return finding("folder", OUTCOME.warning, detail, "filierai project check");
  return finding("folder", OUTCOME.ok, detail);
}

function filierai(ctx, args) {
  return ctx.exec(process.execPath, [join(ctx.pluginRoot, "bin", "filierai"), ...args], { cwd: ctx.root });
}

function firstLine(result) {
  return `${result.stderr ?? ""}${result.stdout ?? ""}${result.error ? String(result.error) : ""}`.trim().split("\n")[0] || `exit ${result.status}`;
}

const LABEL = { ok: "OK", warning: "WARNING", error: "ERROR", "not-run": "NOT RUN" };

/** The report for a person: one line per check, the command that fixes it under each problem. */
export function formatReport({ checks, summary, passed }) {
  const lines = checks.flatMap((check) => [
    `${LABEL[check.outcome].padEnd(8)} ${check.id.padEnd(20)} ${check.detail}`,
    ...(check.remedy ? [`${"".padEnd(8)} ${"".padEnd(20)} fix: ${check.remedy}`] : []),
  ]);
  const counts = `${summary.ok} ok, ${summary.warning} warnings, ${summary.error} errors, ${summary["not-run"]} not run`;
  lines.push(`FilierAI doctor: ${passed ? "passed" : "not passed"} (${counts})`);
  return lines.join("\n");
}

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, ...options });
  return { status: result.error ? null : result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", error: result.error };
}

/** Entry of `filierai doctor`. */
export async function run(argv, io, overrides = {}) {
  const args = argv.slice(1);
  const options = { json: false, root: process.cwd() };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--json") options.json = true;
    else if (args[i] === "--root" && args[i + 1] && !args[i + 1].startsWith("--")) options.root = args[(i += 1)];
    else if (args[i] === "--help") {
      io.stdout(`${USAGE}\n`);
      return EXIT.ok;
    } else {
      io.stderr(`filierai doctor: unknown option "${args[i]}"\n${USAGE}\n`);
      return EXIT.usage;
    }
  }
  const ctx = {
    exec: defaultExec,
    pluginRoot: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    root: resolve(options.root),
    home: homedir(),
    nodeVersion: process.versions.node,
    shell: process.env.SHELL,
    user: process.env.USER,
    ...overrides,
  };
  const result = diagnose(ctx);
  io.stdout(options.json ? `${JSON.stringify(result)}\n` : `${formatReport(result)}\n`);
  return result.passed ? EXIT.ok : EXIT.failed;
}
