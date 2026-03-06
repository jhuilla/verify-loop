# Status Reporting Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add verbose inline status reporting and a `verify-loop monitor` subcommand for live observability while the loop runs.

**Architecture:** A `LoopEvent` union type flows from `phase.ts` → `runner.ts` → `cli.ts` via an optional `onEvent` callback. `StatusReporter` (new `src/reporter.ts`) consumes events and writes in-place ANSI output to stderr. `src/monitor.ts` provides a pure `diffState` function and a `runMonitor` polling loop for a second terminal pane. No new runtime dependencies.

**Tech Stack:** TypeScript, Node.js built-ins only (no new deps), Vitest.

---

### Task 1: Add `LoopEvent` type to `types.ts`

**Files:**
- Modify: `src/types.ts`

**Step 1: Append the union type**

Add to the end of `src/types.ts`:

```typescript
export type LoopEvent =
  | { type: 'phase:started';   phase: string; index: number; total: number }
  | { type: 'phase:verifying'; phase: string; index: number; total: number }
  | { type: 'phase:repairing'; phase: string; index: number; total: number; attempt: number; maxAttempts: number }
  | { type: 'phase:completed'; phase: string; index: number; total: number; elapsedMs: number }
  | { type: 'phase:failed';    phase: string; index: number; total: number; repairAttempts: number }
  | { type: 'loop:completed';  totalPhases: number; elapsedMs: number }
  | { type: 'loop:failed';     phase: string; repairAttempts: number }
  | { type: 'loop:aborted';    reason: string };
```

**Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors

**Step 3: Commit**

```bash
git add src/types.ts
git commit -m "feat: add LoopEvent union type"
```

---

### Task 2: Add `onEvent` plumbing to `phase.ts`

**Files:**
- Modify: `src/phase.ts`
- Modify: `src/phase.test.ts`

**Step 1: Write failing tests**

Add to `src/phase.test.ts` — first add `LoopEvent` to the import:

```typescript
import type { ResolvedPhase, PhaseState, LoopEvent } from './types.js';
```

Then add a new describe block at the end:

