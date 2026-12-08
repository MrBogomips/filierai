// Intake: a task enters the line, declares what it will touch, gets a proposed threshold and has it confirmed.
// The rules are "Intake" and "Floor rules" in docs/design/line-formats.md; each function is one command of the tool.

import { rolesOf, parsePlan } from "./documents.mjs";
import { matchFloor, touchedByPlan } from "./floor.mjs";
import { Refusal } from "./git.mjs";
import { readRuleSources } from "./sources.mjs";
import { enterTask, listTasks, recordEvents } from "./tasks.mjs";
import { TASK_ID } from "./validate.mjs";

const PLAN_FILE = "plan.md";
// The station whose work a phase is, for the actor of what the supervisor hands over in that phase.
const STATION_OF = { analysis: "analysis", specification: "specification", implementation: "implementation" };

/**
 * The actor of a person's command: checks, through the role map, that the account signed in to the hosting
 * platform holds the role the person acts under.
 *
 * @param {object} line - The line, from `openLine`.
 * @param {import("./platform.mjs").Platform} platform
 * @param {string | undefined} role - The role the person named.
 * @returns {string} `person:<role>`.
 * @throws {Refusal} When no role is named, the map does not have it, or the account does not hold it.
 */
export function personActing(line, platform, role) {
  if (!role) throw new Refusal("name the role you act under: --role <role>");
  const entry = line.roles.roles.find((candidate) => candidate.id === role);
  if (!entry) throw new Refusal(`the role map has no role ${role}`);
  const account = platform.account();
  if (rolesOf(line.roles, account).includes(role)) return `person:${role}`;
  const onlyTeams = entry.handles.every((handle) => handle.includes("/"));
  const hint = onlyTeams ? ": only teams hold it, and the tool does not look into teams, so the role map must name the account itself" : "";
  throw new Refusal(`the account ${account} does not hold the role ${role} in the role map${hint}`);
}

/**
 * Enters a task.
 *
 * @param {object} line
 * @param {import("./platform.mjs").Platform} platform
 * @param {{ title: string, source: string, category: string, dependsOn?: string[], role: string }} task
 * @param {{ now?: () => Date }} [options]
 * @returns {object} What `enterTask` returns: the new ID, the event, the header, the commit.
 */
export function enter(line, platform, { title, source, category, dependsOn = [], role }, options) {
  const actor = personActing(line, platform, role);
  for (const [name, value] of Object.entries({ title, source, category })) {
    if (!value) throw new Refusal(`a task needs a ${name}: --${name} <${name}>`);
  }
  return enterTask(
    line,
    title,
    (id, work) => {
      const known = new Set(listTasks(work).map((task) => task.id));
      for (const other of dependsOn) {
        if (!TASK_ID.test(other)) throw new Refusal(`"${other}" is not a task ID such as t-0042`);
        if (!known.has(other)) throw new Refusal(`${other}, which the task would depend on, is not a task of the line`);
      }
      return [{ type: "task-entered", actor, data: { title, source, category, depends_on: dependsOn } }];
    },
    options,
  );
}

/**
 * Stores a task's plan and records what it declares. Once the chain has started, declarations whose floor is above
 * the threshold in force also propose the raise to a person.
 *
 * @param {object} line
 * @param {string} id - The task.
 * @param {string} planText - The content of the plan file a station handed over.
 * @param {{ now?: () => Date }} [options]
 * @throws {Refusal} When the plan is of another task, or declares a decision or a pattern the project does not have.
 */
export function declare(line, id, planText, options) {
  const plan = parsePlan(planText, PLAN_FILE);
  if (plan.task !== id) throw new Refusal(`the plan is of ${plan.task}, not of ${id}`);
  const sources = readRuleSources(line);
  requireKnown(plan.declares, sources);

  const drafts = (state) => {
    const station = state.chainStarted ? STATION_OF[state.phase] : "intake";
    // An event of a chain that has started says in which phase and round it happened.
    const where = state.chainStarted ? { ...(state.phase ? { phase: state.phase } : {}), round: state.round } : {};
    const events = [{ type: "declared", actor: station ? `agent:${station}` : "supervisor", ...where, data: plan.declares }];
    if (!state.chainStarted || !state.confirmed) return events;

    const { floor, rules } = floorOf(line, plan.declares, sources);
    const pending = state.reassessmentOpen;
    if (rank(line, floor) <= rank(line, pending ? pending.to : state.confirmed.threshold)) return events;
    if (pending) {
      throw new Refusal(`the new declarations of ${id} have the floor ${floor}, above the raise to ${pending.to} that waits for a person: it is answered first`);
    }
    events.push({
      type: "reassessment-proposed",
      actor: "tool",
      ...where,
      reason: `the new declarations match ${rules.join(", ")}`,
      data: { from: state.confirmed.threshold, to: floor, trigger: "declarations" },
    });
    return events;
  };
  return recordEvents(line, id, drafts, { ...options, files: { [PLAN_FILE]: planText } });
}

