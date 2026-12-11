# Line formats

Status: **draft**. Names, values and examples are proposals until this document is approved.

The *line* is the part of FilierAI that moves several tasks at once through a chain of phases: analysis,
specification, implementation, review, review by a person, merge. This document defines the five formats the line
reads and writes:

1. the [line configuration](#1-line-configuration): risk thresholds and the treatment each one gets;
2. the [task header](#2-task-header): the current state of one task, with the declarations of its plan;
3. the [task events](#3-task-events): the history of one task;
4. the [specification criteria](#4-specification-criteria): what "done" means for one task, and how each
   criterion is proved;
5. the [role map](#5-role-map): which people hold the roles the other formats name.

It defines no behaviour beyond what the formats need, and no code. How the line runs with one task at a time is
in [The line with one task at a time](line-single-task.md).

## Terms

The formats refer to parts of FilierAI that other documents will define. This is what each one means here.

| Term | Meaning |
|------|---------|
| `filierai/` folder | The folder at the root of a project where FilierAI keeps everything it knows about the project. |
| Decision register | `filierai/decisions/`: one file per decision about how the project is built, with an ID such as `dh-0027`, a status and the role that decided. A decision can be marked *structural*. |
| Pattern | `filierai/patterns/<name>`: an entry that names the canonical file to imitate for one construct, and the test that verifies it. Referred to as `patterns/<name>`. |
| Canonical file | A file a pattern names as its reference or its verification. |
| Checks map | `filierai/checks.md`: which checks run when a diff touches which paths, and which paths belong to a *structural category*, such as data migrations. |
| FilierAI check | The project's command that validates the `filierai/` folder and runs the checks the map selects. |
| Supervisor | The agent that moves tasks along the line. It writes no product code. |
| Station | A place on the line where work happens: `intake`, `analysis`, `specification`, `implementation`, `reviewer`. |
| Integration branch | The branch of the project where finished work is merged, such as `dev`. The last phase of every chain merges the task there. The line releases nothing: what happens to the integration branch afterwards belongs to the project's delivery pipeline. |
| State branch | A branch that holds only the line's state, the `filierai/work/` folder. It shares no history with the code. |
| Role | The name a person acts under, such as `orders-owner`. The [role map](#5-role-map) says who holds it. |
| Tool | The line's command-line tool. |
| Round | One pass through implementation and review. A task starts in round 1. |
| Rework | A new round caused by a failed review or a rejection by a person. |
| Divergence | Two sources that disagree about what to build, for example a decision and the specification. |
| Friction | A case of an agent departing from a pattern or a decision. FilierAI records it elsewhere; its format is outside this document. |
| Area | A part of the project with one owner, such as `orders`. Decisions and patterns name their area. |
| View | A read-only board of the tasks on the line. |
| Measurement add-on | An optional component that computes figures about the line from the events. |

## Conventions

- A file is Markdown with a YAML header. Scripts read the header; people and agents read the body. The event log
  is plain YAML, as [section 3](#3-task-events) explains.
- Field names and values are in English. The body is in the language the project writes its documents in.
- IDs are lowercase with hyphens, stable, and never reused. A reference to an entry of the `filierai/` folder is
  its path inside the folder, without the extension: `patterns/aggregate-access`.
- A reader ignores a field it does not know, and a writer preserves it.
- Timestamps are UTC, in ISO 8601 form: `2026-12-07T10:12:00Z`.
- A person is named by role, as in the decision register (`orders-owner`), never by e-mail address or by the
  handle of the hosting platform. The [role map](#5-role-map) is the only file that holds handles.
- A path is relative to the repository root unless the field says otherwise.
- A validation script checks required fields, allowed values and references. A form error fails the FilierAI
  check.

### Where the files live, and who writes them

The line's files live on two branches.

On the **integration branch**, with the rest of the `filierai/` folder, and changed through pull requests like
any other file:

```text
filierai/
  line.md                     line configuration
  roles.md                    role map
```

On the **state branch**, which holds nothing else:

```text
filierai/
  work/
    t-0042-cancel-order/      one folder per task
      spec.md                 specification, with the criteria
      plan.md                 plan
      status.md               task header
      events.yml              task events
      evidence/               proofs collected by the reviewer
      reviews/                verdict files of the reviewers
      closure.md              closing report
    archive/                  folders of the tasks that left the line
```

| File | Content written by | Stored by |
|------|--------------------|-----------|
| `line.md`, `roles.md` | People, or an agent a person asks: the setup writes `roles.md` before its interview and `line.md` at the end of its `start` phase. `filierai project check` validates `line.md`; the tool validates both when it reads them. | A pull request to the integration branch. |
| `spec.md`, `plan.md` | The intake station drafts the plan and later stations refine it; the specification station writes the specification. | The tool, which validates what a station hands it. |
| `status.md`, `events.yml` | The tool. It is deterministic: the supervisor and the other agents call it. | The tool. |
| `evidence/`, `reviews/` | The reviewer, which hands the tool its verdict file and what it collects. | The tool. |
| `closure.md` | The tool, when the task closes: the commit on the integration branch, the pull request, the counts of rounds, failed reviews, merge conflicts and escalations, and the phases with their outcomes. | The tool. |

Rules of the state branch:

- Only the tool writes it. The supervisor, the stations and people never edit a file under `filierai/work/`: they
  call the tool, or hand it a file to store.
- Every change of state is one commit: the events that one call of the tool records, with the header rebuilt
  from them, or a stored document. The tool pushes each commit where the repository has a remote.
- The state branch is never merged, and nothing is merged into it. `filierai/work/` exists on no other branch: a
  task's branch carries the task's code only, and a diff that contains a path under `filierai/work/` does not pass
  the gate at the end of implementation.
- Readers (the stations, the view, a person) read the state from a worktree of the state branch that the tool
  keeps up to date.

A task ID is `t-` followed by four digits. The folder name is the ID plus a short slug. When a task closes or is
abandoned, its folder moves to `work/archive/` unchanged.

## 1. Line configuration

File: `filierai/line.md`. One per project.

The configuration answers two questions: which threshold a task gets at least, and what the line does with a task
of a given threshold.

```yaml
---
max_parallel: 1
state_branch: filierai-line
integration:
  branch: dev
  method: squash
conflict_strategy:
  mode: decision-locks
  decision: dh-0033
reassessment: false
models:
  intake: haiku
  analysis: sonnet
  specification: sonnet
  implementation: sonnet
  reviewer: sonnet

thresholds: [low, medium, high, structural]

floor_rules:
  - id: fr-structural
    when: structural-category
    floor: structural
  - id: fr-canonical
    when: canonical-file
    floor: high
  - id: fr-line-folder
    when: line-folder
    floor: high
  - id: fr-migration
    when: migration
    paths: ["**/Migrations/**"]
    floor: high
  - id: fr-dependencies
    when: dependency-manifest
    paths: ["**/*.csproj", "Directory.Packages.props", "**/package.json", "**/package-lock.json"]
    floor: medium
  - id: fr-size
    when: size
    over_lines: 400
    floor: medium

gates:
  implementation-exit:
    max_holds: 3

treatments:
  low:
    confirm: auto
    chain: [specification, implementation, review, merge]
    max_reworks: 2
    reviewers: [checks, independent]
    approvals: []
    merge: pull-request
  medium:
    confirm: person
    chain: [analysis, specification, implementation, review, merge]
    max_reworks: 2
    reviewers: [checks, independent, domain]
    approvals: []
    merge: pull-request
  high:
    confirm: person
    chain: [analysis, specification, implementation, review, human-review, merge]
    max_reworks: 3
    reviewers: [checks, independent, domain]
    approvals: [specification]
    merge: pull-request
  structural:
    confirm: person
    chain: [analysis, specification, implementation, review, human-review, merge]
    max_reworks: 3
    reviewers: [checks, independent, domain, area-owner]
    approvals: [specification]
    requires_decision: true
    merge: pull-request-codeowners
---
```

### Top-level fields

A field is required unless its row gives a default. The same holds for the fields of the floor rules, the gates
and the treatments.

| Field | Type | Meaning |
|-------|------|---------|
| `max_parallel` | integer ≥ 1 | Most tasks in implementation or review at the same time. Set it to what the people who review can absorb: a line faster than its reviewers only builds a queue. |
| `state_branch` | branch name | The state branch, which is never the integration branch. Default `filierai-line`. |
| `integration.branch` | branch name | The integration branch: where a task's branch starts from, and where the `merge` phase merges it. Required. |
| `integration.method` | enum | How the task's branch is merged: `squash`, `merge` or `rebase`. Default `squash`. |
| `conflict_strategy.mode` | enum | How the line avoids conflicts between tasks. `decision-locks`: two tasks that declare the same decision or canonical file never run at the same time, and a task that changes the `filierai/` folder holds the tasks that depend on what it changes. `optimistic`: tasks run in parallel regardless, and a conflict found in the merge queue sends the task back to implementation. |
| `conflict_strategy.decision` | decision ID | The decision that records why the project chose that mode. |
| `reassessment` | boolean | Whether the line may propose a higher threshold while a task is under way. Default `false`. |
| `models` | map | The model each station's subagent runs on, by station: `intake`, `analysis`, `specification`, `implementation`, `reviewer`. A model is `haiku`, `sonnet`, `opus` or `fable`, weakest first. A station left out runs on `sonnet`. See [Models](#models). |
| `thresholds` | list | Threshold names, from lowest to highest risk. The order is what "raise" and "at least" mean everywhere else. |
| `floor_rules` | list | Deterministic rules that set the lowest threshold a task may get. |
| `gates` | map | Limits for the gates of the line. |
| `treatments` | map | One entry per threshold. A threshold without a treatment is a form error. |

### Models

`next` gives, with each station it names, the model that station runs on, and the supervisor starts the station's
subagent on that model; `filierai line show` prints it. The commands of the tool, the gates included, use no model.

| Station | Weakest model allowed | Why |
|---|---|---|
| `intake` | `haiku` | It sorts a task: it drafts the plan and proposes a threshold, which the floor rules of the tool hold up and a person confirms where the treatment says so. |
| `analysis`, `specification` | `sonnet` | They plan the change and write the criteria the review judges. |
| `implementation` | `sonnet` | It writes the product code; the project's `minimum-model` decision may raise it. |
| `reviewer` | `sonnet` | It judges the code: the `independent` reviewer and the domain reviewers. |

A model below the station's floor is a form error. `filierai project check` also fails a model below the one a
confirmed `minimum-model` decision of the project names for that station.

### Floor rules

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `id` | `fr-` and a name | yes | The rule's ID. |
| `when` | enum | yes | What the rule matches, from the table below. |
| `floor` | threshold | yes | The lowest threshold a matching task may get. |
| `over_lines` | integer | with `when: size` | The number of changed lines above which the rule matches. |
| `paths` | list of globs | with `when: migration` and `when: dependency-manifest` | The files the rule is about. Which files are migrations or dependency manifests depends on the project's stack, so the rule lists them; the tool has no list of its own. |

| `when` | Matches when the task touches |
|--------|-------------------------------|
| `structural-category` | a path of a structural category in the checks map, or a decision marked structural |
| `canonical-file` | a canonical file of a pattern: its reference or one of its verifications |
| `line-folder` | the `filierai/` folder, or the agent configuration of the repository: `AGENTS.md`, `CLAUDE.md` and the `.claude/` folder |
| `migration` | a data migration: a file of the rule's `paths` |
| `dependency-manifest` | a dependency manifest or lock file: a file of the rule's `paths` |
| `size` | more changed lines than `over_lines` |

The highest floor among the matching rules is the task's floor; a task that no rule matches has the lowest
threshold as its floor. The rules are matched at two kinds of moment.

1. **Whenever the declarations are recorded**, at intake and after any later change, against what the plan
   declares: the decisions, the patterns, the paths and the size. Before the chain starts, each match is a
   `threshold-proposed` event, and its result bounds the threshold that is confirmed. Once the chain has started,
   a floor above the confirmed threshold is a `reassessment-proposed` event with `trigger: declarations`, whatever
   the `reassessment` switch says.
2. **At the end of each implementation round**, against the diff. If the diff's floor is above the confirmed
   threshold, the task does not go to review: the tool records an `undeclared-diff` event and proposes the higher
   threshold to a person. This does not depend on the `reassessment` switch, which governs only the proposals that
   come from an agent's judgment.

What a plan touches, for the first kind of moment:

- The declared `paths` are globs. A plan touches the files of the integration branch that its globs match, and
  every declared path that is written without a wildcard: as a file, whether it exists yet or not, and as a
  folder, with every file under it. It also touches a canonical file, or a file a rule names without a wildcard,
  when one of its globs matches that name or one of its folders holds it.
- Paths and globs are written from the project's root with forward slashes, without a leading slash and without
  `.` or `..`. In a glob, `*` and `?` stay within a name, `**` as a whole name spans folders, `[...]` is a set of
  characters and `{a,b}` a choice. Case counts, and a wildcard also matches a name that starts with a dot. The
  match is the same on every system. A path always matches the glob that is written exactly as it is.
- A declared decision that the register marks structural matches `structural-category`. A declared pattern
  matches `canonical-file`. `changes_line: true` matches `line-folder`.
- A glob may also cover files that do not exist yet and that a rule would match, such as a new migration under
  `src/**`. The match against the declarations does not see them; the match against the diff does.
- A declared decision or pattern that the project's `filierai/` folder does not have is an error, and so is a
  source the rules need that is missing or cannot be read.

The floor is a minimum. The intake station may propose a higher threshold and must give its reason; it may never
propose a lower one. The validation script rejects a confirmed threshold below the floor.

### Intake

Every task goes through intake before its chain starts, whatever its threshold. The intake station drafts the
plan with its declarations, the tool matches the floor rules, and the station proposes a threshold. The treatment
of the proposed threshold says who confirms it:

- with `confirm: person`, a person confirms the proposal or chooses another threshold, not below the floor;
- with `confirm: auto`, the tool confirms the proposal itself, at once, and the task goes on without waiting for
  anyone.

Intake is not a phase of the chain and its events carry no `phase`. The chain is set when the threshold is
confirmed. A later phase may refine the plan; a change to the declarations is a new `declared` event and a new
match of the floor rules. While the chain has not started, it is also a new proposal, confirmed in the same way.

Automatic confirmation covers the proposals of intake only. A proposal to raise the threshold of a task whose
chain has started, from a reassessment, an undeclared diff or changed declarations, always goes to a person.

### Treatment fields

| Field | Type | Meaning |
|-------|------|---------|
| `confirm` | enum | Who confirms a threshold proposed at intake. `person`: a person. `auto`: the tool, without waiting. Default `person`. |
| `chain` | list of phases | The chain a task of this threshold starts with. Phases, always in this order and each at most once: `analysis`, `specification`, `implementation`, `review`, `human-review`, `merge`. Every chain has `implementation` and ends with `merge`. |
| `max_reworks` | integer ≥ 0 | How many reworks a task may have. The failure after the last one escalates the task to a person. |
| `reviewers` | list | Who reviews. `checks`: the checks the map selects for the diff. `independent`: a read-only reviewer that has not seen the implementation. `domain`: the domain reviewers the diff selects. `area-owner`: the owner of the area. |
| `approvals` | list of phases | Phases a person must approve before the task leaves them. |
| `requires_decision` | boolean | Every decision in the task's `declares.decisions` must have the status `confirmed` in the decision register before implementation starts. Default `false`. |
| `merge` | enum | How the task reaches the integration branch. `pull-request`: a pull request for a person. `pull-request-codeowners`: a pull request for a person and for the code owners of the files touched. `auto`: the merge queue merges without a person. |

Rules:

- A new configuration has `confirm: auto` for the lowest threshold only, and no treatment with `merge: auto`. A
  person changes either, for the thresholds they choose.
- A treatment with both `confirm: auto` and `merge: auto` is a form error: a task merges without a person only
  when a person confirmed its threshold.
- `human-review` in a chain and `approvals` are different things: the first is a phase with its own events, the
  second is a condition on leaving a phase.
- A task is done when its change is on the integration branch. The line has no phase after `merge`.

### Gates

| Field | Meaning |
|-------|---------|
| `gates.implementation-exit.max_holds` | How many times, in one round, the gate at the end of implementation may hold an implementation session. The next time, the gate lets the session end, the phase ends `failed` and the tool escalates the task. |

## 2. Task header

File: `status.md` in the task's folder. The header holds the current state; the body is a short summary for readers,
which the tool writes with the header.

The header is a projection of the event log: the tool rewrites it after every event it appends. When the two
disagree, the event log is right and the header is rebuilt from it. `id` and `branch` come from the folder name;
every other field comes from the events, as [Header from events](#header-from-events) says.

```yaml
---
id: t-0042
title: Cancel an order twice without an error
source: github#128
category: orders
status: active
threshold:
  floor: high
  rules: [fr-canonical, fr-dependencies]
  proposed: high
  reason: null
  confirmed: high
  confirmed_by: person:orders-owner
  confirmed_at: 2026-12-07T10:12:00Z
  reassessments: 0
chain: [analysis, specification, implementation, review, human-review, merge]
phase: implementation
round: 2
steps:
  - {phase: analysis, state: passed}
  - {phase: specification, state: passed}
  - {phase: implementation, state: active, round: 2}
  - {phase: review, state: pending, round: 2}
  - {phase: human-review, state: pending}
  - {phase: merge, state: pending}
depends_on: [t-0040]
blocked_by: []
declares:
  decisions: [dh-0027]
  canonical: [patterns/aggregate-access]
  paths: ["src/Orders/**", "Directory.Packages.props"]
  size: 180
  changes_line: false
branch: task/t-0042-cancel-order
suspended_for: []
---
```

| Field | Type | Meaning |
|-------|------|---------|
| `id` | task ID | Same as the folder's prefix. |
| `title` | string | One line. |
| `source` | string | Where the task came from: `github#<number>` for an issue, `folder` for a task that started as a work folder. |
| `category` | string | The area of the project, as the decision register names areas. |
| `status` | enum | See [Status](#status). |
| `threshold.floor` | threshold | The result of the floor rules. |
| `threshold.rules` | list of rule IDs | The floor rules that matched. |
| `threshold.proposed` | threshold | What the agent proposes; never below the floor. |
| `threshold.reason` | string or null | The agent's reason for proposing above the floor. |
| `threshold.confirmed` | threshold or null | The threshold in force. While it is null the chain does not start. |
| `threshold.confirmed_by`, `confirmed_at` | actor, timestamp | Who gave the last confirmation and when: `person:<role>`, or `tool` for an automatic confirmation. |
| `threshold.reassessments` | integer | How many times the threshold was raised after the first confirmation. |
| `chain` | list of phases | The chain as it stands now. It starts as the treatment's chain and may change. Empty until the first `chain-changed` event. |
| `phase` | phase or null | The phase of the last `phase-started` event that no `phase-ended` has closed; null when there is none. |
| `round` | integer ≥ 1 | The current round. |
| `steps` | list | One entry per phase of the chain, in order. See [Steps](#steps). |
| `depends_on` | list of task IDs | Tasks that must be on the integration branch before this one's chain starts. |
| `blocked_by` | list of IDs | What holds the task now: task IDs or decision IDs. Empty when nothing does, or when the hold is the `max_parallel` limit. |
| `declares.decisions` | list of decision IDs | The decisions the plan says the task touches. |
| `declares.canonical` | list of entry references | The patterns whose canonical files the plan says the task touches. |
| `declares.paths` | list of globs | The paths the plan says the task touches. |
| `declares.size` | integer | The number of changed lines the plan expects. |
| `declares.changes_line` | boolean | Whether the task changes the `filierai/` folder or the agent configuration of the repository: `AGENTS.md`, `CLAUDE.md` and the `.claude/` folder. The entries it changes are listed in `declares.paths`. |
| `branch` | string | The task's branch: `task/` and the folder name. It starts from the integration branch, and each round continues on it. |
| `suspended_for` | list of divergence IDs | The open divergences that suspend the task or a part of it. A divergence ID is `dv-` and a number, unique in the task. |

### Status

The status is computed from the log. The first row that applies, from the top, is the status.

| `status` | Applies when |
|----------|--------------|
| `closed` | A `closed` event exists. Final. |
| `abandoned` | An `abandoned` event exists. Final. It may follow any other status. |
| `escalated` | An `escalated` event is not yet followed by a `phase-started` event. A person restarts the task, with `cause: person`, or abandons it. |
| `waiting` | A request to a person is open: a `threshold-proposed` without the `threshold-confirmed` that follows it (never the case with `confirm: auto`, where the tool records both in one commit), a `reassessment-proposed` without its `threshold-reassessed`, or an `approval-requested` without its `approval`. |
| `suspended` | A `suspended` event with `scope: task` has no `resumed` event for the same divergence. |
| `blocked` | A `blocked` event has no `unblocked` event after it. |
| `active` | A phase has started and not ended. |
| `queued` | None of the above: the task is between phases, or its chain has not started. |

A divergence with `scope: part` does not change the status: the task goes on with the criteria the divergence
does not cover, and `suspended_for` lists it until it is resumed.

### Steps

Each step has a `phase` and a `state`. `implementation` and `review` also carry the `round` the state refers to.

| `state` | The phase |
|---------|-----------|
| `pending` | has not started, or will run again in the round shown |
| `active` | is running |
| `passed` | ended with the outcome `passed`, and with the approval where one is required |
| `failed` | ended with the outcome `failed`, or a person rejected it, and no new round has started |
| `skipped` | stays in the chain but will not run: a `phase-ended` event with the outcome `skipped` records why |

When a rework starts, `implementation` becomes `active` and `review` becomes `pending`, both in the new round. A
step therefore shows `failed` only while the task is escalated or abandoned at that phase. The outcome of every
earlier round stays in the event log.

Rules:

- `declares` comes from the plan. Under `decision-locks`, two tasks that declare the same decision or the same
  pattern do not run at the same time, and a task with `changes_line: true` holds every task that declares a
  decision or a pattern it changes. Under `optimistic`, `declares` is still recorded and is used only by the
  floor rules.
- A reassessment only raises the threshold. It recomputes the chain from the new treatment. Phases already passed
  stay passed; a phase the new chain has before the current one, and the old chain did not have, is recorded as
  `skipped`. Between two phases the current one is the last that ended: a phase added after it still runs.

### Declarations in the plan

File: `plan.md` in the task's folder. The header holds what the task declares it will touch; the body is the plan.
The tool copies the declarations into a `declared` event each time a station hands it the plan.

```yaml
---
task: t-0042
declares:
  decisions: [dh-0027]
  canonical: [patterns/aggregate-access]
  paths: ["src/Orders/**", "Directory.Packages.props"]
  size: 180
  changes_line: false
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `task` | task ID | yes | The task this plan belongs to. |
| `declares.decisions` | list of decision IDs | yes, may be empty | As in the task header. |
| `declares.canonical` | list of entry references | yes, may be empty | As in the task header. |
| `declares.paths` | list of globs | yes, at least one | As in the task header. Each is written from the project's root: see [Floor rules](#floor-rules). |
| `declares.size` | integer ≥ 0 | yes | As in the task header. |
| `declares.changes_line` | boolean | no | As in the task header. Default `false`. |

## 3. Task events

File: `events.yml` in the task's folder. A plain YAML sequence, one item per event, in the order they happened.
Each task has its own file, so two tasks never write the same one. The events that one call of the tool records are one commit on the
state branch, together with the header rebuilt from them.

- The file is append-only. The tool adds items at the end and never rewrites or removes one.
- `seq` starts at 1 and grows by one. A gap or a repeated number is a form error.
- A correction is a new event, never an edit.
- Every `phase-started` is closed by the next `phase-ended` of the same phase. A `phase-ended` with the outcome
  `skipped` stands alone: the phase never started.

The example is an excerpt: `# ...` stands for events left out.

```yaml
- seq: 1
  at: 2026-12-07T09:40:11Z
  type: task-entered
  actor: person:orders-owner
  data:
    title: Cancel an order twice without an error
    source: github#128
    category: orders
    depends_on: [t-0040]

- seq: 2
  at: 2026-12-07T10:03:50Z
  type: declared
  actor: agent:intake
  data:
    decisions: [dh-0027]
    canonical: [patterns/aggregate-access]
    paths: ["src/Orders/**", "Directory.Packages.props"]
    size: 180
    changes_line: false

- seq: 3
  at: 2026-12-07T10:03:52Z
  type: threshold-proposed
  actor: agent:intake
  data: {floor: high, rules: [fr-canonical, fr-dependencies], proposed: high}

- seq: 4
  at: 2026-12-07T10:12:00Z
  type: threshold-confirmed
  outcome: approved
  actor: person:orders-owner
  data: {threshold: high}

- seq: 5
  at: 2026-12-07T10:12:00Z
  type: chain-changed
  actor: tool
  reason: "treatment of threshold high"
  data: {chain: [analysis, specification, implementation, review, human-review, merge]}

# ...

- seq: 14
  at: 2026-12-07T11:47:30Z
  type: gate-checked
  phase: implementation
  round: 1
  outcome: held
  actor: hook
  reason: "architecture tests fail"
  data: {gate: implementation-exit, attempt: 1}

# ...

- seq: 22
  at: 2026-12-07T12:20:05Z
  type: review-verdict
  phase: review
  round: 1
  outcome: failed
  actor: agent:reviewer
  reason: "criterion ac-2 has no passing proof"
  data:
    reviewer: independent
    findings: 0
    criteria:
      - {id: ac-1, verdict: satisfied, evidence: evidence/r1-ac-1.txt}
      - {id: ac-2, verdict: not-satisfied}
      - {id: ac-3, verdict: satisfied, evidence: evidence/r1-ac-3.png}

- seq: 23
  at: 2026-12-07T12:20:06Z
  type: phase-ended
  phase: review
  round: 1
  outcome: failed
  actor: tool
  reason: "the independent reviewer's verdict failed"

- seq: 24
  at: 2026-12-07T12:20:07Z
  type: phase-started
  phase: implementation
  round: 2
  actor: supervisor
  reason: "review failed in round 1"
  data: {cause: rework}
```

### Common fields

| Field | Required | Meaning |
|-------|----------|---------|
| `seq` | yes | Position in the log. |
| `at` | yes | When the tool recorded the event. |
| `type` | yes | One of the types below. |
| `actor` | yes | Who caused it: `person:<role>`, `supervisor`, `agent:<station>`, `tool` for the tool acting on a rule, `hook` for a gate that ran as a hook. |
| `phase` | when the event happens in a phase | The phase. |
| `round` | once the chain has started | The task's round when the event was recorded. |
| `outcome` | where the type has one | `passed`, `failed`, `held`, `approved`, `rejected` or `skipped`. |
| `reason` | where the table says so | One sentence a person can read. |
| `data` | per type | Fields specific to the type. |

### Types

In the `outcome` and `reason` columns, "–" means the field is not used; a `reason` may always be added.

| Type | Records | `outcome` | `reason` | `data` |
|------|---------|-----------|----------|--------|
| `task-entered` | A person put the task on the line. | – | – | `title`, `source`, `category`, `depends_on` |
| `declared` | The plan's declarations were recorded or changed. While the chain has not started, it is always followed by a `threshold-proposed` event. | – | – | `decisions`, `canonical`, `paths`, `size`, `changes_line` |
| `threshold-proposed` | The floor was computed from the declarations and the intake station proposed a threshold. | – | required when `proposed` is above `floor` | `floor`, `rules`, `proposed` |
| `threshold-confirmed` | The proposal was confirmed. With `confirm: person`, a person confirmed it or chose another threshold, not below the floor. With `confirm: auto`, the actor is `tool` and the threshold is the proposed one. | `approved` | required when it differs from the proposal | `threshold` |
| `reassessment-proposed` | The line proposed a higher threshold for a running task. | – | required | `from`, `to`, `trigger`: `escalation`, `friction`, `undeclared-diff` or `declarations` |
| `threshold-reassessed` | A person answered the proposal. The actor is always a person. | `approved` or `rejected` | required when `rejected` | `threshold`: the one in force after the answer |
| `chain-changed` | The chain was set or changed. | – | required | `chain` |
| `phase-started` | A phase began. | – | required unless `cause` is `chain` | `cause`: `chain`, `rework`, `merge-conflict`, `rejected-approval`, `spec-change` or `person` |
| `phase-ended` | A phase ended. | `passed`, `failed` or `skipped` | required unless `passed` | – |
| `gate-checked` | A gate ran. The actor is `tool` or `hook`. | `passed` or `held` | required when `held` | `gate`: `implementation-exit` or `merge-queue`; `attempt`, which restarts at 1 each time `implementation` starts or, for `merge-queue`, each time `merge` starts; `base`, for a `merge-queue` gate that passed, the commit of the integration branch the code was merged with; `head`, the commit of the task's branch that the `implementation-exit` gate checked |
| `review-verdict` | One reviewer gave its verdict, in the `review` phase. The actor is `tool` for `checks`, `agent:reviewer` for `independent` and `domain`, `person:<role>` for `area-owner`; `tool` also for `domain`, when the checks map selects no domain reviewer for the diff. | `passed` or `failed` | required when `failed` | `reviewer`: a value of the treatment's `reviewers`; `findings`; `criteria`, from the `independent` reviewer only |
| `approval-requested` | The line asked a person for an answer. | – | – | `subject`: `phase` for a phase listed in `approvals` or the `human-review` phase, `pull-request` for the merge, `declarations` for an undeclared diff, `checks` for checks of the map that the task adds, rewrites or removes. With `checks`: `map`, the Git object IDs of `filierai/checks.md` in the task and at the base it is compared with, as `<task>/<base>`, and `added`, `changed`, `removed`, the IDs of those checks |
| `approval` | The person answered. | `approved` or `rejected` | required when `rejected` | `subject` |
| `undeclared-diff` | The diff touched something the task did not declare, or its floor is above the confirmed threshold. | – | required | What the diff touched beyond the declarations: `decisions`, `canonical`, `paths`, each possibly empty; `floor` and `rules`, the floor of the diff |
| `blocked` | Something holds the task. | – | required | `cause`: `task-lock`, `depends-on`, `decision` for a decision `requires_decision` waits for, or `capacity` for the `max_parallel` limit; `by`: the task or decision IDs that hold the task, at least one; empty for `capacity` |
| `unblocked` | The hold ended. | – | – | – |
| `suspended` | A divergence suspended the task or some of its criteria. | – | required | `divergence`, `scope`: `task` or `part`; `criteria`: the criteria covered, with `part` |
| `resumed` | A divergence was settled. | – | required | `divergence` |
| `escalated` | The line handed the task to a person after a limit. | – | required | `limit`: `max-reworks`, `max-holds` or `conflict` |
| `merge-queued` | The task entered the merge queue. | – | – | – |
| `merge-conflict` | The merge found a conflict. | – | required | `with`: task IDs, when known |
| `merged` | The task's change is on the integration branch. | – | – | `commit`: the hash of the commit on the integration branch |
| `closed` | The task is done. It follows `merged` and the end of the `merge` phase, with nothing else in between. | – | – | – |
| `abandoned` | A person took the task off the line unfinished. | – | required | – |

### Rules on the path of a task

- **Review.** Each reviewer of the treatment gives at most one `review-verdict` per round. The automatic
  reviewers, `checks`, `independent` and `domain`, answer first. Once all of them have answered, a `failed` verdict
  among them ends the phase `failed` at once, and the rework starts with all their findings, without asking a
  person.
  `area-owner`, a person, is asked only once every automatic reviewer of the treatment has passed, and the tool
  refuses that verdict before then. The review judges the commit the implementation ended on: when the task's branch has
  moved since, or its worktree holds uncommitted work, or no implementation has passed its gate since the
  last one started, the verdict of `checks` is `failed`, and a reviewer's verdict is not taken. `findings` is the number of problems that reviewer reports and that must be fixed; a
  verdict with `findings` above zero is `failed`. The phase ends `passed` only when every verdict of the round is
  `passed`.
- **Rework.** A failed review, or a rejected `human-review`, starts a new round in `implementation` with
  `cause: rework`. It counts against `max_reworks`.
- **Rejected approval.** When a person rejects a phase listed in `approvals`, the phase ends `failed` and starts
  again with `cause: rejected-approval`. The round does not change. Only a phase listed in `approvals`, and
  `human-review`, takes an `approval-requested` with `subject: phase`.
- **Ended by a rejection.** A phase that ends because a person rejected something is ended by the tool, with the
  `phase-ended` event right after the answer. A rejection that leaves the phase open, such as a rejected raise the
  declarations asked for, does not change where the task goes when the phase later fails.
- **Changed criterion.** When a criterion must change during implementation, the phase ends `failed` and
  `specification` starts again with `cause: spec-change`. The chain continues from there in a new round, which
  does not count against `max_reworks`. A specification that starts again ends only with a specification stored
  after it started, and the stored specification does not change while a person is asked about it or after the
  approval.
- **Human review and pull request.** In `human-review` a person judges the change against the specification and
  the decisions, before the merge queue. The pull request is the hosting platform's permission to merge; with
  `merge: pull-request` or `pull-request-codeowners`, the `merge` phase records it as an `approval-requested`
  and `approval` pair with `subject: pull-request`.
- **Rejected pull request.** When a person rejects the pull request, the `merge` phase ends `failed` and a new
  round starts in `implementation` with `cause: rework`. It counts against `max_reworks`.
- **Merge conflict.** A conflict ends the `merge` phase `failed` and starts a new round in `implementation` with
  `cause: merge-conflict`. It does not count against `max_reworks`; a second conflict for the same task escalates
  it with `limit: conflict`. A `merge-queue` gate that holds because the merged code fails its checks is a
  conflict too, recorded with a `merge-conflict` event whose reason says so.
- **Undeclared diff.** An `undeclared-diff` event whose floor is above the confirmed threshold is followed by a
  `reassessment-proposed` event with `trigger: undeclared-diff`. If the person rejects it, the task goes back to
  implementation, as a rework, to take out of the diff what it did not declare: such a diff never reaches review.
  With a floor that is not above the threshold, the event is followed, under `decision-locks`, by an
  `approval-requested` event with `subject: declarations`: an approval records the new declarations with a
  `declared` event, a rejection is a rework. Under `optimistic` the event is only recorded.
  While either answer is pending the `implementation` phase stays open and the task is `waiting`: the phase ends
  `passed` after an approval and `failed` after a rejection.
- **Checks map.** A task whose diff adds, rewrites or removes a check of `filierai/checks.md`, whether or not the
  diff selects that check, does not run its checks at the end of implementation: the tool records an
  `approval-requested` event with `subject: checks`, naming the map, and no `gate-checked`, so the request is not
  a hold. While it is pending the task is `waiting`. An approval leaves the phase open: the next run of the gate
  runs the checks of that map as the task wrote them, here, in the review and in the merge queue. A map that
  changes again, on the task's branch or by a merge with the integration branch, is a new map and needs a new
  approval. A rejection ends `implementation` `failed`, as a rework. The structural categories of the map stay
  those of the integration branch, with the ones the task adds: the request is about the checks only.
- **Declarations before the chain.** A `declared` event that changes the declarations after a
  `threshold-proposed`, while the chain has not started, makes that proposal stale, confirmed or not: no
  confirmation and no phase follows until a new `threshold-proposed` has matched the floor rules against the new
  declarations. A proposal that is confirmed and not stale takes no new proposal.
- **A person's confirmation.** Once a person has confirmed a threshold of a task, the tool confirms none for
  that task: every later proposal waits for a person, whatever `confirm` says.
- **Closing.** After `merged`, the `merge` phase ends `passed` and the tool records `closed`, writes `closure.md` and moves the
  folder to `work/archive/`.
- **Chain.** Every change of the chain is a `chain-changed` event with its reason: the first treatment, or a
  reassessment that adds phases. A phase is never removed from the chain; a phase that will not run is recorded
  as `skipped`.

### Header from events

| Header fields | Written by |
|---------------|------------|
| `title`, `source`, `category`, `depends_on` | `task-entered` |
| `declares` | the last `declared` |
| `threshold.floor`, `rules`, `proposed`, `reason` | the last `threshold-proposed` |
| `threshold.confirmed`, `confirmed_by`, `confirmed_at` | the last `threshold-confirmed` or approved `threshold-reassessed`: its threshold, its `actor` and its `at` |
| `threshold.reassessments` | the number of approved `threshold-reassessed` |
| `chain` | the last `chain-changed` |
| `phase`, `round`, `steps` | `phase-started` and `phase-ended` |
| `blocked_by` | the `by` of a `blocked` with no `unblocked` after it |
| `suspended_for` | `suspended` without a `resumed` for the same divergence |
| `status` | the rules in [Status](#status) |

### What reads the events

The types and fields above are the smallest set that serves three readers.

- **The tool** rebuilds the task header from the log and the folder name.
- **The view** shows, for each task, the planned phases with the state of each, the outcome of every round, the
  threshold, who confirmed it and the reassessments. It reads the header for the board and the log for the
  detail, from a worktree of the state branch, and writes nothing.
- **The measurement add-on** counts reworks (`phase-started` with `cause: rework`), merge conflicts, escalations
  and tasks merged in round 1. It computes the time of a phase from `phase-started` to `phase-ended`; the time a
  task spent `waiting`, `blocked` or `suspended` inside a phase can be subtracted from the events that enter and
  leave those statuses. It groups tasks by the threshold in force when they closed, and tells the
  thresholds a person confirmed from the automatic ones by the actor of `threshold-confirmed`.

## 4. Specification criteria

File: `spec.md` in the task's folder. The criteria live in the header; the body describes what the task must
achieve, with references to its material.

```yaml
---
task: t-0042
criteria:
  - id: ac-1
    text: Cancelling an order that is already cancelled returns the same result as the first time.
    proof: test
    ref: tests/Orders/CancelOrderTests.cs
  - id: ac-2
    text: The handler reaches the repository only through the aggregate root.
    proof: architecture-test
    ref: tests/Architecture/OrderHandlerRules.cs
  - id: ac-3
    text: The order page shows a cancelled order as cancelled, with no cancel button.
    proof: screenshot
---
```

| Field | Type | Meaning |
|-------|------|---------|
| `task` | task ID | The task this specification belongs to. |
| `criteria[].id` | `ac-` and a number | Unique in the specification, never reused when a criterion is removed. |
| `criteria[].text` | string | One observable statement. A criterion that needs "and" is two criteria. |
| `criteria[].proof` | enum | How the criterion is proved. `test`: an automated test. `architecture-test`: a test of the code's structure, such as its dependencies. `story`: a component story, a file that renders one interface component in a fixed state. `screenshot`: an image of the running application, taken by the reviewer. |
| `criteria[].ref` | path | Optional. Where the specification expects the proof: the test file, the story file. Not used for `screenshot`. |

Rules:

- Every criterion states its proof. A criterion without one is a form error: the specification phase cannot end.
- The implementation writes the proofs of kind `test`, `architecture-test` and `story` on the task's branch. It
  does not change the specification. A change to a criterion goes back through the specification phase, and
  through its approval where the treatment asks for one.
- The independent reviewer judges each criterion on a proof it runs or collects itself, never on the
  implementation's report. It hands what it collects to the tool, which stores it under `evidence/` in a file
  whose name starts with the round: `r1-ac-3.png`.
- The verdict is not written in the specification. It goes in the `criteria` list of that reviewer's
  `review-verdict` event, one item per criterion, each round:

  | Field | Meaning |
  |-------|---------|
  | `id` | The criterion. |
  | `verdict` | `satisfied`, `not-satisfied`, or `not-verifiable` when the reviewer could not run or collect the proof. |
  | `evidence` | Path of the collected proof, relative to the task's folder. Required for `satisfied`. |

- The verdict of the independent reviewer is `passed` only when every criterion is `satisfied`. `not-verifiable`
  fails it like `not-satisfied`: a proof that did not run does not count.

### Verdict file

What a reviewer hands the tool: a header and, as the body, the reviewer's report. The tool stores it as
`reviews/r<round>-<reviewer>.md`, or `r<round>.<n>-` for the n-th review of a round that a person restarted, where the next implementation reads the findings of a failed review.

```yaml
---
task: t-0042
reviewer: independent
findings: 0
criteria:
  - {id: ac-1, verdict: satisfied, evidence: out/cancel-twice.txt}
  - {id: ac-2, verdict: not-satisfied}
  - {id: ac-3, verdict: satisfied, evidence: out/order-page.png}
---
```

| Field | Type | Meaning |
|-------|------|---------|
| `task` | task ID | The task that was reviewed. |
| `reviewer` | enum | `independent`, `domain` or `area-owner`. The `checks` reviewer is the tool and has no file. |
| `findings` | integer ≥ 0 | The problems the report lists that must be fixed. Above zero, the verdict is `failed`. |
| `criteria` | list | From the independent reviewer only: one item for each criterion of the specification, no more and no fewer, as in the table above. `evidence` is the path of the proof the reviewer collected, written from the folder of the verdict file. |

The tool copies each proof to `evidence/r<round>-<criterion>` with the file's extension, and the event names that
path. A proof is one file of at most 10 MB, under the folder of the verdict file. Several domain reviewers give one verdict together: the supervisor
puts their findings in one file.

### Projects with a spec-driven framework

A project that uses a spec-driven framework keeps its criteria and their proofs in the framework's own artifacts,
and FilierAI does not copy them. There the specification of a task cites those artifacts by path and adds only
what the framework does not hold: the declarations of decisions, canonical files and patterns.

Provisional: this document does not define that form yet. The `criteria` list above is the form for projects
without such a framework.

## 5. Role map

File: `filierai/roles.md`. One per project, on the integration branch.

Every other file names a person by role. The role map is the only place that says which accounts of the hosting
platform hold each role, so a change of people is a change to one file.

```yaml
---
roles:
  - id: orders-owner
    handles: ["@example-user"]
    areas: [orders]
  - id: architecture-owner
    handles: ["@example-org/architecture"]
    areas: []
---
```

| Field | Type | Required | Meaning |
|-------|------|----------|---------|
| `roles[].id` | role name | yes | Lowercase with hyphens, unique in the file. |
| `roles[].handles` | list of handles | yes, at least one | The users or teams of the hosting platform that hold the role, written as the platform's code owners file writes them. |
| `roles[].areas` | list of areas | no | The areas the role owns. An area has at most one owner role. |

Rules:

- A role named anywhere in the `filierai/` folder or in an event must exist in the role map. A missing role is a
  form error.
- The tool accepts an answer from a person (a confirmation, an approval) only under a role that the map gives to
  the account that answers.
- The lines of the repository's code owners file that protect the canonical files and the paths of an area are
  generated from the role map and the patterns, never written by hand. The `area-owner` reviewer and the
  `pull-request-codeowners` merge resolve to people through the same map.

## Gates and hooks

The line has two gates.

- **`implementation-exit`** passes when the checks are green, all the work is committed, and the diff does not
  touch `filierai/work/`.
- **`merge-queue`** passes when the checks are green on the merged code.

A gate can run as a hook of the agent runtime, where it gives the session its feedback at once. No gate depends on
a hook, though: a hook may be missing, turned off by an organization's policy, or skipped. So every gate is also a
check of the tool, and the tool's check is the one that counts. The `actor` of a `gate-checked` event says which
of the two ran: `hook` or `tool`.

- The `implementation` phase ends `passed` only after a `gate-checked` event of the same round with the gate
  `implementation-exit`, the actor `tool` and the outcome `passed`, and only when the floor of the diff is not
  above the confirmed threshold. The tool matches the floor rules against the diff right after the gate passes.
- A `merged` event is valid only after a `gate-checked` event with the gate `merge-queue`, the actor `tool` and
  the outcome `passed`, later than the last `merge-queued` event.

## What is still open

- **Values of the example.** The floor rules, the limits and the treatments in [section 1](#1-line-configuration)
  are a starting point. The first projects that run the line will correct them.
- **Structural categories.** The floor rule `structural-category` relies on the categories the suite's taxonomy
  assigns, through the checks map. Their names are not fixed in this document.
- **Projects with a spec-driven framework.** The form of the specification there is not defined, as
  [section 4](#projects-with-a-spec-driven-framework) says.
- **Several tasks at once.** The formats already carry what parallel tasks need (`max_parallel`,
  `conflict_strategy`, `blocked`), but only the line with one task at a time is designed so far. Running tasks in
  parallel may add fields.