```typescript
describe('onEvent emissions', () => {
  it('emits phase:started and phase:completed for verify=false phase', async () => {
    const events: LoopEvent[] = [];
    const phase = { ...basePhase, verify: false };
    await executePhase(phase, baseState, {
      onStateUpdate: vi.fn(),
      interactiveRepair: false,
      onEvent: (e) => events.push(e),
      index: 0,
      total: 3,
    });
    expect(events[0]).toMatchObject({ type: 'phase:started', phase: 'test-phase', index: 0, total: 3 });
    const last = events[events.length - 1];
    expect(last).toMatchObject({ type: 'phase:completed', phase: 'test-phase', index: 0, total: 3 });
    expect(last).toHaveProperty('elapsedMs');
  });

  it('emits phase:verifying after dev agent', async () => {
    const events: LoopEvent[] = [];
    await executePhase(basePhase, baseState, {
      onStateUpdate: vi.fn(),
      interactiveRepair: false,
      onEvent: (e) => events.push(e),
      index: 1,
      total: 2,
    });
    expect(events.map(e => e.type)).toContain('phase:verifying');
  });

  it('emits phase:repairing with attempt and maxAttempts on each retry', async () => {
    const events: LoopEvent[] = [];
    const phase: ResolvedPhase = { ...basePhase, verify_cmd: 'false', max_repair_retries: 2 };
    await executePhase(phase, baseState, {
      onStateUpdate: vi.fn(),
      interactiveRepair: false,
      onEvent: (e) => events.push(e),
      index: 0,
      total: 1,
    });
    const repairEvents = events.filter(e => e.type === 'phase:repairing') as Extract<LoopEvent, { type: 'phase:repairing' }>[];
    expect(repairEvents).toHaveLength(2);
    expect(repairEvents[0]).toMatchObject({ attempt: 1, maxAttempts: 2 });
    expect(repairEvents[1]).toMatchObject({ attempt: 2, maxAttempts: 2 });
  });

  it('emits phase:failed when retries exhausted', async () => {
    const events: LoopEvent[] = [];
    const phase: ResolvedPhase = { ...basePhase, verify_cmd: 'false', max_repair_retries: 1 };
    await executePhase(phase, baseState, {
      onStateUpdate: vi.fn(),
      interactiveRepair: false,
      onEvent: (e) => events.push(e),
      index: 0,
      total: 1,
    });
    expect(events[events.length - 1]).toMatchObject({ type: 'phase:failed', repairAttempts: 1 });
  });

  it('emits phase:verifying again after each repair', async () => {
    const events: LoopEvent[] = [];
    const phase: ResolvedPhase = { ...basePhase, verify_cmd: 'false', max_repair_retries: 2 };
    await executePhase(phase, baseState, {
      onStateUpdate: vi.fn(),
      interactiveRepair: false,
      onEvent: (e) => events.push(e),
      index: 0,
      total: 1,
    });
    // verifying fires once initially, then once per repair attempt
    const verifyCount = events.filter(e => e.type === 'phase:verifying').length;
    expect(verifyCount).toBe(3); // initial + 2 repair verifies
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `npm test -- --reporter=verbose src/phase.test.ts`
Expected: FAIL — `onEvent` is not a known field on `PhaseOptions`

**Step 3: Update `PhaseOptions` interface in `phase.ts`**

Add three optional fields to `PhaseOptions`:

```typescript
export interface PhaseOptions {
  onStateUpdate: (state: PhaseState) => void;
  interactiveRepair: boolean;
  onEvent?: (e: LoopEvent) => void;
  index?: number;
  total?: number;
}
```

Also update the import at the top of `phase.ts`:

```typescript
import type { ResolvedPhase, PhaseState, LoopEvent } from './types.js';
```

**Step 4: Add emit helper and `phaseStartMs` inside `executePhase`**

Right after the `update` helper, add:

```typescript
const emit = (e: LoopEvent) => opts.onEvent?.(e);
const idx = opts.index ?? 0;
const tot = opts.total ?? 1;
const phaseStartMs = Date.now();
```

**Step 5: Add emit calls at each status transition**

After `update({ status: 'running', startedAt: new Date().toISOString() })`:
```typescript
emit({ type: 'phase:started', phase: phase.name, index: idx, total: tot });
```

Before `return update({ status: 'completed', ... })` on the `verify=false` path:
```typescript
emit({ type: 'phase:completed', phase: phase.name, index: idx, total: tot, elapsedMs: Date.now() - phaseStartMs });
```

After `update({ status: 'verifying' })` (the first one, before the repair loop):
```typescript
emit({ type: 'phase:verifying', phase: phase.name, index: idx, total: tot });
```

Before `return update({ status: 'completed', ... })` on the first verify-pass path:
```typescript
emit({ type: 'phase:completed', phase: phase.name, index: idx, total: tot, elapsedMs: Date.now() - phaseStartMs });
```

Inside the repair loop, after `update({ status: 'repairing', repairAttempts: attempt })`:
```typescript
emit({ type: 'phase:repairing', phase: phase.name, index: idx, total: tot, attempt, maxAttempts: phase.max_repair_retries });
```

After `update({ status: 'verifying' })` inside the repair loop:
```typescript
emit({ type: 'phase:verifying', phase: phase.name, index: idx, total: tot });
```

Before `return update({ status: 'completed', ... })` inside the repair loop:
```typescript
emit({ type: 'phase:completed', phase: phase.name, index: idx, total: tot, elapsedMs: Date.now() - phaseStartMs });
```

Before `return update({ status: 'failed' })` at the end (after repair loop exhausted):
```typescript
emit({ type: 'phase:failed', phase: phase.name, index: idx, total: tot, repairAttempts: state.repairAttempts });
```

Also before the interactive-repair `return update({ status: 'failed' })` inside the `if (action === 'skip')` branch:
```typescript
emit({ type: 'phase:failed', phase: phase.name, index: idx, total: tot, repairAttempts: state.repairAttempts });
```

**Step 6: Run tests**

Run: `npm test -- --reporter=verbose src/phase.test.ts`
Expected: all pass

**Step 7: Run all tests**

Run: `npm test`
Expected: all pass

**Step 8: Commit**

```bash
git add src/phase.ts src/phase.test.ts
git commit -m "feat: emit LoopEvents from executePhase"
```

---

### Task 3: Add `onEvent` plumbing to `runner.ts`

**Files:**
- Modify: `src/runner.ts`
- Modify: `src/runner.test.ts`

**Step 1: Write failing tests**

Add to `src/runner.test.ts` — first add `LoopEvent` to the import:

```typescript
import type { Config, LoopEvent } from './types.js';
```

Then add a new describe block at the end:

```typescript
describe('onEvent emissions', () => {
  it('emits phase:started and loop:completed for a successful single-phase run', async () => {
    const events: LoopEvent[] = [];
    const plan = { phases: [{ name: 'a', prompt: 'p', verify: false }] };
    await run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn(), onEvent: (e) => events.push(e) });
    expect(events.some(e => e.type === 'phase:started')).toBe(true);
    expect(events[events.length - 1]).toMatchObject({ type: 'loop:completed', totalPhases: 1 });
    expect(events[events.length - 1]).toHaveProperty('elapsedMs');
  });

  it('emits loop:failed when a phase exhausts retries', async () => {
    const events: LoopEvent[] = [];
    const plan = { phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'false' }] };
    await run({
      plan,
      config: { ...baseConfig, max_repair_retries: 0 },
      statePath: STATE,
      onCommit: vi.fn(),
      onEvent: (e) => events.push(e),
    });
    expect(events[events.length - 1]).toMatchObject({ type: 'loop:failed', phase: 'a' });
  });

  it('emits loop:aborted when verifier exits 2', async () => {
    const events: LoopEvent[] = [];
    const plan = { phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'exit 2' }] };
    await run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn(), onEvent: (e) => events.push(e) });
    expect(events[events.length - 1]).toMatchObject({ type: 'loop:aborted' });
    expect((events[events.length - 1] as Extract<LoopEvent, { type: 'loop:aborted' }>).reason).toBeTruthy();
  });

  it('passes correct index and total across multiple phases', async () => {
    const events: LoopEvent[] = [];
    const plan = {
      phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
        { name: 'c', prompt: 'p', verify: false },
      ]
    };
    await run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn(), onEvent: (e) => events.push(e) });
    const started = events.filter(e => e.type === 'phase:started') as Extract<LoopEvent, { type: 'phase:started' }>[];
    expect(started).toHaveLength(3);
    expect(started[0]).toMatchObject({ index: 0, total: 3 });
    expect(started[1]).toMatchObject({ index: 1, total: 3 });
    expect(started[2]).toMatchObject({ index: 2, total: 3 });
  });

  it('does not throw when onEvent is not provided', async () => {
    const plan = { phases: [{ name: 'a', prompt: 'p', verify: false }] };
    await expect(
      run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn() })
    ).resolves.toBe(0);
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `npm test -- --reporter=verbose src/runner.test.ts`
Expected: FAIL — `onEvent` is not a known field on `RunOptions`

