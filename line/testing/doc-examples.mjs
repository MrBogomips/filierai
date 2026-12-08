// Test helper: the YAML examples of docs/design/line-formats.md, so that the tests check the tool against the
// document and the two cannot drift apart unnoticed.

import { readFileSync } from "node:fs";

const DOCUMENT = new URL("../../docs/design/line-formats.md", import.meta.url);

/**
 * Returns the first YAML example under a heading of the formats document.
 *
 * @param {string} heading - The heading's text, without the leading #s, such as "1. Line configuration".
 * @returns {string} The content of the code block.
 */
export function docExample(heading) {
  const lines = readFileSync(DOCUMENT, "utf8").split("\n");
  const start = lines.findIndex((line) => /^#{2,3} /.test(line) && line.replace(/^#+ /, "") === heading);
  if (start === -1) throw new Error(`no heading "${heading}" in the formats document`);
  const open = lines.findIndex((line, index) => index > start && line === "```yaml");
  const nextHeading = lines.findIndex((line, index) => index > start && /^#{2,3} /.test(line));
  if (open === -1 || (nextHeading !== -1 && open > nextHeading)) {
    throw new Error(`no YAML example under "${heading}" in the formats document`);
  }
  const close = lines.findIndex((line, index) => index > open && line === "```");
  return `${lines.slice(open + 1, close).join("\n")}\n`;
}
