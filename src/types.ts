export interface Phase {
  name: string;
  prompt: string;
  verify: boolean;
  verify_cmd?: string;
  dev_cmd?: string;
  repair_cmd?: string;
  max_repair_retries?: number;
  idle_timeout?: number;
  max_timeout?: number;
}

export interface Plan {
  phases: Phase[];
}

export interface Config {
  dev_cmd: string;
  repair_cmd: string;
  verify_cmd: string;
  max_repair_retries: number;
  interactive_repair: boolean;
  idle_timeout: number;
  max_timeout: number;
}

export type PhaseStatus =
  | 'pending'
  | 'running'
  | 'verifying'
  | 'repairing'
  | 'completed'
  | 'failed';

export interface PhaseState {
  name: string;
  status: PhaseStatus;
  startedAt?: string;
  completedAt?: string;
  repairAttempts: number;
}

export interface LoopState {
  version: number;
  planHash: string;
  startedAt: string;
  phases: PhaseState[];
}

export interface ResolvedPhase extends Phase {
  verify_cmd: string;
  dev_cmd: string;
  repair_cmd: string;
  max_repair_retries: number;
  idle_timeout: number;
  max_timeout: number;
}

export class VerifierAbortError extends Error {
  constructor(phaseName: string) {
    super(`Verifier returned exit code 2 for phase "${phaseName}". Aborting.`);
    this.name = 'VerifierAbortError';
  }
}

export class UserAbortError extends Error {
  constructor() {
    super('User aborted interactive repair.');
    this.name = 'UserAbortError';
  }
}

// phase:started corresponds to the 'running' PhaseStatus transition (named for consumer clarity).
// 'pending' has no event — it is the initial state, not a runtime transition.
export type LoopEvent =
  | { type: 'phase:started'; phase: string; index: number; total: number }
  | { type: 'phase:verifying'; phase: string; index: number; total: number }
  | { type: 'phase:repairing'; phase: string; index: number; total: number; attempt: number; maxAttempts: number }
  | { type: 'phase:completed'; phase: string; index: number; total: number; elapsedMs: number }
  | { type: 'phase:failed'; phase: string; index: number; total: number; repairAttempts: number }
  | { type: 'loop:completed'; totalPhases: number; elapsedMs: number }
  | { type: 'loop:failed'; phase: string; repairAttempts: number }
  | { type: 'loop:aborted'; reason: string };
