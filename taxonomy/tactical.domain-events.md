---
id: tactical.domain-events
level: 2
type: ABB
scope: backend
parent: tactical
question: 'Domain events: when, and how do they leave the module?'
options: [in-process, outbox, none]
recommended: null
skip_if:
- domain.approach != ddd
structural_category: consistency-ordering
structural: true
plugin: eng-skills
skill: ddd-architect
planned: false
rules: []
last_verified: '2026-12-22'
order: 21
---

# `tactical.domain-events`

Domain events: when, and how do they leave the module?

Options: `in-process`, `outbox`, `none`. Their trade-offs are not described yet in this taxonomy version.
