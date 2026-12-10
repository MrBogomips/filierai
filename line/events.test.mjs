import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { EVENT_TYPES, checkEvents, parseEventLog } from "./events.mjs";
import { docExample } from "./testing/doc-examples.mjs";

const EXAMPLE = docExample("3. Task events");
const THRESHOLDS = ["low", "medium", "high", "structural"];

const base = (seq, type, fields = {}) => ({ seq, at: "2026-12-07T10:00:00Z", type, actor: "tool", ...fields });

/** The problems of a log made of the given events. */
function problemsOf(events, options) {
  try {
    checkEvents(events, "events.yml", options);
  } catch (error) {
    assert.equal(error.name, "FormatError");
    return error.problems;
  }
  return [];
}

const one = (type, fields, options) => problemsOf([base(1, type, fields)], options);

describe("the example of the formats document", () => {
  it("is valid as an excerpt", () => {
    const events = parseEventLog(EXAMPLE, "events.yml", { excerpt: true, thresholds: THRESHOLDS });
    assert.equal(events.length, 9);
    assert.equal(events.at(-1).data.cause, "rework");
  });

  it("is not a whole log, because events are left out", () => {
    assert.throws(() => parseEventLog(EXAMPLE), { message: /events\[5\]\.seq must be 6/ });
  });

  it("uses every type the table of the document lists, and no other", () => {
    const table = docTypes();
    assert.deepEqual([...EVENT_TYPES].sort(), table.sort());
  });
});

describe("the log as a whole", () => {
  it("accepts an empty file as a log with no events", () => {
    assert.deepEqual(parseEventLog(""), []);
  });

  it("rejects a file that is not a sequence", () => {
    assert.throws(() => parseEventLog("seq: 1\n"), { message: /must be a sequence of events/ });
  });

  it("rejects a gap and a repeated number", () => {
    assert.deepEqual(problemsOf([base(1, "closed"), base(3, "closed")]), ["events[1].seq must be 2"]);
    assert.deepEqual(problemsOf([base(1, "closed"), base(1, "closed")]), ["events[1].seq must be 2"]);
  });

  it("reports one gap as one problem", () => {
    assert.deepEqual(problemsOf([base(1, "closed"), base(3, "closed"), base(4, "closed")]), ["events[1].seq must be 2"]);
  });

  it("rejects an item that is not a mapping", () => {
    assert.deepEqual(problemsOf([null, "closed"]), ["events[0] must be a mapping", "events[1] must be a mapping"]);
  });

  it("rejects an excerpt whose numbers do not grow", () => {
    const events = [base(4, "closed"), base(4, "closed")];
    assert.deepEqual(problemsOf(events, { excerpt: true }), ["events[1].seq must be above 4"]);
  });
});

describe("common fields", () => {
  it("requires seq, at, type and actor", () => {
    assert.deepEqual(problemsOf([{}]), [
      "events[0].seq is required",
      "events[0].at is required",
      "events[0].type is required",
      "events[0].actor is required",
    ]);
  });

  it("rejects a timestamp that is not UTC to the second", () => {
    assert.deepEqual(problemsOf([{ ...base(1, "closed"), at: "2026-12-07 10:00" }]), [
      "events[0].at must be a UTC timestamp such as 2026-12-07T10:12:00Z",
    ]);
  });

  it("rejects a timestamp of the right form that is not a real moment", () => {
    assert.equal(problemsOf([{ ...base(1, "closed"), at: "2026-13-45T99:99:99Z" }]).length, 1);
    assert.equal(problemsOf([{ ...base(1, "closed"), at: "2026-02-30T10:00:00Z" }]).length, 1);
  });

  it("accepts the five kinds of actor and no other", () => {
    for (const actor of ["person:orders-owner", "supervisor", "agent:intake", "tool", "hook"]) {
      assert.deepEqual(problemsOf([{ ...base(1, "unblocked"), actor }]), [], actor);
    }
    for (const actor of ["person", "agent:barista", "orders-owner", "person:Orders Owner"]) {
      assert.equal(problemsOf([{ ...base(1, "unblocked"), actor }]).length, 1, actor);
    }
  });

  it("rejects an unknown type, phase or round", () => {
    assert.match(one("celebrated")[0], /^events\[0\]\.type must be one of: task-entered/);
    assert.deepEqual(one("closed", { phase: "deploy", round: 0 }), [
      "events[0].phase must be one of: analysis, specification, implementation, review, human-review, merge",
      "events[0].round must be an integer of at least 1",
    ]);
  });

  it("rejects an outcome on a type that has none", () => {
    assert.deepEqual(one("closed", { outcome: "passed" }), ["events[0].outcome is not used by closed"]);
  });
});

