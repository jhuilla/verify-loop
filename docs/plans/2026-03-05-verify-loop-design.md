# verify-loop Design

## Overview

verify-loop is a TypeScript CLI that drives a multi-phase agentic development loop with first-class support for external verification tools. Each phase runs a configurable dev agent, then a configurable verifier. On failure, a configurable repair agent receives a structured failure bundle and the verifier re-runs. The cycle repeats until the verifier passes or retries are exhausted.

---

## Architecture

### Component breakdown

```
verify-loop/
├── src/
│   ├── cli.ts           # Entry point, arg parsing (commander)
│   ├── runner.ts        # Top-level loop orchestration
│   ├── phase.ts         # Single phase execution (dev→verify→repair cycle)
│   ├── agent.ts         # Agent command templating and subprocess execution
│   ├── verifier.ts      # Verifier execution, exit code interpretation, bundle extraction
│   ├── git.ts           # Pre-flight check, git add -A && commit
│   ├── state.ts         # Read/write .verify-loop/state.json
│   ├── config.ts        # Load and merge verify-loop.config.toml + env vars
│   └── plan.ts          # Parse and validate plan.toml
├── PLAN_FORMAT.md       # Schema guide for authoring plan.toml with an agent
└── adr/                 # Architecture Decision Records
```

### Data flow

```
cli.ts
  → config.ts (load config + env overrides)
  → plan.ts (parse plan.toml)
  → git.ts (pre-flight checks)
  → state.ts (check for existing run)
  → runner.ts
      → phase.ts (per phase)
          → agent.ts (DEV_CMD)
          → verifier.ts (VERIFY_CMD)
          → agent.ts (REPAIR_CMD) [on failure]
          → verifier.ts [repeat up to max_repair_retries]
      → git.ts (commit on phase pass)
      → state.ts (update state)
```

---

## Loop Behaviour

```
for each phase (in order):
  if verify = false:
    run DEV_CMD
    git add -A && git commit
    advance to next phase

  else:
    run DEV_CMD
    run VERIFY_CMD
      exit 0 → git add -A && git commit → advance to next phase
      exit 2 → abort (non-retriable error)
      exit 1 → enter repair loop:
          run REPAIR_CMD with repair bundle prepended to prompt
          run VERIFY_CMD
          exit 0 → commit → advance
          exit 2 → abort
          exit 1 → retry up to max_repair_retries, then abort
```

The verifier is the ground truth. The dev/repair agent exit code is not used to determine pass/fail — a non-zero agent exit does not abort the loop; the verifier decides.

---

## File Formats

### `plan.toml`

The plan file is committed to git. It defines phases and per-phase overrides only — no global defaults.

```toml
[[phase]]
name = "scaffold"
prompt = """
Scaffold a new Express service under packages/api...
"""
verify = false   # skip verification — tests not scaffolded yet

[[phase]]
name = "add-tests"
prompt = """
Add a Jest test suite and wire up the gate config to run it.
"""
verify = false   # gate config not ready until next phase

[[phase]]
name = "add-auth"
prompt = """
Add JWT authentication. Do not modify any test files.
"""
max_repair_retries = 5
verify_cmd = "gate run auth"

[[phase]]
name = "e2e"
prompt = """
Write Playwright end-to-end tests for the auth flow.
"""
verify_cmd = "gate run e2e"
repair_cmd = "codex exec --yolo -"
idle_timeout = 600
```

**Phase fields:**

| Field | Required | Default | Description |
|---|---|---|---|
| `name` | yes | — | Unique phase name; used in commit messages and state tracking |
| `prompt` | yes | — | Inline TOML multiline string passed to the dev agent |
| `verify` | no | `true` | Set to `false` to skip verification for this phase |
| `verify_cmd` | no | from config | Override verifier command for this phase |
| `dev_cmd` | no | from config | Override dev agent command for this phase |
| `repair_cmd` | no | from config | Override repair agent command for this phase |
| `max_repair_retries` | no | from config | Override max repair attempts for this phase |
| `idle_timeout` | no | from config | Override idle timeout (seconds) for this phase |
| `max_timeout` | no | from config | Override hard max timeout (seconds) for this phase |

