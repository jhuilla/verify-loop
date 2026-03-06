import { executePhase } from './phase.js';
import { resolvePhaseConfig } from './config.js';
import { initState, readState, writeState, computePlanHash } from './state.js';
import type { Config, Plan, PhaseState, LoopState, LoopEvent } from './types.js';
import { VerifierAbortError, UserAbortError } from './types.js';

export interface RunOptions {
  plan: Plan;
  config: Config;
  statePath: string;
  onCommit: (phaseName: string) => void;
  planContent?: string;
  onEvent?: (e: LoopEvent) => void;
}

export async function run(opts: RunOptions): Promise<0 | 1 | 2> {
  const { plan, config, statePath, onCommit, onEvent } = opts;
  const total = plan.phases.length;
  const loopStartMs = Date.now();
  const planContent = opts.planContent ?? JSON.stringify(plan);
  const planHash = computePlanHash(planContent);
  const phaseNames = plan.phases.map(p => p.name);

  let state: LoopState = readState(statePath) ?? initState(planHash, phaseNames);

  const onStateUpdate = (phaseState: PhaseState) => {
    const idx = state.phases.findIndex(p => p.name === phaseState.name);
    if (idx !== -1) state.phases[idx] = phaseState;
    writeState(statePath, state);
  };

  for (const phase of plan.phases) {
    let phaseState = state.phases.find(p => p.name === phase.name);
    if (!phaseState) {
      phaseState = { name: phase.name, status: 'pending', repairAttempts: 0 };
      state.phases.push(phaseState);
      writeState(statePath, state);
    }
    if (phaseState.status === 'completed') continue;

    const resolved = resolvePhaseConfig(phase, config);

    try {
      const result = await executePhase(resolved, phaseState, {
        onStateUpdate,
        interactiveRepair: config.interactive_repair,
        onEvent,
        index: plan.phases.indexOf(phase),
        total,
      });

      if (result.status === 'completed') {
        onCommit(phase.name);
      } else {
        onEvent?.({ type: 'loop:failed', phase: phase.name, repairAttempts: result.repairAttempts });
        return 1;
      }
    } catch (err: unknown) {
      if (err instanceof VerifierAbortError || err instanceof UserAbortError) {
        onEvent?.({ type: 'loop:aborted', reason: err.message });
        return 2;
      }
      const msg = err instanceof Error ? err.message : String(err);
      onEvent?.({ type: 'loop:aborted', reason: `unexpected error in phase "${phase.name}": ${msg}` });
      return 2;
    }
  }

  onEvent?.({ type: 'loop:completed', totalPhases: total, elapsedMs: Date.now() - loopStartMs });
  return 0;
}
