import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { checkGitignorePatterns } from './git.js';
import { mkdirSync, writeFileSync, rmSync } from 'fs';

const TMP = 'tests/tmp-git';

beforeEach(() => mkdirSync(TMP, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('checkGitignorePatterns', () => {
  it('returns no warnings when all patterns are covered', () => {
    writeFileSync(`${TMP}/.gitignore`, [
      'node_modules/',
      'dist/',
      'build/',
      '.env',
      '*.log',
      'coverage/',
      '.verify-loop/',
    ].join('\n'));
    const warnings = checkGitignorePatterns(`${TMP}/.gitignore`);
    expect(warnings).toHaveLength(0);
  });

  it('warns about missing node_modules/', () => {
    writeFileSync(`${TMP}/.gitignore`, 'dist/\nbuild/\n.env\n*.log\ncoverage/\n.verify-loop/\n');
    const warnings = checkGitignorePatterns(`${TMP}/.gitignore`);
    expect(warnings.some(w => w.includes('node_modules/'))).toBe(true);
  });

  it('warns about missing .verify-loop/', () => {
    writeFileSync(`${TMP}/.gitignore`, 'node_modules/\ndist/\nbuild/\n.env\n*.log\ncoverage/\n');
    const warnings = checkGitignorePatterns(`${TMP}/.gitignore`);
    expect(warnings.some(w => w.includes('.verify-loop/'))).toBe(true);
  });

  it('returns warning if .gitignore does not exist', () => {
    const warnings = checkGitignorePatterns(`${TMP}/nonexistent/.gitignore`);
    expect(warnings.some(w => w.includes('not found'))).toBe(true);
  });

  it('warns about dist/ when missing but not node_modules/ when present', () => {
    writeFileSync(`${TMP}/.gitignore`, 'node_modules/\nbuild/\n.env\n*.log\ncoverage/\n.verify-loop/\n');
    const warnings = checkGitignorePatterns(`${TMP}/.gitignore`);
    expect(warnings.some(w => w.includes('dist/'))).toBe(true);
    expect(warnings.some(w => w.includes('node_modules/'))).toBe(false);
  });
});
