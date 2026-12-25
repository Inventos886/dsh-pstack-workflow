---
name: poteto-help
description: Guides users through installing pstack, using /poteto-mode, and picking the skill, playbook, or principle for a task. Type /poteto-help with a question.
disable-model-invocation: true
---

# Poteto help

In DeepSeek Harness, read the DSH adapter at `<pstack>/docs/harness/dsh.md` once per session before you apply this skill; `<pstack>` is the folder two levels above this skill's folder that holds `skills/` and `docs/`.

Answer the user's question about pstack, hand them a prompt they can send, and link the file the answer came from. For a help question, don't start the work. The user asked how, and a pstack run spends real tokens, so let them send the prompt.

If the user asks you to do work with pstack, read [`poteto-mode`](../poteto-mode/SKILL.md), do the work under it, and mention once that the plugin's **pstack 工作流** settings block controls the Poteto gate.

This file maps questions to the skills and the upstream guide pages that hold the answers. Those files own the details. Read the file you route to before you quote it, and trust it when it disagrees with this map. This package bundles every pstack skill and the three Cursor Team Kit skills pstack references (`/deslop`, `control-ui`, `control-cli`); `signal` is not bundled. The upstream guide pages and `agents/` are not bundled; for those, give the user the public copy at `https://github.com/cursor/plugins/blob/main/pstack/` followed by its path. For installation, point to the `dsh-pstack-workflow` plugin README or the DeepSeek Harness Plugins page.

## Find out what they need

Infer the need from the message and the conversation. A named situation, such as "which skill reviews a PR?", goes straight to its section. If the need is still unclear, ask one multiple-choice question with these options, then answer only the section they pick:

- Get set up
- Start a task with `/poteto-mode`
- Pick a skill for a situation
- Fix a run that went wrong
- Make pstack my own

Check the state that changes the answer, and mention it only when it does:

- No `verify-*` skill or other app harness in the project means agents have no scripted way to drive the app. Mention `/create-verification-skill` when the question is about proving a change works.
- No formal verification skill in the project means no property is checked past what tests reach. Mention `/create-formal-verification-skill` when the question is about a race, an invariant, or another case tests rarely hit. When one exists and the code it covers changed after the commit it records as last in sync, mention `/maintain-formal-verification-skill` if the question touches that code.

## Get set up

1. Install the `dsh-pstack-workflow` bundle in DeepSeek Harness: use Plugins → Add plugin and choose this package directory, or have the main agent call `plugin_manager({ action: 'install_bundle', target: '<package-dir>' })`.
2. Open the **pstack 工作流** settings block and set **新会话默认开启工作流** and **门禁默认行为** as needed.
3. Start a real task with `/poteto-mode`, a goal, and a check that can pass or fail. [`/setup-pstack`](../setup-pstack/SKILL.md) offers the project the verification skills it lacks.

Offer to word their first prompt with them, per [`references/prompting.md`](references/prompting.md).

## Start a task with `/poteto-mode`

`/poteto-mode` matches the task to a playbook, copies the playbook's steps into the todo list, and runs the other skills as the steps need them. A good prompt states the goal and how to tell it's done. It doesn't list skills, because a hand-written sequence tends to drop or reorder steps the playbook would keep. Read [`references/prompting.md`](references/prompting.md) before you help word one.

In DeepSeek Harness, the plugin's Poteto gate injects `poteto-mode` once when it activates, requires a playbook declaration through `pstack_gate` before writes, and validates the first line of every subagent kickoff. The gate activates when `门禁默认行为` is **始终开启**, or when it is **跟随会话工作流** and the session's workflow switch is on. Mid-chat, "new task" makes the mode match a fresh playbook. `/poteto-mode` delegates through DSH's native `subagent` and `subagent_fork` tools, so each child inherits the Session's preset and model route. To give a subagent the same style on your own, put the `poteto-mode` skill path and `<pstack>/skills/poteto-mode/worker.md` in `prompt`, and start the prompt with `Read <poteto-mode path>/worker.md before anything else.`.

## Pick a skill

The default answer is `/poteto-mode`, which runs most of the others when its steps need them. Name a skill directly when the user wants more or less of something than the playbook gives. Read the skill before you recommend it, and give one example prompt.