**Step 3: Update `RunOptions` in `runner.ts`**

Add to `RunOptions`:
```typescript
onEvent?: (e: LoopEvent) => void;
```

Update the import:
```typescript
import type { Config, Plan, PhaseState, LoopState, LoopEvent } from './types.js';
```

**Step 4: Update the `run` function body**

At the top of `run`, extract `onEvent` and add timing:

```typescript
const { plan, config, statePath, onCommit, onEvent } = opts;
const total = plan.phases.length;
const loopStartMs = Date.now();
```

In the `for` loop, update the `executePhase` call to pass `onEvent`, `index`, and `total`:

```typescript
const result = await executePhase(resolved, phaseState, {
  onStateUpdate,
  interactiveRepair: config.interactive_repair,
  onEvent,
  index: plan.phases.indexOf(phase),
  total,
});
```

Replace the three `console.error` / `console.log` calls with event emissions:

```typescript
// Where it was: console.error(`\nverify-loop: phase "${phase.name}" failed...`); return 1;
onEvent?.({ type: 'loop:failed', phase: phase.name, repairAttempts: result.repairAttempts });
return 1;

// Where it was: console.error(`\nverify-loop: aborting — ${err.message}`); return 2;
onEvent?.({ type: 'loop:aborted', reason: err.message });
return 2;

// Where it was: console.error(`\nverify-loop: unexpected error...`); return 2;
onEvent?.({ type: 'loop:aborted', reason: `unexpected error in phase "${phase.name}": ${msg}` });
return 2;

// Where it was: console.log('\nverify-loop: all phases complete.'); return 0;
onEvent?.({ type: 'loop:completed', totalPhases: total, elapsedMs: Date.now() - loopStartMs });
return 0;
```

