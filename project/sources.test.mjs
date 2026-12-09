import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { applicableInstalls, compareSource, describePin, preferEnabled, readProjectSources } from "./sources.mjs";

const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const NAMES = ["eng-skills", "ui-skills", "sec-skills", "ops-skills"];

function project({ settings, local, catalog } = {}) {
  const root = mkdtempSync(join(tmpdir(), "filierai-sources-"));
  temps.push(root);
  mkdirSync(join(root, ".claude", "marketplace", ".claude-plugin"), { recursive: true });
  const write = (path, value) => writeFileSync(join(root, path), typeof value === "string" ? value : JSON.stringify(value));
  if (settings !== undefined) write(".claude/settings.json", settings);
  if (local !== undefined) write(".claude/settings.local.json", local);
  if (catalog !== undefined) write(".claude/marketplace/.claude-plugin/marketplace.json", catalog);
  return root;
}

// The shape of the reference project: three plugins enabled from a marketplace in the project, each pinned.
const V1_SETTINGS = {
  extraKnownMarketplaces: { ref: { source: { source: "directory", path: "./.claude/marketplace" } } },
  enabledPlugins: { "eng-skills@ref": true, "sec-skills@ref": true, "ops-skills@ref": true },
};
const V1_CATALOG = {
  name: "ref",
  plugins: [
    { name: "eng-skills", source: { source: "github", repo: "o/eng-skills", ref: "eng-skills--v0.10.0", sha: "6ebf05e1" } },
    { name: "sec-skills", source: { source: "github", repo: "o/sec-skills", sha: "3ceb5360764739c2" } },
    { name: "ops-skills", version: "0.2.0", source: { source: "github", repo: "o/ops-skills" } },
  ],
};

describe("the installs that apply to a project", () => {
  it("keeps user scope, this project's scope and entries without a scope, and drops other projects'", () => {
    const root = project();
    const link = join(mkdtempSync(join(tmpdir(), "filierai-link-")), "p");
    temps.push(join(link, ".."));
    symlinkSync(root, link);
    const kept = applicableInstalls([
      { id: "a@m", scope: "user" },
      { id: "b@m", scope: "project", projectPath: "/elsewhere" },
      { id: "c@m", scope: "local", projectPath: link },
      { id: "d@m" },
      { id: "e@m", scope: "managed" },
    ], root).map((plugin) => plugin.id);
    assert.deepEqual(kept, ["a@m", "c@m", "d@m", "e@m"]);
  });
});

describe("reading what a project enables", () => {
  it("reads the plugins and the pins of the project's own marketplace", () => {
    const { enabled, problems } = readProjectSources(project({ settings: V1_SETTINGS, catalog: V1_CATALOG }), NAMES);
    assert.deepEqual(problems, []);
    assert.deepEqual(enabled.map((e) => [e.id, describePin(e.pin)]), [
      ["eng-skills@ref", "0.10.0"],
      ["sec-skills@ref", "commit 3ceb536"],
      ["ops-skills@ref", "0.2.0"],
    ]);
  });

  it("lets the local settings turn off what the shared ones enable", () => {
    const root = project({ settings: V1_SETTINGS, local: { enabledPlugins: { "sec-skills@ref": false } }, catalog: V1_CATALOG });
    assert.deepEqual(readProjectSources(root, NAMES).enabled.map((e) => e.name), ["eng-skills", "ops-skills"]);
  });

  it("has no pin for a marketplace that is not a folder of the project", () => {
    const root = project({ settings: { enabledPlugins: { "eng-skills@mrbogomips": true } } });
    assert.deepEqual(readProjectSources(root, NAMES).enabled, [{ id: "eng-skills@mrbogomips", name: "eng-skills", marketplace: "mrbogomips", pin: null }]);
  });

  it("reports a settings file it cannot read instead of reading nothing enabled", () => {
    const { enabled, problems } = readProjectSources(project({ settings: "{ not json" }), NAMES);
    assert.deepEqual(enabled, []);
    assert.match(problems[0], /\.claude\/settings\.json cannot be read/);
  });
});

describe("comparing the source a project enables with the installs", () => {
  const expected = { id: "eng-skills@ref", name: "eng-skills", marketplace: "ref", pin: { version: "0.10.0", ref: null, sha: null } };

  it("has nothing to say when the project enables no source", () => {
    assert.equal(compareSource(undefined, [{ id: "eng-skills@m" }]), null);
  });

  it("tells a plugin enabled but not installed at all", () => {
    assert.equal(compareSource(expected, []).state, "not-installed");
  });

  it("tells a plugin installed only from another marketplace, naming it", () => {
    const result = compareSource(expected, [{ id: "eng-skills@mrbogomips", version: "0.11.0" }]);
    assert.equal(result.state, "other-source");
    assert.deepEqual(result.installed, [{ marketplace: "mrbogomips", version: "0.11.0" }]);
  });

  it("tells a version that differs from the pin, and accepts the pinned one beside another marketplace's", () => {
    assert.equal(compareSource(expected, [{ id: "eng-skills@ref", version: "0.9.0" }]).state, "other-version");
    assert.equal(compareSource(expected, [{ id: "eng-skills@ref", version: "0.10.0" }, { id: "eng-skills@mrbogomips", version: "0.11.0" }]).state, "installed");
  });

  it("does not compare versions with a pin that names only a commit", () => {
    const bySha = { ...expected, pin: { version: null, ref: null, sha: "abc" } };
    assert.equal(compareSource(bySha, [{ id: "eng-skills@ref", version: "0.9.0" }]).state, "installed");
  });

  it("tells the project's install when it is disabled", () => {
    assert.equal(compareSource(expected, [{ id: "eng-skills@ref", enabled: false }]).state, "disabled");
  });

  it("names a plugin folder the session loads as such, not as a marketplace", () => {
    assert.deepEqual(compareSource(expected, [{ id: "eng-skills@plugin-dir", version: "0.12.0" }]).installed,
      [{ marketplace: "a --plugin-dir folder", version: "0.12.0" }]);
  });

  it("refuses to put an unsafe marketplace name in a command", () => {
    assert.equal(compareSource({ ...expected, id: "eng-skills@a;b", marketplace: "a;b" }, []).safe, false);
  });

  it("puts the installs the project enables first", () => {
    const ordered = preferEnabled([{ id: "eng-skills@mrbogomips" }, { id: "eng-skills@ref" }], [expected]);
    assert.deepEqual(ordered.map((p) => p.id), ["eng-skills@ref", "eng-skills@mrbogomips"]);
  });
});
