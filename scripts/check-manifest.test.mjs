import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkManifest, isVersionRange } from "./check-manifest.mjs";

const valid = () => ({
  name: "filierai",
  version: "0.1.0",
  description: "A plugin.",
  dependencies: [{ name: "eng-skills", version: ">=0.9.0 <1.0.0" }],
});

describe("isVersionRange", () => {
  it("accepts comparator sets and caret or tilde ranges", () => {
    for (const range of [">=0.9.0 <1.0.0", "^0.9.0", "~2.1.0", "=2.1.0", ">=1.4.0", "^2.0.0-0", "^1.0.0 || ^2.0.0"]) {
      assert.equal(isVersionRange(range), true, range);
    }
  });

  it("rejects wildcards, empty strings, bare names and partial versions", () => {
    for (const range of ["", " ", "*", "latest", "x", "0.9", ">=0.9", "^0.9.0 <", "|| ^1.0.0", 7, null]) {
      assert.equal(isVersionRange(range), false, String(range));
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
