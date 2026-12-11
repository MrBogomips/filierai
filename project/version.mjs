// `filierai version`: the version of FilierAI installed and whether it is the latest release, in one message that
// reads the same every time. The latest release is the highest `filierai--v<x.y.z>` tag of the repository, read with
// `git ls-remote`: every 0.x release is a prerelease, which the hosting platform's "latest release" leaves out. When
// the tags cannot be read (no network, no git) the message says so and the command still succeeds. It imports only
// Node's own modules, like the doctor, so that it answers when the plugin's dependency is missing.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EXIT = Object.freeze({ ok: 0, usage: 2 });
export const REPOSITORY = "https://github.com/MrBogomips/filierai";
export const UPDATE = "claude plugin marketplace update mrbogomips && claude plugin update filierai@mrbogomips";

const TAG = /^refs\/tags\/filierai--v(\d+)\.(\d+)\.(\d+)$/;
const TIMEOUT_MS = 5000;
const USAGE = "usage: filierai version [--json]";

/**
 * @typedef {{ status: number | null, stdout: string, stderr: string, error?: Error }} ExecResult
 * @typedef {{ installed: string, latest: string | null, state: string, reason?: string, message: string }} Report
 */

/**
 * The highest release in the output of `git ls-remote --tags`, or null when it names none.
 *
 * @param {string} output - The lines of `git ls-remote`, `<sha>\t<ref>` each.
 * @returns {string | null} The version, as `x.y.z`.
 */
export function latestTag(output) {
  const versions = String(output)
    .split("\n")
    .map((line) => line.split("\t")[1]?.trim().match(TAG))
    .filter(Boolean)
    .map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  if (versions.length === 0) return null;
  versions.sort(compare);
  return versions.at(-1).join(".");
}

function compare(a, b) {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

const parse = (version) => String(version).split(".").map(Number);

/**
 * Compares the installed version with the latest release and writes the message.
 *
 * @param {string} installed - The version in the plugin manifest.
 * @param {ExecResult} lsRemote - The result of `git ls-remote --tags` on the repository.
 * @returns {Report} What the command prints.
 */
export function report(installed, lsRemote) {
  const head = `FilierAI ${installed} is installed`;
  const failure = unreachable(lsRemote);
  const latest = failure ? null : latestTag(lsRemote.stdout);
  if (failure || !latest) {
    const reason = failure ?? "the repository lists no release";
    return { installed, latest: null, state: "unchecked", reason,
      message: `${head}. Whether it is the latest release could not be checked: ${reason}.` };
  }
  const order = compare(parse(installed), parse(latest));
  if (order === 0) return { installed, latest, state: "latest", message: `${head}: it is the latest release.` };
  if (order > 0) {
    return { installed, latest, state: "ahead", message: `${head}, newer than the latest release, ${latest}.` };
  }
  return { installed, latest, state: "outdated",
    message: `${head}; the latest release is ${latest}. To update it: ${UPDATE}` };
}

// Why the tags could not be read, in a few words, or null when they could.
function unreachable(result) {
  if (result.error) return result.error.code === "ETIMEDOUT" ? "the repository did not answer in time" : "git could not run";
  if (result.status !== 0) return "the repository could not be reached";
  return null;
}

function defaultExec(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8", timeout: TIMEOUT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", error: result.error };
}

/**
 * Runs `filierai version`.
 *
 * @param {string[]} argv - The arguments, starting with `version`.
 * @param {{ stdout: (text: string) => void, stderr: (text: string) => void }} io - Where to write.
 * @param {{ exec?: typeof defaultExec, pluginRoot?: string }} [overrides] - For the tests.
 * @returns {number} The exit status: 0, also when the latest release could not be checked.
 */
export function run(argv, io, overrides = {}) {
  const args = argv.slice(1);
  let json = false;
  for (const arg of args) {
    if (arg === "--json") json = true;
    else if (arg === "--help") {
      io.stdout(`${USAGE}\n`);
      return EXIT.ok;
    } else {
      io.stderr(`filierai version: unknown option "${arg}"\n${USAGE}\n`);
      return EXIT.usage;
    }
  }
  const exec = overrides.exec ?? defaultExec;
  const pluginRoot = overrides.pluginRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const installed = JSON.parse(readFileSync(join(pluginRoot, ".claude-plugin", "plugin.json"), "utf8")).version;
  const result = report(installed, exec("git", ["ls-remote", "--tags", REPOSITORY, "refs/tags/filierai--v*"]));
  io.stdout(json ? `${JSON.stringify(result)}\n` : `${result.message}\n`);
  return EXIT.ok;
}
