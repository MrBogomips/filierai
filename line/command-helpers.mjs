// What the tool's commands share: reading their arguments and wording their results.

import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Refusal } from "./git.mjs";

export const TEXT = { type: "string" };
export const FLAG = { type: "boolean" };

/** Reads a command's options and positional arguments; an unknown option is a refusal, not a crash. */
export function read(args, options = {}) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new Refusal(error.message);
  }
}

/** Reads a file a station handed over, named from the folder the tool was called in. */
export function readHandedFile(cwd, file, usage) {
  if (!file) throw new Refusal(usage);
  const path = resolve(cwd, file);
  if (!existsSync(path) || !statSync(path).isFile()) throw new Refusal(`there is no file ${file}`);
  return readFileSync(path, "utf8");
}

/** One line on what a call recorded. */
export function recorded(result) {
  if (result.events.length === 0) return "recorded nothing";
  return `recorded ${result.events.map((event) => event.type).join(", ")} (state ${result.commit})`;
}

/** A command's text: its lines, then what a person should know. */
export const withNotes = (lines, notes = []) => [...lines, ...notes.map((note) => `note: ${note}`)].join("\n");
