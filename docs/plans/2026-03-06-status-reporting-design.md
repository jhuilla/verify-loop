# Status Reporting Design

**Date:** 2026-03-06

## Overview

Improve observability while `verify-loop` is running via two complementary mechanisms:

1. **Verbose inline output** — the main loop emits rich, in-place status lines to stderr as it runs.
2. **`verify-loop monitor`** — a separate subcommand that streams change lines by polling `state.json`, suitable for a second terminal pane or tmux split.

No new runtime dependencies. Raw ANSI escape codes for cursor rewrites.

---

## Event system

### `LoopEvent` union type (added to `types.ts`)

```typescript
export type LoopEvent =
  | { type: 'phase:started';    phase: string; index: number; total: number }
  | { type: 'phase:verifying';  phase: string; index: number; total: number }
  | { type: 'phase:repairing';  phase: string; index: number; total: number; attempt: number; maxAttempts: number }
  | { type: 'phase:completed';  phase: string; index: number; total: number; elapsedMs: number }
  | { type: 'phase:failed';     phase: string; index: number; total: number; repairAttempts: number }
  | { type: 'loop:completed';   totalPhases: number; elapsedMs: number }
  | { type: 'loop:failed';      phase: string; repairAttempts: number }
  | { type: 'loop:aborted';     reason: string };
```

### Event-to-status mapping

| Event | Phase status set | Notes |
|---|---|---|
| `phase:started` | `running` | Dev agent begins |
| `phase:verifying` | `verifying` | Fires after dev agent and after each repair agent |
| `phase:repairing` | `repairing` | Fires once per repair attempt |
| `phase:completed` | `completed` | Verify passed (or verify=false) |
| `phase:failed` | `failed` | Retries exhausted or user skipped interactive repair |
| `loop:completed` | — | Runner exit 0, all phases done |
| `loop:failed` | — | Runner exit 1, phase failed after retries |
| `loop:aborted` | — | Runner exit 2: VerifierAbortError, UserAbortError, or unexpected error |

`pending` has no event — phases are pending before the loop touches them.

### Plumbing

- `RunOptions` gains `onEvent?: (e: LoopEvent) => void`
- `PhaseOptions` gains `onEvent`, `index`, `total`
- `runner.ts` threads `onEvent`, `index`, `total` into each `executePhase` call
- `phase.ts` emits events at each status transition alongside existing `onStateUpdate` calls
- `onStateUpdate` is unchanged — it handles persistence; `onEvent` is purely for display

---

## Section 2: Inline `StatusReporter` (`src/reporter.ts`)

The CLI instantiates `StatusReporter` and passes `reporter.onEvent` as the `onEvent` callback in `RunOptions`.

### Per-phase output

An interval timer rewrites the current stderr line every second using `\r`:

```text
[1/3] init  running    0:12 ▸▸▸
[1/3] init  verifying  0:23 ▸▸▸
[1/3] init  repairing (1/3)  0:45 ▸▸▸
[1/3] init  ✓ completed  1:02
[1/3] init  ✗ failed (3 repairs)  2:10
```

### Loop-level output

- `loop:completed`: print a summary table of all phases with status + elapsed, then total elapsed
- `loop:failed` / `loop:aborted`: print a reason line (replaces existing `console.error` calls in `runner.ts`)

### Implementation notes

- Spinner cycles through a small fixed frame array (`['▸  ', '▸▸ ', '▸▸▸']`) — no dep needed
- All output goes to `process.stderr` so stdout remains clean for piping
- TTY check: if `!process.stderr.isTTY`, skip `\r` rewrites and print plain lines (CI-safe)
- Settled lines (completed/failed) emit `\n` to commit the line before the next phase starts

---

## Section 3: `verify-loop monitor`

A new subcommand in `cli.ts`. No new files.

### Invocation

```text
verify-loop monitor [--state <path>] [--interval <ms>]
```

Defaults: `--state .verify-loop/state.json`, `--interval 500`.

### Behavior

- Polls `state.json` every N ms; diffs phase statuses against previous snapshot using `diffState(prev, next)`
- Prints an append-only line per detected change to stdout:

```text
[10:42:31] phase:started    [1/3] init
[10:42:31] phase:verifying  [1/3] init
[10:42:45] phase:repairing  [1/3] init  attempt 1/3
[10:43:02] phase:completed  [1/3] init
[10:43:02] phase:started    [2/3] auth
```

- Timestamps are local time (`HH:MM:SS`)
- Waits silently if `state.json` does not exist yet (safe to start monitor before `run`)
- Exits when all phases reach a terminal state or on Ctrl+C
- Prints a final summary line: `loop completed` / `loop failed at "init"` / `interrupted`

**Key difference from inline reporter:** append-only output — no cursor rewrites. Suitable for a second terminal pane, tmux split, or `tee` to a log file.

---

## Section 4: Testing

### New test files

- **`src/reporter.test.ts`**: feed events directly to `reporter.onEvent`, assert on captured stderr output. Cover TTY vs non-TTY, elapsed formatting, repair count display, summary table.
- **`src/monitor.test.ts`**: test `diffState(prev, next) → LoopEvent[]` as a pure function covering all status transitions. Test terminal state detection and "wait for file" behavior.

### Existing test updates

- **`src/runner.test.ts`**: add `onEvent` spy, assert events emitted at correct transitions with correct fields.
- **`src/phase.test.ts`**: same — assert `phase:started`, `phase:verifying`, `phase:repairing`, `phase:completed`, `phase:failed` at the right points.

No changes needed to `state.test.ts`, `git.test.ts`, or `verifier.test.ts`.
