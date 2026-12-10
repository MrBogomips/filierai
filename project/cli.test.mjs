import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

describe("checks against the base", () => {
  it("runs the base's command, not the one the change wrote, and reports the change", withProject({}, async ({ root, write }) => {
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "start");
    write("filierai/checks.md", FILES["filierai/checks.md"].replace('runs: "exit 0"', 'runs: "exit 9"'));
    write("src/Api/InstrumentsEndpoints.cs", "changed\n");
    const result = await runIn(["project", "checks", "--run", "--json", "--root", root]);
    const data = JSON.parse(result.out);
    assert.equal(data.results[0].outcome, "passed");
    assert.deepEqual(data.changed, ["c-build-test"]);
    assert.equal(result.status, EXIT.failed);
  }));

  it("does not run a check the change adds", withProject({}, async ({ root, write }) => {
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "start");
    const added = '  - id: c-added\n    when_touching: ["src/**"]\n    runs: "exit 0"\n    type: computational\n';
    write("filierai/checks.md", FILES["filierai/checks.md"].replace("structural:", `${added}structural:`));
    write("src/Api/InstrumentsEndpoints.cs", "changed\n");
    const result = await runIn(["project", "checks", "--run", "--root", root]);
    assert.match(result.out, /NOT-RUN\s+c-added/);
    assert.match(result.out, /ADDED c-added/);
    assert.equal(result.status, EXIT.failed);
  }));

  it("matches paths from the project root when the project is a subfolder", withProject({}, async ({ root }) => {
    const outer = mkdtempSync(join(tmpdir(), "filierai-outer-"));
    try {
      const app = join(outer, "app");
      cpSync(root, app, { recursive: true });
      git(outer, "init", "-q");
      git(outer, "add", ".");
      git(outer, "commit", "-q", "-m", "start");
      writeFileSync(join(app, "src/Api/InstrumentsEndpoints.cs"), "changed\n");
      writeFileSync(join(app, "src/Api/New.cs"), "new\n");
      const result = await runIn(["project", "checks", "--json", "--root", app]);
      const data = JSON.parse(result.out);
      assert.deepEqual(data.paths, ["src/Api/InstrumentsEndpoints.cs", "src/Api/New.cs"]);
      assert.equal(data.computational[0].id, "c-build-test");
    } finally {
      rmSync(outer, { recursive: true, force: true });
    }
  }));
});

describe("checks on a malformed map", () => {
  it("refuses a checks map whose structural is not a list", withProject(
    { "filierai/checks.md": FILES["filierai/checks.md"].replace(
      '  - category: data-schema\n    when_touching: ["src/**/Migrations/**"]',
      '  data-schema:\n    when_touching: ["src/**/Migrations/**"]') },
    async ({ root }) => {
      git(root, "init", "-q");
      git(root, "add", ".");
      git(root, "commit", "-q", "-m", "start");
      const result = await runIn(["project", "checks", "--root", root]);
      assert.equal(result.status, EXIT.failed);
      assert.match(result.err, /structural must be a list/);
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

  it("compares the plugins the project enables with the installs that apply to it", withProject({}, async ({ root }) => {
    mkdirSync(join(root, ".claude", "marketplace", ".claude-plugin"), { recursive: true });
    writeFileSync(join(root, ".claude", "settings.json"), JSON.stringify({
      extraKnownMarketplaces: { ref: { source: { source: "directory", path: "./.claude/marketplace" } } },
      enabledPlugins: { "eng-skills@ref": true, "sec-skills@ref": true },
    }));
    writeFileSync(join(root, ".claude", "marketplace", ".claude-plugin", "marketplace.json"), JSON.stringify({
      name: "ref", plugins: [{ name: "eng-skills", source: { source: "github", repo: "o/e", ref: "eng-skills--v0.10.0" } }],
    }));
    const list = join(root, "plugins.json");
    writeFileSync(list, JSON.stringify([
      { id: "eng-skills@mrbogomips", version: "0.11.0", scope: "user", installPath: root },
      { id: "sec-skills@ref", version: "0.1.0", scope: "project", projectPath: "/another/project", installPath: root },
    ]));
    const result = await runIn(["project", "plugins", "--json", "--from", list, "--root", root]);
    const rows = Object.fromEntries(JSON.parse(result.out).plugins.map((p) => [p.name, p]));
    assert.equal(rows["eng-skills"].project.state, "other-source");
    assert.equal(rows["eng-skills"].source, "mrbogomips");
    assert.equal(rows["sec-skills"].status, "not-installed");
    assert.equal(rows["sec-skills"].project.state, "not-installed");
    assert.equal(rows["ui-skills"].project, null);
  }));

  it("says which node replaces a retired node a plugin declares", withProject({}, async ({ root }) => {
    const path = join(root, "ui-skills");
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "filierai.yml"), 'contract: "0.3"\nskills:\n  ddd:\n    nodes: [tactical.persistence]\n');
    const list = join(root, "plugins.json");
    writeFileSync(list, JSON.stringify([{ id: "ui-skills@m", version: "0.2.0", installPath: path }]));
    const text = await runIn(["project", "plugins", "--from", list, "--root", root]);
    assert.match(text.out, /ui-skills:ddd declares tactical\.persistence, retired: read as persistence\.data-access/);
    const json = await runIn(["project", "plugins", "--json", "--from", list, "--root", root]);
    const ui = JSON.parse(json.out).plugins.find((p) => p.name === "ui-skills");
    assert.deepEqual(ui.retired, [{ skill: "ddd", node: "tactical.persistence", replaced_by: "persistence.data-access" }]);
  }));

  it("keeps a plugin folder ahead of the project's own install", withProject({}, async ({ root }) => {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "eng-skills@ref": true } }));
    const list = join(root, "plugins.json");
    writeFileSync(list, JSON.stringify([
      { id: "eng-skills@plugin-dir", version: "0.12.0", installPath: root },
      { id: "eng-skills@ref", version: "0.10.0", scope: "user", installPath: root },
    ]));
    const result = await runIn(["project", "plugins", "--json", "--from", list, "--root", root]);
    const eng = JSON.parse(result.out).plugins.find((p) => p.name === "eng-skills");
    assert.deepEqual([eng.version, eng.source, eng.project.state], ["0.12.0", null, "installed"]);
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

  it("lists each friction of a message that carries several", withProject({}, async ({ root }) => {
    const file = join(root, "MSG");
    writeFileSync(file, "feat: x\n\nFilierai-Divergence: patterns/endpoint\nFilierai-Cause: missing-rule\nFilierai-Divergence: dh-0001\nFilierai-Cause: other\n");
    const result = await runIn(["project", "frictions", "--message-file", file]);
    assert.equal(result.status, EXIT.ok);
    assert.match(result.out, /Friction: patterns\/endpoint \(missing-rule\)\nFriction: dh-0001 \(other\)/);
  }));
});

