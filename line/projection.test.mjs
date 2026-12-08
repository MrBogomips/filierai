import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFrontMatter } from "./front-matter.mjs";
import { formatStatus, projectHeader } from "./projection.mjs";
import { docExample } from "./testing/doc-examples.mjs";
import { highTaskInRework, implement, intake, logBuilder, lowTaskLog, review } from "./testing/logs.mjs";

const FOLDER = "t-0042-cancel-order";
const LOW_CHAIN = ["specification", "implementation", "review", "merge"];
const PERSON = "person:orders-owner";

const headerOf = (events) => projectHeader(FOLDER, events).header;

describe("the example of the formats document", () => {
  it("is the header of a task whose review failed in round 1", () => {
    const events = highTaskInRework();
    events.find((event) => event.type === "threshold-confirmed").at = "2026-12-07T10:12:00Z";
    const { header, problems } = projectHeader(FOLDER, events);
    assert.deepEqual(problems, []);
    assert.deepEqual(header, readFrontMatter(docExample("2. Task header")).header);
  });
});

describe("fields", () => {
  it("takes the ID and the branch from the folder name", () => {
    const header = projectHeader("t-0007-fix-typo", []).header;
    assert.equal(header.id, "t-0007");
    assert.equal(header.branch, "task/t-0007-fix-typo");
    assert.throws(() => projectHeader("cancel-order", []), { name: "FormatError" });
  });

  it("describes a task with no events yet", () => {
    const header = headerOf([]);
    assert.equal(header.status, "queued");
    assert.deepEqual(header.chain, []);
    assert.deepEqual(header.steps, []);
    assert.equal(header.threshold.confirmed, null);
    assert.equal(header.round, 1);
  });

  it("records who confirmed the threshold, the tool included", () => {
    const header = headerOf(intake(logBuilder(), { chain: LOW_CHAIN }).events);
    assert.equal(header.threshold.confirmed, "low");
    assert.equal(header.threshold.confirmed_by, "tool");
  });

  it("counts the approved raises and keeps the last confirmation", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("specification");
    log.end("specification");
    log.start("implementation");
    log.add("reassessment-proposed", { reason: "floor of the diff", data: { from: "low", to: "high", trigger: "undeclared-diff" } });
    log.add("threshold-reassessed", { actor: PERSON, outcome: "approved", data: { threshold: "high" } });
    const header = headerOf(log.events);
    assert.equal(header.threshold.confirmed, "high");
    assert.equal(header.threshold.confirmed_by, PERSON);
    assert.equal(header.threshold.reassessments, 1);
  });

  it("lists what blocks the task and the open divergences", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.add("blocked", { reason: "t-0040 is not merged", data: { cause: "depends-on", by: ["t-0040"] } });
    log.add("suspended", { reason: "two criteria are unclear", data: { divergence: "dv-1", scope: "part", criteria: ["ac-2"] } });
    let header = headerOf(log.events);
    assert.deepEqual(header.blocked_by, ["t-0040"]);
    assert.deepEqual(header.suspended_for, ["dv-1"]);
    assert.equal(header.status, "blocked");

    log.add("unblocked");
    log.add("resumed", { reason: "settled", data: { divergence: "dv-1" } });
    header = headerOf(log.events);
    assert.deepEqual(header.blocked_by, []);
    assert.deepEqual(header.suspended_for, []);
  });
});

describe("status", () => {
  const statusAfter = (build) => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    build(log);
    return headerOf(log.events).status;
  };

  it("is waiting while a proposal, a raise or a request has no answer", () => {
    const proposed = intake(logBuilder(), { chain: LOW_CHAIN }).events.slice(0, 3);
    assert.equal(headerOf(proposed).status, "waiting");
    assert.equal(
      statusAfter((log) => {
        log.start("specification");
        log.add("approval-requested", { phase: "specification", data: { subject: "phase" } });
      }),
      "waiting",
    );
  });

  it("is queued between phases and active inside one", () => {
    assert.equal(statusAfter(() => {}), "queued");
    assert.equal(statusAfter((log) => log.start("specification")), "active");
  });

  it("is suspended by a divergence on the whole task, not by one on a part", () => {
    const suspend = (scope) => (log) =>
      log.add("suspended", { reason: "r", data: { divergence: "dv-1", scope, ...(scope === "part" ? { criteria: ["ac-1"] } : {}) } });
    assert.equal(statusAfter(suspend("task")), "suspended");
    assert.equal(statusAfter(suspend("part")), "queued");
  });

  it("is escalated until a person restarts the task", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.start("specification");
    log.end("specification", "failed");
    log.add("escalated", { reason: "limit", data: { limit: "max-reworks" } });
    assert.equal(headerOf(log.events).status, "escalated");
    assert.equal(headerOf(log.events).steps[0].state, "failed");
    log.start("specification", "person");
    assert.equal(headerOf(log.events).status, "active");
  });

  it("is closed or abandoned for good", () => {
    assert.equal(headerOf(lowTaskLog()).status, "closed");
    assert.equal(statusAfter((log) => log.add("abandoned", { actor: PERSON, reason: "not needed" })), "abandoned");
  });
});

describe("steps", () => {
  it("shows every phase of a closed task as passed, with the round of implementation and review", () => {
    assert.deepEqual(headerOf(lowTaskLog()).steps, [
      { phase: "specification", state: "passed" },
      { phase: "implementation", state: "passed", round: 1 },
      { phase: "review", state: "passed", round: 1 },
      { phase: "merge", state: "passed" },
    ]);
  });

  it("puts review back to pending when a rework starts", () => {
    const log = intake(logBuilder(), { chain: LOW_CHAIN });
    log.end("specification", "skipped");
    implement(log);
    review(log, "failed");
    assert.equal(headerOf(log.events).steps[2].state, "failed");
    log.start("implementation", "rework");
    assert.deepEqual(headerOf(log.events).steps, [
      { phase: "specification", state: "skipped" },
      { phase: "implementation", state: "active", round: 2 },
      { phase: "review", state: "pending", round: 2 },
      { phase: "merge", state: "pending" },
    ]);
  });
});

describe("status.md", () => {
  it("is a header that reads back as the same data, and a summary", () => {
    const header = headerOf(highTaskInRework());
    const text = formatStatus(header);
    const read = readFrontMatter(text);
    assert.deepEqual(read.header, header);
    assert.match(read.body, /^\n# t-0042 · Cancel an order twice without an error\n\nStatus: active, in implementation, round 2\.\n$/);
  });

  it("says less when no phase is running", () => {
    assert.match(formatStatus(headerOf(lowTaskLog())), /\nStatus: closed\.\n$/);
  });
});
