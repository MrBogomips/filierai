// Frictions: cases of an agent departing from a pattern or a decision, recorded as two trailers in the commit that
// corrects them. This module checks the trailers of one message and gathers the signals from the history; it never
// starts a revision of the folder on its own.

import { spawnSync } from "node:child_process";
import { FRICTION_CAUSES, ID, TRAILER } from "./formats.mjs";

/**
 * Reads the friction trailers of a commit message and checks their form. A message may carry several frictions, as
 * the squash of a task's commits does: each is a pair of adjacent friction trailers, one `Filierai-Divergence` and one
 * `Filierai-Cause`, in either order. Other trailers between pairs are ignored.
 *
 * @param {string} message - The whole commit message.
 * @returns {{ frictions: { divergence: string, cause: string }[], problems: string[] }} The well-formed frictions,
 *   in their order, and what is wrong. When there are problems, `frictions` is empty: the message is malformed as a
 *   whole. A message with no friction trailer has neither.
 */
export function readTrailers(message) {
  const trailers = [];
  for (const line of trailerBlock(message)) {
    const match = /^([A-Za-z-]+):\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (key === TRAILER.divergence.toLowerCase()) trailers.push({ divergence: match[2] });
    if (key === TRAILER.cause.toLowerCase()) trailers.push({ cause: match[2] });
  }
  const pairs = [];
  const problems = [];
  for (let i = 0; i < trailers.length; i += 1) {
    const [first, next] = [trailers[i], trailers[i + 1]];
    if (next && ("divergence" in first) !== ("divergence" in next)) {
      pairs.push({ ...first, ...next });
      i += 1;
    } else if ("divergence" in first) {
      problems.push(`${TRAILER.divergence} without ${TRAILER.cause}`);
    } else {
      problems.push(`${TRAILER.cause} without ${TRAILER.divergence}`);
    }
  }
  pairs.forEach((pair, index) => {
    const label = pairs.length > 1 ? `friction ${index + 1}: ` : "";
    problems.push(...pairProblems(pair).map((problem) => label + problem));
  });
  return { frictions: problems.length > 0 ? [] : pairs, problems };
}

/**
 * Gathers the frictions recorded in a range of commits.
 *
 * @param {{ hash: string, message: string }[]} commits - The commits. A commit may carry several frictions; a
 *   malformed one counts none.
 * @returns {{
 *   frictions: { hash: string, divergence: string, cause: string }[],
 *   malformed: { hash: string, problems: string[] }[],
 *   byEntry: { entry: string, count: number, causes: Record<string, number> }[],
 * }} The frictions, the malformed ones, and a count by entry, most frequent first.
 */
export function gatherFrictions(commits) {
  const frictions = [];
  const malformed = [];
  for (const commit of commits) {
    const { frictions: found, problems } = readTrailers(commit.message);
    if (problems.length > 0) malformed.push({ hash: commit.hash, problems });
    for (const { divergence, cause } of found) frictions.push({ hash: commit.hash, divergence, cause });
  }
  const counts = new Map();
  for (const friction of frictions) {
    const entry = counts.get(friction.divergence) ?? { entry: friction.divergence, count: 0, causes: {} };
    entry.count += 1;
    entry.causes[friction.cause] = (entry.causes[friction.cause] ?? 0) + 1;
    counts.set(friction.divergence, entry);
  }
  const byEntry = [...counts.values()].sort((a, b) => b.count - a.count || a.entry.localeCompare(b.entry));
  return { frictions, malformed, byEntry };
}

/**
 * Reads the commits of a range from git.
 *
 * @param {string} root - The repository.
 * @param {string} range - A revision range, such as `origin/main..HEAD`, or a single revision.
 * @returns {{ hash: string, message: string }[]} The commits, newest first.
 */
export function readCommits(root, range) {
  const result = spawnSync("git", ["log", "--format=%H%x00%B%x1e", range], { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    const error = new Error(`git log ${range}: ${result.stderr.trim() || "failed"}`);
    error.expected = true;
    throw error;
  }
  return result.stdout
    .split("\x1e")
    .map((record) => record.replace(/^\n/, ""))
    .filter((record) => record.includes("\x00"))
    .map((record) => {
      const [hash, message] = record.split("\x00");
      return { hash, message };
    });
}

// The trailers are the last paragraph of the message.
function trailerBlock(message) {
  const paragraphs = String(message).replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
  return paragraphs.length > 1 ? paragraphs.at(-1).split("\n") : [];
}

function pairProblems({ divergence, cause }) {
  const problems = [];
  if (!isEntry(divergence)) {
    problems.push(`${TRAILER.divergence} names a pattern (patterns/<name>) or a decision (dh-0000), not "${divergence}"`);
  }
  if (!FRICTION_CAUSES.includes(cause)) problems.push(`${TRAILER.cause} must be one of: ${FRICTION_CAUSES.join(", ")}`);
  return problems;
}

function isEntry(value) {
  return ID.decision.test(value) || /^patterns\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}
