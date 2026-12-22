import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { methodByNode, pluginDirArgs, retiredNodes, readDeclarations, readPluginDirs, SUITE_PLUGINS } from "./plugins.mjs";
import { readTaxonomy } from "./taxonomy.mjs";

const dir = mkdtempSync(join(tmpdir(), "filierai-plugins-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function install(name, declaration) {
  const path = join(dir, name);
  mkdirSync(path, { recursive: true });
  if (declaration !== undefined) writeFileSync(join(path, "filierai.yml"), declaration);
  return path;
}

const engSkills = install(
  "eng-skills",
  `contract: "0.4"
principles: "0.5"
taxonomy: "0.6"
skills:
  clean-architecture:
    capabilities: [C1, C2]
    rule_prefixes: [CA-D]
    nodes: [code.layering, code.dependency-rule]
decisions_register: adr
`,
);
const byName = (rows, name) => rows.find((row) => row.name === name);

describe("reading declarations", () => {
  it("has one row per plugin of the suite, installed or not", () => {
    const rows = readDeclarations([]);
    assert.deepEqual(rows.map((row) => row.name), [...SUITE_PLUGINS]);
    assert.ok(rows.every((row) => row.status === "not-installed" && row.warning));
  });

  it("reads the versions and the skills of a declaration it can read", () => {
    const rows = readDeclarations([{ id: "eng-skills@market", version: "0.10.0", installPath: engSkills }]);
    const row = byName(rows, "eng-skills");
    assert.equal(row.status, "ok");
    assert.equal(row.warning, null);
    assert.deepEqual([row.version, row.contract, row.principles, row.taxonomy], ["0.10.0", "0.4", "0.5", "0.6"]);
    assert.deepEqual(row.skills["clean-architecture"].nodes, ["code.layering", "code.dependency-rule"]);
  });

  it("warns, and goes on, on a plugin without a declaration", () => {
    const path = install("sec-skills");
    const row = byName(readDeclarations([{ id: "sec-skills@m", version: "0.1.0", installPath: path }]), "sec-skills");
    assert.equal(row.status, "no-declaration");
    assert.match(row.warning, /sec-skills 0.1.0 has no filierai.yml/);
  });

  it("reads a plugin on contract 0.3 next to one on 0.4, with a warning and not an error", () => {
    const older = install("ui-skills", 'contract: "0.3"\nprinciples: "0.3"\ntaxonomy: "0.5"\nskills:\n  ddd:\n    nodes: [tactical.persistence]\n');
    const rows = readDeclarations([
      { id: "eng-skills@m", installPath: engSkills },
      { id: "ui-skills@m", installPath: older },
    ]);
    assert.equal(byName(rows, "eng-skills").warning, null);
    const row = byName(rows, "ui-skills");
    assert.equal(row.status, "ok");
    assert.match(row.warning, /contract 0\.3, earlier than 0\.4/);
  });

  it("reads plugins on contracts 0.4 and 0.5 side by side, neither with a warning", () => {
    const newer = install("ops-skills-0-5", 'contract: "0.5"\nprinciples: "0.5"\ntaxonomy: "0.7"\nskills:\n  observability:\n    capabilities: [C1]\n    nodes: [operations.logging]\n');
    const rows = readDeclarations([
      { id: "eng-skills@m", installPath: engSkills },
      { id: "ops-skills@m", installPath: newer },
    ]);
    assert.deepEqual(["eng-skills", "ops-skills"].map((name) => [byName(rows, name).contract, byName(rows, name).status, byName(rows, name).warning]),
      [["0.4", "ok", null], ["0.5", "ok", null]]);
  });

  it("reads the optional capability C10 where a skill declares it", () => {
    const path = install("eng-skills-c10", 'contract: "0.5"\nskills:\n  domain-kb:\n    capabilities: [C1, C10]\n    nodes: [domain.language]\n');
    const row = byName(readDeclarations([{ id: "eng-skills@m", installPath: path }]), "eng-skills");
    assert.deepEqual([row.status, row.warning, row.skills["domain-kb"].capabilities], ["ok", null, ["C1", "C10"]]);
  });

  it("warns on a contract version it does not read", () => {
    const path = install("ops-skills", 'contract: "9.0"\n');
    const row = byName(readDeclarations([{ id: "ops-skills@m", installPath: path }]), "ops-skills");
    assert.equal(row.status, "unknown-contract");
    assert.match(row.warning, /contract 9.0/);
  });

  it("warns on a declaration that is not YAML", () => {
    const path = install("ui-skills", "contract: [\n");
    const row = byName(readDeclarations([{ id: "ui-skills@m", installPath: path }]), "ui-skills");
    assert.equal(row.status, "unreadable");
  });

  it("tells a disabled plugin from a missing one", () => {
    const rows = readDeclarations([{ id: "eng-skills@m", installPath: engSkills, enabled: false }]);
    assert.equal(byName(rows, "eng-skills").status, "disabled");
  });
});

describe("method by node", () => {
  it("maps each declared node to its plugin and skill", () => {
    const rows = readDeclarations([{ id: "eng-skills@m", installPath: engSkills }]);
    assert.equal(methodByNode(rows).get("code.layering"), "eng-skills:clean-architecture");
    assert.equal(methodByNode(rows).has("tactical"), false);
  });

  it("gives the method a plugin declares on a retired node to the node that replaces it", () => {
    const older = install("ui-skills-0-3", 'contract: "0.3"\nskills:\n  ddd:\n    nodes: [tactical.persistence]\n');
    const rows = readDeclarations([{ id: "ui-skills@m", installPath: older }]);
    const { nodes } = readTaxonomy();
    const methods = methodByNode(rows, nodes);
    assert.equal(methods.get("persistence.data-access"), "ui-skills:ddd");
    assert.equal(methods.has("tactical.persistence"), false);
  });
});

describe("nodes of taxonomy 0.7", () => {
  it("take their method from a plugin on contract 0.5", () => {
    const path = install("eng-skills-0-7", 'contract: "0.5"\ntaxonomy: "0.7"\nskills:\n  safe-migration:\n    nodes: [architecture.evolution]\n');
    const rows = readDeclarations([{ id: "eng-skills@m", installPath: path }]);
    const { nodes } = readTaxonomy();
    assert.equal(nodes.has("architecture.evolution"), true);
    assert.equal(methodByNode(rows, nodes).get("architecture.evolution"), "eng-skills:safe-migration");
  });
});

describe("retired nodes a plugin declares", () => {
  it("lists each one with the node that replaces it", () => {
    const older = install("ui-skills-retired", 'contract: "0.3"\nskills:\n  ddd:\n    nodes: [tactical.orm, code.layering]\n');
    const rows = readDeclarations([{ id: "ui-skills@m", installPath: older }]);
    const { nodes } = readTaxonomy();
    assert.deepEqual(retiredNodes(byName(rows, "ui-skills"), nodes), [
      { skill: "ddd", node: "tactical.orm", replaced_by: "persistence.orm" },
    ]);
    assert.deepEqual(retiredNodes(byName(rows, "eng-skills"), nodes), []);
  });
});

describe("plugins loaded from a folder", () => {
  it("finds every --plugin-dir of the session's command line", () => {
    const args = "claude --model opus --plugin-dir /a/eng-skills --plugin-dir=/b/filierai -- --plugin-dir /not/this";
    assert.deepEqual(pluginDirArgs(args), ["/a/eng-skills", "/b/filierai"]);
    assert.deepEqual(pluginDirArgs("claude --plugin-dir rel/dir", "/work"), ["/work/rel/dir"]);
    assert.deepEqual(pluginDirArgs("claude"), []);
  });

  it("reads a plugin folder's manifest and prefers it to the installed copy", () => {
    const folder = install("eng-skills-dev", 'contract: "0.3"\n');
    mkdirSync(join(folder, ".claude-plugin"), { recursive: true });
    writeFileSync(join(folder, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "eng-skills", version: "0.10.0" }));
    const fromDirs = readPluginDirs([folder, join(dir, "missing")]);
    assert.deepEqual(fromDirs.map((p) => [p.id, p.version, p.installPath]), [["eng-skills@plugin-dir", "0.10.0", folder]]);
    const installed = [{ id: "eng-skills@mrbogomips", version: "0.9.0", installPath: join(dir, "nowhere"), enabled: true }];
    const [row] = readDeclarations([...fromDirs, ...installed]);
    assert.equal(row.version, "0.10.0");
    assert.equal(row.status, "ok");
  });
});
