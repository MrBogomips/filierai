// The three small documents of the line: the role map (filierai/roles.md), and a task's specification (spec.md) and
// plan (plan.md). Their formats are sections 5, 4 and 2 of docs/design/line-formats.md.

import { readFrontMatter } from "./front-matter.mjs";
import { isProjectPath } from "./globs.mjs";
import { ID, Problems, TASK_ID, isObject, matches, reader } from "./validate.mjs";
import { PROOFS } from "./vocabulary.mjs";

const HANDLE = /^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9._-]+)?$/;
const CRITERION_ID = /^ac-\d+$/;
export const PATTERN_REFERENCE = /^patterns\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const TASK = [TASK_ID, "a task ID such as t-0042"];

/**
 * Reads and checks a role map.
 *
 * @param {string} text - The content of the file.
 * @param {string} [file] - Its path, for the error messages.
 * @returns {{ roles: { id: string, handles: string[], areas: string[] }[] }}
 * @throws {FormatError} With every problem of the file.
 */
export function parseRoleMap(text, file = "filierai/roles.md") {
  return checkRoleMap(readFrontMatter(text, file).header, file);
}

/** Checks a role map that is already parsed. See {@link parseRoleMap}. */
export function checkRoleMap(header, file) {
  const problems = new Problems(file);
  const entries = reader(problems, header).list("roles", isObject, "a mapping", { min: 1 }) ?? [];
  const ids = new Set();
  const owners = new Set();

  const roles = entries.map((entry, index) => {
    const fields = reader(problems, entry, `roles[${index}]`);
    const id = fields.like("id", ID, "a lowercase name with hyphens");
    if (id !== undefined && ids.has(id)) problems.add(fields.at("id"), `repeats "${id}"`);
    ids.add(id);

    const handles = fields.list("handles", matches(HANDLE), "a handle such as @user or @organization/team", { min: 1 });
    const areas = fields.list("areas", matches(ID), "a lowercase name with hyphens", { fallback: [] });
    for (const area of areas ?? []) {
      if (owners.has(area)) problems.add(fields.at("areas"), `gives "${area}" a second owner`);
      owners.add(area);
    }
    return { id, handles, areas };
  });
  problems.throwIfAny();
  return { roles };
}

/**
 * Lists the roles the map gives to one user account. Teams are not resolved here: a handle of a team matches no
 * account.
 *
 * @param {{ roles: { id: string, handles: string[] }[] }} map - A checked role map.
 * @param {string} account - The account's login, with or without the leading @. Case does not count.
 * @returns {string[]} The role IDs, in the map's order.
 */
export function rolesOf(map, account) {
  const handle = `@${account.replace(/^@/, "")}`.toLowerCase();
  return map.roles.filter((role) => role.handles.some((held) => held.toLowerCase() === handle)).map((role) => role.id);
}

/**
 * Reads and checks a task's specification.
 *
 * @param {string} text - The content of the file.
 * @param {string} [file] - Its path, for the error messages.
 * @returns {{ task: string, criteria: { id: string, text: string, proof: string, ref?: string }[] }}
 * @throws {FormatError} With every problem of the file, such as a criterion without a proof.
 */
export function parseSpec(text, file = "spec.md") {
  return checkSpec(readFrontMatter(text, file).header, file);
}

/** Checks a specification that is already parsed. See {@link parseSpec}. */
export function checkSpec(header, file) {
  const problems = new Problems(file);
  const top = reader(problems, header);
  const task = top.like("task", ...TASK);
  const entries = top.list("criteria", isObject, "a mapping", { min: 1 }) ?? [];
  const ids = new Set();

  const criteria = entries.map((entry, index) => {
    const fields = reader(problems, entry, `criteria[${index}]`);
    const id = fields.like("id", CRITERION_ID, "ac- and a number");
    if (id !== undefined && ids.has(id)) problems.add(fields.at("id"), `repeats "${id}"`);
    ids.add(id);

    const criterion = { id, text: fields.text("text"), proof: fields.oneOf("proof", PROOFS) };
    if (criterion.proof === "screenshot") {
      if (fields.has("ref")) problems.add(fields.at("ref"), "is not used with proof: screenshot");
    } else {
      const ref = fields.text("ref", null);
      if (ref !== null) criterion.ref = ref;
    }
    return criterion;
  });
  problems.throwIfAny();
  return { task, criteria };
}

/**
 * Reads and checks the header of a task's plan: what the task declares it will touch.
 *
 * @param {string} text - The content of the file.
 * @param {string} [file] - Its path, for the error messages.
 * @returns {{ task: string, declares: { decisions: string[], canonical: string[], paths: string[], size: number,
 *   changes_line: boolean } }}
 * @throws {FormatError} With every problem of the file.
 */
export function parsePlan(text, file = "plan.md") {
  return checkPlan(readFrontMatter(text, file).header, file);
}

/** Checks a plan's header that is already parsed. See {@link parsePlan}. */
export function checkPlan(header, file) {
  const problems = new Problems(file);
  const top = reader(problems, header);
  const task = top.like("task", ...TASK);
  const source = top.object("declares");
  const declares = source === undefined ? undefined : readDeclarations(problems, source, "declares");
  problems.throwIfAny();
  return { task, declares };
}

/**
 * Reads the declarations of a task, in a plan or in a `declared` event.
 *
 * @param {Problems} problems
 * @param {unknown} source - The mapping that holds the five fields.
 * @param {string} path - The path of the mapping, for the problems.
 */
export function readDeclarations(problems, source, path) {
  const fields = reader(problems, source, path);
  return {
    decisions: fields.list("decisions", matches(ID), "a decision ID"),
    canonical: fields.list("canonical", matches(PATTERN_REFERENCE), "a pattern reference such as patterns/aggregate-access"),
    paths: fields.list("paths", isProjectPath, "a path or a glob from the project's root, such as src/Orders/**", { min: 1 }),
    size: fields.integer("size", 0),
    changes_line: fields.boolean("changes_line", false),
  };
}
