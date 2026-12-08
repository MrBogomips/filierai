// Shared pieces of the validation of the line's formats: the list of problems found in one file, and a reader that
// takes fields out of parsed YAML while checking them. A file is always checked whole, so that a person gets every
// problem at once and not one per run.

import { FormatError } from "./front-matter.mjs";

/** Lowercase with hyphens: the shape of every ID and name in the formats. */
export const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const TASK_ID = /^t-\d{4}$/;
/** UTC, to the second, in ISO 8601 form. */
export const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const isText = (value) => typeof value === "string" && value.trim() !== "";
/** A timestamp of the right form that is also a real moment. */
export function isTimestamp(value) {
  if (typeof value !== "string" || !TIMESTAMP.test(value)) return false;
  const moment = new Date(value);
  return !Number.isNaN(moment.getTime()) && moment.toISOString() === value.replace("Z", ".000Z");
}
export const matches = (pattern) => (value) => typeof value === "string" && pattern.test(value);
export const isOneOf = (values) => (value) => values.includes(value);

/** Marks a field with no default. */
export const REQUIRED = Symbol("required");

/** The problems found in one file, each with the path of the field it concerns. */
export class Problems {
  #file;
  #list = [];

  constructor(file) {
    this.#file = file;
  }

  add(path, message) {
    this.#list.push(`${path} ${message}`);
  }

  get count() {
    return this.#list.length;
  }

  /** @throws {FormatError} With every problem, one per line, and the list in `problems`. */
  throwIfAny() {
    if (this.#list.length === 0) return;
    const error = new FormatError(`${this.#file}: ${this.#list.map((problem) => `\n  - ${problem}`).join("")}`);
    error.problems = [...this.#list];
    throw error;
  }
}

/**
 * Reads the fields of one mapping. Every method returns the checked value, the fallback when the field is absent,
 * or undefined after recording a problem. A null field counts as absent.
 *
 * @param {Problems} problems - Where problems are recorded.
 * @param {unknown} source - The mapping, as parsed. Anything else reads as a mapping with no fields.
 * @param {string} [base] - The path of the mapping, used in the problems.
 */
export function reader(problems, source, base = "") {
  const at = (key) => (base ? `${base}.${key}` : key);
  const fields = isObject(source) ? source : {};

  function take(key, fallback, accepts, expected) {
    // Own fields only: a mapping has no "constructor" unless the file gives it one.
    const value = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (value === undefined || value === null) {
      if (fallback === REQUIRED) problems.add(at(key), "is required");
      return fallback === REQUIRED ? undefined : fallback;
    }
    if (accepts(value)) return value;
    problems.add(at(key), `must be ${expected}`);
    return undefined;
  }

  return {
    /** The path of the mapping itself. */
    base,
    at,
    has: (key) => Object.hasOwn(fields, key) && fields[key] !== undefined && fields[key] !== null,
    text: (key, fallback = REQUIRED) => take(key, fallback, isText, "a non-empty string"),
    boolean: (key, fallback = REQUIRED) => take(key, fallback, (value) => typeof value === "boolean", "true or false"),
    integer: (key, min, fallback = REQUIRED) =>
      take(key, fallback, (value) => Number.isInteger(value) && value >= min, `an integer of at least ${min}`),
    oneOf: (key, values, fallback = REQUIRED) => take(key, fallback, isOneOf(values), `one of: ${values.join(", ")}`),
    like: (key, pattern, expected, fallback = REQUIRED) => take(key, fallback, matches(pattern), expected),
    timestamp: (key) => take(key, REQUIRED, isTimestamp, "a UTC timestamp such as 2026-12-07T10:12:00Z"),
    object: (key, fallback = REQUIRED) => take(key, fallback, isObject, "a mapping"),

    /**
     * A list whose items all pass `accepts` and are all different.
     *
     * @param {string} key
     * @param {(item: unknown) => boolean} accepts
     * @param {string} expected - What an item must be, for the problem's text.
     * @param {{ fallback?: unknown, min?: number }} [options] - `min` is the least number of items.
     */
    list(key, accepts, expected, { fallback = REQUIRED, min = 0 } = {}) {
      const value = take(key, fallback, Array.isArray, "a list");
      if (!Array.isArray(value)) return value;
      let sound = true;
      value.forEach((item, index) => {
        if (accepts(item)) return;
        problems.add(`${at(key)}[${index}]`, `must be ${expected}`);
        sound = false;
      });
      if (value.length < min) {
        problems.add(at(key), min === 1 ? "must have at least one item" : `must have at least ${min} items`);
        sound = false;
      }
      const repeated = value.find((item, index) => value.indexOf(item) !== index);
      if (repeated !== undefined && typeof repeated !== "object") {
        problems.add(at(key), `lists ${JSON.stringify(repeated)} more than once`);
        sound = false;
      }
      return sound ? value : undefined;
    },
  };
}
