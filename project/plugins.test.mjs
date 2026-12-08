import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { methodByNode, readDeclarations, SUITE_PLUGINS } from "./plugins.mjs";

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
  `contract: "0.3"
principles: "0.3"
taxonomy: "0.5"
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
    assert.deepEqual([row.version, row.contract, row.principles, row.taxonomy], ["0.10.0", "0.3", "0.3", "0.5"]);
    assert.deepEqual(row.skills["clean-architecture"].nodes, ["code.layering", "code.dependency-rule"]);
  });

  it("warns, and goes on, on a plugin without a declaration", () => {
    const path = install("sec-skills");
    const row = byName(readDeclarations([{ id: "sec-skills@m", version: "0.1.0", installPath: path }]), "sec-skills");
    assert.equal(row.status, "no-declaration");
    assert.match(row.warning, /sec-skills 0.1.0 has no filierai.yml/);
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
});
