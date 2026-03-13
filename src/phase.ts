import { runAgent } from './agent.js';
import { runVerifier, extractRepairBundle } from './verifier.js';
import type { ResolvedPhase, PhaseState, LoopEvent } from './types.js';
import { VerifierAbortError, UserAbortError } from './types.js';

export interface PhaseOptions {
  onStateUpdate: (state: PhaseState) => void;
  interactiveRepair: boolean;
  onEvent?: (e: LoopEvent) => void;
  index?: number;
  total?: number;
}

export async function executePhase(
  phase: ResolvedPhase,
  initialState: PhaseState,
  opts: PhaseOptions
): Promise<PhaseState> {
  let state = initialState;

  const update = (partial: Partial<PhaseState>): PhaseState => {
    state = { ...state, ...partial };
    opts.onStateUpdate(state);
    return state;
  };

  const emit = (e: LoopEvent) => opts.onEvent?.(e);
  const idx = opts.index ?? 0;
  const tot = opts.total ?? 1;
  const phaseStartMs = Date.now();

  const agentOpts = { idleTimeout: phase.idle_timeout * 1000, maxTimeout: phase.max_timeout * 1000 };
  const verifyOpts = { idleTimeout: phase.idle_timeout * 1000, maxTimeout: phase.max_timeout * 1000 };

  update({ status: 'running', startedAt: new Date().toISOString() });
  emit({ type: 'phase:started', phase: phase.name, index: idx, total: tot });
  await runAgent(phase.dev_cmd, phase.prompt, agentOpts);

  if (!phase.verify) {
    update({ status: 'completed', completedAt: new Date().toISOString() });
    emit({ type: 'phase:completed', phase: phase.name, index: idx, total: tot, elapsedMs: Date.now() - phaseStartMs });
    return state;
  }

  update({ status: 'verifying' });
  emit({ type: 'phase:verifying', phase: phase.name, index: idx, total: tot });
  let verifyCode = await runVerifier(phase.verify_cmd, verifyOpts);

  if (verifyCode === 0) {
    update({ status: 'completed', completedAt: new Date().toISOString() });
    emit({ type: 'phase:completed', phase: phase.name, index: idx, total: tot, elapsedMs: Date.now() - phaseStartMs });
    return state;
  }
  if (verifyCode === 2) {
    throw new VerifierAbortError(phase.name);
  }

  // Repair loop
  for (let attempt = 1; attempt <= phase.max_repair_retries; attempt++) {
    update({ status: 'repairing', repairAttempts: attempt });
    emit({ type: 'phase:repairing', phase: phase.name, index: idx, total: tot, attempt, maxAttempts: phase.max_repair_retries });

    const bundle = await extractRepairBundle(
      deriveBundleCmd(phase.verify_cmd),
      phase.name
    );

    const repairPrompt = `${bundle}\n\n---\nOriginal task:\n${phase.prompt}`;

    if (opts.interactiveRepair) {
      const action = await promptInteractiveRepair(repairPrompt, phase.name, attempt);
      if (action === 'abort') {
        throw new UserAbortError();
      }
      if (action === 'skip') {
        update({ status: 'failed' });
        emit({ type: 'phase:failed', phase: phase.name, index: idx, total: tot, repairAttempts: state.repairAttempts });
        return state;
      }
    }

    await runAgent(phase.repair_cmd, repairPrompt, agentOpts);

    update({ status: 'verifying' });
    emit({ type: 'phase:verifying', phase: phase.name, index: idx, total: tot });
    verifyCode = await runVerifier(phase.verify_cmd, verifyOpts);

    if (verifyCode === 0) {
      update({ status: 'completed', completedAt: new Date().toISOString() });
      emit({ type: 'phase:completed', phase: phase.name, index: idx, total: tot, elapsedMs: Date.now() - phaseStartMs });
      return state;
    }
    if (verifyCode === 2) {
      throw new VerifierAbortError(phase.name);
    }
  }

  update({ status: 'failed' });
  emit({ type: 'phase:failed', phase: phase.name, index: idx, total: tot, repairAttempts: state.repairAttempts });
  return state;
}

function deriveBundleCmd(verifyCmd: string): string {
  // gate is the verifier runner; egate is the companion CLI for extracting repair bundles.
  // See ADR-006: gate runs checks, egate claude bundle extracts a Claude-formatted repair bundle.
  const match = verifyCmd.match(/^gate run\s*(.*)$/);
  if (match) {
    const phase = match[1].trim();
    return phase ? `egate claude bundle ${phase}` : `egate claude bundle`;
  }
  return '';
}

async function promptInteractiveRepair(
  bundle: string,
  phaseName: string,
  attempt: number
): Promise<'proceed' | 'skip' | 'abort'> {
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`Repair bundle for phase "${phaseName}" (attempt ${attempt}):`);
  console.log('─'.repeat(60));
  console.log(bundle);
  console.log('─'.repeat(60));

  const { createInterface } = await import('readline');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question('[p]roceed / [s]kip / [a]bort? ', (answer) => {
      rl.close();
      if (answer === 'a') resolve('abort');
      else if (answer === 's') resolve('skip');
      else resolve('proceed');
    });
  });
}
