#!/usr/bin/env node
// Validates the plugin manifest: the plugin name, a semver version, and eng-skills declared as a dependency
// with a version range, so that the plugin never loads against an untested eng-skills release.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const PLUGIN_NAME = "filierai";
const REQUIRED_DEPENDENCY = "eng-skills";
const DEFAULT_PATH = ".claude-plugin/plugin.json";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const COMPARATOR = /^(>=|<=|>|<|=|\^|~)?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
const LOWER = new Set([">=", ">"]);
const UPPER = new Set(["<=", "<"]);

/** Compares the release parts of two parsed comparators; prerelease tags are ignored. */
function compareRelease(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.release[i] !== b.release[i]) return Math.sign(a.release[i] - b.release[i]);
  }
  return 0;
}

function parseComparator(text) {
  const match = COMPARATOR.exec(text);
  if (!match) return null;
  return { op: match[1] ?? "=", release: [Number(match[2]), Number(match[3]), Number(match[4])] };
}

/**
 * True when a comparator set has a lower and an upper bound and some version can satisfy it. Caret, tilde and
 * exact comparators bound both sides on their own.
 */
function isBoundedSet(comparators) {
  if (comparators.some((c) => !LOWER.has(c.op) && !UPPER.has(c.op))) return true;
  const lowers = comparators.filter((c) => LOWER.has(c.op));
  const uppers = comparators.filter((c) => UPPER.has(c.op));
  if (lowers.length === 0 || uppers.length === 0) return false;
  return lowers.every((low) => uppers.every((up) => {
    const order = compareRelease(low, up);
    return order < 0 || (order === 0 && low.op === ">=" && up.op === "<=");
  }));
}

/**
 * True for a bounded node-semver range made of full versions: comparator sets joined by "||", each with a lower
 * and an upper bound, so that no future major release is accepted untested.
 */
export function isVersionRange(range) {
  if (typeof range !== "string" || range.trim() === "") return false;
  return range.split("||").every((set) => {
    const comparators = set.trim().split(/\s+/).filter(Boolean).map(parseComparator);
    return comparators.length > 0 && comparators.every(Boolean) && isBoundedSet(comparators);
  });
}

/** The plugin name of a dependency, written as "name" or "name@marketplace", alone or in an object. */
const dependencyName = (dep) => {
  const name = typeof dep === "string" ? dep : dep?.name;
  return typeof name === "string" ? name.split("@")[0] : undefined;
};

function checkDependencies(dependencies) {
  if (!Array.isArray(dependencies)) return ["dependencies must be an array"];
  const declared = dependencies.filter((dep) => dependencyName(dep) === REQUIRED_DEPENDENCY);
  if (declared.length === 0) return [`dependencies must declare ${REQUIRED_DEPENDENCY}`];
  if (declared.length > 1) return [`${REQUIRED_DEPENDENCY} is declared more than once`];
  const [dep] = declared;
  if (typeof dep === "string" || !isVersionRange(dep.version)) {
    return [`${REQUIRED_DEPENDENCY} must carry a version range, such as ">=0.9.0 <1.0.0"`];
  }
  return [];
}

/** Returns the list of problems in a parsed manifest; an empty list means it is valid. */
export function checkManifest(manifest) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["manifest must be a JSON object"];
  }
  const errors = [];
  if (manifest.name !== PLUGIN_NAME) errors.push(`name must be "${PLUGIN_NAME}"`);
  if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version)) {
    errors.push(`version must be a semver version, found ${JSON.stringify(manifest.version)}`);
  }
  return [...errors, ...checkDependencies(manifest.dependencies)];
}

async function main(path) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    console.error(`Manifest check failed: cannot read ${path}: ${error.message}`);
    return 1;
  }
  const errors = checkManifest(manifest);
  if (errors.length > 0) {
    console.error(`Manifest check failed: ${path}`);
    for (const error of errors) console.error(`  - ${error}`);
    return 1;
  }
  console.log(`Manifest check passed: ${path}`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv[2] ?? DEFAULT_PATH);
}
