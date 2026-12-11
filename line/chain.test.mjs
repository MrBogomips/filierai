import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { abandon, answer, end, next, request, restart, start, store } from "./chain.mjs";
import { confirm, declare, enter, propose } from "./intake.mjs";
import { standIn } from "./platform.mjs";
import { initLine, openLine } from "./state.mjs";
import { checkState, listTasks, recordEvents } from "./tasks.mjs";
import { docExample } from "./testing/doc-examples.mjs";
import { INTEGRATION, OWNER, makeProject, projectFiles } from "./testing/repos.mjs";

const refuses = (pattern) => (error) => error.name === "Refusal" && pattern.test(error.message);
const owner = standIn(OWNER.account);
const AS_OWNER = { role: OWNER.role };
const TASK = { title: "Cancel an order twice without an error", source: "github#128", category: "orders", role: OWNER.role };
const types = (result) => result.events.map((event) => event.type);
const spec = (id) => docExample("4. Specification criteria").replace("t-0042", id);

function lineOf(t, change = (files) => files) {
  const { checkout } = makeProject(t, { remote: false, files: change(projectFiles()) });
  initLine(checkout, INTEGRATION);
  return openLine(checkout);
}

const plan = (id, declares = {}) => {
  const fields = { decisions: [], canonical: [], paths: ["docs/**"], size: 10, ...declares };
  return `---\ntask: ${id}\ndeclares: ${JSON.stringify(fields)}\n---\n`;
};

/** Enters a task and takes it through intake: `low` is confirmed by the tool, the others by the owner. */
function ready(line, { threshold = "low", declares, task = TASK } = {}) {
  const { id } = enter(line, owner, task);
  declare(line, id, plan(id, declares));
  const proposed = propose(line, id, threshold, threshold === "low" ? {} : { reason: "for the test" });
  if (!proposed.confirmed) confirm(line, owner, id, AS_OWNER);
  return id;
}

/** Runs a phase that needs nothing but its station: analysis, or a specification with no approval. */
function run(line, id, phase) {
  start(line, id, phase);
  if (phase === "specification") store(line, id, "spec", spec(id));
  return end(line, id, phase);
}

/** Records what the gate, the reviewers and the merge queue will record in later versions of the tool. */
const record = (line, id, ...drafts) => recordEvents(line, id, drafts);

function implement(line, id) {
  start(line, id, "implementation");
  end(line, id, "implementation");
}

function review(line, id, round = 1) {
  start(line, id, "review");
  const verdict = (reviewer, actor, data) => ({ type: "review-verdict", actor, phase: "review", round, outcome: "passed", data: { reviewer, findings: 0, ...data } });
  record(
    line,
    id,
    verdict("checks", "tool"),
    verdict("independent", "agent:reviewer", { criteria: [{ id: "ac-1", verdict: "satisfied", evidence: "evidence/r1-ac-1.txt" }] }),
    { type: "phase-ended", actor: "tool", phase: "review", round, outcome: "passed" },
  );
}

function mergeAndClose(line, id, round = 1) {
  start(line, id, "merge");
  const at = { phase: "merge", round };
  record(
    line,
    id,
    { type: "approval-requested", actor: "tool", ...at, data: { subject: "pull-request" } },
    { type: "approval", actor: "person:orders-owner", ...at, outcome: "approved", data: { subject: "pull-request" } },
    { type: "merge-queued", actor: "tool", ...at },
    { type: "gate-checked", actor: "tool", ...at, outcome: "passed", data: { gate: "merge-queue", attempt: 1 } },
    { type: "merged", actor: "tool", ...at, data: { commit: "3f2a9c1" } },
    { type: "phase-ended", actor: "tool", ...at, outcome: "passed" },
    { type: "closed", actor: "tool", round },
  );
}