**Step 5: Run tests**

Run: `npm test -- --reporter=verbose src/runner.test.ts`
Expected: all pass including new onEvent tests

**Step 6: Run all tests**

Run: `npm test`
Expected: all pass

**Step 7: Commit**

```bash
git add src/runner.ts src/runner.test.ts
git commit -m "feat: emit LoopEvents from runner, remove direct console calls"
```

---

### Task 4: Create `StatusReporter`

**Files:**
- Create: `src/reporter.ts`
- Create: `src/reporter.test.ts`

**Step 1: Write failing tests**

Create `src/reporter.test.ts`:

```typescript
import { describe, it, expect, vi } from 'vitest';
import { StatusReporter } from './reporter.js';
import type { LoopEvent } from './types.js';

function makeReporter(isTTY = false) {
  const written: string[] = [];
  const stderr = { write: (s: string) => { written.push(s); }, isTTY } as unknown as NodeJS.WriteStream;
  const reporter = new StatusReporter(stderr);
  return { reporter, written };
}

describe('StatusReporter (non-TTY)', () => {
  it('prints a phase:started line', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 3 });
    const out = written.join('');
    expect(out).toContain('[1/3]');
    expect(out).toContain('init');
    expect(out).toContain('running');
  });

  it('prints phase:verifying line', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:verifying', phase: 'init', index: 0, total: 1 });
    expect(written.join('')).toContain('verifying');
  });

  it('prints phase:repairing line with attempt/maxAttempts', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:repairing', phase: 'init', index: 0, total: 1, attempt: 2, maxAttempts: 3 });
    const out = written.join('');
    expect(out).toContain('repairing');
    expect(out).toContain('2/3');
  });

  it('prints settled completed line with elapsed time', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:completed', phase: 'init', index: 0, total: 1, elapsedMs: 62000 });
    const out = written.join('');
    expect(out).toContain('✓');
    expect(out).toContain('completed');
    expect(out).toContain('1:02');
  });

  it('prints settled failed line with repair count', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:failed', phase: 'init', index: 0, total: 1, repairAttempts: 2 });
    const out = written.join('');
    expect(out).toContain('✗');
    expect(out).toContain('2 repair');
  });

  it('prints summary table and total elapsed on loop:completed', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'a', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:completed', phase: 'a', index: 0, total: 1, elapsedMs: 5000 });
    reporter.onEvent({ type: 'loop:completed', totalPhases: 1, elapsedMs: 6000 });
    const out = written.join('');
    expect(out).toContain('Total:');
    expect(out).toContain('0:06');
  });

  it('prints loop:failed message', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'a', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:failed', phase: 'a', index: 0, total: 1, repairAttempts: 1 });
    reporter.onEvent({ type: 'loop:failed', phase: 'a', repairAttempts: 1 });
    const out = written.join('');
    expect(out).toMatch(/failed.*"a"/);
  });

  it('prints loop:aborted message', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'loop:aborted', reason: 'Verifier returned exit code 2 for phase "x".' });
    const out = written.join('');
    expect(out).toMatch(/aborting|aborted|Verifier/i);
  });
});

describe('StatusReporter (TTY)', () => {
  it('uses \\r for in-place rewrite on tick', () => {
    const { reporter, written } = makeReporter(true);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.tick();
    expect(written.some(s => s.startsWith('\r'))).toBe(true);
  });

  it('emits \\n to settle the line on phase:completed', () => {
    const { reporter, written } = makeReporter(true);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:completed', phase: 'init', index: 0, total: 1, elapsedMs: 5000 });
    expect(written.some(s => s.endsWith('\n'))).toBe(true);
  });
});

describe('StatusReporter.formatElapsed', () => {
  it('formats 0ms as 0:00', () => {
    const { reporter } = makeReporter();
    expect(reporter.formatElapsed(0)).toBe('0:00');
  });

  it('formats 61000ms as 1:01', () => {
    const { reporter } = makeReporter();
    expect(reporter.formatElapsed(61000)).toBe('1:01');
  });

  it('formats 3661000ms as 61:01', () => {
    const { reporter } = makeReporter();
    expect(reporter.formatElapsed(3661000)).toBe('61:01');
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `npm test -- --reporter=verbose src/reporter.test.ts`
Expected: FAIL — cannot find module `./reporter.js`

**Step 3: Implement `src/reporter.ts`**

```typescript
import type { LoopEvent } from './types.js';

