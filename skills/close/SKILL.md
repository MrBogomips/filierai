---
name: close
description: Closes a change on a project set up with FilierAI - validates the filierai/ folder, runs the checks its checks map selects for the diff, starts the selected reviewers in their own context, turns uncovered structural changes into candidate decisions, and writes the closure report with every deviation for the person. Use when a change, task or pull request is finished and before it is merged, or when the person asks to close, verify or check a change against the project's decisions. Not for setting up the project (setup).
---

# Close a change

You report; the person decides. Do not fix a deviation silently, do not drop a selected check, and never report a
check that did not run as passed. You may add checks to the change, never remove them.

1. **Base.** Use the base the person names, or the project's integration branch. When the `filierai/` folder is not
   on the integration branch yet, because the setup and the change share a branch, use the commit just before the
   change instead: the checks map must exist at the base.
2. **Folder.** Run `filierai project check`. Its errors are deviations of the change.
3. **Checks.** Run `filierai project checks --base <base> --run --json`. Keep each result as reported: `passed`,
   `failed` or `not-run`. The command reads the checks map at the base: a check the change rewrote or removed runs
   in the base's version and is a deviation; a check the change added is `not-run` until the person has read its
   command and agrees to run it.
4. **Reviewers.** For each reviewer the command lists, start that agent read-only, in its own context. Give it the
   changed paths, the decisions the check names, the project's ADR folder and the plugin's tailoring file. Do not
   give it your own judgement of the change. Keep its findings as it reports them.
5. **Structural changes.** For each structural category the change touches with no decision covering it, write a
   candidate decision in `filierai/decisions/`: `status: open`, `structural: true`, its category, the changed paths
   in `sources`, and `decided_by` the owner of the area. Tell the person. When the owner decides it, its `sources`
   become the answer they gave, as the setup records it.
6. **Report.** Fill [the closure report](assets/closure-report.md): every check with its outcome, the reviewers'
   findings, the candidates, what did not run and why. Put it in the pull request's description, or show it to the
   person when there is none. The verdict is `passed` only when every check passed and no finding of severity
   `high` stays without a decision of the person.
7. **Deviations.** Ask the person about each deviation: fix it, or record why it stays. When a fix corrects an
   agent's departure from a pattern or a decision, record it with the `friction` skill.
