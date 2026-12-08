import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runChecks, selectChecks } from "./checks.mjs";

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
