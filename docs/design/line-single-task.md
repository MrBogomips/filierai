# The line with one task at a time

Status: **draft**. Command names, paths and file layout are proposals until this document is approved.

The [line formats](line-formats.md) say what the line reads and writes. This document says how the first version
of the line works: every part is there (intake, thresholds, treatments, chain, gates, merge queue, events, board),
and one task at a time is in implementation or review (`max_parallel: 1`). Running tasks in parallel comes later
and builds on the same parts.

It uses the terms of the line formats without defining them again.

## What this version does, and what it leaves out

| In | Out, for a later version |
|----|--------------------------|
| A person enters tasks; each goes through intake and gets a threshold, confirmed by a person or by the tool as the configuration says | Several tasks in implementation or review at once |
| The chain of the threshold's treatment, with reworks up to the limit | Locks between tasks: with one task at a time there is nothing to lock |
| The two gates, as hooks and as checks of the tool | Reassessment proposed by an agent's judgment (`reassessment: true`) |
| A merge queue of one task | Divergences that suspend a part of a task |
| The events and the header, on the state branch | Divergences, which suspend a task or a part of it (`suspended`, `resumed`) |
| A text board on the command line | The web view |
| Both values of `conflict_strategy.mode`: here they differ only in what follows an undeclared diff within the threshold | Hosting platforms other than GitHub |

The formats already describe most of what is left out. This version rejects a configuration that asks for it
(`max_parallel` above 1, `reassessment: true`) with a message that says so, rather than accept it and ignore it.

A raise of the threshold after an undeclared diff or a change of the declarations is in: it comes from a rule, not
from a judgment.

## Parts

| Part | What it is | What it does |
|------|-----------|--------------|
| Tool | A command, `filierai line`, shipped in the plugin's `bin/` folder | The only writer of the state. It validates, records events, rebuilds headers, runs the gates and the merge queue, prints the board. It takes no decision that needs judgment. |
| Supervisor | A skill of the plugin | Moves tasks: asks the tool what comes next, starts the station, hands the result to the tool. It writes no product code and no state. |
| Stations | Subagents of the plugin: intake, analysis, specification, implementation, reviewer | Each does the work of one phase in its own context and returns a result to the supervisor. |
| Hooks | Command hooks in the plugin's `hooks/hooks.json` | Give a session the gate's answer at once. They call the tool; they hold no logic of their own. |
| State worktree | A worktree of the state branch, kept by the tool | Where the tool commits, and where everything else reads the state from. |

Proposed layout in the plugin:

```text
bin/filierai                 entry point of the tool
line/                        the tool's modules and their tests
skills/line/SKILL.md         the supervisor
agents/line-intake.md        one file per station
agents/line-analysis.md
agents/line-specification.md
agents/line-implementation.md
agents/line-reviewer.md
hooks/hooks.json             the gates as command hooks
package.json                 the tool's one dependency, pinned
package-lock.json
```

The tool is written in Node, like the repository's checks. It needs a YAML parser, which Node does not have:
people write `line.md`, `roles.md`, the plan and the specification by hand, so a reduced parser of our own would
misread valid files. The tool therefore depends on one package, `yaml`, pinned to an exact version with a lock
file. Claude Code's documentation says that it installs a plugin's registry dependencies, pinned to exact versions
with a lock file, when it copies the plugin from a marketplace into its cache; a plugin loaded from a local
folder gets no such install and needs `npm ci` first. Until this is checked on an installation of the first
release from the marketplace, it is a documented behaviour and not a verified one: without the package, every
command of the tool stops at once and says which package is missing. The repository's checks under `scripts/`
stay free of dependencies.

## The tool

Every command names the task it acts on, validates the request against the event log and the configuration, and
either records events or fails with a message that says what is missing. A command never records half of its
events.

