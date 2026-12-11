// The line configuration, filierai/line.md: thresholds, floor rules, gates and the treatment of each threshold.
// The format is section 1 of docs/design/line-formats.md.

import { readFrontMatter } from "./front-matter.mjs";
import { isProjectPath } from "./globs.mjs";
import { ID, Problems, isObject, isOneOf, matches, reader } from "./validate.mjs";
import {
  CONFIRM_MODES,
  CONFLICT_MODES,
  DEFAULT_STATE_BRANCH,
  FLOOR_CONDITIONS,
  MERGE_METHODS,
  DEFAULT_MODEL,
  MERGE_MODES,
  MODEL_FLOORS,
  MODELS,
  PHASES,
  REVIEWERS,
  STATIONS,
  atLeast,
} from "./vocabulary.mjs";

const FLOOR_RULE_ID = /^fr-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PATH_CONDITIONS = ["migration", "dependency-manifest"];

/**
 * Reads and checks a line configuration.
 *
 * @param {string} text - The content of the file.
 * @param {string} [file] - Its path, for the error messages.
 * @returns {object} The configuration, with the format's defaults filled in.
 * @throws {FormatError} With every problem of the file.
 */
export function parseLineConfig(text, file = "filierai/line.md") {
  return checkLineConfig(readFrontMatter(text, file).header, file);
}

/** Checks a configuration that is already parsed. See {@link parseLineConfig}. */
export function checkLineConfig(header, file) {
  const problems = new Problems(file);
  const top = reader(problems, header);
  // Undefined when the list itself is wrong: the checks that depend on it are then skipped, not failed.
  const thresholds = top.list("thresholds", matches(ID), "a lowercase name with hyphens", { min: 1 });

  const config = {
    max_parallel: top.integer("max_parallel", 1),
    state_branch: top.text("state_branch", DEFAULT_STATE_BRANCH),
    integration: readIntegration(problems, top.object("integration")),
    conflict_strategy: readConflictStrategy(problems, top.object("conflict_strategy")),
    reassessment: top.boolean("reassessment", false),
    thresholds,
    floor_rules: readFloorRules(problems, top, thresholds),
    gates: readGates(problems, top.object("gates")),
    treatments: readTreatments(problems, top.object("treatments"), thresholds),
    models: readModels(problems, top.object("models", null)),
  };
  if (config.state_branch !== undefined && config.state_branch === config.integration?.branch) {
    problems.add("state_branch", "must not be the integration branch");
  }
  problems.throwIfAny();
  return config;
}

/**
 * Lists what a valid configuration asks for that the line with one task at a time does not do.
 *
 * @param {object} config - A checked configuration.
 * @returns {string[]} One sentence per setting; empty when the configuration can run.
 */
export function unsupportedSettings(config) {
  const unsupported = [];
  if (config.max_parallel > 1) {
    unsupported.push(`max_parallel: ${config.max_parallel} (this version runs one task at a time)`);
  }
  if (config.reassessment) {
    unsupported.push("reassessment: true (this version does not propose a threshold from an agent's judgment)");
  }
  return unsupported;
}

// The model each station runs on: one the subagent tool takes, never below the station's floor.
function readModels(problems, source) {
  const models = Object.fromEntries(STATIONS.map((station) => [station, DEFAULT_MODEL]));
  if (source == null) return models;
  for (const name of Object.keys(source)) {
    if (!STATIONS.includes(name)) problems.add(`models.${name}`, `is not a station: ${STATIONS.join(", ")}`);
  }
  const fields = reader(problems, source, "models");
  for (const station of STATIONS) {
    const model = fields.oneOf(station, MODELS, DEFAULT_MODEL);
    if (model === undefined) continue;
    if (!atLeast(model, MODEL_FLOORS[station])) {
      problems.add(`models.${station}`, `must be ${MODEL_FLOORS[station]} or stronger (${MODELS.join(" < ")})`);
    }
    models[station] = model;
  }
  return models;
}

function readIntegration(problems, source) {
  if (source === undefined) return undefined;
  const fields = reader(problems, source, "integration");
  return { branch: fields.text("branch"), method: fields.oneOf("method", MERGE_METHODS, "squash") };
}

function readConflictStrategy(problems, source) {
  if (source === undefined) return undefined;
  const fields = reader(problems, source, "conflict_strategy");
  return {
    mode: fields.oneOf("mode", CONFLICT_MODES),
    decision: fields.like("decision", ID, "a decision ID"),
  };
}

