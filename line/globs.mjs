// Globs over the project's paths, the same on every system: case counts, a wildcard also matches names that start
// with a dot, and a path is always written from the project's root with forward slashes. Node's own matcher
// ignores case on some systems and skips dot files, so a floor matched with it would depend on the machine.

const WILDCARD = /[*?[\]{}]/;
const compiled = new Map();

/** A glob with no wildcard names one path. */
export const isLiteral = (glob) => !WILDCARD.test(glob);

/**
 * Says whether a text is a path or a glob from the project's root: no leading slash, no `.` or `..` segment, no
 * empty segment.
 */
export function isProjectPath(value) {
  if (typeof value !== "string" || value.trim() === "" || value.includes("\\")) return false;
  return value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * Says whether a path matches a glob. A glob that is the path itself always matches, whatever characters it has.
 * `*` and `?` stay within a name, `**` as a whole name spans folders, `[...]` is a set of characters and `{a,b}`
 * a choice.
 */
export function matchesGlob(path, glob) {
  if (path === glob) return true;
  if (!compiled.has(glob)) compiled.set(glob, expand(glob).map(toRegExp));
  return compiled.get(glob).some((pattern) => pattern.test(path));
}

/** Says whether a path matches one of the globs. */
export const matchesAny = (path, globs) => globs.some((glob) => matchesGlob(path, glob));

/** The globs a glob with `{a,b}` choices stands for. An unclosed brace is an ordinary character. */
function expand(glob) {
  const open = glob.indexOf("{");
  const close = open === -1 ? -1 : matchingBrace(glob, open);
  if (close === -1) return [glob];
  const choices = splitChoices(glob.slice(open + 1, close));
  return choices.flatMap((choice) => expand(glob.slice(0, open) + choice + glob.slice(close + 1)));
}

function matchingBrace(glob, open) {
  let depth = 0;
  for (let index = open; index < glob.length; index += 1) {
    if (glob[index] === "{") depth += 1;
    else if (glob[index] === "}" && (depth -= 1) === 0) return index;
  }
  return -1;
}

function splitChoices(text) {
  const choices = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "," && depth === 0) {
      choices.push(current);
      current = "";
      continue;
    }
    if (character === "{") depth += 1;
    if (character === "}") depth -= 1;
    current += character;
  }
  return [...choices, current];
}

function toRegExp(glob) {
  const names = glob.split("/");
  const parts = names.map((name, index) => {
    const last = index === names.length - 1;
    if (name === "**") return last ? ".*" : "(?:[^/]+/)*";
    return nameToRegExp(name) + (last ? "" : "/");
  });
  return new RegExp(`^${parts.join("")}$`);
}

function nameToRegExp(name) {
  let pattern = "";
  for (let index = 0; index < name.length; index += 1) {
    const character = name[index];
    if (character === "*") {
      while (name[index + 1] === "*") index += 1;
      pattern += "[^/]*";
    } else if (character === "?") pattern += "[^/]";
    else if (character === "[") {
      const close = name.indexOf("]", index + 2);
      if (close === -1) pattern += "\\[";
      else {
        const set = name.slice(index + 1, close).replace(/\\/g, "\\\\").replace(/^!/, "^");
        pattern += `[${set}]`;
        index = close;
      }
    } else pattern += character.replace(/[.+^$()|\\{}\]]/g, "\\$&");
  }
  return pattern;
}