| Command | Called by | Records |
|---------|-----------|---------|
| `init <integration branch>` | a person, once per checkout | Nothing. Creates the state branch if the project has none and the state worktree, notes the integration branch in the checkout's git configuration, validates `line.md` and `roles.md`. |
| `enter --title --source --category [--depends-on <task>]` | a person | `task-entered`. Gives the task the next free ID and creates its folder, named with the ID and a slug of the title. |
| `declare <task> <plan file>` | supervisor, for the intake station or a later one | Stores `plan.md`; `declared`, under the station of the phase that is running, or the intake station before the chain starts. Once the chain has started, with a floor above the threshold: `reassessment-proposed`. |
| `propose <task> <threshold> [--reason]` | supervisor, for the intake station | `threshold-proposed`, with the floor the tool computes; the reason is required above the floor. With `confirm: auto`: also `threshold-confirmed` and `chain-changed`. |
| `confirm <task> [<threshold>] [--reason]` | a person | `threshold-confirmed`, `chain-changed`. Another threshold than the proposed one needs its reason. |
| `next <task>` | supervisor | Nothing. Says what the task needs now: a station to start, an answer from a person, or nothing because it is blocked, escalated or done. |
| `start <task> [<phase>]` | supervisor | `phase-started`, with the phase, the cause and the round the tool derives from the log; a phase that is named must be that one. When `implementation` starts it makes sure the task has its branch and its worktree, and says where; run on a task in `implementation` whose worktree is gone, it puts the worktree back and records nothing. Before it, `unblocked` when a hold has ended. Or `blocked`, when a dependency, a missing decision or the capacity holds the task; a task that is still held by the same thing records nothing. |
| `store <task> spec <file>` | supervisor, for the specification station | Stores `spec.md` after validating the criteria, as a commit with no event, while the task is in `specification`. The phase does not end without it. |
| `hook <name>` | the plugin's hooks | For `subagent-stop`: `gate-checked` under the actor `hook`. For `state-guard`: nothing. |
| `gate <task> implementation-exit [--hook]` | hook, or the supervisor | `gate-checked`, under the actor `tool`, or `hook` with `--hook`. It fails when the gate holds. |
| `end <task> <phase>` | supervisor | `phase-ended`. For `implementation` it first runs the gate; a hold is recorded and the command fails with the phase still open. Checks of the map that the task changed and that no person has read are not run: `approval-requested` with `subject: checks`, and the phase stays open. When the gate passes it compares the diff with the threshold and the declarations: a diff beyond them is recorded with `undeclared-diff` and `reassessment-proposed`, or `approval-requested` for the declarations, and the phase stays open until the person answers. With `--spec-change`, `implementation` ends `failed` and `specification` is next. After a failure past a limit: `escalated`. |
| `checks <task>` | supervisor | Runs the checks the map selects for the diff, in the task's worktree; the `review-verdict` of the `checks` reviewer. Where the treatment has `domain` reviewers and the map selects none for the diff, their verdict too, `passed`; otherwise it names the domain reviewers to start. When these are the last automatic verdicts and one failed, or the last verdicts, the end of the phase, as `verdict` does. |
| `verdict <task> <verdict file> [--role]` | supervisor, for a reviewer; a person, for `area-owner`, under the role that owns the task's area | Stores the verdict file and the evidence; `review-verdict`. When the last automatic reviewer has answered and one failed, or when the last reviewer has answered: `phase-ended`, and `escalated` when a failure is past `max_reworks`. The `area-owner` verdict is refused until every automatic reviewer has passed. |
| `request <task> phase` | supervisor | `approval-requested` for the running phase. |
| `answer <task> <subject> --approve\|--reject [--reason]` | a person | For `checks`, the checks a task changes in the map: `approval`, and the phase stays open for the gate to run them; a rejection also ends `implementation` `failed`, as a rework. For `phase`: `approval`; a rejection, which gives its reason, also ends the phase `failed`, and escalates the task when it is past `max_reworks`. For `raise`, a proposed raise: `threshold-reassessed`; when approved, `chain-changed`, and `phase-ended` with the outcome `skipped` for each phase the new chain adds before the current one. For `pull-request`, in the `merge` phase: `approval`; a rejection also ends the phase `failed`. For `declarations`, what a diff touches beyond them: `approval`. An answer about a diff beyond the task, `declarations` or the `raise` it asked for, also ends `implementation`: when approved, `declared` with what the diff touches added and `phase-ended` with `passed`; when rejected, `failed`, and `escalated` when the task has had the reworks its treatment allows. |
| `merge <task>` | supervisor, after `start` of the `merge` phase; run again until the task leaves the phase | The merge queue, below: `approval-requested` and `approval` where the treatment asks for a pull request; `merge-queued`, `gate-checked`; then `merged`, `phase-ended` and `closed`, or `merge-conflict`, `phase-ended` and, at the second conflict, `escalated`. |
| `abandon <task> --reason` | a person | `abandoned`. The folder moves to the archive. |
| `restart <task> <phase> --reason [--new-round]` | a person, on an escalated task | `phase-started` with `cause: person`, in the current round or in a new one. |
| `board`, `show <task>` | anyone | Nothing. |
| `check` | anyone, and the project's FilierAI check | Nothing. Validates the configuration, the role map and every task's log and header. |
| `rebuild <task>` | a person | Rewrites the header from the log, as one commit. |

