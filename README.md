# filierai

FilierAI is a Claude Code plugin, in early development, for designing and maintaining the engineering harness of a
software project: the decisions, rules, canonical references and checks that let coding agents work on the project
safely, and the loop that improves them as the project changes. This release ships no skills yet: see
[Status](#status).

FilierAI holds no engineering method of its own. Each method comes from a domain plugin of the suite:
[eng-skills](https://github.com/MrBogomips/eng-skills) for architecture, domain design and documentation, and further plugins
for user interfaces, security and operations when they are installed. The shared taxonomy, principles and interface
contract of the suite live in [filierai-hub](https://github.com/MrBogomips/filierai-hub).

## Status

Early development. This release is a skeleton: the plugin manifest, its dependency on eng-skills, a copy of the
suite taxonomy and the documentation site. It ships no skills yet.

## Requirements

- Claude Code with plugin dependency support.
- eng-skills 0.9.0 or a later 0.x release. Claude Code installs it with FilierAI and does not load FilierAI without
  it.

## Installation

FilierAI is listed in the `mrbogomips` marketplace, next to eng-skills. In Claude Code:

```text
/plugin marketplace add MrBogomips/claude-plugins
/plugin install filierai@mrbogomips
```

Claude Code installs eng-skills from the same marketplace as a dependency.

## Documentation

The documentation site, in English and Italian, will be published at <https://mrbogomips.github.io/filierai/>. It
documents the latest release only.

## License

[MIT](LICENSE)
