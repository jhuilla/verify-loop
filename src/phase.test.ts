import { describe, it, expect, vi } from 'vitest';
import { executePhase } from './phase.js';
import type { ResolvedPhase, PhaseState, LoopEvent } from './types.js';

vi.mock('readline', async (importOriginal) => {
  const actual = await importOriginal<typeof import('readline')>();
  return { ...actual };
});

const basePhase: ResolvedPhase = {
  name: 'test-phase',
  prompt: 'Do the thing.',
  verify: true,
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'true',
  max_repair_retries: 2,
  idle_timeout: 5000,
  max_timeout: 10000,
};

const baseState: PhaseState = { name: 'test-phase', status: 'pending', repairAttempts: 0 };

describe('executePhase', () => {
  it('completes when verifier passes on first try', async () => {
    const result = await executePhase(basePhase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    expect(result.status).toBe('completed');
    expect(result.repairAttempts).toBe(0);
  });

  it('skips verify and completes when verify = false', async () => {
    const phase = { ...basePhase, verify: false };
    const result = await executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    expect(result.status).toBe('completed');
    expect(result.repairAttempts).toBe(0);
  });

  it('exhausts repair retries and returns failed', async () => {
    const phase: ResolvedPhase = {
      ...basePhase,
      verify_cmd: 'false',   // always fails
      max_repair_retries: 2,
    };
    const result = await executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    expect(result.status).toBe('failed');
    expect(result.repairAttempts).toBe(2);
  });

  it('aborts on verifier exit 2', async () => {
    const phase = { ...basePhase, verify_cmd: 'exit 2' };
    await expect(
      executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false })
    ).rejects.toThrow('exit code 2');
  });

  it('calls onStateUpdate on each status transition', async () => {
    const updates: string[] = [];
    await executePhase(basePhase, baseState, {
      onStateUpdate: (s) => updates.push(s.status),
      interactiveRepair: false,
    });
    // Should have at least: running, verifying, completed
    expect(updates).toContain('running');
    expect(updates).toContain('verifying');
    expect(updates).toContain('completed');
  });

  it('records startedAt on running transition', async () => {
    let runningState: PhaseState | undefined;
    await executePhase(basePhase, baseState, {
      onStateUpdate: (s) => { if (s.status === 'running') runningState = s; },
      interactiveRepair: false,
    });
    expect(runningState?.startedAt).toBeDefined();
  });

  it('records completedAt on completed transition', async () => {
    let completedState: PhaseState | undefined;
    await executePhase(basePhase, baseState, {
      onStateUpdate: (s) => { if (s.status === 'completed') completedState = s; },
      interactiveRepair: false,
    });
    expect(completedState?.completedAt).toBeDefined();
  });

  it('completes after one failed verify and one successful repair', async () => {
    // Use a counter file so the verifier fails once then passes
    const { mkdtempSync, writeFileSync, chmodSync, rmSync } = await import('fs');
    const { join } = await import('path');
    const { tmpdir } = await import('os');

    const tmpDir = mkdtempSync(join(tmpdir(), 'vl-test-'));
    let result: Awaited<ReturnType<typeof executePhase>>;
    try {
      const counterFile = join(tmpDir, 'count');
      const scriptFile = join(tmpDir, 'verify.sh');
      writeFileSync(counterFile, '0');
      writeFileSync(scriptFile, [
        '#!/bin/sh',
        `COUNT=$(cat "${counterFile}")`,
        `echo $((COUNT + 1)) > "${counterFile}"`,
        'if [ "$COUNT" -eq 0 ]; then exit 1; fi',
        'exit 0',
      ].join('\n'));
      chmodSync(scriptFile, 0o755);

      const phase: ResolvedPhase = {
        ...basePhase,
        verify_cmd: scriptFile,
        max_repair_retries: 2,
      };

      result = await executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    } finally {
      try { rmSync(tmpDir, { recursive: true }); } catch { /* ignore */ }
    }
    expect(result!.status).toBe('completed');
    expect(result.repairAttempts).toBe(1);
  });
});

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

  it('emits phase:failed when interactive repair is skipped', async () => {
    const events: LoopEvent[] = [];
    const phase: ResolvedPhase = { ...basePhase, verify_cmd: 'false', max_repair_retries: 1 };

    // Stub readline to simulate user typing 's' (skip)
    const readline = await import('readline');
    const rlStub = {
      question: (_prompt: string, cb: (ans: string) => void) => cb('s'),
      close: () => {},
    };
    const spy = vi.spyOn(readline, 'createInterface').mockReturnValue(rlStub as any);

    // isTTY must be truthy for interactive repair to be triggered
    const origIsTTY = process.stdin.isTTY;
    (process.stdin as any).isTTY = true;

    try {
      await executePhase(phase, baseState, {
        onStateUpdate: vi.fn(),
        interactiveRepair: true,
        onEvent: (e) => events.push(e),
        index: 0,
        total: 1,
      });
    } finally {
      spy.mockRestore();
      (process.stdin as any).isTTY = origIsTTY;
    }

    expect(events[events.length - 1]).toMatchObject({ type: 'phase:failed' });
  });
  // NOTE: vi.mock('readline', ...) at the top of this file provides a mutable
  // module object so that vi.spyOn can redefine createInterface in ESM.
});
