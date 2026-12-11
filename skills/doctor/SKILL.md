---
name: doctor
description: Checks that FilierAI is installed and can work in the current project - Node, the filierai command and its dependency, whether filierai is on the command path of the person's own shell, git and a signed-in gh, the suite's domain plugins with their version and declaration, compatibility with the suite's contract, the plugin's hooks and the project's filierai/ folder - and proposes, for each problem, the command that fixes it, without running it. Use after installing or updating FilierAI or a domain plugin, when a FilierAI skill or command fails in an unexpected way, or when the person asks whether FilierAI is set up correctly. Not for validating a change (close) or the folder's content alone (filierai project check).
---

# Doctor

You report; the person fixes. Never run a fix yourself, and never report a check that did not run as passed.

1. Run `filierai doctor` from the project root. Add `--root <dir>` when the person names another project.
2. If `filierai` itself does not start (command not found, or an error before any report), say so. Report that no
   check ran, and propose the fix for that one case:
   - `node` not found, or `env: node: No such file or directory`: Node is not on the command path; install Node 24
     or later and start Claude Code again;
   - a missing package or module: `npm ci --ignore-scripts` in the plugin's folder.
3. Otherwise show the report as it is. Then list the problems, errors first, each with the command under `fix:`,
   for the person to run.
4. Say whether the run passed. A run with a check not run has not passed, even with no errors: name what kept each
   such check from running.
5. `path` says whether `filierai` runs in the person's own shell, outside Claude Code: Claude Code puts it on the
   command path of its own shell only. When it is missing, a command the person is asked to type in their terminal
   fails; its fix links the command into a folder on their path.
6. A warning is the person's call: an optional domain plugin that is absent, for example, only reduces what the
   setup can propose.
