import { executePhase } from './phase.js';
import { resolvePhaseConfig } from './config.js';
import { initState, readState, writeState, computePlanHash } from './state.js';
import type { Config, Plan, PhaseState, LoopState } from './types.js';
import { VerifierAbortError, UserAbortError } from './types.js';

export interface RunOptions {
  plan: Plan;
  config: Config;
  statePath: string;
  onCommit: (phaseName: string) => void;
  planContent?: string;
}

export async function run(opts: RunOptions): Promise<0 | 1 | 2> {
  const { plan, config, statePath, onCommit } = opts;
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
      });

      if (result.status === 'completed') {
        onCommit(phase.name);
      } else {
        console.error(`\nverify-loop: phase "${phase.name}" failed after ${result.repairAttempts} repair attempt(s).`);
        return 1;
      }
    } catch (err: unknown) {
      if (err instanceof VerifierAbortError || err instanceof UserAbortError) {
        console.error(`\nverify-loop: aborting — ${err.message}`);
        return 2;
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`\nverify-loop: unexpected error in phase "${phase.name}": ${msg}`);
      return 2;
    }
  }

  console.log('\nverify-loop: all phases complete.');
  return 0;
}