const SPINNER_FRAMES = ['▸  ', '▸▸ ', '▸▸▸'];

interface PhaseRecord {
  phase: string;
  index: number;
  total: number;
  label: string;
  startMs: number;
  elapsedMs?: number;
  repairAttempts?: number;
}

export class StatusReporter {
  private stderr: NodeJS.WriteStream;
  private records = new Map<string, PhaseRecord>();
  private current: PhaseRecord | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private spinnerFrame = 0;

  constructor(stderr: NodeJS.WriteStream = process.stderr) {
    this.stderr = stderr;
  }

  onEvent = (e: LoopEvent): void => {
    switch (e.type) {
      case 'phase:started': {
        const rec: PhaseRecord = {
          phase: e.phase, index: e.index, total: e.total,
          label: 'running', startMs: Date.now(),
        };
        this.records.set(e.phase, rec);
        this.current = rec;
        if (this.stderr.isTTY) {
          this.startTimer();
        } else {
          this.writeLine(this.renderLine(rec));
        }
        break;
      }
      case 'phase:verifying': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.label = 'verifying';
        if (!this.stderr.isTTY) this.writeLine(this.renderLine(rec));
        break;
      }
      case 'phase:repairing': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.label = `repairing (${e.attempt}/${e.maxAttempts})`;
        if (!this.stderr.isTTY) this.writeLine(this.renderLine(rec));
        break;
      }
      case 'phase:completed': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.elapsedMs = e.elapsedMs;
        this.stopTimer();
        const line = `${this.prefix(rec)}  ✓ completed  ${this.formatElapsed(e.elapsedMs)}`;
        if (this.stderr.isTTY) {
          this.stderr.write(`\r${line}\n`);
        } else {
          this.writeLine(line);
        }
        this.current = null;
        break;
      }
      case 'phase:failed': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.repairAttempts = e.repairAttempts;
        this.stopTimer();
        const repairs = e.repairAttempts > 0
          ? `  (${e.repairAttempts} repair${e.repairAttempts > 1 ? 's' : ''})`
          : '';
        const elapsed = this.formatElapsed(Date.now() - rec.startMs);
        const line = `${this.prefix(rec)}  ✗ failed${repairs}  ${elapsed}`;
        if (this.stderr.isTTY) {
          this.stderr.write(`\r${line}\n`);
        } else {
          this.writeLine(line);
        }
        this.current = null;
        break;
      }
      case 'loop:completed': {
        this.writeLine('');
        for (const rec of this.records.values()) {
          const icon = rec.elapsedMs != null ? '✓' : '✗';
          const elapsed = rec.elapsedMs != null ? this.formatElapsed(rec.elapsedMs) : '';
          const repairs = rec.repairAttempts != null && rec.repairAttempts > 0
            ? `  (${rec.repairAttempts} repair${rec.repairAttempts > 1 ? 's' : ''})`
            : '';
          this.writeLine(`  ${icon} ${rec.phase.padEnd(20)} ${elapsed}${repairs}`);
        }
        this.writeLine('─'.repeat(40));
        this.writeLine(`  Total: ${this.formatElapsed(e.elapsedMs)}`);
        this.writeLine('');
        break;
      }
      case 'loop:failed': {
        this.writeLine(`\nverify-loop: phase "${e.phase}" failed after ${e.repairAttempts} repair attempt(s).`);
        break;
      }
      case 'loop:aborted': {
        this.writeLine(`\nverify-loop: aborting — ${e.reason}`);
        break;
      }
    }
  };

  // Exposed for testing and for the internal timer
  tick(): void {
    const rec = this.current;
    if (!rec) return;
    const elapsed = this.formatElapsed(Date.now() - rec.startMs);
    const spinner = SPINNER_FRAMES[this.spinnerFrame % SPINNER_FRAMES.length];
    this.spinnerFrame++;
    this.stderr.write(`\r${this.renderLine(rec, elapsed, spinner)}`);
  }

  formatElapsed(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, '0')}`;
  }

  private prefix(rec: PhaseRecord): string {
    return `[${rec.index + 1}/${rec.total}] ${rec.phase}`;
  }

  private renderLine(rec: PhaseRecord, elapsed?: string, spinner?: string): string {
    const e = elapsed ?? this.formatElapsed(Date.now() - rec.startMs);
    const s = spinner ?? '';
    return `${this.prefix(rec)}  ${rec.label}  ${e} ${s}`.trimEnd();
  }

  private writeLine(s: string): void {
    this.stderr.write(s + '\n');
  }

  private startTimer(): void {
    this.tick(); // immediate first frame
    this.timer = setInterval(() => this.tick(), 1000);
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
```

