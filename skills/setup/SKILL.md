---
name: setup
description: Sets up FilierAI on a project - a step-by-step wizard over the suite's taxonomy, every step in the same fixed text format with a suggested proposal, that records each choice, its author and the branches skipped with their reason, then writes the project's filierai/ folder (decisions, patterns, checks map, roles, line configuration) and wires it into AGENTS.md, phase by phase with the person's approval. Use when the person asks to set up FilierAI or the engineering harness on a project, to continue or revise its setup, or to answer the interview again. Not for closing a change (close) or recording a friction (friction).
---

# Setup

The person decides; you recommend, record and write. Every file you write follows
[formats.md](references/formats.md), and `filierai project check` must pass before you ask for an approval.

Write the files with your file tools, inside the project. The only commands the setup needs are `filierai version`,
`filierai project`, `gh config get user -h github.com` and git on the project's branch: no helper scripts, no
temporary files, no other calls to the hosting platform.

## The wizard

The setup is a wizard: the person sees one step at a time and answers it before the next one appears. Every step,
from the first to the last approval, is one message in this format, and nothing else is in the message:

```text
# STEP <N> - <WHAT THE STEP SETTLES, IN CAPITALS>

Goal of the step: <what this step settles and why it matters now>.

<The context the person needs to answer: what you read in the project, what each proposal means, why the
suggested one fits and when another would.>

# QUESTIONS / PROPOSALS

A) [Suggested] <the proposal you recommend>
   <one line: why it is suggested>
B) <a real alternative>
   <one line: when it would be the right one>
C) <a real alternative>
   <one line: when it would be the right one>
```

- **No question tool.** Never ask with AskUserQuestion, or with any other dialog, form or board: print the step and
  end your turn. The person answers in the chat, with a letter, a letter and a change (`A, but event-driven`), or
  their own words.
- **Always the same form.** The two headings, `Goal of the step:` and the lettered proposals, the suggested one
  first and marked `[Suggested]`, are the same in every step, including the steps that offer no real choice: there
  the proposals are to go on, to change something named, or to stop here.
- **One step per message, one area per step.** Never show two steps in one message, never list the questions of
  later steps, and never ask anything outside the step on screen. A step never puts together choices of different
  areas: when several branches of the taxonomy each need a choice, each gets its own step, in the branches' order.
- **Numbering.** `N` counts the steps of the session from 0, the languages, and goes on across phases. A step shown again, after a
  doubt or a change, keeps its number.
- **Record, then go on.** Record the answer before you show the next step.
- **Languages.** From step 1 on, write every step in the dialogue language and the bodies of the files you write in
  the documentation language, both settled in step 0. Field names and values stay in English, as the formats give
  them. The headings, `Goal of the step:` and `[Suggested]` stay as they
  are written above, in every language: they are the form, and the person learns them once.

[wizard-step.md](references/wizard-step.md) shows a whole step, how a proposal covers the nodes of an area, and how
to handle an answer in the person's own words.

## Step 0: languages

The first message is `STEP 0 - LANGUAGES`, written in the language of the person's request. It settles two
languages: the dialogue language, the one the person talks with FilierAI in, and the documentation language, the one
of the documents the setup writes in the project (the bodies of the folder's files, its section of `AGENTS.md`, the
ADRs it records). The suggested proposal takes the dialogue language from the person's request and the
documentation language from the documents the project already has, English when it has none; the others swap them or
set both to one language. Nothing is written yet: the branch and the person's role come in step 1. Keep the answer,
and record it as `setup.languages`, by the role of step 1, together with `setup.roles`; write both languages in the
`languages` field of `README.md` when you write it.

## Step 1: role, stack and worktree

Before step 1, gather what it shows:

1. Run `filierai version`. Its one line says the version of FilierAI installed and whether it is the latest
   release; offline it says the check could not be made. It goes first in the step's context, as it is.
2. Run `filierai project plugins`. It sees the plugins installed and those the session loads with `--plugin-dir`.
   When it says it cannot see the latter, say so in the step, and use `--from <file>` only with a plugin list the
   person gives you. The table and every warning go in the step's context as they are; a missing plugin or an
   unknown contract does not stop the setup. Its nodes keep only their guiding question, recorded with
   `method: none`. A warning that the project enables `<plugin>@<marketplace>` and it is not installed from there
   comes with the command for the person: `claude plugin install <plugin>@<marketplace> --scope project`, run from
   the project. Do not run it yourself.
3. Run `gh config get user -h github.com`. It reads the login of `gh` on this machine, without the network. When it
   prints a login, it is the handle of the suggested proposal; when `gh` is missing or not logged in, the proposals
   name no handle and the step asks for it.
4. Read what the project already has (README, instruction files, ADRs, build script, CI) so you do not ask what the
   files answer. Its stack goes in this step, to confirm; the answers about an area go into the suggested proposal
   of that area's step, as answers to confirm.

Then show `STEP 1 - ROLE, STACK AND WORKTREE`, in this order: who the person is in the project (their role,
lowercase with dashes, the areas they own and their handle), the stack as the files show it, and where the setup
works: a branch of the project, never its integration branch, in a worktree or in the checkout. The suggested
proposal fills all three from what you read; the others change one of them. Record the answer as `setup.roles`, then
write `filierai/roles.md` from it, with the handle the person confirmed or gave. An answer from someone who does not
own an area becomes a `proposed` decision.

## The interview

