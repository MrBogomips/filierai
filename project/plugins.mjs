// Reads the declaration file, `filierai.yml`, of each domain plugin of the suite that is installed, and says which
// contract versions FilierAI can read. A missing plugin, a missing declaration or an unknown contract version is a
// warning: setup goes on, and the nodes of that plugin keep only their guiding question.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** Contract versions whose declaration FilierAI reads. */
export const READABLE_CONTRACTS = Object.freeze(["0.2", "0.3"]);

/** The suite's domain plugins. eng-skills is a dependency of FilierAI; the others are used when installed. */
export const SUITE_PLUGINS = Object.freeze(["eng-skills", "ui-skills", "sec-skills", "ops-skills"]);

/**
 * @typedef {{
 *   name: string, installed: boolean, version: string | null, status: string, warning: string | null,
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
  const base = { installed: true, version: plugin.version ?? null };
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
  return row(name, {
    ...base,
    status: readable ? "ok" : "unknown-contract",
    warning: readable
      ? null
      : `${name} declares contract ${contract}, which this FilierAI does not read (it reads ${READABLE_CONTRACTS.join(", ")})`,
    contract,
    principles: declaration.principles == null ? null : String(declaration.principles),
    taxonomy: declaration.taxonomy == null ? null : String(declaration.taxonomy),
    skills: normalizeSkills(declaration.skills),
    decisions_register: declaration.decisions_register ?? null,
    known_deviations: Array.isArray(declaration.known_deviations) ? declaration.known_deviations : [],
  });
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
 * Says which skill of an installed plugin carries the method of each node, from the declarations.
 *
 * @param {PluginDeclaration[]} declarations - The declarations.
 * @returns {Map<string, string>} `<plugin>:<skill>` by node ID.
 */
export function methodByNode(declarations) {
  const methods = new Map();
  for (const declaration of declarations) {
    if (declaration.status !== "ok") continue;
    for (const [skill, value] of Object.entries(declaration.skills)) {
      for (const node of value.nodes) if (!methods.has(node)) methods.set(node, `${declaration.name}:${skill}`);
    }
  }
  return methods;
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
