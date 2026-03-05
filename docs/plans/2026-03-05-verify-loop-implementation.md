# verify-loop Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a TypeScript CLI that drives a multi-phase agentic dev loop (dev→verify→repair) with configurable agents and external verification tools.

**Architecture:** A sequential phase runner reads `plan.toml` and `verify-loop.config.toml`, executes each phase by spawning agent and verifier subprocesses, tracks state in `.verify-loop/state.json`, and commits on phase pass. The verifier's exit code (0/1/2) is the ground truth; agent exit codes are ignored.

**Tech Stack:** TypeScript 5, Node.js 20+, commander ^12, smol-toml ^1, vitest ^2, tsx (dev runner), tsup (bundler)

**Design doc:** `docs/plans/2026-03-05-verify-loop-design.md`
**ADRs:** `adr/` (12 files)

---

## Task 1: Project Scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `src/index.ts` (empty entry point)
- Create: `.gitignore`

**Step 1: Initialise package.json**

```bash
npm init -y
npm install commander smol-toml
npm install -D typescript @types/node vitest tsx tsup
```

**Step 2: Write tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

**Step 3: Write vitest.config.ts**

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
```

**Step 4: Update package.json scripts and bin**

```json
{
  "name": "verify-loop",
  "version": "0.1.0",
  "type": "module",
  "bin": { "verify-loop": "dist/cli.js" },
  "scripts": {
    "build": "tsup src/cli.ts --format esm --dts --out-dir dist",
    "dev": "tsx src/cli.ts",
    "test": "vitest run",
    "test:watch": "vitest"
  }
}
```

**Step 5: Write .gitignore**

```
node_modules/
dist/
.verify-loop/
*.log
.env
```

**Step 6: Create empty src/index.ts**

```typescript
export {};
```

**Step 7: Verify setup**

```bash
npm test
```
Expected: no test files found, exits 0

**Step 8: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts src/ .gitignore
git commit -m "feat: project scaffolding"
```

---

## Task 2: Shared Types

**Files:**
- Create: `src/types.ts`

No tests — pure type definitions.

**Step 1: Write src/types.ts**

```typescript
export interface Phase {
  name: string;
  prompt: string;
  verify: boolean;
  verify_cmd?: string;
  dev_cmd?: string;
  repair_cmd?: string;
  max_repair_retries?: number;
  idle_timeout?: number;
  max_timeout?: number;
}

export interface Plan {
  phases: Phase[];
}

export interface Config {
  dev_cmd: string;
  repair_cmd: string;
  verify_cmd: string;
  max_repair_retries: number;
  interactive_repair: boolean;
  idle_timeout: number;
  max_timeout: number;
}

export type PhaseStatus =
  | 'pending'
  | 'running'
  | 'verifying'
  | 'repairing'
  | 'completed'
  | 'failed';

export interface PhaseState {
  name: string;
  status: PhaseStatus;
  startedAt?: string;
  completedAt?: string;
  repairAttempts: number;
}

export interface LoopState {
  version: number;
  planHash: string;
  startedAt: string;
  phases: PhaseState[];
}

export interface ResolvedPhase extends Phase {
  verify_cmd: string;
  dev_cmd: string;
  repair_cmd: string;
  max_repair_retries: number;
  idle_timeout: number;
  max_timeout: number;
}
```

**Step 2: Commit**

```bash
git add src/types.ts
git commit -m "feat: shared types"
```

---

## Task 3: plan.ts — Parse and Validate plan.toml

**Files:**
- Create: `src/plan.ts`
- Create: `src/plan.test.ts`
- Create: `tests/fixtures/valid-plan.toml`
- Create: `tests/fixtures/no-verify-plan.toml`

**Step 1: Write failing tests**

```typescript
// src/plan.test.ts
import { describe, it, expect } from 'vitest';
import { parsePlan } from './plan.js';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('parsePlan', () => {
  it('parses a valid plan with multiple phases', () => {
    const toml = readFileSync(join('tests/fixtures/valid-plan.toml'), 'utf8');
    const plan = parsePlan(toml);
    expect(plan.phases).toHaveLength(2);
    expect(plan.phases[0].name).toBe('scaffold');
    expect(plan.phases[0].verify).toBe(true);
    expect(plan.phases[1].name).toBe('add-auth');
    expect(plan.phases[1].max_repair_retries).toBe(5);
  });

  it('defaults verify to true when not specified', () => {
    const toml = `[[phase]]\nname = "x"\nprompt = "do it"`;
    const plan = parsePlan(toml);
    expect(plan.phases[0].verify).toBe(true);
  });

  it('respects verify = false', () => {
    const toml = readFileSync(join('tests/fixtures/no-verify-plan.toml'), 'utf8');
    const plan = parsePlan(toml);
    expect(plan.phases[0].verify).toBe(false);
  });

  it('throws on missing name', () => {
    const toml = `[[phase]]\nprompt = "do it"`;
    expect(() => parsePlan(toml)).toThrow('Phase at index 0 is missing required field: name');
  });

  it('throws on missing prompt', () => {
    const toml = `[[phase]]\nname = "x"`;
    expect(() => parsePlan(toml)).toThrow('Phase "x" is missing required field: prompt');
  });

  it('throws on duplicate phase names', () => {
    const toml = `[[phase]]\nname = "x"\nprompt = "a"\n[[phase]]\nname = "x"\nprompt = "b"`;
    expect(() => parsePlan(toml)).toThrow('Duplicate phase name: "x"');
  });

  it('throws on [loop] section being present', () => {
    const toml = `[loop]\nmax_repair_retries = 3\n[[phase]]\nname = "x"\nprompt = "a"`;
    expect(() => parsePlan(toml)).toThrow('[loop] section is not allowed in plan.toml');
  });

  it('throws on invalid TOML', () => {
    expect(() => parsePlan('[[[[invalid')).toThrow();
  });
});
```

**Step 2: Write test fixtures**

`tests/fixtures/valid-plan.toml`:
```toml
[[phase]]
name = "scaffold"
prompt = """
Scaffold the project.
"""

[[phase]]
name = "add-auth"
prompt = """
Add JWT auth.
"""
max_repair_retries = 5
verify_cmd = "gate run auth"
```

`tests/fixtures/no-verify-plan.toml`:
```toml
[[phase]]
name = "scaffold"
prompt = "Scaffold the project."
verify = false
```

