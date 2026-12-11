// Validates a project's `filierai/` folder: required fields, allowed values, IDs that match their file names,
// references that resolve, roles that the role map knows, and the size budget of each entry. A form error fails the
// check; a budget overrun or a stale reference is a signal for review and does not.

import { basename, dirname } from "node:path";
import { checkLineConfig } from "../line/config.mjs";
import { MODELS, STATIONS, atLeast } from "../line/vocabulary.mjs";
import { readAnswers } from "./taxonomy.mjs";
import { FOLDER } from "./folder.mjs";
import {
  BODY_BUDGET,
  CHECK_TYPES,
  DECISION_STATUSES,
  DECISION_TYPES,
  FORMAT_VERSION,
  ID,
  INDEX_FILE,
  OUTCOMES,
  PATTERN_STATUSES,
  PHASE_STATUSES,
  PATTERNS_FOLDER,
  PHASES,
  REVIEWER_PREFIX,
  SETUP_NODES,
  STRUCTURAL_CATEGORIES,
} from "./formats.mjs";
import { isProjectPath } from "../line/globs.mjs";
import { resolveRef } from "./refs.mjs";

/** @typedef {{ level: "error" | "signal", file: string, message: string }} Finding */

/**
 * Validates a folder read by `readFolder`.
 *
 * @param {import("./folder.mjs").Folder} folder - The folder.
 * @param {{ nodes: Map<string, any> }} taxonomy - The taxonomy the interview answers refer to.
 * @param {{
 *   changedSince?: (commit: string, path: string) => boolean | null,
 *   reachable?: (commit: string) => boolean | null,
 * }} [git] - Tells whether a file changed since a commit, and whether a commit is in the history of HEAD; null when
 *   it cannot tell. Without them, pattern commits are not looked at.
 * @returns {Finding[]} The findings, errors and signals, in file order.
 */
export function validateFolder(folder, taxonomy, git = {}) {
  const findings = [];
  const ctx = { folder, taxonomy, git, findings };
  if (!folder.present) {
    findings.push({ level: "error", file: `${FOLDER}/`, message: "the project has no filierai/ folder" });
    return findings;
  }
  for (const problem of folder.problems) findings.push({ level: "error", ...problem });
  if (folder.roles === null) {
    findings.push({
      level: "signal",
      file: `${FOLDER}/roles.md`,
      message: "there is no role map, so the roles named in the folder are not checked",
    });
  }
  if (folder.index) validateIndex(ctx, folder.index);
  else findings.push({ level: "error", file: `${FOLDER}/README.md`, message: "the folder has no README.md index" });
  for (const entry of folder.decisions) validateDecision(ctx, entry);
  for (const entry of folder.patterns) validatePattern(ctx, entry);
  for (const entry of folder.interviews) validateAnswer(ctx, entry);
  if (folder.checks) validateChecksMap(ctx, folder.checks);
  if (folder.line) validateLineConfig(ctx, folder.line);
  for (const tailoring of folder.tailoring ?? []) validateTailoring(ctx, tailoring);
  return findings;
}

// A domain plugin's tailoring reads pattern references from its own folder unless it points at FilierAI's.
function validateTailoring(ctx, { file, patternRefs, form, problem }) {
  if (form === "unreadable") {
    ctx.findings.push({ level: "signal", file, message: `the front matter is not valid YAML, so pattern_refs is not read: ${problem}` });
    return;
  }
  if (form === "body") {
    ctx.findings.push({
      level: "signal",
      file,
      message: "pattern_refs is in the body, an earlier form: since contract 0.4 a tailoring file's keys are its front matter, and the plugin rewrites the file the next time it runs",
    });
  }
  if (patternRefs === null || patternRefs === PATTERNS_FOLDER) return;
  ctx.findings.push({
    level: "signal",
    file,
    message: `pattern_refs is ${patternRefs}, not ${PATTERNS_FOLDER}: the plugin does not read FilierAI's patterns`,
  });
}

function validateIndex(ctx, entry) {
  const { header } = entry;
  const f = fielder(ctx, entry);
  if (header.format !== FORMAT_VERSION) {
    f.error(`format must be "${FORMAT_VERSION}", the version of the folder's formats this tool reads`);
  }
  f.string("taxonomy");
  if (header.taxonomy != null && ctx.taxonomy.version && String(header.taxonomy) !== ctx.taxonomy.version) {
    f.signal(`the setup ran on taxonomy ${header.taxonomy}, FilierAI has ${ctx.taxonomy.version}: run it again to ask the new nodes and move the answers of retired ones, then set taxonomy`);
  }
  if (!Array.isArray(header.plugins)) f.error("plugins must be a list, empty when no declaration was read");
  if (!Array.isArray(header.phases)) {
    f.error("phases must list the setup's phases");
  } else {
    for (const phase of header.phases) {
      if (!PHASES.includes(phase?.id)) f.error(`phase "${phase?.id}" must be one of: ${PHASES.join(", ")}`);
      if (!PHASE_STATUSES.includes(phase?.status)) {
        f.error(`phase "${phase?.id}": status must be one of: ${PHASE_STATUSES.join(", ")}`);
      }
      if (phase?.status === "approved") {
        f.role(phase.approved_by, `phase "${phase.id}": approved_by`);
        if (!ID.date.test(String(phase.date ?? ""))) f.error(`phase "${phase.id}": an approval needs its date`);
      }
    }
  }
  languages(f, header.languages);
  f.budget("index");
}

