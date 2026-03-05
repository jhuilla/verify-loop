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

const NUMERIC_BOUNDS: Record<string, { min: number; max: number }> = {
  max_repair_retries: { min: 0, max: 1000 },
  idle_timeout: { min: 0, max: 86400 },
  max_timeout: { min: 0, max: 86400 },
};

function validateNumericEnv(key: string, val: string): number {
  const parsed = parseInt(val, 10);
  if (isNaN(parsed) || val.trim() !== String(parsed)) {
    throw new Error(`Invalid value for ${key}: "${val}" is not an integer`);
  }
  const { min, max } = NUMERIC_BOUNDS[key];
  if (parsed < min || parsed > max) {
    throw new Error(`Invalid value for ${key}: ${parsed} must be between ${min} and ${max}`);
  }
  return parsed;
}

function applyEnvOverride(config: Config, key: keyof Config, val: string): void {
  const numericKeys: (keyof Config)[] = ['max_repair_retries', 'idle_timeout', 'max_timeout'];
  const boolKeys: (keyof Config)[] = ['interactive_repair'];

  if (numericKeys.includes(key)) {
    // TypeScript can't narrow keyof Config to specific subtypes in index access,
    // so we use a switch to be explicit
    if (key === 'max_repair_retries') config.max_repair_retries = validateNumericEnv(key, val);
    else if (key === 'idle_timeout') config.idle_timeout = validateNumericEnv(key, val);
    else if (key === 'max_timeout') config.max_timeout = validateNumericEnv(key, val);
  } else if (boolKeys.includes(key)) {
    if (key === 'interactive_repair') {
      if (val !== 'true' && val !== 'false') {
        throw new Error(`Invalid value for ${key}: "${val}" must be "true" or "false"`);
      }
      config.interactive_repair = val === 'true';
    }
  } else {
    if (key === 'dev_cmd') {
      if (val.trim() === '') throw new Error(`Invalid value for ${key}: must not be empty`);
      config.dev_cmd = val;
    } else if (key === 'repair_cmd') {
      if (val.trim() === '') throw new Error(`Invalid value for ${key}: must not be empty`);
      config.repair_cmd = val;
    } else if (key === 'verify_cmd') {
      if (val.trim() === '') throw new Error(`Invalid value for ${key}: must not be empty`);
      config.verify_cmd = val;
    }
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

  function requireString(key: string, defaultVal: string): string {
    if (!(key in raw)) return defaultVal;
    const v = raw[key];
    if (typeof v !== 'string') throw new Error(`Config key "${key}" must be a string, got ${typeof v}`);
    if (v.trim() === '') throw new Error(`Config key "${key}" must not be empty`);
    return v;
  }

  function requireBool(key: string, defaultVal: boolean): boolean {
    if (!(key in raw)) return defaultVal;
    const v = raw[key];
    if (typeof v !== 'boolean') throw new Error(`Config key "${key}" must be a boolean, got ${typeof v}`);
    return v;
  }

  function requireBoundedInt(key: string, defaultVal: number): number {
    if (!(key in raw)) return defaultVal;
    const v = raw[key];
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      throw new Error(`Config key "${key}" must be an integer, got ${typeof v} (${v})`);
    }
    const { min, max } = NUMERIC_BOUNDS[key];
    if (v < min || v > max) {
      throw new Error(`Config key "${key}": ${v} must be between ${min} and ${max}`);
    }
    return v;
  }

  const config: Config = {
    dev_cmd: requireString('dev_cmd', ''),
    repair_cmd: requireString('repair_cmd', ''),
    verify_cmd: requireString('verify_cmd', ''),
    max_repair_retries: requireBoundedInt('max_repair_retries', 3),
    interactive_repair: requireBool('interactive_repair', false),
    idle_timeout: requireBoundedInt('idle_timeout', 300),
    max_timeout: requireBoundedInt('max_timeout', 7200),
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
