// The facts the floor rules need about the project, read from its `filierai/` folder as the integration branch
// has it. This is the one module of the line that knows the names and the fields of that folder: the readers are
// those of the tool's `project` group.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FOLDER, readFolder } from "../project/folder.mjs";
import { parseRef } from "../project/refs.mjs";
import { Refusal, git } from "./git.mjs";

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

  const decisions = new Map(
    folder.decisions.map(({ header }) => [header.id, { status: header.status, structural: header.structural === true }]),
  );
  const patterns = new Map(
    folder.patterns.map(({ header }) => [
      `patterns/${header.pattern}`,
      { status: header.status, files: canonicalFilesOf(header) },
    ]),
  );
  const inForce = [...patterns.values()].filter((pattern) => pattern.status !== RETIRED);
  return {
    files,
    structuralPaths: (folder.checks.header.structural ?? []).flatMap((area) => area?.when_touching ?? []),
    structuralDecisions: [...decisions].filter(([, decision]) => decision.structural && decision.status !== RETIRED).map(([id]) => id),
    canonicalFiles: [...new Set(inForce.flatMap((pattern) => pattern.files))],
    decisions,
    patterns,
  };
}

/** A pattern's canonical files: its reference and its verifications, without the line. */
function canonicalFilesOf(header) {
  const refs = [header.reference, ...(Array.isArray(header.verification) ? header.verification : [])];
  return refs.filter((ref) => typeof ref === "string" && ref.trim() !== "").map((ref) => parseRef(ref).path);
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