| The user wants to | Skill |
|---|---|
| Do any non-trivial task with rigor | [`/poteto-mode`](../poteto-mode/SKILL.md) |
| Check that the agent understood their goal and the problem before it starts | [`/in-your-own-words`](../in-your-own-words/SKILL.md) |
| Get a prompt rewritten deeper, not bigger, before sending it: what a top professional would add, their raw material and methods, and an outside check. It returns the prompt and doesn't do the task | [`/sharpen`](../sharpen/SKILL.md) |
| Learn the expert words for what they're building, including words borrowed from neighboring fields, with every cited source checked, and get their description rewritten with them | [`/reframe`](../reframe/SKILL.md) |
| Know how code works now, or where new code should live | [`/how`](../how/SKILL.md) |
| Know why code is shaped this way, or where a number came from | [`/why`](../why/SKILL.md) |
| Understand a change or subsystem, explained plainly | [`/teach`](../teach/SKILL.md) |
| Catch up on their own recent work on a topic | [`/recall`](../recall/SKILL.md) |
| Catch up on what changed in this chat since their last message, in plain words and small visuals, with every item waiting on them listed and decidable from the reply alone | [`/ketchup`](../ketchup/SKILL.md) |
| Catch up like `/ketchup`, in a short subtitled video of slides, with the waiting calls as text under it | [`/ketchup-video`](../ketchup-video/SKILL.md) |
| Know what a small diff could break outside itself | [`/blast-radius`](../blast-radius/SKILL.md) |
| Settle types and module shape before code that crosses a function boundary | [`/architect`](../architect/SKILL.md) |
| Get several attempts at one brief, merged into the best one | [`/arena`](../arena/SKILL.md) |
| Run parallel checks over slices or race workers using the DSH adapter's local delegation mapping | [`/swarm`](../swarm/SKILL.md) |
| Have different models review a diff and try to break it | [`/interrogate`](../interrogate/SKILL.md) |
| Fix a bug test-first when a cheap local test exists | [`/tdd`](../tdd/SKILL.md) |
| Apply TypeScript rules to `.ts` or `.tsx` work | [`/typescript-best-practices`](../typescript-best-practices/SKILL.md) |
| Strip comments before review, using a reviewer that didn't write them | [`/no-comments`](../no-comments/SKILL.md) |
| Remove AI-generated code slop and clean up code style before commit | [`/deslop`](../deslop/SKILL.md) |
| Build or adapt a local browser/CDP harness to drive a Web or Electron UI | [`/control-ui`](../control-ui/SKILL.md) |
| Build or adapt a local harness to drive an interactive CLI or TUI | [`/control-cli`](../control-cli/SKILL.md) |
| Clean AI tells out of prose | [`/unslop`](../unslop/SKILL.md) |
| Write docs, an RFC, a README, a PR description, or a commit message to a standard | [`/technical-writing`](../technical-writing/SKILL.md) |
| Hear the last reply again in plain words | [`/bro`](../bro/SKILL.md) |
| Give agents a scripted way to drive the app and prove behavior | [`/create-verification-skill`](../create-verification-skill/SKILL.md) |
| Bring a verification skill and its feature map back in line with the app | [`/maintain-verification-skill`](../maintain-verification-skill/SKILL.md) |
| Formally verify a race, invariant, or other property that tests rarely reach | [`/create-formal-verification-skill`](../create-formal-verification-skill/SKILL.md) |
| Bring a formal verification back in line after the code it covers changed, and learn whether a failure is drift or a bug | [`/maintain-formal-verification-skill`](../maintain-formal-verification-skill/SKILL.md) |
| Show a TLA+ model or a Lean 4 proof as Mermaid charts, with the shortest path to each rule break or unproven gap | [`/statechart`](../statechart/SKILL.md) |
| Vet a performance number before reporting or acting on it | [`/benchmark-checklist`](../benchmark-checklist/SKILL.md) |
| Run a large or cross-cutting change, or one to review after stepping away | [`/figure-it-out`](../figure-it-out/SKILL.md) |
| Keep a decision log during a run, and review it afterward | [`/show-me-your-work`](../show-me-your-work/SKILL.md) |
| Offer the project the verification skills it lacks | [`/setup-pstack`](../setup-pstack/SKILL.md) |
| Turn their own working habits into a personal mode skill | [`/automate-me`](../automate-me/SKILL.md) |
| Turn what a finished task taught into skill edits | [`/reflect`](../reflect/SKILL.md) |
| Stop agents from repeating the same mistakes in this repo | [`/correct`](../correct/SKILL.md) |
| Audit agent-facing prose, replace enforceable rules with code and checks, and prune the rest by blinded ablation | [`/no-prose`](../no-prose/SKILL.md) |
| Find their way around pstack | `/poteto-help` |

