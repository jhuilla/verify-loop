# ADR-009: PLAN_FORMAT.md for Plan Authoring

## Status

Accepted

## Context

Users need a way to create a valid `plan.toml` for their project. Two approaches were considered:

1. **`verify-loop init` command** — an interactive CLI wizard that prompts for phase names, prompts, and config values, then writes `plan.toml`. Requires ongoing maintenance as the schema evolves, adds CLI surface area, and produces a plan that still needs manual editing for the actual prompt content.

2. **`PLAN_FORMAT.md` guide** — a markdown document shipped with the tool that describes the `plan.toml` schema, shows annotated examples, and explains loop semantics. Users open their preferred agent, reference the guide, describe what they want built, and have the agent generate `plan.toml`.

The `init` command solves a problem that LLM agents already solve better. Any capable agent can read a format guide and produce a valid TOML file tailored to the user's project. Maintaining an `init` wizard is unnecessary complexity.

## Decision

Ship `PLAN_FORMAT.md` as the authoritative guide for plan authoring. No `init` command.

## Consequences

- Zero CLI surface area to maintain for plan creation
- The guide stays in sync with the schema naturally (it is the documentation)
- Users are free to use any agent or editor to author plans
- PLAN_FORMAT.md doubles as human-readable schema documentation
- No interactive scaffolding for users who prefer wizard-style setup (acceptable trade-off)
