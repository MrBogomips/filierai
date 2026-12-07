import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pluginVersion } from "./version.mjs";

function repoWith(content) {
  const root = mkdtempSync(join(tmpdir(), "filierai-site-"));
  if (content !== undefined) {
    mkdirSync(join(root, ".claude-plugin"));
    writeFileSync(join(root, ".claude-plugin", "plugin.json"), content);
  }
  return root;
}

describe("pluginVersion", () => {
  it("reads the version from the plugin manifest", () => {
    assert.equal(pluginVersion(repoWith(JSON.stringify({ name: "filierai", version: "0.3.1" }))), "0.3.1");
  });

  it("fails, naming the file, when the manifest is missing", () => {
    assert.throws(() => pluginVersion(repoWith()), /plugin\.json/);
  });

  it("fails, naming the file, when the manifest is not JSON", () => {
    assert.throws(() => pluginVersion(repoWith("{ not json")), /plugin\.json/);
  });

  it("fails when the manifest has no version", () => {
    assert.throws(() => pluginVersion(repoWith(JSON.stringify({ name: "filierai" }))), /no version/);
    assert.throws(() => pluginVersion(repoWith("null")), /plugin\.json: no version/);
  });

  it("reads the repository's own manifest by default", () => {
    assert.match(pluginVersion(), /^\d+\.\d+\.\d+/);
  });
});
