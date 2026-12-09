---
name: friction
description: Records a friction - a case of an agent departing from a pattern or a decision of the project's filierai/ folder - as two trailers in the correcting commit and a fixed section of the pull request, and shows the person the frictions recorded so far, by entry and cause. Use when a fix corrects code that did not follow a pattern or a decision, when the person says an agent ignored or misread one, or when the person asks which patterns or decisions cause friction. Not for closing a change (close).
---

# Frictions

A friction is a signal for the person, not a revision. Never change a pattern or a decision because of one: show
the signals and let the person decide.

## Record one

1. Name the entry the agent departed from (`patterns/<name>` or `dh-NNNN`) and the cause:
   - `reference-not-followed`: the entry was clear and the code did not follow it;
   - `ambiguous-rule`: the entry can be read two ways;
   - `missing-rule`: no entry covered the case;
   - `supervisor-expectation`: the person expected something no entry says;
   - `other`: say what in the commit body.
2. Add the trailers to the commit that corrects it, as the last paragraph of the message:

   ```text
   Filierai-Divergence: patterns/endpoint
   Filierai-Cause: reference-not-followed
   ```

   A commit that corrects two departures carries two pairs, each divergence followed by its cause.
3. Check the message before committing: `filierai project frictions --message-file <file>`.
4. In the pull request, add or extend this section; it stands on its own when the commits are squashed:

   ```markdown
   ## Divergences from FilierAI

   | Entry | Cause | Commit | Note |
   |---|---|---|---|
   | patterns/endpoint | reference-not-followed | 4f2a9c1 | built the response by hand |
   ```

## Show the signals

Run `filierai project frictions --range <range>` (by default the whole history) and read the
`## Divergences from FilierAI` sections of the merged pull requests in the same period. Show the person each entry
with its count and causes, and the malformed trailers. Suggest which entries to review first, the most frequent and
the `ambiguous-rule` and `missing-rule` ones, and stop there.
