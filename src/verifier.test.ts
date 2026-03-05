import { describe, it, expect } from 'vitest';
import { runVerifier, extractRepairBundle } from './verifier.js';

describe('runVerifier', () => {
  it('returns 0 for passing verifier', async () => {
    const result = await runVerifier('true', { idleTimeout: 5000, maxTimeout: 10000 });
    expect(result).toBe(0);
  });

  it('returns 1 for failing verifier', async () => {
    const result = await runVerifier('false', { idleTimeout: 5000, maxTimeout: 10000 });
    expect(result).toBe(1);
  });

  it('returns 2 for error exit code', async () => {
    const result = await runVerifier('exit 2', { idleTimeout: 5000, maxTimeout: 10000 });
    expect(result).toBe(2);
  });

  it('kills process on idle timeout and returns non-zero', async () => {
    const start = Date.now();
    const result = await runVerifier('sleep 60', { idleTimeout: 300, maxTimeout: 10000 });
    const elapsed = Date.now() - start;
    expect(result).not.toBe(0);
    expect(elapsed).toBeLessThan(5000);
  });
}, 15000);

describe('extractRepairBundle', () => {
  it('returns stdout of the bundle command on success', async () => {
    const bundle = await extractRepairBundle('echo "REPAIR BUNDLE"', 'test-phase');
    expect(bundle).toContain('REPAIR BUNDLE');
  });

  it('returns fallback prompt if bundle command exits non-zero', async () => {
    const bundle = await extractRepairBundle('false', 'test-phase');
    expect(bundle).toContain('test-phase');
    expect(bundle).toContain('verifier failed');
  });

  it('returns fallback prompt if bundle command is empty string', async () => {
    const bundle = await extractRepairBundle('', 'test-phase');
    expect(bundle).toContain('test-phase');
  });

  it('returns fallback prompt if bundle stdout is empty', async () => {
    const bundle = await extractRepairBundle('true', 'my-phase');
    expect(bundle).toContain('my-phase');
  });
});
