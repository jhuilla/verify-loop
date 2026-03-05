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

    return {
      name,
      prompt: raw['prompt'],
      verify: raw['verify'] !== false,
      verify_cmd: raw['verify_cmd'] as string | undefined,
      dev_cmd: raw['dev_cmd'] as string | undefined,
      repair_cmd: raw['repair_cmd'] as string | undefined,
      max_repair_retries: raw['max_repair_retries'] as number | undefined,
      idle_timeout: raw['idle_timeout'] as number | undefined,
      max_timeout: raw['max_timeout'] as number | undefined,
    };
  });

  return { phases };
}