describe("next", () => {
  it("follows a task through intake", (t) => {
    const line = lineOf(t);
    const { id } = enter(line, owner, TASK);
    assert.deepEqual(next(line, id), {
      id,
      title: TASK.title,
      status: "queued",
      waits_for: "supervisor",
      action: "the intake station drafts the plan",
      station: "intake",
      model: "haiku",
      command: "declare t-0001 <plan file>",
    });
    declare(line, id, plan(id));
    assert.equal(next(line, id).command, "propose t-0001 <threshold>");
    propose(line, id, "medium", { reason: "for the test" });
    assert.deepEqual([next(line, id).waits_for, next(line, id).command], ["person", "confirm t-0001"]);
    confirm(line, owner, id, AS_OWNER);
    assert.deepEqual([next(line, id).waits_for, next(line, id).command, next(line, id).cause], ["supervisor", "start t-0001 analysis", "chain"]);
  });

  it("asks for a new proposal when the declarations have changed", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    declare(line, id, plan(id, { size: 11 }));
    assert.equal(next(line, id).command, "propose t-0001 <threshold>");
  });

  it("says who moves a running phase", (t) => {
    const line = lineOf(t);
    const id = ready(line, { threshold: "high" });
    start(line, id);
    assert.deepEqual([next(line, id).station, next(line, id).command], ["analysis", "end t-0001 analysis"]);
    end(line, id, "analysis");
    start(line, id);
    assert.deepEqual([next(line, id).station, next(line, id).command], ["specification", "request t-0001 phase"]);
    request(line, id, "phase");
    assert.deepEqual([next(line, id).status, next(line, id).waits_for, next(line, id).command], ["waiting", "person", "answer t-0001 phase"]);
  });

  it("gives each station the model line.md names for it", (t) => {
    const line = lineOf(t, (files) => ({ ...files, "filierai/line.md": files["filierai/line.md"].replace("intake: haiku", "intake: sonnet").replace("analysis: sonnet", "analysis: opus") }));
    const { id } = enter(line, owner, TASK);
    assert.deepEqual([next(line, id).station, next(line, id).model], ["intake", "sonnet"]);
    declare(line, id, plan(id));
    propose(line, id, "high", { reason: "for the test" });
    confirm(line, owner, id, AS_OWNER);
    start(line, id);
    assert.deepEqual([next(line, id).station, next(line, id).model], ["analysis", "opus"]);
  });
});