**Step 4: Run tests**

Run: `npm test -- --reporter=verbose src/reporter.test.ts`
Expected: all pass

**Step 5: Run all tests**

Run: `npm test`
Expected: all pass

**Step 6: Commit**

```bash
git add src/reporter.ts src/reporter.test.ts
git commit -m "feat: add StatusReporter for verbose inline output"
```

---

### Task 5: Wire `StatusReporter` into `cli.ts`

**Files:**
- Modify: `src/cli.ts`

**Step 1: Add import**

Near the top of `src/cli.ts`, add:

```typescript
import { StatusReporter } from './reporter.js';
```

**Step 2: Instantiate reporter and pass `onEvent` to `run`**

In `runLoop`, just before the `return run(...)` call, add:

```typescript
const reporter = new StatusReporter();
```

Then update the `run(...)` call to include `onEvent`:

```typescript
return run({
  plan,
  config,
  statePath: STATE_PATH,
  planContent,
  onCommit: (phaseName) => commitPhase(phaseName),
  onEvent: (e) => reporter.onEvent(e),
});
```

**Step 3: Build**

Run: `npm run build`
Expected: no errors, `dist/cli.js` produced

**Step 4: Run all tests**

Run: `npm test`
Expected: all pass

**Step 5: Commit**

```bash
git add src/cli.ts
git commit -m "feat: wire StatusReporter into CLI"
```

---

### Task 6: Create `diffState` and `monitor.ts`

**Files:**
- Create: `src/monitor.ts`
- Create: `src/monitor.test.ts`

**Step 1: Write failing tests**

