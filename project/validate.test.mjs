import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFolder } from "./folder.mjs";
import { FILES, makeProject } from "./fixture.test-helper.mjs";
import { readTaxonomy } from "./taxonomy.mjs";
import { validateFolder } from "./validate.mjs";
import { docExample } from "../line/testing/doc-examples.mjs";

const taxonomy = readTaxonomy();

function findingsFor(changes, git) {
  const project = makeProject(changes);
  try {
    return validateFolder(readFolder(project.root), taxonomy, git);
  } finally {
    project.cleanup();
  }
}

const errors = (findings) => findings.filter((f) => f.level === "error").map((f) => `${f.file}: ${f.message}`);
const signals = (findings) => findings.filter((f) => f.level === "signal").map((f) => `${f.file}: ${f.message}`);

function replaceIn(path, from, to) {
  assert.ok(FILES[path].includes(from), `fixture ${path} contains ${from}`);
  return { [path]: FILES[path].replace(from, to) };
}

describe("a valid folder", () => {
  it("has no errors and no signals", () => {
    const findings = findingsFor();
    assert.deepEqual(errors(findings), []);
    assert.deepEqual(signals(findings), []);
  });

  it("reads the languages of the index, when it names them", () => {
    const named = replaceIn("filierai/README.md", 'taxonomy: "0.7"', 'taxonomy: "0.7"\nlanguages: {dialogue: it, documentation: en}');
    assert.deepEqual(errors(findingsFor(named)), []);
    const half = replaceIn("filierai/README.md", 'taxonomy: "0.7"', 'taxonomy: "0.7"\nlanguages: {dialogue: it}');
    assert.match(errors(findingsFor(half)).join(), /languages must name the dialogue and the documentation language/);
  });

  it("gives one signal, and no error, on a folder set up on the previous taxonomy", () => {
    const findings = findingsFor(replaceIn("filierai/README.md", 'taxonomy: "0.7"', 'taxonomy: "0.6"'));
    assert.deepEqual(errors(findings), []);
    assert.equal(signals(findings).length, 1);
    assert.match(signals(findings)[0], /the setup ran on taxonomy 0\.6, FilierAI has 0\.7/);
  });
});

describe("the folder itself", () => {
  it("is an error when missing", () => {
    const changes = Object.fromEntries(Object.keys(FILES).filter((p) => p.startsWith("filierai/")).map((p) => [p, null]));
    assert.match(errors(findingsFor(changes)).join("\n"), /no filierai\/ folder/);
  });

  it("needs its index", () => {
    assert.match(errors(findingsFor({ "filierai/README.md": null })).join("\n"), /no README.md index/);
  });

  it("reports a header that is not YAML, and keeps checking the other files", () => {
    const findings = findingsFor({ "filierai/decisions/dh-0002.md": "---\nid: [\n---\n" });
    assert.match(errors(findings).join("\n"), /dh-0002\.md: line \d+: /);
  });

  it("signals that roles are not checked without a role map", () => {
    assert.match(signals(findingsFor({ "filierai/roles.md": null })).join("\n"), /no role map/);
  });
});

describe("the index", () => {
  it("rejects a format this tool does not read", () => {
    assert.match(errors(findingsFor(replaceIn("filierai/README.md", 'format: "0.1"', 'format: "9.9"'))).join(), /format/);
  });

  it("needs who approved a phase and when", () => {
    const changes = replaceIn("filierai/README.md", "approved_by: tech-lead, date: 2026-12-08", "approved_by: tech-lead");
    assert.match(errors(findingsFor(changes)).join(), /needs its date/);
  });

  it("rejects an unknown phase", () => {
    const changes = replaceIn("filierai/README.md", "id: backend-reference", "id: frontend");
    assert.match(errors(findingsFor(changes)).join(), /phase "frontend"/);
  });
});

