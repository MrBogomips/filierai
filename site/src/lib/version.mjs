// The plugin's version, read at build time from its manifest so that the site keeps no second copy. A missing
// manifest or version fails the build and names the file.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * The repository root. The site is built and tested from `site/`; the path comes from the working directory
 * because Astro bundles this module, so its own location is not stable at build time.
 */
const repoRoot = () => resolve(process.cwd(), "..");

/** The `version` of `.claude-plugin/plugin.json` under the given repository root. */
export function pluginVersion(root = repoRoot()) {
  const path = join(root, ".claude-plugin", "plugin.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`);
  }
  if (typeof manifest?.version !== "string" || manifest.version === "") throw new Error(`${path}: no version`);
  return manifest.version;
}