Rules that hold for every command:

- **Order.** The tool refuses an event the log does not allow: a phase that is not the next of the chain, a
  verdict outside `review`, a merge without the gate. The rules are those of the line formats.
- **Who answers.** `enter`, `confirm`, `answer`, `abandon` and `restart` are a person's, and so is the `area-owner`
  verdict. The person passes the role they
  act under with `--role`; the tool checks, through the role map, that the account signed in to the hosting
  platform holds it. The tool does not look into teams: a role that only a team holds is given to nobody, and
  the refusal says so.
  A limit: the tool cannot tell a person from an agent that runs the command in that person's session, and
  records both under the person's role. The supervisor's instructions forbid it; nothing enforces it.
- **Configuration.** The tool reads `line.md` and `roles.md` from the integration branch that `init` noted, not
  from the files of whatever branch is checked out. It fails if `integration.branch` in `line.md` names another
  branch. A task keeps the chain it got when its threshold was confirmed; a later change
  of the configuration applies to the tasks confirmed after it.
- **Sources of the floor rules.** The floor rules need the checks map, the patterns and the decision register,
  which the tool reads from the project's `filierai/` folder as the integration branch has it, with the list of
  that branch's files. A missing folder or checks map, or a file of the folder that cannot be read, is an error:
  the tool never computes a floor from the rules it happened to be able to match. A plan that declares a decision
  or a pattern the folder does not have is refused.
- **Declarations that change before the chain starts.** A new `declare` after a proposal makes the proposal
  stale, confirmed or not, when the declarations are not the same: the supervisor runs `propose` again. The
  confirmation follows as the first time, except that the tool confirms nothing for a task whose threshold a
  person has confirmed once.
- **Arguments.** Everything after a lone `--` is an argument, whatever it looks like: a file whose name starts
  with a hyphen is passed that way.
- **Frictions in a squash.** A squash keeps one commit message. When the commits of a task carry friction trailers
(`Filierai-Divergence`, `Filierai-Cause`), `merge` gives the platform the body of the squash's commit: those
trailers, oldest first. Without frictions the platform writes the message its own way.

**Help.** `--help` after a command's name prints the command's arguments and runs nothing.
- **Output.** Every command prints a result for a person by default, and the same result as JSON with `--json`,
  which is what the supervisor and the hooks read.

## The path of a task

```mermaid
stateDiagram-v2
    [*] --> Intake: enter
    Intake --> Intake: waiting for a person to confirm
    Intake --> Chain: threshold confirmed
    state Chain {
        [*] --> Analysis
        Analysis --> Specification
        Specification --> Specification: approval rejected
        Specification --> Implementation
        Implementation --> Implementation: gate holds
        Implementation --> Specification: a criterion must change
        Implementation --> Review: gate passed, diff within the threshold
        Review --> Implementation: failed, new round
        Review --> HumanReview: passed
        HumanReview --> Implementation: rejected, new round
        HumanReview --> Merge
        Merge --> Implementation: conflict, new round
        Merge --> [*]: merged
    }
    Chain --> Escalated: a limit is reached
    Escalated --> Chain: a person restarts
    Chain --> [*]: closed
    Escalated --> [*]: abandoned
```

The diagram shows the longest chain. A treatment may leave out `analysis` and `human-review`; the loops are the
same.

1. **Enter.** A person runs `enter` with a title, a source and an area. Several tasks may be entered and wait.
2. **Intake.** The supervisor starts the intake station, which reads the source, drafts the plan with its
   declarations and proposes a threshold. The supervisor hands both to the tool (`declare`, `propose`).
3. **Confirmation.** With `confirm: auto` for the proposed threshold the tool confirms and the task goes on. With
   `confirm: person` the task waits: the board shows it, and a person runs `confirm`.
