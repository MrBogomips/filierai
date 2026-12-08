// References between the entries of the `filierai/` folder and to the project's files. A reference is one of:
//
//   dh-0007                             a decision of the folder, by ID
//   patterns/<name>                     a pattern of the folder
//   interviews/<session>/<node>         an answer of an interview
//   <path> or <path>:<line>             a file of the project, relative to its root; the line, if given, exists
//
// Every reference is checked mechanically: one that does not resolve is a form error.

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, sep } from "node:path";
import { FOLDER } from "./folder.mjs";
import { ID } from "./formats.mjs";

/**
 * Classifies a reference.
 *
 * @param {string} ref - The reference as written.
 * @returns {{ kind: "decision" | "pattern" | "interview" | "file", path: string, line: number | null }}
 */
export function parseRef(ref) {
  const text = String(ref).trim();
  if (ID.decision.test(text)) return { kind: "decision", path: `${FOLDER}/decisions/${text}.md`, line: null };
  if (text.startsWith("patterns/")) return { kind: "pattern", path: `${FOLDER}/${text}.md`, line: null };
  if (text.startsWith("interviews/")) return { kind: "interview", path: `${FOLDER}/${text}.md`, line: null };
  const match = /^(.*?):(\d+)$/.exec(text);
  if (match) return { kind: "file", path: match[1], line: Number(match[2]) };
  return { kind: "file", path: text, line: null };
}

/**
 * Checks that a reference resolves in the project.
 *
 * @param {string} root - The project's root.
 * @param {string} ref - The reference.
 * @returns {string | null} Why it does not resolve, or null when it does.
 */
export function resolveRef(root, ref) {
  if (typeof ref !== "string" || ref.trim() === "") return "a reference must be a non-empty string";
  const { kind, path, line } = parseRef(ref);
  const normalized = normalize(path);
  if (isAbsolute(path) || normalized === ".." || normalized.startsWith(`..${sep}`)) {
    return `"${ref}" must be a path inside the project`;
  }
  const full = join(root, path);
  if (!existsSync(full)) {
    return kind === "file" ? `"${ref}": no such file in the project` : `"${ref}": no such ${kind} in ${FOLDER}/`;
  }
  if (line === null) return null;
  if (!statSync(full).isFile()) return `"${ref}": a line can only be given for a file`;
  const lines = readFileSync(full, "utf8").split("\n").length;
  if (line < 1 || line > lines) return `"${ref}": the file has ${lines} lines`;
  return null;
}