describe("decisions", () => {
  const path = "filierai/decisions/dh-0001.md";

  it("need an ID that matches the file name", () => {
    assert.match(errors(findingsFor(replaceIn(path, "id: dh-0001", "id: dh-0009"))).join(), /match the file name/);
  });

  it("reject a type outside the list", () => {
    assert.match(errors(findingsFor(replaceIn(path, "type: check", "type: wish"))).join(), /type must be one of/);
  });

  it("reject a role the role map does not know", () => {
    assert.match(errors(findingsFor(replaceIn(path, "decided_by: tech-lead", "decided_by: ceo"))).join(), /"ceo"/);
  });

  it("need a category when structural", () => {
    const changes = replaceIn(path, "structural: false", "structural: true");
    assert.match(errors(findingsFor(changes)).join(), /names its category/);
  });

  it("accept a structural decision with a category of the contract", () => {
    const changes = replaceIn(path, "structural: false", "structural: true\nstructural_category: data-schema");
    assert.deepEqual(errors(findingsFor(changes)), []);
  });

  it("report a source that does not resolve", () => {
    const changes = replaceIn(path, "interviews/2026-12-08-start/testing.unit", "interviews/2026-12-08-start/nope");
    assert.match(errors(findingsFor(changes)).join(), /no such interview/);
  });

  it("need what realizes them once confirmed", () => {
    assert.match(errors(findingsFor(replaceIn(path, "[filierai/checks.md]", "[]"))).join(), /realized_by must list/);
  });

  it("name the model of a minimum-model decision, and the station it is for", () => {
    const changes = replaceIn(path, "type: check", "type: minimum-model");
    assert.match(errors(findingsFor(changes)).join(), /model must be one of: haiku, sonnet, opus, fable/);
    const named = replaceIn(path, "type: check", "type: minimum-model\nmodel: sonnet\nrole: reviewer");
    assert.deepEqual(errors(findingsFor(named)), []);
    const station = replaceIn(path, "type: check", "type: minimum-model\nmodel: sonnet\nrole: triage");
    assert.match(errors(findingsFor(station)).join(), /role must be a station of the line/);
  });

  it("come from answers of the interview, never from a generated file", () => {
    const changes = replaceIn(path, "sources: [interviews/2026-12-08-start/testing.unit]", "sources: [filierai/roles.md]");
    assert.match(errors(findingsFor(changes)).join(), /sources: "filierai\/roles.md" is not an interview answer/);
  });

  it("still open, as a candidate of the close of a change, cite the paths that raised it", () => {
    const changes = replaceIn(path, "sources: [interviews/2026-12-08-start/testing.unit]", "sources: [src/Api/InstrumentsEndpoints.cs]");
    const open = { [path]: changes[path].replace("status: confirmed", "status: open") };
    assert.deepEqual(errors(findingsFor(open)), []);
  });

  it("cite an answer to one of the setup's own steps", () => {
    const answer = "---\nnode: setup.roles\noutcome: decided\nanswer: tech-lead owns the backend\nauthor: tech-lead\narea: backend\ndate: 2026-12-08\n---\n";
    const changes = {
      ...replaceIn(path, "interviews/2026-12-08-start/testing.unit", "interviews/2026-12-08-start/setup.roles"),
      "filierai/interviews/2026-12-08-start/setup.roles.md": answer,
    };
    assert.deepEqual(errors(findingsFor(changes)), []);
    const unknown = { "filierai/interviews/2026-12-08-start/setup.mood.md": answer.replace("setup.roles", "setup.mood") };
    assert.match(errors(findingsFor(unknown)).join(), /node "setup.mood" is not in the taxonomy nor one of the setup's steps/);
  });

  it("are never realized by the index", () => {
    const changes = replaceIn(path, "[filierai/checks.md]", "[filierai/README.md]");
    assert.match(errors(findingsFor(changes)).join(), /realized_by names filierai\/README.md, the index/);
  });

  it("of a tool that no file applies yet have no realized_by", () => {
    const changes = replaceIn(path, "type: check", "type: tool");
    const without = { [path]: changes[path].replace("realized_by: [filierai/checks.md]\n", "") };
    assert.deepEqual(errors(findingsFor(without)), []);
  });

  it("set the least model of a station of the line", () => {
    const decision = replaceIn(path, "type: check", "type: minimum-model\nmodel: opus");
    const line = { "filierai/line.md": docExample("1. Line configuration") };
    assert.match(errors(findingsFor({ ...decision, ...line })).join(), /models.implementation is sonnet, below opus, the minimum dh-0001 decided for it/);
    const raised = { "filierai/line.md": line["filierai/line.md"].replace("implementation: sonnet", "implementation: opus") };
    assert.deepEqual(errors(findingsFor({ ...decision, ...raised })).filter((e) => e.includes("models.")), []);
  });

  it("signal a body over the budget", () => {
    const changes = replaceIn(path, "Every change runs the build and the tests.", "line\n".repeat(16));
    assert.match(signals(findingsFor(changes)).join(), /over the budget of 15/);
  });
});

describe("patterns", () => {
  const path = "filierai/patterns/endpoint.md";

  it("need a reference to an existing line", () => {
    const changes = replaceIn(path, "InstrumentsEndpoints.cs:3", "InstrumentsEndpoints.cs:300");
    assert.match(errors(findingsFor(changes)).join(), /has 6 lines/);
  });

  it("reject a reference outside the project", () => {
    const changes = replaceIn(path, "src/Api/InstrumentsEndpoints.cs:3", "../outside.cs:1");
    assert.match(errors(findingsFor(changes)).join(), /inside the project/);
  });

  it("need a name that matches the file name", () => {
    assert.match(errors(findingsFor(replaceIn(path, "pattern: endpoint", "pattern: handler"))).join(), /file name/);
  });

  it("may wait for their code while proposed", () => {
    const changes = replaceIn(path, "reference: src/Api/InstrumentsEndpoints.cs:3\ncommit: abc1234\n", "");
    const proposed = { [path]: changes[path].replace("status: confirmed", "status: proposed").replace(
      "verification: [tests/Architecture/LayerTests.cs:3]\n", "") };
    assert.deepEqual(errors(findingsFor(proposed)), []);
    assert.match(errors(findingsFor(changes)).join(), /reference is required/);
  });

  it("signal a reference whose file changed since its commit", () => {
    const findings = findingsFor({}, { changedSince: () => true });
    assert.match(signals(findings).join(), /changed since abc1234/);
  });

  it("signal a commit the repository does not have", () => {
    const findings = findingsFor({}, { changedSince: () => null });
    assert.match(signals(findings).join(), /not in the repository/);
  });
});

describe("pattern commits on the integration branch", () => {
  it("rejects a commit that is not in the history of HEAD, as after a squash merge", () => {
    const findings = findingsFor({}, { changedSince: () => false, reachable: () => false });
    assert.match(errors(findings).join(), /abc1234 is not in the history of HEAD/);
  });

  it("accepts a commit in the history of HEAD", () => {
    const findings = findingsFor({}, { changedSince: () => false, reachable: () => true });
    assert.deepEqual(errors(findings), []);
  });
});

describe("tailoring files of the domain plugins", () => {
  const tailoring = (value) => ({ ".eng-skills/api-design.md": `---\npattern_refs: ${value}\nother: kept\n---\n\n## Notes\n` });
  const earlier = (value) => ({ ".eng-skills/api-design.md": `# Tailoring\n\n\`\`\`config\npattern_refs: ${value}\n\`\`\`\n` });
  const about = (findings) => signals(findings).filter((s) => s.includes("pattern_refs"));

  it("signals a tailoring whose pattern_refs is not filierai/patterns", () => {
    assert.match(signals(findingsFor(tailoring("docs/patterns"))).join(),
      /\.eng-skills\/api-design\.md: pattern_refs is docs\/patterns, not filierai\/patterns/);
  });

  it("accepts filierai/patterns, quoted or not", () => {
    assert.deepEqual(about(findingsFor(tailoring('"filierai/patterns"'))), []);
    assert.deepEqual(about(findingsFor(tailoring("filierai/patterns/"))), []);
  });

  it("still reads a key in the body, the form before contract 0.4, and signals it", () => {
    const found = about(findingsFor(earlier("docs/patterns")));
    assert.equal(found.length, 2);
    assert.match(found.join(), /in the body, an earlier form/);
    assert.match(found.join(), /pattern_refs is docs\/patterns/);
  });

  it("signals a front matter it cannot read, and does not take its lines for the earlier form", () => {
    const file = { ".eng-skills/api-design.md": "---\npattern_refs: [docs\n---\n" };
    const found = signals(findingsFor(file)).filter((s) => s.startsWith(".eng-skills/"));
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], /front matter is not valid YAML/);
  });

  it("reads the front matter over a body that says otherwise", () => {
    const file = { ".eng-skills/api-design.md": "---\npattern_refs: filierai/patterns\n---\n\npattern_refs: docs/patterns\n" };
    assert.deepEqual(about(findingsFor(file)), []);
  });
});

