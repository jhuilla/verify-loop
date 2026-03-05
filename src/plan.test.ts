import { describe, it, expect } from 'vitest';
import { parsePlan } from './plan.js';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('parsePlan', () => {
  it('parses a valid plan with multiple phases', () => {
    const toml = readFileSync(join('tests/fixtures/valid-plan.toml'), 'utf8');
    const plan = parsePlan(toml);
    expect(plan.phases).toHaveLength(2);
    expect(plan.phases[0].name).toBe('scaffold');
    expect(plan.phases[0].verify).toBe(true);
    expect(plan.phases[1].name).toBe('add-auth');
    expect(plan.phases[1].max_repair_retries).toBe(5);
  });

  it('defaults verify to true when not specified', () => {
    const toml = `[[phase]]\nname = "x"\nprompt = "do it"`;
    const plan = parsePlan(toml);
    expect(plan.phases[0].verify).toBe(true);
  });

  it('respects verify = false', () => {
    const toml = readFileSync(join('tests/fixtures/no-verify-plan.toml'), 'utf8');
    const plan = parsePlan(toml);
    expect(plan.phases[0].verify).toBe(false);
  });

  it('throws on missing name', () => {
    const toml = `[[phase]]\nprompt = "do it"`;
    expect(() => parsePlan(toml)).toThrow('Phase at index 0 is missing required field: name');
  });

  it('throws on missing prompt', () => {
    const toml = `[[phase]]\nname = "x"`;
    expect(() => parsePlan(toml)).toThrow('Phase "x" is missing required field: prompt');
  });

  it('throws on duplicate phase names', () => {
    const toml = `[[phase]]\nname = "x"\nprompt = "a"\n[[phase]]\nname = "x"\nprompt = "b"`;
    expect(() => parsePlan(toml)).toThrow('Duplicate phase name: "x"');
  });

  it('throws when [loop] section is present', () => {
    const toml = `[loop]\nmax_repair_retries = 3\n[[phase]]\nname = "x"\nprompt = "a"`;
    expect(() => parsePlan(toml)).toThrow('[loop] section is not allowed in plan.toml');
  });

  it('throws on invalid TOML', () => {
    expect(() => parsePlan('[[[[invalid')).toThrow();
  });
});
