// Reads the declaration file, `filierai.yml`, of each domain plugin of the suite that is installed, and says which
// contract versions FilierAI can read. A missing plugin, a missing declaration or an unknown contract version is a
// warning: setup goes on, and the nodes of that plugin keep only their guiding question.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { parse } from "yaml";

/** Contract versions whose declaration FilierAI reads. */
export const READABLE_CONTRACTS = Object.freeze(["0.2", "0.3", "0.4", "0.5"]);

/**
 * The contracts this FilierAI follows, oldest first. 0.5 only adds an optional capability to 0.4, so a plugin on
 * either is current. A plugin on an earlier readable one is read, with a warning.
 */
export const CURRENT_CONTRACTS = Object.freeze(["0.4", "0.5"]);

/** The suite's domain plugins. eng-skills is a dependency of FilierAI; the others are used when installed. */
export const SUITE_PLUGINS = Object.freeze(["eng-skills", "ui-skills", "sec-skills", "ops-skills"]);

/**
 * @typedef {{
 *   name: string, installed: boolean, version: string | null, source: string | null, status: string,
 *   warning: string | null,
 *   contract: string | null, principles: string | null, taxonomy: string | null,
 *   skills: Record<string, { capabilities: string[], nodes: string[], rule_prefixes: string[] }>,
 *   decisions_register: string | null, known_deviations: any[],
 * }} PluginDeclaration
 */

/**
 * Reads the declarations of the suite's plugins.
 *
 * @param {{ id: string, version?: string, installPath?: string, enabled?: boolean }[]} installed - The installed
 *   plugins, as `claude plugin list --json` lists them.
 * @returns {PluginDeclaration[]} One row per suite plugin, installed or not, in the suite's order.
 */
export function readDeclarations(installed) {
  return SUITE_PLUGINS.map((name) => {
    const candidates = installed.filter((plugin) => String(plugin.id).split("@")[0] === name);
    const plugin = candidates.find((candidate) => candidate.enabled !== false) ?? null;
    if (!plugin) {
      const disabled = candidates.length > 0;
      return row(name, {
        source: disabled ? marketplaceOf(candidates[0]) : null,
        status: disabled ? "disabled" : "not-installed",
        warning: disabled
          ? `${name} is installed but not enabled: its nodes keep only their guiding question`
          : `${name} is not installed: its nodes keep only their guiding question`,
      });
    }
    return readOne(name, plugin);
  });
}

function readOne(name, plugin) {
  const base = { installed: true, version: plugin.version ?? null, source: marketplaceOf(plugin) };
  const file = plugin.installPath ? join(plugin.installPath, "filierai.yml") : null;
  if (!file || !existsSync(file)) {
    return row(name, {
      ...base,
      status: "no-declaration",
      warning: `${name}${plugin.version ? ` ${plugin.version}` : ""} has no filierai.yml: which nodes it covers is unknown`,
    });
  }
  let declaration;
  try {
    declaration = parse(readFileSync(file, "utf8"));
  } catch (error) {
    return row(name, { ...base, status: "unreadable", warning: `${name}: filierai.yml is not valid YAML` });
  }
  if (declaration === null || typeof declaration !== "object" || Array.isArray(declaration)) {
    return row(name, { ...base, status: "unreadable", warning: `${name}: filierai.yml is not a mapping` });
  }
  const contract = declaration.contract == null ? null : String(declaration.contract);
  const readable = READABLE_CONTRACTS.includes(contract);
  let warning = null;
  if (!readable) warning = `${name} declares contract ${contract}, which this FilierAI does not read (it reads ${READABLE_CONTRACTS.join(", ")})`;
  else if (!CURRENT_CONTRACTS.includes(contract)) {
    const oldest = CURRENT_CONTRACTS[0];
    warning = `${name} declares contract ${contract}, earlier than ${oldest}: its nodes are read through the taxonomy's replacements, and it writes no traces; update it when a release follows ${oldest} or later`;
  }
  return row(name, {
    ...base,
    status: readable ? "ok" : "unknown-contract",
    warning,
    contract,
    principles: declaration.principles == null ? null : String(declaration.principles),
    taxonomy: declaration.taxonomy == null ? null : String(declaration.taxonomy),
    skills: normalizeSkills(declaration.skills),
    decisions_register: declaration.decisions_register ?? null,
    known_deviations: Array.isArray(declaration.known_deviations) ? declaration.known_deviations : [],
  });
}

// The marketplace an install comes from; none for a plugin folder the session loads.
function marketplaceOf(plugin) {
  const marketplace = String(plugin.id).split("@")[1];
  return marketplace && marketplace !== "plugin-dir" ? marketplace : null;
}

function normalizeSkills(skills) {
  if (skills === null || typeof skills !== "object") return {};
  return Object.fromEntries(
    Object.entries(skills).map(([skill, value]) => [
      skill,
      {
        capabilities: Array.isArray(value?.capabilities) ? value.capabilities : [],
        nodes: Array.isArray(value?.nodes) ? value.nodes : [],
        rule_prefixes: Array.isArray(value?.rule_prefixes) ? value.rule_prefixes : [],
      },
    ]),
  );
}

