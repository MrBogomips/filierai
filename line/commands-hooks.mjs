// The command the plugin's hooks call: hook <name>, with the hook's input on standard input. See hooks/hooks.json.

import { readFileSync } from "node:fs";
import { isatty } from "node:tty";
import { HOOKS } from "./hooks.mjs";

export const hook = {
  summary: "Answers a hook of the agent runtime, from its input on standard input: hook subagent-stop|state-guard",
  async run({ args, cwd, stdin }) {
    let output = null;
    try {
      const [name] = args;
      // The whole input is read before anything else: `process.stdin` would make the read give up on a caller
      // that is still writing.
      const text = stdin ?? (isatty(0) ? "" : readFileSync(0, "utf8"));
      const input = text.trim() === "" ? {} : JSON.parse(text);
      output = Object.hasOwn(HOOKS, name) ? HOOKS[name]({ cwd, ...input }) : null;
    } catch {
      // A hook runs in every session of every project that has the plugin: where there is no line, the state is
      // locked, or anything else goes wrong, it says nothing and the session goes on. The tool checks again.
      output = null;
    }
    return { text: output ? JSON.stringify(output) : "", data: output };
  },
};