4. **Phases before implementation.** For each phase, the supervisor runs `start`, starts the station, stores what
   it produced and runs `end`. Where the treatment lists the phase in `approvals`, it runs `request` and the task
   waits for the person's `answer`.
5. **Implementation.** `start` creates the task's branch, `task/` and the folder name, from the integration
   branch, and a worktree for it under `.filierai/tasks/` in the main checkout, in round 1; later rounds reuse
   both. The branch tracks no remote branch. The supervisor starts a new implementation subagent for each round, pointed
   at that worktree, with the specification and, from round 2, the findings of the failed review. When the
   subagent stops, the gate runs. `end` records the outcome. If the station reports that a criterion cannot
   stand as written, the supervisor ends the phase with `--spec-change` and the chain goes on from `specification`
   in a new round.
6. **Review.** The tool gives the verdict of the `checks` reviewer itself. The supervisor starts a new reviewer
   subagent for `independent`, which gets the specification and the diff and never the implementation's report.
   It runs or collects each proof and returns one verdict per criterion with its evidence. The `domain` reviewers
   are those the checks map selects for the diff; when it selects none, the tool records that verdict as `passed`
   with the reason. A failed review starts a new round, up to `max_reworks`.
7. **Review by a person**, where the chain has it: the supervisor starts the phase and runs `request`; the
   person reads the pull request and answers through the tool. The phase never ends without that answer,
   whatever the treatment's `approvals` list. A rejection is a rework.
8. **Merge.** The merge queue, below. When the change is on the integration branch the task is closed and its
   folder archived.

With `max_parallel: 1`, a task whose next phase is `implementation` while another task holds the place gets a
`blocked` event with `cause: capacity`. A task holds the place from its first `implementation` until its `review`
has passed, reworks and a specification written again included, or until it leaves the line; where the chain has
no `review`, until its `implementation` has passed. A task that goes back to `implementation` after its review,
from a rejected review by a person or a merge conflict, holds it again. Tasks in intake, in the phases
before their first implementation, or in the merge queue do not count.

After a failure the tool derives where the task goes: a failed `review` or `human-review` is a rework; a failed
`merge` goes back to `implementation` as a merge conflict; a phase whose approval was rejected starts again in
the same round; an `implementation` that failed after a person rejected what it asked is a rework, and one the
supervisor ended with `--spec-change` goes back to `specification`.

A task that is escalated, or waits for a person's answer, starts nothing and records no hold. A task that depends
on an abandoned task does not start: a person abandons it too, or enters it again without that dependency.

## Gates and hooks

Both gates are checks of the tool, and the tool's check is the one that counts. The hooks only bring the answer
to a session sooner.

**`implementation-exit`.** The tool checks, in the task's worktree: no uncommitted work, untracked files
included; no path under `filierai/work/` in the diff; the project's FilierAI check green, which is
`filierai project check` and `filierai project checks --run` against the integration branch. The diff is the one
from the point where the task's branch left the integration branch: what moved there since is not the task's.
The checks run before the tool locks the state, and the event is recorded only if neither the task nor its
worktree has moved meanwhile: the event names the commit that was checked. A project check that does not end in
thirty minutes, for all its commands together, holds the gate.

A task that adds, changes or removes a check of the checks map does not run its checks here until a person has
read them. Before any check runs, the tool compares the task's checks map with the one of the integration branch.
When they differ in their checks and no person has approved this map, `end` asks a person, with
`approval-requested` and `subject: checks`, and prints each check the task added, rewrote or removed. This is not
a hold: the implementation station cannot answer for it, so the hook lets it stop. An approval names the map by
the Git object IDs of the file in the task and at its base, since the person read the differences between the two; a
comparison that cannot be made holds. The next `end` runs the gate again, and the project's checks take that map as the
task wrote it, with `filierai project checks --approved <map>`, in the review and the merge queue too. A rejection
is a rework.

When the gate passes, `end` matches the floor rules against the diff and compares it with the declarations. A
diff touches beyond them: a changed file that no declared path covers; a pattern in force whose canonical file
it changes; a decision whose file in the register it changes. While the person's answer is pending the gate
does not run. An approval ends the phase only if the branch is still at the commit the gate passed, with nothing
uncommitted; otherwise the person rejects, or the branch goes back to that commit.