Create `src/monitor.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { diffState, isTerminalState } from './monitor.js';
import type { LoopState } from './types.js';

function makeState(phases: Array<{ name: string; status: string; repairAttempts?: number; startedAt?: string; completedAt?: string }>): LoopState {
  return {
    version: 1,
    planHash: 'abc',
    startedAt: new Date().toISOString(),
    phases: phases.map(p => ({
      name: p.name,
      status: p.status as any,
      repairAttempts: p.repairAttempts ?? 0,
      startedAt: p.startedAt,
      completedAt: p.completedAt,
    })),
  };
}

describe('diffState', () => {
  it('emits phase:started when a phase becomes running', () => {
    const prev = makeState([{ name: 'a', status: 'pending' }]);
    const next = makeState([{ name: 'a', status: 'running' }]);
    const events = diffState(prev, next, 1);
    expect(events).toContainEqual(expect.objectContaining({ type: 'phase:started', phase: 'a', index: 0, total: 1 }));
  });

  it('emits phase:verifying when a phase becomes verifying', () => {
    const prev = makeState([{ name: 'a', status: 'running' }]);
    const next = makeState([{ name: 'a', status: 'verifying' }]);
    const events = diffState(prev, next, 2);
    expect(events).toContainEqual(expect.objectContaining({ type: 'phase:verifying', phase: 'a', total: 2 }));
  });

  it('emits phase:repairing with attempt count when status becomes repairing', () => {
    const prev = makeState([{ name: 'a', status: 'verifying', repairAttempts: 0 }]);
    const next = makeState([{ name: 'a', status: 'repairing', repairAttempts: 1 }]);
    const events = diffState(prev, next, 1);
    expect(events).toContainEqual(expect.objectContaining({ type: 'phase:repairing', attempt: 1 }));
  });

  it('emits phase:repairing again when repairAttempts increments (repairing → verifying → repairing)', () => {
    const prev = makeState([{ name: 'a', status: 'repairing', repairAttempts: 1 }]);
    const next = makeState([{ name: 'a', status: 'repairing', repairAttempts: 2 }]);
    const events = diffState(prev, next, 1);
    expect(events).toContainEqual(expect.objectContaining({ type: 'phase:repairing', attempt: 2 }));
  });

  it('emits phase:completed with computed elapsedMs', () => {
    const startedAt = new Date(Date.now() - 5000).toISOString();
    const completedAt = new Date().toISOString();
    const prev = makeState([{ name: 'a', status: 'verifying' }]);
    const next = makeState([{ name: 'a', status: 'completed', startedAt, completedAt }]);
    const events = diffState(prev, next, 1);
    const ev = events.find(e => e.type === 'phase:completed') as any;
    expect(ev).toBeDefined();
    expect(ev.elapsedMs).toBeGreaterThan(4000);
  });

  it('emits phase:failed when a phase fails', () => {
    const prev = makeState([{ name: 'a', status: 'repairing', repairAttempts: 2 }]);
    const next = makeState([{ name: 'a', status: 'failed', repairAttempts: 2 }]);
    const events = diffState(prev, next, 1);
    expect(events).toContainEqual(expect.objectContaining({ type: 'phase:failed', repairAttempts: 2 }));
  });

  it('returns no events when nothing changed', () => {
    const state = makeState([{ name: 'a', status: 'running' }]);
    expect(diffState(state, state, 1)).toHaveLength(0);
  });

  it('handles multiple phases independently', () => {
    const prev = makeState([{ name: 'a', status: 'completed' }, { name: 'b', status: 'pending' }]);
    const next = makeState([{ name: 'a', status: 'completed' }, { name: 'b', status: 'running' }]);
    const events = diffState(prev, next, 2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'phase:started', phase: 'b', index: 1, total: 2 });
  });
});

describe('isTerminalState', () => {
  it('returns true when all phases are completed', () => {
    const state = makeState([{ name: 'a', status: 'completed' }, { name: 'b', status: 'completed' }]);
    expect(isTerminalState(state)).toBe(true);
  });

  it('returns true when any phase is failed', () => {
    const state = makeState([{ name: 'a', status: 'failed' }, { name: 'b', status: 'pending' }]);
    expect(isTerminalState(state)).toBe(true);
  });

  it('returns false when a phase is still running', () => {
    const state = makeState([{ name: 'a', status: 'running' }]);
    expect(isTerminalState(state)).toBe(false);
  });

  it('returns false for empty phases list', () => {
    const state = makeState([]);
    expect(isTerminalState(state)).toBe(false);
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `npm test -- --reporter=verbose src/monitor.test.ts`
Expected: FAIL — cannot find module `./monitor.js`

**Step 3: Implement `src/monitor.ts`**

```typescript
import { readState } from './state.js';
import type { LoopState, LoopEvent } from './types.js';

export function diffState(prev: LoopState, next: LoopState, total: number): LoopEvent[] {
  const events: LoopEvent[] = [];

  for (let i = 0; i < next.phases.length; i++) {
    const n = next.phases[i];
    const p = prev.phases.find(ph => ph.name === n.name);
    const prevStatus = p?.status ?? 'pending';
    const prevRepairs = p?.repairAttempts ?? 0;

    const statusChanged = prevStatus !== n.status;
    const repairsChanged = prevRepairs !== n.repairAttempts;

    if (!statusChanged && !repairsChanged) continue;

    switch (n.status) {
      case 'running':
        if (statusChanged) events.push({ type: 'phase:started', phase: n.name, index: i, total });
        break;
      case 'verifying':
        if (statusChanged) events.push({ type: 'phase:verifying', phase: n.name, index: i, total });
        break;
      case 'repairing':
        if (statusChanged || repairsChanged) {
          events.push({ type: 'phase:repairing', phase: n.name, index: i, total, attempt: n.repairAttempts, maxAttempts: 0 });
        }
        break;
      case 'completed': {
        if (statusChanged) {
          const elapsedMs = n.startedAt && n.completedAt
            ? new Date(n.completedAt).getTime() - new Date(n.startedAt).getTime()
            : 0;
          events.push({ type: 'phase:completed', phase: n.name, index: i, total, elapsedMs });
        }
        break;
      }
      case 'failed':
        if (statusChanged) events.push({ type: 'phase:failed', phase: n.name, index: i, total, repairAttempts: n.repairAttempts });
        break;
    }
  }

  return events;
}

export function isTerminalState(state: LoopState): boolean {
  if (state.phases.length === 0) return false;
  return state.phases.every(p => p.status === 'completed') ||
    state.phases.some(p => p.status === 'failed');
}

