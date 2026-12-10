// Builds a small project with a valid `filierai/` folder in a temporary directory, for the tests. Each test changes
// what it needs and removes the directory when done.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const FILES = Object.freeze({
  "src/Api/InstrumentsEndpoints.cs": "namespace Api;\n\npublic static class InstrumentsEndpoints\n{\n}\n",
  "tests/Architecture/LayerTests.cs": "namespace Tests;\n\npublic class LayerTests\n{\n}\n",
  "docs/adr/0001-layered-crud.md": "# Layered CRUD\n",
  "filierai/README.md": `---
format: "0.1"
taxonomy: "0.6"
plugins:
  - {name: eng-skills, version: 0.9.0, status: no-declaration}
phases:
  - {id: start, status: approved, approved_by: tech-lead, date: 2026-12-08}
  - {id: backend-reference, status: open}
---

# FilierAI in this project
`,
  "filierai/roles.md": `---
roles:
  - id: tech-lead
    handles: ["@example-user"]
    areas: [backend]
---
`,
  "filierai/decisions/dh-0001.md": `---
id: dh-0001
title: Build and tests on every change
type: check
area: backend
status: confirmed
decided_by: tech-lead
date: 2026-12-08
structural: false
sources: [interviews/2026-12-08-start/testing.unit]
realized_by: [filierai/checks.md]
---

Every change runs the build and the tests.
`,
  "filierai/patterns/endpoint.md": `---
pattern: endpoint
rules: [CA-A1]
reference: src/Api/InstrumentsEndpoints.cs:3
commit: abc1234
variant: null
area: backend
status: confirmed
adr: [docs/adr/0001-layered-crud.md]
verification: [tests/Architecture/LayerTests.cs:3]
owner: tech-lead
applies_to: HTTP endpoints
not_applies_to: health checks
last_reviewed: 2026-12-08
---

## When
`,
  "filierai/interviews/2026-12-08-start/architecture.style.md": `---
node: architecture.style
outcome: decided
answer: monolith
author: tech-lead
area: architecture
method: none
decision: null
adr: docs/adr/0001-layered-crud.md
date: 2026-12-08
---
`,
  "filierai/interviews/2026-12-08-start/testing.unit.md": `---
node: testing.unit
outcome: decided
answer: behavior-as-unit
author: tech-lead
area: backend
date: 2026-12-08
---
`,
  "filierai/interviews/2026-12-08-start/tactical.md": `---
node: tactical
outcome: skipped
reason: CRUD with no invariants to protect
author: tech-lead
area: backend
date: 2026-12-08
---
`,
  "filierai/checks.md": `---
checks:
  - id: c-build-test
    when_touching: ["src/**", "tests/**"]
    runs: "exit 0"
    type: computational
    decisions: [dh-0001]
  - id: c-review-architecture
    when_touching: ["src/**"]
    runs: "reviewer: eng-skills:clean-architecture-reviewer"
    type: inferential
    decisions: []
structural:
  - category: data-schema
    when_touching: ["src/**/Migrations/**"]
---
`,
});

/**
 * Creates the fixture project.
 *
 * @param {Record<string, string | null>} [changes] - Files to add or replace; null removes one.
 * @returns {{ root: string, write: (path: string, text: string) => void, cleanup: () => void }}
 */
export function makeProject(changes = {}) {
  const root = mkdtempSync(join(tmpdir(), "filierai-project-"));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries({ ...FILES, ...changes })) if (text !== null) write(path, text);
  return { root, write, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Runs git in a fixture project, failing the test on an error. */
export function git(root, ...args) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.org" },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
