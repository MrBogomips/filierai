---
id: frontend.api-contract
level: 2
type: ABB
scope: frontend
parent: frontend
question: How are contracts shared with the backend?
options: [generated-from-schema, shared-types-package, hand-written]
recommended: null
skip_if:
- frontend == none
structural_category: public-contracts
structural: true
plugin: eng-skills
skill: api-design
planned: false
rules: []
last_verified: '2026-12-22'
order: 41
---

# `frontend.api-contract`

How are contracts shared with the backend?

Options: `generated-from-schema`, `shared-types-package`, `hand-written`. Their trade-offs are not described yet in this taxonomy version.

eng-skills owns the method as the source of the contracts; ui-skills uses them on the interface side.
