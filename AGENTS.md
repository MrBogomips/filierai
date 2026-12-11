# filierai

FilierAI is a Claude Code plugin that designs and maintains the engineering harness of a software project. It builds
on domain plugins: eng-skills is a required dependency; the others are used when installed. Domain plugins never
depend on FilierAI.

This file holds the rules for every agent working in this repository. `CLAUDE.md` is a symbolic link to it: edit
`AGENTS.md`, never the link.

## Public repository

- The repository is public. Everything in it is written in English.
- Read every change before pushing it. Published text never carries internal identifiers (requirement, decision or
  ticket IDs), local paths, client names or working notes.
- No AI attribution of any kind in commits, pull requests, issues, comments, code or documents: no co-author lines,
  no "generated with" notes, no trailers, no session links.

## Layout

| Path | What it holds |
|---|---|
| `.claude-plugin/plugin.json` | The plugin manifest: name, version, and eng-skills as a dependency with a version range |
| `bin/` | The plugin's executables. `filierai` is the plugin's command-line tool, with a `line`, a `project`, a `doctor` and a `version` group; Claude Code puts the folder on the command path |
| `line/` | The modules of the line's tool, in Node, each with a `node --test` suite. Its one dependency is pinned in `package.json` |
| `project/` | The modules of the tool's `project` group, which read a project's `filierai/` folder, in Node, each with a `node --test` suite. It matches paths with the line's `line/globs.mjs`, so both read a checks map the same way. `sources.mjs` compares the plugins a project's settings enable, and the pins of its own marketplace, with what is installed. `traces.mjs` reads the execution traces the plugins write in `HARNESS_TRACE_DIR`. `doctor.mjs` is the `doctor` group and `version.mjs` the `version` group: both import only Node's own modules, so they answer when the dependency is missing |
| `hooks/` | The plugin's hooks, in `hooks.json`: one entry per hook, each described in `docs/design/line-single-task.md` |
| `skills/` | The plugin's skills: `setup`, `close`, `friction`, `doctor`, `line`. `line` is the line's supervisor: it runs the tool and starts the stations. The formats of the `filierai/` folder are designed in `docs/design/project-folder.md`; `skills/setup/references/formats.md` is the setup skill's copy, with the form of `line.md` from `docs/design/line-formats.md`: change both together |
| `agents/` | The line's stations, one subagent per file: `line-intake`, `line-analysis`, `line-specification`, `line-implementation`, `line-reviewer`. The intake, specification and reviewer stations carry the form of the file they write, from `docs/design/line-formats.md`: change both together. The hook on the implementation station matches its name |
| `scripts/` | Repository checks, in Node with no dependencies, each with a `node --test` suite |
| `tests/scenarios/` | Test material of the skills, outside their folders: for each skill, the requests it was measured on, the runs without it and with it, and why it exists |
| `taxonomy/` | The suite taxonomy, a copy generated from a tagged release of `MrBogomips/filierai-hub`; never edited by hand |
| `PRINCIPLES.md` | The suite's common principles, a copy generated from the same hub release; never edited by hand |
| `.github/workflows/` | CI (`ci.yml`) |

## Commands

Requirements: Node 24.

```sh
node --test scripts/*.test.mjs        # tests of the repository checks
node scripts/check-manifest.mjs       # validates .claude-plugin/plugin.json
npm ci --ignore-scripts               # installs the dependency of the line's tool
node --test line/*.test.mjs           # tests of the line's tool
node --test project/*.test.mjs        # tests of the project commands
claude plugin validate .              # Claude Code's own manifest validation
```

## Plugin manifest

- `version` is the plugin's version, in semver. The documentation site, in `MrBogomips/filierai-docs`, documents
  the release tagged with it: never repeat it elsewhere by hand.
- The eng-skills dependency always carries a version range. Widen it only after checking FilierAI against the new
  eng-skills release.
- `scripts/check-manifest.mjs` enforces both in CI: the range must have a lower and an upper bound.

## Copies from the hub

- The taxonomy and the principles belong to `filierai-hub`. This repository holds generated copies, so that the
  plugin works offline.
- `taxonomy/index.yml` names the hub release and the taxonomy version the copy comes from.
- `PRINCIPLES.md` names the hub release and the principles version in its first lines.
- Regenerate both only with the hub's generator, at the hub release pinned in `.github/workflows/ci.yml`, and commit
  the result as it is. The generator refuses an existing folder without its `index.yml`: never put other files in
  `taxonomy/`.

  ```sh
  uvx --from git+https://github.com/MrBogomips/filierai-hub@<tag> filierai-hub generate taxonomy --out taxonomy
  uvx --from git+https://github.com/MrBogomips/filierai-hub@<tag> filierai-hub check taxonomy-copy --root . --path taxonomy
  uvx --from git+https://github.com/MrBogomips/filierai-hub@<tag> filierai-hub generate principles --out PRINCIPLES.md
  ```

- CI checks the taxonomy copy with the hub's own action, and the principles copy by regenerating it, both at the
  same release; a copy that differs from its source fails the build. Change the taxonomy and the principles in the
  hub, never here.
- FilierAI consumes the domain plugins' declarations and is not a domain plugin: it has no `filierai.yml` and does
  not run the hub's plugin checks.

## Working documents

| Location | Role | Git |
|---|---|---|
| `docs/` | Documentation for the repository's readers (created when first needed) | committed |
| `docs/design/` | The project's design documents: the plugin's formats and features. Each states whether it is a draft or approved | committed |
| `docs/acceptance/` | Reports of acceptance runs: what was run, the outcome by criterion, and what the run does not show | committed |

Session plans, scratch files and other working material of a single session stay out of this repository.

## Git / PR Working Policy

- Worktree usage: enabled
- Worktree location: integrated (`.claude/worktrees/<name>/`, excluded in `.git/info/exclude`)
- Base branch: main
- Recorded on: 2026-12-07
- Branches are `feature/<slug>` or `fix/<slug>`; every change reaches `main` through a pull request.
- Conventional commits: `<type>(<scope>): <description>`, with `feat`, `fix`, `refactor`, `docs`, `test`, `chore`,
  `perf` or `ci`.
