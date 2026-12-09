// The closure's checks: from the paths a change touches, the checks map selects which checks run and which
// structural categories the change falls in. Computational checks run here; inferential checks are reviewers,
// which the closure skill starts, so here they are only listed. A check that did not run never counts as passed.

import { spawnSync } from "node:child_process";
import { matchesGlob } from "../line/globs.mjs";
import { REVIEWER_PREFIX } from "./formats.mjs";

/** Exit statuses a shell gives when the command itself could not start. */
const NOT_STARTED = new Set([126, 127]);

/**
 * Selects what a change needs at closure.
 *
 * @param {Record<string, any>} map - The checks map's header: `checks` and `structural`.
 * @param {string[]} paths - The paths the change touches, relative to the project root.
 * @param {{ id: string, status: string, structural?: boolean, structural_category?: string | null }[]} decisions -
 *   The decision register's headers, to find which structural categories are covered by a decision.
 * @returns {{
 *   computational: { id: string, runs: string, decisions: string[], paths: string[] }[],
 *   reviewers: { id: string, agent: string, decisions: string[], paths: string[] }[],
 *   structural: { category: string, paths: string[], decisions: string[] }[],
 * }} What runs, and the structural categories touched with the confirmed decisions that cover each.
 */
export function selectChecks(map, paths, decisions) {
  const computational = [];
  const reviewers = [];
  for (const check of map.checks ?? []) {
    const touched = matching(paths, check.when_touching);
    if (touched.length === 0) continue;
    const base = { id: check.id, decisions: check.decisions ?? [], paths: touched };
    if (check.type === "inferential") {
      reviewers.push({ ...base, agent: String(check.runs).slice(REVIEWER_PREFIX.length).trim() });
    } else {
      computational.push({ ...base, runs: check.runs });
    }
  }
  const structural = (map.structural ?? [])
    .map((area) => ({ category: area.category, paths: matching(paths, area.when_touching) }))
    .filter((area) => area.paths.length > 0)
    .map((area) => ({
      ...area,
      decisions: decisions
        .filter((d) => d.status === "confirmed" && d.structural === true && d.structural_category === area.category)
        .map((d) => d.id),
    }));
  return { computational, reviewers, structural };
}

/**
 * Says what keeps a checks map from being read: `checks` must be a list, `structural` a list when present.
 *
 * @param {Record<string, any>} map - The checks map's header.
 * @returns {string | null} The problem, or null when the map can be read.
 */
export function mapShapeProblem(map) {
  if (!Array.isArray(map?.checks)) return "checks must be a list";
  if (map.structural != null && !Array.isArray(map.structural)) {
    return "structural must be a list of categories with their paths";
  }
  return null;
}

/**
 * Compares the checks map of a change with the one at its base. A change may add checks, never remove or rewrite
 * them, and a command it wrote is not run unread: the effective map keeps the base's version of every check, adds
 * the new ones, and names the checks the change added, rewrote or removed.
 *
 * @param {Record<string, any> | null} base - The map at the base, or null when the base has none.
 * @param {Record<string, any>} change - The map in the change.
 * @returns {{ map: Record<string, any>, trusted: string[], added: string[], changed: string[], removed: string[] }}
 *   The effective map, the IDs of the checks from the base, and the differences.
 */
export function compareMaps(base, change) {
  const changeChecks = change.checks ?? [];
  if (!base) {
    return { map: change, trusted: [], added: changeChecks.map((c) => c.id), changed: [], removed: [] };
  }
  const baseChecks = base.checks ?? [];
  const byId = new Map(changeChecks.map((check) => [check.id, check]));
  const baseIds = new Set(baseChecks.map((check) => check.id));
  const newChecks = changeChecks.filter((check) => !baseIds.has(check.id));
  const baseCategories = new Set((base.structural ?? []).map((area) => area.category));
  return {
    map: {
      ...change,
      checks: [...baseChecks, ...newChecks],
      structural: [
        ...(base.structural ?? []),
        ...(change.structural ?? []).filter((area) => !baseCategories.has(area.category)),
      ],
    },
    trusted: baseChecks.map((check) => check.id),
    added: newChecks.map((check) => check.id),
    changed: baseChecks
      .filter((check) => byId.has(check.id) && JSON.stringify(byId.get(check.id)) !== JSON.stringify(check))
      .map((check) => check.id),
    removed: baseChecks.filter((check) => !byId.has(check.id)).map((check) => check.id),
  };
}

/**
 * Runs the selected computational checks, one after the other, from the project root.
 *
 * @param {{ id: string, runs: string }[]} checks - The checks.
 * @param {string} root - The project root.
 * @param {(command: string, cwd: string) => { status: number | null, output: string }} [exec] - How to run one.
 * @returns {{ id: string, runs: string, outcome: "passed" | "failed" | "not-run", status: number | null,
 *   output: string }[]} One result per check.
 */
export function runChecks(checks, root, exec = shell) {
  return checks.map((check) => {
    const { status, output } = exec(check.runs, root);
    let outcome = "failed";
    if (status === 0) outcome = "passed";
    else if (status === null || NOT_STARTED.has(status)) outcome = "not-run";
    return { id: check.id, runs: check.runs, outcome, status, output };
  });
}

function shell(command, cwd) {
  const result = spawnSync(command, { cwd, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`;
  return { status: result.error ? null : result.status, output };
}

function matching(paths, globs) {
  return paths.filter((path) => (globs ?? []).some((glob) => matchesGlob(path, glob)));
}
