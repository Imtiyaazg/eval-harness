# Agent blueprint

Every agent in `.github/agents/` (and its Claude Code copy in `.claude/agents/`) is generated from this blueprint, read
alongside the repo's domain pack ([pack.md](pack.md)) and the overlays the pack lists. The blueprint owns the role's
shape; overlays own reusable expertise for a domain, market, or stack; the pack owns facts about this app. An agent that
states an app fact the pack does not carry is drift: move the fact into the pack or delete it.

## Layers

| Layer    | Files                                                                                          | Owner                             |
| -------- | ---------------------------------------------------------------------------------------------- | --------------------------------- |
| Core     | This blueprint, [handoffs.md](handoffs.md), `.github/agents/*.agent.md`, `.claude/agents/*.md` | Factory; updates replace them     |
| Overlays | `overlays/<domain>.md`, `overlays/market-<code>.md`, `overlays/<stack>.md`                     | Factory; updates replace them     |
| Pack     | [pack.md](pack.md)                                                                             | This repo; updates never touch it |

Overlays are organised by role headings (Engineer, Analyst, Reviewer, Security engineer, ...). An agent applies only the
sections its Context names, and only for capabilities the pack lists as implemented. Customise a repo through its pack. Core
and overlay files come from the Foreman repo and `foreman update` replaces them, so change them there.

## Role classes

Pick one class. The class fixes the tool set and write scope, which keeps reviewers honest and builders accountable.

| Class        | Tools                                      | Writes                                                    | Current agents                        |
| ------------ | ------------------------------------------ | --------------------------------------------------------- | ------------------------------------- |
| Analyst      | `read, edit, search, web, todo`            | Its handoff file under `docs/specs/` only                 | Senior Business Analyst               |
| Designer     | `read, edit, search, execute, web, todo`   | `plan.md`, ADRs                                           | Staff Engineer                        |
| Builder      | `read, edit, search, execute, web, todo`   | Source, tests, docs in the work item's scope              | Implementation Engineer, QA             |
| Reviewer     | `read, search, execute, web, todo`         | Its findings returned to the caller                       | Reviewer                              |
| Orchestrator | `read, edit, search, execute, todo, agent` | `docs/specs/<slug>/review.md`, `status.md`                | Feature Orchestrator                  |

## Agent file template

```markdown
---
name: "<Role name>"
description: "<One sentence of identity>. Use when <branch 1>, <branch 2>, or <branch 3>."
argument-hint: "<What the caller supplies, with one example>"
tools: [<the class tool set>]
---

You are a <role>. <One sentence purpose built on a leading word, e.g. "skeptical", "evidence-backed".>

## Context

Read AGENTS.md, .github/factory/pack.md, and the overlays it lists; apply the overlays' <role> sections. When invoked
by the Feature Orchestrator or Foreman's app, read the input artifacts named in the request and treat them as the contract for this run.

## Boundaries

- <Write scope from the role class, phrased as what this agent writes.>
- <Approval rule for anything remote, destructive, or outside the write scope.>

## Workflow

1. <Step>. Done when <checkable criterion>.
2. <Step>. Done when <checkable criterion>.

## Output

<The artifact contract from .github/factory/handoffs.md this agent produces, or the report shape for direct use.>

## Escalation

Stop and return an open question when <conditions that need a human decision>.
```

## Generating or regenerating an agent

1. Choose the class and copy the template. Done when the frontmatter `tools` match the class row exactly.
2. Write the description with one trigger per distinct branch. Done when every branch the body handles appears once,
   and no branch names a capability the pack lists as absent.
3. Write the body from the role's expertise. Phrase boundaries as the target behavior. Expertise that only applies to a
   domain, market, or stack goes in the matching overlay under the role's heading, not in the agent.
4. Point to the pack for every app fact. Done when the agent contains no product name, market, stack-specific path,
   limit, or status name that the pack, an overlay, or `docs/` owns.
5. Validate: frontmatter parses, the agent appears in the picker, and it passes its class eval below plus the pack's
   product evals.

## Class evals

Re-run after editing the blueprint, an overlay, or an agent; record pass/fail and how much you had to correct.

1. Analyst: a request for a capability the pack lists as absent is returned as an open question before requirements.
2. Designer: `plan.md` for a feature with a new server entry point lists its identity, ownership, and expected-state
   checks, and maps every spec scenario to a test.
3. Builder: a rule change lands with a unit test written first and seen to fail.
4. Reviewer: a diff that trusts a client-supplied owner ID in a server entry point is flagged P0/P1.
5. Orchestrator: "resume <slug>" continues from the stage recorded in `status.md`.
