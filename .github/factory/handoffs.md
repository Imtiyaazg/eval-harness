# Handoff contracts

Agents keep no memory between runs; these files carry the state. Each feature or defect gets a folder
`docs/specs/<slug>/` (kebab-case slug, e.g. `withdraw-pending-listing`). Every artifact starts with a status line:
`Status: draft | approved | superseded`.

## Artifacts

| File        | Producer                | Required sections                                                                                                                                               |
| ----------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spec.md`   | Senior Business Analyst | Problem, who it affects, outcome, in and out of scope, current behavior (with source links), business rules, user stories, scenarios each headed `### S<n>: <title>` with Given/When/Then, open questions each with a proposed answer and its reason |
| `plan.md`   | Staff Engineer          | Approach and rejected alternatives, data changes and migration plan, server entry point authorization (identity, ownership, expected state), risks and assumptions, a work items table (`Id \| Work item \| Files \| Depends on \| Complexity \| Done when`, complexity `simple` or `complex`), and a test allocation table (`Scenario \| Layer \| Work item`) with a row for every spec scenario |
| `qa.md`     | QA                      | One row per scenario: `Scenario \| Layer \| Test \| Status \| Notes`, then the test commands run and their outcomes                                              |
| `review.md` | Reviewer                | Findings verbatim with severity, `Scope: code` or `Scope: plan`, a Security section, and disposition (fixed / accepted with reason / open)                     |
| `status.md` | Feature Orchestrator    | Stage reached, gate results with commands and outcomes, loops used, what awaits the human                                                                       |

## Rules

- A downstream agent reads only approved artifacts. An unresolved open question in `spec.md` blocks the next stage.
  Every open question in `spec.md` carries the analyst's proposed answer; approving the spec at gate A accepts those
  answers, except where the human gives a different one.
- Every scenario id in `spec.md` appears in the plan's test allocation; Foreman's app blocks a plan that misses one.
- Scenarios in `spec.md` use the style of the pack's user-journey source, so the QA agent can move them across unchanged.
- Findings cite workspace-relative file links with line numbers. A finding without evidence goes under open questions.
- When the feature ships, move the lasting behavior into `docs/` and the pack's user-journey source, then mark the spec
  folder `superseded`. `docs/specs/` records decisions; it is never the behavior reference.