describe("start", () => {
  it("starts the first phase of the chain, in round 1", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    const result = start(line, id);
    assert.equal(result.started, true);
    assert.deepEqual(result.events.map(({ type, actor, phase, round, data }) => ({ type, actor, phase, round, data })), [
      { type: "phase-started", actor: "supervisor", phase: "specification", round: 1, data: { cause: "chain" } },
    ]);
    assert.equal(result.header.status, "active");
  });

  it("refuses a phase that is not the next, a second phase, and a task whose chain is not set", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    assert.throws(() => start(line, id, "implementation"), refuses(/the next phase of t-0001 is specification, not implementation/));
    start(line, id, "specification");
    assert.throws(() => start(line, id), refuses(/t-0001 is in specification: the phase ends first/));
    const { id: other } = enter(line, owner, TASK);
    assert.throws(() => start(line, other), refuses(/has no confirmed threshold yet/));
  });

  it("holds a task until the tasks it depends on are on the integration branch", (t) => {
    const line = lineOf(t);
    const first = ready(line);
    const second = ready(line, { task: { ...TASK, title: "Export orders as CSV", dependsOn: [first] } });

    const held = start(line, second);
    assert.equal(held.started, false);
    assert.deepEqual(held.held, { cause: "depends-on", by: [first], reason: "t-0001 must be on the integration branch first" });
    assert.deepEqual(types(held), ["blocked"]);
    assert.deepEqual([held.header.status, held.header.blocked_by], ["blocked", [first]]);
    assert.match(next(line, second).action, /start specification when what holds it has ended/);

    assert.deepEqual(types(start(line, second)), []);

    run(line, first, "specification");
    implement(line, first);
    review(line, first);
    mergeAndClose(line, first);
    const free = start(line, second);
    assert.deepEqual(types(free), ["unblocked", "phase-started"]);
    assert.equal(free.header.status, "active");
    assert.deepEqual(checkState(line), { tasks: 2, problems: [] });
  });

  it("lets one task at a time into implementation and review", (t) => {
    const line = lineOf(t);
    const first = ready(line);
    const second = ready(line, { task: { ...TASK, title: "Export orders as CSV" } });
    run(line, first, "specification");
    run(line, second, "specification");
    start(line, first, "implementation");

    const held = start(line, second, "implementation");
    assert.deepEqual([held.held.cause, held.held.by], ["capacity", []]);
    assert.match(held.held.reason, /t-0001 is between its implementation and a passed review, and the line runs 1 at a time/);
    assert.deepEqual([held.header.status, held.header.blocked_by], ["blocked", []]);

    end(line, first, "implementation");
    assert.equal(start(line, second).started, false);
    review(line, first);
    assert.deepEqual(types(start(line, second)), ["unblocked", "phase-started"]);
  });

  it("holds implementation until the declared decisions are confirmed, where the treatment asks for it", (t) => {
    const proposedDecision = (files) => ({
      ...files,
      "filierai/decisions/dh-0009.md": files["filierai/decisions/dh-0009.md"].replace("status: confirmed", "status: proposed"),
    });
    const line = lineOf(t, proposedDecision);
    const id = ready(line, { threshold: "structural", declares: { decisions: ["dh-0009"] } });
    run(line, id, "analysis");
    start(line, id, "specification");
    store(line, id, "spec", spec(id));
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: true });
    end(line, id, "specification");

    const held = start(line, id);
    assert.deepEqual([held.held.cause, held.held.by], ["decision", ["dh-0009"]]);
    assert.deepEqual(held.header.blocked_by, ["dh-0009"]);
  });
});

describe("end and store", () => {
  it("end a specification only when the tool holds it", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    assert.throws(() => store(line, id, "spec", spec(id)), refuses(/while t-0001 is in the specification phase/));
    start(line, id);
    assert.throws(() => end(line, id, "specification"), refuses(/has no specification yet/));
    assert.throws(() => store(line, id, "spec", spec("t-0009")), refuses(/the specification is of t-0009, not of t-0001/));
    assert.throws(() => store(line, id, "plan", spec(id)), refuses(/"plan" is not something the tool stores/));
    assert.throws(() => store(line, id, "spec", spec(id).replace("proof: test", "proof: hope")), (error) => error.name === "FormatError");

    const stored = store(line, id, "spec", spec(id));
    assert.ok(stored.commit);
    assert.equal(store(line, id, "spec", spec(id)).commit, null);
    const ended = end(line, id, "specification");
    assert.deepEqual(ended.events.map(({ type, actor, outcome }) => [type, actor, outcome]), [["phase-ended", "supervisor", "passed"]]);
    assert.equal(next(line, id).command, "start t-0001 implementation");
  });

  it("refuse the phase that is not running, and the phases that end through their own command", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    assert.throws(() => end(line, id, "specification"), refuses(/t-0001 is in no phase/));
    run(line, id, "specification");
    implement(line, id);
    start(line, id, "review");
    assert.throws(() => end(line, id, "implementation"), refuses(/is in review, not in implementation/));
    assert.throws(() => end(line, id, "review"), refuses(/ends through the verdict command/));
  });

  it("send the task back to the specification when a criterion must change", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    run(line, id, "specification");
    start(line, id, "implementation");
    assert.throws(() => end(line, id, "implementation", { specChange: true }), refuses(/say which criterion must change/));

    const ended = end(line, id, "implementation", { specChange: true, reason: "ac-1 contradicts the decision" });
    assert.deepEqual([ended.events[0].outcome, ended.events[0].reason], ["failed", "a criterion must change: ac-1 contradicts the decision"]);
    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, reason, data }) => ({ phase, round, reason, data })), [
      { phase: "specification", round: 2, reason: "a criterion must change", data: { cause: "spec-change" } },
    ]);
  });
});

