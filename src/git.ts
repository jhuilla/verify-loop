import { readFileSync, existsSync } from 'fs';
import { execSync } from 'child_process';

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
    .filter(pattern => !lines.some(line => line === pattern || line.startsWith(pattern)))
    .map(pattern => `  .gitignore missing: ${pattern} — add it to prevent committing artifacts`);
}

export function commitPhase(phaseName: string): void {
  execSync('git add -A', { stdio: 'inherit' });
  execSync(
    `git commit -m "verify-loop: complete phase ${phaseName}"`,
    { stdio: 'inherit' }
  );
}