describe("types", () => {
  it("task-entered comes from a person, with a title, a source and an area", () => {
    assert.deepEqual(one("task-entered", { data: { title: "T", source: "github#1", category: "orders" } }), [
      "events[0].actor must be a person for task-entered",
    ]);
    assert.deepEqual(one("task-entered", { actor: "person:orders-owner", data: { depends_on: ["42"] } }), [
      "events[0].data.title is required",
      "events[0].data.source is required",
      "events[0].data.category is required",
      "events[0].data.depends_on[0] must be a task ID such as t-0042",
    ]);
  });

  it("threshold-proposed needs a reason above the floor and is never below it", () => {
    const proposed = (data, reason) => one("threshold-proposed", { actor: "agent:intake", data, reason }, { thresholds: THRESHOLDS });
    assert.deepEqual(proposed({ floor: "medium", rules: ["fr-size"], proposed: "medium" }), []);
    assert.deepEqual(proposed({ floor: "medium", rules: [], proposed: "high" }, "touches the public API"), []);
    assert.deepEqual(proposed({ floor: "medium", rules: [], proposed: "high" }), [
      "events[0].reason is required when the proposed threshold is above the floor",
    ]);
    assert.deepEqual(proposed({ floor: "medium", rules: [], proposed: "low" }), [
      "events[0].data.proposed must not be below the floor",
    ]);
    assert.deepEqual(proposed({ floor: "medium", rules: [], proposed: "extreme" }), [
      "events[0].data.proposed must be one of: low, medium, high, structural",
    ]);
  });

  it("threshold-confirmed is approved, by a person or by the tool", () => {
    assert.deepEqual(one("threshold-confirmed", { outcome: "approved", data: { threshold: "low" } }), []);
    assert.deepEqual(one("threshold-confirmed", { actor: "agent:intake", outcome: "rejected", data: { threshold: "low" } }), [
      "events[0].actor must be a person or the tool for threshold-confirmed",
      "events[0].outcome must be one of: approved",
    ]);
  });

  it("phase-started needs a phase, a cause, and a reason unless the cause is the chain", () => {
    assert.deepEqual(one("phase-started", { phase: "analysis", actor: "supervisor", data: { cause: "chain" } }), []);
    assert.deepEqual(one("phase-started", { actor: "supervisor", data: { cause: "rework" } }), [
      "events[0].phase is required",
      "events[0].reason is required unless the cause is chain",
    ]);
  });

  it("phase-ended needs a reason unless it passed", () => {
    assert.deepEqual(one("phase-ended", { phase: "review", outcome: "passed" }), []);
    assert.deepEqual(one("phase-ended", { phase: "review", outcome: "failed" }), [
      "events[0].reason is required unless the outcome is passed",
    ]);
    assert.deepEqual(one("phase-ended", { phase: "review" }), ["events[0].outcome is required"]);
  });

  it("gate-checked comes from the tool or a hook and needs a reason when it holds", () => {
    const data = { gate: "implementation-exit", attempt: 1 };
    assert.deepEqual(one("gate-checked", { actor: "hook", outcome: "passed", data }), []);
    assert.deepEqual(one("gate-checked", { actor: "supervisor", outcome: "held", data: { gate: "front", attempt: 0 } }), [
      "events[0].actor must be the tool or a hook for gate-checked",
      "events[0].reason is required when the gate holds",
      "events[0].data.gate must be one of: implementation-exit, merge-queue",
      "events[0].data.attempt must be an integer of at least 1",
    ]);
  });

  describe("review-verdict", () => {
    const verdict = (fields) => one("review-verdict", { phase: "review", actor: "agent:reviewer", ...fields });
    const criteria = [
      { id: "ac-1", verdict: "satisfied", evidence: "evidence/r1-ac-1.txt" },
      { id: "ac-2", verdict: "not-verifiable" },
    ];

    it("ties the actor to the reviewer", () => {
      assert.deepEqual(verdict({ actor: "tool", outcome: "passed", data: { reviewer: "checks", findings: 0 } }), []);
      assert.deepEqual(verdict({ actor: "person:orders-owner", outcome: "passed", data: { reviewer: "area-owner", findings: 0 } }), []);
      assert.deepEqual(verdict({ outcome: "passed", data: { reviewer: "checks", findings: 0 } }), [
        "events[0].actor must be tool for the checks reviewer",
      ]);
    });

    it("wants the criteria from the independent reviewer only", () => {
      assert.deepEqual(verdict({ outcome: "passed", data: { reviewer: "independent", findings: 0 } }), [
        "events[0].data.criteria is required",
      ]);
      assert.deepEqual(verdict({ outcome: "passed", data: { reviewer: "domain", findings: 0, criteria } }), [
        "events[0].data.criteria is given by the independent reviewer only",
      ]);
    });

    it("fails with findings, or with a criterion that is not satisfied", () => {
      assert.deepEqual(verdict({ outcome: "passed", data: { reviewer: "domain", findings: 2 } }), [
        "events[0].outcome must be failed when there are findings",
      ]);
      assert.deepEqual(verdict({ outcome: "passed", data: { reviewer: "independent", findings: 0, criteria } }), [
        "events[0].outcome must be failed when a criterion is not satisfied",
      ]);
      assert.deepEqual(verdict({ outcome: "failed", reason: "ac-2 did not run", data: { reviewer: "independent", findings: 0, criteria } }), []);
    });

    it("wants the evidence of a satisfied criterion", () => {
      const data = { reviewer: "independent", findings: 0, criteria: [{ id: "ac-1", verdict: "satisfied" }] };
      assert.deepEqual(verdict({ outcome: "passed", data }), ["events[0].data.criteria[0].evidence is required when satisfied"]);
    });

    it("rejects a criterion judged twice, and does not report a missing actor twice", () => {
      const twice = [
        { id: "ac-1", verdict: "not-satisfied" },
        { id: "ac-1", verdict: "not-satisfied" },
      ];
      assert.deepEqual(verdict({ outcome: "failed", reason: "r", data: { reviewer: "independent", findings: 0, criteria: twice } }), [
        'events[0].data.criteria[1].id repeats "ac-1"',
      ]);
      assert.deepEqual(verdict({ actor: undefined, outcome: "passed", data: { reviewer: "checks", findings: 0 } }), [
        "events[0].actor is required",
      ]);
    });

    it("belongs to the review phase", () => {
      assert.deepEqual(verdict({ phase: "merge", actor: "tool", outcome: "passed", data: { reviewer: "checks", findings: 0 } }), [
        "events[0].phase must be review",
      ]);
    });
  });

  it("approval comes from a person and needs a reason when rejected", () => {
    assert.deepEqual(one("approval", { actor: "person:orders-owner", outcome: "approved", data: { subject: "phase" } }), []);
    assert.deepEqual(one("approval", { outcome: "rejected", data: { subject: "release" } }), [
      "events[0].actor must be a person for approval",
      "events[0].reason is required when rejected",
      "events[0].data.subject must be one of: phase, pull-request, declarations, checks",
    ]);
  });

  it("blocked lists what holds the task, and nothing for the capacity", () => {
    const blocked = (data) => one("blocked", { reason: "held", data });
    assert.deepEqual(blocked({ cause: "depends-on", by: ["t-0040"] }), []);
    assert.deepEqual(blocked({ cause: "capacity", by: [] }), []);
    assert.deepEqual(blocked({ cause: "capacity", by: ["t-0040"] }), ["events[0].data.by must be empty for capacity"]);
    assert.deepEqual(blocked({ cause: "decision", by: [] }), ["events[0].data.by must name what holds the task"]);
  });

  it("chain-changed holds a chain a treatment could have", () => {
    const changed = (chain) => one("chain-changed", { reason: "treatment of threshold low", data: { chain } });
    assert.deepEqual(changed(["specification", "implementation", "review", "merge"]), []);
    assert.deepEqual(changed(["merge", "review"]), [
      "events[0].data.chain must list its phases in the order: analysis, specification, implementation, review, human-review, merge",
    ]);
    assert.deepEqual(changed(["implementation", "review"]), ["events[0].data.chain must end with merge"]);
  });

  it("threshold-reassessed is a person's answer, with a reason when rejected", () => {
    const answer = (fields) => one("threshold-reassessed", { actor: "person:orders-owner", data: { threshold: "high" }, ...fields });
    assert.deepEqual(answer({ outcome: "approved" }), []);
    assert.deepEqual(answer({ outcome: "rejected" }), ["events[0].reason is required when rejected"]);
    assert.deepEqual(answer({ outcome: "approved", actor: "tool" }), ["events[0].actor must be a person for threshold-reassessed"]);
  });

  it("approval-requested names its subject", () => {
    assert.deepEqual(one("approval-requested", { data: { subject: "pull-request" } }), []);
    assert.deepEqual(one("approval-requested", { data: { subject: "lunch" } }), [
      "events[0].data.subject must be one of: phase, pull-request, declarations, checks",
    ]);
  });

  it("undeclared-diff lists what the diff touched and the floor it gives", () => {
    const diff = (data) => one("undeclared-diff", { reason: "the diff touches a canonical file", data }, { thresholds: THRESHOLDS });
    const data = { decisions: [], canonical: ["patterns/aggregate-access"], paths: ["src/A.cs"], floor: "high", rules: ["fr-canonical"] };
    assert.deepEqual(diff(data), []);
    assert.deepEqual(diff({ ...data, canonical: ["src/A.cs"], floor: "extreme" }), [
      "events[0].data.canonical[0] must be a pattern reference such as patterns/aggregate-access",
      "events[0].data.floor must be one of: low, medium, high, structural",
    ]);
  });

  it("escalated names the limit, resumed the divergence, merge-conflict the other tasks", () => {
    assert.deepEqual(one("escalated", { reason: "r", data: { limit: "max-reworks" } }), []);
    assert.deepEqual(one("escalated", { reason: "r", data: { limit: "patience" } }), [
      "events[0].data.limit must be one of: max-reworks, max-holds, conflict",
    ]);
    assert.deepEqual(one("resumed", { reason: "r", data: { divergence: "dv-2" } }), []);
    assert.deepEqual(one("merge-conflict", { reason: "r" }), []);
    assert.deepEqual(one("merge-conflict", { reason: "r", data: { with: ["t-0040", "40"] } }), [
      "events[0].data.with[1] must be a task ID such as t-0042",
    ]);
  });

  it("abandoned is a person's", () => {
    assert.deepEqual(one("abandoned", { reason: "no longer needed" }), ["events[0].actor must be a person for abandoned"]);
  });

  it("reassessment-proposed only raises", () => {
    assert.match(
      one("reassessment-proposed", { reason: "r", data: { from: "low", to: "high", trigger: "mood" } })[0],
      /^events\[0\]\.data\.trigger must be one of: escalation, friction, undeclared-diff, declarations$/,
    );
    const proposal = (data) => one("reassessment-proposed", { reason: "diff", data }, { thresholds: THRESHOLDS });
    assert.deepEqual(proposal({ from: "low", to: "high", trigger: "declarations" }), []);
    assert.deepEqual(proposal({ from: "high", to: "low", trigger: "friction" }), ["events[0].data.to must be above from"]);
  });

  it("suspended lists the criteria of a partial divergence", () => {
    assert.deepEqual(one("suspended", { reason: "r", data: { divergence: "dv-1", scope: "task" } }), []);
    assert.deepEqual(one("suspended", { reason: "r", data: { divergence: "one", scope: "part" } }), [
      "events[0].data.divergence must be dv- and a number",
      "events[0].data.criteria is required",
    ]);
  });

  it("merged names the commit", () => {
    assert.deepEqual(one("merged", { data: { commit: "3f2a9c1" } }), []);
    assert.deepEqual(one("merged", { data: { commit: "latest" } }), ["events[0].data.commit must be a commit hash"]);
  });

  it("declared carries the plan's declarations", () => {
    assert.deepEqual(one("declared", { actor: "agent:intake", data: { decisions: [], canonical: [], paths: ["src/**"], size: 3 } }), []);
    assert.deepEqual(one("declared", { actor: "agent:intake" }), ["events[0].data is required"]);
  });

  it("the types with a reason always want it", () => {
    for (const type of ["chain-changed", "undeclared-diff", "resumed", "escalated", "merge-conflict", "abandoned"]) {
      assert.ok(one(type, { actor: "person:orders-owner" }).includes("events[0].reason is required"), type);
    }
  });
});

/** The event types of the table in the formats document. */
function docTypes() {
  const section = docSection("### Types");
  return [...section.matchAll(/^\| `([a-z-]+)` \|/gm)].map((match) => match[1]);
}

function docSection(heading) {
  const text = new URL("../docs/design/line-formats.md", import.meta.url);
  const lines = readLines(text);
  const start = lines.indexOf(heading);
  const end = lines.findIndex((line, index) => index > start && /^#{2,3} /.test(line));
  return lines.slice(start, end).join("\n");
}

function readLines(url) {
  return readFileSync(url, "utf8").split("\n");
}
