# ADR-004: Split plan.toml from verify-loop.config.toml

## Status

Accepted

## Context

Two categories of configuration exist:

1. **What to build** — phase names, inline prompts, verifier per phase, phase-level retry overrides. This is project-level, should be committed to git, and is shared across a team.

2. **How to run it** — agent command templates (DEV_CMD, REPAIR_CMD, VERIFY_CMD), default retry limits, timeouts. This is environment-level, varies per developer or CI environment, and may contain flags like `--dangerously-skip-permissions` that should not be committed.

Combining both into a single file conflates authoring concerns with runtime concerns and makes the plan file impractical to share or commit safely.

## Decision

Split into two files:

- `plan.toml` — the plan; committed to git
- `verify-loop.config.toml` — runtime config; optionally gitignored

Environment variables override `verify-loop.config.toml` values, enabling clean CI integration without a config file on disk.

## Consequences

- The plan is portable and shareable independently of agent tooling choices
- Different developers or CI environments can use different agents without touching the plan
- `verify-loop.config.toml` can be added to `.gitignore` when agent commands contain sensitive flags
- Env var overrides (e.g. `VERIFY_LOOP_DEV_CMD=...`) make CI configuration straightforward