- As a hook: a `SubagentStop` command hook, matched on the implementation station, runs the gate when the
  subagent is about to stop. If the gate holds, the hook blocks the stop and gives the reason, and the subagent goes on.
  The tool counts the attempts in the log, those of the hook and its own together, from the start of the
  implementation; after `max_holds` holds the hook lets the stop through.
- As a check: `end` runs the gate again, whatever the hook did. A hold is recorded and `end` fails without
  ending the phase: the supervisor gives the reason to the implementation subagent, which goes on. The hold past
  `max_holds` ends the phase `failed` and escalates the task with `limit: max-holds`; an implementation a person
  restarts counts from one again.
- With one task at a time, the hook finds the task without being told: it is the only one whose `implementation`
  is active. Parallel tasks will need the subagent to be tied to its task.

**`merge-queue`.** The tool checks that the project's FilierAI check is green on the task's branch merged with the
integration branch as it is now. It has no hook: no session is waiting on it.

**Guard on the state.** A `PreToolUse` command hook refuses an edit of a file in the state worktree and tells the
agent to call the tool. It is a courtesy to the agent, not the protection: `check` finds a log that was edited by
hand, because the header no longer matches it or the sequence is broken.

**The hooks file.** `hooks/hooks.json` holds every hook of the plugin, one entry per hook. Each calls the tool
through the plugin's own folder, `"${CLAUDE_PLUGIN_ROOT}/bin/filierai" line hook <name>`, and gets the hook's
input on standard input. JSON takes no comments, so each entry is described here; an entry added to the file is
added to this table.

| Event | Matcher | Hook | What it is for | Time limit |
|---|---|---|---|---|
| `SubagentStop` | `^filierai:line-implementation$`, the implementation station only | `subagent-stop` | Runs the `implementation-exit` gate and keeps the station at work while it holds. | 1900 s: longer than the gate lets the project's checks run |
| `PreToolUse` | `Edit\|Write\|MultiEdit\|NotebookEdit` | `state-guard` | Refuses an edit of a file in the state worktree. | 10 s |

A hook runs in every session of every project that has the plugin. So `hook` never fails and never stops a
session it does not know about: where there is no line, where no task or more than one is in `implementation`,
where the task waits for a person, where the state is locked or the input cannot be read, it prints nothing and
the session goes on. Only a gate that holds, and an edit of the state, get an answer. The same holds when the
tool's dependency is not installed.

Provisional:

- Whether the agent runtime limits how many times in a row a hook may hold a subagent is not documented. Keep
  `max_holds` low; the tool's own count is what ends the round.
- Hooks may be switched off by an organization's policy. The line then works the same, one step slower: the
  implementation subagent learns of a red check from the supervisor's next round instead of at once.

## The state branch

- **Creation.** `init` creates the state branch as a branch with no parent, with an empty `filierai/work/` (git
  keeps the folder through a `.gitkeep` file), and a worktree for it at `.filierai/line/` in the main checkout. It
  adds that path to the checkout's local exclude file, so that it never shows up in a diff or a commit of the
  project. Where the remote already has a state branch, `init` takes that one; when the remote cannot be reached
  it creates none, because a second state branch would share no history with the first. It refuses a missing or
  invalid `line.md` or `roles.md` before it creates anything. Running it again changes nothing, and puts back a
  state worktree whose folder was deleted.
- **Remote.** The state goes to the remote the integration branch tracks, or to `origin`. The tool reads `line.md`
  and `roles.md` from the remote's copy of the integration branch as the checkout last fetched it, and from the
  local branch where there is no remote copy.
- **Writing.** For each change of state the tool takes a lock, brings the state worktree up to date, writes,
  commits and pushes. The commit message names the task and the events:
  `t-0042 phase-started implementation round 2 (seq 24)`, or
  `t-0042 threshold-confirmed, chain-changed (seq 4-5)` when one call records several.
- **Hooks of the project.** None of the project's git hooks runs for the tool's commits and pushes of the state:
  they are for the project's code.
- **Lock.** The lock is a file in the repository's git folder that names the process that holds it. A second
  command that finds it fails and asks to be run again; the lock of a process that is gone is taken over.
