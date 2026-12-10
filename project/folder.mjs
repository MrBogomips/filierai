// Reads a project's `filierai/` folder into plain data: the index, the decisions, the patterns, the interview
// answers, the checks map and the role names. Reading never judges: `validate.mjs` does. A file whose header cannot
// be read is returned as a problem, so that one bad file does not hide the others.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readFrontMatter } from "../line/front-matter.mjs";
import { TAILORED_PLUGINS } from "./formats.mjs";

export const FOLDER = "filierai";

/**
 * @typedef {{ file: string, header: Record<string, any>, body: string }} Entry
 * @typedef {{ file: string, message: string }} ReadProblem
 * @typedef {{
 *   root: string,
 *   present: boolean,
 *   index: Entry | null,
 *   decisions: Entry[],
 *   patterns: Entry[],
 *   interviews: Entry[],
 *   checks: Entry | null,
 *   line: Entry | null,
 *   roles: Set<string> | null,
 *   tailoring: { file: string, patternRefs: string | null }[],
 *   problems: ReadProblem[],
 * }} Folder
 */

/**
 * Reads the `filierai/` folder of a project.
 *
 * @param {string} root - The project's root.
 * @returns {Folder} What the folder holds; `present` is false when there is no folder.
 */
export function readFolder(root) {
  const base = join(root, FOLDER);
  /** @type {Folder} */
  const folder = {
    root,
    present: isDirectory(base),
    index: null,
    decisions: [],
    patterns: [],
    interviews: [],
    checks: null,
    line: null,
    roles: null,
    tailoring: readTailoring(root),
    problems: [],
  };
  if (!folder.present) return folder;

  const read = (path) => readEntry(root, path, folder.problems);
  folder.index = existsSync(join(base, "README.md")) ? read(join(base, "README.md")) : null;
  folder.checks = existsSync(join(base, "checks.md")) ? read(join(base, "checks.md")) : null;
  folder.line = existsSync(join(base, "line.md")) ? read(join(base, "line.md")) : null;
  folder.decisions = markdownFiles(join(base, "decisions")).map(read).filter(Boolean);
  folder.patterns = markdownFiles(join(base, "patterns")).map(read).filter(Boolean);
  folder.interviews = subfolders(join(base, "interviews"))
    .flatMap((session) => markdownFiles(session))
    .map(read)
    .filter(Boolean);

  const roles = existsSync(join(base, "roles.md")) ? read(join(base, "roles.md")) : null;
  if (roles) {
    const list = Array.isArray(roles.header.roles) ? roles.header.roles : [];
    folder.roles = new Set(list.map((role) => role?.id).filter((id) => typeof id === "string"));
  }
  return folder;
}

function readEntry(root, path, problems) {
  const file = relative(root, path);
  try {
    const { header, body } = readFrontMatter(readFileSync(path, "utf8"));
    return { file, header, body };
  } catch (error) {
    if (!error?.expected) throw error;
    problems.push({ file, message: error.message });
    return null;
  }
}

function isDirectory(path) {
  return existsSync(path) && statSync(path).isDirectory();
}

// Every Markdown file of a folder except its README, which describes the folder and is not an entry.
function markdownFiles(folder) {
  if (!isDirectory(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort()
    .map((name) => join(folder, name));
}

function subfolders(folder) {
  if (!isDirectory(folder)) return [];
  return readdirSync(folder)
    .sort()
    .map((name) => join(folder, name))
    .filter(isDirectory);
}

// The `pattern_refs` key of each tailoring file of the suite's domain plugins, `.<plugin>/<skill>.md`; null when the
// file has no such key. The key is one line of the file's configuration block.
function readTailoring(root) {
  return TAILORED_PLUGINS.flatMap((plugin) =>
    markdownFiles(join(root, `.${plugin}`)).map((path) => {
      const text = readFileSync(path, "utf8");
      let header = null;
      // A file without a front matter is in the earlier form, read below; a front matter that does not parse is
      // reported, and its lines are not taken for that form.
      if (/^---\r?\n/.test(text)) {
        try {
          header = readFrontMatter(text).header;
        } catch (error) {
          if (!error?.expected) throw error;
          return { file: relative(root, path), patternRefs: null, form: "unreadable", problem: error.message };
        }
      }
      const clean = (value) => String(value).replace(/^["']|["']$/g, "").replace(/\/$/, "");
      if (header && header.pattern_refs != null) return { file: relative(root, path), patternRefs: clean(header.pattern_refs), form: "front-matter" };
      // Before contract 0.4 the key could sit in a block of the body; the plugin rewrites the file when it runs.
      const match = text.match(/^\s*pattern_refs:\s*(.+?)\s*$/m);
      return { file: relative(root, path), patternRefs: match ? clean(match[1]) : null, form: match ? "body" : null };
    }),
  );
}
