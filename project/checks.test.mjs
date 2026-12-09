import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareMaps, runChecks, selectChecks } from "./checks.mjs";

const MAP = {
  checks: [
    { id: "c-build-test", when_touching: ["src/**", "tests/**"], runs: "./check.sh", type: "computational" },
    { id: "c-docs", when_touching: ["docs/**"], runs: "lint-docs", type: "computational", decisions: ["dh-0003"] },
    {
      id: "c-review-architecture",
      when_touching: ["src/**"],
      runs: "reviewer: eng-skills:clean-architecture-reviewer",
      type: "inferential",
    },
  ],
  structural: [{ category: "data-schema", when_touching: ["src/**/Migrations/**"] }],
};

describe("selecting checks", () => {
  it("selects the checks whose paths the change touches", () => {
    const selection = selectChecks(MAP, ["src/Api/Endpoints.cs"], []);
    assert.deepEqual(selection.computational.map((check) => check.id), ["c-build-test"]);
    assert.deepEqual(selection.reviewers, [
      {
        id: "c-review-architecture",
        agent: "eng-skills:clean-architecture-reviewer",
        decisions: [],
        paths: ["src/Api/Endpoints.cs"],
      },
    ]);
  });

  it("selects nothing for a change outside every pattern", () => {
    const selection = selectChecks(MAP, ["README.md"], []);
    assert.deepEqual([selection.computational, selection.reviewers, selection.structural], [[], [], []]);
  });

  it("reports a structural category with no decision covering it", () => {
    const selection = selectChecks(MAP, ["src/Data/Migrations/0001_Init.cs"], []);
    assert.deepEqual(selection.structural, [
      { category: "data-schema", paths: ["src/Data/Migrations/0001_Init.cs"], decisions: [] },
    ]);
  });

  it("names the confirmed structural decisions that cover a category", () => {
    const decisions = [
      { id: "dh-0004", status: "confirmed", structural: true, structural_category: "data-schema" },
      { id: "dh-0005", status: "proposed", structural: true, structural_category: "data-schema" },
      { id: "dh-0006", status: "confirmed", structural: false },
    ];
    const selection = selectChecks(MAP, ["src/Data/Migrations/0001_Init.cs"], decisions);
    assert.deepEqual(selection.structural[0].decisions, ["dh-0004"]);
  });
});

describe("matching the paths of a change", () => {
  const map = (glob) => ({
    checks: [{ id: "c-any", when_touching: [glob], runs: "./check.sh", type: "computational" }],
    structural: [{ category: "public-contracts", when_touching: [glob] }],
  });
  const selected = (glob, path) => {
    const selection = selectChecks(map(glob), [path], []);
    return [selection.computational.length, selection.structural.length];
  };

  it("matches names that start with a dot, like the line", () => {
    assert.deepEqual(selected("**/*.yml", ".github/workflows/ci.yml"), [1, 1]);
    assert.deepEqual(selected("web/**", "web/.storybook/main.ts"), [1, 1]);
    assert.deepEqual(selected("*", ".env"), [1, 1]);
  });

  it("counts case, on every system", () => {
    assert.deepEqual(selected("**/*.csproj", "src/Foo.CSPROJ"), [0, 0]);
    assert.deepEqual(selected("src/**", "SRC/a.cs"), [0, 0]);
  });

  it("matches a path written exactly as it is, whatever its characters", () => {
    assert.deepEqual(selected("app/[slug]/page.tsx", "app/[slug]/page.tsx"), [1, 1]);
  });

  it("keeps a wildcard within a name, and takes choices", () => {
    assert.deepEqual(selected("src/*.cs", "src/Orders/Order.cs"), [0, 0]);
    assert.deepEqual(selected("**/package{,-lock}.json", "web/package-lock.json"), [1, 1]);
  });
});

describe("running checks", () => {
  const checks = [
    { id: "c-ok", runs: "ok" },
    { id: "c-red", runs: "red" },
    { id: "c-missing", runs: "missing" },
    { id: "c-crash", runs: "crash" },
  ];
  const exec = (command) =>
    ({ ok: { status: 0, output: "" }, red: { status: 1, output: "1 failed" }, missing: { status: 127, output: "" },
      crash: { status: null, output: "spawn error" } })[command];

  it("tells passed, failed and not run apart", () => {
    const outcomes = runChecks(checks, "/project", exec).map((result) => [result.id, result.outcome]);
    assert.deepEqual(outcomes, [["c-ok", "passed"], ["c-red", "failed"], ["c-missing", "not-run"], ["c-crash", "not-run"]]);
  });

  it("runs a real command from the project root", () => {
    const [result] = runChecks([{ id: "c-pwd", runs: "pwd" }], "/");
    assert.equal(result.outcome, "passed");
    assert.equal(result.output.trim(), "/");
  });
});

describe("comparing the checks map with the base", () => {
  const change = {
    checks: [
      { ...MAP.checks[0], runs: "true" },
      MAP.checks[2],
      { id: "c-new", when_touching: ["src/**"], runs: "new-check", type: "computational" },
    ],
    structural: [...MAP.structural, { category: "public-contracts", when_touching: ["api/**"] }],
  };

  it("keeps the base's checks, adds the new ones and reports what changed", () => {
    const result = compareMaps(MAP, change);
    assert.deepEqual(result.changed, ["c-build-test"]);
    assert.deepEqual(result.removed, ["c-docs"]);
    assert.deepEqual(result.added, ["c-new"]);
    assert.equal(result.map.checks.find((c) => c.id === "c-build-test").runs, "./check.sh");
    assert.ok(result.map.checks.some((c) => c.id === "c-docs"));
    assert.deepEqual(result.trusted, ["c-build-test", "c-docs", "c-review-architecture"]);
    assert.deepEqual(result.map.structural.map((a) => a.category), ["data-schema", "public-contracts"]);
  });

  it("trusts nothing when the base has no checks map", () => {
    const result = compareMaps(null, MAP);
    assert.deepEqual(result.trusted, []);
    assert.deepEqual(result.added, ["c-build-test", "c-docs", "c-review-architecture"]);
    assert.equal(result.map, MAP);
  });
});
