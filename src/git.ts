import { readFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';

const REQUIRED_PATTERNS = [
  'node_modules/',
  'dist/',
  'build/',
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
  const addResult = spawnSync('git', ['add', '-A'], { stdio: 'inherit' });
  if (addResult.status !== 0) {
    throw new Error(`git add -A failed with exit code ${addResult.status}`);
  }

  const commitResult = spawnSync(
    'git',
    ['commit', '-m', `verify-loop: complete phase ${phaseName}`],
    { stdio: 'inherit' }
  );
  if (commitResult.status !== 0) {
    throw new Error(`git commit failed with exit code ${commitResult.status}`);
  }
}