function formatTimestamp(): string {
  const now = new Date();
  const hh = now.getHours().toString().padStart(2, '0');
  const mm = now.getMinutes().toString().padStart(2, '0');
  const ss = now.getSeconds().toString().padStart(2, '0');
  return `[${hh}:${mm}:${ss}]`;
}

function formatEvent(e: LoopEvent, total: number): string {
  const ts = formatTimestamp();
  switch (e.type) {
    case 'phase:started':
      return `${ts} phase:started    [${e.index + 1}/${total}] ${e.phase}`;
    case 'phase:verifying':
      return `${ts} phase:verifying  [${e.index + 1}/${total}] ${e.phase}`;
    case 'phase:repairing':
      return `${ts} phase:repairing  [${e.index + 1}/${total}] ${e.phase}  attempt ${e.attempt}`;
    case 'phase:completed':
      return `${ts} phase:completed  [${e.index + 1}/${total}] ${e.phase}`;
    case 'phase:failed':
      return `${ts} phase:failed     [${e.index + 1}/${total}] ${e.phase}`;
    default:
      return '';
  }
}

export async function runMonitor(statePath: string, intervalMs: number): Promise<void> {
  let prev: LoopState | null = null;
  let interrupted = false;

  process.on('SIGINT', () => { interrupted = true; });

  return new Promise(resolve => {
    const poll = () => {
      if (interrupted) {
        console.log('interrupted');
        resolve();
        return;
      }

      const next = readState(statePath);
      if (!next) {
        setTimeout(poll, intervalMs);
        return;
      }

      const total = next.phases.length;
      const fakePrev: LoopState = prev ?? { ...next, phases: [] };
      const events = diffState(fakePrev, next, total);
      prev = next;

      for (const e of events) {
        const line = formatEvent(e, total);
        if (line) console.log(line);
      }

      if (isTerminalState(next)) {
        const allDone = next.phases.every(p => p.status === 'completed');
        const failed = next.phases.find(p => p.status === 'failed');
        if (allDone) {
          console.log('verify-loop: loop completed');
        } else if (failed) {
          console.log(`verify-loop: loop failed at "${failed.name}"`);
        }
        resolve();
        return;
      }

      setTimeout(poll, intervalMs);
    };

    setTimeout(poll, intervalMs);
  });
}
```

**Step 4: Run tests**

Run: `npm test -- --reporter=verbose src/monitor.test.ts`
Expected: all pass

**Step 5: Run all tests**

Run: `npm test`
Expected: all pass

**Step 6: Commit**

```bash
git add src/monitor.ts src/monitor.test.ts
git commit -m "feat: add diffState and runMonitor"
```

---

### Task 7: Add `monitor` command to `cli.ts` and update README

**Files:**
- Modify: `src/cli.ts`
- Modify: `README.md`

**Step 1: Import `runMonitor`**

Add to imports in `src/cli.ts`:

```typescript
import { runMonitor } from './monitor.js';
```

**Step 2: Register the monitor command**

After the existing `status` command block, add:

```typescript
program
  .command('monitor')
  .description('Stream status changes from a running loop (suitable for a second terminal pane)')
  .option('--state <path>', 'Path to state file', STATE_PATH)
  .option('--interval <ms>', 'Poll interval in milliseconds', '500')
  .action(async (opts) => {
    await runMonitor(opts.state, parseInt(opts.interval, 10));
  });
```

**Step 3: Update the commands table in `README.md`**

Find the commands table:

```markdown
| Command   | Description                          |
|----------|--------------------------------------|
| `run`    | Run from the start                   |
| `resume` | Continue from last completed phase   |
| `status` | Print current state (phases, status) |
```

Replace with:

```markdown
| Command   | Description                                              |
|----------|----------------------------------------------------------|
| `run`    | Run from the start                                       |
| `resume` | Continue from last completed phase                       |
| `status` | Print current state (phases, status)                     |
| `monitor`| Stream live status changes (for a second terminal pane)  |
```

**Step 4: Build**

Run: `npm run build`
Expected: no errors

**Step 5: Run all tests**

Run: `npm test`
Expected: all pass

**Step 6: Commit**

```bash
git add src/cli.ts README.md
git commit -m "feat: add verify-loop monitor command"
```