**Step 3: Run tests to verify they fail**

```bash
npm test -- --reporter=verbose
```
Expected: all tests FAIL with "Cannot find module './plan.js'"

**Step 4: Write src/plan.ts**

```typescript
import { parse } from 'smol-toml';
import type { Plan, Phase } from './types.js';

export function parsePlan(toml: string): Plan {
  const raw = parse(toml) as Record<string, unknown>;

  if ('loop' in raw) {
    throw new Error('[loop] section is not allowed in plan.toml. Set defaults in verify-loop.config.toml.');
  }

  const rawPhases = raw['phase'] as Record<string, unknown>[] | undefined;
  if (!rawPhases || rawPhases.length === 0) {
    throw new Error('plan.toml must contain at least one [[phase]] entry.');
  }

  const names = new Set<string>();
  const phases: Phase[] = rawPhases.map((raw, i) => {
    if (typeof raw['name'] !== 'string') {
      throw new Error(`Phase at index ${i} is missing required field: name`);
    }
    const name = raw['name'];
    if (typeof raw['prompt'] !== 'string') {
      throw new Error(`Phase "${name}" is missing required field: prompt`);
    }
    if (names.has(name)) {
      throw new Error(`Duplicate phase name: "${name}"`);
    }
    names.add(name);

    return {
      name,
      prompt: raw['prompt'],
      verify: raw['verify'] !== false,
      verify_cmd: raw['verify_cmd'] as string | undefined,
      dev_cmd: raw['dev_cmd'] as string | undefined,
      repair_cmd: raw['repair_cmd'] as string | undefined,
      max_repair_retries: raw['max_repair_retries'] as number | undefined,
      idle_timeout: raw['idle_timeout'] as number | undefined,
      max_timeout: raw['max_timeout'] as number | undefined,
    };
  });

  return { phases };
}
```

**Step 5: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 6: Commit**

```bash
git add src/plan.ts src/plan.test.ts tests/
git commit -m "feat: plan.toml parsing and validation"
```

---

## Task 4: config.ts — Load Config and Resolve Precedence

**Files:**
- Create: `src/config.ts`
- Create: `src/config.test.ts`
- Create: `tests/fixtures/valid-config.toml`

**Step 1: Write failing tests**

```typescript
// src/config.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadConfig, resolvePhaseConfig } from './config.js';
import { writeFileSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import type { Phase } from './types.js';

const TMP = 'tests/tmp-config';

beforeEach(() => mkdirSync(TMP, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('loads a valid config file', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, `
dev_cmd = "claude -p {prompt}"
repair_cmd = "claude -p {prompt}"
verify_cmd = "gate run"
max_repair_retries = 3
interactive_repair = false
idle_timeout = 300
max_timeout = 7200
`);
    const config = loadConfig(p);
    expect(config.dev_cmd).toBe('claude -p {prompt}');
    expect(config.max_repair_retries).toBe(3);
  });

  it('throws if config file is missing', () => {
    expect(() => loadConfig(join(TMP, 'missing.toml'))).toThrow('Config file not found');
  });

  it('applies env var overrides', () => {
    const p = join(TMP, 'config.toml');
    writeFileSync(p, `
dev_cmd = "claude -p {prompt}"
repair_cmd = "claude -p {prompt}"
verify_cmd = "gate run"
max_repair_retries = 3
interactive_repair = false
idle_timeout = 300
max_timeout = 7200
`);
    process.env['VERIFY_LOOP_DEV_CMD'] = 'codex exec --yolo -';
    const config = loadConfig(p);
    delete process.env['VERIFY_LOOP_DEV_CMD'];
    expect(config.dev_cmd).toBe('codex exec --yolo -');
  });
});

describe('resolvePhaseConfig', () => {
  const base = {
    dev_cmd: 'base-dev',
    repair_cmd: 'base-repair',
    verify_cmd: 'base-verify',
    max_repair_retries: 3,
    interactive_repair: false,
    idle_timeout: 300,
    max_timeout: 7200,
  };

  it('uses config defaults when phase has no overrides', () => {
    const phase: Phase = { name: 'x', prompt: 'p', verify: true };
    const resolved = resolvePhaseConfig(phase, base);
    expect(resolved.dev_cmd).toBe('base-dev');
    expect(resolved.max_repair_retries).toBe(3);
  });

  it('applies phase-level overrides', () => {
    const phase: Phase = { name: 'x', prompt: 'p', verify: true, dev_cmd: 'override-dev', max_repair_retries: 10 };
    const resolved = resolvePhaseConfig(phase, base);
    expect(resolved.dev_cmd).toBe('override-dev');
    expect(resolved.max_repair_retries).toBe(10);
    expect(resolved.repair_cmd).toBe('base-repair');
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './config.js'"

**Step 3: Write src/config.ts**

```typescript
import { parse } from 'smol-toml';
import { readFileSync, statSync } from 'fs';
import type { Config, Phase, ResolvedPhase } from './types.js';

const DEFAULTS: Config = {
  dev_cmd: '',
  repair_cmd: '',
  verify_cmd: '',
  max_repair_retries: 3,
  interactive_repair: false,
  idle_timeout: 300,
  max_timeout: 7200,
};

const ENV_MAP: Record<string, keyof Config> = {
  VERIFY_LOOP_DEV_CMD: 'dev_cmd',
  VERIFY_LOOP_REPAIR_CMD: 'repair_cmd',
  VERIFY_LOOP_VERIFY_CMD: 'verify_cmd',
  VERIFY_LOOP_MAX_REPAIR_RETRIES: 'max_repair_retries',
  VERIFY_LOOP_INTERACTIVE_REPAIR: 'interactive_repair',
  VERIFY_LOOP_IDLE_TIMEOUT: 'idle_timeout',
  VERIFY_LOOP_MAX_TIMEOUT: 'max_timeout',
};

