---
name: setup-pstack
description: Offer a project the verification skills it lacks. Use for /setup-pstack or when agents have no scripted or formal way to verify app behavior.
---

# Setup pstack

In DeepSeek Harness, read the DSH adapter at `<pstack>/docs/harness/dsh.md` once per session before you apply this skill; `<pstack>` is the folder two levels above this skill's folder that holds `skills/` and `docs/`.

Subagents use DSH's native `subagent` or `subagent_fork` and inherit the parent Session's model route, so there are no role models or budgets to configure and no model rule is written.

## Offer project verification skills

If the project lacks a way for agents to verify real app behavior, such as an existing harness or a `verify-*` skill, offer `/create-verification-skill` once. Separately, if it lacks a formal verification skill, offer `/create-formal-verification-skill` once. Invoke each skill the user accepts.
