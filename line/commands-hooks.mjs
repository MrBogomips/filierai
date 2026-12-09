// The command the plugin's hooks call: hook <name>, with the hook's input on standard input. See hooks/hooks.json.

import { readFileSync } from "node:fs";
import { read } from "./command-helpers.mjs";
import { Refusal } from "./git.mjs";
import { HOOKS } from "./hooks.mjs";

export const hook = {
  summary: "Answers a hook of the agent runtime, from its input on standard input: hook subagent-stop|state-guard",
  async run({ args, cwd, stdin }) {
    const [name] = read(args).positionals;
    if (!Object.hasOwn(HOOKS, name)) throw new Refusal(`"${name ?? ""}" is not a hook the line answers: ${Object.keys(HOOKS).join(", ")}`);
    let output = null;
    try {
      const text = stdin ?? (process.stdin.isTTY ? "" : readFileSync(0, "utf8"));
      const input = text.trim() === "" ? {} : JSON.parse(text);
      output = HOOKS[name]({ cwd, ...input });
    } catch {
      // A hook runs in every session of every project that has the plugin: where there is no line, the state is
      // locked, or anything else goes wrong, it says nothing and the session goes on. The tool checks again.
      output = null;
    }
    return { text: output ? JSON.stringify(output) : "", data: output };
  },
};