describe("a person's approval", () => {
  function inSpecification(t) {
    const line = lineOf(t);
    const id = ready(line, { threshold: "high" });
    run(line, id, "analysis");
    start(line, id, "specification");
    store(line, id, "spec", spec(id));
    return { line, id };
  }

  it("is needed before a phase the treatment lists ends", (t) => {
    const { line, id } = inSpecification(t);
    assert.throws(() => end(line, id, "specification"), refuses(/a person approves the specification of t-0001 before it ends/));
    assert.deepEqual(types(request(line, id, "phase")), ["approval-requested"]);

    const approved = answer(line, owner, id, "phase", { ...AS_OWNER, approve: true });
    assert.deepEqual(approved.events.map(({ type, actor, outcome, phase }) => [type, actor, outcome, phase]), [["approval", "person:orders-owner", "approved", "specification"]]);
    assert.throws(() => request(line, id, "phase"), refuses(/already approved/));
    assert.equal(end(line, id, "specification").events[0].outcome, "passed");
  });

  it("when rejected, ends the phase failed, and the phase starts again in the same round", (t) => {
    const { line, id } = inSpecification(t);
    request(line, id, "phase");
    assert.throws(() => answer(line, owner, id, "phase", { ...AS_OWNER, approve: false }), refuses(/a rejection says why/));

    const rejected = answer(line, owner, id, "phase", { ...AS_OWNER, approve: false, reason: "ac-2 is missing" });
    assert.deepEqual(rejected.events.map(({ type, outcome }) => [type, outcome]), [["approval", "rejected"], ["phase-ended", "failed"]]);
    assert.equal(rejected.header.status, "queued");
    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => ({ phase, round, data })), [{ phase: "specification", round: 1, data: { cause: "rejected-approval" } }]);
  });

  it("is refused without an answer, from who does not hold the role, and when nothing was asked", (t) => {
    const { line, id } = inSpecification(t);
    assert.throws(() => answer(line, owner, id, "phase", AS_OWNER), refuses(/--approve or --reject/));
    assert.throws(() => answer(line, standIn("someone-else"), id, "phase", { ...AS_OWNER, approve: true }), refuses(/does not hold the role/));
    assert.throws(() => answer(line, owner, id, "phase", { ...AS_OWNER, approve: true }), refuses(/no request about its phase/));
    assert.throws(() => answer(line, owner, id, "weather", { ...AS_OWNER, approve: true }), refuses(/phase, raise, declarations, checks or pull-request/));
    assert.throws(() => request(line, id, "pull-request"), refuses(/not something the supervisor asks about/));
  });
});