// The languages the setup settled first: the one the person talks with FilierAI in, the one of the project's
// documents. A folder written before the setup asked them has none.
function languages(f, value) {
  if (value == null) return;
  const ok = (field) => typeof value?.[field] === "string" && value[field].trim() !== "";
  if (typeof value !== "object" || Array.isArray(value) || !ok("dialogue") || !ok("documentation")) {
    f.error("languages must name the dialogue and the documentation language, such as {dialogue: it, documentation: en}");
  }
}

function validateDecision(ctx, entry) {
  const { header } = entry;
  const f = fielder(ctx, entry);
  const stem = basename(entry.file, ".md");
  if (!ID.decision.test(String(header.id ?? ""))) f.error("id must be dh- followed by four digits");
  else if (header.id !== stem) f.error(`id "${header.id}" must match the file name "${stem}"`);
  f.string("title");
  f.oneOf("type", DECISION_TYPES);
  f.string("area");
  f.oneOf("status", DECISION_STATUSES);
  f.role(header.decided_by, "decided_by");
  f.date("date");
  f.structural();
  f.refs("sources", { required: true });
  // A candidate the close of a change opened is not decided yet: it cites the paths that raised it until its owner
  // answers.
  if (header.status !== "open") answerSources(f, header.sources);
  // A tool no file of the project realizes yet has nothing to point at: the index lists it, and does not realize it.
  f.refs("realized_by", { required: header.status === "confirmed" && header.type !== "tool" });
  if (Array.isArray(header.realized_by) && header.realized_by.includes(INDEX_FILE)) {
    f.error(`realized_by names ${INDEX_FILE}, the index: name the file that applies the decision, or leave realized_by out for a tool no file applies yet`);
  }
  if (header.type === "minimum-model") minimumModel(f, header);
  f.budget("decision");
}

// A decision comes from what the person answered: its sources are answers of the interview, never a file the setup
// generated from them.
function answerSources(f, sources) {
  if (!Array.isArray(sources)) return;
  for (const ref of sources) {
    if (typeof ref === "string" && !ref.startsWith("interviews/")) {
      f.error(`sources: "${ref}" is not an interview answer: cite the answer that chose the decision (interviews/<session>/<node>; the setup's own steps are ${SETUP_NODES.join(", ")})`);
    }
  }
}

// The station a minimum model is for, implementation when the decision names none, and the model itself.
function minimumModel(f, header) {
  if (!MODELS.includes(header.model)) f.error(`model must be one of: ${MODELS.join(", ")}`);
  if (header.role != null && !STATIONS.includes(header.role)) f.error(`role must be a station of the line: ${STATIONS.join(", ")}`);
}

/** The station a `minimum-model` decision is for. */
const stationOfDecision = (header) => header.role ?? "implementation";

function validatePattern(ctx, entry) {
  const { header } = entry;
  const f = fielder(ctx, entry);
  const stem = basename(entry.file, ".md");
  if (!ID.name.test(String(header.pattern ?? ""))) f.error("pattern must be lowercase with dashes");
  else if (header.pattern !== stem) f.error(`pattern "${header.pattern}" must match the file name "${stem}"`);
  f.list("rules");
  // A proposed pattern may wait for code that does not exist yet; once it has a reference, it has its commit.
  f.refs("reference", { single: true, required: header.status !== "proposed" });
  if (header.reference != null && !ID.commit.test(String(header.commit ?? ""))) {
    f.error("commit must be the abbreviated or full hash the reference was read at");
  }
  f.string("area");
  f.oneOf("status", PATTERN_STATUSES);
  f.refs("adr", { required: false });
  f.refs("verification", { required: header.status === "confirmed" });
  f.role(header.owner, "owner");
  f.string("applies_to");
  f.date("last_reviewed");
  f.budget("pattern");
  staleReference(ctx, entry);
}

