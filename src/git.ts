import { readFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';

const REQUIRED_PATTERNS = [
  'node_modules/',
  'dist/',
  '.env',
  '*.log',
  'coverage/',
  '.verify-loop/',
];

export function checkGitignorePatterns(gitignorePath: string): string[] {
  if (!existsSync(gitignorePath)) {
    return [`.gitignore not found at ${gitignorePath} — add one to prevent unintended commits`];
  }

  const content = readFileSync(gitignorePath, 'utf8');
  const lines = content.split('\n').map(l => l.trim());

  return REQUIRED_PATTERNS
    .filter(pattern => !lines.includes(pattern))
    .map(pattern => `  .gitignore missing: ${pattern} — add it to prevent committing artifacts`);
}

export function commitPhase(phaseName: string): void {
  const addResult = spawnSync('git', ['add', '-A'], { encoding: 'utf8' });
  if (addResult.error) {
    throw new Error(`git add -A failed to spawn: ${addResult.error.message}`);
  }
  if (addResult.status !== 0) {
    throw new Error(`git add -A failed with exit code ${addResult.status}${addResult.stderr ? `: ${addResult.stderr}` : ''}`);
  }

  const commitResult = spawnSync(
    'git',
    ['commit', '-m', `verify-loop: complete phase ${phaseName}`],
    { encoding: 'utf8' }
  );
  if (commitResult.error) {
    throw new Error(`git commit failed to spawn: ${commitResult.error.message}`);
  }
  if (commitResult.status !== 0) {
    const output = `${commitResult.stdout ?? ''}${commitResult.stderr ?? ''}`;
    if (output.includes('nothing to commit') || output.includes('no changes added to commit')) {
      return;
    }
    throw new Error(`git commit failed with exit code ${commitResult.status}${commitResult.stderr ? `: ${commitResult.stderr}` : ''}`);
  }
}
