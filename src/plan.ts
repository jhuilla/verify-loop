import { parse } from 'smol-toml';
import type { Plan, Phase } from './types.js';

export function parsePlan(toml: string): Plan {
  const raw = parse(toml) as Record<string, unknown>;

  if ('loop' in raw) {
    throw new Error('[loop] section is not allowed in plan.toml. Set defaults in verify-loop.config.toml.');
  }

  const rawPhases = raw['phase'] as Record<string, unknown>[] | undefined;
  if (!rawPhases || rawPhases.length === 0) {
    throw new Error('plan.toml must contain at least one [[phase]] entry.');
  }

  const names = new Set<string>();
  const phases: Phase[] = rawPhases.map((raw, i) => {
    if (typeof raw['name'] !== 'string') {
      throw new Error(`Phase at index ${i} is missing required field: name`);
    }
    const name = raw['name'];
    if (typeof raw['prompt'] !== 'string') {
      throw new Error(`Phase "${name}" is missing required field: prompt`);
    }
    if (names.has(name)) {
      throw new Error(`Duplicate phase name: "${name}"`);
    }
    names.add(name);

    // Validate optional overrides
    const verifyCmd = raw['verify_cmd'];
    const devCmd = raw['dev_cmd'];
    const repairCmd = raw['repair_cmd'];
    const maxRetries = raw['max_repair_retries'];
    const idleTimeout = raw['idle_timeout'];
    const maxTimeout = raw['max_timeout'];

    if (verifyCmd !== undefined && typeof verifyCmd !== 'string') {
      throw new Error(`Phase "${name}": verify_cmd must be a string`);
    }
    if (devCmd !== undefined && typeof devCmd !== 'string') {
      throw new Error(`Phase "${name}": dev_cmd must be a string`);
    }
    if (repairCmd !== undefined && typeof repairCmd !== 'string') {
      throw new Error(`Phase "${name}": repair_cmd must be a string`);
    }
    if (maxRetries !== undefined && (typeof maxRetries !== 'number' || !Number.isInteger(maxRetries) || maxRetries < 0)) {
      throw new Error(`Phase "${name}": max_repair_retries must be a non-negative integer`);
    }
    if (idleTimeout !== undefined && (typeof idleTimeout !== 'number' || !Number.isInteger(idleTimeout) || idleTimeout <= 0)) {
      throw new Error(`Phase "${name}": idle_timeout must be a positive integer`);
    }
    if (maxTimeout !== undefined && (typeof maxTimeout !== 'number' || !Number.isInteger(maxTimeout) || maxTimeout <= 0)) {
      throw new Error(`Phase "${name}": max_timeout must be a positive integer`);
    }

    return {
      name,
      prompt: raw['prompt'] as string,
      verify: raw['verify'] !== false,
      verify_cmd: verifyCmd,
      dev_cmd: devCmd,
      repair_cmd: repairCmd,
      max_repair_retries: maxRetries as number | undefined,
      idle_timeout: idleTimeout as number | undefined,
      max_timeout: maxTimeout as number | undefined,
    };
  });

  return { phases };
}
