import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkLineConfig, parseLineConfig, unsupportedSettings } from "./config.mjs";
import { readFrontMatter } from "./front-matter.mjs";
import { docExample } from "./testing/doc-examples.mjs";

const EXAMPLE = docExample("1. Line configuration");
const example = () => structuredClone(readFrontMatter(EXAMPLE).header);

/** The problems of the example after `change` has been applied to it. */
function problemsAfter(change) {
  const header = example();
  change(header);
  try {
    checkLineConfig(header, "line.md");
  } catch (error) {
    assert.equal(error.name, "FormatError");
    return error.problems;
  }
  return [];
}

describe("the example of the formats document", () => {
  it("is a valid configuration", () => {
    const config = parseLineConfig(EXAMPLE);
    assert.equal(config.max_parallel, 1);
    assert.equal(config.state_branch, "filierai-line");
    assert.deepEqual(config.integration, { branch: "dev", method: "squash" });
    assert.deepEqual(config.thresholds, ["low", "medium", "high", "structural"]);
    assert.equal(config.floor_rules.length, 6);
    assert.equal(config.gates["implementation-exit"].max_holds, 3);
    assert.equal(config.treatments.low.confirm, "auto");
    assert.equal(config.treatments.structural.requires_decision, true);
  });

  it("asks for nothing this version of the line leaves out", () => {
    assert.deepEqual(unsupportedSettings(parseLineConfig(EXAMPLE)), []);
  });
});

describe("defaults", () => {
  it("fills the fields the format gives a default to", () => {
    const header = example();
    delete header.state_branch;
    delete header.integration.method;
    delete header.reassessment;
    delete header.treatments.medium.confirm;
    delete header.treatments.medium.requires_decision;
    const config = checkLineConfig(header, "line.md");
    assert.equal(config.state_branch, "filierai-line");
    assert.equal(config.integration.method, "squash");
    assert.equal(config.reassessment, false);
    assert.equal(config.treatments.medium.confirm, "person");
    assert.equal(config.treatments.medium.requires_decision, false);
  });

  it("ignores a field it does not know", () => {
    assert.deepEqual(problemsAfter((header) => (header.future_field = { anything: true })), []);
  });
});

describe("top-level fields", () => {
  it("requires the fields with no default", () => {
    const problems = problemsAfter((header) => {
      delete header.max_parallel;
      delete header.integration;
      delete header.thresholds;
      delete header.treatments;
      delete header.conflict_strategy;
      delete header.gates;
    });
    for (const field of ["max_parallel", "integration", "thresholds", "treatments", "conflict_strategy", "gates"]) {
      assert.ok(problems.includes(`${field} is required`), `${field}: ${problems.join(" | ")}`);
    }
  });

  it("reports every problem of the file at once", () => {
    const problems = problemsAfter((header) => {
      header.max_parallel = 0;
      header.integration.method = "fast-forward";
      header.conflict_strategy.mode = "hope";
    });
    assert.deepEqual(problems, [
      "max_parallel must be an integer of at least 1",
      "integration.method must be one of: squash, merge, rebase",
      "conflict_strategy.mode must be one of: decision-locks, optimistic",
    ]);
  });

  it("rejects a threshold listed twice and a list with none", () => {
    assert.deepEqual(
      problemsAfter((header) => header.thresholds.push("low")),
      ['thresholds lists "low" more than once'],
    );
    assert.ok(problemsAfter((header) => (header.thresholds = [])).includes("thresholds must have at least one item"));
  });

  it("rejects a state branch that is the integration branch", () => {
    assert.deepEqual(
      problemsAfter((header) => (header.state_branch = "dev")),
      ["state_branch must not be the integration branch"],
    );
  });
});

describe("floor rules", () => {
  it("rejects an unknown condition, an unknown floor and a repeated ID", () => {
    const problems = problemsAfter((header) => {
      header.floor_rules[0].when = "full-moon";
      header.floor_rules[1].floor = "extreme";
      header.floor_rules[2].id = "fr-canonical";
    });
    assert.match(problems[0], /^floor_rules\[0\]\.when must be one of: structural-category/);
    assert.equal(problems[1], "floor_rules[1].floor must be one of: low, medium, high, structural");
    assert.equal(problems[2], 'floor_rules[2].id repeats "fr-canonical"');
  });

  it("requires over_lines for the size rule and only there", () => {
    assert.deepEqual(
      problemsAfter((header) => delete header.floor_rules[5].over_lines),
      ["floor_rules[5].over_lines is required"],
    );
    assert.deepEqual(
      problemsAfter((header) => delete header.floor_rules[3].paths),
      ["floor_rules[3].paths is required"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.floor_rules[4].paths = [])),
      ["floor_rules[4].paths must have at least one item"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.floor_rules[1].paths = ["src/**"])),
      ["floor_rules[1].paths is used only with when: migration and dependency-manifest"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.floor_rules[0].over_lines = 10)),
      ["floor_rules[0].over_lines is used only with when: size"],
    );
  });

  it("requires an ID that starts with fr-", () => {
    assert.deepEqual(
      problemsAfter((header) => (header.floor_rules[0].id = "structural")),
      ["floor_rules[0].id must be fr- and a lowercase name with hyphens"],
    );
  });
});

