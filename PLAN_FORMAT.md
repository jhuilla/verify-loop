# plan.toml Format Guide

Use this guide with your preferred agent to generate a `plan.toml` for your project. Point your agent at this file and describe what you want built.

## Overview

`plan.toml` defines the phases of your verify-loop. Each phase runs a dev agent, then optionally a verifier. Global defaults (agent commands, timeouts, retries) live in `verify-loop.config.toml`.

## Full Example

```toml
[[phase]]
name = "scaffold"
prompt = """
You are working in a TypeScript monorepo. Scaffold a new Express service
under packages/api with: src/index.ts, src/routes/, package.json, tsconfig.json.
Do not add tests yet.
"""
verify = false   # no tests exist yet — skip verification

[[phase]]
name = "add-tests"
prompt = """
Add a Vitest test suite under packages/api/src/__tests__/.
Wire up gate to run it: gate run test
"""
verify = false   # gate config being set up this phase

[[phase]]
name = "add-auth"
prompt = """
Add JWT authentication middleware. Use packages/shared/auth utilities.
Do not modify existing tests.
"""
max_repair_retries = 5
verify_cmd = "gate run auth"

[[phase]]
name = "e2e"
prompt = """
Write Playwright end-to-end tests for the login flow under e2e/.
"""
verify_cmd = "gate run e2e"
repair_cmd = "codex exec --yolo -"
idle_timeout = 600
```

## Phase Fields

| Field | Required | Type | Default | Description |
|---|---|---|---|---|
| `name` | yes | string | — | Unique identifier used in commit messages and state tracking |
| `prompt` | yes | string | — | Full instructions for the dev agent (inline multiline string) |
| `verify` | no | bool | `true` | Set `false` to skip verification for this phase |
| `verify_cmd` | no | string | from config | Override verifier command for this phase |
| `dev_cmd` | no | string | from config | Override dev agent command for this phase |
| `repair_cmd` | no | string | from config | Override repair agent command for this phase |
| `max_repair_retries` | no | int | from config | Max repair attempts before the loop aborts |
| `idle_timeout` | no | int (seconds) | from config | Kill subprocess if no output for this long |
| `max_timeout` | no | int (seconds) | from config | Hard kill after this long regardless of output |

## Rules

- No `[loop]` section is permitted — global defaults belong in `verify-loop.config.toml`
- Phase names must be unique within a plan
- Use `verify = false` for early phases before tests or gate are configured
- Prompts should be self-contained — agents have no memory of previous phases
- Verifier commands must honour the exit code contract: 0 = pass, 1 = fail (retriable), 2 = error (abort)

## Agent Command Templates

Agent commands use `{prompt}` as a placeholder for a temp file path containing the prompt:

```toml
# Reads prompt from file path (flag)
dev_cmd = "droid exec --skip-permissions-unsafe -f {prompt}"

# Reads prompt via shell substitution
dev_cmd = "claude -p --dangerously-skip-permissions \"$(cat {prompt})\""

# Reads from stdin (no {prompt} needed)
dev_cmd = "codex exec --yolo -"
```

## verify-loop.config.toml

Create this file alongside `plan.toml` (optionally add to `.gitignore`):

```toml
dev_cmd    = "claude -p --dangerously-skip-permissions \"$(cat {prompt})\""
repair_cmd = "claude -p --dangerously-skip-permissions \"$(cat {prompt})\""
verify_cmd = "gate run"

max_repair_retries = 3
interactive_repair = false

idle_timeout = 300    # seconds
max_timeout  = 7200   # seconds
```
