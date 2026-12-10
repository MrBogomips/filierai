---
name: setup
description: Sets up FilierAI on a project - an interview over the suite's taxonomy that records each choice, its author and the branches skipped with their reason, then writes the project's filierai/ folder (decisions, patterns, checks map, roles) and wires it into AGENTS.md, phase by phase with the person's approval. Use when the person asks to set up FilierAI or the engineering harness on a project, to continue or revise its setup, or to answer the interview again. Not for closing a change (close) or recording a friction (friction).
---

# Setup

The person decides; you recommend, record and write. Every file you write follows
[formats.md](references/formats.md), and `filierai project check` must pass before you ask for an approval.

Write the files with your file tools, inside the project. The only commands the setup needs are `filierai project`
and git on the project's branch: no helper scripts, no temporary files, no calls to the hosting platform.

## Before the interview

1. Work on a branch of the project, never on its integration branch.
2. Run `filierai project plugins`. It sees the plugins installed and those the session loads with `--plugin-dir`.
   When it says it cannot see the latter, tell the person, and use `--from <file>` only with a plugin list they give
   you. Show the person the table and every warning as it is; a missing plugin or an unknown contract does not stop
   the setup. Its nodes keep only their guiding question, recorded with
   `method: none`. A warning that the project enables `<plugin>@<marketplace>` and it is not installed from there
   comes with the command for the person: `claude plugin install <plugin>@<marketplace> --scope project`, run from
   the project. Do not run it yourself.
3. Ask who the person is in the project: their role (lowercase, with dashes) and the areas they own. Write
   `filierai/roles.md` with the handle on the hosting platform they give you; do not look it up. An answer from someone who does not own the area
   becomes a `proposed` decision.
4. Read what the project already has (README, instruction files, ADRs, build script, CI) so you do not ask what the
   files answer. Propose those answers instead, as answers to confirm.

## The interview

Run `filierai project coverage` to see what is left, at the start and after each round.

1. **Branches first.** For each first-level branch, ask once whether it applies, listing its nodes: a branch can
   mix nodes of one method with nodes every project has. The interview never asks a retired node: `filierai
   project coverage` does not list it. When only some nodes do not apply, propose to skip those nodes, each with an answer file
   `outcome: skipped` and its reason, and keep the rest for the interview. Skip the whole branch, with one answer
   file on the first-level node and the reason in the person's words, only when none of its nodes applies. A branch
   that applies needs no file of its own.
2. **Then the nodes, in order of the cost of a wrong answer**: nodes with a structural category first, then the
   rest. Up to four questions per round, each with the node's guiding question and options.
3. **Each question carries a recommendation** with pros, cons and, where it helps, a short snippet. When a skill of
   an installed plugin carries the node's method (the `nodes` of its declaration), follow that skill for the
   recommendation and record it as `method`. When none does, say that the suite has no method for the node yet.
4. **Record every answer** as it comes, one file per node, with the author. Record only what the person said or
   confirmed: a node with no answer stays unanswered, never filled with a guess. The person may delegate a node, leave it
   open or skip it: each needs its reason. A choice outside the node's options is allowed: record it as said.
   The two files use different words. An answer has an `outcome`: `decided`, `delegated`, `open` or `skipped`. A
   decision it produces has a `status`: `confirmed` when the owner of the area decided, `proposed` when someone else
   did, `open` on a conflict. `decided` is never a decision's status.
5. **Product decisions** (architecture, layering, data access) are ADRs. Offer to record them with the plugin that
   keeps the project's decision register, and link the ADR from the answer. Without it, the answer is the record.
6. **New against old.** Before you record a decision, compare it with the ones recorded. On a conflict, record both
   as `open` on the part they share and name the two owners.

## Answers on retired nodes

The taxonomy retires a node and names the node that replaces it. `filierai project check` signals each answer
recorded on a retired node, and coverage reads it as the replacing node's while it stays where it is. Move it:

- When the signal says the answer reads as one to the replacing node, rename the file in its session folder to the
  replacing node and set `node` to it, keeping every other field. Then update every path that names the old file:
  `sources` of decisions, the index in `README.md`, `realized_by` and the ADRs that cite it.
- When the replacing node has an answer of its own, or the old answer was a skip, nothing is moved: a skip was
  given about a node that no longer exists. Ask the replacing node in the interview if it has no answer, then
  remove the old file and its paths.

Tell the person what moved, in the same change.

## Phase `start`: repository start

Write, from the answers:

- `decisions/`: the checks to run, the reviewers to use, the minimum model allowed for implementation
  (`type: minimum-model`), the third-party tools proposed with their reason, and the owners;
- `checks.md`: the project's own build and test command, and the reviewers of the installed plugins for the paths
  they cover; the paths of each structural category the project has;
- `README.md`: the plugins as reported, the phases, what FilierAI covers and what it does not, and the index of
  artifacts, each with the decision, ADR or interview answer it realizes. An artifact that realizes none has no
  reason to exist;
- a short `## FilierAI` section in `AGENTS.md`: the folder, `filierai project check`, and that an agent reads the
  decisions and patterns that concern its change before writing code.
- `.claude/settings.local.json`: `HARNESS_TRACE_DIR` in its `env`, set to the absolute path of the project's
  `.filierai/traces` folder, written out in full: Claude Code does not expand variables there. The suite's plugins
  that write traces put them there, one `<plugin>.jsonl` file each, and `filierai project traces` sums them. The
  path is the person's machine's, so the file and the folder stay out of Git: check with `git check-ignore`, and add
  what is not ignored to `.git/info/exclude`. Keep the other keys of the file. The variable reaches the sessions
  started after it is set.
- `line.md`: the line's configuration. Propose the defaults of its form, with the project's integration branch;
  `max_parallel`, the conflict strategy and the treatments are the person's, and the conflict strategy is a decision
  that `line.md` realizes. `fr-migration` lists the paths of the project's data migrations, from the `data-schema`
  paths of `checks.md`: the migrations folder, not the model's configuration. `fr-dependencies` lists the
  dependency manifests and lock files of the decided build, as the checks map names them. A project without data
  migrations has no `fr-migration`. The line starts once the setup is merged: the person runs `filierai line init
  <integration branch>`.

Set the `pattern_refs` key, in the front matter of each installed domain plugin's tailoring file, to
`filierai/patterns`, so that the plugin and FilierAI read the same pattern files. Keep the file's other keys and its
body as they are. A tailoring file a plugin writes later comes with its own default:
`filierai project check` signals every tailoring whose `pattern_refs` names another folder, so set it then.

## Phase `backend-reference`: the reference feature

For each construct of the backend's reference feature (endpoint, data access, validation, test), write a pattern
that points at the canonical code with the commit it was read at, and the test that verifies it. Code that does not
exist yet leaves its pattern `proposed`, without `reference`, `commit` and `verification`, and the phase open. Do not
write product code here.

`commit` must stay in the history of the integration branch. Point it at a commit already there when the referenced
lines are the same in it. A commit of the setup's own branch disappears when the pull request is squash merged:
after the merge, set `commit` to the squash commit, in a follow-up change. `filierai project check` fails on a commit
that is not in the history of HEAD.

## Closing a phase

1. Run `filierai project check` and fix every error. Report the signals.
2. Show the person the index: each artifact, the decision it realizes, what is still open and why.
3. Ask for the approval. Record it in `README.md` with the role and the date, then commit. The person may stop
   after a phase, or start the next one early.
