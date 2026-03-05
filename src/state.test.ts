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

  it('resets failed phase to pending', () => {
    const state: LoopState = initState('old', ['scaffold']);
    state.phases[0].status = 'failed';
    const result = applySmartResume(state, ['scaffold'], 'newhash');
    expect(result.phases[0].status).toBe('pending');
  });
});
