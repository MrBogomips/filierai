// The fixed values of the line's formats, as docs/design/line-formats.md lists them.

/** The phases a chain may have, in the only order a chain may have them. */
export const PHASES = Object.freeze(["analysis", "specification", "implementation", "review", "human-review", "merge"]);
export const STATIONS = Object.freeze(["intake", "analysis", "specification", "implementation", "reviewer"]);
export const REVIEWERS = Object.freeze(["checks", "independent", "domain", "area-owner"]);
export const CONFIRM_MODES = Object.freeze(["person", "auto"]);
export const MERGE_MODES = Object.freeze(["pull-request", "pull-request-codeowners", "auto"]);
export const MERGE_METHODS = Object.freeze(["squash", "merge", "rebase"]);
export const CONFLICT_MODES = Object.freeze(["decision-locks", "optimistic"]);
export const FLOOR_CONDITIONS = Object.freeze([
  "structural-category",
  "canonical-file",
  "line-folder",
  "migration",
  "dependency-manifest",
  "size",
]);
/** What a person is asked to approve: a phase, a pull request, a diff beyond the declarations, a changed checks map. */
export const APPROVAL_SUBJECTS = Object.freeze(["phase", "pull-request", "declarations", "checks"]);
export const GATES = Object.freeze(["implementation-exit", "merge-queue"]);
export const PROOFS = Object.freeze(["test", "architecture-test", "story", "screenshot"]);
export const CRITERION_VERDICTS = Object.freeze(["satisfied", "not-satisfied", "not-verifiable"]);

export const DEFAULT_STATE_BRANCH = "filierai-line";
