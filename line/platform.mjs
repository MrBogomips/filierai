// The hosting platform, behind one small module: what the line asks of it, and GitHub's answer through its
// command-line client. Tests replace it with a stand-in, so that none needs the network.

import { spawnSync } from "node:child_process";
import { Refusal } from "./git.mjs";

/**
 * @typedef {object} Platform
 * @property {string} name
 * @property {() => string} account - The login of the account that is signed in.
 */

/**
 * GitHub, through `gh`.
 *
 * @param {string} cwd - The folder `gh` runs in.
 * @returns {Platform}
 */
export function github(cwd) {
  return {
    name: "github",
    account() {
      const result = spawnSync("gh", ["api", "user", "--jq", ".login"], { cwd, encoding: "utf8" });
      const login = result.status === 0 ? result.stdout.trim() : "";
      if (login === "") {
        const detail = result.error?.message ?? result.stderr?.trim().split("\n").at(-1) ?? "";
        throw new Refusal(`the tool cannot tell which GitHub account is signed in: run gh auth status${detail ? ` (${detail})` : ""}`);
      }
      return login;
    },
  };
}

/** A stand-in for tests and scripted runs: the account is the one it is given. */
export function standIn(account) {
  return { name: "stand-in", account: () => account };
}