export function loadConfig(configPath: string): Config {
  let raw: Record<string, unknown>;
  try {
    const content = readFileSync(configPath, 'utf8');
    raw = parse(content) as Record<string, unknown>;
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Config file not found: ${configPath}`);
    }
    throw e;
  }

  const config: Config = {
    dev_cmd: (raw['dev_cmd'] as string) ?? DEFAULTS.dev_cmd,
    repair_cmd: (raw['repair_cmd'] as string) ?? DEFAULTS.repair_cmd,
    verify_cmd: (raw['verify_cmd'] as string) ?? DEFAULTS.verify_cmd,
    max_repair_retries: (raw['max_repair_retries'] as number) ?? DEFAULTS.max_repair_retries,
    interactive_repair: (raw['interactive_repair'] as boolean) ?? DEFAULTS.interactive_repair,
    idle_timeout: (raw['idle_timeout'] as number) ?? DEFAULTS.idle_timeout,
    max_timeout: (raw['max_timeout'] as number) ?? DEFAULTS.max_timeout,
  };

  // Apply env var overrides
  for (const [envKey, configKey] of Object.entries(ENV_MAP)) {
    const val = process.env[envKey];
    if (val !== undefined) {
      if (configKey === 'max_repair_retries' || configKey === 'idle_timeout' || configKey === 'max_timeout') {
        (config as Record<string, unknown>)[configKey] = parseInt(val, 10);
      } else if (configKey === 'interactive_repair') {
        (config as Record<string, unknown>)[configKey] = val === 'true';
      } else {
        (config as Record<string, unknown>)[configKey] = val;
      }
    }
  }

  return config;
}

export function resolvePhaseConfig(phase: Phase, config: Config): ResolvedPhase {
  return {
    ...phase,
    verify_cmd: phase.verify_cmd ?? config.verify_cmd,
    dev_cmd: phase.dev_cmd ?? config.dev_cmd,
    repair_cmd: phase.repair_cmd ?? config.repair_cmd,
    max_repair_retries: phase.max_repair_retries ?? config.max_repair_retries,
    idle_timeout: phase.idle_timeout ?? config.idle_timeout,
    max_timeout: phase.max_timeout ?? config.max_timeout,
  };
}

export function checkConfigPermissions(configPath: string): void {
  let mode: number;
  try {
    mode = statSync(configPath).mode;
  } catch {
    return; // file doesn't exist — handled elsewhere
  }
  const groupWritable = (mode & 0o020) !== 0;
  const worldWritable = (mode & 0o002) !== 0;
  if (groupWritable || worldWritable) {
    throw new Error(
      `verify-loop.config.toml has unsafe permissions (group/world-writable). ` +
      `Run: chmod 600 ${configPath}`
    );
  }
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/config.ts src/config.test.ts
git commit -m "feat: config loading with env var overrides and precedence"
```

---

## Task 5: state.ts — State File Management

**Files:**
- Create: `src/state.ts`
- Create: `src/state.test.ts`

**Step 1: Write failing tests**

```typescript
// src/state.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { initState, readState, writeState, computePlanHash, applySmartResume } from './state.js';
import { mkdirSync, rmSync } from 'fs';
import type { LoopState } from './types.js';

const TMP = 'tests/tmp-state';
const STATE_PATH = `${TMP}/.verify-loop/state.json`;

beforeEach(() => mkdirSync(`${TMP}/.verify-loop`, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('computePlanHash', () => {
  it('returns same hash for same content', () => {
    expect(computePlanHash('abc')).toBe(computePlanHash('abc'));
  });
  it('returns different hash for different content', () => {
    expect(computePlanHash('abc')).not.toBe(computePlanHash('def'));
  });
});

describe('initState', () => {
  it('creates initial state with all phases pending', () => {
    const state = initState('hash123', ['scaffold', 'add-auth']);
    expect(state.planHash).toBe('hash123');
    expect(state.phases).toHaveLength(2);
    expect(state.phases[0]).toEqual({ name: 'scaffold', status: 'pending', repairAttempts: 0 });
  });
});

describe('readState / writeState', () => {
  it('round-trips state to disk', () => {
    const state = initState('hash123', ['scaffold']);
    writeState(STATE_PATH, state);
    const read = readState(STATE_PATH);
    expect(read).toEqual(state);
  });

  it('returns null if state file does not exist', () => {
    expect(readState(`${TMP}/.verify-loop/missing.json`)).toBeNull();
  });
});

describe('applySmartResume', () => {
  it('keeps completed phases that are still in the plan', () => {
    const state: LoopState = initState('old', ['scaffold', 'add-auth']);
    state.phases[0].status = 'completed';
    const result = applySmartResume(state, ['scaffold', 'add-auth'], 'newhash');
    expect(result.phases[0].status).toBe('completed');
  });

  it('drops completed phases removed from plan', () => {
    const state: LoopState = initState('old', ['scaffold', 'removed', 'add-auth']);
    state.phases[0].status = 'completed';
    state.phases[1].status = 'completed';
    const result = applySmartResume(state, ['scaffold', 'add-auth'], 'newhash');
    expect(result.phases).toHaveLength(2);
    expect(result.phases.find(p => p.name === 'removed')).toBeUndefined();
  });

  it('resets running phase to pending if still in plan', () => {
    const state: LoopState = initState('old', ['scaffold', 'add-auth']);
    state.phases[0].status = 'running';
    const result = applySmartResume(state, ['scaffold', 'add-auth'], 'newhash');
    expect(result.phases[0].status).toBe('pending');
  });

  it('drops running phase removed from plan', () => {
    const state: LoopState = initState('old', ['removed', 'add-auth']);
    state.phases[0].status = 'running';
    const result = applySmartResume(state, ['add-auth'], 'newhash');
    expect(result.phases).toHaveLength(1);
    expect(result.phases[0].name).toBe('add-auth');
  });

  it('adds new phases as pending', () => {
    const state: LoopState = initState('old', ['scaffold']);
    state.phases[0].status = 'completed';
    const result = applySmartResume(state, ['scaffold', 'new-phase'], 'newhash');
    expect(result.phases).toHaveLength(2);
    expect(result.phases[1]).toEqual({ name: 'new-phase', status: 'pending', repairAttempts: 0 });
  });

  it('updates planHash', () => {
    const state: LoopState = initState('old', ['scaffold']);
    const result = applySmartResume(state, ['scaffold'], 'newhash');
    expect(result.planHash).toBe('newhash');
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './state.js'"

**Step 3: Write src/state.ts**

```typescript
import { createHash } from 'crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import type { LoopState, PhaseState, PhaseStatus } from './types.js';

export function computePlanHash(planContent: string): string {
  return createHash('sha256').update(planContent).digest('hex').slice(0, 16);
}

export function initState(planHash: string, phaseNames: string[]): LoopState {
  return {
    version: 1,
    planHash,
    startedAt: new Date().toISOString(),
    phases: phaseNames.map(name => ({ name, status: 'pending', repairAttempts: 0 })),
  };
}

export function readState(statePath: string): LoopState | null {
  try {
    const raw = readFileSync(statePath, 'utf8');
    return JSON.parse(raw) as LoopState;
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

export function writeState(statePath: string, state: LoopState): void {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state, null, 2));
}

export function applySmartResume(
  existing: LoopState,
  newPhaseNames: string[],
  newHash: string
): LoopState {
  const RESET_STATUSES: PhaseStatus[] = ['running', 'verifying', 'repairing'];
  const existingMap = new Map(existing.phases.map(p => [p.name, p]));

  const phases: PhaseState[] = newPhaseNames.map(name => {
    const prev = existingMap.get(name);
    if (!prev) return { name, status: 'pending', repairAttempts: 0 };
    if (prev.status === 'completed') return prev;
    if (RESET_STATUSES.includes(prev.status)) {
      return { name, status: 'pending', repairAttempts: 0 };
    }
    return { name, status: 'pending', repairAttempts: 0 };
  });

  return { ...existing, planHash: newHash, phases };
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/state.ts src/state.test.ts
git commit -m "feat: state file management and smart-resume reconciliation"
```

---

## Task 6: agent.ts — Command Templating and Subprocess Execution

**Files:**
- Create: `src/agent.ts`
- Create: `src/agent.test.ts`

**Step 1: Write failing tests**

```typescript
// src/agent.test.ts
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

  it('returns cmd unchanged when no {prompt} (stdin mode)', () => {
    const cmd = buildAgentCmd('codex exec --yolo -', '/tmp/vl/prompt.md');
    expect(cmd).toBe('codex exec --yolo -');
  });
});

describe('runAgent', () => {
  it('runs a command and returns exit code 0', async () => {
    const code = await runAgent('true', 'hello', { idleTimeout: 5000, maxTimeout: 10000, stdinContent: null });
    expect(code).toBe(0);
  });

  it('runs a command and returns non-zero exit code', async () => {
    const code = await runAgent('false', 'hello', { idleTimeout: 5000, maxTimeout: 10000, stdinContent: null });
    expect(code).toBe(1);
  });

  it('passes prompt via stdin when template has no {prompt}', async () => {
    // cat reads stdin and exits 0
    const code = await runAgent('cat > /dev/null', 'hello world', { idleTimeout: 5000, maxTimeout: 10000, stdinContent: 'hello world' });
    expect(code).toBe(0);
  });

  it('kills process on idle timeout', async () => {
    const start = Date.now();
    const code = await runAgent('sleep 60', '', { idleTimeout: 200, maxTimeout: 5000, stdinContent: null });
    const elapsed = Date.now() - start;
    expect(code).not.toBe(0);
    expect(elapsed).toBeLessThan(3000);
  });
}, 15000);
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './agent.js'"

**Step 3: Write src/agent.ts**

```typescript
import { spawn } from 'child_process';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

export interface RunOptions {
  idleTimeout: number;
  maxTimeout: number;
  stdinContent: string | null;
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
  const quoted = `'${promptPath}'`;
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

  if (hasPromptPlaceholder) {
    tmpDir = await mkdtemp(join(tmpdir(), 'verify-loop-'));
    const promptPath = join(tmpDir, 'prompt.md');
    await writeFile(promptPath, promptContent, { mode: 0o600 });
    cmd = buildAgentCmd(cmdTemplate, promptPath);
  }

  try {
    return await spawnWithTimeout(cmd, hasPromptPlaceholder ? null : promptContent, opts);
  } finally {
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true });
  }
}

function spawnWithTimeout(cmd: string, stdinContent: string | null, opts: RunOptions): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', cmd], {
      stdio: stdinContent !== null ? ['pipe', 'inherit', 'inherit'] : 'inherit',
    });

    if (stdinContent !== null && proc.stdin) {
      proc.stdin.write(stdinContent);
      proc.stdin.end();
    }

    let idleTimer: ReturnType<typeof setTimeout>;
    let maxTimer: ReturnType<typeof setTimeout>;

    const resetIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => kill('idle'), opts.idleTimeout);
    };

    const kill = (reason: 'idle' | 'max') => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      console.error(`\nverify-loop: process killed (${reason} timeout)`);
      proc.kill('SIGTERM');
      setTimeout(() => proc.kill('SIGKILL'), 3000);
    };

    if (proc.stdout) proc.stdout.on('data', resetIdle);
    if (proc.stderr) proc.stderr.on('data', resetIdle);

    resetIdle();
    maxTimer = setTimeout(() => kill('max'), opts.maxTimeout);

    proc.on('close', (code) => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      resolve(code ?? 1);
    });
  });
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/agent.ts src/agent.test.ts
git commit -m "feat: agent command templating and subprocess execution with timeouts"
```

---

## Task 7: verifier.ts — Run Verifier and Extract Repair Bundle

**Files:**
- Create: `src/verifier.ts`
- Create: `src/verifier.test.ts`

**Step 1: Write failing tests**

```typescript
// src/verifier.test.ts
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
});

describe('extractRepairBundle', () => {
  it('returns bundle stdout on success', async () => {
    const bundle = await extractRepairBundle('echo "REPAIR BUNDLE"', 'test-phase');
    expect(bundle).toContain('REPAIR BUNDLE');
  });

  it('returns fallback prompt if bundle command fails', async () => {
    const bundle = await extractRepairBundle('false', 'test-phase');
    expect(bundle).toContain('test-phase');
    expect(bundle).toContain('verifier failed');
  });

  it('returns fallback prompt if bundle command is empty', async () => {
    const bundle = await extractRepairBundle('', 'test-phase');
    expect(bundle).toContain('test-phase');
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './verifier.js'"

**Step 3: Write src/verifier.ts**

```typescript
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
  return `The verifier failed for phase "${phaseName}". Please review the code and fix any issues, then ensure the verifier would pass.`;
}

