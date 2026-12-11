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

/** A project with the line's configuration and a `filierai/` folder the floor rules can be matched against. */
export function projectFiles() {
  const entry = (header, body = "") => `---\n${header.trim()}\n---\n${body}`;
  return {
    ...lineFiles(),
    "src/Orders/Order.cs": "class Order {}\n",
    "src/Orders/Migrations/001.sql": "create table orders ();\n",
    "src/Billing/Invoice.cs": "class Invoice {}\n",
    "tests/Architecture/LayerTests.cs": "class LayerTests {}\n",
    "Directory.Packages.props": "<Project />\n",
    "docs/intro.md": "# Intro\n",
    "filierai/README.md": entry('format: "0.1"\ntaxonomy: "0.6"\nplugins: []\nphases: []', "\n# FilierAI in this project\n"),
    "filierai/checks.md": entry(`
checks:
  - {id: c-build-test, when_touching: ["src/**"], runs: "./check.sh", type: computational, decisions: [dh-0027]}
structural:
  - {category: data-schema, when_touching: ["src/**/Migrations/**"]}`),
    "filierai/decisions/dh-0027.md": entry("id: dh-0027\ntitle: Build and tests\ntype: check\nstatus: confirmed\nstructural: false\narea: orders\ndecided_by: orders-owner\ndate: 2026-01-12\nsources: [interviews/2026-01-12-start/setup.line]\nrealized_by: [filierai/checks.md]"),
    "filierai/decisions/dh-0009.md": entry(
      "id: dh-0009\ntitle: One schema per module\ntype: other\nstatus: confirmed\nstructural: true\nstructural_category: data-schema\narea: orders\ndecided_by: orders-owner\ndate: 2026-01-12\nsources: [interviews/2026-01-12-start/setup.line]\nrealized_by: [filierai/checks.md]",
    ),
    "filierai/decisions/dh-0033.md": entry("id: dh-0033\ntitle: Tasks lock the decisions and patterns they declare\ntype: other\nstatus: confirmed\nstructural: false\narea: orders\ndecided_by: orders-owner\ndate: 2026-01-12\nsources: [interviews/2026-01-12-start/setup.line]\nrealized_by: [filierai/line.md]"),
    "filierai/interviews/2026-01-12-start/setup.line.md": entry("node: setup.line\noutcome: decided\nanswer: the defaults of the line\nauthor: orders-owner\narea: orders\ndate: 2026-01-12"),
    "filierai/patterns/aggregate-access.md": entry(
      "pattern: aggregate-access\nrules: [DDD-A1]\nreference: src/Orders/Order.cs:1\ncommit: abc1234\nstatus: confirmed\nverification: [tests/Architecture/LayerTests.cs:1]\narea: orders\nowner: orders-owner\napplies_to: the aggregates of the orders module\nlast_reviewed: 2026-01-12",
    ),
  };
}

/** The account that holds the role orders-owner in the role map of the formats document. */
export const OWNER = { account: "example-user", role: "orders-owner" };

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