function row(name, values) {
  return {
    name,
    installed: false,
    version: null,
    source: null,
    status: "not-installed",
    warning: null,
    contract: null,
    principles: null,
    taxonomy: null,
    skills: {},
    decisions_register: null,
    known_deviations: [],
    ...values,
  };
}

/**
 * Says which skill of an installed plugin carries the method of each node, from the declarations. A plugin on an
 * earlier contract may declare a node the taxonomy has since retired: its method counts for the replacing node.
 *
 * @param {PluginDeclaration[]} declarations - The declarations.
 * @param {Map<string, { status?: string, replaced_by?: string | null }>} [nodes] - The taxonomy, to follow
 *   replacements; without it, nodes are taken as declared.
 * @returns {Map<string, string>} `<plugin>:<skill>` by node ID.
 */
export function methodByNode(declarations, nodes = new Map()) {
  const methods = new Map();
  for (const declaration of declarations) {
    if (declaration.status !== "ok") continue;
    for (const [skill, value] of Object.entries(declaration.skills)) {
      for (const declared of value.nodes) {
        const known = nodes.get(declared);
        const node = known?.status === "retired" ? known.replaced_by : declared;
        if (node && !methods.has(node)) methods.set(node, `${declaration.name}:${skill}`);
      }
    }
  }
  return methods;
}

/**
 * Lists the nodes a plugin's declaration names that the taxonomy has retired, with the node each one is read as.
 *
 * @param {PluginDeclaration} declaration - The plugin's declaration.
 * @param {Map<string, { status?: string, replaced_by?: string | null }>} nodes - The taxonomy.
 * @returns {{ skill: string, node: string, replaced_by: string | null }[]} One row per skill and retired node.
 */
export function retiredNodes(declaration, nodes) {
  return Object.entries(declaration.skills).flatMap(([skill, value]) =>
    value.nodes
      .filter((node) => nodes.get(node)?.status === "retired")
      .map((node) => ({ skill, node, replaced_by: nodes.get(node).replaced_by ?? null })),
  );
}

/**
 * Lists the installed plugins through Claude Code's command line.
 *
 * @returns {{ plugins: any[], error: string | null }} The list, or why it could not be read.
 */
export function listInstalled() {
  const result = spawnSync("claude", ["plugin", "list", "--json"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error) return { plugins: [], error: `cannot run "claude plugin list": ${result.error.message}` };
  if (result.status !== 0) return { plugins: [], error: `"claude plugin list" failed: ${result.stderr.trim()}` };
  try {
    const plugins = JSON.parse(result.stdout);
    return Array.isArray(plugins) ? { plugins, error: null } : { plugins: [], error: "unexpected plugin list" };
  } catch {
    return { plugins: [], error: '"claude plugin list --json" did not print JSON' };
  }
}

/**
 * Finds the folders a Claude Code command line loads plugins from, with `--plugin-dir`. Arguments after `--` are the
 * prompt, not options. Paths with spaces are not told apart from the next argument.
 *
 * @param {string} commandLine - The session's command line, as `ps` prints it.
 * @param {string} [cwd] - The folder the session started in, for relative paths.
 * @returns {string[]} The folders, absolute.
 */
export function pluginDirArgs(commandLine, cwd = process.cwd()) {
  const words = commandLine.split(/\s+/).filter(Boolean);
  const end = words.indexOf("--");
  const options = end === -1 ? words : words.slice(0, end);
  const dirs = [];
  options.forEach((word, index) => {
    if (word === "--plugin-dir" && options[index + 1]) dirs.push(options[index + 1]);
    else if (word.startsWith("--plugin-dir=")) dirs.push(word.slice("--plugin-dir=".length));
  });
  return dirs.map((dir) => (isAbsolute(dir) ? dir : resolve(cwd, dir)));
}

/**
 * Reads the manifest of each plugin folder, as entries of the installed list that take precedence over it.
 *
 * @param {string[]} dirs - The plugin folders.
 * @returns {{ id: string, version: string | null, installPath: string, enabled: true }[]} One per readable folder.
 */
export function readPluginDirs(dirs) {
  return dirs.flatMap((dir) => {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, ".claude-plugin", "plugin.json"), "utf8"));
      if (typeof manifest?.name !== "string") return [];
      return [{ id: `${manifest.name}@plugin-dir`, version: manifest.version ?? null, installPath: dir, enabled: true }];
    } catch {
      return [];
    }
  });
}

/**
 * Lists the plugins the running Claude Code session loads from folders, through its command line.
 *
 * @returns {{ plugins: any[], error: string | null }} The plugins, or why the session could not be read.
 */
export function listSessionDirs() {
  const pid = process.env.CLAUDE_PID;
  if (!pid || !/^\d+$/.test(pid)) return { plugins: [], error: "no Claude Code session to read --plugin-dir from" };
  const ps = spawnSync("ps", ["-o", "args=", "-p", pid], { encoding: "utf8" });
  if (ps.status !== 0) return { plugins: [], error: "cannot read the session's command line" };
  return { plugins: readPluginDirs(pluginDirArgs(ps.stdout.trim(), sessionCwd(pid))), error: null };
}

function sessionCwd(pid) {
  try {
    return readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    const lsof = spawnSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], { encoding: "utf8" });
    const line = (lsof.stdout ?? "").split("\n").find((item) => item.startsWith("n"));
    return line ? line.slice(1) : process.cwd();
  }
}
