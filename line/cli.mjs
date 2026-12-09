// Entry of the line's command-line tool: `filierai line <command>`. It finds the command, runs it and turns its
// result or its refusal into output and an exit status. The commands themselves live in their own modules.

import { readFileSync } from "node:fs";
import { hook } from "./commands-hooks.mjs";
import { abandon, answer, end, gate, next, request, restart, start, store } from "./commands-chain.mjs";
import { confirm, declare, enter, propose } from "./commands-intake.mjs";
import { board, show } from "./commands-board.mjs";
import { merge } from "./commands-merge.mjs";
import { checks, verdict } from "./commands-review.mjs";
import { check, init, rebuild } from "./commands.mjs";
import { github } from "./platform.mjs";

export const EXIT = Object.freeze({ ok: 0, failed: 1, usage: 2 });

const GROUP = "line";
const USAGE = `usage: filierai ${GROUP} <command> [--json] [arguments] [-- arguments]`;

/**
 * The commands of the tool, by name. Each has a one-line `summary` and an async `run({ args, json, cwd })` that
 * returns `{ text, data }`: the text is printed for a person, the data as JSON with `--json`; `cwd` is the folder
 * the tool was called in. A command refuses a request
 * by throwing an error with `expected: true`; any other error is a defect and is not caught here.
 */
export const COMMANDS = Object.freeze({
  abandon,
  answer,
  board,
  check,
  checks,
  confirm,
  declare,
  end,
  enter,
  gate,
  hook,
  init,
  merge,
  next,
  propose,
  rebuild,
  request,
  restart,
  show,
  start,
  store,
  verdict,
});

/**
 * Runs the tool.
 *
 * @param {string[]} argv - The arguments after the executable's name.
 * @param {{ stdout: (text: string) => void, stderr: (text: string) => void, cwd?: string }} io - Where the output
 *   goes, and the folder the tool was called in when it is not the process's.
 * @param {Record<string, { summary: string, run: Function }>} [commands] - The commands to choose from.
 * @returns {Promise<number>} The exit status: 0 done, 1 the command refused, 2 the call was malformed.
 */
export async function run(argv, io, commands = COMMANDS) {
  const [group, ...rest] = argv;
  if (group === undefined) return usageError(io, commands);
  if (group !== GROUP) return usageError(io, commands, `unknown group "${group}"`);

  // Everything after a lone -- is an argument of the command, whatever it looks like.
  const separator = rest.indexOf("--");
  const before = separator === -1 ? rest : rest.slice(0, separator);
  const after = separator === -1 ? [] : rest.slice(separator + 1);
  const json = before.includes("--json");
  const [name, ...own] = before.filter((argument) => argument !== "--json");
  const args = separator === -1 ? own : [...own, "--", ...after];

  if (name === undefined) return usageError(io, commands);
  if (name === "--help") {
    io.stdout(`${USAGE}\n\n${listCommands(commands)}`);
    return EXIT.ok;
  }
  if (name === "--version") {
    io.stdout(`${pluginVersion()}\n`);
    return EXIT.ok;
  }
  if (!Object.hasOwn(commands, name)) return usageError(io, commands, `unknown command "${name}"`);

  // Asked before a lone --, --help is a question about the command: the command does not run.
  if (own.includes("--help")) {
    io.stdout(`filierai ${GROUP} ${name}: ${commands[name].summary}\n`);
    return EXIT.ok;
  }

  try {
    const cwd = io.cwd ?? process.cwd();
    const result = await commands[name].run({ args, json, cwd, platform: io.platform ?? github(cwd), stdin: io.stdin });
    if (json) io.stdout(`${JSON.stringify(result.data)}\n`);
    else if (result.text !== "") io.stdout(`${result.text}\n`);
    // A command that did its work and found that the task does not go on, such as a gate that holds.
    return result.failed ? EXIT.failed : EXIT.ok;
  } catch (error) {
    if (!error?.expected) throw error;
    if (json) io.stdout(`${JSON.stringify({ error: error.message })}\n`);
    else io.stderr(`filierai ${GROUP} ${name}: ${error.message}\n`);
    return EXIT.failed;
  }
}

function usageError(io, commands, problem) {
  const lines = problem ? [`filierai: ${problem}`, USAGE] : [USAGE];
  io.stderr(`${lines.join("\n")}\n\n${listCommands(commands)}`);
  return EXIT.usage;
}

function listCommands(commands) {
  const names = Object.keys(commands).sort();
  if (names.length === 0) return "No commands yet.\n";
  const width = Math.max(...names.map((name) => name.length));
  return `Commands:\n${names.map((name) => `  ${name.padEnd(width)}  ${commands[name].summary}\n`).join("")}`;
}

// The plugin manifest is the only place that states the version.
function pluginVersion() {
  const manifest = new URL("../.claude-plugin/plugin.json", import.meta.url);
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}
