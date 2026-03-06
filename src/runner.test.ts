import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { run } from './runner.js';
import { mkdirSync, rmSync } from 'fs';
import type { Config, LoopEvent } from './types.js';

const TMP = 'tests/tmp-runner';
const STATE = `${TMP}/.verify-loop/state.json`;

const baseConfig: Config = {
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'true',
  max_repair_retries: 1,
  interactive_repair: false,
  idle_timeout: 5000,
  max_timeout: 10000,
};

beforeEach(() => mkdirSync(`${TMP}/.verify-loop`, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('run', () => {
  it('returns 0 when all verify=false phases complete', async () => {
    const plan = {
      phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]
    };
    const code = await run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn() });
    expect(code).toBe(0);
  });

  it('returns 0 when all verify=true phases pass', async () => {
    const plan = {
      phases: [{ name: 'a', prompt: 'p', verify: true }]
    };
    const code = await run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn() });
    expect(code).toBe(0);
  });

  it('returns 1 when verifier always fails', async () => {
    const plan = {
      phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'false' }]
    };
    const code = await run({
      plan,
      config: { ...baseConfig, max_repair_retries: 1 },
      statePath: STATE,
      onCommit: vi.fn(),
    });
    expect(code).toBe(1);
  });

  it('returns 2 when verifier exits 2', async () => {
    const plan = {
      phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'exit 2' }]
    };
    const code = await run({ plan, config: baseConfig, statePath: STATE, onCommit: vi.fn() });
    expect(code).toBe(2);
  });

  it('calls onCommit after each successful phase', async () => {
    const onCommit = vi.fn();
    const plan = {
      phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]
    };
    await run({ plan, config: baseConfig, statePath: STATE, onCommit });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenCalledWith('a');
    expect(onCommit).toHaveBeenCalledWith('b');
  });

  it('skips already-completed phases on resume', async () => {
    const onCommit = vi.fn();
    const plan = {
      phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]
    };
    // Pre-seed state with phase 'a' completed
    const { initState, writeState, computePlanHash } = await import('./state.js');
    const planContent = JSON.stringify(plan);
    const state = initState(computePlanHash(planContent), ['a', 'b']);
    state.phases[0].status = 'completed';
    writeState(STATE, state);

    await run({ plan, config: baseConfig, statePath: STATE, planContent, onCommit });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('b');
  });
});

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