function validateAnswer(ctx, entry) {
  const { header } = entry;
  const f = fielder(ctx, entry);
  const session = basename(dirname(entry.file));
  if (!ID.session.test(session)) f.error(`the session folder "${session}" must be named <date>-<slug>`);
  const node = ctx.taxonomy.nodes.get(header.node);
  const own = SETUP_NODES.includes(header.node);
  if (own) {
    if (header.node !== basename(entry.file, ".md")) f.error(`node "${header.node}" must match the file name`);
  } else if (!node) f.error(`node "${header.node}" is not in the taxonomy nor one of the setup's steps (${SETUP_NODES.join(", ")})`);
  else if (node.status === "retired") f.signal(retiredMessage(ctx, entry));
  else if (header.node !== basename(entry.file, ".md")) f.error(`node "${header.node}" must match the file name`);
  f.oneOf("outcome", OUTCOMES);
  if (header.outcome === "decided" && (header.answer == null || header.answer === "")) {
    f.error("a decided node needs its answer");
  }
  optionsSignal(ctx, f, node, entry);
  if (["skipped", "open"].includes(header.outcome) && !nonEmpty(header.reason)) {
    f.error(`a ${header.outcome} node needs its reason`);
  }
  if (header.outcome === "delegated") f.role(header.delegated_to, "delegated_to");
  f.role(header.author, "author");
  f.date("date");
  if (header.decision != null) f.refs("decision", { single: true });
  if (header.adr != null) f.refs("adr", { single: true });
  f.budget("interview");
}

// A decided answer outside the options of the node it is read as: its own, or the replacing node of a retired one.
// An answer on a retired node that is not read is not checked.
function optionsSignal(ctx, f, node, entry) {
  const { header } = entry;
  if (!node || header.outcome !== "decided") return;
  const move = node.status === "retired" ? moveOf(ctx, entry) : null;
  const target = move ? (move.moved ? ctx.taxonomy.nodes.get(move.to) : null) : node;
  if (!target?.options?.length || target.options.includes(header.answer)) return;
  const whose = move ? `the options of ${target.id}` : "the node's options";
  f.signal(`answer "${header.answer}" is outside ${whose} (${target.options.join(", ")})`);
}

// What happens to the answer of this file, found by its position among the interview's answers.
function moveOf(ctx, entry) {
  const answers = ctx.folder.interviews.map((item) => item.header);
  const at = ctx.folder.interviews.indexOf(entry);
  return readAnswers(ctx.taxonomy.nodes, answers).moves.find((m) => m.at === at) ?? null;
}

// An answer on a retired node: what the interview reads it as, and what the setup does about it.
function retiredMessage(ctx, entry) {
  const { header } = entry;
  const move = moveOf(ctx, entry);
  const to = move?.to;
  if (move?.moved) return `node "${header.node}" is retired: the answer reads as one to ${to}, and the setup moves it there`;
  return `node "${header.node}" is retired and its answer is not read: ${move?.why ?? "it has no replacement"}`;
}

function validateChecksMap(ctx, entry) {
  const { header } = entry;
  const f = fielder(ctx, entry);
  if (!Array.isArray(header.checks)) {
    f.error("checks must be a list");
  } else {
    const seen = new Set();
    for (const check of header.checks) {
      const name = check?.id ?? "?";
      if (!ID.check.test(String(check?.id ?? ""))) f.error(`check "${name}": id must be c- and a name`);
      if (seen.has(check?.id)) f.error(`check "${name}" is listed twice`);
      seen.add(check?.id);
      if (!globList(check?.when_touching)) f.error(`check "${name}": when_touching must list path patterns from the project root`);
      if (!nonEmpty(check?.runs)) f.error(`check "${name}": runs must say what runs`);
      if (!CHECK_TYPES.includes(check?.type)) f.error(`check "${name}": type must be one of: ${CHECK_TYPES.join(", ")}`);
      const reviewer = String(check?.runs ?? "").startsWith(REVIEWER_PREFIX);
      if (check?.type === "inferential" && !reviewer) {
        f.error(`check "${name}": an inferential check runs "${REVIEWER_PREFIX} <agent>"`);
      }
      if (check?.type === "computational" && reviewer) f.error(`check "${name}": a reviewer is an inferential check`);
      for (const ref of check?.decisions ?? []) {
        if (!ID.decision.test(String(ref))) f.error(`check "${name}": decisions lists decision IDs, not "${ref}"`);
        else f.ref(ref, `check "${name}"`);
      }
    }
  }
  const structural = header.structural ?? [];
  if (!Array.isArray(structural)) f.error("structural must be a list of categories with their paths");
  for (const area of Array.isArray(structural) ? structural : []) {
    if (!STRUCTURAL_CATEGORIES.includes(area?.category)) {
      f.error(`structural category "${area?.category}" must be one of: ${STRUCTURAL_CATEGORIES.join(", ")}`);
    }
    if (!globList(area?.when_touching)) f.error(`structural "${area?.category}": when_touching must list path patterns from the project root`);
  }
}

