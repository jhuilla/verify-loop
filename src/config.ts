import { parse } from 'smol-toml';
import { readFileSync, statSync } from 'fs';
import type { Config, Phase, ResolvedPhase } from './types.js';

const ENV_MAP: Record<string, keyof Config> = {
  VERIFY_LOOP_DEV_CMD: 'dev_cmd',
  VERIFY_LOOP_REPAIR_CMD: 'repair_cmd',
  VERIFY_LOOP_VERIFY_CMD: 'verify_cmd',
  VERIFY_LOOP_MAX_REPAIR_RETRIES: 'max_repair_retries',
  VERIFY_LOOP_INTERACTIVE_REPAIR: 'interactive_repair',
  VERIFY_LOOP_IDLE_TIMEOUT: 'idle_timeout',
  VERIFY_LOOP_MAX_TIMEOUT: 'max_timeout',
};

function applyEnvOverride(config: Config, key: keyof Config, val: string): void {
  const numericKeys: (keyof Config)[] = ['max_repair_retries', 'idle_timeout', 'max_timeout'];
  const boolKeys: (keyof Config)[] = ['interactive_repair'];

  if (numericKeys.includes(key)) {
    const parsed = parseInt(val, 10);
    if (!isNaN(parsed)) {
      // TypeScript can't narrow keyof Config to specific subtypes in index access,
      // so we use a switch to be explicit
      if (key === 'max_repair_retries') config.max_repair_retries = parsed;
      else if (key === 'idle_timeout') config.idle_timeout = parsed;
      else if (key === 'max_timeout') config.max_timeout = parsed;
    }
  } else if (boolKeys.includes(key)) {
    if (key === 'interactive_repair') config.interactive_repair = val === 'true';
  } else {
    if (key === 'dev_cmd') config.dev_cmd = val;
    else if (key === 'repair_cmd') config.repair_cmd = val;
    else if (key === 'verify_cmd') config.verify_cmd = val;
  }
}

export function loadConfig(configPath: string): Config {
  let raw: Record<string, unknown>;
  try {
    const content = readFileSync(configPath, 'utf8');
    raw = parse(content) as Record<string, unknown>;
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Config file not found: ${configPath}`);
    }
    throw e;
  }

  const config: Config = {
    dev_cmd: (raw['dev_cmd'] as string) ?? '',
    repair_cmd: (raw['repair_cmd'] as string) ?? '',
    verify_cmd: (raw['verify_cmd'] as string) ?? '',
    max_repair_retries: (raw['max_repair_retries'] as number) ?? 3,
    interactive_repair: (raw['interactive_repair'] as boolean) ?? false,
    idle_timeout: (raw['idle_timeout'] as number) ?? 300,
    max_timeout: (raw['max_timeout'] as number) ?? 7200,
  };

  for (const [envKey, configKey] of Object.entries(ENV_MAP)) {
    const val = process.env[envKey];
    if (val !== undefined) {
      applyEnvOverride(config, configKey, val);
    }
  }

  return config;
}

export function resolvePhaseConfig(phase: Phase, config: Config): ResolvedPhase {
  return {
    ...phase,
    verify_cmd: phase.verify_cmd ?? config.verify_cmd,
    dev_cmd: phase.dev_cmd ?? config.dev_cmd,
    repair_cmd: phase.repair_cmd ?? config.repair_cmd,
    max_repair_retries: phase.max_repair_retries ?? config.max_repair_retries,
    idle_timeout: phase.idle_timeout ?? config.idle_timeout,
    max_timeout: phase.max_timeout ?? config.max_timeout,
  };
}

export function checkConfigPermissions(configPath: string): void {
  let mode: number;
  try {
    mode = statSync(configPath).mode;
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  const groupWritable = (mode & 0o020) !== 0;
  const worldWritable = (mode & 0o002) !== 0;
  if (groupWritable || worldWritable) {
    throw new Error(
      `verify-loop.config.toml has unsafe permissions (group/world-writable). Run: chmod 600 ${configPath}`
    );
  }
}
