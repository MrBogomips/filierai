// Where a project expects each domain plugin to come from: the plugins its settings enable, as `<plugin>@<marketplace>`,
// and the version its own marketplace pins. Compared with the installed plugins, it tells a plugin the project enables
// but that is not installed from there, or that is installed from another marketplace or at another version.
// Enabling a plugin in the settings installs nothing.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

const SETTINGS = [".claude/settings.json", ".claude/settings.local.json"];
// A marketplace name safe to put in a command a person pastes.
const MARKETPLACE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * @typedef {{ version: string | null, ref: string | null, sha: string | null }} Pin
 * @typedef {{ id: string, name: string, marketplace: string, pin: Pin | null }} Enabled
 */

/**
 * Keeps the installs that apply to the project: user and managed scope, project and local scope of this project only,
 * and entries without a scope (a list given with `--from`, or a plugin folder the session loads).
 *
 * @param {{ scope?: string, projectPath?: string }[]} installed - As `claude plugin list --json` lists them.
 * @param {string} root - The project.
 */
export function applicableInstalls(installed, root) {
  const here = real(root);
  return installed.filter((plugin) => {
    if (plugin.scope === undefined || plugin.scope === "user" || plugin.scope === "managed") return true;
    return typeof plugin.projectPath === "string" && real(plugin.projectPath) === here;
  });
}

/**
 * Reads the suite plugins the project's settings enable, with the pin of the project's own marketplace when it is a
 * folder of the project.
 *
 * @param {string} root - The project.
 * @param {readonly string[]} names - The plugins of interest.
 * @returns {{ enabled: Enabled[], problems: string[] }} At most one entry per plugin name; and the files that could
 *   not be read.
 */
export function readProjectSources(root, names) {
  const problems = [];
  const settings = SETTINGS.map((path) => readJson(join(root, path), path, problems)).filter(Boolean);
  // The local settings override the shared ones, id by id.
  const switches = Object.assign({}, ...settings.map((file) => object(file.enabledPlugins)));
  const enabled = new Map();
  for (const [id, on] of Object.entries(switches)) {
    const [name, marketplace] = id.split("@");
    if (on !== true || !names.includes(name) || !marketplace || enabled.has(name)) continue;
    enabled.set(name, { id, name, marketplace, pin: null });
  }
  const marketplaces = Object.assign({}, ...settings.map((file) => object(file.extraKnownMarketplaces)));
  for (const entry of enabled.values()) {
    entry.pin = readPin(root, marketplaces[entry.marketplace], entry.name, problems);
  }
  return { enabled: [...enabled.values()], problems };
}

/**
 * Compares where the project expects a plugin from with what is installed.
 *
 * @param {Enabled | undefined} expected - What the project enables, if anything.
 * @param {{ id: string, version?: string, enabled?: boolean }[]} installs - The applicable installs of the plugin.
 * @returns {null | {
 *   id: string, marketplace: string, pin: Pin | null, safe: boolean,
 *   state: "installed" | "not-installed" | "other-source" | "other-version" | "disabled",
 *   installed: { marketplace: string, version: string | null }[],
 * }} Nothing when the project enables no source for the plugin.
 */
export function compareSource(expected, installs) {
  if (!expected) return null;
  const own = installs.filter((plugin) => plugin.id === expected.id);
  const others = installs
    .filter((plugin) => plugin.id !== expected.id && plugin.enabled !== false)
    .map((plugin) => ({ marketplace: sourceName(plugin), version: plugin.version ?? null }));
  const base = { id: expected.id, marketplace: expected.marketplace, pin: expected.pin, safe: MARKETPLACE_NAME.test(expected.marketplace) };
  if (own.length === 0) return { ...base, state: others.length ? "other-source" : "not-installed", installed: others };
  const active = own.find((plugin) => plugin.enabled !== false);
  if (!active) return { ...base, state: "disabled", installed: others };
  const pinned = expected.pin?.version;
  const version = active.version ?? null;
  if (pinned && version && version !== pinned) {
    return { ...base, state: "other-version", installed: [{ marketplace: expected.marketplace, version }] };
  }
  return { ...base, state: "installed", installed: [{ marketplace: expected.marketplace, version }] };
}

/**
 * Puts the installs the project enables first, so that the declaration is read from them.
 *
 * @template {{ id: string }} T
 * @param {T[]} installs
 * @param {Enabled[]} enabled
 * @returns {T[]}
 */
export function preferEnabled(installs, enabled) {
  const ids = new Set(enabled.map((entry) => entry.id));
  return [...installs.filter((plugin) => ids.has(plugin.id)), ...installs.filter((plugin) => !ids.has(plugin.id))];
}

/** The pin, as a person reads it: the version, else the tag or the commit. */
export function describePin(pin) {
  if (!pin) return null;
  if (pin.version) return pin.version;
  if (pin.ref) return `ref ${pin.ref}`;
  return pin.sha ? `commit ${pin.sha.slice(0, 7)}` : null;
}

// A plugin folder the session loads has no marketplace.
function sourceName(plugin) {
  const marketplace = String(plugin.id).split("@")[1] ?? "";
  return marketplace === "plugin-dir" ? "a --plugin-dir folder" : marketplace;
}

function readPin(root, marketplace, name, problems) {
  const source = marketplace?.source;
  if (source?.source !== "directory" || typeof source.path !== "string") return null;
  const folder = isAbsolute(source.path) ? source.path : resolve(root, source.path);
  const label = `the marketplace in ${source.path}`;
  const catalog = readJson(join(folder, ".claude-plugin", "marketplace.json"), label, problems);
  const entry = Array.isArray(catalog?.plugins) ? catalog.plugins.find((plugin) => plugin?.name === name) : null;
  if (!entry) return null;
  const ref = typeof entry.source?.ref === "string" ? entry.source.ref : null;
  const sha = typeof entry.source?.sha === "string" ? entry.source.sha : null;
  const tagged = ref ? new RegExp(`^(?:${name}--)?v?(\\d+\\.\\d+\\.\\d+(?:[-+][\\w.-]+)?)$`).exec(ref) : null;
  const version = typeof entry.version === "string" ? entry.version : tagged ? tagged[1] : null;
  return { version, ref, sha };
}

function readJson(file, label, problems) {
  if (!existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    problems.push(`${label} is not a JSON object`);
  } catch (error) {
    problems.push(`${label} cannot be read: ${error.message}`);
  }
  return null;
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}
