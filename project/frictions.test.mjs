import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { git, makeProject } from "./fixture.test-helper.mjs";
import { gatherFrictions, readCommits, readTrailers } from "./frictions.mjs";

const message = (trailers) => `fix(api): follow the endpoint pattern\n\nThe handler built its own response.\n\n${trailers}\n`;

describe("reading the trailers of a message", () => {
  it("reads a well-formed friction", () => {
    const result = readTrailers(message("Filierai-Divergence: patterns/endpoint\nFilierai-Cause: reference-not-followed"));
    assert.deepEqual(result, { frictions: [{ divergence: "patterns/endpoint", cause: "reference-not-followed" }], problems: [] });
  });

  it("reads the keys whatever their case, as git does", () => {
    const result = readTrailers(message("filierai-divergence: dh-0007\nFILIERAI-CAUSE: missing-rule"));
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.frictions, [{ divergence: "dh-0007", cause: "missing-rule" }]);
  });

  it("finds no friction in a message without the trailers", () => {
    assert.deepEqual(readTrailers("feat: add instruments\n\nBody.\n"), { frictions: [], problems: [] });
  });

  it("ignores trailer-like lines outside the last paragraph", () => {
    const text = "fix: x\n\nFilierai-Cause: other\n\nSigned-off-by: someone\n";
    assert.deepEqual(readTrailers(text).problems, []);
  });

  it("needs both trailers", () => {
    assert.match(readTrailers(message("Filierai-Divergence: patterns/endpoint")).problems.join(), /without Filierai-Cause/);
    assert.match(readTrailers(message("Filierai-Cause: other")).problems.join(), /without Filierai-Divergence/);
  });

  it("reads several frictions in one message, as a squash carries them, in their order", () => {
    const result = readTrailers(message([
      "Filierai-Divergence: patterns/endpoint", "Filierai-Cause: reference-not-followed",
      "Signed-off-by: someone",
      "Filierai-Divergence: dh-0003", "Filierai-Cause: ambiguous-rule",
      "Filierai-Divergence: patterns/endpoint", "Filierai-Cause: reference-not-followed",
    ].join("\n")));
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.frictions, [
      { divergence: "patterns/endpoint", cause: "reference-not-followed" },
      { divergence: "dh-0003", cause: "ambiguous-rule" },
      { divergence: "patterns/endpoint", cause: "reference-not-followed" },
    ]);
  });

  it("pairs each divergence with the cause next to it, whichever comes first", () => {
    const result = readTrailers(message("Filierai-Cause: missing-rule\nFilierai-Divergence: dh-0001"));
    assert.deepEqual(result, { frictions: [{ divergence: "dh-0001", cause: "missing-rule" }], problems: [] });
  });

  it("refuses a divergence or a cause left without its pair among several", () => {
    const twoDivergences = readTrailers(message(
      "Filierai-Divergence: patterns/endpoint\nFilierai-Divergence: dh-0003\nFilierai-Cause: other"));
    assert.match(twoDivergences.problems.join(), /Filierai-Divergence without Filierai-Cause/);
    assert.deepEqual(twoDivergences.frictions, []);
    const twoCauses = readTrailers(message(
      "Filierai-Divergence: dh-0003\nFilierai-Cause: other\nFilierai-Cause: missing-rule"));
    assert.match(twoCauses.problems.join(), /Filierai-Cause without Filierai-Divergence/);
  });

  it("names the friction a problem belongs to when there are several", () => {
    const { problems } = readTrailers(message(
      "Filierai-Divergence: dh-0003\nFilierai-Cause: other\nFilierai-Divergence: endpoint\nFilierai-Cause: other"));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^friction 2: /);
  });

  it("rejects a cause outside the list and an entry that is not a pattern or a decision", () => {
    const { problems } = readTrailers(message("Filierai-Divergence: endpoint\nFilierai-Cause: laziness"));
    assert.equal(problems.length, 2);
  });
});

describe("gathering frictions", () => {
  it("counts by entry and by cause, most frequent first", () => {
    const result = gatherFrictions([
      { hash: "a1", message: message("Filierai-Divergence: dh-0002\nFilierai-Cause: ambiguous-rule") },
      { hash: "b2", message: message("Filierai-Divergence: patterns/endpoint\nFilierai-Cause: missing-rule") },
      { hash: "c3", message: message("Filierai-Divergence: patterns/endpoint\nFilierai-Cause: missing-rule") },
      { hash: "d4", message: "feat: nothing to see\n" },
      { hash: "e5", message: message("Filierai-Cause: other") },
      { hash: "f6", message: message("Filierai-Divergence: dh-0002\nFilierai-Cause: other\nFilierai-Divergence: patterns/endpoint\nFilierai-Cause: missing-rule") },
    ]);
    assert.deepEqual(result.byEntry, [
      { entry: "patterns/endpoint", count: 3, causes: { "missing-rule": 3 } },
      { entry: "dh-0002", count: 2, causes: { "ambiguous-rule": 1, other: 1 } },
    ]);
    assert.deepEqual(result.malformed.map((bad) => bad.hash), ["e5"]);
  });

  it("reads the commits of a range from git", () => {
    const project = makeProject();
    try {
      git(project.root, "init", "-q");
      git(project.root, "add", ".");
      git(project.root, "commit", "-q", "-m", "feat: start");
      git(project.root, "commit", "-q", "--allow-empty", "-m",
        message("Filierai-Divergence: patterns/endpoint\nFilierai-Cause: reference-not-followed"));
      const commits = readCommits(project.root, "HEAD");
      assert.equal(commits.length, 2);
      assert.equal(gatherFrictions(commits).frictions.length, 1);
    } finally {
      project.cleanup();
    }
  });

  it("refuses a range git does not know", () => {
    const project = makeProject();
    try {
      git(project.root, "init", "-q");
      assert.throws(() => readCommits(project.root, "nope..HEAD"), (error) => error.expected === true);
    } finally {
      project.cleanup();
    }
  });
});