describe("review by a person", () => {
  function inHumanReview(t, change) {
    const line = lineOf(t, change);
    const id = ready(line, { threshold: "high" });
    run(line, id, "analysis");
    start(line, id, "specification");
    store(line, id, "spec", spec(id));
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: true });
    end(line, id, "specification");
    implement(line, id);
    review(line, id);
    start(line, id, "human-review");
    return { line, id };
  }

  it("always needs the person's answer, and a rejection is a rework in a new round", (t) => {
    const { line, id } = inHumanReview(t);
    assert.throws(() => end(line, id, "human-review"), refuses(/a person approves the human-review/));
    request(line, id, "phase");
    const rejected = answer(line, owner, id, "phase", { ...AS_OWNER, approve: false, reason: "the error message is wrong" });
    assert.deepEqual(types(rejected), ["approval", "phase-ended"]);

    const rework = start(line, id);
    assert.deepEqual(rework.events.map(({ phase, round, reason, data }) => ({ phase, round, reason, data })), [
      { phase: "implementation", round: 2, reason: "human-review failed in round 1", data: { cause: "rework" } },
    ]);
    assert.deepEqual(rework.header.steps.map((step) => step.state), ["passed", "passed", "active", "pending", "pending", "pending"]);
  });

  const noReworks = (files) => ({ ...files, "filierai/line.md": files["filierai/line.md"].replaceAll("max_reworks: 3", "max_reworks: 0") });

  it("escalates the task when the failure is past the reworks the treatment allows", (t) => {
    const { line, id } = inHumanReview(t, noReworks);
    request(line, id, "phase");
    const rejected = answer(line, owner, id, "phase", { ...AS_OWNER, approve: false, reason: "the error message is wrong" });
    assert.deepEqual(types(rejected), ["approval", "phase-ended", "escalated"]);
    assert.deepEqual(rejected.events[2].data, { limit: "max-reworks" });
    assert.equal(rejected.header.status, "escalated");
    assert.deepEqual([next(line, id).waits_for, next(line, id).command], ["person", "restart t-0001 <phase> | abandon t-0001"]);
    assert.throws(() => start(line, id), refuses(/is escalated: a person restarts it/));
  });

  it("lets a person restart an escalated task, in the same round or in a new one", (t) => {
    const { line, id } = inHumanReview(t, noReworks);
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: false, reason: "the error message is wrong" });

    assert.throws(() => restart(line, owner, id, "implementation", AS_OWNER), refuses(/say why the task restarts/));
    assert.throws(() => restart(line, owner, id, "deploy", { ...AS_OWNER, reason: "x" }), refuses(/"deploy" is not a phase of the chain/));
    const restarted = restart(line, owner, id, "implementation", { ...AS_OWNER, reason: "one more round is worth it", newRound: true });
    assert.deepEqual(restarted.events.map(({ actor, phase, round, data }) => ({ actor, phase, round, data })), [
      { actor: "person:orders-owner", phase: "implementation", round: 2, data: { cause: "person" } },
    ]);
    assert.equal(restarted.header.status, "active");
  });

  it("does not restart a task that is not escalated", (t) => {
    const { line, id } = inHumanReview(t);
    assert.throws(() => restart(line, owner, id, "implementation", { ...AS_OWNER, reason: "x" }), refuses(/t-0001 is not escalated/));
  });
});

describe("a raise of the threshold", () => {
  function raised(t) {
    const line = lineOf(t);
    const id = ready(line);
    start(line, id, "specification");
    declare(line, id, plan(id, { paths: ["Directory.Packages.props"] }));
    return { line, id };
  }

  it("when approved, puts the threshold in force and adds its phases, skipping those the task is past", (t) => {
    const { line, id } = raised(t);
    assert.equal(next(line, id).command, "answer t-0001 raise");
    const approved = answer(line, owner, id, "raise", { ...AS_OWNER, approve: true });

    assert.deepEqual(approved.events.map(({ type, outcome, phase }) => [type, outcome, phase]), [
      ["threshold-reassessed", "approved", "specification"],
      ["chain-changed", undefined, "specification"],
      ["phase-ended", "skipped", "analysis"],
    ]);
    assert.deepEqual(approved.events[0].data, { threshold: "medium" });
    assert.deepEqual(approved.header.chain, ["analysis", "specification", "implementation", "review", "merge"]);
    assert.deepEqual(approved.header.steps.slice(0, 2), [{ phase: "analysis", state: "skipped" }, { phase: "specification", state: "active" }]);
    assert.deepEqual([approved.header.threshold.confirmed, approved.header.threshold.reassessments, approved.header.status], ["medium", 1, "active"]);
    assert.deepEqual(checkState(line), { tasks: 1, problems: [] });
  });

  it("when rejected, leaves the threshold and the chain as they were", (t) => {
    const { line, id } = raised(t);
    const rejected = answer(line, owner, id, "raise", { ...AS_OWNER, approve: false, reason: "the manifest only gets a comment" });
    assert.deepEqual(types(rejected), ["threshold-reassessed"]);
    assert.deepEqual(rejected.events[0].data, { threshold: "low" });
    assert.deepEqual([rejected.header.threshold.confirmed, rejected.header.threshold.reassessments, rejected.header.status], ["low", 0, "active"]);
    assert.throws(() => answer(line, owner, id, "raise", { ...AS_OWNER, approve: true }), refuses(/no proposed raise/));
  });
});

