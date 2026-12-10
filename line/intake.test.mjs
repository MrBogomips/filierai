import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { confirm, declare, enter, personActing, propose } from "./intake.mjs";
import { standIn } from "./platform.mjs";
import { readRuleSources } from "./sources.mjs";
import { initLine, openLine } from "./state.mjs";
import { checkState, recordEvents, slugOf } from "./tasks.mjs";
import { INTEGRATION, OWNER, STATE, gitIn, lineFiles, makeProject, projectFiles } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const owner = standIn(OWNER.account);
const subjects = (line) => gitIn(line.worktree, "log", "--format=%s", STATE).split("\n");
const TASK = { title: "Cancel an order twice without an error", source: "github#128", category: "orders", role: OWNER.role };

function lineOf(t, files = projectFiles(), options = { remote: false }) {
  const project = makeProject(t, { ...options, files });
  initLine(project.checkout, INTEGRATION);
  return openLine(project.checkout);
}

const plan = (id, declares = {}) => {
  const fields = { decisions: [], canonical: [], paths: ["docs/**"], size: 10, ...declares };
  return `---\ntask: ${id}\ndeclares: ${JSON.stringify(fields)}\n---\n\n# Plan\n`;
};

/** A task that has entered and declared. */
function declared(t, declares) {
  const line = lineOf(t);
  const { id } = enter(line, owner, TASK);
  declare(line, id, plan(id, declares));
  return { line, id };
}

