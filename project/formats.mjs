// The allowed values and limits of the `filierai/` folder's formats. The formats are described for people and
// agents in skills/setup/references/formats.md; this module is what the check enforces.

export const FORMAT_VERSION = "0.1";

/** The folder of the pattern entries, which the domain plugins' `pattern_refs` key must name. */
export const PATTERNS_FOLDER = "filierai/patterns";

/** The suite's domain plugins, whose tailoring files live in `.<plugin>/` at the project root. */
export const TAILORED_PLUGINS = Object.freeze(["eng-skills", "ui-skills", "sec-skills", "ops-skills"]);

/** Structural categories, the closed list of the suite's interface contract. */
export const STRUCTURAL_CATEGORIES = Object.freeze([
  "transaction-boundaries",
  "consistency-ordering",
  "public-contracts",
  "data-schema",
  "security-authorization",
]);

export const DECISION_TYPES = Object.freeze(["check", "marking", "routing", "owner", "tool", "minimum-model", "other"]);
/**
 * The setup's own questions, outside the suite's taxonomy: their answers are recorded like a node's, so that every
 * decision comes from an answer of the interview. `setup.languages`: the language of the dialogue and the one of the
 * project's documents. `setup.roles`: the person's role, areas and handle, and where the setup works.
 * `setup.models`: the model of each station of the line. `setup.line`: the line's configuration.
 */
export const SETUP_NODES = Object.freeze(["setup.languages", "setup.roles", "setup.models", "setup.line"]);

/** The index of the folder: it lists what realizes each decision, and never realizes one itself. */
export const INDEX_FILE = "filierai/README.md";

export const DECISION_STATUSES = Object.freeze(["proposed", "confirmed", "open", "retired"]);
export const PATTERN_STATUSES = Object.freeze(["proposed", "confirmed", "retired"]);
export const OUTCOMES = Object.freeze(["decided", "delegated", "open", "skipped"]);
export const CHECK_TYPES = Object.freeze(["computational", "inferential"]);
export const PHASES = Object.freeze(["start", "backend-reference"]);
export const PHASE_STATUSES = Object.freeze(["open", "in-review", "approved"]);
export const FRICTION_CAUSES = Object.freeze([
  "reference-not-followed",
  "ambiguous-rule",
  "missing-rule",
  "supervisor-expectation",
  "other",
]);

/** Most lines in the body of an entry. Going over is a signal for review, not an error. */
export const BODY_BUDGET = Object.freeze({ decision: 15, pattern: 20, interview: 25, index: 80 });

export const ID = Object.freeze({
  decision: /^dh-\d{4}$/,
  name: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  role: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  session: /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/,
  check: /^c-[a-z0-9]+(?:-[a-z0-9]+)*$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  commit: /^[0-9a-f]{7,40}$/,
});

/** The prefix of an inferential check's command: what follows names the reviewer agent. */
export const REVIEWER_PREFIX = "reviewer:";

/** The trailers of a friction, in a commit that corrects an agent's departure from a pattern or a decision. */
export const TRAILER = Object.freeze({ divergence: "Filierai-Divergence", cause: "Filierai-Cause" });
