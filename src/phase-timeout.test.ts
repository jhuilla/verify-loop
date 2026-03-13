import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ResolvedPhase, PhaseState } from './types.js';

vi.mock('./agent.js', () => ({
  runAgent: vi.fn().mockResolvedValue(0),
  validateAgentCmd: vi.fn(),
  buildAgentCmd: vi.fn((t: string) => t),
}));

vi.mock('./verifier.js', () => ({
  runVerifier: vi.fn().mockResolvedValue(0),
  extractRepairBundle: vi.fn().mockResolvedValue(''),
}));

const { executePhase } = await import('./phase.js');
const { runAgent } = await import('./agent.js');
const { runVerifier } = await import('./verifier.js');

const baseState: PhaseState = { name: 'p', status: 'pending', repairAttempts: 0 };

const basePhase: ResolvedPhase = {
  name: 'p',
  prompt: 'Do it.',
  verify: false,
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'true',
  max_repair_retries: 0,
  idle_timeout: 30,   // 30 seconds
  max_timeout: 600,   // 600 seconds
};

describe('executePhase timeout unit conversion', () => {
  beforeEach(() => {
    vi.mocked(runAgent).mockClear();
    vi.mocked(runVerifier).mockClear();
  });

  it('converts idle_timeout and max_timeout from seconds to milliseconds for runAgent', async () => {
    await executePhase(basePhase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });

    expect(runAgent).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ idleTimeout: 30000, maxTimeout: 600000 }),
    );
  });

  it('converts idle_timeout and max_timeout from seconds to milliseconds for runVerifier', async () => {
    const phase = { ...basePhase, verify: true };
    await executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });

    expect(runVerifier).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ idleTimeout: 30000, maxTimeout: 600000 }),
    );
  });
});
