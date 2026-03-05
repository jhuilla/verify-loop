import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadConfig, resolvePhaseConfig, checkConfigPermissions } from './config.js';
import { writeFileSync, mkdirSync, rmSync, chmodSync } from 'fs';
import { join } from 'path';
import type { Phase } from './types.js';

const TMP = 'tests/tmp-config';

beforeEach(() => mkdirSync(TMP, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

const VALID_CONFIG = `
dev_cmd = "claude -p {prompt}"
repair_cmd = "claude -p {prompt}"
verify_cmd = "gate run"
max_repair_retries = 3
interactive_repair = false
idle_timeout = 300
max_timeout = 7200
`;

describe('loadConfig', () => {
  it('loads a valid config file', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    const config = loadConfig(p);
    expect(config.dev_cmd).toBe('claude -p {prompt}');
    expect(config.max_repair_retries).toBe(3);
    expect(config.idle_timeout).toBe(300);
  });

  it('throws if config file is missing', () => {
    expect(() => loadConfig(join(TMP, 'missing.toml'))).toThrow('Config file not found');
  });

  it('applies VERIFY_LOOP_DEV_CMD env var override', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_DEV_CMD'] = 'codex exec --yolo -';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_DEV_CMD'];
    expect(config.dev_cmd).toBe('codex exec --yolo -');
  });

  it('applies VERIFY_LOOP_MAX_REPAIR_RETRIES env var as integer', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_MAX_REPAIR_RETRIES'] = '7';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_MAX_REPAIR_RETRIES'];
    expect(config.max_repair_retries).toBe(7);
  });

  it('applies VERIFY_LOOP_REPAIR_CMD env var override', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_REPAIR_CMD'] = 'my-repair-agent';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_REPAIR_CMD'];
    expect(config.repair_cmd).toBe('my-repair-agent');
  });

  it('applies VERIFY_LOOP_VERIFY_CMD env var override', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_VERIFY_CMD'] = 'my-verifier';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_VERIFY_CMD'];
    expect(config.verify_cmd).toBe('my-verifier');
  });

  it('applies VERIFY_LOOP_INTERACTIVE_REPAIR env var as boolean', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_INTERACTIVE_REPAIR'] = 'true';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_INTERACTIVE_REPAIR'];
    expect(config.interactive_repair).toBe(true);
  });

  it('applies VERIFY_LOOP_IDLE_TIMEOUT env var as integer', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_IDLE_TIMEOUT'] = '600';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_IDLE_TIMEOUT'];
    expect(config.idle_timeout).toBe(600);
  });

  it('applies VERIFY_LOOP_MAX_TIMEOUT env var as integer', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_MAX_TIMEOUT'] = '3600';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_MAX_TIMEOUT'];
    expect(config.max_timeout).toBe(3600);
  });

  it('ignores NaN values for numeric env vars', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    process.env['VERIFY_LOOP_MAX_REPAIR_RETRIES'] = 'not-a-number';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_MAX_REPAIR_RETRIES'];
    expect(config.max_repair_retries).toBe(3); // falls back to TOML value
  });
});

describe('resolvePhaseConfig', () => {
  const base = {
    dev_cmd: 'base-dev',
    repair_cmd: 'base-repair',
    verify_cmd: 'base-verify',
    max_repair_retries: 3,
    interactive_repair: false,
    idle_timeout: 300,
    max_timeout: 7200,
  };

  it('uses config defaults when phase has no overrides', () => {
    const phase: Phase = { name: 'x', prompt: 'p', verify: true };
    const resolved = resolvePhaseConfig(phase, base);
    expect(resolved.dev_cmd).toBe('base-dev');
    expect(resolved.max_repair_retries).toBe(3);
  });

  it('applies phase-level overrides', () => {
    const phase: Phase = { name: 'x', prompt: 'p', verify: true, dev_cmd: 'override-dev', max_repair_retries: 10 };
    const resolved = resolvePhaseConfig(phase, base);
    expect(resolved.dev_cmd).toBe('override-dev');
    expect(resolved.max_repair_retries).toBe(10);
    expect(resolved.repair_cmd).toBe('base-repair');
  });
});

describe('checkConfigPermissions', () => {
  it('does not throw for a 600 file', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    chmodSync(p, 0o600);
    expect(() => checkConfigPermissions(p)).not.toThrow();
  });

  it('throws for a world-writable file', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, VALID_CONFIG);
    chmodSync(p, 0o666);
    expect(() => checkConfigPermissions(p)).toThrow('unsafe permissions');
  });

  it('does not throw if file does not exist', () => {
    expect(() => checkConfigPermissions(join(TMP, 'missing.toml'))).not.toThrow();
  });
});
