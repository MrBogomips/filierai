import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { STRUCTURAL_CATEGORIES } from "./formats.mjs";
import { coverage, parseCondition, readAnswers, readTaxonomy } from "./taxonomy.mjs";

const { version, nodes } = readTaxonomy();
const stateOf = (rows, id) => rows.find((row) => row.node === id);

describe("the plugin's taxonomy copy", () => {
  it("is read with its version and every node", () => {
    assert.match(version, /^\d+\.\d+$/);
    assert.ok(nodes.size > 10);
    assert.equal(nodes.get("architecture.style").parent, "architecture");
  });

  it("marks structural nodes only with categories the folder's check accepts", () => {
    const structural = [...nodes.values()].filter((node) => node.structural);
    assert.ok(structural.some((node) => node.id === "architecture.evolution"));
    for (const node of structural) assert.ok(STRUCTURAL_CATEGORIES.includes(node.structural_category), node.id);
  });

  it("names a released plugin and skill for every question's method", () => {
    const questions = [...nodes.values()].filter((node) => node.level === 2 && node.status !== "retired");
    for (const node of questions) assert.ok(node.plugin && node.skill && node.planned === false, node.id);
  });
});

describe("the nodes taxonomy 0.7 adds", () => {
  const added = ["architecture.evolution", "security.threat-model", "platform.rollout", "operations.incidents"];

  it("are the only ones left to ask when every earlier node has an answer", () => {
    const earlier = [...nodes.values()].filter((node) => node.level === 2 && node.status !== "retired" && !added.includes(node.id));
    const answers = earlier.map((node) => ({ node: node.id, outcome: "open", reason: "later" }));
    const unanswered = coverage(nodes, answers).filter((row) => row.state === "unanswered").map((row) => row.node);
    assert.deepEqual(unanswered.sort(), [...added].sort());
  });

  it("are covered by the earlier skip of their branch", () => {
    const answers = added.map((id) => ({ node: id.split(".")[0], outcome: "skipped" }));
    const rows = coverage(nodes, answers);
    assert.deepEqual(added.map((id) => stateOf(rows, id)?.state), added.map(() => "skipped"));
  });
});

describe("skip_if conditions", () => {
  it("parse both operators", () => {
    assert.deepEqual(parseCondition("frontend == none"), { node: "frontend", op: "==", value: "none" });
    assert.deepEqual(parseCondition("domain.approach != ddd"), { node: "domain.approach", op: "!=", value: "ddd" });
  });

  it("reject anything else", () => {
    assert.equal(parseCondition("frontend is none"), null);
  });
});

describe("coverage", () => {
  it("leaves every node unanswered before the interview, and every branch applying", () => {
    const rows = coverage(nodes, []);
    assert.equal(rows.length, [...nodes.values()].filter((node) => node.status !== "retired").length);
    for (const row of rows) assert.equal(row.state, nodes.get(row.node).level === 1 ? "applies" : "unanswered");
  });

  it("reads a skipped node as the answer none in a condition", () => {
    const conditioned = [...nodes.values()].find((node) => (node.skip_if ?? []).includes("frontend == none"));
    const rows = coverage(nodes, [{ node: "frontend", outcome: "skipped" }]);
    assert.equal(stateOf(rows, conditioned.id).state, "skipped");
  });

  it("lists each first-level branch before its own nodes", () => {
    const ids = coverage(nodes, []).map((row) => row.node);
    assert.ok(ids.indexOf("architecture") < ids.indexOf("architecture.style"));
  });

  it("covers a whole branch with a skipped first-level node", () => {
    const rows = coverage(nodes, [{ node: "tactical", outcome: "skipped" }]);
    const child = [...nodes.values()].find((node) => node.parent === "tactical");
    assert.deepEqual(stateOf(rows, child.id), { node: child.id, state: "skipped", by: "tactical" });
  });

  it("applies a skip_if condition only once the node it reads is decided", () => {
    const conditioned = [...nodes.values()].find((node) => (node.skip_if ?? []).includes("domain.approach != ddd"));
    assert.ok(conditioned, "the taxonomy has a node conditioned on domain.approach");
    assert.equal(stateOf(coverage(nodes, []), conditioned.id).state, "unanswered");
    const rows = coverage(nodes, [{ node: "domain.approach", outcome: "decided", answer: "crud" }]);
    assert.equal(stateOf(rows, conditioned.id).state, "skipped");
    const ddd = coverage(nodes, [{ node: "domain.approach", outcome: "decided", answer: "ddd" }]);
    assert.equal(stateOf(ddd, conditioned.id).state, "unanswered");
  });

  it("keeps a node's own answer over a skipped ancestor", () => {
    const rows = coverage(nodes, [
      { node: "tactical", outcome: "skipped" },
      { node: "tactical.read-side", outcome: "open" },
    ]);
    assert.equal(stateOf(rows, "tactical.read-side").state, "open");
  });
});

describe("answers on retired nodes", () => {
  const { nodes } = readTaxonomy();
  const answer = (node, outcome = "decided", extra = {}) => ({ node, outcome, answer: "x", ...extra });

  it("never lists a retired node", () => {
    const rows = coverage(nodes, []);
    assert.equal(rows.some((row) => row.node === "tactical.persistence"), false);
    assert.ok(rows.some((row) => row.node === "persistence.data-access"));
  });

  it("reads an answer on a retired node as one to the node that replaces it", () => {
    const { answers, moves } = readAnswers(nodes, [answer("tactical.persistence")]);
    assert.deepEqual(answers.map((a) => [a.node, a.moved_from]), [["persistence.data-access", "tactical.persistence"]]);
    assert.deepEqual(moves, [{ from: "tactical.persistence", to: "persistence.data-access", at: 0, moved: true }]);
    assert.equal(stateOf(coverage(nodes, [answer("tactical.persistence")]), "persistence.data-access").state, "decided");
  });

  it("keeps the replacing node's own answer", () => {
    const { answers, moves } = readAnswers(nodes, [answer("tactical.orm", "decided", { answer: "full-orm" }), answer("persistence.orm", "decided", { answer: "micro-orm" })]);
    assert.deepEqual(answers.map((a) => a.answer), ["micro-orm"]);
    assert.equal(moves[0].moved, false);
    assert.match(moves[0].why, /persistence\.orm has an answer of its own/);
  });

  it("reads only the latest answer on a retired node, as a later session replaces an earlier one", () => {
    const sessions = [answer("tactical.orm", "decided", { answer: "full-orm" }), answer("tactical.orm", "skipped", { reason: "no data" })];
    const { answers, moves } = readAnswers(nodes, sessions);
    assert.deepEqual(answers, []);
    assert.deepEqual(moves.map((m) => [m.at, m.moved]), [[0, false], [1, false]]);
    assert.match(moves[0].why, /a later answer on tactical\.orm replaces it/);
    assert.match(moves[1].why, /asked again/);
    assert.equal(stateOf(coverage(nodes, sessions), "persistence.orm").state, "unanswered");
  });

  it("does not carry a skip over: the replacing node is asked again", () => {
    const { answers, moves } = readAnswers(nodes, [answer("tactical.database", "skipped", { reason: "no data" })]);
    assert.deepEqual(answers, []);
    assert.match(moves[0].why, /asked again/);
    assert.equal(stateOf(coverage(nodes, [answer("tactical.database", "skipped")]), "persistence.database").state, "unanswered");
  });
});
