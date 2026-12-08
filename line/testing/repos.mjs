// Test helper: temporary git repositories for the tests of the state branch. Importing it cuts git off from the
// configuration of the machine, so that a test never depends on it and never touches a real repository.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { INHERITED } from "../git.mjs";
import { docExample } from "./doc-examples.mjs";

Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Line Test",
  GIT_AUTHOR_EMAIL: "line@example.com",
  GIT_COMMITTER_NAME: "Line Test",
  GIT_COMMITTER_EMAIL: "line@example.com",
});

// A test run started by a git hook inherits the variables that point git at the hook's repository.
for (const name of INHERITED) delete process.env[name];

export const INTEGRATION = "dev";
export const STATE = "filierai-line";

/** Runs git in a folder and returns what it printed; fails the test when git fails. */
export function gitIn(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
}

/** Writes files, given as a mapping of paths to contents, under a folder. */
export function writeFiles(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** The files of a project the line can run on: the examples of the formats document. */
export function lineFiles() {
  return { "filierai/line.md": docExample("1. Line configuration"), "filierai/roles.md": docExample("5. Role map") };
}

/**
 * Creates a project with an integration branch that holds the line's configuration.
 *
 * @param {import("node:test").TestContext} t - The test, which removes the folders when it ends.
 * @param {{ remote?: boolean, files?: Record<string, string> }} [options] - `remote`: with a bare remote named
 *   origin, the default. `files`: the files of the first commit, instead of a valid configuration.
 * @returns {{ root: string, checkout: string, remote: string | null, clone: (name: string) => string }} `clone`
 *   makes another checkout of the same remote.
 */
export function makeProject(t, { remote = true, files = lineFiles() } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filierai-line-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const checkout = join(root, "project");
  gitIn(root, "init", "--quiet", "--initial-branch", INTEGRATION, "project");
  writeFiles(checkout, files);
  gitIn(checkout, "add", "--all");
  gitIn(checkout, "commit", "--quiet", "-m", "start");

  const bare = remote ? join(root, "remote.git") : null;
  if (remote) {
    gitIn(root, "init", "--quiet", "--bare", "--initial-branch", INTEGRATION, "remote.git");
    gitIn(checkout, "remote", "add", "origin", bare);
    gitIn(checkout, "push", "--quiet", "--set-upstream", "origin", INTEGRATION);
  }
  const clone = (name) => {
    gitIn(root, "clone", "--quiet", bare, name);
    return join(root, name);
  };
  return { root, checkout, remote: bare, clone };
}
