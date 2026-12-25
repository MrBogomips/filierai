# A wizard step

One step of the setup, for the `architecture` branch of a small web service whose README describes one deployable
application and one database. The person sees this message and nothing else; the turn ends after it, and the next
step appears only after their answer.

## The message

```text
# STEP 2 - GLOBAL APPLICATION ARCHITECTURE

Goal of the step: settle the shape of the application, the structural nodes of the architecture branch, before
the layers and the data access build on it.

The README names one application, and its features already fall into orders, invoices and customers.
architecture.style (structural): modular-monolith. Modules give each area its own boundary without the cost of
distributed transactions; the cost is a rule that modules talk only through their public interface.
architecture.boundaries (structural): by-subdomain, the three areas above. ...
architecture.communication (structural): synchronous, in process. ...
architecture.consistency (structural): strong-in-module-eventual-across. ...
architecture.tenancy (structural): single-tenant: the README names one customer. ...
architecture.evolution (structural): one-step. Every caller is in the same unit, so a change and its callers go out together. ...
architecture.deployment-units: single-unit. ...
architecture.repo-layout: monorepo, the repository as it is. ...
B is cheaper today, but nothing stops orders code from writing invoice tables, and the three areas would have to
be separated later, with the data. C buys independent deployment and scaling that one team with one customer does
not need, at the price of a broker, eventual consistency between every pair of modules and contract tests.

# QUESTIONS / PROPOSALS

A) [Suggested] Modular monolith: modules by subdomain, synchronous calls, strong consistency inside a module, one tenant, one unit, one repository, changes in one step
   Fits one application with three business areas
B) Plain monolith: a single module, synchronous calls, strong consistency everywhere, one tenant, one unit, one repository, changes in one step
   Right for a service that will stay one feature
C) Microservices: modules by subdomain, event-driven between them, eventual consistency across, one tenant, a unit per module, one repository, changes in phases
   Right when several teams release on their own calendars
```

The context holds one paragraph per node in the real step; the `...` here only shortens the example.

## Rules the example follows

- **The format never changes.** `# STEP <N> - <TITLE>`, `Goal of the step:`, the context, `# QUESTIONS / PROPOSALS`
  and the lettered proposals, the suggested one first. No other headings, no progress line, no question tool. In
  another dialogue language the context, the title and the proposals are in that language; the headings,
  `Goal of the step:` and `[Suggested]` stay as they are.
- **Every open node of the branch has a value in every proposal.** A proposal that leaves a node open, delegated or
  skipped says so, with the reason.
- **Proposals are real alternatives.** Do not pad to three: two are enough when the third would be a variant nobody
  would pick. Count a skip of the branch when it may not apply.
- **Only open nodes.** A node already answered by the project's files is in the suggested proposal as an answer to
  confirm; a node already recorded in an earlier session is not in the step.
- **One area.** The proposals answer this branch only. A skip of some nodes of another branch waits for that
  branch's own step.

## A step with no real choice

The same format holds when there is nothing to choose between, for example after the files of a phase are written:

```text
# STEP 9 - FILES OF THE START PHASE

Goal of the step: check the files written from your answers before the phase is approved.

<the files, each with the decision it realizes>

# QUESTIONS / PROPOSALS

A) [Suggested] Go on to the approval of the phase
B) Revise the files you name
C) Stop here and resume later
```

## Answers in the person's words

The person answers in the chat. When the answer is:

- a letter: record that proposal;
- a letter with changes (`A, but event-driven`): record the proposal with those nodes changed, as said;
- a question or a doubt: answer it, then show the same step again, with the same number and the proposals changed
  if the answer changed them;
- a wish to go node by node: run one step per node of the branch, in the same format, the node's guiding question
  as the title, then go on to the next branch;
- anything else: record it as said, when it answers the step; otherwise show the step again.