describe("interview answers", () => {
  const path = "filierai/interviews/2026-12-08-start/tactical.md";

  it("need the reason of a skip", () => {
    assert.match(errors(findingsFor(replaceIn(path, "reason: CRUD with no invariants to protect\n", ""))).join(), /reason/);
  });

  it("name a node of the taxonomy", () => {
    const changes = { "filierai/interviews/2026-12-08-start/made.up.md": FILES[path].replace("node: tactical", "node: made.up") };
    assert.match(errors(findingsFor(changes)).join(), /"made.up" is not in the taxonomy/);
  });

  it("accept an answer in the person's words on a node without options", () => {
    const style = FILES["filierai/interviews/2026-12-08-start/architecture.style.md"];
    const changes = {
      "filierai/interviews/2026-12-08-start/security.threat-model.md":
        style.replace("node: architecture.style", "node: security.threat-model").replace("answer: monolith", "answer: reviewed at every release"),
    };
    const findings = findingsFor(changes);
    assert.deepEqual([errors(findings), signals(findings)], [[], []]);
  });

  it("signal an answer outside the node's options", () => {
    const changes = replaceIn("filierai/interviews/2026-12-08-start/architecture.style.md", "answer: monolith", "answer: blob");
    assert.match(signals(findingsFor(changes)).join(), /outside the node's options/);
  });

  describe("on a retired node", () => {
    const retired = "filierai/interviews/2026-12-08-start/tactical.orm.md";
    const ormAnswer = (answer) => ({
      [retired]: FILES["filierai/interviews/2026-12-08-start/architecture.style.md"]
        .replace("node: architecture.style", "node: tactical.orm").replace("answer: monolith", `answer: ${answer}`),
    });
    // The taxonomy with the options of one node changed, to tell the retired node's options from its replacement's.
    const withOptions = (id, options) => {
      const nodes = new Map(taxonomy.nodes);
      nodes.set(id, { ...nodes.get(id), options });
      return { ...taxonomy, nodes };
    };
    const findingsWith = (tax, changes) => {
      const project = makeProject(changes);
      try {
        return validateFolder(readFolder(project.root), tax);
      } finally {
        project.cleanup();
      }
    };

    it("check a moved answer against the options of the node that replaces it", () => {
      const found = signals(findingsWith(withOptions("persistence.orm", ["micro-orm", "raw-sql"]), ormAnswer("full-orm"))).join();
      assert.match(found, /answer "full-orm" is outside the options of persistence\.orm \(micro-orm, raw-sql\)/);
    });

    it("tell each file on the same retired node what happens to its own answer", () => {
      const later = "filierai/interviews/2026-12-09-again/tactical.orm.md";
      const skip = FILES["filierai/interviews/2026-12-08-start/tactical.md"].replace("node: tactical", "node: tactical.orm");
      const found = signals(findingsWith(taxonomy, { ...ormAnswer("full-orm"), [later]: skip }));
      assert.ok(found.some((s) => s.startsWith(`${later}:`) && /asked again/.test(s)), found.join("\n"));
      assert.ok(found.some((s) => s.startsWith("filierai/interviews/2026-12-08-start/tactical.orm.md:") && /a later answer/.test(s)), found.join("\n"));
    });

    it("accept a moved answer the replacing node offers, whatever the retired node offered", () => {
      const found = signals(findingsWith(withOptions("tactical.orm", ["other"]), ormAnswer("full-orm"))).join();
      assert.doesNotMatch(found, /outside/);
      assert.match(found, /reads as one to persistence\.orm/);
    });
  });

  it("need the role a node is delegated to", () => {
    const changes = replaceIn(path, "outcome: skipped", "outcome: delegated");
    assert.match(errors(findingsFor(changes)).join(), /delegated_to/);
  });

  it("live in a session folder named by date", () => {
    const changes = { "filierai/interviews/start/tactical.md": FILES[path] };
    assert.match(errors(findingsFor(changes)).join(), /session folder "start"/);
  });
});

describe("the checks map", () => {
  const path = "filierai/checks.md";

  it("rejects a reviewer written as a computational check", () => {
    const changes = replaceIn(path, 'runs: "exit 0"', 'runs: "reviewer: someone"');
    assert.match(errors(findingsFor(changes)).join(), /a reviewer is an inferential check/);
  });

  it("rejects a structural category outside the contract's list", () => {
    assert.match(errors(findingsFor(replaceIn(path, "category: data-schema", "category: money"))).join(), /"money"/);
  });

  it("rejects a decision that does not exist", () => {
    assert.match(errors(findingsFor(replaceIn(path, "decisions: [dh-0001]", "decisions: [dh-0042]"))).join(), /dh-0042/);
  });

  it("rejects structural written as a map instead of a list", () => {
    const changes = replaceIn(path, '  - category: data-schema\n    when_touching: ["src/**/Migrations/**"]',
      '  data-schema:\n    when_touching: ["src/**/Migrations/**"]');
    assert.match(errors(findingsFor(changes)).join(), /structural must be a list/);
  });

  it("rejects a path pattern that does not start at the project root", () => {
    for (const glob of ["./src/**", "../src/**", "/src/**", "src/../x/**", "src/", "src//x/**", "src\\\\x/**", " "]) {
      const changes = replaceIn(path, '["src/**/Migrations/**"]', `["${glob}"]`);
      assert.match(errors(findingsFor(changes)).join(), /when_touching must list path patterns from the project root/, glob);
    }
  });

  it("rejects a pattern whose verification is not a list", () => {
    const changes = replaceIn("filierai/patterns/endpoint.md", "verification: [tests/Architecture/LayerTests.cs:3]",
      "verification: tests/Architecture/LayerTests.cs:3");
    assert.match(errors(findingsFor(changes)).join(), /verification must be a list/);
  });

  it("rejects a decision whose structural mark is not a boolean", () => {
    const changes = replaceIn("filierai/decisions/dh-0001.md", "structural: false", 'structural: "no"');
    assert.match(errors(findingsFor(changes)).join(), /structural must be true or false/);
  });

  it("rejects the same check twice", () => {
    const changes = replaceIn(path, "id: c-review-architecture", "id: c-build-test");
    assert.match(errors(findingsFor(changes)).join(), /listed twice/);
  });
});

describe("the line's configuration", () => {
  const path = "filierai/line.md";
  const LINE = `---
integration:
  branch: main
conflict_strategy:
  mode: decision-locks
  decision: dh-0001
max_parallel: 1
thresholds: [low, high]
floor_rules:
  - id: fr-migration
    when: migration
    paths: ["src/**/Migrations/**"]
    floor: high
  - id: fr-dependencies
    when: dependency-manifest
    paths: ["package.json", "package-lock.json"]
    floor: high
gates:
  implementation-exit:
    max_holds: 3
treatments:
  low:
    confirm: auto
    chain: [specification, implementation, review, merge]
    max_reworks: 2
    reviewers: [checks, independent]
    approvals: []
    merge: pull-request
  high:
    confirm: person
    chain: [analysis, specification, implementation, review, human-review, merge]
    max_reworks: 3
    reviewers: [checks, independent, domain]
    approvals: [specification]
    merge: pull-request
---

# The line
`;

  it("accepts a valid configuration", () => {
    assert.deepEqual(errors(findingsFor({ [path]: LINE })), []);
  });

  it("is not required", () => {
    assert.deepEqual(errors(findingsFor()).filter((error) => error.startsWith(path)), []);
  });

  it("reports the problems the line would refuse it for", () => {
    const changes = { [path]: LINE.replace('    paths: ["src/**/Migrations/**"]\n', "").replace("max_holds: 3", "max_holds: 0") };
    const found = errors(findingsFor(changes)).join("\n");
    assert.match(found, /floor_rules\[0\]\.paths/);
    assert.match(found, /max_holds/);
  });

  it("rejects a conflict strategy whose decision is not in the register", () => {
    const changes = { [path]: LINE.replace("decision: dh-0001", "decision: dh-0042") };
    assert.match(errors(findingsFor(changes)).join(), /conflict_strategy\.decision: .*dh-0042/);
  });
});
