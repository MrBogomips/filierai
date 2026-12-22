# filierai

FilierAI is a Claude Code plugin, in early development, for designing and maintaining the engineering harness of a
software project: the decisions, rules, canonical references and checks that let coding agents work on the project
safely, and the loop that improves them as the project changes.

FilierAI holds no engineering method of its own. Each method comes from a domain plugin of the suite:
[eng-skills](https://github.com/MrBogomips/eng-skills) for architecture, domain design and documentation, and further plugins
for user interfaces, security and operations when they are installed. The shared taxonomy, principles and interface
contract of the suite live in [filierai-hub](https://github.com/MrBogomips/filierai-hub).

## Status

The first release is out. FilierAI installs only in Claude Code, from the mrbogomips marketplace
(`/plugin install filierai@mrbogomips`). With its skills it sets up a project, checks its changes and moves tasks
along the line:

- `setup`: a step-by-step wizard over the suite's taxonomy, one area per step, every step in the same text format:
  its goal with the context to answer, then the proposals with the suggested one first. The person answers in the
  chat with a letter or in their own words. It opens with the version installed, records each choice with its
  author, or the reason it was skipped, and writes the project's `filierai/` folder (decisions, patterns, checks
  map, role map);
- `close`: closes a change with the checks the folder's checks map selects and the domain plugins' reviewers, and
  reports every deviation to the person;
- `friction`: records an agent's departure from a pattern or a decision as commit trailers, and shows the signals;
- `doctor`: checks the installation of FilierAI and what it needs, from Node to the domain plugins and the hooks, and
  proposes the command that fixes each problem;
- `line`: supervises tasks on the line, through intake, analysis, specification, implementation, review and merge,
  with one subagent per station, and stops where a person must act;
- `filierai version`: the version of FilierAI installed and whether it is the latest release;
- `filierai project`, the command the skills rely on: it validates the folder, shows the interview's coverage,
  selects and runs checks, reads the domain plugins' declarations and gathers frictions.

The line is in acceptance testing on [V1, the laboratory equipment register](https://mrbogomips.github.io/filierai-docs/cases/v1/),
the first reference case.

## Requirements

- Claude Code in a terminal, with plugin dependency support. The Claude web app refuses a plugin that ships executables
  in `bin/`, as FilierAI does.
- Node.js 24 or later, for the `filierai` command.
- eng-skills 0.9.0 or a later 0.x release. Claude Code installs it with FilierAI and does not load FilierAI without
  it.
- Domain plugins that follow contract 0.4 or 0.5 of the suite. A plugin on contract 0.2 or 0.3 is still read, with a
  warning.

## Installation

FilierAI is listed in the `mrbogomips` marketplace, next to eng-skills. In Claude Code:

```text
/plugin marketplace add MrBogomips/claude-plugins
/plugin install filierai@mrbogomips
```

Claude Code installs eng-skills from the same marketplace as a dependency.

## Documentation

The documentation site, in English and Italian, is at <https://mrbogomips.github.io/filierai-docs/>. It
documents the latest release only.

## License

[MIT](LICENSE)