/**
 * Proposes a threshold for a task: the tool matches the floor rules against the declarations and records the
 * proposal with its floor. Where the treatment of the proposed threshold says `confirm: auto`, the tool confirms
 * it and sets the chain in the same commit.
 *
 * @param {object} line
 * @param {string} id - The task.
 * @param {string} threshold - The threshold the intake station proposes.
 * @param {{ reason?: string, now?: () => Date }} [options] - `reason`: required when the proposal is above the floor.
 * @returns {object} What `recordEvents` returns, with `confirmed`: whether the tool confirmed the proposal.
 */
export function propose(line, id, threshold, { reason, ...options } = {}) {
  requireThreshold(line, threshold);
  const sources = readRuleSources(line);
  let confirmed = false;
  const result = recordEvents(
    line,
    id,
    (state) => {
      if (!state.declares) throw new Refusal(`${id} has declared nothing yet: hand the tool its plan with declare first`);
      requireKnown(state.declares, sources);
      const { floor, rules } = floorOf(line, state.declares, sources);
      const matched = rules.length > 0 ? ` (${rules.join(", ")})` : "";
      if (rank(line, threshold) < rank(line, floor)) {
        throw new Refusal(`the floor of ${id} is ${floor}${matched}: a proposal is never below it`);
      }
      if (threshold !== floor && !reason) {
        throw new Refusal(`${threshold} is above the floor of ${id}, ${floor}${matched}: say why with --reason`);
      }
      const events = [{ type: "threshold-proposed", actor: "agent:intake", ...(reason ? { reason } : {}), data: { floor, rules, proposed: threshold } }];
      // Once a person has confirmed a threshold of the task, every later confirmation is a person's.
      confirmed = line.config.treatments[threshold].confirm === "auto" && !state.personConfirmed;
      if (confirmed) events.push(confirmation("tool", threshold), chainOf(line, threshold));
      return events;
    },
    options,
  );
  return { ...result, confirmed };
}

/**
 * Confirms a task's threshold, as a person: the proposed one, or another that is not below the floor.
 *
 * @param {object} line
 * @param {import("./platform.mjs").Platform} platform
 * @param {string} id - The task.
 * @param {{ threshold?: string, role: string, reason?: string, now?: () => Date }} answer - `threshold`: when it is
 *   not the proposed one; then `reason` is required.
 */
export function confirm(line, platform, id, { threshold, role, reason, ...options }) {
  const actor = personActing(line, platform, role);
  if (threshold !== undefined) requireThreshold(line, threshold);
  return recordEvents(
    line,
    id,
    (state) => {
      if (!state.proposal) throw new Refusal(`${id} has no proposed threshold to confirm`);
      const chosen = threshold ?? state.proposal.proposed;
      if (chosen !== state.proposal.proposed && !reason) {
        throw new Refusal(`${chosen} is not the proposed threshold, ${state.proposal.proposed}: say why with --reason`);
      }
      return [confirmation(actor, chosen, reason), chainOf(line, chosen)];
    },
    options,
  );
}

const rank = (line, threshold) => line.config.thresholds.indexOf(threshold);
const floorOf = (line, declares, sources) => matchFloor(line.config, touchedByPlan(declares, sources.files), sources);

function requireThreshold(line, threshold) {
  if (!line.config.thresholds.includes(threshold)) {
    throw new Refusal(`"${threshold ?? ""}" is not a threshold of the line: ${line.config.thresholds.join(", ")}`);
  }
}

/** Every decision and pattern a plan declares must be in the project's folder: a floor is not matched against a name. */
function requireKnown(declares, sources) {
  const unknown = [
    ...declares.decisions.filter((decision) => !sources.decisions.has(decision)),
    ...declares.canonical.filter((pattern) => !sources.patterns.has(pattern)),
  ];
  if (unknown.length > 0) throw new Refusal(`the plan declares what the project's filierai/ folder does not have: ${unknown.join(", ")}`);
}

const confirmation = (actor, threshold, reason) => ({
  type: "threshold-confirmed",
  actor,
  outcome: "approved",
  ...(reason ? { reason } : {}),
  data: { threshold },
});

const chainOf = (line, threshold) => ({
  type: "chain-changed",
  actor: "tool",
  reason: `treatment of threshold ${threshold}`,
  data: { chain: [...line.config.treatments[threshold].chain] },
});
