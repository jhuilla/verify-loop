import { runAgent } from './agent.js';
import { runVerifier, extractRepairBundle } from './verifier.js';
import type { ResolvedPhase, PhaseState } from './types.js';

export interface PhaseOptions {
  onStateUpdate: (state: PhaseState) => void;
  interactiveRepair: boolean;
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

  const agentOpts = { idleTimeout: phase.idle_timeout, maxTimeout: phase.max_timeout };
  const verifyOpts = { idleTimeout: phase.idle_timeout, maxTimeout: phase.max_timeout };

  update({ status: 'running', startedAt: new Date().toISOString() });
  await runAgent(phase.dev_cmd, phase.prompt, agentOpts);

  if (!phase.verify) {
    return update({ status: 'completed', completedAt: new Date().toISOString() });
  }

  update({ status: 'verifying' });
  let verifyCode = await runVerifier(phase.verify_cmd, verifyOpts);

  if (verifyCode === 0) {
    return update({ status: 'completed', completedAt: new Date().toISOString() });
  }
  if (verifyCode === 2) {
    throw new Error(`Verifier returned exit code 2 for phase "${phase.name}". Aborting.`);
  }

  // Repair loop
  for (let attempt = 1; attempt <= phase.max_repair_retries; attempt++) {
    update({ status: 'repairing', repairAttempts: attempt });

    const bundle = await extractRepairBundle(
      deriveBundleCmd(phase.verify_cmd),
      phase.name
    );

    const repairPrompt = `${bundle}\n\n---\nOriginal task:\n${phase.prompt}`;

    if (opts.interactiveRepair) {
      const confirmed = await promptInteractiveRepair(repairPrompt, phase.name, attempt);
      if (!confirmed) {
        return update({ status: 'failed' });
      }
    }

    await runAgent(phase.repair_cmd, repairPrompt, agentOpts);

    update({ status: 'verifying' });
    verifyCode = await runVerifier(phase.verify_cmd, verifyOpts);

    if (verifyCode === 0) {
      return update({ status: 'completed', completedAt: new Date().toISOString() });
    }
    if (verifyCode === 2) {
      throw new Error(`Verifier returned exit code 2 for phase "${phase.name}". Aborting.`);
    }
  }

  return update({ status: 'failed' });
}

function deriveBundleCmd(verifyCmd: string): string {
  // If verifyCmd is a gate command (e.g. "gate run auth"), derive the bundle command.
  // Otherwise return empty string to use fallback prompt.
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
): Promise<boolean> {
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
      if (answer === 'a') process.exit(2);
      resolve(answer.toLowerCase() === 'p');
    });
  });
}