describe("the sources of the floor rules", () => {
  it("are read from the integration branch, whatever the checkout holds", (t) => {
    const line = lineOf(t);
    gitIn(line.checkout, "switch", "--quiet", "-c", "task/t-0001-x");
    gitIn(line.checkout, "rm", "--quiet", "-r", "filierai", "src");
    gitIn(line.checkout, "commit", "--quiet", "-m", "remove everything on a task's branch");

    const sources = readRuleSources(line);
    assert.ok(sources.files.includes("src/Orders/Order.cs"));
    assert.deepEqual(sources.structuralPaths, ["src/**/Migrations/**"]);
    assert.deepEqual(sources.structuralDecisions, ["dh-0009"]);
    assert.deepEqual(sources.canonicalFiles, ["src/Orders/Order.cs", "tests/Architecture/LayerTests.cs"]);
    assert.deepEqual([...sources.decisions.keys()], ["dh-0009", "dh-0027", "dh-0033"]);
    assert.deepEqual([...sources.patterns.keys()], ["patterns/aggregate-access"]);
  });

  it("leave out the files of a retired pattern", (t) => {
    const files = projectFiles();
    files["filierai/patterns/aggregate-access.md"] = files["filierai/patterns/aggregate-access.md"].replace("status: confirmed", "status: retired");
    assert.deepEqual(readRuleSources(lineOf(t, files)).canonicalFiles, []);
  });

  const malformed = (title, path, change, pattern) =>
    it(`refuse ${title}`, (t) => {
      const files = projectFiles();
      files[path] = change(files[path]);
      assert.throws(() => readRuleSources(lineOf(t, files)), refuses(pattern));
    });

  malformed("a decision whose structural mark is not true or false", "filierai/decisions/dh-0009.md", (text) => text.replace("structural: true", 'structural: "true"'), /dh-0009\.md: structural must be true or false/);
  malformed("a decision filed under another ID", "filierai/decisions/dh-0027.md", (text) => text.replace("id: dh-0027", "id: dh-0009"), /dh-0027\.md: id must be dh-0027/);
  malformed("a pattern filed under another name", "filierai/patterns/aggregate-access.md", (text) => text.replace("pattern: aggregate-access", "pattern: endpoint"), /pattern must be aggregate-access/);
  malformed("a pattern whose verification is not a list", "filierai/patterns/aggregate-access.md", (text) => text.replace("[tests/Architecture/LayerTests.cs:1]", "tests/Architecture/LayerTests.cs:1"), /verification must be a list/);
  malformed("a pattern whose reference leaves the project", "filierai/patterns/aggregate-access.md", (text) => text.replace("src/Orders/Order.cs:1", "../Order.cs:1"), /must be a path from the project's root/);
  malformed("a checks map whose structural categories are not a list", "filierai/checks.md", (text) => text.replace(/structural:\n.*\n?/, "structural: {category: data-schema}\n"), /checks\.md: structural must be a list/);
  malformed("a structural category without its paths", "filierai/checks.md", (text) => text.replace("when_touching: [\"src/**/Migrations/**\"]", "paths: [\"src/**\"]"), /structural\[0\]\.when_touching must be a list of globs/);

  it("read a reference written with a leading ./ as the same file", (t) => {
    const files = projectFiles();
    files["filierai/patterns/aggregate-access.md"] = files["filierai/patterns/aggregate-access.md"].replace("src/Orders/Order.cs:1", "./src/Orders/Order.cs:1");
    assert.deepEqual(readRuleSources(lineOf(t, files)).canonicalFiles, ["src/Orders/Order.cs", "tests/Architecture/LayerTests.cs"]);
  });

  it("refuse a project without a checks map", (t) => {
    assert.throws(() => readRuleSources(lineOf(t, lineFiles())), refuses(/has no filierai\/checks\.md/));
  });

  it("refuse a folder with a file that cannot be read", (t) => {
    const files = { ...projectFiles(), "filierai/decisions/dh-0030.md": "no header\n" };
    assert.throws(() => readRuleSources(lineOf(t, files)), refuses(/cannot be read:\s+- filierai\/decisions\/dh-0030\.md/));
  });
});

describe("a person's command", () => {
  it("is recorded under the role the account holds", (t) => {
    assert.equal(personActing(lineOf(t), owner, OWNER.role), "person:orders-owner");
    assert.equal(personActing(lineOf(t), standIn("@Example-User"), OWNER.role), "person:orders-owner");
  });

  it("is refused without a role, with a role the map does not have, or one the account does not hold", (t) => {
    const line = lineOf(t);
    assert.throws(() => personActing(line, owner, undefined), refuses(/--role <role>/));
    assert.throws(() => personActing(line, owner, "release-owner"), refuses(/no role release-owner/));
    assert.throws(() => personActing(line, standIn("someone-else"), OWNER.role), refuses(/someone-else does not hold the role orders-owner in the role map$/));
  });

  it("says so when only teams hold the role", (t) => {
    assert.throws(() => personActing(lineOf(t), owner, "architecture-owner"), refuses(/only teams hold it/));
  });
});

describe("enter", () => {
  it("gives the task the next ID and a folder named after its title", (t) => {
    const line = lineOf(t);
    const first = enter(line, owner, TASK);
    const second = enter(line, owner, { ...TASK, title: "Export orders as CSV", dependsOn: [first.id] });

    assert.equal(first.id, "t-0001");
    assert.equal(second.id, "t-0002");
    assert.equal(existsSync(join(line.work, "t-0001-cancel-an-order-twice-without-an-error")), true);
    assert.deepEqual(first.events[0].data, { title: TASK.title, source: "github#128", category: "orders", depends_on: [] });
    assert.equal(first.events[0].actor, "person:orders-owner");
    assert.deepEqual(second.header.depends_on, ["t-0001"]);
    assert.equal(subjects(line)[0], "t-0002 task-entered (seq 1)");
  });

  it("never gives two checkouts the same ID", (t) => {
    const project = makeProject(t, { files: projectFiles() });
    initLine(project.checkout, INTEGRATION);
    const other = project.clone("other");
    initLine(other, INTEGRATION);

    assert.equal(enter(openLine(project.checkout), owner, TASK).id, "t-0001");
    assert.equal(enter(openLine(other), owner, TASK).id, "t-0002");
  });

  it("refuses a task without a title, one from who does not hold the role, and one that depends on no task", (t) => {
    const line = lineOf(t);
    assert.throws(() => enter(line, owner, { ...TASK, title: "" }), refuses(/needs a title/));
    assert.throws(() => enter(line, standIn("someone-else"), TASK), refuses(/does not hold the role/));
    assert.throws(() => enter(line, owner, { ...TASK, dependsOn: ["t-0007"] }), refuses(/t-0007, which the task would depend on/));
    assert.throws(() => enter(line, owner, { ...TASK, category: "Orders!" }), (error) => error.name === "FormatError");
    assert.deepEqual(checkState(line), { tasks: 0, problems: [] });
  });
});

describe("a folder's slug", () => {
  it("is the title's words in lowercase, cut at a word", () => {
    assert.equal(slugOf("Cancel an order twice"), "cancel-an-order-twice");
    assert.equal(slugOf("  Résumé: export — PDF/A  "), "resume-export-pdf-a");
    assert.equal(slugOf("Rename the order status labels in every screen of the back office"), "rename-the-order-status-labels-in-every");
    assert.equal(slugOf("a".repeat(60)), "a".repeat(40));
  });

  it("is never empty", () => {
    assert.equal(slugOf("注文"), "task");
    assert.equal(slugOf("!!!"), "task");
  });
});

describe("declare", () => {
  it("stores the plan and records its declarations as one commit", (t) => {
    const line = lineOf(t);
    const { id } = enter(line, owner, TASK);
    const text = plan(id, { decisions: ["dh-0027"], canonical: ["patterns/aggregate-access"] });
    const result = declare(line, id, text);

    assert.deepEqual(result.events.map((event) => [event.type, event.actor]), [["declared", "agent:intake"]]);
    assert.deepEqual(result.header.declares, { decisions: ["dh-0027"], canonical: ["patterns/aggregate-access"], paths: ["docs/**"], size: 10, changes_line: false });
    const [task] = [join(line.work, "t-0001-cancel-an-order-twice-without-an-error")];
    assert.equal(readFileSync(join(task, "plan.md"), "utf8"), text);
    assert.equal(subjects(line)[0], "t-0001 declared (seq 2)");
    assert.equal(gitIn(line.worktree, "show", "--name-only", "--format=", "HEAD").split("\n").length, 3);
  });

  it("refuses the plan of another task, a plan that is wrong in form, and what the project does not have", (t) => {
    const line = lineOf(t);
    const { id } = enter(line, owner, TASK);
    assert.throws(() => declare(line, id, plan("t-0009")), refuses(/the plan is of t-0009, not of t-0001/));
    assert.throws(() => declare(line, id, plan(id, { paths: [] })), (error) => error.name === "FormatError");
    assert.throws(
      () => declare(line, id, plan(id, { decisions: ["dh-0099"], canonical: ["patterns/unknown"] })),
      refuses(/does not have: dh-0099, patterns\/unknown/),
    );
    assert.equal(subjects(line)[0], "t-0001 task-entered (seq 1)");
  });
});

describe("propose", () => {
  it("records the floor the tool computes, and confirms a threshold whose treatment says so", (t) => {
    const { line, id } = declared(t);
    const result = propose(line, id, "low");

    assert.equal(result.confirmed, true);
    assert.deepEqual(result.events.map((event) => [event.type, event.actor]), [
      ["threshold-proposed", "agent:intake"],
      ["threshold-confirmed", "tool"],
      ["chain-changed", "tool"],
    ]);
    assert.deepEqual(result.events[0].data, { floor: "low", rules: [], proposed: "low" });
    assert.equal(result.header.status, "queued");
    assert.equal(result.header.threshold.confirmed_by, "tool");
    assert.deepEqual(result.header.chain, line.config.treatments.low.chain);
    assert.equal(subjects(line)[0], "t-0001 threshold-proposed, threshold-confirmed, chain-changed (seq 3-5)");
  });

  it("leaves a threshold that a person confirms waiting", (t) => {
    const { line, id } = declared(t, { paths: ["Directory.Packages.props"] });
    const result = propose(line, id, "medium");

    assert.equal(result.confirmed, false);
    assert.deepEqual(result.events.map((event) => event.type), ["threshold-proposed"]);
    assert.deepEqual(result.events[0].data, { floor: "medium", rules: ["fr-dependencies"], proposed: "medium" });
    assert.equal(result.header.status, "waiting");
    assert.deepEqual(result.header.chain, []);
  });

  it("never proposes below the floor", (t) => {
    const { line, id } = declared(t, { paths: ["src/Orders/**"] });
    assert.throws(() => propose(line, id, "low"), refuses(/the floor of t-0001 is structural \(fr-structural, fr-canonical, fr-migration\)/));
  });

  it("asks for the reason of a proposal above the floor, and records it", (t) => {
    const { line, id } = declared(t);
    assert.throws(() => propose(line, id, "medium"), refuses(/above the floor of t-0001, low: say why/));
    const result = propose(line, id, "medium", { reason: "touches the checkout flow" });
    assert.equal(result.header.threshold.reason, "touches the checkout flow");
    assert.equal(result.confirmed, false);
  });

  it("refuses a name that is not a threshold, and a task that has declared nothing", (t) => {
    const line = lineOf(t);
    const { id } = enter(line, owner, TASK);
    assert.throws(() => propose(line, id, "extreme"), refuses(/"extreme" is not a threshold of the line: low, medium/));
    assert.throws(() => propose(line, id, "low"), refuses(/has declared nothing yet/));
  });
});

describe("confirm", () => {
  function proposed(t) {
    const { line, id } = declared(t, { paths: ["Directory.Packages.props"] });
    propose(line, id, "medium");
    return { line, id };
  }

  it("records the person's confirmation and sets the chain of the threshold", (t) => {
    const { line, id } = proposed(t);
    const result = confirm(line, owner, id, { role: OWNER.role });

    assert.deepEqual(result.events.map((event) => [event.type, event.actor]), [
      ["threshold-confirmed", "person:orders-owner"],
      ["chain-changed", "tool"],
    ]);
    assert.equal(result.header.threshold.confirmed, "medium");
    assert.deepEqual(result.header.chain, line.config.treatments.medium.chain);
    assert.equal(result.header.status, "queued");
    assert.deepEqual(checkState(line), { tasks: 1, problems: [] });
  });

  it("takes another threshold with its reason, never one below the floor", (t) => {
    const { line, id } = proposed(t);
    assert.throws(() => confirm(line, owner, id, { role: OWNER.role, threshold: "high" }), refuses(/high is not the proposed threshold, medium: say why/));
    assert.throws(
      () => confirm(line, owner, id, { role: OWNER.role, threshold: "low", reason: "it is small" }),
      refuses(/confirms a threshold below the floor/),
    );
    const result = confirm(line, owner, id, { role: OWNER.role, threshold: "high", reason: "the release is near" });
    assert.equal(result.header.threshold.confirmed, "high");
    assert.deepEqual(result.header.chain, line.config.treatments.high.chain);
  });

  it("is the last word: no proposal follows while the declarations stand, and the tool confirms none after", (t) => {
    const { line, id } = declared(t);
    propose(line, id, "medium", { reason: "touches the checkout flow" });
    confirm(line, owner, id, { role: OWNER.role, threshold: "high", reason: "the release is near" });

    assert.throws(() => propose(line, id, "low"), refuses(/proposes again a threshold that is confirmed/));
    declare(line, id, plan(id));
    assert.throws(() => propose(line, id, "low"), refuses(/proposes again a threshold that is confirmed/));

    declare(line, id, plan(id, { size: 11 }));
    const again = propose(line, id, "low");
    assert.equal(again.confirmed, false);
    assert.equal(again.header.status, "waiting");
    assert.equal(again.header.threshold.confirmed, "high");
  });

  it("is refused from who does not hold the role, and when nothing is proposed", (t) => {
    const { line, id } = declared(t);
    assert.throws(() => confirm(line, standIn("someone-else"), id, { role: OWNER.role }), refuses(/does not hold the role/));
    assert.throws(() => confirm(line, owner, id, { role: OWNER.role }), refuses(/no proposed threshold to confirm/));
  });
});

describe("declarations that change", () => {
  it("make the proposal stale before the chain starts: a new one is needed", (t) => {
    const { line, id } = declared(t, { paths: ["Directory.Packages.props"] });
    propose(line, id, "medium");
    declare(line, id, plan(id, { paths: ["src/Orders/**"] }));

    assert.throws(() => confirm(line, owner, id, { role: OWNER.role }), refuses(/made before the declarations changed/));
    const again = propose(line, id, "structural");
    assert.equal(again.header.threshold.floor, "structural");
    assert.equal(confirm(line, owner, id, { role: OWNER.role }).header.threshold.confirmed, "structural");
  });

  it("propose a raise to a person once the chain has started, when their floor is above the threshold", (t) => {
    const { line, id } = declared(t);
    propose(line, id, "low");
    recordEvents(line, id, [{ type: "phase-started", actor: "supervisor", phase: "specification", round: 1, data: { cause: "chain" } }]);

    const same = declare(line, id, plan(id, { paths: ["docs/**", "README.md"] }));
    assert.deepEqual(same.events.map((event) => [event.type, event.actor]), [["declared", "agent:specification"]]);

    const raised = declare(line, id, plan(id, { paths: ["Directory.Packages.props"] }));
    assert.deepEqual(raised.events.map((event) => [event.type, event.phase, event.round]), [
      ["declared", "specification", 1],
      ["reassessment-proposed", "specification", 1],
    ]);
    assert.deepEqual(raised.events[1].data, { from: "low", to: "medium", trigger: "declarations" });
    assert.equal(raised.header.status, "waiting");

    // While the raise waits, declarations within it are recorded, and those above it wait for the answer.
    const within = declare(line, id, plan(id, { paths: ["Directory.Packages.props"], size: 12 }));
    assert.deepEqual(within.events.map((event) => event.type), ["declared"]);
    assert.throws(() => declare(line, id, plan(id, { paths: ["src/Orders/**"] })), refuses(/above the raise to medium that waits for a person/));
  });

  it("are refused when a path is not written from the project's root", (t) => {
    const { line, id } = declared(t);
    for (const path of ["./src/Orders/Migrations/002.sql", "/src/x", "src/../x", "src/Orders/"]) {
      assert.throws(() => declare(line, id, plan(id, { paths: [path] })), (error) => error.name === "FormatError" && /from the project's root/.test(error.message), path);
    }
  });
});

describe("a change of the configuration", () => {
  it("counts from the next command, once it is on the integration branch", (t) => {
    const { line, id } = declared(t, { size: 300 });
    const file = join(line.checkout, "filierai/line.md");
    writeFileSync(file, readFileSync(file, "utf8").replace("over_lines: 400", "over_lines: 200"));
    gitIn(line.checkout, "commit", "--quiet", "--all", "-m", "lower the size rule");

    const result = propose(openLine(line.checkout), id, "medium");
    assert.deepEqual(result.events[0].data, { floor: "medium", rules: ["fr-size"], proposed: "medium" });
  });
});