describe("treatments", () => {
  it("requires one treatment per threshold and no other", () => {
    assert.deepEqual(
      problemsAfter((header) => delete header.treatments.medium),
      ["treatments.medium is required"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.treatments.extreme = header.treatments.high)),
      ["treatments.extreme is not one of the thresholds"],
    );
  });

  it("rejects a chain out of order, without implementation, or that does not end with merge", () => {
    assert.deepEqual(
      problemsAfter((header) => (header.treatments.low.chain = ["implementation", "specification", "review", "merge"])),
      ["treatments.low.chain must list its phases in the order: analysis, specification, implementation, review, human-review, merge"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.treatments.low.chain = ["specification", "merge"])),
      ["treatments.low.chain must have the implementation phase"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.treatments.low.chain = ["implementation", "review"])),
      ["treatments.low.chain must end with merge"],
    );
  });

  it("rejects an approval of a phase the chain does not have", () => {
    assert.deepEqual(
      problemsAfter((header) => (header.treatments.low.approvals = ["analysis"])),
      ["treatments.low.approvals[0] names a phase that is not in the chain"],
    );
  });

  it("rejects automatic confirmation together with automatic merge", () => {
    assert.deepEqual(
      problemsAfter((header) => (header.treatments.low.merge = "auto")),
      ["treatments.low must not have both confirm: auto and merge: auto"],
    );
    assert.deepEqual(
      problemsAfter((header) => {
        header.treatments.low.merge = "auto";
        header.treatments.low.confirm = "person";
      }),
      [],
    );
  });

  it("checks reviewers, reworks and the merge mode", () => {
    const problems = problemsAfter((header) => {
      header.treatments.high.reviewers = ["checks", "astrologer"];
      header.treatments.high.max_reworks = -1;
      header.treatments.high.merge = "push";
    });
    assert.deepEqual(problems, [
      "treatments.high.max_reworks must be an integer of at least 0",
      "treatments.high.reviewers[1] must be one of: checks, independent, domain, area-owner",
      "treatments.high.merge must be one of: pull-request, pull-request-codeowners, auto",
    ]);
  });
});

describe("malformed input", () => {
  it("reports a section of the wrong kind once", () => {
    assert.deepEqual(
      problemsAfter((header) => {
        header.treatments = ["low"];
        header.gates = "strict";
      }),
      ["gates must be a mapping", "treatments must be a mapping"],
    );
    assert.deepEqual(
      problemsAfter((header) => (header.gates = {})),
      ["gates.implementation-exit is required"],
    );
  });

  it("treats a threshold named like a built-in property as any other", () => {
    assert.deepEqual(
      problemsAfter((header) => header.thresholds.push("constructor")),
      ["treatments.constructor is required"],
    );
  });
});

describe("gates", () => {
  it("requires the limit of holds", () => {
    assert.deepEqual(
      problemsAfter((header) => delete header.gates["implementation-exit"].max_holds),
      ["gates.implementation-exit.max_holds is required"],
    );
  });
});

describe("settings this version leaves out", () => {
  it("names each one", () => {
    const header = example();
    header.max_parallel = 3;
    header.reassessment = true;
    assert.deepEqual(unsupportedSettings(checkLineConfig(header, "line.md")), [
      "max_parallel: 3 (this version runs one task at a time)",
      "reassessment: true (this version does not propose a threshold from an agent's judgment)",
    ]);
  });
});

describe("models", () => {
  it("gives every station the default model when line.md names none", () => {
    const header = example();
    delete header.models;
    const { models } = checkLineConfig(header, "line.md");
    assert.deepEqual(models, { intake: "sonnet", analysis: "sonnet", specification: "sonnet", implementation: "sonnet", reviewer: "sonnet" });
  });

  it("reads the model of each station, and fills the ones left out", () => {
    const header = example();
    header.models = { intake: "haiku", implementation: "opus" };
    const { models } = checkLineConfig(header, "line.md");
    assert.equal(models.intake, "haiku");
    assert.equal(models.implementation, "opus");
    assert.equal(models.reviewer, "sonnet");
  });

  it("refuses a model below the station's floor, an unknown model and an unknown station", () => {
    const problems = problemsAfter((header) => (header.models = { reviewer: "haiku", implementation: "gpt", triage: "haiku" }));
    assert.ok(problems.some((p) => p.includes("models.reviewer") && p.includes("sonnet or stronger")), problems.join("\n"));
    assert.ok(problems.some((p) => p.includes("models.implementation") && p.includes("one of")), problems.join("\n"));
    assert.ok(problems.some((p) => p.includes("models.triage") && p.includes("is not a station")), problems.join("\n"));
  });

  it("allows the lightest model for intake only", () => {
    assert.deepEqual(problemsAfter((header) => (header.models = { intake: "haiku" })), []);
    assert.equal(problemsAfter((header) => (header.models = { analysis: "haiku" })).length, 1);
  });
});
