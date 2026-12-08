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

  const opening = OPENING.exec(text);
  if (!opening) fail("the file does not start with a YAML header (a line with only ---)");
  const rest = text.slice(opening[0].length);
  const closing = CLOSING.exec(rest);
  if (!closing) fail("the YAML header is not closed (no second line with only ---)");

  const document = parseDocument(rest.slice(0, closing.index), { uniqueKeys: true, prettyErrors: true });
  const [error] = document.errors;
  if (error) {
    // The header starts on the second line of the file.
    const line = (error.linePos?.[0].line ?? 1) + 1;
    fail(`line ${line}: ${error.message.split("\n")[0]}`);
  }

  const header = document.toJS();
  if (header === null || typeof header !== "object" || Array.isArray(header)) {
    fail("the YAML header must be a mapping of fields to values");
  }
  return { header, body: rest.slice(closing.index + closing[0].length) };
}