No `[loop]` section is permitted in `plan.toml`. Global defaults live exclusively in `verify-loop.config.toml`.

---

### `verify-loop.config.toml`

Runtime config — optionally gitignored, environment-specific. All values overridable by environment variables (`VERIFY_LOOP_DEV_CMD`, `VERIFY_LOOP_REPAIR_CMD`, etc.).

```toml
dev_cmd    = "claude -p --dangerously-skip-permissions \"$(cat {prompt})\""
repair_cmd = "claude -p --dangerously-skip-permissions \"$(cat {prompt})\""
verify_cmd = "gate run"

max_repair_retries = 3
interactive_repair = false

idle_timeout = 300    # seconds — kill if no output for this long
max_timeout  = 7200   # seconds — hard kill regardless of output
```

**Override precedence (lowest to highest):**

```
verify-loop.config.toml  <  env vars  <  [[phase]] overrides
```

---

### Agent command templates

Agent commands are shell template strings with a `{prompt}` placeholder that resolves to a temp file path containing the prompt content:

```toml
# Reads from stdin
dev_cmd = "codex exec --yolo -"

# File path via flag
dev_cmd = "droid exec --skip-permissions-unsafe -f {prompt}"

# Inline via shell substitution
dev_cmd = "claude -p --dangerously-skip-permissions \"$(cat {prompt})\""
dev_cmd = "opencode run \"$(cat {prompt})\""
```

`{prompt}` is always a file path, never inline content. verify-loop wraps the resolved path in single quotes before substitution to prevent shell injection from unusual path characters.

---

## Verification Contract

The verifier command must honour the following exit code contract (compatible with gate):

- **0** — all checks passed
- **1** — one or more checks failed (retriable)
- **2** — configuration error or runtime error (non-retriable; aborts the loop)

On exit 1, verify-loop attempts to run `egate claude bundle <phase>` (or equivalent) to obtain a Claude repair bundle. The bundle is prepended to the repair agent's prompt. If the bundle command fails or is unavailable, a minimal fallback prompt is used instead.

---

## CLI Interface

```
verify-loop run              # run from the start (fails if incomplete run exists)
verify-loop run --reset      # discard previous state and run from scratch
verify-loop resume           # continue from last completed phase
verify-loop status           # print current state (phases, statuses, retry counts)
```

**Flags:**

```
--plan <path>          # default: ./plan.toml
--config <path>        # default: ./verify-loop.config.toml
--interactive-repair   # review repair bundle before passing to agent
--smart-resume         # on plan drift: continue using name-based matching (non-TTY)
--reset                # on plan drift: discard all state and start over (non-TTY)
```

---

## State File

`.verify-loop/state.json` — written after every meaningful event for crash-safe resume. Should be added to `.gitignore`.

```json
{
  "version": 1,
  "planHash": "a3f9c2...",
  "startedAt": "2026-03-05T10:00:00Z",
  "phases": [
    {
      "name": "scaffold",
      "status": "completed",
      "completedAt": "2026-03-05T10:04:12Z",
      "repairAttempts": 0
    },
    {
      "name": "add-auth",
      "status": "repairing",
      "startedAt": "2026-03-05T10:04:13Z",
      "repairAttempts": 2
    },
    {
      "name": "e2e",
      "status": "pending"
    }
  ]
}
```

**Phase statuses:** `pending` → `running` → `verifying` → `repairing` → `completed` | `failed`

`failed` is terminal — the loop aborts and prints a summary.

### Plan drift (plan.toml changed between sessions)

On `resume`, if the plan hash doesn't match, verify-loop detects drift and responds:

**Interactive (TTY):** prints a diff of changes and prompts:
```
  [s] smart-resume — continue using name-based matching
  [R] reset        — discard all state and start over
  [a] abort        — exit without changes
```

**Non-interactive:** requires `--smart-resume` or `--reset` flag; exits with error otherwise.

**Smart-resume reconciliation rules (name-based):**

| Phase in state | Phase in new plan | Result |
|---|---|---|
| `completed` | still present | keep `completed` |
| `completed` | removed | drop silently |
| `running` / `repairing` | removed | drop, find next pending by plan order |
| `running` / `repairing` | still present | reset to `pending` |
| not in state | new in plan | `pending` |