- **One writer.** The line has one writer at a time. If the remote state branch has commits the local one lacks,
  the tool fast-forwards before writing. If the two have diverged, it stops and says so: it never merges or
  forces the state.
- **Push.** A push that fails does not undo the event: the commit stays, the tool warns, and the next command
  pushes again. A remote that cannot be reached when the tool brings the state up to date is a warning too. A
  project with no remote works locally.
- **Interrupted write.** A state worktree with uncommitted changes means a write was interrupted before its
  commit. The tool discards the changes, says so, and goes on with the command: an event exists only as a commit.
  A command that is refused halfway leaves nothing behind either.
- **Archive.** The call that records `closed` or `abandoned` moves the task's folder to `work/archive/` in the
  same commit.
- **Reading.** Stations and people read task files from the state worktree. `show --path <task>` prints the
  folder.

## The merge queue

One task at a time goes through it. The hosting platform is GitHub, through its command-line client.

1. When an implementation passes, the tool pushes the task's branch and, the first time, opens a draft pull
   request to the integration branch. Reviewers and people read the change there. The project's git hooks run
   for this push, in the task's worktree, as for any push of the project's code. The branch on the remote is
   the line's: the push replaces what is there, so a rework may rebase the branch. A pull request that was
   merged or closed at another commit is left aside, and the task gets a new one. A push or a platform that fails here is a note: `merge`
   publishes again, and there a failure stops the command.
2. `merge` starts the phase. With `merge: pull-request` or `pull-request-codeowners` the tool marks the pull
   request ready, records the `approval-requested` event, and the task waits. The approval comes in one of two
   ways, and the tool records the `approval` event with the role of who gave it: an approving review of the pull
   request, which the tool reads from the platform, or `answer <task> pull-request` from a person who holds a
   role. The second is what a project with one maintainer uses, since the platform does not let the author of a
   pull request approve it. With `pull-request-codeowners` the tool also waits for the reviews the code owners
   file requires, and `answer` alone is not enough: the platform must report its required reviews as given,
   which it does only where the integration branch is protected with required reviews of the code owners.
   An approving review counts when it is the account's last review, it is on the commit the implementation
   ended on, and the account holds a role. A person who rejects with `answer` ends the phase `failed`, and the task goes back to `implementation`
   as a rework, which counts against `max_reworks`.

   Everything in this phase is about that one commit: the branch is pushed at it, the pull request must show
   it, and the task's worktree must hold it and nothing else.
3. The tool records `merge-queued`, fetches the integration branch, merges it into a copy of the task's
   branch, in a worktree of its own under `.filierai/merge/`, and runs the gate on the result: the project's
   checks, as at the end of the implementation. The copy is a fresh checkout, as on a build server: checks that
   need installed dependencies install them. Only one task is in the queue at a time: `merge` of another is
   refused until the first has left the phase.
4. If the gate passes, the tool fetches the integration branch again. If it moved while the checks ran, the
   tool checks again, up to three times. Then it has the platform merge the pull request with the configured
   method, only if the pull request is still at the commit the implementation ended on. It records `merged`
   with the commit on the integration branch, ends the phase `passed` and closes the task with its `closure.md`,
   all in one commit of the state. It removes the task's worktree and local branch; the pull request's merge
   removes the remote branch where the repository is set to do so.
5. If the branches conflict, or the merged code fails its checks, the tool records `merge-conflict`, the phase
   ends `failed` and the task goes back to `implementation` in a new round. A second time escalates it. The
   pull request stays open for the next round.

`merge` is run again after anything that stops it, and goes on from what the log and the platform show:

- A merge that the platform made and the tool did not record, because the command was interrupted, is recorded
  at the next run, with no new checks. The tool knows it by the commit it was merged onto: the one the last
  gate that passed had checked.
- Any other merge of the pull request on the platform, by a person or by the platform's own queue, was not
  checked before it happened. The tool runs the checks on the integration branch as it is, for everything
  that came in since the task's branch left it. When they pass it records the merge and closes the task; when
  they fail the task waits in the phase until the integration branch is fixed, or a person abandons it.
- A pull request that was closed without a merge gets a new one.
- A worktree that holds uncommitted work when the task closes stays, with its branch, and the command says
  so. `merge` on a closed task removes what the task left in the checkout.

