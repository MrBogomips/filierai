// Reads the YAML header of the line's Markdown files. People write some of these files by hand, so the header is
// parsed as full YAML 1.2 and every problem is reported with the line it is on.

import { parseDocument } from "yaml";

/** A file that does not have the form its format asks for. The message is written for the person who fixes it. */
export class FormatError extends Error {
  constructor(message) {
    super(message);
    this.name = "FormatError";
    // The command line reports an expected error as a refusal, not as a crash.
    this.expected = true;
  }
}

const OPENING = /^---\r?\n/;
const CLOSING = /^---[ \t]*(?:\r?\n|$)/m;

/**
 * Splits a Markdown file into its YAML header and its body.
 *
 * @param {string} text - The whole file.
 * @param {string} [file] - The file's path, used only to prefix error messages.
 * @returns {{ header: Record<string, unknown>, body: string }} The header as data and the text after it.
 * @throws {FormatError} When the header is missing, not closed, not valid YAML or not a mapping.
 */
export function readFrontMatter(text, file) {
  const fail = (message) => {
    throw new FormatError(file ? `${file}: ${message}` : message);
  };

  // Some editors put a byte order mark at the top of the file.
  if (text.startsWith("\uFEFF")) text = text.slice(1);

  const opening = OPENING.exec(text);
  if (!opening) fail("the file does not start with a YAML header (a line with only ---)");
  const rest = text.slice(opening[0].length);
  const closing = CLOSING.exec(rest);
  if (!closing) fail("the YAML header is not closed (no second line with only ---)");

  // The header starts on the second line of the file.
  const header = parseYaml(rest.slice(0, closing.index), 1, fail);
  if (header === null || typeof header !== "object" || Array.isArray(header)) {
    fail("the YAML header must be a mapping of fields to values");
  }
  return { header, body: rest.slice(closing.index + closing[0].length) };
}

/**
 * Parses a file that is YAML from its first line, such as a task's event log.
 *
 * @param {string} text - The whole file.
 * @param {string} [file] - The file's path, used only to prefix error messages.
 * @returns {unknown} The data; null for an empty file.
 * @throws {FormatError} When the text is not valid YAML.
 */
export function readYaml(text, file) {
  return parseYaml(text.startsWith("\uFEFF") ? text.slice(1) : text, 0, (message) => {
    throw new FormatError(file ? `${file}: ${message}` : message);
  });
}

function parseYaml(yaml, linesBefore, fail) {
  const document = parseDocument(yaml, { uniqueKeys: true, prettyErrors: false });
  // A warning, such as an unknown tag, means the value may not be what the writer meant: it is an error here.
  const [problem] = [...document.errors, ...document.warnings];
  if (problem) {
    const line = yaml.slice(0, problem.pos[0]).split("\n").length + linesBefore;
    fail(`line ${line}: ${problem.message}`);
  }
  return document.toJS();
}