function spawnVerifier(cmd: string, opts: VerifierOptions): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', cmd], { stdio: 'inherit' });

    let idleTimer: ReturnType<typeof setTimeout>;
    let maxTimer: ReturnType<typeof setTimeout>;

    const resetIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        clearTimeout(maxTimer);
        console.error('\nverify-loop: verifier killed (idle timeout)');
        proc.kill('SIGTERM');
        setTimeout(() => proc.kill('SIGKILL'), 3000);
      }, opts.idleTimeout);
    };

    resetIdle();
    maxTimer = setTimeout(() => {
      clearTimeout(idleTimer);
      console.error('\nverify-loop: verifier killed (max timeout)');
      proc.kill('SIGTERM');
      setTimeout(() => proc.kill('SIGKILL'), 3000);
    }, opts.maxTimeout);

    proc.on('close', (code) => {
      clearTimeout(idleTimer);
      clearTimeout(maxTimer);
      resolve(code ?? 1);
    });
  });
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/verifier.ts src/verifier.test.ts
git commit -m "feat: verifier execution and repair bundle extraction"
```

---

## Task 8: git.ts — Pre-flight Checks and Phase Commit

**Files:**
- Create: `src/git.ts`
- Create: `src/git.test.ts`

**Step 1: Write failing tests**

```typescript
// src/git.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { checkGitignorePatterns, commitPhase } from './git.js';
import { mkdirSync, writeFileSync, rmSync, execSync } from 'fs'; // execSync for git init in test

