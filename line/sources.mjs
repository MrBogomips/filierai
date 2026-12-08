// The facts the floor rules need about the project, read from its `filierai/` folder as the integration branch
// has it. This is the one module of the line that knows the names and the fields of that folder: the readers are
// those of the tool's `project` group.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix } from "node:path";
import { FOLDER, readFolder } from "../project/folder.mjs";
import { parseRef } from "../project/refs.mjs";
import { Refusal, git } from "./git.mjs";
import { isProjectPath } from "./globs.mjs";

const RETIRED = "retired";

/**
 * Reads the sources of the floor rules.
 *
 * @param {object} line - The line, from `openLine`.
 * @returns {{
 *   files: string[],
 *   structuralPaths: string[],
 *   structuralDecisions: string[],
 *   canonicalFiles: string[],
 *   decisions: Map<string, { status: string, structural: boolean }>,
 *   patterns: Map<string, { status: string, files: string[] }>,
 * }} The files of the integration branch, the facts `matchFloor` asks for, and the decisions and the patterns by
 *   ID; a pattern's ID is its reference, `patterns/<name>`.
 * @throws {Refusal} When the folder, its checks map or one of its files is missing or cannot be read: a floor is
 *   never computed from the sources that happened to be readable.
 */
export function readRuleSources(line) {
  const { checkout, integrationRef: ref, integration } = line;
  const files = git(checkout, ["ls-tree", "-r", "--name-only", "-z", ref]).split("\0").filter(Boolean);
  const folder = readFolderAt(checkout, ref, files);

  const missing = (what) => new Refusal(`the floor rules cannot be matched: the branch ${integration} has no ${what}`);
  if (!folder.present) throw missing(`${FOLDER}/ folder`);
  if (folder.problems.length > 0) {
    const list = folder.problems.map((problem) => `\n  - ${problem.file}: ${problem.message}`).join("");
    throw new Refusal(`the floor rules cannot be matched: files of ${FOLDER}/ on ${integration} cannot be read:${list}`);
  }
  if (!folder.checks) throw missing(`${FOLDER}/checks.md`);

  const problems = [];
  const decisions = new Map(folder.decisions.map((entry) => [stemOf(entry.file), readDecision(entry, problems)]));
  const patterns = new Map(folder.patterns.map((entry) => [`patterns/${stemOf(entry.file)}`, readPattern(entry, problems)]));
  const structuralPaths = readStructuralPaths(folder.checks, problems);
  if (problems.length > 0) {
    throw new Refusal(`the floor rules cannot be matched: ${FOLDER}/ on ${integration} does not say what they need:\n  - ${problems.join("\n  - ")}`);
  }

  const inForce = [...patterns.values()].filter((pattern) => pattern.status !== RETIRED);
  return {
    files,
    structuralPaths,
    structuralDecisions: [...decisions].filter(([, decision]) => decision.structural && decision.status !== RETIRED).map(([id]) => id),
    canonicalFiles: [...new Set(inForce.flatMap((pattern) => pattern.files))],
    decisions,
    patterns,
  };
}

// The readers below take only what the floor rules use, and refuse a field that is not what the rules can read:
// a field read as empty would lower a floor without anyone knowing.

const stemOf = (file) => basename(file, ".md");

function readDecision({ file, header }, problems) {
  if (header.id !== stemOf(file)) problems.push(`${file}: id must be ${stemOf(file)}, the file's name`);
  if (typeof header.structural !== "boolean") problems.push(`${file}: structural must be true or false`);
  return { status: header.status, structural: header.structural === true };
}

function readPattern({ file, header }, problems) {
  if (header.pattern !== stemOf(file)) problems.push(`${file}: pattern must be ${stemOf(file)}, the file's name`);
  const verification = header.verification ?? [];
  if (!Array.isArray(verification)) problems.push(`${file}: verification must be a list`);
  const refs = [...(header.reference === undefined || header.reference === null ? [] : [header.reference]), ...(Array.isArray(verification) ? verification : [])];
  const files = [];
  for (const ref of refs) {
    const path = typeof ref === "string" ? posix.normalize(parseRef(ref).path) : null;
    if (path === null || !isProjectPath(path)) problems.push(`${file}: ${JSON.stringify(ref)} must be a path from the project's root`);
    else files.push(path);
  }
  return { status: header.status, files };
}

function readStructuralPaths(checks, problems) {
  const areas = checks.header.structural ?? [];
  if (!Array.isArray(areas)) {
    problems.push(`${checks.file}: structural must be a list`);
    return [];
  }
  return areas.flatMap((area, index) => {
    const globs = area?.when_touching;
    if (Array.isArray(globs) && globs.length > 0 && globs.every(isProjectPath)) return globs;
    problems.push(`${checks.file}: structural[${index}].when_touching must be a list of globs from the project's root`);
    return [];
  });
}

/** Reads the folder as a ref has it: its Markdown files are copied out to a temporary folder for the readers. */
function readFolderAt(checkout, ref, files) {
  const root = mkdtempSync(join(tmpdir(), "filierai-sources-"));
  try {
    for (const file of files.filter((path) => path.startsWith(`${FOLDER}/`) && path.endsWith(".md"))) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), `${git(checkout, ["show", `${ref}:${file}`])}\n`);
    }
    return readFolder(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
