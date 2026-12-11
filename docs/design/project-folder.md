# The project's `filierai/` folder

Status: **draft**. The formats below are the ones the first release of the setup, close and friction skills reads
and writes; names and values may still change until this document is approved.

The `filierai/` folder, at the root of a project, holds everything FilierAI knows about how the project is built:
its decisions, the canonical references of the patterns it adopted, the answers of the setup interview, which checks
run on a change, and who holds each role. This document defines those formats. The line's own files (`line.md`,
`roles.md` and the state branch) are in [Line formats](line-formats.md); the role map is defined there and shared.

## Conventions

The conventions of the [line formats](line-formats.md#conventions) apply: Markdown with a YAML header, English field
names and values, stable lowercase IDs, unknown fields ignored by readers and kept by writers, people named by role.
In addition:

- Every file has a **budget**, a maximum number of lines for its body. A body over budget is a signal, not an error:
  what does not fit belongs in a skill or an ADR.
- FilierAI's check (`filierai project check`) enforces these formats. A form error fails it.

## Layout

```text
filierai/
  README.md                            index: what FilierAI covers here, phases, plugins read
  roles.md                             role map (see the line formats)
  decisions/dh-NNNN.md                 FilierAI's decisions: checks, markings, owners, tools, minimum model
  patterns/<pattern>.md                canonical references, one per pattern the project adopted
  interviews/<date>-<slug>/<node>.md   one answer per taxonomy node, and per step of the setup's own
  checks.md                            which checks run when a change touches which paths
```

Outside the folder FilierAI writes only its section of `AGENTS.md`, the code owners lines, the CI configuration and
the `pattern_refs` key, in the front matter of the domain plugins' tailoring files (see [Patterns](#patterns)); the
check signals a tailoring file, `.<plugin>/<skill>.md`, whose `pattern_refs` names another folder or sits in the body. Product decisions are not
in the folder: they are ADRs, in the project's decision register.

## References

| Form | Points to |
|---|---|
| `dh-0007` | a decision |
| `patterns/<name>` | a pattern |
| `interviews/<session>/<node>` | an interview answer |
| `<path>` or `<path>:<line>` | a file of the project, from its root; the line must exist |

## Index, `README.md`

```yaml
---
format: "0.1"
taxonomy: "0.6"
languages: {dialogue: it, documentation: en}
plugins:
  - {name: eng-skills, version: 0.10.0, contract: "0.4", status: declared}
  - {name: sec-skills, version: null, contract: null, status: not-installed}
phases:
  - {id: start, status: approved, approved_by: tech-lead, date: 2026-12-08}
  - {id: backend-reference, status: open}
---
```

- `languages`: the language the person talks with FilierAI in (`dialogue`) and the language of the documents the
  setup writes in the project (`documentation`; field names and values stay in English), as the setup's first step settled them. Both are
  required when the field is there; a folder written before the setup asked them has none.
- `plugins` copies what `filierai project plugins` reported when the folder was last written.
- `phases`: `start` (the start of the repository) and `backend-reference` (the reference feature of the backend).
  Each is `open`, `in-review` or `approved`; an approval names the role and the date.
- Body: what FilierAI covers in the project and what it does not, then a table of the artifacts it wrote and the
  decisions or answers each one realizes. The index realizes no decision itself. Budget: 80 lines.

## Decisions, `decisions/dh-NNNN.md`

FilierAI's own decisions about the harness: which checks run, which paths are marked, who owns what, which tools and
which minimum model. They are not the project's architecture decisions.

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
structural_category: null
sources: [interviews/2026-12-08-start/code.layering]
realized_by: [filierai/checks.md]
---
```

- **Structural mark.** `structural: true` marks a decision whose change reshapes the project. It names one of the
  five structural categories of the suite's interface contract in `structural_category`:
  `transaction-boundaries`, `consistency-ordering`, `public-contracts`, `data-schema`, `security-authorization`.
  With `structural: false`, `structural_category` is `null`.
- `status`: `proposed` is a choice made by someone who does not own the area, applied but flagged until the owner
  confirms; `open` is a node not reached, or a decision in conflict with another.
- The file name is the `id`, and `structural` is a boolean, never a string.
- `sources` is required, and lists only interview answers: a decision comes from what the person answered, never
  from a file the setup generated from it. A decision taken in one of the setup's own steps cites that step's
  answer (see [Interview answers](#interview-answers-interviewsdate-slugnodemd)). Only an `open` candidate, written
  when a change is closed, cites the changed paths that raised it, until its owner answers.
- `realized_by` is required once the decision is confirmed, except for a `tool` decision that no file of the
  project applies yet, which has none. It never names `filierai/README.md`: the index lists artifacts and realizes
  nothing.
- A `minimum-model` decision names, in `model`, the weakest model a station of the line may run on, and in `role`
  the station (`intake`, `analysis`, `specification`, `implementation`, `reviewer`; `implementation` when absent).
  The `models` of `line.md` realize it, and the check fails a station's model below it.
- Body: the decision in two or three sentences, and its reason. Budget: 15 lines.

## Patterns, `patterns/<pattern>.md`

One file per pattern the project adopted. It names the canonical file to imitate and the test that verifies it.

```yaml
---
pattern: endpoint
rules: [CA-A1]
reference: src/Api/Instruments/InstrumentsEndpoints.cs:14
commit: 4f2a9c1
area: backend
status: confirmed        # proposed | confirmed | retired
adr: [docs/adr/0002-minimal-api-endpoints.md]
verification: [tests/Architecture/LayerTests.cs:9]
owner: tech-lead
applies_to: HTTP endpoints of the API
not_applies_to: health checks
last_reviewed: 2026-12-08
---
```

- **The same file as the domain plugin's.** The first fields, `pattern`, `rules`, `reference`, `commit` and
  `variant`, are the code reference of the suite's interface contract (contract 0.4, C3). The file name is the
  pattern's ID, the ID of the domain plugin's pattern card. `variant` is the tailoring value of the rule's variant
  and is left out when the rule has none. The domain plugins read only those fields and keep the others, so one file
  serves both: setup sets the `pattern_refs` key of each domain plugin's tailoring to `filierai/patterns`.
- **Canonical files.** `reference` (`path:line`, from the project root, read at `commit`) and every entry of
  `verification` are the pattern's canonical files. The code owners lines that protect them are generated from the
  pattern and the role map.
- `verification` is a list, even with one entry, and is required once the pattern is confirmed. A `proposed` pattern whose code does not exist yet
  leaves out `reference` and `commit`; it never points them at unrelated code.
- `commit` must be in the history of the integration branch: the check fails on a commit that is not in the history
  of HEAD, as happens to a branch commit after a squash merge.
- When the file at `reference` changed after `commit`, the check reports that the line may have moved.
- Body: three sections, `## When`, `## When not`, `## Notes`. Budget: 20 lines.

## Interview answers, `interviews/<date>-<slug>/<node>.md`

One file per node of the suite taxonomy that the setup interview reached.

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
decision: null           # the dh- decision this answer produced
adr: null                # the ADR that records it, when it is a product decision
date: 2026-12-08
---
```

- The setup's own steps, outside the taxonomy, are recorded the same way under a `node` of their own:
  `setup.languages`, `setup.roles` (the person's role, areas and handle, and where the setup works),
  `setup.models` and `setup.line`. Coverage does not list them.
- `reason` is required for `skipped` and `open`.
- A skipped first-level node skips its whole branch, and reads as the answer `none` in the `skip_if` conditions of
  other nodes. A first-level node that applies needs no file of its own.
- A later session replaces an earlier answer to the same node.
- An answer on a node the taxonomy has retired reads as one to the node that replaces it, unless that node has an
  answer of its own or the answer is a skip; `filierai project check` signals it, and the setup moves the file.
- Body: the recommendation with its pros and cons, and the person's comment. Budget: 25 lines.

## Checks map, `checks.md`

Which checks run when a change touches which paths, and which paths belong to a structural category.

```yaml
---
checks:
  - id: c-build-test
    when_touching: ["src/**", "tests/**"]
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

- `checks` and `structural` are lists, and every `when_touching` is a list of globs from the project root, with
  forward slashes, without `./`, `..`, a leading slash or an empty segment.
- The globs follow the line's rules: `*` and `?` stay within a name, `**` as a whole name spans folders, `[...]` is a
  set of characters and `{a,b}` a choice. Case counts, a wildcard also matches a name that starts with a dot, and a
  path always matches the glob written exactly as it is. The match is the same on every system.
- `runs` is one command run from the project root, or `reviewer: <agent>` for an inferential check.
- `structural` lists, for each structural category the project has, the paths that belong to it. A change to those
  paths with no confirmed structural decision of that category gets a candidate decision when the change is closed.
- An agent may add checks to a change, never remove them.

## Friction trailers

A friction is an agent's departure from a pattern or a decision. It is recorded in the commit that corrects it:

```text
Filierai-Divergence: patterns/endpoint
Filierai-Cause: reference-not-followed
```

`Filierai-Divergence` is a reference to a pattern or a decision. `Filierai-Cause` is one of `reference-not-followed`,
`ambiguous-rule`, `missing-rule`, `supervisor-expectation`, `other`.

A commit may carry several frictions, as the squash of a task's commits does: each `Filierai-Divergence` stands next
to its `Filierai-Cause`. Write the divergence first; the check pairs adjacent trailers in either order, and ignores
other trailers between pairs. A divergence or a cause without its pair makes the whole commit malformed,
and none of its frictions is counted.

## Where the formats are kept

This document is the design. The setup skill carries the same formats in `skills/setup/references/formats.md`, for
the agents that write the folder, and `project/formats.mjs` holds the values the check enforces. A change to a
format changes all three in the same pull request.