function readGates(problems, source) {
  if (source === undefined) return undefined;
  const exit = reader(problems, source, "gates").object("implementation-exit");
  if (exit === undefined) return undefined;
  return { "implementation-exit": { max_holds: reader(problems, exit, "gates.implementation-exit").integer("max_holds", 1) } };
}

function readFloorRules(problems, top, thresholds) {
  const rules = top.list("floor_rules", isObject, "a mapping") ?? [];
  const seen = new Set();
  return rules.map((rule, index) => {
    const fields = reader(problems, rule, `floor_rules[${index}]`);
    const id = fields.like("id", FLOOR_RULE_ID, "fr- and a lowercase name with hyphens");
    if (id !== undefined && seen.has(id)) problems.add(fields.at("id"), `repeats "${id}"`);
    seen.add(id);

    const when = fields.oneOf("when", FLOOR_CONDITIONS);
    const floor = thresholds ? fields.oneOf("floor", thresholds) : fields.like("floor", ID, "a threshold");
    const result = { id, when, floor };
    if (when === "size") result.over_lines = fields.integer("over_lines", 1);
    else if (when !== undefined && fields.has("over_lines")) {
      problems.add(fields.at("over_lines"), "is used only with when: size");
    }
    // Which files are migrations or dependency manifests depends on the project: the rule says so itself.
    if (PATH_CONDITIONS.includes(when)) result.paths = fields.list("paths", isProjectPath, "a path or a glob from the project's root", { min: 1 });
    else if (when !== undefined && fields.has("paths")) {
      problems.add(fields.at("paths"), `is used only with when: ${PATH_CONDITIONS.join(" and ")}`);
    }
    return result;
  });
}

function readTreatments(problems, source, thresholds) {
  if (source === undefined) return undefined;
  for (const name of Object.keys(source)) {
    if (thresholds && !thresholds.includes(name)) problems.add(`treatments.${name}`, "is not one of the thresholds");
  }
  const treatments = {};
  const fields = reader(problems, source, "treatments");
  for (const threshold of thresholds ?? Object.keys(source)) {
    const treatment = fields.object(threshold);
    if (treatment !== undefined) treatments[threshold] = readTreatment(problems, treatment, `treatments.${threshold}`);
  }
  return treatments;
}

function readTreatment(problems, source, path) {
  const fields = reader(problems, source, path);
  const treatment = {
    confirm: fields.oneOf("confirm", CONFIRM_MODES, "person"),
    chain: readChain(problems, fields),
    max_reworks: fields.integer("max_reworks", 0),
    reviewers: fields.list("reviewers", isOneOf(REVIEWERS), `one of: ${REVIEWERS.join(", ")}`),
    approvals: fields.list("approvals", isOneOf(PHASES), `one of: ${PHASES.join(", ")}`, { fallback: [] }),
    requires_decision: fields.boolean("requires_decision", false),
    merge: fields.oneOf("merge", MERGE_MODES),
  };
  (treatment.approvals ?? []).forEach((phase, index) => {
    if (treatment.chain && !treatment.chain.includes(phase)) {
      problems.add(`${path}.approvals[${index}]`, "names a phase that is not in the chain");
    }
  });
  if (treatment.confirm === "auto" && treatment.merge === "auto") {
    problems.add(path, "must not have both confirm: auto and merge: auto");
  }
  return treatment;
}

/**
 * Reads the `chain` field of a mapping: phases in the fixed order, each once, with implementation, ending with
 * merge. A treatment and a `chain-changed` event hold the same kind of chain.
 */
export function readChain(problems, fields) {
  const chain = fields.list("chain", isOneOf(PHASES), `one of: ${PHASES.join(", ")}`, { min: 1 });
  if (chain === undefined) return undefined;
  const inOrder = chain.every((phase, index) => index === 0 || PHASES.indexOf(chain[index - 1]) < PHASES.indexOf(phase));
  if (!inOrder) problems.add(fields.at("chain"), `must list its phases in the order: ${PHASES.join(", ")}`);
  else if (!chain.includes("implementation")) problems.add(fields.at("chain"), "must have the implementation phase");
  else if (chain.at(-1) !== "merge") problems.add(fields.at("chain"), "must end with merge");
  return chain;
}
