// Reads the plugin's copy of the suite taxonomy, and says which nodes an interview still has to reach. The copy is
// generated from a hub release and never edited here; this module only reads it.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { readFrontMatter } from "../line/front-matter.mjs";

export const TAXONOMY_DIR = fileURLToPath(new URL("../taxonomy/", import.meta.url));

/**
 * @typedef {{
 *   id: string, level: number, parent: string | null, question: string | null, options: string[],
 *   skip_if: string[], structural: boolean, structural_category: string | null, plugin: string | null,
 *   skill: string | null, planned: boolean, order: number,
 *   status?: "retired", replaced_by?: string | null,
 * }} TaxonomyNode
 */

/**
 * Reads a taxonomy copy.
 *
 * @param {string} [dir] - The copy's folder; the plugin's own copy by default.
 * @returns {{ version: string, nodes: Map<string, TaxonomyNode> }} The taxonomy version and the nodes, by ID.
 */
export function readTaxonomy(dir = TAXONOMY_DIR) {
  const index = parse(readFileSync(join(dir, "index.yml"), "utf8"));
  const nodes = new Map();
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".md")).sort()) {
    const { header } = readFrontMatter(readFileSync(join(dir, name), "utf8"), name);
    nodes.set(header.id, header);
  }
  return { version: String(index.generated_from.taxonomy), nodes };
}

/** Whether a node has left the taxonomy: its file stays, and the interview never asks it. */
export const isRetired = (node) => node?.status === "retired";

/**
 * Reads answers recorded on retired nodes as answers to the nodes that replace them, as the contract asks of the
 * consumer. Reading never moves a file: the setup does. As a later session replaces an earlier answer, only the
 * latest answer on a retired node is read. It is not moved when the replacing node has an answer of its own, when
 * the node was retired without a replacement, or when it skipped the node: the reason for skipping was given about
 * a node that no longer exists, so the replacing node is asked again.
 *
 * @param {Map<string, TaxonomyNode>} nodes - The taxonomy.
 * @param {{ node: string, outcome: string }[]} answers - The interview's answers, earliest session first.
 * @returns {{ answers: object[], moves: { from: string, to: string | null, at: number, moved: boolean,
 *   why?: string }[] }} The answers as the interview reads them, and what happened to each answer on a retired
 *   node; `at` is the answer's position in `answers`.
 */
export function readAnswers(nodes, answers) {
  const own = new Set(answers.filter((answer) => !isRetired(nodes.get(answer.node))).map((answer) => answer.node));
  const latest = new Map(answers.map((answer, at) => [answer.node, at]));
  const moves = [];
  const read = [];
  answers.forEach((answer, at) => {
    const node = nodes.get(answer.node);
    if (!isRetired(node)) {
      read.push(answer);
      return;
    }
    const to = node.replaced_by ?? null;
    let why = null;
    if (latest.get(answer.node) !== at) why = `a later answer on ${answer.node} replaces it`;
    else if (!to) why = "the node was retired without a replacement";
    else if (own.has(to)) why = `${to} has an answer of its own`;
    else if (answer.outcome === "skipped") why = `a skip of the retired node does not carry over: ${to} is asked again`;
    moves.push({ from: answer.node, to, at, moved: why === null, ...(why ? { why } : {}) });
    if (why === null) read.push({ ...answer, node: to, moved_from: answer.node });
  });
  return { answers: read, moves };
}

/**
 * Parses a `skip_if` condition, written `<node> == <value>` or `<node> != <value>`.
 *
 * @param {string} condition - The condition.
 * @returns {{ node: string, op: "==" | "!=", value: string } | null} The parts, or null when malformed.
 */
export function parseCondition(condition) {
  const match = /^\s*([a-z0-9.-]+)\s*(==|!=)\s*([a-z0-9-]+)\s*$/.exec(String(condition));
  return match ? { node: match[1], op: /** @type {"==" | "!="} */ (match[2]), value: match[3] } : null;
}

/**
 * Says how far an interview has reached every node of the taxonomy.
 *
 * Retired nodes are not listed: an answer recorded on one counts for the node that replaces it (`readAnswers`).
 * A node is covered by its own answer, by a skipped ancestor, or by a `skip_if` condition that the answers make
 * true. A condition on a node that has no answer yet is undecided, and does not skip; a skipped node reads as the
 * answer `none`, so that `frontend == none` holds when the frontend branch is skipped. A first-level node is a
 * branch, not a question: without an answer of its own it is `applies`, and only its nodes need answers.
 *
 * @param {Map<string, TaxonomyNode>} nodes - The taxonomy.
 * @param {{ node: string, outcome: string, answer?: string | null }[]} answers - The interview's answers.
 * @returns {{ node: string, state: string, by: string | null }[]} One row per node, in taxonomy order. `state` is
 *   an answer's outcome, `skipped` for a node covered by an ancestor or a condition, `applies` for a branch that
 *   is not skipped, or `unanswered`.
 */
export function coverage(nodes, answers) {
  const byNode = new Map(readAnswers(nodes, answers).answers.map((answer) => [answer.node, answer]));
  const ordered = [...nodes.values()].filter((node) => !isRetired(node)).sort(byTaxonomyOrder(nodes));
  return ordered.map((node) => {
    const own = byNode.get(node.id);
    if (own) return { node: node.id, state: own.outcome, by: null };
    const ancestor = skippedAncestor(nodes, byNode, node);
    if (ancestor) return { node: node.id, state: "skipped", by: ancestor };
    const condition = (node.skip_if ?? []).find((text) => conditionHolds(byNode, text));
    if (condition) return { node: node.id, state: "skipped", by: condition };
    return { node: node.id, state: node.level === 1 ? "applies" : "unanswered", by: null };
  });
}

function skippedAncestor(nodes, byNode, node) {
  for (let parent = node.parent; parent; parent = nodes.get(parent)?.parent ?? null) {
    if (byNode.get(parent)?.outcome === "skipped") return parent;
  }
  return null;
}

function conditionHolds(byNode, text) {
  const condition = parseCondition(text);
  if (!condition) return false;
  const answer = byNode.get(condition.node);
  if (!answer) return false;
  let value = null;
  if (answer.outcome === "skipped") value = "none";
  else if (answer.outcome === "decided" && answer.answer != null) value = String(answer.answer);
  if (value === null) return false;
  const equal = value === condition.value;
  return condition.op === "==" ? equal : !equal;
}

// First-level branches in their order, each followed by its own nodes in theirs.
function byTaxonomyOrder(nodes) {
  const key = (node) => {
    const branch = node.level === 1 ? node : nodes.get(node.parent) ?? node;
    return [branch.order ?? 0, node.level === 1 ? -1 : node.order ?? 0];
  };
  return (a, b) => {
    const [ka, kb] = [key(a), key(b)];
    return ka[0] - kb[0] || ka[1] - kb[1] || a.id.localeCompare(b.id);
  };
}
