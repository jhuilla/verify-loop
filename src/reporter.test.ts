import { describe, it, expect, vi } from 'vitest';
import { StatusReporter } from './reporter.js';
import type { LoopEvent } from './types.js';

function makeReporter(isTTY = false) {
  const written: string[] = [];
  const stderr = { write: (s: string) => { written.push(s); }, isTTY } as unknown as NodeJS.WriteStream;
  const reporter = new StatusReporter(stderr);
  return { reporter, written };
}

describe('StatusReporter (non-TTY)', () => {
  it('prints a phase:started line', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 3 });
    const out = written.join('');
    expect(out).toContain('[1/3]');
    expect(out).toContain('init');
    expect(out).toContain('running');
  });

  it('prints phase:verifying line', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:verifying', phase: 'init', index: 0, total: 1 });
    expect(written.join('')).toContain('verifying');
  });

  it('prints phase:repairing line with attempt/maxAttempts', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:repairing', phase: 'init', index: 0, total: 1, attempt: 2, maxAttempts: 3 });
    const out = written.join('');
    expect(out).toContain('repairing');
    expect(out).toContain('2/3');
  });

  it('prints settled completed line with elapsed time', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:completed', phase: 'init', index: 0, total: 1, elapsedMs: 62000 });
    const out = written.join('');
    expect(out).toContain('✓');
    expect(out).toContain('completed');
    expect(out).toContain('1:02');
  });

  it('prints settled failed line with repair count', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:failed', phase: 'init', index: 0, total: 1, repairAttempts: 2 });
    const out = written.join('');
    expect(out).toContain('✗');
    expect(out).toContain('2 repair');
  });

  it('prints summary table and total elapsed on loop:completed', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'a', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:completed', phase: 'a', index: 0, total: 1, elapsedMs: 5000 });
    reporter.onEvent({ type: 'loop:completed', totalPhases: 1, elapsedMs: 6000 });
    const out = written.join('');
    expect(out).toContain('Total:');
    expect(out).toContain('0:06');
  });

  it('prints loop:failed message', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'phase:started', phase: 'a', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:failed', phase: 'a', index: 0, total: 1, repairAttempts: 1 });
    reporter.onEvent({ type: 'loop:failed', phase: 'a', repairAttempts: 1 });
    const out = written.join('');
    expect(out).toMatch(/failed.*"a"/);
  });

  it('prints loop:aborted message', () => {
    const { reporter, written } = makeReporter(false);
    reporter.onEvent({ type: 'loop:aborted', reason: 'Verifier returned exit code 2 for phase "x".' });
    const out = written.join('');
    expect(out).toMatch(/aborting|aborted|Verifier/i);
  });
});

describe('StatusReporter (TTY)', () => {
  it('uses \\r for in-place rewrite on tick', () => {
    const { reporter, written } = makeReporter(true);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.tick();
    reporter.onEvent({ type: 'phase:completed', phase: 'init', index: 0, total: 1, elapsedMs: 0 });
    expect(written.some(s => s.startsWith('\r'))).toBe(true);
  });

  it('emits \\n to settle the line on phase:completed', () => {
    const { reporter, written } = makeReporter(true);
    reporter.onEvent({ type: 'phase:started', phase: 'init', index: 0, total: 1 });
    reporter.onEvent({ type: 'phase:completed', phase: 'init', index: 0, total: 1, elapsedMs: 5000 });
    expect(written.some(s => s.endsWith('\n'))).toBe(true);
  });
});

describe('StatusReporter.formatElapsed', () => {
  it('formats 0ms as 0:00', () => {
    const { reporter } = makeReporter();
    expect(reporter.formatElapsed(0)).toBe('0:00');
  });

  it('formats 61000ms as 1:01', () => {
    const { reporter } = makeReporter();
    expect(reporter.formatElapsed(61000)).toBe('1:01');
  });

  it('formats 3661000ms as 61:01', () => {
    const { reporter } = makeReporter();
    expect(reporter.formatElapsed(3661000)).toBe('61:01');
  });
});
