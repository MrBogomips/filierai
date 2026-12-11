# Formats of the `filierai/` folder

Every file is Markdown with a YAML header. Field names and values are in English; the body is in the documentation
language, `languages.documentation` of `README.md`. A reader ignores a field it does not know, and a writer keeps it.
`filierai project check` enforces what this page says: a form error fails it, a body over its budget is a signal.

```text
filierai/
  README.md                index: what FilierAI covers here, phases, plugins read
  roles.md                 role map: which accounts hold each role
  decisions/dh-0001.md     FilierAI's decisions: checks, markings, owners, tools, minimum model
  patterns/<pattern>.md    canonical references, one per pattern the project adopted
  interviews/<date>-<slug>/<node>.md   one answer per taxonomy node, and per step of the setup's own
  checks.md                which checks run when a change touches which paths
  line.md                  the line's configuration: thresholds, floor rules, treatments
```

Outside the folder FilierAI writes only a section of `AGENTS.md`, the `CODEOWNERS` lines, the CI configuration and
the `pattern_refs` key, in the front matter of the domain plugins' tailoring files.
Product decisions are not here: they are ADRs, written by the plugin that keeps the project's decision register.

## References

| Form | Points to |
|---|---|
| `dh-0007` | a decision |
| `patterns/<name>` | a pattern |
| `interviews/<session>/<node>` | an interview answer |
| `<path>` or `<path>:<line>` | a file of the project, from its root; the line must exist |

## `README.md`

```yaml
---
format: "0.1"
taxonomy: "0.6"
languages: {dialogue: it, documentation: en}
plugins:
  - {name: eng-skills, version: 0.9.0, contract: null, status: no-declaration}
  - {name: sec-skills, version: null, contract: null, status: not-installed}
phases:
  - {id: start, status: approved, approved_by: tech-lead, date: 2026-12-08}
  - {id: backend-reference, status: open}
---
```

`languages`: the language the person talks with FilierAI in (`dialogue`) and the one of the documents the setup writes
in the project (`documentation`), as the person named them in the setup's first step. Field names and values stay in
English. `plugins` copies
what `filierai project plugins` reported. `phases`: `start` (repository start) and
`backend-reference` (the reference feature of the backend), each `open`, `in-review` or `approved`; an approval names
the role and the date. Body: what FilierAI covers and what it does not, then the index of artifacts:

```markdown
| Artifact | Realizes |
|---|---|
| filierai/checks.md | dh-0001, dh-0002 |
| filierai/patterns/endpoint.md | interviews/2026-12-08-start/code.layering |
```

The index lists artifacts; it realizes no decision itself.

Budget: 80 lines.

## `roles.md`

The role map of the line formats, shared with the line:

```yaml
---
roles:
  - id: tech-lead
    handles: ["@example-user"]
    areas: [backend]
---
```

Every role named in the folder exists here.

## Decision, `decisions/dh-NNNN.md`

```yaml
---
id: dh-0002
title: Clean architecture review on every change to the code
type: check              # check | marking | routing | owner | tool | minimum-model | other
area: backend
status: confirmed        # proposed | confirmed | open | retired
decided_by: tech-lead
date: 2026-12-08
structural: false
structural_category: null  # with structural: true, one of the contract's five categories
sources: [interviews/2026-12-08-start/code.layering]
realized_by: [filierai/checks.md]
---
```

The file name is the `id`. `structural` is `true` or `false`, never a string. `proposed`: chosen by someone who does
not own the area, applied but flagged until the owner confirms. `open`: not reached, or in conflict with another
decision.

- `sources` lists the interview answers the decision comes from, `interviews/<session>/<node>`: never a file the setup
  generated, such as `roles.md`. A decision taken in a step of the setup's own (role, models, line) cites that
  step's answer. Only an `open` candidate that the close of a change wrote cites the changed paths, until its owner
  answers.
- `realized_by` lists the files that apply the decision, required once confirmed, and never `filierai/README.md`,
  the index. A `tool` decision that no file of the project applies yet has no `realized_by`.
- A `minimum-model` decision names, in `model`, the weakest model a station of the line may run on (`haiku`,
  `sonnet`, `opus`, `fable`), and in `role` the station: `intake`, `analysis`, `specification`, `implementation` or
  `reviewer`; `implementation` when it names none. `line.md` realizes it: `filierai project check` fails a model of
  `models` below it.

Body: the decision in two or three sentences and its reason. Budget: 15 lines.

## Pattern, `patterns/<pattern>.md`

`pattern`, `rules`, `reference`, `commit` and `variant` are the suite contract's code reference, so the domain plugin
that owns the pattern reads the file too, through its `pattern_refs` key. The file name is the pattern, the ID of the
plugin's pattern card. `variant` is the tailoring value of the rule's variant; leave it out when the rule has none.