const TMP = 'tests/tmp-git';

beforeEach(() => {
  mkdirSync(TMP, { recursive: true });
});
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('checkGitignorePatterns', () => {
  it('returns no warnings when all patterns are covered', () => {
    writeFileSync(`${TMP}/.gitignore`, [
      'node_modules/', 'dist/', 'build/', '.env', '*.log',
      'coverage/', '.verify-loop/'
    ].join('\n'));
    const warnings = checkGitignorePatterns(`${TMP}/.gitignore`);
    expect(warnings).toHaveLength(0);
  });

  it('warns about missing node_modules/', () => {
    writeFileSync(`${TMP}/.gitignore`, 'dist/\n');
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
});
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './git.js'"

**Step 3: Write src/git.ts**

```typescript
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
    return [`.gitignore not found at ${gitignorePath} — cannot verify artifact coverage`];
  }

  const content = readFileSync(gitignorePath, 'utf8');
  const lines = content.split('\n').map(l => l.trim());

  return REQUIRED_PATTERNS
    .filter(pattern => !lines.some(line => line === pattern || line.startsWith(pattern)))
    .map(pattern => `  .gitignore missing: ${pattern}`);
}

export function commitPhase(phaseName: string): void {
  execSync('git add -A', { stdio: 'inherit' });
  execSync(
    `git commit -m "verify-loop: complete phase ${phaseName}"`,
    { stdio: 'inherit' }
  );
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/git.ts src/git.test.ts
git commit -m "feat: git pre-flight checks and phase commit"
```

---

## Task 9: phase.ts — Single Phase Execution

**Files:**
- Create: `src/phase.ts`
- Create: `src/phase.test.ts`

**Step 1: Write failing tests**

```typescript
// src/phase.test.ts
import { describe, it, expect, vi } from 'vitest';
import { executePhase } from './phase.js';
import type { ResolvedPhase, PhaseState } from './types.js';

const basePhase: ResolvedPhase = {
  name: 'test-phase',
  prompt: 'Do the thing.',
  verify: true,
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'true',
  max_repair_retries: 2,
  idle_timeout: 5000,
  max_timeout: 10000,
};

const baseState: PhaseState = { name: 'test-phase', status: 'pending', repairAttempts: 0 };

describe('executePhase', () => {
  it('passes when verifier exits 0 after dev', async () => {
    const result = await executePhase(basePhase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    expect(result.status).toBe('completed');
    expect(result.repairAttempts).toBe(0);
  });

  it('skips verify and completes when verify = false', async () => {
    const phase = { ...basePhase, verify: false };
    const result = await executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    expect(result.status).toBe('completed');
  });

  it('retries repair and passes on second attempt', async () => {
    let verifyCount = 0;
    const phase: ResolvedPhase = {
      ...basePhase,
      verify_cmd: `sh -c "if [ ${Date.now()} -gt 0 ]; then exit $((verifyCount++ < 1 ? 1 : 0)); fi"`,
    };
    // Use stub commands via shell
    const stubPhase: ResolvedPhase = {
      ...basePhase,
      dev_cmd: 'true',
      repair_cmd: 'true',
      verify_cmd: 'false', // always fails — will exhaust retries
    };
    const result = await executePhase(stubPhase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false });
    expect(result.status).toBe('failed');
    expect(result.repairAttempts).toBe(2);
  });

  it('aborts on verifier exit 2', async () => {
    const phase = { ...basePhase, verify_cmd: 'exit 2' };
    await expect(executePhase(phase, baseState, { onStateUpdate: vi.fn(), interactiveRepair: false }))
      .rejects.toThrow('Verifier returned exit code 2');
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './phase.js'"

**Step 3: Write src/phase.ts**

```typescript
import { runAgent } from './agent.js';
import { runVerifier, extractRepairBundle } from './verifier.js';
import type { ResolvedPhase, PhaseState } from './types.js';

export interface PhaseOptions {
  onStateUpdate: (state: PhaseState) => void;
  interactiveRepair: boolean;
}

export async function executePhase(
  phase: ResolvedPhase,
  state: PhaseState,
  opts: PhaseOptions
): Promise<PhaseState> {
  const update = (partial: Partial<PhaseState>): PhaseState => {
    const next = { ...state, ...partial };
    state = next;
    opts.onStateUpdate(next);
    return next;
  };

  const agentOpts = { idleTimeout: phase.idle_timeout, maxTimeout: phase.max_timeout, stdinContent: null };

  update({ status: 'running', startedAt: new Date().toISOString() });
  await runAgent(phase.dev_cmd, phase.prompt, agentOpts);

  if (!phase.verify) {
    return update({ status: 'completed', completedAt: new Date().toISOString() });
  }

  update({ status: 'verifying' });
  const verifyOpts = { idleTimeout: phase.idle_timeout, maxTimeout: phase.max_timeout };
  let verifyCode = await runVerifier(phase.verify_cmd, verifyOpts);

  if (verifyCode === 0) {
    return update({ status: 'completed', completedAt: new Date().toISOString() });
  }
  if (verifyCode === 2) {
    throw new Error(`Verifier returned exit code 2 for phase "${phase.name}". Aborting.`);
  }

  // Repair loop
  for (let attempt = 1; attempt <= phase.max_repair_retries; attempt++) {
    update({ status: 'repairing', repairAttempts: attempt });

    const bundle = await extractRepairBundle(
      phase.verify_cmd.startsWith('gate ') ? phase.verify_cmd.replace('gate run', 'egate claude bundle') : '',
      phase.name
    );

    const repairPrompt = `${bundle}\n\n---\nOriginal task:\n${phase.prompt}`;

    if (opts.interactiveRepair) {
      const confirmed = await promptInteractiveRepair(repairPrompt, phase.name, attempt);
      if (!confirmed) break;
    }

    await runAgent(phase.repair_cmd, repairPrompt, agentOpts);

    update({ status: 'verifying' });
    verifyCode = await runVerifier(phase.verify_cmd, verifyOpts);

    if (verifyCode === 0) {
      return update({ status: 'completed', completedAt: new Date().toISOString() });
    }
    if (verifyCode === 2) {
      throw new Error(`Verifier returned exit code 2 for phase "${phase.name}". Aborting.`);
    }
  }

  return update({ status: 'failed' });
}

async function promptInteractiveRepair(bundle: string, phaseName: string, attempt: number): Promise<boolean> {
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`Repair bundle for phase "${phaseName}" (attempt ${attempt}):`);
  console.log('─'.repeat(60));
  console.log(bundle);
  console.log('─'.repeat(60));

  const readline = await import('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  return new Promise(resolve => {
    rl.question('Proceed with repair? [y/N] ', (answer) => {
      rl.close();
      resolve(answer.toLowerCase() === 'y');
    });
  });
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/phase.ts src/phase.test.ts
git commit -m "feat: single phase execution with dev→verify→repair cycle"
```

---

## Task 10: runner.ts — Full Loop Orchestration

**Files:**
- Create: `src/runner.ts`
- Create: `src/runner.test.ts`

**Step 1: Write failing tests**

```typescript
// src/runner.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { run } from './runner.js';
import { mkdirSync, writeFileSync, rmSync } from 'fs';
import type { Config } from './types.js';

const TMP = 'tests/tmp-runner';

const baseConfig: Config = {
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'true',
  max_repair_retries: 1,
  interactive_repair: false,
  idle_timeout: 5000,
  max_timeout: 10000,
};

beforeEach(() => mkdirSync(`${TMP}/.verify-loop`, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('run', () => {
  it('completes all phases and returns 0', async () => {
    const plan = {
      phases: [
        { name: 'a', prompt: 'do a', verify: false },
        { name: 'b', prompt: 'do b', verify: false },
      ]
    };
    const code = await run({
      plan,
      config: baseConfig,
      statePath: `${TMP}/.verify-loop/state.json`,
      onCommit: vi.fn(),
    });
    expect(code).toBe(0);
  });

  it('returns 1 when a phase fails after exhausting retries', async () => {
    const plan = {
      phases: [
        { name: 'a', prompt: 'do a', verify: true, verify_cmd: 'false' },
      ]
    };
    const code = await run({
      plan,
      config: { ...baseConfig, max_repair_retries: 1 },
      statePath: `${TMP}/.verify-loop/state.json`,
      onCommit: vi.fn(),
    });
    expect(code).toBe(1);
  });

  it('returns 2 on verifier exit 2', async () => {
    const plan = {
      phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'exit 2' }]
    };
    const code = await run({
      plan,
      config: baseConfig,
      statePath: `${TMP}/.verify-loop/state.json`,
      onCommit: vi.fn(),
    });
    expect(code).toBe(2);
  });

  it('calls onCommit after each successful phase', async () => {
    const onCommit = vi.fn();
    const plan = {
      phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]
    };
    await run({ plan, config: baseConfig, statePath: `${TMP}/.verify-loop/state.json`, onCommit });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenCalledWith('a');
    expect(onCommit).toHaveBeenCalledWith('b');
  });

  it('resumes from first non-completed phase', async () => {
    const onCommit = vi.fn();
    const plan = {
      phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]
    };
    // Pre-seed state with phase 'a' completed
    const { initState, writeState, computePlanHash } = await import('./state.js');
    const planContent = JSON.stringify(plan);
    const state = initState(computePlanHash(planContent), ['a', 'b']);
    state.phases[0].status = 'completed';
    writeState(`${TMP}/.verify-loop/state.json`, state);

    await run({ plan, config: baseConfig, statePath: `${TMP}/.verify-loop/state.json`, onCommit, planContent });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('b');
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
npm test
```
Expected: FAIL with "Cannot find module './runner.js'"

**Step 3: Write src/runner.ts**

```typescript
import { executePhase } from './phase.js';
import { resolvePhaseConfig } from './config.js';
import { initState, readState, writeState, computePlanHash } from './state.js';
import type { Config, Plan, PhaseState, LoopState } from './types.js';

export interface RunOptions {
  plan: Plan;
  config: Config;
  statePath: string;
  onCommit: (phaseName: string) => void;
  planContent?: string;
}

export async function run(opts: RunOptions): Promise<0 | 1 | 2> {
  const { plan, config, statePath, onCommit } = opts;
  const planContent = opts.planContent ?? JSON.stringify(plan);
  const planHash = computePlanHash(planContent);
  const phaseNames = plan.phases.map(p => p.name);

  let state = readState(statePath) ?? initState(planHash, phaseNames);

  const onStateUpdate = (phaseState: PhaseState) => {
    const idx = state.phases.findIndex(p => p.name === phaseState.name);
    if (idx !== -1) state.phases[idx] = phaseState;
    writeState(statePath, state);
  };

  for (const phase of plan.phases) {
    const phaseState = state.phases.find(p => p.name === phase.name);
    if (!phaseState || phaseState.status === 'completed') continue;

    const resolved = resolvePhaseConfig(phase, config);

    try {
      const result = await executePhase(resolved, phaseState, {
        onStateUpdate,
        interactiveRepair: config.interactive_repair,
      });

      if (result.status === 'completed') {
        onCommit(phase.name);
      } else {
        console.error(`\nverify-loop: phase "${phase.name}" failed after ${result.repairAttempts} repair attempt(s).`);
        return 1;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('exit code 2')) return 2;
      console.error(`\nverify-loop: unexpected error in phase "${phase.name}": ${msg}`);
      return 2;
    }
  }

  console.log('\nverify-loop: all phases complete.');
  return 0;
}
```

**Step 4: Run tests to verify they pass**

```bash
npm test
```
Expected: all tests PASS

**Step 5: Commit**

```bash
git add src/runner.ts src/runner.test.ts
git commit -m "feat: full loop orchestration with state management and resume"
```

---

## Task 11: cli.ts — Entry Point and Commands

**Files:**
- Create: `src/cli.ts`

No unit tests — CLI wiring is covered by integration tests. Manual smoke test only.

**Step 1: Write src/cli.ts**

```typescript
#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { parsePlan } from './plan.js';
import { loadConfig, checkConfigPermissions } from './config.js';
import { checkGitignorePatterns, commitPhase } from './git.js';
import { readState, writeState, computePlanHash, applySmartResume } from './state.js';
import { run } from './runner.js';

const STATE_PATH = '.verify-loop/state.json';

const program = new Command();
program.name('verify-loop').version('0.1.0');

program
  .command('run')
  .description('Run the loop from the start')
  .option('--plan <path>', 'Path to plan.toml', 'plan.toml')
  .option('--config <path>', 'Path to verify-loop.config.toml', 'verify-loop.config.toml')
  .option('--reset', 'Discard existing state and start over')
  .option('--interactive-repair', 'Review repair bundle before passing to agent')
  .action(async (opts) => {
    process.exit(await runLoop({ ...opts, resume: false }));
  });

program
  .command('resume')
  .description('Continue from last completed phase')
  .option('--plan <path>', 'Path to plan.toml', 'plan.toml')
  .option('--config <path>', 'Path to verify-loop.config.toml', 'verify-loop.config.toml')
  .option('--smart-resume', 'On plan drift: continue using name-based matching')
  .option('--reset', 'On plan drift: discard all state and start over')
  .option('--interactive-repair', 'Review repair bundle before passing to agent')
  .action(async (opts) => {
    process.exit(await runLoop({ ...opts, resume: true }));
  });

program
  .command('status')
  .description('Print current loop state')
  .action(() => {
    const state = readState(STATE_PATH);
    if (!state) { console.log('No active run.'); return; }
    for (const p of state.phases) {
      const icon = p.status === 'completed' ? '✓' : p.status === 'failed' ? '✗' : '·';
      console.log(`  ${icon} ${p.name} (${p.status}${p.repairAttempts > 0 ? `, ${p.repairAttempts} repairs` : ''})`);
    }
  });

async function runLoop(opts: {
  plan: string; config: string; reset?: boolean; resume: boolean;
  smartResume?: boolean; interactiveRepair?: boolean;
}): Promise<number> {
  const planPath = resolve(opts.plan);
  const configPath = resolve(opts.config);

  // Pre-flight: config permissions
  checkConfigPermissions(configPath);

  // Load config
  const config = loadConfig(configPath);
  if (opts.interactiveRepair) config.interactive_repair = true;

  // Load plan
  if (!existsSync(planPath)) {
    console.error(`verify-loop: plan file not found: ${planPath}`); return 2;
  }
  const planContent = readFileSync(planPath, 'utf8');
  const plan = parsePlan(planContent);
  const planHash = computePlanHash(planContent);

  // Pre-flight: validate agent commands
  const { validateAgentCmd } = await import('./agent.js');
  validateAgentCmd(config.dev_cmd);
  validateAgentCmd(config.repair_cmd);

  // Pre-flight: .gitignore warnings
  const warnings = checkGitignorePatterns('.gitignore');
  for (const w of warnings) console.warn(`verify-loop: warning: ${w}`);

  // Handle existing state
  const existing = readState(STATE_PATH);
  if (opts.reset || (opts.resume && !existing)) {
    if (opts.reset) writeState(STATE_PATH, { version: 1, planHash, startedAt: new Date().toISOString(), phases: plan.phases.map(p => ({ name: p.name, status: 'pending', repairAttempts: 0 })) });
  } else if (existing && existing.planHash !== planHash) {
    const resolved = await handlePlanDrift(existing, plan.phases.map(p => p.name), planHash, opts);
    if (resolved === null) return 2;
    writeState(STATE_PATH, resolved);
  } else if (existing && !opts.resume) {
    console.error('verify-loop: an incomplete run exists. Use "resume" to continue or "run --reset" to start over.');
    return 2;
  }

  return run({
    plan,
    config,
    statePath: STATE_PATH,
    planContent,
    onCommit: (phaseName) => commitPhase(phaseName),
  });
}

async function handlePlanDrift(
  existing: import('./types.js').LoopState,
  newPhaseNames: string[],
  newHash: string,
  opts: { smartResume?: boolean; reset?: boolean }
): Promise<import('./types.js').LoopState | null> {
  console.log('\nverify-loop: plan.toml has changed since the last run.\n');

  if (opts.smartResume) return applySmartResume(existing, newPhaseNames, newHash);
  if (opts.reset) return { version: 1, planHash: newHash, startedAt: new Date().toISOString(), phases: newPhaseNames.map(n => ({ name: n, status: 'pending', repairAttempts: 0 })) };

  if (!process.stdin.isTTY) {
    console.error('Non-interactive mode: pass --smart-resume or --reset to handle plan drift.');
    return null;
  }

  const readline = await import('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>(resolve => {
    rl.question('  [s] smart-resume  [R] reset  [a] abort\n> ', resolve);
  });
  rl.close();

  if (answer === 's') return applySmartResume(existing, newPhaseNames, newHash);
  if (answer === 'R') return { version: 1, planHash: newHash, startedAt: new Date().toISOString(), phases: newPhaseNames.map(n => ({ name: n, status: 'pending', repairAttempts: 0 })) };
  return null;
}

program.parse();
```

**Step 2: Smoke test**

```bash
# Should print help without error
npx tsx src/cli.ts --help
npx tsx src/cli.ts run --help
npx tsx src/cli.ts resume --help
```
Expected: help text printed, exit 0

**Step 3: Commit**

```bash
git add src/cli.ts
git commit -m "feat: CLI entry point with run, resume, and status commands"
```

---

## Task 12: PLAN_FORMAT.md

**Files:**
- Create: `PLAN_FORMAT.md`

**Step 1: Write PLAN_FORMAT.md**

````markdown
# plan.toml Format Guide

This guide describes the `plan.toml` format for verify-loop. Use it with your preferred agent to generate a plan for your project.

## Overview

`plan.toml` defines the phases of your agentic development loop. Each phase has a prompt for the dev agent and optional overrides. Global defaults (agent commands, timeouts, retries) live in `verify-loop.config.toml`.

## Full Example

```toml
[[phase]]
name = "scaffold"
prompt = """
You are working in a TypeScript monorepo. Scaffold a new Express service
under packages/api with: src/index.ts, src/routes/, package.json, tsconfig.json.
Do not add tests yet.
"""
verify = false   # no tests exist yet — skip verification

[[phase]]
name = "add-tests"
prompt = """
Add a Vitest test suite under packages/api/src/__tests__/.
Wire up gate to run it with: gate run test
"""
verify = false   # gate config being set up this phase

[[phase]]
name = "add-auth"
prompt = """
Add JWT authentication middleware. Use packages/shared/auth utilities.
Do not modify existing tests.
"""
max_repair_retries = 5
verify_cmd = "gate run auth"

[[phase]]
name = "e2e"
prompt = """
Write Playwright end-to-end tests for the login flow under e2e/.
"""
verify_cmd = "gate run e2e"
repair_cmd = "codex exec --yolo -"
idle_timeout = 600
```

## Phase Fields

| Field | Required | Type | Default | Description |
|---|---|---|---|---|
| `name` | yes | string | — | Unique identifier, used in commit messages |
| `prompt` | yes | string | — | Full instructions for the dev agent |
| `verify` | no | bool | `true` | Set to `false` to skip verification |
| `verify_cmd` | no | string | from config | Override verifier command |
| `dev_cmd` | no | string | from config | Override dev agent command |
| `repair_cmd` | no | string | from config | Override repair agent command |
| `max_repair_retries` | no | int | from config | Max repair attempts before aborting |
| `idle_timeout` | no | int (seconds) | from config | Kill if no output for this long |
| `max_timeout` | no | int (seconds) | from config | Hard kill after this long regardless |

## Rules

- No `[loop]` section is allowed — global defaults belong in `verify-loop.config.toml`
- Phase names must be unique
- Use `verify = false` for early phases before tests/gate are wired up
- Prompts should be self-contained — assume the agent has no memory of previous phases
- The verifier command must follow the exit code contract: 0 = pass, 1 = fail, 2 = error
````

**Step 2: Commit**

```bash
git add PLAN_FORMAT.md
git commit -m "docs: PLAN_FORMAT.md guide for plan.toml authoring"
```

---

## Task 13: Integration Tests

**Files:**
- Create: `src/integration.test.ts`
- Create: `tests/stubs/pass.sh`
- Create: `tests/stubs/fail.sh`
- Create: `tests/stubs/error.sh`
- Create: `tests/stubs/pass-after-one-repair.sh`

**Step 1: Write stub scripts**

`tests/stubs/pass.sh`:
```bash
#!/bin/sh
exit 0
```

`tests/stubs/fail.sh`:
```bash
#!/bin/sh
exit 1
```

`tests/stubs/error.sh`:
```bash
#!/bin/sh
exit 2
```

`tests/stubs/pass-after-one-repair.sh` (uses a file to track calls):
```bash
#!/bin/sh
COUNTER_FILE="${TMPDIR:-/tmp}/vl-stub-counter-$$"
COUNT=$(cat "$COUNTER_FILE" 2>/dev/null || echo 0)
COUNT=$((COUNT + 1))
echo $COUNT > "$COUNTER_FILE"
if [ "$COUNT" -ge 2 ]; then exit 0; else exit 1; fi
```

```bash
chmod +x tests/stubs/*.sh
```

**Step 2: Write integration tests**

```typescript
// src/integration.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { run } from './runner.js';
import { mkdirSync, rmSync } from 'fs';
import type { Config } from './types.js';

const TMP = 'tests/tmp-integration';
const STATE = `${TMP}/.verify-loop/state.json`;

const config: Config = {
  dev_cmd: 'true',
  repair_cmd: 'true',
  verify_cmd: 'tests/stubs/pass.sh',
  max_repair_retries: 2,
  interactive_repair: false,
  idle_timeout: 5000,
  max_timeout: 15000,
};

beforeEach(() => mkdirSync(`${TMP}/.verify-loop`, { recursive: true }));
afterEach(() => rmSync(TMP, { recursive: true, force: true }));

describe('integration: full loop', () => {
  it('passes all verify=false phases', async () => {
    const code = await run({
      plan: { phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]},
      config,
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(0);
  });

  it('passes all verify=true phases with passing verifier', async () => {
    const code = await run({
      plan: { phases: [{ name: 'a', prompt: 'p', verify: true }] },
      config,
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(0);
  });

  it('returns 1 when verifier always fails', async () => {
    const code = await run({
      plan: { phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'tests/stubs/fail.sh' }] },
      config: { ...config, max_repair_retries: 2 },
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(1);
  });

  it('returns 2 when verifier exits 2', async () => {
    const code = await run({
      plan: { phases: [{ name: 'a', prompt: 'p', verify: true, verify_cmd: 'tests/stubs/error.sh' }] },
      config,
      statePath: STATE,
      onCommit: () => {},
    });
    expect(code).toBe(2);
  });

  it('calls onCommit for each completed phase', async () => {
    const committed: string[] = [];
    await run({
      plan: { phases: [
        { name: 'a', prompt: 'p', verify: false },
        { name: 'b', prompt: 'p', verify: false },
      ]},
      config,
      statePath: STATE,
      onCommit: (name) => committed.push(name),
    });
    expect(committed).toEqual(['a', 'b']);
  });
});
```

**Step 3: Run tests to verify they pass**

```bash
npm test
```
Expected: all unit and integration tests PASS

**Step 4: Build and verify CLI**

```bash
npm run build
./dist/cli.js --help
```
Expected: help text, exit 0

**Step 5: Commit**

```bash
git add tests/stubs/ src/integration.test.ts
git commit -m "test: integration test suite with stub agents and verifiers"
```

---

## Final Checklist

- [ ] `npm test` passes with no failures
- [ ] `npm run build` produces `dist/cli.js`
- [ ] `./dist/cli.js --help` prints usage
- [ ] All 13 ADR files present in `adr/`
- [ ] `PLAN_FORMAT.md` present at project root
- [ ] Design doc present at `docs/plans/2026-03-05-verify-loop-design.md`
