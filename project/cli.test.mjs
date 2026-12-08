import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { EXIT, run } from "./cli.mjs";
import { FILES, git, makeProject } from "./fixture.test-helper.mjs";

async function runIn(argv) {
  const out = [];
  const err = [];
  const status = await run(argv, { stdout: (t) => out.push(t), stderr: (t) => err.push(t) });
  return { status, out: out.join(""), err: err.join("") };
}

function withProject(changes, body) {
  return async () => {
    const project = makeProject(changes);
    try {
      await body(project);
    } finally {
      project.cleanup();
    }
  };
}

describe("usage", () => {
  it("lists the commands", async () => {
    const result = await runIn(["project", "--help"]);
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /check\s+validate/);
  });

  it("rejects another group, an unknown command and an unknown option", async () => {
    assert.equal((await runIn(["line", "check"])).status, EXIT.usage);
    assert.equal((await runIn(["project", "nope"])).status, EXIT.usage);
    assert.equal((await runIn(["project", "check", "--nope"])).status, EXIT.usage);
    assert.equal((await runIn(["project", "check", "--root"])).status, EXIT.usage);
  });
});

describe("check", () => {
  it("passes on a valid folder", withProject({}, async ({ root }) => {
    const result = await runIn(["project", "check", "--root", root]);
    assert.equal(result.status, EXIT.ok, result.out);
    assert.match(result.out, /FilierAI check: passed \(0 errors/);
  }));

  it("fails on a form error, with JSON on request", withProject(
    { "filierai/decisions/dh-0001.md": FILES["filierai/decisions/dh-0001.md"].replace("type: check", "type: x") },
    async ({ root }) => {
      const result = await runIn(["project", "check", "--json", "--root", root]);
      assert.equal(result.status, EXIT.failed);
      const data = JSON.parse(result.out);
      assert.equal(data.passed, false);
      assert.equal(data.findings[0].file, "filierai/decisions/dh-0001.md");
    },
  ));
});

describe("coverage", () => {
  it("counts the nodes by state", withProject({}, async ({ root }) => {
    const result = await runIn(["project", "coverage", "--json", "--root", root]);
    assert.equal(result.status, EXIT.ok);
    const data = JSON.parse(result.out);
    assert.equal(data.counts.decided, 2);
    assert.ok(data.counts.skipped >= 1);
    assert.ok(data.counts.unanswered > 0);
  }));

  it("lets a later session replace an earlier answer", withProject(
    {
      "filierai/interviews/2026-12-09-review/tactical.md":
        FILES["filierai/interviews/2026-12-08-start/tactical.md"].replace("outcome: skipped", "outcome: open"),
    },
    async ({ root }) => {
      const data = JSON.parse((await runIn(["project", "coverage", "--json", "--root", root])).out);
      assert.equal(data.nodes.find((row) => row.node === "tactical").state, "open");
    },
  ));
});

describe("checks", () => {
  it("selects and runs the checks of a change", withProject({}, async ({ root, write }) => {
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "start");
    write("src/Api/InstrumentsEndpoints.cs", "changed\n");
    write("src/Data/Migrations/0001.cs", "new\n");
    const result = await runIn(["project", "checks", "--run", "--root", root]);
    assert.equal(result.status, EXIT.ok, result.out);
    assert.match(result.out, /PASSED\s+c-build-test/);
    assert.match(result.out, /REVIEWER c-review-architecture: eng-skills:clean-architecture-reviewer/);
    assert.match(result.out, /STRUCTURAL data-schema: 1 paths, no decision covers it/);
  }));

  it("fails when a selected check fails", withProject(
    { "filierai/checks.md": FILES["filierai/checks.md"].replace('runs: "exit 0"', 'runs: "exit 3"') },
    async ({ root, write }) => {
      git(root, "init", "-q");
      git(root, "add", ".");
      git(root, "commit", "-q", "-m", "start");
      write("src/Api/InstrumentsEndpoints.cs", "changed\n");
      const result = await runIn(["project", "checks", "--run", "--json", "--root", root]);
      assert.equal(result.status, EXIT.failed);
      assert.equal(JSON.parse(result.out).results[0].outcome, "failed");
    },
  ));
});

describe("plugins", () => {
  it("reads a plugin list from a file and warns on what is missing", withProject({}, async ({ root }) => {
    const list = join(root, "plugins.json");
    writeFileSync(list, JSON.stringify([{ id: "eng-skills@m", version: "0.9.0", installPath: root }]));
    const result = await runIn(["project", "plugins", "--from", list]);
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /eng-skills\s+0\.9\.0\s+no-declaration/);
    assert.match(result.out, /WARNING sec-skills is not installed/);
  }));
});

describe("frictions", () => {
  it("checks one commit message", withProject({}, async ({ root }) => {
    const file = join(root, "MSG");
    writeFileSync(file, "fix: x\n\nFilierai-Divergence: patterns/endpoint\nFilierai-Cause: bad\n");
    const result = await runIn(["project", "frictions", "--message-file", file]);
    assert.equal(result.status, EXIT.failed);
    assert.match(result.out, /Filierai-Cause must be one of/);
  }));
});
