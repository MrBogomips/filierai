import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coverage, parseCondition, readTaxonomy } from "./taxonomy.mjs";

const { version, nodes } = readTaxonomy();
const stateOf = (rows, id) => rows.find((row) => row.node === id);

describe("the plugin's taxonomy copy", () => {
  it("is read with its version and every node", () => {
    assert.match(version, /^\d+\.\d+$/);
    assert.ok(nodes.size > 10);
    assert.equal(nodes.get("architecture.style").parent, "architecture");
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
    assert.equal(rows.length, nodes.size);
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
      { node: "tactical.persistence", outcome: "open" },
    ]);
    assert.equal(stateOf(rows, "tactical.persistence").state, "open");
  });
});
