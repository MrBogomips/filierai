import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkPlan, checkRoleMap, checkSpec, parsePlan, parseRoleMap, parseSpec, rolesOf } from "./documents.mjs";
import { readFrontMatter } from "./front-matter.mjs";
import { docExample } from "./testing/doc-examples.mjs";

const header = (heading) => structuredClone(readFrontMatter(docExample(heading)).header);

function problemsOf(check, heading, change) {
  const data = header(heading);
  change(data);
  try {
    check(data, "file.md");
  } catch (error) {
    assert.equal(error.name, "FormatError");
    return error.problems;
  }
  return [];
}

describe("role map", () => {
  const problems = (change) => problemsOf(checkRoleMap, "5. Role map", change);

  it("accepts the example of the formats document", () => {
    const map = parseRoleMap(docExample("5. Role map"));
    assert.deepEqual(map.roles[0], { id: "orders-owner", handles: ["@example-user"], areas: ["orders"] });
    assert.deepEqual(map.roles[1].areas, []);
  });

  it("requires at least one role, and at least one handle per role", () => {
    assert.deepEqual(problems((map) => (map.roles = [])), ["roles must have at least one item"]);
    assert.deepEqual(problems((map) => (map.roles[0].handles = [])), ["roles[0].handles must have at least one item"]);
  });

  it("rejects a handle that is not a user or a team of the platform", () => {
    assert.deepEqual(
      problems((map) => (map.roles[0].handles = ["maria", "@org/team", "@a b"])),
      [
        "roles[0].handles[0] must be a handle such as @user or @organization/team",
        "roles[0].handles[2] must be a handle such as @user or @organization/team",
      ],
    );
  });

  it("rejects a repeated role and an area with two owners", () => {
    assert.deepEqual(
      problems((map) => {
        map.roles[1].id = "orders-owner";
        map.roles[1].areas = ["orders"];
      }),
      ['roles[1].id repeats "orders-owner"', 'roles[1].areas gives "orders" a second owner'],
    );
  });

  it("finds the roles an account holds, whatever the case of the handle", () => {
    const map = parseRoleMap(docExample("5. Role map"));
    assert.deepEqual(rolesOf(map, "Example-User"), ["orders-owner"]);
    assert.deepEqual(rolesOf(map, "@example-user"), ["orders-owner"]);
    assert.deepEqual(rolesOf(map, "someone-else"), []);
  });
});

describe("specification", () => {
  const problems = (change) => problemsOf(checkSpec, "4. Specification criteria", change);

  it("accepts the example of the formats document", () => {
    const spec = parseSpec(docExample("4. Specification criteria"));
    assert.equal(spec.task, "t-0042");
    assert.deepEqual(
      spec.criteria.map((criterion) => criterion.proof),
      ["test", "architecture-test", "screenshot"],
    );
  });

  it("requires a proof for every criterion", () => {
    assert.deepEqual(problems((spec) => delete spec.criteria[0].proof), ["criteria[0].proof is required"]);
    assert.deepEqual(
      problems((spec) => (spec.criteria[0].proof = "trust")),
      ["criteria[0].proof must be one of: test, architecture-test, story, screenshot"],
    );
  });

  it("requires at least one criterion, with unique IDs of the right form", () => {
    assert.deepEqual(problems((spec) => (spec.criteria = [])), ["criteria must have at least one item"]);
    assert.deepEqual(
      problems((spec) => {
        spec.criteria[1].id = "ac-1";
        spec.criteria[2].id = "third";
      }),
      ['criteria[1].id repeats "ac-1"', "criteria[2].id must be ac- and a number"],
    );
  });

  it("rejects a reference on a screenshot", () => {
    assert.deepEqual(
      problems((spec) => (spec.criteria[2].ref = "shots/order.png")),
      ["criteria[2].ref is not used with proof: screenshot"],
    );
  });

  it("rejects a task that is not a task ID", () => {
    assert.deepEqual(problems((spec) => (spec.task = "42")), ["task must be a task ID such as t-0042"]);
  });
});

describe("plan", () => {
  const problems = (change) => problemsOf(checkPlan, "Declarations in the plan", change);

  it("accepts the example of the formats document", () => {
    assert.deepEqual(parsePlan(docExample("Declarations in the plan")), {
      task: "t-0042",
      declares: {
        decisions: ["dh-0027"],
        canonical: ["patterns/aggregate-access"],
        paths: ["src/Orders/**", "Directory.Packages.props"],
        size: 180,
        changes_line: false,
      },
    });
  });

  it("defaults changes_line to false", () => {
    const plan = header("Declarations in the plan");
    delete plan.declares.changes_line;
    assert.equal(checkPlan(plan, "plan.md").declares.changes_line, false);
  });

  it("requires the declarations, with at least one path", () => {
    assert.deepEqual(problems((plan) => delete plan.declares), ["declares is required"]);
    assert.deepEqual(
      problems((plan) => {
        plan.declares.paths = [];
        delete plan.declares.size;
        delete plan.declares.decisions;
      }),
      ["declares.decisions is required", "declares.paths must have at least one item", "declares.size is required"],
    );
  });

  it("rejects a canonical reference that is not an entry of the patterns", () => {
    assert.deepEqual(
      problems((plan) => (plan.declares.canonical = ["src/Seedwork/Repository.cs"])),
      ["declares.canonical[0] must be a pattern reference such as patterns/aggregate-access"],
    );
  });
});
