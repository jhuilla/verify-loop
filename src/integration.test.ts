import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { run } from './runner.js';
import { mkdirSync, rmSync } from 'fs';
import type { Config } from './types.js';
import { fileURLToPath } from 'url';
import { dirname, join as pathJoin } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TMP = pathJoin(__dirname, '../tests/tmp-integration');
const STATE = pathJoin(TMP, '.verify-loop/state.json');

const config: Config = {
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'tests/stubs/pass.sh',
  max_repair_retries: 2,
  interactive_repair: false,
  idle_timeout: 5000,
  max_timeout: 15000,
};

beforeEach(() => mkdirSync(`${TMP}/.verify-loop`, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('integration: full loop', () => {
  it('completes all verify=false phases with exit 0', async () => {
    const code = await run({
      plan: {
        phases: [
          { name: 'a', prompt: 'p', verify: false },
          { name: 'b', prompt: 'p', verify: false },
        ],
      },
      config,
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(0);
  });

  it('completes verify=true phases with passing verifier', async () => {
    const code = await run({
      plan: { phases: [{ name: 'a', prompt: 'p', verify: true }] },
      config,
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(0);
  });

  it('returns 1 when verifier always fails (exhausts retries)', async () => {
    const code = await run({
      plan: {
        phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'tests/stubs/fail.sh' }],
      },
      config: { ...config, max_repair_retries: 2 },
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(1);
  });

  it('returns 2 when verifier exits 2', async () => {
    const code = await run({
      plan: {
        phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'tests/stubs/error.sh' }],
      },
      config,
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(2);
  });

  it('calls onCommit for each completed phase', async () => {
    const committed: string[] = [];
    await run({
      plan: {
        phases: [
          { name: 'a', prompt: 'p', verify: false },
          { name: 'b', prompt: 'p', verify: false },
        ],
      },
      config,
      statePath: STATE,
      onCommit: (name) => committed.push(name),
    });
    expect(committed).toEqual(['a', 'b']);
  });

  it('stops after first failed phase and does not run subsequent phases', async () => {
    const committed: string[] = [];
    const code = await run({
      plan: {
        phases: [
          { name: 'a', prompt: 'p', verify: true, verify_cmd: 'tests/stubs/fail.sh' },
          { name: 'b', prompt: 'p', verify: false },
        ],
      },
      config: { ...config, max_repair_retries: 0 },
      statePath: STATE,
      onCommit: (name) => committed.push(name),
    });
    expect(code).toBe(1);
    expect(committed).not.toContain('b');
  });
});