```yaml
---
pattern: endpoint
rules: [CA-A1]
reference: src/LabEquipment.Api/Instruments/InstrumentsEndpoints.cs:14
commit: 4f2a9c1
area: backend
status: confirmed        # proposed | confirmed | retired
adr: [docs/adr/0002-minimal-api-endpoints.md]
verification: [tests/LabEquipment.Tests/Architecture/LayerTests.cs:9]
owner: tech-lead
applies_to: HTTP endpoints of the API
not_applies_to: health checks
last_reviewed: 2026-12-08
---
```

Body, three fixed sections: `## When`, `## When not`, `## Notes`. Budget: 20 lines; what does not fit is a skill or
an ADR. `verification` is a list, even with one entry, and is required once confirmed. `commit` is in the history of the integration
branch: after a squash merge, point it at the squash commit. A `proposed` pattern whose code does not exist yet leaves out
`reference` and `commit`: never point them at unrelated code.

## Interview answer, `interviews/<date>-<slug>/<node>.md`

```yaml
---
node: tactical
outcome: skipped         # decided | delegated | open | skipped
answer: null             # the option, or the open answer; required when decided
reason: CRUD records with no invariants to protect
author: tech-lead
area: backend
method: none             # <plugin>:<skill> that carries the node's method, or none
delegated_to: null       # the role, when delegated
decision: null           # a dh- decision this answer produced
adr: null                # the ADR that records it, when it is a product decision
date: 2026-12-08
---
```

The setup's own steps are recorded the same way, under the `node` of the step: `setup.languages`, `setup.roles`
(role, areas, handle, where the setup works), `setup.models` and `setup.line`. They are not in the taxonomy and
coverage does not list them. A skipped first-level node skips its whole branch, and reads as the answer `none` in the `skip_if` conditions of
other nodes. A first-level node that applies needs no answer file: only its nodes do. `reason` is required for `skipped` and `open`. A later session
replaces an earlier answer to the same node. An answer on a node the taxonomy has retired reads as one to the node that replaces it, unless that node has an
answer of its own or the answer is a skip; `filierai project check` signals it, and the setup moves the file. Body: the recommendation with its pros and cons, and the person's
comment. Budget: 25 lines.

## Checks map, `checks.md`

```yaml
---
checks:
  - id: c-build-test
    when_touching: ["src/**", "tests/**", "*.slnx", "global.json"]
    runs: "./check.sh"
    type: computational
    decisions: [dh-0001]
  - id: c-review-architecture
    when_touching: ["src/**"]
    runs: "reviewer: eng-skills:clean-architecture-reviewer"
    type: inferential
    decisions: [dh-0002]
structural:
  - category: data-schema
    when_touching: ["src/**/Migrations/**"]
---
```

`checks` and `structural` are lists, and every `when_touching` is a list of globs from the project root, with
forward slashes, without `./`, `..`, a leading slash or an empty segment. In a glob `*` and `?` stay within a name,
`**` as a whole name spans folders, `[...]` is a set and `{a,b}` a choice; case counts, and a wildcard also matches a
name that starts with a dot. `runs` is one command from the project root, or `reviewer: <agent>` for an inferential check. `structural` lists the
paths of each structural category; a change there with no confirmed structural decision of that category gets a
candidate decision at closure. An agent may add checks to a change, never remove them.

## Line configuration, `line.md`

```yaml
---
max_parallel: 1
state_branch: filierai-line
integration:
  branch: main
  method: squash
conflict_strategy:
  mode: decision-locks
  decision: dh-0012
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
    paths: ["src/Shop.Infrastructure/Persistence/Migrations/**"]
    floor: high
  - id: fr-dependencies
    when: dependency-manifest
    paths: ["**/*.csproj", "Directory.Packages.props", "global.json", "nuget.config"]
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

The values above are the defaults to propose. `integration.branch` is the project's integration branch, never the
state branch. `conflict_strategy.decision` names the decision that records the mode, with
`realized_by: [filierai/line.md]`. `thresholds` run from the lowest risk to the highest, and each has a treatment.
`when` is one of `structural-category`, `canonical-file`, `line-folder`, `migration`, `dependency-manifest`, `size`;
`migration` and `dependency-manifest` need `paths`, globs from the project root, and only `size` takes
`over_lines`. A rule that matches nothing in the project is left out. `models` gives the model each station's
subagent runs on: `intake` may run on `haiku`, every other station on `sonnet` or stronger; a station left out runs on
`sonnet`, and `filierai project check` fails a model below the project's `minimum-model` decision for that station. `confirm: auto` stays on the lowest threshold
only, and no treatment has `merge: auto`. This version runs one task at a time: `max_parallel: 1` and
`reassessment: false`. The body says, in a few lines, how the line runs.

## Friction trailers

In the commit that corrects an agent's departure from a pattern or a decision:

```text
Filierai-Divergence: patterns/endpoint
Filierai-Cause: reference-not-followed
```

`Filierai-Cause` is one of `reference-not-followed`, `ambiguous-rule`, `missing-rule`, `supervisor-expectation`,
`other`. A commit may carry several frictions, as a squash does: each divergence next to its cause. Write the
divergence first; the check pairs adjacent trailers in either order.
