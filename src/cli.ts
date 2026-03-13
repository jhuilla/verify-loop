#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { parsePlan } from './plan.js';
import { loadConfig, checkConfigPermissions } from './config.js';
import { checkGitignorePatterns, commitPhase } from './git.js';
import { initState, readState, writeState, computePlanHash, applySmartResume } from './state.js';
import { validateAgentCmd } from './agent.js';
import { run } from './runner.js';
import { StatusReporter } from './reporter.js';
import { runMonitor } from './monitor.js';
import type { LoopState, Config, Plan } from './types.js';

const STATE_PATH = '.verify-loop/state.json';

const program = new Command();
program.name('verify-loop').version('0.1.0');

program
  .command('run')
  .description('Run the loop from the start')
  .option('--plan <path>', 'Path to plan.toml', 'plan.toml')
  .option('--config <path>', 'Path to verify-loop.config.toml', 'verify-loop.config.toml')
  .option('--reset', 'Discard existing state and start over')
  .option('--interactive-repair', 'Review repair bundle before passing to agent')
  .action(async (opts) => {
    process.exit(await runLoop({ ...opts, resume: false }));
  });

program
  .command('resume')
  .description('Continue from last completed phase')
  .option('--plan <path>', 'Path to plan.toml', 'plan.toml')
  .option('--config <path>', 'Path to verify-loop.config.toml', 'verify-loop.config.toml')
  .option('--smart-resume', 'On plan drift: continue using name-based matching')
  .option('--reset', 'On plan drift: discard all state and start over')
  .option('--interactive-repair', 'Review repair bundle before passing to agent')
  .action(async (opts) => {
    process.exit(await runLoop({ ...opts, resume: true }));
  });

program
  .command('status')
  .description('Print current loop state')
  .action(() => {
    const state = readState(STATE_PATH);
    if (!state) {
      console.log('No active run.');
      return;
    }
    for (const p of state.phases) {
      const icon = p.status === 'completed' ? '✓' : p.status === 'failed' ? '✗' : '·';
      const repairs = p.repairAttempts > 0 ? `, ${p.repairAttempts} repair(s)` : '';
      console.log(`  ${icon} ${p.name} (${p.status}${repairs})`);
    }
  });

program
  .command('monitor')
  .description('Stream status changes from a running loop (suitable for a second terminal pane)')
  .option('--state <path>', 'Path to state file', STATE_PATH)
  .option('--interval <ms>', 'Poll interval in milliseconds', '500')
  .action(async (opts) => {
    const intervalMs = Number.parseInt(opts.interval, 10);
    if (!Number.isFinite(intervalMs) || intervalMs < 50) {
      process.stderr.write(`Error: --interval must be a positive integer >= 50 (got "${opts.interval}")\n`);
      process.exit(1);
    }
    await runMonitor(opts.state, intervalMs);
  });

interface RunLoopOpts {
  plan: string;
  config: string;
  reset?: boolean;
  resume: boolean;
  smartResume?: boolean;
  interactiveRepair?: boolean;
}

async function runLoop(opts: RunLoopOpts): Promise<number> {
  const planPath = resolve(opts.plan);
  const configPath = resolve(opts.config);

  let config: Config;
  let planContent: string;
  let plan: Plan;
  let planHash: string;

  try {
    // Pre-flight: config permissions
    checkConfigPermissions(configPath);

    // Load config
    config = loadConfig(configPath);
    if (opts.interactiveRepair) config.interactive_repair = true;

    // Load plan
    if (!existsSync(planPath)) {
      console.error(`verify-loop: plan file not found: ${planPath}`);
      return 2;
    }
    planContent = readFileSync(planPath, 'utf8');
    plan = parsePlan(planContent);
    planHash = computePlanHash(planContent);
  } catch (e: unknown) {
    console.error(`verify-loop: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  // Pre-flight: validate agent commands (config-level and all phase-level overrides)
  try {
    validateAgentCmd(config.dev_cmd);
    validateAgentCmd(config.repair_cmd);
    for (const phase of plan.phases) {
      if (phase.dev_cmd) validateAgentCmd(phase.dev_cmd);
      if (phase.repair_cmd) validateAgentCmd(phase.repair_cmd);
    }
  } catch (e: unknown) {
    console.error(`verify-loop: invalid agent command: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  // Pre-flight: .gitignore warnings
  const warnings = checkGitignorePatterns(resolve('.gitignore'));
  for (const w of warnings) console.warn(`verify-loop: warning: ${w}`);

  // Handle existing state
  const existing = readState(STATE_PATH);

  if (opts.reset) {
    writeState(STATE_PATH, initState(planHash, plan.phases.map(p => p.name)));
  } else if (existing && existing.planHash !== planHash) {
    const resolved = await handlePlanDrift(existing, plan.phases.map(p => p.name), planHash, opts);
    if (resolved === null) return 2;
    writeState(STATE_PATH, resolved);
  } else if (existing && !opts.resume) {
    const allDone = existing.phases.every(p => p.status === 'completed');
    if (allDone) {
      console.error('verify-loop: all phases are already complete. Use "run --reset" to start over.');
    } else {
      console.error('verify-loop: an incomplete run exists. Use "resume" to continue or "run --reset" to start over.');
    }
    return 2;
  }

  const reporter = new StatusReporter();
  return run({
    plan,
    config,
    statePath: STATE_PATH,
    planContent,
    onCommit: (phaseName) => commitPhase(phaseName),
    onEvent: (e) => reporter.onEvent(e),
  });
}

async function handlePlanDrift(
  existing: LoopState,
  newPhaseNames: string[],
  newHash: string,
  opts: { smartResume?: boolean; reset?: boolean }
): Promise<LoopState | null> {
  console.log('\nverify-loop: plan.toml has changed since the last run.\n');

  if (opts.smartResume) return applySmartResume(existing, newPhaseNames, newHash);
  if (opts.reset) return initState(newHash, newPhaseNames);

  if (!process.stdin.isTTY) {
    console.error('Non-interactive mode: pass --smart-resume or --reset to handle plan drift.');
    return null;
  }

  const { createInterface } = await import('readline');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>(resolve => {
    rl.question('  [s] smart-resume  [R] reset  [a] abort\n> ', answer => {
      rl.close();
      resolve(answer);
    });
  });

  if (answer === 's') return applySmartResume(existing, newPhaseNames, newHash);
  if (answer === 'R') return initState(newHash, newPhaseNames);
  return null;
}

program.parse();
