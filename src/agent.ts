import { spawn } from 'child_process';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

const activeTmpDirs = new Set<string>();

function cleanupTmpDirs(): void {
  for (const dir of activeTmpDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
  activeTmpDirs.clear();
}

process.on('SIGINT', () => {
  cleanupTmpDirs();
  process.exit(130); // 128 + SIGINT(2)
});
process.on('exit', () => {
  cleanupTmpDirs();
});

export interface RunOptions {
  idleTimeout: number;
  maxTimeout: number;
}

export function validateAgentCmd(template: string): void {
  if (template.includes('{prompt_content}')) {
    throw new Error(
      '{prompt_content} is not supported. Use {prompt} (file path) or omit for stdin piping.'
    );
  }
}

export function buildAgentCmd(template: string, promptPath: string): string {
  if (!template.includes('{prompt}')) return template;
  const escaped = promptPath.replace(/'/g, "'\\''");
  const quoted = `'${escaped}'`;
  return template.replace(/\{prompt\}/g, quoted);
}

export async function runAgent(
  cmdTemplate: string,
  promptContent: string,
  opts: RunOptions
): Promise<number> {
  const hasPromptPlaceholder = cmdTemplate.includes('{prompt}');
  let tmpDir: string | null = null;
  let cmd = cmdTemplate;
  let stdinContent: string | null = null;

  if (hasPromptPlaceholder) {
    tmpDir = await mkdtemp(join(tmpdir(), 'verify-loop-'));
    activeTmpDirs.add(tmpDir);
    const promptPath = join(tmpDir, 'prompt.md');
    await writeFile(promptPath, promptContent, { mode: 0o600 });
    cmd = buildAgentCmd(cmdTemplate, promptPath);
  } else {
    stdinContent = promptContent;
  }

  try {
    return await spawnWithTimeout(cmd, stdinContent, opts);
  } finally {
    if (tmpDir) {
      activeTmpDirs.delete(tmpDir);
      await rm(tmpDir, { recursive: true, force: true });
    }
  }
}

function spawnWithTimeout(cmd: string, stdinContent: string | null, opts: RunOptions): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', cmd], {
      stdio: stdinContent !== null ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    });

    if (stdinContent !== null && proc.stdin) {
      proc.stdin.write(stdinContent);
      proc.stdin.end();
    }

    let idleTimer: ReturnType<typeof setTimeout>;
    let maxTimer: ReturnType<typeof setTimeout>;
    let sigkillTimer: ReturnType<typeof setTimeout> | null = null;

    const killProc = (reason: 'idle' | 'max') => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      console.error(`\nverify-loop: process killed (${reason} timeout)`);
      proc.kill('SIGTERM');
      sigkillTimer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch {}
      }, 3000);
    };

    const resetIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => killProc('idle'), opts.idleTimeout);
    };

    // Pipe output to terminal and reset idle timer on each chunk
    proc.stdout?.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      resetIdle();
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      resetIdle();
    });

    resetIdle();
    maxTimer = setTimeout(() => killProc('max'), opts.maxTimeout);

    proc.on('close', (code) => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      if (sigkillTimer) clearTimeout(sigkillTimer);
      resolve(code ?? 1);
    });
  });
}
