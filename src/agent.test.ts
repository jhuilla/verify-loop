import { describe, it, expect } from 'vitest';
import { validateAgentCmd, buildAgentCmd, runAgent } from './agent.js';

describe('validateAgentCmd', () => {
  it('accepts a template with {prompt}', () => {
    expect(() => validateAgentCmd('claude -p "$(cat {prompt})"')).not.toThrow();
  });

  it('accepts a template without {prompt} (stdin mode)', () => {
    expect(() => validateAgentCmd('codex exec --yolo -')).not.toThrow();
  });

  it('rejects {prompt_content} placeholder', () => {
    expect(() => validateAgentCmd('claude -p "{prompt_content}"')).toThrow(
      '{prompt_content} is not supported'
    );
  });
});

describe('buildAgentCmd', () => {
  it('substitutes {prompt} with single-quoted file path', () => {
    const cmd = buildAgentCmd('droid exec -f {prompt}', '/tmp/verify-loop-abc/prompt.md');
    expect(cmd).toBe("droid exec -f '/tmp/verify-loop-abc/prompt.md'");
  });

  it('substitutes {prompt} inside shell expansion', () => {
    const cmd = buildAgentCmd('claude -p "$(cat {prompt})"', '/tmp/vl/prompt.md');
    expect(cmd).toBe("claude -p \"$(cat '/tmp/vl/prompt.md')\"");
  });

  it('escapes single quotes in path for direct substitution', () => {
    const cmd = buildAgentCmd('droid exec -f {prompt}', "/tmp/a'b/prompt.md");
    expect(cmd).toBe("droid exec -f '/tmp/a'\\''b/prompt.md'");
  });

  it('escapes single quotes in path inside shell expansion', () => {
    const cmd = buildAgentCmd('claude -p "$(cat {prompt})"', "/tmp/a'b/prompt.md");
    expect(cmd).toBe("claude -p \"$(cat '/tmp/a'\\''b/prompt.md')\"");
  });

  it('returns cmd unchanged when no {prompt} (stdin mode)', () => {
    const cmd = buildAgentCmd('codex exec --yolo -', '/tmp/vl/prompt.md');
    expect(cmd).toBe('codex exec --yolo -');
  });
});

describe('runAgent', () => {
  it('runs a command and returns exit code 0', async () => {
    const code = await runAgent('true', 'hello', { idleTimeout: 5000, maxTimeout: 10000 });
    expect(code).toBe(0);
  });

  it('runs a command and returns non-zero exit code', async () => {
    const code = await runAgent('false', 'hello', { idleTimeout: 5000, maxTimeout: 10000 });
    expect(code).toBe(1);
  });

  it('kills process on idle timeout', async () => {
    const start = Date.now();
    const code = await runAgent('sleep 60', '', { idleTimeout: 300, maxTimeout: 10000 });
    const elapsed = Date.now() - start;
    expect(code).not.toBe(0);
    expect(elapsed).toBeLessThan(5000);
  });

  it('exercises the {prompt} file path branch', async () => {
    // Uses {prompt} in template — agent reads the file and exits 0
    const code = await runAgent('cat {prompt} > /dev/null', 'hello prompt content', { idleTimeout: 5000, maxTimeout: 10000 });
    expect(code).toBe(0);
  });

  it('kills process on max timeout', async () => {
    const start = Date.now();
    const code = await runAgent('sleep 60', '', { idleTimeout: 30000, maxTimeout: 400 });
    const elapsed = Date.now() - start;
    expect(code).not.toBe(0);
    expect(elapsed).toBeLessThan(5000);
  });
}, 15000);
