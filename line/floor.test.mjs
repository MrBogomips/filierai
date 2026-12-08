import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseLineConfig } from "./config.mjs";
import { matchFloor, touchedByPlan } from "./floor.mjs";
import { docExample } from "./testing/doc-examples.mjs";
import { readFrontMatter } from "./front-matter.mjs";

const config = parseLineConfig(docExample("1. Line configuration"));
const FILES = ["src/Orders/Order.cs", "src/Orders/Migrations/001.sql", "src/Billing/Invoice.cs", "Directory.Packages.props", "docs/intro.md", "AGENTS.md"];
const FACTS = {
  structuralPaths: ["src/**/Migrations/**"],
  structuralDecisions: ["dh-0009"],
  canonicalFiles: ["src/Orders/Order.cs", "tests/Architecture/LayerTests.cs"],
};
const plan = (fields) => ({ decisions: [], canonical: [], paths: ["docs/**"], size: 10, ...fields });
const floorOf = (fields, facts = FACTS, files = FILES) => matchFloor(config, touchedByPlan(plan(fields), files), facts);

describe("what a plan touches", () => {
  it("is the files its globs match, and the paths it names whether they exist or not", () => {
    const touched = touchedByPlan(plan({ paths: ["src/Billing/**", "src/New/File.cs"] }), FILES);
    assert.deepEqual(touched.paths, ["src/Billing/Invoice.cs", "src/New/File.cs"]);
  });
});

describe("the floor of a plan", () => {
  it("is the lowest threshold when no rule matches", () => {
    assert.deepEqual(floorOf({}), { floor: "low", rules: [] });
  });

  it("is the one of the header example of the formats document", () => {
    const { declares, threshold } = readFrontMatter(docExample("2. Task header")).header;
    const facts = { structuralPaths: [], structuralDecisions: [], canonicalFiles: [] };
    assert.deepEqual(matchFloor(config, touchedByPlan(declares, ["src/Orders/Order.cs", "Directory.Packages.props"]), facts), { floor: threshold.floor, rules: threshold.rules });
  });

  it("is the highest floor among the rules that match, which are listed in the configuration's order", () => {
    assert.deepEqual(floorOf({ paths: ["src/Orders/**"], size: 500 }), {
      floor: "structural",
      rules: ["fr-structural", "fr-canonical", "fr-migration", "fr-size"],
    });
  });

  const one = (title, fields, rule, floor, files = FILES) =>
    it(`matches ${title}`, () => assert.deepEqual(floorOf(fields, FACTS, files), { floor, rules: [rule] }));

  one("a declared decision that is marked structural", { decisions: ["dh-0009"] }, "fr-structural", "structural");
  one("a declared pattern", { canonical: ["patterns/endpoint"] }, "fr-canonical", "high");
  one("a canonical file among the files a glob matches", { paths: ["src/Orders/Order.*"] }, "fr-canonical", "high");
  one("a canonical file that a glob covers by name", { paths: ["tests/**"] }, "fr-canonical", "high");
  one("the agent configuration of the repository", { paths: ["AGENTS.md"] }, "fr-line-folder", "high");
  one("a new file of the line's folder", { paths: ["filierai/patterns/new.md"] }, "fr-line-folder", "high");
  one("a plan that says it changes the line", { changes_line: true }, "fr-line-folder", "high");
  one("a dependency manifest that does not exist yet", { paths: ["web/package.json"] }, "fr-dependencies", "medium");
  one("more lines than the size rule allows", { size: 401 }, "fr-size", "medium");

  one("a folder named without a wildcard, for what it holds", { paths: ["src/Billing", "tests"] }, "fr-canonical", "high");
  one("a dependency manifest in a folder whose name starts with a dot", { paths: [".github/**"] }, "fr-dependencies", "medium", [".github/package.json"]);

  it("matches a canonical file named as it is written, whatever characters it has", () => {
    const facts = { ...FACTS, canonicalFiles: ["app/[slug]/page.tsx"] };
    assert.deepEqual(floorOf({ paths: ["app/[slug]/page.tsx"] }, facts).rules, ["fr-canonical"]);
  });

  it("counts case in a name, on every system", () => {
    assert.deepEqual(floorOf({ paths: ["src/Foo.CSPROJ"] }).rules, []);
    assert.deepEqual(floorOf({ paths: ["src/Foo.csproj"] }).rules, ["fr-dependencies"]);
  });

  it("does not match a size at the limit, or a decision that is not structural", () => {
    assert.deepEqual(floorOf({ size: 400, decisions: ["dh-0027"] }).rules, []);
  });

  it("does not see a file that does not exist yet under a glob: the diff will", () => {
    assert.deepEqual(floorOf({ paths: ["src/Billing/**"] }).rules, []);
  });
});

describe("the floor of a diff", () => {
  it("sees a dependency manifest under a folder whose name starts with a dot", () => {
    assert.deepEqual(matchFloor(config, { paths: ["web/.storybook/package.json"], size: 1 }, FACTS).rules, ["fr-dependencies"]);
  });

  it("is matched on the files alone", () => {
    const diff = { paths: ["src/Billing/Migrations/002.sql", "src/Billing/Invoice.cs"], size: 30 };
    assert.deepEqual(matchFloor(config, diff, FACTS), { floor: "structural", rules: ["fr-structural", "fr-migration"] });
  });
});
