import { readState } from './state.js';
import type { LoopState, LoopEvent } from './types.js';

export function diffState(prev: LoopState, next: LoopState, total: number): LoopEvent[] {
  const events: LoopEvent[] = [];

  for (let i = 0; i < next.phases.length; i++) {
    const n = next.phases[i];
    const p = prev.phases.find(ph => ph.name === n.name);
    const prevStatus = p?.status ?? 'pending';
    const prevRepairs = p?.repairAttempts ?? 0;

    const statusChanged = prevStatus !== n.status;
    const repairsChanged = prevRepairs !== n.repairAttempts;

    if (!statusChanged && !repairsChanged) continue;

    switch (n.status) {
      case 'running':
        if (statusChanged) events.push({ type: 'phase:started', phase: n.name, index: i, total });
        break;
      case 'verifying':
        if (statusChanged) events.push({ type: 'phase:verifying', phase: n.name, index: i, total });
        break;
      case 'repairing':
        if (statusChanged || repairsChanged) {
          events.push({ type: 'phase:repairing', phase: n.name, index: i, total, attempt: n.repairAttempts, maxAttempts: 0 }); // maxAttempts is not stored in state.json; 0 indicates unknown
        }
        break;
      case 'completed': {
        if (statusChanged) {
          const elapsedMs = n.startedAt && n.completedAt
            ? new Date(n.completedAt).getTime() - new Date(n.startedAt).getTime()
            : 0;
          events.push({ type: 'phase:completed', phase: n.name, index: i, total, elapsedMs });
        }
        break;
      }
      case 'failed':
        if (statusChanged) events.push({ type: 'phase:failed', phase: n.name, index: i, total, repairAttempts: n.repairAttempts });
        break;
    }
  }

  return events;
}

export function isTerminalState(state: LoopState): boolean {
  if (state.phases.length === 0) return false;
  return state.phases.every(p => p.status === 'completed') ||
    state.phases.some(p => p.status === 'failed');
}

function formatTimestamp(): string {
  const now = new Date();
  const hh = now.getHours().toString().padStart(2, '0');
  const mm = now.getMinutes().toString().padStart(2, '0');
  const ss = now.getSeconds().toString().padStart(2, '0');
  return `[${hh}:${mm}:${ss}]`;
}

function formatEvent(e: LoopEvent, total: number): string {
  const ts = formatTimestamp();
  switch (e.type) {
    case 'phase:started':
      return `${ts} phase:started    [${e.index + 1}/${total}] ${e.phase}`;
    case 'phase:verifying':
      return `${ts} phase:verifying  [${e.index + 1}/${total}] ${e.phase}`;
    case 'phase:repairing':
      return `${ts} phase:repairing  [${e.index + 1}/${total}] ${e.phase}  attempt ${e.attempt}`;
    case 'phase:completed':
      return `${ts} phase:completed  [${e.index + 1}/${total}] ${e.phase}`;
    case 'phase:failed':
      return `${ts} phase:failed     [${e.index + 1}/${total}] ${e.phase}`;
    default:
      return '';
  }
}

export async function runMonitor(statePath: string, intervalMs: number): Promise<void> {
  let prev: LoopState | null = null;
  let interrupted = false;

  const onSigint = () => { interrupted = true; };
  process.once('SIGINT', onSigint);

  return new Promise(resolve => {
    const poll = () => {
      if (interrupted) {
        process.off('SIGINT', onSigint);
        console.log('interrupted');
        resolve();
        return;
      }

      const next = readState(statePath);
      if (!next) {
        setTimeout(poll, intervalMs);
        return;
      }

      const total = next.phases.length;
      const fakePrev: LoopState = prev ?? { ...next, phases: [] };
      const events = diffState(fakePrev, next, total);
      prev = next;

      for (const e of events) {
        const line = formatEvent(e, total);
        if (line) console.log(line);
      }

      if (isTerminalState(next)) {
        const allDone = next.phases.every(p => p.status === 'completed');
        const failed = next.phases.find(p => p.status === 'failed');
        if (allDone) {
          console.log('verify-loop: loop completed');
        } else if (failed) {
          console.log(`verify-loop: loop failed at "${failed.name}"`);
        }
        process.off('SIGINT', onSigint);
        resolve();
        return;
      }

      setTimeout(poll, intervalMs);
    };

    setTimeout(poll, intervalMs);
  });
}