describe("abandon", () => {
  it("takes the task off the line with its reason, and moves its folder to the archive", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    start(line, id);
    assert.throws(() => abandon(line, owner, id, AS_OWNER), refuses(/say why the task is abandoned/));

    const abandoned = abandon(line, owner, id, { ...AS_OWNER, reason: "the customer withdrew the request" });
    assert.deepEqual(abandoned.events.map(({ type, actor, phase }) => [type, actor, phase]), [["abandoned", "person:orders-owner", "specification"]]);
    assert.equal(abandoned.header.status, "abandoned");
    assert.equal(listTasks(line.work)[0].archived, true);
    assert.deepEqual([next(line, id).waits_for, next(line, id).action], ["nobody", "the task is abandoned"]);
    assert.throws(() => start(line, id), refuses(/has left the line/));
  });
});

describe("a task that waits or goes back", () => {
  const second = { ...TASK, title: "Export orders as CSV" };
  const noReworks = (files) => ({ ...files, "filierai/line.md": files["filierai/line.md"].replaceAll("max_reworks: 3", "max_reworks: 0") });
  const change = (from, to) => (files) => {
    assert.ok(files["filierai/line.md"].includes(from), from);
    return { ...files, "filierai/line.md": files["filierai/line.md"].replace(from, to) };
  };
  const LOW = "chain: [specification, implementation, review, merge]\n    max_reworks: 2\n    reviewers: [checks, independent]\n    approvals: []";

  function approvedSpecification(line, id) {
    start(line, id, "specification");
    store(line, id, "spec", spec(id));
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: true });
  }

  it("records no hold on an escalated task, which a person restarts even when it was blocked", (t) => {
    const line = lineOf(t, noReworks);
    const id = ready(line, { threshold: "high" });
    run(line, id, "analysis");
    approvedSpecification(line, id);
    end(line, id, "specification");
    implement(line, id);
    review(line, id);
    start(line, id, "human-review");
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: false, reason: "the message is wrong" });
    const other = ready(line, { task: second });
    run(line, other, "specification");
    start(line, other, "implementation");

    assert.throws(() => start(line, id), refuses(/is escalated/));
    record(line, id, { type: "blocked", actor: "tool", round: 1, reason: "held by hand", data: { cause: "capacity", by: [] } });
    const restarted = restart(line, owner, id, "implementation", { ...AS_OWNER, reason: "one more round" });
    assert.deepEqual(types(restarted), ["unblocked", "phase-started"]);
    assert.deepEqual(checkState(line).problems, []);
  });

  it("does not start a phase, or record a hold, while a proposed raise waits for its answer", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    run(line, id, "specification");
    record(line, id, { type: "reassessment-proposed", actor: "tool", round: 1, reason: "for the test", data: { from: "low", to: "high", trigger: "declarations" } });
    assert.throws(() => start(line, id), refuses(/has a proposed raise that waits for a person's answer/));
  });

  it("keeps the specification a person is asked about, or has approved, as it is", (t) => {
    const line = lineOf(t);
    const id = ready(line, { threshold: "high" });
    run(line, id, "analysis");
    start(line, id, "specification");
    store(line, id, "spec", spec(id));
    request(line, id, "phase");
    assert.throws(() => store(line, id, "spec", `${spec(id)}\nMore.\n`), refuses(/waits for a person's answer/));
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: true });
    assert.throws(() => store(line, id, "spec", `${spec(id)}\nMore.\n`), refuses(/is approved/));
  });

  it("goes back to the specification after a raise was rejected in the implementation", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    run(line, id, "specification");
    start(line, id, "implementation");
    declare(line, id, plan(id, { paths: ["Directory.Packages.props"] }));
    answer(line, owner, id, "raise", { ...AS_OWNER, approve: false, reason: "the package stays out" });
    end(line, id, "implementation", { specChange: true, reason: "ac-1 cannot stand" });
    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => [phase, round, data.cause]), [["specification", 2, "spec-change"]]);
    assert.equal(again.header.reworks ?? 0, 0);
  });

  it("ends a specification that started again only with a specification stored since", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    run(line, id, "specification");
    start(line, id, "implementation");
    end(line, id, "implementation", { specChange: true, reason: "ac-1 cannot stand" });
    start(line, id, "specification");
    assert.throws(() => end(line, id, "specification"), refuses(/has not changed since the phase started again/));
    assert.match(store(line, id, "spec", `${spec(id)}\nThe criterion as it stands now.\n`).commit, /^[0-9a-f]+$/);
    assert.deepEqual(types(end(line, id, "specification")), ["phase-ended"]);
  });

  it("keeps its place while its specification is written again", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    const other = ready(line, { task: second });
    run(line, id, "specification");
    run(line, other, "specification");
    start(line, id, "implementation");
    end(line, id, "implementation", { specChange: true, reason: "ac-1 cannot stand" });
    start(line, id, "specification");
    assert.equal(start(line, other, "implementation").held.cause, "capacity");
  });

  it("gives its place back after implementation when its chain has no review", (t) => {
    const line = lineOf(t, change(LOW, LOW.replace("review, ", "")));
    const id = ready(line);
    const other = ready(line, { task: second });
    run(line, id, "specification");
    run(line, other, "specification");
    implement(line, id);
    assert.equal(start(line, other, "implementation").started, true);
  });

  it("refuses to start when a task it depends on was abandoned", (t) => {
    const line = lineOf(t);
    const first = ready(line);
    const { id } = enter(line, owner, { ...second, dependsOn: [first] });
    declare(line, id, plan(id));
    propose(line, id, "low");
    abandon(line, owner, first, { ...AS_OWNER, reason: "withdrawn" });
    assert.throws(() => start(line, id), refuses(/depends on t-0001, abandoned/));
  });

  it("asks a person only about the phases that take an approval", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    start(line, id, "specification");
    assert.throws(() => request(line, id, "phase"), refuses(/the specification of t-0001 does not take a person's approval/));
    store(line, id, "spec", spec(id));
    end(line, id, "specification");
    implement(line, id);
    start(line, id, "review");
    assert.throws(() => request(line, id, "phase"), refuses(/the review of t-0001 does not take a person's approval/));
  });

  it("starts an implementation again in the same round when its approval was rejected", (t) => {
    const line = lineOf(t, change(LOW, LOW.replace("approvals: []", "approvals: [implementation]")));
    const id = ready(line);
    run(line, id, "specification");
    start(line, id, "implementation");
    request(line, id, "phase");
    answer(line, owner, id, "phase", { ...AS_OWNER, approve: false, reason: "not this way" });
    const again = start(line, id);
    assert.deepEqual(again.events.map(({ phase, round, data }) => [phase, round, data.cause]), [["implementation", 1, "rejected-approval"]]);
  });

  it("keeps the review by a person that a raise adds between the review and the merge", (t) => {
    const line = lineOf(t);
    const id = ready(line);
    run(line, id, "specification");
    implement(line, id);
    review(line, id);
    record(line, id, { type: "reassessment-proposed", actor: "tool", round: 1, reason: "for the test", data: { from: "low", to: "high", trigger: "declarations" } });
    const answered = answer(line, owner, id, "raise", { ...AS_OWNER, approve: true });
    assert.deepEqual(answered.events.filter((event) => event.outcome === "skipped").map((event) => event.phase), ["analysis"]);
    assert.equal(next(line, id).command, `start ${id} human-review`);
  });
});