Renamed phases are treated as removed + added (reset to `pending`).

---

## Timeout Model

Two-layer timeouts apply to dev, repair, and verify subprocesses:

| Setting | Behaviour | Default |
|---|---|---|
| `idle_timeout` | Kill if no stdout/stderr output for N seconds | 300s |
| `max_timeout` | Hard kill regardless of output | 7200s |

Any stdout/stderr output from the subprocess resets the `idle_timeout` timer. This means any process that logs progress (gate streams to stderr; agents log to stdout) stays alive as long as it's working. A genuinely stuck process goes silent and is killed.

On timeout: SIGTERM → 3-second grace period → SIGKILL. The error message identifies which timeout fired (`idle` or `max`).

---

## Pre-flight Checks

Before the loop starts, verify-loop validates:

1. `plan.toml` exists and parses without errors
2. `verify-loop.config.toml` exists and is not group/world-writable
3. All phase prompt files exist (if external file references are used)
4. `{prompt}` placeholder is present in `dev_cmd` and `repair_cmd`
5. `.gitignore` covers common artifact patterns: `node_modules/`, `dist/`, `build/`, `.env`, `*.log`, coverage dirs, screenshot dirs — warn (not abort) if missing
6. `.verify-loop/` is in `.gitignore` — warn if not
7. Existing state file detected — offer `resume` or `--reset`

---

## Git Behaviour

On phase pass: `git add -A && git commit -m "verify-loop: complete phase <name>"`

`git add -A` respects `.gitignore` by design. The tool does not attempt to distinguish agent-authored files from side-effect files (e.g. `node_modules/` from `pnpm install`). Correct `.gitignore` hygiene is the user's responsibility; the pre-flight check assists with surfacing gaps before a long unattended run.

---

## Error Handling

**Exit codes (mirroring gate's contract):**
- `0` — all phases completed
- `1` — a phase failed after exhausting retries
- `2` — configuration error, missing file, permission error, or unexpected runtime error

**Per-situation behaviour:**

| Situation | Behaviour |
|---|---|
| `verify_cmd` exits 2 | Abort immediately, exit 2 |
| Retries exhausted | Mark phase `failed`, print attempt summary, exit 1 |
| Agent exits non-zero | Proceed to verify — verifier is ground truth |
| Bundle command fails | Log warning, use minimal fallback prompt |
| Plan file missing or invalid | Exit 2 with parse error and line number |
| Config file missing | Exit 2 |
| Config file world-writable | Exit 2, refuse to run |
| `{prompt}` missing from template | Exit 2 at startup |
| Git commit fails | Abort, exit 2 — state and git out of sync |
| SIGINT | Flush state, clean up temp files, exit 2 |

---

## Security

See ADR-011 and ADR-012 for full detail. Summary:

- Temp files created with `fs.mkdtemp()`, `0600` permissions, cleaned up on exit and SIGINT
- `{prompt}` always resolves to a quoted file path, never inline content
- Config file is checked for world/group-writable permissions at startup
- Repair bundle content is passed unsanitized to the repair agent — this is a known, accepted prompt injection risk. Use `--interactive-repair` in contexts where verifier output may include externally controlled strings.
- `plan.toml` is executed with agent-level permissions. Treat it with the same trust as code.

---

## Testing

**Unit tests** (pure functions, no subprocesses):
- `plan.ts` — TOML parsing, validation, `verify = false` handling
- `config.ts` — precedence resolution
- `state.ts` — status transitions, plan hash drift detection
- `agent.ts` — `{prompt}` substitution, quoting, missing placeholder detection

**Integration tests** (real subprocesses, stubbed agents and verifiers):
- Full loop scenarios: pass on first verify, pass after repair, exhaust retries, exit 2
- `--smart-resume` reconciliation against modified plan fixtures
- Pre-flight check scenarios
- SIGINT handling and temp file cleanup
- Timeout behaviour: idle and max

Test runner: **Vitest**. No mocking of Claude API or gate — stub agents are shell scripts with controlled exit codes.
