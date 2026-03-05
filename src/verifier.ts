import { spawn } from 'child_process';

export interface VerifierOptions {
  idleTimeout: number;
  maxTimeout: number;
}

export async function runVerifier(cmd: string, opts: VerifierOptions): Promise<0 | 1 | 2> {
  const code = await spawnVerifier(cmd, opts);
  if (code === 0) return 0;
  if (code === 2) return 2;
  return 1;
}

export async function extractRepairBundle(bundleCmd: string, phaseName: string): Promise<string> {
  if (!bundleCmd) return fallbackPrompt(phaseName);

  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    const proc = spawn('sh', ['-c', bundleCmd], { stdio: ['ignore', 'pipe', 'inherit'] });

    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(value);
    };

    const timeoutId = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // process may already be gone
      }
      finish(fallbackPrompt(phaseName));
    }, 30000);

    proc.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    proc.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        finish(fallbackPrompt(phaseName));
      } else {
        finish(stdout);
      }
    });
    proc.on('error', () => finish(fallbackPrompt(phaseName)));
  });
}

function fallbackPrompt(phaseName: string): string {
  return `The verifier failed for phase "${phaseName}". Please review the code and fix any issues so that the verifier would pass.`;
}

function spawnVerifier(cmd: string, opts: VerifierOptions): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', cmd], { stdio: ['ignore', 'pipe', 'pipe'] });

    let idleTimer: ReturnType<typeof setTimeout>;
    let maxTimer: ReturnType<typeof setTimeout>;
    let sigkillTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const resolveOnce = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      if (sigkillTimer) clearTimeout(sigkillTimer);
      resolve(code);
    };

    const killProc = (reason: 'idle' | 'max') => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      console.error(`\nverify-loop: verifier killed (${reason} timeout)`);
      proc.kill('SIGTERM');
      sigkillTimer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch {}
      }, 3000);
    };

    const resetIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => killProc('idle'), opts.idleTimeout);
    };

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
      resolveOnce(code ?? 1);
    });
    proc.on('error', (err) => {
      console.error('verify-loop: verifier error:', err.message);
      resolveOnce(1);
    });
  });
}
