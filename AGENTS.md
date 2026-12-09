# Agent instructions

<!-- BEGIN:agent-factory -->

## Specialist agents

Choose the project agent that matches the task. These agents provide task-specific workflows; this file, the current source, configuration, and tests remain authoritative. Domain examples in agent prompts and overlays are conditional, not evidence that this product implements those features; the [domain pack](.github/factory/pack.md) records what exists.

- Senior Business Analyst: requirements, scenarios, and acceptance criteria (`spec.md`).
- Staff Engineer: technical planning and architecture. Confirms proposed capabilities against the pack's capability boundary before planning them (`plan.md`).
- Implementation Engineer: implements a planned work item or a fix, with its tests.
- QA: test strategy and layer selection, automated unit/component/integration/API/E2E coverage, Playwright, defect reproduction, and the QA check that every scenario has a sound test (`qa.md`).
- Reviewer: evidence-based code, diff, and security reviews and release-risk assessments; review and report only.
- Feature Orchestrator: runs a feature or defect through spec, plan, implement, QA, gates, and review using the specialists above, with human approval gates.

Agent definitions live in `.github/agents/` (VS Code), generated from one source by [Foreman](https://github.com/Imtiyaazg/foreman).

App facts live in [the domain pack](.github/factory/pack.md); reusable domain, market, and stack expertise lives in `.github/factory/overlays/`. Customise agents through the pack. Agent and overlay files come from Foreman, and its `update` command replaces them, flagging any you edited.

<!-- END:agent-factory -->