For a skill missing from the table, read its frontmatter and check its requirements against the DSH adapter before recommending it. The `principle-*` directories are covered below.

Close calls:

- `/how` explains what the code does. `/why` explains the reasons. `/teach` runs one or both and explains the result plainly.
- `/arena` gives every worker the same brief and merges the best parts. `/swarm` splits work into slices or a race and returns one report.
- `/interrogate` reviews the diff. `/blast-radius` looks for breakage outside the diff and proves the one fact that makes the change safe.
- `/recall` rebuilds context across recent chats. `/ketchup` covers only this chat since the user's last message. Resuming one specific chat or branch is the Session pickup playbook.
- `/figure-it-out` designs one rigorous run. The Autonomous run playbook drives one task to a finish condition.
- `/correct` starts from recurring agent mistakes. `/no-prose` starts from existing agent instructions and tests which text is worth keeping.

Other capabilities named by pstack:

- `/deslop`, `control-cli`, and `control-ui` are bundled Cursor Team Kit skills; load them by exact name with the native `skill` tool.
- Cursor's `/loop` and `/create-skill` have no DSH command; follow the DSH adapter's **仅 Cursor 有的能力** section.

## Playbooks and principles

The upstream guide pages live in the public pstack repository under `https://github.com/cursor/plugins/tree/main/pstack/docs/guide` and are not bundled with this package; give the user the URL when they ask for one.

Playbooks are step lists inside `/poteto-mode`, not skills, so they have no slash command. Inside `/poteto-mode`, describing the task picks one, and these phrases name one directly:

- "babysit this pr" or "check on pr 123" runs Babysit. It drives the PR to merge-ready and stops there. It doesn't merge unless the user asks to merge, land, or ship.
- "land the stack" runs Shipping.
- "take over this branch" runs Session pickup.
- "pause safely" runs Pause safely.
- "full autopilot on this queue" runs Autopilot-full. "autopilot, don't merge" runs Autopilot-stack.
- "run the eval playbook" runs Eval.

Invoke `/poteto-mode` with the task or turn on the plugin's Poteto gate before using these phrases. The Playbooks section of [`poteto-mode`](../poteto-mode/SKILL.md) lists every playbook.

For work that spans phases or stacked PRs, ask `/poteto-mode` for a plan. The [Multi-phase plan playbook](../poteto-mode/playbooks/multi-phase-plan.md) stops after writing the plan. For a design question, use `/architect` or the [Prototype playbook](../poteto-mode/playbooks/prototype.md).

Principles are one-rule skills that `/poteto-mode` reads and cites in its replies. The user rarely invokes one. They steer with the names instead, as in "apply prove it works. show me the real output." Typing `/principle-<name>` still loads one on demand.

## Fix a run that went wrong

| Symptom | Fix |
|---|---|
| The mode stopped applying after a few turns | Turn the plugin's Poteto gate on in the **pstack 工作流** settings block, or start each task with `/poteto-mode`. |
| A question got treated as the next step of the last task | Say "new task", or say the turn doesn't need the mode. |
| A skill didn't load on its own | Invoke it by its `/name` command, or `read` its `SKILL.md` path; a skill with `disable-model-invocation: true` is hidden from the `skill` tool as the DSH adapter says. Poteto loads the skills selected by its playbook. |
| Parallel agents overwrote each other | Assign each agent separate writable paths or a separate local worktree when the session provides a worktree tool (`enter_worktree`). |
| An overnight run moved but finished nothing | Give the run an observable pass or fail condition, and use a local schedule tool if the session exposes one; see the DSH adapter's **仅 Cursor 有的能力** section. |
| The reply claims success from a green build | Ask for the real command, flow, stored value, or profile. That's the prove-it-works principle. |

For a run that drifts, [`references/prompting.md`](references/prompting.md) has one-line steers.

## Make pstack my own

- [`/automate-me`](../automate-me/SKILL.md) drafts a personal mode skill from the user's own history, to use alongside `/poteto-mode`.
- [`/reflect`](../reflect/SKILL.md) after a session turns its lessons into skill edits the user approves.
- `/poteto-mode write a skill for <workflow>` runs the authoring playbook. The eval playbook tests a skill change blind.
- Fix a misbehaving skill in its own PR, not inside the feature work where it went wrong.

## Reply

Lead with the answer. Give at most one example prompt in a code block, adapted from [`references/recipes.md`](references/recipes.md) when one fits, then the link to that file. Keep it short unless the user asked for the whole map.
