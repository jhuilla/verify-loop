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
    const proc = spawn('sh', ['-c', bundleCmd], { stdio: ['ignore', 'pipe', 'inherit'] });
    proc.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    proc.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        resolve(fallbackPrompt(phaseName));
      } else {
        resolve(stdout);
      }
    });
    proc.on('error', () => resolve(fallbackPrompt(phaseName)));
  });
}

function fallbackPrompt(phaseName: string): string {
  return `The verifier failed for phase "${phaseName}". Please review the code and fix any issues so that the verifier would pass.`;
}

function spawnVerifier(cmd: string, opts: VerifierOptions): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', cmd], { stdio: 'inherit' });

    let idleTimer: ReturnType<typeof setTimeout>;
    let maxTimer: ReturnType<typeof setTimeout>;

    const startIdleTimer = () => {
      idleTimer = setTimeout(() => {
        clearTimeout(maxTimer);
        console.error('\nverify-loop: verifier killed (idle timeout)');
        proc.kill('SIGTERM');
        setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 3000);
      }, opts.idleTimeout);
    };

    startIdleTimer();
    maxTimer = setTimeout(() => {
      clearTimeout(idleTimer);
      console.error('\nverify-loop: verifier killed (max timeout)');
      proc.kill('SIGTERM');
      setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 3000);
    }, opts.maxTimeout);

    proc.on('close', (code) => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      resolve(code ?? 1);
    });
  });
}
