# Klein

## Overview

Klein is an LLM agent for Discord, built on Pi.

## Discord messages

The character is the point of this bot, so ordinary message content is reserved for lines the character speaks.

Every other message — access requests, interaction replies, status and error notices — sets `MessageFlags.IsComponentsV2` and builds its body from `ContainerBuilder` and `TextDisplayBuilder` through `createTextContainerMessage` or `createEphemeralTextContainerMessage` instead of `content`. Components v2 renders it as a container rather than a plain text bubble, so it does not read as the character's voice. `reply` and `editReply` take `DiscordInteractionMessage`, never `content`. Enforced by `bun run typecheck` (interaction types) and `bun test` (`repository-conventions.test.ts`).

## LLM UX

Every LLM-facing surface — system prompts (`SOUL.md`, `PROACTIVITY.md`, worker/curator/planner prompts), events, memory and turn context, tool definitions, `toolResult`s/errors, skill `description`s, and skill bodies — must be designed for the reading agent's goal, token budget, and ordering. Read and follow `.agents/skills/llm-ux/SKILL.md` before adding, editing, or reviewing any LLM-facing surface. Enforced by review and the `self-improvement` / `investigate-feedback` workflows.

- Write operational rules, tool definitions, `toolResult`s, error messages, event metadata, and skills in **English** (models reason more reliably in English); reserve **Japanese** for character dialogue, tone, and Japanese output examples.
- Expose only concepts, tools, and instructions that belong to that agent's role and permissions; never introduce abrupt topics or internal terms the agent has no way to know.
- Keep always-loaded context lean, preserve prefix-cache ordering, and use intuitive, self-explanatory names.

## Development flow

`main` is the trunk; this section overrides any global "feature branch and PR for everything" default for this repository.

- Small, verifiable, reversible changes: work on the latest `main`, commit small, run only a cheap targeted check for the touched area (affected tests, or typecheck when types changed), push directly, and watch CI (`.github/workflows/ci.yml`), which runs the full suite. Fix a red `main` forward with a follow-up commit before stacking unrelated changes on it, and do not rebuild, restart, or deploy until CI on `main` is green. Fetch the latest `main` immediately before pushing and never force-push `main`.
- Large or risky changes — cross-cutting refactors, schema or migration changes, auth/security or data-loss risk, infrastructure or CI changes, and designs uncertain enough to need review — go on a short-lived branch with a PR. Confirm `bun fmt`, `bun lint:fix`, and `bun test` pass before requesting merge; require CI green and squash-merge.

## Architecture

`apps/server/src` is a modular monolith. Dependencies point inward and never cycle; `bun lint` (`.oxlintrc.json` overrides and `import/no-cycle`) enforces the roles and forbids cycles, and `bun test` (`repository-conventions.test.ts`) checks module surfaces, layer indexes, and shared model ownership.

- `shared/kernel/` — pure technical primitives with no Klein domain vocabulary. `shared/model/` — the cross-context shared language (types and pure functions), placed under the owning context, with only cross-cutting concepts directly at the root. `shared/io/` — filesystem persistence primitives.
- `modules/<name>/` — a bounded context. `domain/` and `ports/` are required; `application/` and `infrastructure/` exist when the module needs them.
  - `index.ts` is the module's public surface: domain, ports, and application; it must not export `infrastructure/` or `composition`, and must not import `@klein/*`. `composition.ts` exposes concrete adapters for the composition root only and exists when the module has adapters.
  - Domain and ports do not import other modules; application and infrastructure import another module only through `@modules/<name>`. Within a module, domain does not import ports, application, or infrastructure; ports do not import application or infrastructure; application does not import infrastructure.
- `agents/` — LLM-facing roles and tools. Imports module public surfaces and `shared/`.
- `runtime/` — Pi runtime adapter. Imports `agents/`, module public surfaces, `shared/`, and `@klein/pi-*` packages; it does not depend on `@klein/webui-api`.
- `application/` — cross-module use cases. Imports `agents/`, module public surfaces, and `shared/`; not `app/`, `runtime/`, or integration layers.
- `discord/` — Discord.js delivery integration. Imports module public surfaces and `shared/`.
- `webui/` — HTTP BFF, split into `ports/`, `application/`, `infrastructure/`, and `composition.ts`. `index.ts` exposes only ports and application. `webui/infrastructure/` may import `@klein/*`.
- `app/` — composition root: bootstraps, configuration, CLI. The only layer that imports module `composition.ts`, `discord`, `webui`, and concrete runtime wiring; it imports webui through `@webui` (public index) or `@webui/composition` (adapters) as appropriate.
- `apps/web/` — frontend SPA, consuming `@klein/webui-api`.

`agents/`, `runtime/`, and `application/` each expose an `index.ts`; other layers import them through the bare aliases `@agents`, `@runtime`, and `@application`.

`@klein/*` packages are allowed in `app/`, `runtime/`, `modules/*/infrastructure/`, and `webui/infrastructure/`; forbidden in `shared/`, `agents/`, `application/`, `discord/`, module `domain/`/`ports/`/`application/` layers, and module `index.ts`; `webui/` ports, application, and root may import only `@klein/webui-api`.

Non-test code imports outside its own directory through path aliases (`@app`, `@application`, `@agents`, `@runtime`, `@discord`, `@webui`, `@shared`, `@modules/<name>`). Parent-relative imports (`../`) are rejected across layers and modules; module layers may import sibling layers within the same module relatively. Tests and `src/testing/` helpers are exempt from import restrictions so they can inspect internals.

## Rules

| Rule                                                                                                                                                                                                                                                                                | Enforced by                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Web UI copy is English. Japanese belongs in the Discord character's reply.                                                                                                                                                                                                          | `bun test` (`repository-conventions.test.ts`) |
| A new comment records a constraint the code cannot show and starts with `Why:`, `Security:`, `External:`, `Protocol:`, `Format:`, or `Config:`. Delete comments that restate code or tests. Existing comments are grandfathered in `apps/server/src/testing/comment-baseline.json`. | `bun test` (`repository-conventions.test.ts`) |
| Do not add design docs, specs, plans, or notes as `.md` files inside the repository (outside `config/`, `.agents/`, `docs/*-protocol.md`, `README.md`, and `AGENTS.md`). Enforce constraints with types, lint rules, and tests instead.                                             | `bun test` (`repository-conventions.test.ts`) |
