// The floor rules: the lowest threshold a task may get, from what it touches. A pure function of the
// configuration, of what the task touches and of the facts about the project; reading those facts is the work of
// sources.mjs. The rules are "Floor rules" in docs/design/line-formats.md.

import { isLiteral, matchesAny } from "./globs.mjs";

/** What `when: line-folder` matches: FilierAI's folder and the agent configuration of the repository. */
export const LINE_FOLDER_PATHS = Object.freeze(["filierai/**", ".claude/**", "AGENTS.md", "CLAUDE.md"]);

const under = (folder, path) => path.startsWith(`${folder}/`);

/**
 * @typedef {object} Touched What a task touches.
 * @property {string[]} paths - Files, from the project's root.
 * @property {string[]} [globs] - The globs a plan declares; empty for a diff.
 * @property {string[]} [decisions] - Declared decisions.
 * @property {string[]} [canonical] - Declared patterns, as `patterns/<name>`.
 * @property {number} size - Changed lines.
 * @property {boolean} [changesLine] - The plan says it changes the `filierai/` folder.
 *
 * @typedef {object} Facts What the rules need to know about the project.
 * @property {string[]} structuralPaths - The globs of the structural categories of the checks map.
 * @property {string[]} structuralDecisions - The decisions marked structural.
 * @property {string[]} canonicalFiles - The canonical files of the patterns.
 */

/**
 * What a plan touches, from its declarations and the files of the integration branch.
 *
 * @param {{ decisions: string[], canonical: string[], paths: string[], size: number, changes_line?: boolean }} declares
 * @param {string[]} files - The files of the integration branch.
 * @returns {Touched}
 */
export function touchedByPlan(declares, files) {
  // A path written without a wildcard is a file, which may not exist yet, or a folder with everything in it.
  const named = declares.paths.filter(isLiteral);
  const existing = files.filter((file) => matchesAny(file, declares.paths) || named.some((folder) => under(folder, file)));
  return {
    paths: [...new Set([...existing, ...named])],
    globs: declares.paths,
    decisions: declares.decisions,
    canonical: declares.canonical,
    size: declares.size,
    changesLine: declares.changes_line === true,
  };
}

/**
 * Matches the floor rules.
 *
 * @param {{ thresholds: string[], floor_rules: object[] }} config - A checked configuration.
 * @param {Touched} touched
 * @param {Facts} facts
 * @returns {{ floor: string, rules: string[] }} The highest floor among the matching rules, or the lowest
 *   threshold when none matches, and the IDs of the rules that matched, in the configuration's order.
 */
export function matchFloor(config, touched, facts) {
  const matched = config.floor_rules.filter((rule) => MATCHES[rule.when](rule, touched, facts));
  const rank = (threshold) => config.thresholds.indexOf(threshold);
  const floor = matched.reduce((highest, rule) => (rank(rule.floor) > rank(highest) ? rule.floor : highest), config.thresholds[0]);
  return { floor, rules: matched.map((rule) => rule.id) };
}

/**
 * A task touches a set of globs when one matches a file it touches, or when the task's own globs cover a file the
 * set names: a declared glob that matches the name, or a declared folder the name is in.
 */
function touches(touched, globs, names = globs.filter(isLiteral)) {
  if (touched.paths.some((path) => matchesAny(path, globs))) return true;
  const declared = touched.globs ?? [];
  const folders = declared.filter(isLiteral);
  return names.some((name) => matchesAny(name, declared) || folders.some((folder) => under(folder, name)));
}

const MATCHES = {
  "structural-category": (rule, touched, facts) =>
    touches(touched, facts.structuralPaths) || (touched.decisions ?? []).some((id) => facts.structuralDecisions.includes(id)),
  "canonical-file": (rule, touched, facts) => // A canonical file is a name, whatever characters it has.
    (touched.canonical ?? []).length > 0 || touches(touched, facts.canonicalFiles, facts.canonicalFiles),
  "line-folder": (rule, touched) => touched.changesLine === true || touches(touched, LINE_FOLDER_PATHS),
  migration: (rule, touched) => touches(touched, rule.paths),
  "dependency-manifest": (rule, touched) => touches(touched, rule.paths),
  size: (rule, touched) => touched.size > rule.over_lines,
};
