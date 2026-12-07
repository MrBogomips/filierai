import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkManifest, isVersionRange } from "./check-manifest.mjs";

const SCRIPT = fileURLToPath(new URL("./check-manifest.mjs", import.meta.url));

function runOn(content) {
  const path = join(mkdtempSync(join(tmpdir(), "filierai-manifest-")), "plugin.json");
  if (content !== undefined) writeFileSync(path, content);
  return spawnSync(process.execPath, [SCRIPT, path], { encoding: "utf8" });
}

describe("command line", () => {
  it("exits 0 on a valid manifest", () => {
    const manifest = { name: "filierai", version: "0.1.0", dependencies: [{ name: "eng-skills", version: "^0.9.0" }] };
    assert.equal(runOn(JSON.stringify(manifest)).status, 0);
  });

  it("exits 1 and lists the problems on an invalid manifest", () => {
    const result = runOn(JSON.stringify({ name: "filierai", version: "0.1.0", dependencies: [] }));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /must declare eng-skills/);
  });

  it("exits 1 on a missing or unreadable file", () => {
    assert.equal(runOn().status, 1);
    assert.match(runOn("{ not json").stderr, /cannot read/);
  });
});

const valid = () => ({
  name: "filierai",
  version: "0.1.0",
  description: "A plugin.",
  dependencies: [{ name: "eng-skills", version: ">=0.9.0 <1.0.0" }],
});

describe("isVersionRange", () => {
  it("accepts bounded comparator sets and caret, tilde or exact ranges", () => {
    for (const range of [">=0.9.0 <1.0.0", ">0.9.0 <=0.12.0", "^0.9.0", "~2.1.0", "=2.1.0", "2.1.0", "^2.0.0-0", "^1.0.0 || ^2.0.0"]) {
      assert.equal(isVersionRange(range), true, range);
    }
  });

  it("rejects wildcards, empty strings, bare names and partial versions", () => {
    for (const range of ["", " ", "*", "latest", "x", "0.9", ">=0.9", "^0.9.0 <", "|| ^1.0.0", 7, null]) {
      assert.equal(isVersionRange(range), false, String(range));
    }
  });

  it("rejects a set with no upper or no lower bound", () => {
    for (const range of [">=1.4.0", ">0.9.0", "<1.0.0", "<=1.0.0", "^1.0.0 || >=2.0.0"]) {
      assert.equal(isVersionRange(range), false, range);
    }
  });

  it("rejects a set that no version can satisfy", () => {
    for (const range of [">2.0.0 <1.0.0", ">=1.0.0 <1.0.0", ">1.0.0 <=1.0.0"]) {
      assert.equal(isVersionRange(range), false, range);
    }
  });
});

describe("checkManifest", () => {
  it("passes a valid manifest", () => {
    assert.deepEqual(checkManifest(valid()), []);
  });

  it("requires the plugin name filierai", () => {
    assert.match(checkManifest({ ...valid(), name: "other" }).join("\n"), /name must be "filierai"/);
  });

  it("requires a semver version", () => {
    for (const version of [undefined, "1.0", "v1.0.0", "01.0.0"]) {
      assert.match(checkManifest({ ...valid(), version }).join("\n"), /version must be a semver version/, String(version));
    }
  });

  it("accepts a prerelease version", () => {
    assert.deepEqual(checkManifest({ ...valid(), version: "0.1.0-rc.1" }), []);
  });

  it("requires a dependencies array", () => {
    const { dependencies, ...rest } = valid();
    assert.match(checkManifest(rest).join("\n"), /dependencies must be an array/);
  });

  it("requires eng-skills among the dependencies", () => {
    assert.match(checkManifest({ ...valid(), dependencies: [] }).join("\n"), /must declare eng-skills/);
  });

  it("rejects eng-skills declared as a bare name, which accepts any version", () => {
    assert.match(checkManifest({ ...valid(), dependencies: ["eng-skills"] }).join("\n"), /eng-skills must carry a version range/);
  });

  it("rejects eng-skills with no range or an invalid one", () => {
    for (const version of [undefined, "*", "latest"]) {
      const errors = checkManifest({ ...valid(), dependencies: [{ name: "eng-skills", version }] });
      assert.match(errors.join("\n"), /eng-skills must carry a version range/, String(version));
    }
  });

  it("recognises eng-skills named with its marketplace, in both forms", () => {
    assert.deepEqual(checkManifest({ ...valid(), dependencies: [{ name: "eng-skills@mrbogomips", version: "^0.9.0" }] }), []);
    assert.match(checkManifest({ ...valid(), dependencies: ["eng-skills@mrbogomips"] }).join("\n"), /must carry a version range/);
  });

  it("does not take a plugin with a similar name for eng-skills", () => {
    const errors = checkManifest({ ...valid(), dependencies: [{ name: "eng-skills-extra", version: "^0.9.0" }] });
    assert.match(errors.join("\n"), /must declare eng-skills/);
  });

  it("rejects a dependency declared twice", () => {
    const dependencies = [...valid().dependencies, { name: "eng-skills", version: "^0.9.0" }];
    assert.match(checkManifest({ ...valid(), dependencies }).join("\n"), /eng-skills is declared more than once/);
  });

  it("rejects a manifest that is not an object", () => {
    for (const manifest of [null, [], "text"]) {
      assert.match(checkManifest(manifest).join("\n"), /manifest must be a JSON object/);
    }
  });
});