One step per first-level branch of the taxonomy that `filierai project coverage` still lists, in the branches'
`order`. Run coverage before each step: an answer can retire a branch or some of its nodes (`skip_if`), and the
interview never asks a node coverage does not list, a retired one included.

1. **One proposal, the whole area.** The step's title is the branch's title. Each proposal is a coherent set of
   answers for every open node of the branch: the suggested one fits the project as its files show it, the others
   are the real alternatives. Name in each proposal the value it gives the structural nodes. When the branch may not
   apply to the project, one proposal skips it. When only some of its nodes may not apply, the proposals of this
   step say so: a skip is never asked across several branches at once.
2. **The context** goes through the suggested proposal node by node, structural nodes first, each with its guiding
   question, the answer, pros and cons and, where it helps, a short snippet. When a skill of an installed plugin
   carries the node's method (the `nodes` of its declaration), follow that skill for the recommendation and record
   it as `method`. When none does, record `method: none` and say which plugin and skill of the suite carry it, from
   the node's `plugin` and `skill` in the taxonomy, with the reason: the warning `filierai project plugins` gives for
   that plugin, or that its release does not declare the node. Then it says, for each other proposal, why it is not
   the suggested one and when it would be.
3. **Skips.** Skip the whole branch, with one answer file on the first-level node and the reason in the person's
   words, only when none of its nodes applies. When only some nodes do not apply, the proposal says so: those nodes
   get an answer file `outcome: skipped` with its reason, the rest get their answers. A branch that applies needs
   no file of its own.
4. **Record the step before the next one**, one file per node, with the author. Record only what the person chose
   or said: a node the step left without an answer stays unanswered, never filled with a guess. The person may
   delegate a node, leave it open or skip it: each needs its reason. A choice outside the proposals is allowed:
   record it as said.
   The two files use different words. An answer has an `outcome`: `decided`, `delegated`, `open` or `skipped`. A
   decision it produces has a `status`: `confirmed` when the owner of the area decided, `proposed` when someone else
   did, `open` on a conflict. `decided` is never a decision's status.
5. **Product decisions** (architecture, layering, data access) are ADRs. Offer to record them with the plugin that
   keeps the project's decision register, as a step of its own after the area, in the same format, and link the ADR
   from the answer.
   Without it, the answer is the record.
6. **New against old.** Before you record a decision, compare it with the ones recorded. On a conflict, record both
   as `open` on the part they share and name the two owners.

## Sources that are not answers

A folder written by an earlier version may hold decisions whose `sources` name a file (`roles.md`) and decisions
realized by `README.md`: `filierai project check` fails them. When the setup runs again, record the step that settled
each such decision (`setup.roles` for an owner, `setup.models` for a minimum model, `setup.line` for the line's
conflict strategy), with the person's confirmation as a wizard step, point `sources` at it, and set `realized_by` to
the file that applies the decision: `line.md` for a minimum model, none for a tool no file applies yet. Tell the
person what moved, in the same change.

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

Every decision comes from an answer: its `sources` are interview answers, `interviews/<session>/<node>`, the
setup's own steps included (`setup.roles` for the owners, `setup.models`, `setup.line`), never a file you wrote from
them such as `roles.md`. Its `realized_by` names the files that apply it, never `README.md`: a tool that no file of
the project applies yet, such as a library the reference feature will add, has no `realized_by` until one does.

Before the files, show `STEP <N> - MODELS`: the model each station of the line runs on. Its context gives each
station one line: `intake` sorts a task, drafting its plan and proposing a threshold that the tool's floor rules hold
up, so `haiku` may do it; `analysis` and `specification` plan the change and write the criteria the review judges;
`implementation` writes the product code; `reviewer` judges it, the independent and the domain reviewers alike. Every
station but `intake` runs on `sonnet` or stronger, and the line's own checks and gates are commands, with no model.
The suggested proposal is `haiku` for `intake` and `sonnet` for the others; the alternatives raise `implementation`,
`reviewer` or both to `opus`, or keep `intake` on `sonnet`. Record the answer as `setup.models`.

Write, from the answers:

- `decisions/`: the checks to run, the reviewers to use, the third-party tools proposed with their reason, the
  owners, and one `minimum-model` decision for each station whose model the person set above the default, with its
  `role` and `realized_by: [filierai/line.md]`;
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
- `line.md`: the line's configuration, as one wizard step, `STEP <N> - LINE`, recorded as `setup.line`, with the
  `models` of the models step. Its suggested proposal is the defaults of its form, with the project's integration
  branch; `max_parallel`, the conflict strategy and the treatments are the
  person's, and the conflict strategy is a decision that `line.md` realizes. `fr-migration` lists the paths of the
  project's data migrations, from the `data-schema` paths of `checks.md`: the migrations folder, not the model's
  configuration. `fr-dependencies` lists the dependency manifests and lock files of the decided build, as the checks
  map names them. A project without data migrations has no `fr-migration`. The line starts once the setup is merged:
  the person runs `filierai line init <integration branch>`.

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
2. Prepare the index: each artifact, the decision it realizes, what is still open and why.
3. Ask for the approval as a wizard step, `STEP <N> - APPROVAL OF PHASE <PHASE>`, with the index in its context:
   A) [Suggested] approve, B) revise named artifacts, C) stop here. Record an approval in `README.md` with the role
   and the date, then commit. The person may stop after a phase, or start the next one early.
