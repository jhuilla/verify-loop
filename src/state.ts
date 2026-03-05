import { createHash } from 'crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import type { LoopState, PhaseState, PhaseStatus } from './types.js';

export function computePlanHash(planContent: string): string {
  return createHash('sha256').update(planContent).digest('hex').slice(0, 16);
}

export function initState(planHash: string, phaseNames: string[]): LoopState {
  return {
    version: 1,
    planHash,
    startedAt: new Date().toISOString(),
    phases: phaseNames.map(name => ({ name, status: 'pending', repairAttempts: 0 })),
  };
}

export function readState(statePath: string): LoopState | null {
  try {
    const raw = readFileSync(statePath, 'utf8');
    return JSON.parse(raw) as LoopState;
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export function writeState(statePath: string, state: LoopState): void {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2));
}

export function applySmartResume(
  existing: LoopState,
  newPhaseNames: string[],
  newHash: string
): LoopState {
  const RESET_STATUSES: PhaseStatus[] = ['running', 'verifying', 'repairing'];
  const existingMap = new Map(existing.phases.map(p => [p.name, p]));

  const phases: PhaseState[] = newPhaseNames.map(name => {
    const prev = existingMap.get(name);
    if (!prev) return { name, status: 'pending', repairAttempts: 0 };
    if (prev.status === 'completed') return prev;
    if (RESET_STATUSES.includes(prev.status)) {
      return { name, status: 'pending', repairAttempts: 0 };
    }
    return { name, status: 'pending', repairAttempts: 0 };
  });

  return { ...existing, planHash: newHash, phases };
}