describe("checks of a map a person read", () => {
  const added = '  - id: c-added\n    when_touching: ["src/**"]\n    runs: "exit 0"\n    type: computational\n';
  const start = (root) => {
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "start");
  };

  it("names the map and gives the checks the change added, rewrote or removed, whole", withProject({}, async ({ root, write }) => {
    start(root);
    write("filierai/checks.md", FILES["filierai/checks.md"].replace('runs: "exit 0"', 'runs: "exit 9"').replace("structural:", `${added}structural:`));
    const data = JSON.parse((await runIn(["project", "checks", "--json", "--root", root])).out);
    assert.match(data.map, /^[0-9a-f]{40,64}\/[0-9a-f]{40,64}$/);
    assert.equal(data.approved, false);
    assert.deepEqual(data.added, ["c-added"]);
    assert.equal(data.details.added[0].runs, "exit 0");
    assert.equal(data.details.changed[0].before.runs, "exit 0");
    assert.equal(data.details.changed[0].after.runs, "exit 9");
  }));

  it("reports a check the change adds even when the diff selects none", withProject({}, async ({ root, write }) => {
    start(root);
    write("filierai/checks.md", FILES["filierai/checks.md"].replace("structural:", `${added.replace("src/**", "nowhere/**")}structural:`));
    const result = await runIn(["project", "checks", "--run", "--json", "--root", root]);
    assert.deepEqual(JSON.parse(result.out).added, ["c-added"]);
  }));

  it("runs the change's checks when it is the map a person read", withProject({}, async ({ root, write }) => {
    start(root);
    write("filierai/checks.md", FILES["filierai/checks.md"].replace("structural:", `${added}structural:`));
    write("src/Api/InstrumentsEndpoints.cs", "changed\n");
    const { map } = JSON.parse((await runIn(["project", "checks", "--json", "--root", root])).out);
    const result = await runIn(["project", "checks", "--run", "--json", "--approved", map, "--root", root]);
    const data = JSON.parse(result.out);
    assert.equal(result.status, EXIT.ok, result.out);
    assert.equal(data.approved, true);
    assert.deepEqual(data.added, []);
    assert.equal(data.results.find((check) => check.id === "c-added").outcome, "passed");
  }));

  it("trusts nothing new when the map changed since a person read it", withProject({}, async ({ root, write }) => {
    start(root);
    write("filierai/checks.md", FILES["filierai/checks.md"].replace("structural:", `${added}structural:`));
    write("src/Api/InstrumentsEndpoints.cs", "changed\n");
    const { map } = JSON.parse((await runIn(["project", "checks", "--json", "--root", root])).out);
    write("filierai/checks.md", FILES["filierai/checks.md"].replace("structural:", `${added.replace("exit 0", "exit 5")}structural:`));
    const result = await runIn(["project", "checks", "--run", "--approved", map, "--root", root]);
    assert.equal(result.status, EXIT.failed);
    assert.match(result.out, /changed since a person read it/);
    assert.match(result.out, /NOT-RUN\s+c-added/);
  }));
});