The tool asks the platform for an immediate merge. A repository whose integration branch has a merge queue of
its own, or required checks that are still running, merges later or not at all: `merge` then says that the
pull request is not merged yet, and is run again.

With `merge: auto`, step 2 has no request and no wait.

## The board

`board` prints the tasks on the line, grouped by where they are, from the logs in the state worktree. A task
is where its running phase is, or where the phase it starts next is; before its threshold is confirmed it is in
the intake. The groups closest to the integration branch come first. The tasks that were closed or abandoned
today come last. The third column says what the status is about: the round, what a waiting task waits for, what
blocks a blocked one, the limit an escalated one passed.

```text
$ filierai line board
line state 3f2a9c1 · integration branch dev · 1 task at a time

IMPLEMENTATION
  t-0042  high      active   round 2             Cancel an order twice without an error
  t-0043  medium    blocked  capacity            Export orders as CSV

INTAKE
  t-0044  (medium)  waiting  threshold proposed  Rename the order status labels

CLOSED TODAY
  t-0041  low       closed   round 1             Fix the typo in the invoice footer
```

A task on the line whose log cannot be read is listed at the end, under `NOT READABLE`, with the reason, and
the others are shown. `check` reports the unreadable logs of the archive. An escalated task stays in the group
of the phase it stopped in.

`show` prints one task: its steps with the state of each, the threshold with who confirmed it, the phases
that failed with the reason, and what the task needs now. `show --path` prints only the task's folder in the
state worktree.

```text
$ filierai line show t-0042
t-0042  Cancel an order twice without an error  ·  github#128 · orders
status     active
threshold  high (floor high: fr-canonical, fr-dependencies) · confirmed by orders-owner, 7 Dec 10:12

  analysis        passed
  specification   passed   approved by orders-owner
  implementation  active   round 2
  review          pending
  human-review    pending
  merge           pending

round 1  review failed: criterion ac-2 has no passing proof (independent)

next  supervisor: the implementation station works, then the phase ends (end t-0042 implementation)
```

With `--json` both print the same content as data. Both commands only read. The web view of a later version reads the same files.

## How it is tested

- **Pure rules, as unit tests.** The header as a function of the event log; the status table; the floor rules
  against declarations and against a diff; the validation of each format; which events the log allows next.
  The examples of the line formats are test fixtures, so the document and the tool cannot drift apart unnoticed.
- **State branch, on temporary repositories.** One commit per event; fast-forward, divergence and failed push
  against a local bare remote; an interrupted write.
- **Gates.** With a stand-in for the project's check that passes or fails on demand: holds up to the limit, the
  escalation, the hook's output for the agent runtime.
- **Merge queue.** The hosting platform sits behind one small module, replaced in tests by a local one: the
  conflict, the second conflict, the gate on the merged code.
- **Whole path.** A scripted run, without agents, of the three tasks below and of the paths they do not take (an
  undeclared diff, each escalation, a merge conflict, a changed criterion), that compares the resulting logs with
  the expected ones.

No test needs the network or a model.

## What shows that it works

On a reference project, three tasks go through the line, each with the treatment of its threshold:

| Task | Threshold | Shows |
|------|-----------|-------|
| A change of a few lines, away from canonical files | `low` | Automatic confirmation; the short chain; no person before the pull request |
| A change that touches a dependency manifest | `medium` | The floor rule; confirmation by a person; analysis; the domain reviewer slot |
| A change to a canonical file | `high` | Approval of the specification; a failed review and a rework; review by a person |

For each, the event log alone must be enough to tell what happened, and `check` must pass at every step. The
three tasks are the least that must work with real agents; the undeclared diff, the escalations and the merge
conflict are shown by the scripted run of the tests.

## What this design depends on

- **The `filierai/` folder of the project.** The tool reads the checks map, the patterns and the decision register
  that the setup of FilierAI writes, and calls the project's FilierAI check. Their final names and paths come from
  the setup and from the suite's contract; the tool reads them through one module, so a rename touches one place.
- **The agent runtime.** Executables in a plugin's `bin/` folder on the command path, command hooks on
  `SubagentStop` and `PreToolUse` with a matcher on the subagent, and the installation of pinned dependencies are
  documented behaviours of Claude Code. Each gets a check on a real installation before the line relies on it.
- **GitHub.** Draft pull requests, review state and merge through the command-line client.
