import { describe, it, expect, vi, afterEach } from 'vitest';
import { diffState, isTerminalState, runMonitor } from './monitor.js';
import type { LoopState } from './types.js';
import { mkdtempSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { writeState } from './state.js';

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

describe('runMonitor', () => {
  let tmpDir: string;

  afterEach(() => {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves when all phases are completed', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'verify-loop-monitor-'));
    const statePath = join(tmpDir, 'state.json');
    const state: LoopState = {
      version: 1,
      planHash: 'abc',
      startedAt: new Date().toISOString(),
      phases: [
        { name: 'build', status: 'completed', repairAttempts: 0 },
        { name: 'test', status: 'completed', repairAttempts: 0 },
      ],
    };
    writeState(statePath, state);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runMonitor(statePath, 10);
      const calls = logSpy.mock.calls.map(c => c[0] as string);
      expect(calls.some(line => line.includes('verify-loop: loop completed'))).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('resolves when a phase has failed', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'verify-loop-monitor-'));
    const statePath = join(tmpDir, 'state.json');
    const state: LoopState = {
      version: 1,
      planHash: 'abc',
      startedAt: new Date().toISOString(),
      phases: [
        { name: 'build', status: 'failed', repairAttempts: 2 },
        { name: 'test', status: 'pending', repairAttempts: 0 },
      ],
    };
    writeState(statePath, state);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await runMonitor(statePath, 10);
      const calls = logSpy.mock.calls.map(c => c[0] as string);
      expect(calls.some(line => line.includes('verify-loop: loop failed at "build"'))).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('waits silently when state file does not exist', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'verify-loop-monitor-'));
    const statePath = join(tmpDir, 'state.json');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const monitorPromise = runMonitor(statePath, 20);

      await new Promise(r => setTimeout(r, 25));

      const state: LoopState = {
        version: 1,
        planHash: 'abc',
        startedAt: new Date().toISOString(),
        phases: [{ name: 'build', status: 'completed', repairAttempts: 0 }],
      };
      writeState(statePath, state);

      await monitorPromise;

      const calls = logSpy.mock.calls.map(c => c[0] as string);
      expect(calls.some(line => line.includes('verify-loop: loop completed'))).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  }, 5000);

  it('prints phase:started line when a running phase is detected', async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'verify-loop-monitor-'));
    const statePath = join(tmpDir, 'state.json');

    const runningState: LoopState = {
      version: 1,
      planHash: 'abc',
      startedAt: new Date().toISOString(),
      phases: [{ name: 'build', status: 'running', repairAttempts: 0 }],
    };
    writeState(statePath, runningState);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const monitorPromise = runMonitor(statePath, 20);

      await new Promise(r => setTimeout(r, 25));

      const completedState: LoopState = {
        version: 1,
        planHash: 'abc',
        startedAt: runningState.startedAt,
        phases: [{ name: 'build', status: 'completed', repairAttempts: 0 }],
      };
      writeState(statePath, completedState);

      await monitorPromise;

      const calls = logSpy.mock.calls.map(c => c[0] as string);
      expect(calls.some(line => line.includes('phase:started'))).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  }, 5000);
});
