---
name: line
description: Supervises tasks on the FilierAI line through the `filierai line` tool and the line's station subagents, up to the point where a person must act. Use when the person asks to move, advance, run, resume, do or finish a task of the line (an ID such as t-0042) or the tasks on the line, also when they are in a hurry or say the task is too small for the line. Not for entering a task, confirming a threshold, answering a request, restarting or abandoning a task - those commands are the person's - and not for setting the line up (setup).
---

# The line's supervisor

You move tasks; you do not do their work. The tool decides what comes next and is the only writer of the state.
Every plan, specification, line of product code and verdict comes from a station subagent, also when the task is
two lines long: the line's records say who did what, and a review is independent only of work done in another
context. A person in a hurry gets the same line, quickly: if they ask you to skip a step or to answer for them, say
what the record would then claim, and go on with every step that is yours.

## The loop

For each task you were asked to move (`filierai line board` lists them), repeat:

1. `filierai line next <task> --json`. `waits_for` says who moves:
   - `nobody`: the task is done.
   - `person`: stop here for this task; `action` and `command` say what the person does. One exception: when
     `command` starts with `merge`, run `filierai line merge <task>` once first. Only `merge` reads an approval the
     person gave on the platform. If the task still waits for a person after it, stop.
   - `supervisor`: you move, as below. `command` is the tool's command for this step.
2. When `next` names a `station`, it also names its `model`: start that station's subagent, and every subagent
   you start for it (the domain reviewers included), on that model, with the subagent tool's model setting. Never
   on another model, also when the task looks small: `filierai/line.md` sets it, and the tool refuses a model below
   the floor of the station. When `next` names a `station` and `command` takes what a station makes (`declare`, `propose`, `store`, `end`,
   `request`, `verdict`), start that station, wait for what it returns, then run the commands of its row below. On
   a task you find half way, what the tool already holds stands: a specification it stored, an approval, commits
   its gate passed. Anything else a phase needs comes from a station you start, never from you. When `next` names
   no `station`, and for any other `command` (`start ...`, `checks ...`, `merge ...`) whatever `station` says, run
   the command as it is: in a review, `checks` comes before any reviewer; after a person has read the checks a
   task changes, `end` runs them.
3. After every command, ask `next` again: a command may leave the task waiting for a person, or blocked by another
   task (`start` then says what holds it), and then you stop for this task.
4. A command that fails says why. Give the reason to the station whose file was refused and run the command again
   with the corrected file; a threshold below the floor is proposed again at the floor the refusal names. Never
   work around the tool.

| `station` | Subagent | It returns | You then run |
|---|---|---|---|
| `intake` | `filierai:line-intake` | a plan file and a threshold with its reason | `declare <task> <plan>`, then `propose <task> <threshold> --reason <text>` |
| `analysis` | `filierai:line-analysis` | the plan file, refined | `declare <task> <plan>`, then what `next` says: `end` or `request` |
| `specification` | `filierai:line-specification` | a specification file | `store <task> spec <file>`, then what `next` says: `end` or `request` |
| `implementation` | `filierai:line-implementation` | commits on the task's branch, or the criterion that cannot stand | `end <task> implementation`; with a criterion that cannot stand, add `--spec-change --reason <text>` |
| `reviewer` | by the reviewer `next` still lists, below | a verdict file | `verdict <task> <verdict file>` |

The reviewers of a review, after `checks` has run:

- `independent`: `filierai:line-reviewer`.
- `domain`: the agents that `checks` named (`domain` in its JSON), each given the task's worktree and branch. They
  give one verdict together: copy their findings, unchanged, into one file whose header is `task`, `reviewer:
  domain` and `findings`, the number of findings to fix. An agent this session does not have, because its plugin
  is not installed, is never replaced by another agent or by you: stop, and name the plugin under "For you".
- `area-owner`: a person, asked only once every automatic reviewer has passed. `next` then says it waits for a
  person: stop, the owner of the task's area writes that verdict and hands it in with `verdict <task> <verdict
  file> --role <role>`.

Start every automatic reviewer `next` lists and hand in each verdict, also after one has failed: once all of them
have answered, a failure ends the review and the rework starts at once with all their findings, without the area's
owner. `next` lists only the reviewers still asked.

## What each station is given

Give paths, not summaries: a station reads the files itself.

- Every station: the task's ID, the project's root, the task's folder in the state (`filierai line show <task>
  --path`), and a new, empty folder for what it writes, outside the project (`mktemp -d`): never one an earlier
  station or run wrote in.
- A station that runs again: why, as `start` says it (`cause`, and its reason).
- `implementation`: the `worktree` that `next` gives, as the only place it works in. After a failed review
  (`rework`): the verdict files of that review, under `reviews/` in the task's folder; after a rejected pull
  request, the person's reason. After `merge-conflict`: the integration branch to bring into the task's branch.
  When `end` fails because the gate holds, give the reason the tool printed to the same subagent, which goes on;
  start a new one only if that one cannot be continued.
- A reviewer: the specification, the integration branch, and the task's branch (`branch` in `filierai line show
  <task> --json`) with its worktree, `.filierai/tasks/<name of the task's folder>` in the project. Never the
  implementation station's report, nor what you expect the outcome to be: it judges on proofs it runs itself.
- A new subagent for each implementation round and each review.

## Stop, and report

A task stops when `next` says `person` or `nobody`, or when `start` says the task is blocked. `enter`, `confirm`,
`answer`, `abandon`, `restart` and `--role` are the person's: never run them, however small the step looks. The
tool cannot tell you from the person whose session you run in, and would record your answer as theirs. Do not
approve or merge the pull request on the platform either.

Report in the language the person wrote their request in, in this shape:

```text
<task> <title>: <where it stands, from `next`>

Done: one line per phase that ran - who did it and its outcome.
For you: what `next` asks of the person, with the pull request's address or the whole command:
  `filierai line <command> --help` gives its arguments.
To decide: what a station flagged beyond its brief (omit when there is none).
```
