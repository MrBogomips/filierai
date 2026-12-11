# A wizard step

One step of the setup, for the `architecture` branch of a small web service whose README describes one deployable
application and one database. The person sees this message, then the question, and nothing else until they answer.

## The message

```text
Step 1 of 11

# Global application architecture
## Options
A) [Recommended] Modular monolith: modules by subdomain, synchronous calls, strong consistency inside a module, one tenant, one unit, one repository
B) Plain monolith: a single module, synchronous calls, strong consistency everywhere, one tenant, one unit, one repository
C) Microservices: modules by subdomain, event-driven between them, eventual consistency across, a unit per module
## Recommendation with reason
architecture.style (structural): modular-monolith. The README names one application, and its features
already fall into orders, invoices and customers. Modules give each its own boundary without the cost of
distributed transactions; the cost is a rule that modules talk only through their public interface.
architecture.boundaries (structural): by-subdomain, the three areas above. ...
architecture.communication (structural): synchronous, in process. ...
architecture.consistency (structural): strong-in-module-eventual-across. ...
architecture.tenancy (structural): single-tenant: the README names one customer. ...
architecture.deployment-units: single-unit. ...
architecture.repo-layout: monorepo, the repository as it is. ...
## Discarded with reason
B) A single module is cheaper today, but nothing stops orders code from writing invoice tables, and the
three areas the README already names would have to be separated later, with the data. It is the right choice
for a service that will stay one feature.
C) Microservices buy independent deployment and scaling that one team with one customer does not need, at the
price of a broker, eventual consistency between every pair of modules and contract tests. It is the right
choice when several teams release on their own calendars.
```

The long sections hold one paragraph per node in the real step; the `...` here only shortens the example.

## The question

One question, its header the area (`Architecture`), its text naming the area and asking which option to take. The
options repeat A, B and C with their short descriptions, A first with `(Recommended)` in its label, and each
description says in one line why the option is there: `Fits one application with three business areas`.

## Rules the example follows

- **Every open node of the branch has a value in every option.** An option that leaves a node open, delegated or
  skipped says so, with the reason.
- **Options are real alternatives.** Do not pad to three: two are enough when the third would be a variant nobody
  would pick. Up to four, counting a skip of the branch when it may not apply.
- **Only open nodes.** A node already answered by the project's files is in the recommended option as an answer to
  confirm; a node already recorded in an earlier session is not in the step.

## Free answers

The question tool always offers a free answer. When the person uses it:

- When it changes some nodes of an option (`A, but event-driven`), record the option with those nodes changed, as
  said.
- When it is a question or a doubt, answer it, then show the same step again, with the options changed if the
  answer changed them.
- When the person wants to go node by node, run one step per node of the branch, in the same form, the node's
  guiding question as the title, then go back to the next branch.
