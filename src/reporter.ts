import type { LoopEvent } from './types.js';

const SPINNER_FRAMES = ['▸  ', '▸▸ ', '▸▸▸'];

interface PhaseRecord {
  phase: string;
  index: number;
  total: number;
  label: string;
  startMs: number;
  elapsedMs?: number;
  repairAttempts?: number;
}

export class StatusReporter {
  private stderr: NodeJS.WriteStream;
  private records = new Map<string, PhaseRecord>();
  private current: PhaseRecord | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private spinnerFrame = 0;

  constructor(stderr: NodeJS.WriteStream = process.stderr) {
    this.stderr = stderr;
  }

  onEvent = (e: LoopEvent): void => {
    switch (e.type) {
      case 'phase:started': {
        const rec: PhaseRecord = {
          phase: e.phase, index: e.index, total: e.total,
          label: 'running', startMs: Date.now(),
        };
        this.records.set(e.phase, rec);
        this.current = rec;
        if (this.stderr.isTTY) {
          this.startTimer();
        } else {
          this.writeLine(this.renderLine(rec));
        }
        break;
      }
      case 'phase:verifying': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.label = 'verifying';
        if (!this.stderr.isTTY) this.writeLine(this.renderLine(rec));
        break;
      }
      case 'phase:repairing': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.label = `repairing (${e.attempt}/${e.maxAttempts})`;
        if (!this.stderr.isTTY) this.writeLine(this.renderLine(rec));
        break;
      }
      case 'phase:completed': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.elapsedMs = e.elapsedMs;
        this.stopTimer();
        const line = `${this.prefix(rec)}  ✓ completed  ${this.formatElapsed(e.elapsedMs)}`;
        if (this.stderr.isTTY) {
          this.stderr.write(`\r${line}\n`);
        } else {
          this.writeLine(line);
        }
        this.current = null;
        break;
      }
      case 'phase:failed': {
        const rec = this.records.get(e.phase);
        if (!rec) break;
        rec.repairAttempts = e.repairAttempts;
        this.stopTimer();
        const repairs = e.repairAttempts > 0
          ? `  (${e.repairAttempts} repair${e.repairAttempts > 1 ? 's' : ''})`
          : '';
        const elapsed = this.formatElapsed(Date.now() - rec.startMs);
        const line = `${this.prefix(rec)}  ✗ failed${repairs}  ${elapsed}`;
        if (this.stderr.isTTY) {
          this.stderr.write(`\r${line}\n`);
        } else {
          this.writeLine(line);
        }
        this.current = null;
        break;
      }
      case 'loop:completed': {
        this.writeLine('');
        for (const rec of this.records.values()) {
          const icon = rec.elapsedMs != null ? '✓' : '✗';
          const elapsed = rec.elapsedMs != null ? this.formatElapsed(rec.elapsedMs) : '';
          const repairs = rec.repairAttempts != null && rec.repairAttempts > 0
            ? `  (${rec.repairAttempts} repair${rec.repairAttempts > 1 ? 's' : ''})`
            : '';
          this.writeLine(`  ${icon} ${rec.phase.padEnd(20)} ${elapsed}${repairs}`);
        }
        this.writeLine('─'.repeat(40));
        this.writeLine(`  Total: ${this.formatElapsed(e.elapsedMs)}`);
        this.writeLine('');
        break;
      }
      case 'loop:failed': {
        this.stopTimer();
        this.writeLine(`\nverify-loop: failed — phase "${e.phase}" exhausted ${e.repairAttempts} repair attempt(s).`);
        break;
      }
      case 'loop:aborted': {
        this.stopTimer();
        this.writeLine(`\nverify-loop: aborting — ${e.reason}`);
        break;
      }
    }
  };

  // Exposed for testing and for the internal timer
  tick(): void {
    const rec = this.current;
    if (!rec) return;
    const elapsed = this.formatElapsed(Date.now() - rec.startMs);
    const spinner = SPINNER_FRAMES[this.spinnerFrame % SPINNER_FRAMES.length];
    this.spinnerFrame++;
    this.stderr.write(`\r${this.renderLine(rec, elapsed, spinner)}`);
  }

  formatElapsed(ms: number): string {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec.toString().padStart(2, '0')}`;
  }

  private prefix(rec: PhaseRecord): string {
    return `[${rec.index + 1}/${rec.total}] ${rec.phase}`;
  }

  private renderLine(rec: PhaseRecord, elapsed?: string, spinner?: string): string {
    const e = elapsed ?? this.formatElapsed(Date.now() - rec.startMs);
    const s = spinner ?? '';
    return `${this.prefix(rec)}  ${rec.label}  ${e} ${s}`.trimEnd();
  }

  private writeLine(s: string): void {
    this.stderr.write(s + '\n');
  }

  private startTimer(): void {
    this.tick(); // immediate first frame
    this.timer = setInterval(() => this.tick(), 1000);
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