// The line's configuration is read by the line's own checker, so that the folder and the line agree on its form.
function validateLineConfig(ctx, entry) {
  const f = fielder(ctx, entry);
  let config;
  try {
    config = checkLineConfig(entry.header, entry.file);
  } catch (error) {
    if (!error?.expected) throw error;
    for (const problem of error.problems ?? [error.message]) f.error(problem);
    return;
  }
  const decision = config.conflict_strategy.decision;
  f.ref(decision, "conflict_strategy.decision");
  // A station never runs below the minimum the project decided for it.
  for (const { header } of ctx.folder.decisions) {
    if (header.type !== "minimum-model" || header.status !== "confirmed" || !MODELS.includes(header.model)) continue;
    const station = stationOfDecision(header);
    if (!STATIONS.includes(station)) continue;
    if (!atLeast(config.models[station], header.model)) {
      f.error(`models.${station} is ${config.models[station]}, below ${header.model}, the minimum ${header.id} decided for it`);
    }
  }
}

// A pattern's reference names the commit it was read at; a later change of the file may have moved the line.
function staleReference(ctx, entry) {
  const { reference, commit } = entry.header;
  if (!ctx.git.changedSince || typeof reference !== "string" || !ID.commit.test(String(commit ?? ""))) return;
  const path = reference.replace(/:\d+$/, "");
  const changed = ctx.git.changedSince(String(commit), path);
  if (changed !== null && ctx.git.reachable?.(String(commit)) === false) {
    ctx.findings.push({
      level: "error",
      file: entry.file,
      message: `commit ${commit} is not in the history of HEAD: after a squash merge, point it at the commit on the ` +
        "integration branch",
    });
  }
  if (changed === null) {
    ctx.findings.push({ level: "signal", file: entry.file, message: `commit ${commit} is not in the repository` });
  } else if (changed) {
    ctx.findings.push({
      level: "signal",
      file: entry.file,
      message: `${path} changed since ${commit}: check that the reference still points at the canonical code`,
    });
  }
}

// Field checks bound to one entry, so that each rule above reads as one line.
function fielder(ctx, entry) {
  const { header, file } = entry;
  const push = (level, message) => ctx.findings.push({ level, file, message });
  const self = {
    error: (message) => push("error", message),
    signal: (message) => push("signal", message),
    string: (field) => {
      if (!nonEmpty(header[field])) self.error(`${field} is required`);
    },
    list: (field) => {
      if (!Array.isArray(header[field])) self.error(`${field} must be a list`);
    },
    oneOf: (field, values) => {
      if (!values.includes(header[field])) self.error(`${field} must be one of: ${values.join(", ")}`);
    },
    date: (field) => {
      if (!ID.date.test(String(header[field] ?? ""))) self.error(`${field} must be a date, YYYY-MM-DD`);
    },
    role: (value, label) => {
      if (!ID.role.test(String(value ?? ""))) self.error(`${label} must name a role, lowercase with dashes`);
      else if (ctx.folder.roles && !ctx.folder.roles.has(value)) {
        self.error(`${label}: role "${value}" is not in the role map`);
      }
    },
    structural: () => {
      if (typeof header.structural !== "boolean") self.error("structural must be true or false");
      const category = header.structural_category ?? null;
      if (header.structural === true && !STRUCTURAL_CATEGORIES.includes(category)) {
        self.error(`a structural decision names its category: ${STRUCTURAL_CATEGORIES.join(", ")}`);
      }
      if (header.structural === false && category !== null) self.error("structural_category needs structural: true");
    },
    ref: (ref, label) => {
      const problem = resolveRef(ctx.folder.root, ref);
      if (problem) self.error(`${label}: ${problem}`);
    },
    refs: (field, { required = false, single = false } = {}) => {
      const value = header[field];
      if (single) {
        if (value == null) {
          if (required) self.error(`${field} is required`);
          return;
        }
        if (typeof value !== "string") return self.error(`${field} must be one reference`);
        return self.ref(value, field);
      }
      if (value == null && !required) return;
      if (!Array.isArray(value)) return self.error(`${field} must be a list of references`);
      if (required && value.length === 0) self.error(`${field} must list at least one reference`);
      for (const ref of value) self.ref(ref, field);
    },
    budget: (kind) => {
      const lines = entry.body.trim() === "" ? 0 : entry.body.trim().split("\n").length;
      if (lines > BODY_BUDGET[kind]) {
        self.signal(`the body has ${lines} lines, over the budget of ${BODY_BUDGET[kind]} for this kind of entry`);
      }
    },
  };
  return self;
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim() !== "";
}

// A list of path patterns from the project root: never `./`, `..` or a leading slash.
// The line reads the same map, so a path pattern follows the line's rules for paths and globs.
function globList(value) {
  return Array.isArray(value) && value.length > 0 && value.every(isProjectPath);
}
