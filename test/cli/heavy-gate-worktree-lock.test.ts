/**
 * task-386 (`dl-250` (b); approver ruling D1 (a)), the developer's own tests beside red's: the paths of the worktree's
 * lock and of the slots that red's files do not reach.
 *
 * - A worktree lock left by a dead pid, or holding no lock record, is taken over with one stderr line naming it
 *   "of this worktree" and no trace record (the slot's own takeover carries the trace).
 * - A slot file beyond the cap (a cap lowered while it was held) counts among the live holders, and a gate nested in
 *   a holder of slot 2 is nested.
 * - A gate whose slot wait throws leaves no worktree lock behind.
 *
 * Determinism: time, load, cores, liveness, sleep and the log are injected; every lock lives in a `mkdtemp`
 * directory and every call gets an environment built here.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { acquireHeavyGate, gateLockPath, gateTracePath, gateWorktreeLockPath, releaseHeavyGate } from '../../scripts/heavy-gate.cjs';

const T0 = Date.parse('2026-12-05T10:00:00.000Z');
const T0_ISO = '2026-12-05T10:00:00.000Z';
const HOLDER_START = '2026-12-05T09:00:00.000Z';
const W1 = '/abs/worktree-1';
const W2 = '/abs/worktree-2';
const W3 = '/abs/worktree-3';
const ME = 4242;
const DEAD_PID = 999003;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wf-heavy-gate-worktree-lock-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function deps(over: { env?: Record<string, string>; live?: number[]; onSleep?: (n: number) => void; worktree?: string } = {}) {
  const lines: string[] = [];
  let sleeps = 0;
  const live = new Set([ME, ...(over.live ?? [])]);
  const options = {
    dir,
    gate: 'test',
    worktree: over.worktree ?? W1,
    pid: ME,
    env: over.env ?? {},
    loadavg: () => [0, 0, 0],
    cpus: () => 12,
    isAlive: (pid: number) => live.has(pid),
    now: () => T0,
    sleep: async () => {
      sleeps += 1;
      if (sleeps > 50) throw new Error('the fake sleep was called more than 50 times: the gate never acquired');
      over.onSleep?.(sleeps);
    },
    log: (message: string) => lines.push(message),
    pollMs: 1,
  };
  return { options, lines, sleeps: () => sleeps };
}

const events = (): unknown[] =>
  existsSync(gateTracePath(dir))
    ? readFileSync(gateTracePath(dir), 'utf-8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => (JSON.parse(line) as { event: string }).event)
    : [];

describe('task-386 — the worktree lock: a stale one is taken over, with one line and no trace record', () => {
  it('left by a pid that is not running: one line naming the lock of this worktree and the pid, then acquired', async () => {
    const lock = gateWorktreeLockPath(dir, W1);
    writeFileSync(lock, `${JSON.stringify({ pid: DEAD_PID, worktree: W1, gate: 'build', start: HOLDER_START })}\n`);
    const d = deps();
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: false });
    expect(d.lines).toEqual([`heavy gate test: took over the lock ${lock} of this worktree, left by pid ${DEAD_PID}, which is not running (dl-250).`]);
    expect(JSON.parse(readFileSync(lock, 'utf-8'))).toEqual({ pid: ME, worktree: W1, gate: 'test', start: T0_ISO });
    expect(events()).toEqual(['acquire']);
    expect(existsSync(`${lock}.break`)).toBe(false);
  });

  it('holding no lock record: one line saying so, then acquired', async () => {
    const lock = gateWorktreeLockPath(dir, W1);
    writeFileSync(lock, 'not a lock record\n');
    const d = deps();
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: false });
    expect(d.lines).toEqual([`heavy gate test: took over the lock ${lock} of this worktree, whose content is not a lock record (dl-250).`]);
    expect(events()).toEqual(['acquire']);
  });

  it('its break lock held by a live pid: one wait line naming the break lock, then acquired once it is gone', async () => {
    const lock = gateWorktreeLockPath(dir, W1);
    const breaker = 31337;
    writeFileSync(lock, `${JSON.stringify({ pid: DEAD_PID, worktree: W1, gate: 'build', start: HOLDER_START })}\n`);
    writeFileSync(`${lock}.break`, `${JSON.stringify({ pid: breaker })}\n`);
    const d = deps({
      live: [breaker],
      onSleep: (n) => {
        if (n === 2) rmSync(`${lock}.break`);
      },
    });
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: false });
    expect(d.lines[0]).toBe(
      `heavy gate test: waiting for the break lock ${lock}.break, held by pid ${breaker} while it takes over the lock left by pid ${DEAD_PID} ` +
        `(remove ${lock}.break if no heavy gate is starting) (dl-250).`,
    );
    expect(d.lines).toHaveLength(2);
    expect(d.lines[1]).toContain('of this worktree');
  });
});

describe('task-386 — slots beyond the cap and nesting in slot 2', () => {
  it('a slot file beyond the cap held by a live pid counts: under cap 1 the gate waits, naming the machine-wide lock', async () => {
    writeFileSync(join(dir, 'heavy-gate.2.lock'), `${JSON.stringify({ pid: 2, worktree: W2, gate: 'coverage', start: HOLDER_START })}\n`);
    const d = deps({
      live: [2],
      onSleep: (n) => {
        if (n === 2) rmSync(join(dir, 'heavy-gate.2.lock'));
      },
    });
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: false });
    expect(d.sleeps()).toBeGreaterThanOrEqual(2);
    expect(d.lines).toEqual([`heavy gate test: waiting for the machine-wide lock ${gateLockPath(dir, 2)}, held by pid 2 in ${W2} since ${HOLDER_START} (dl-170).`]);
    expect(JSON.parse(readFileSync(gateLockPath(dir), 'utf-8'))).toMatchObject({ pid: ME, worktree: W1 });
  });

  it('WINGFOIL_GATE_HOLDER naming the live holder of slot 2: nested, nothing written', async () => {
    writeFileSync(gateLockPath(dir, 2), `${JSON.stringify({ pid: 2, worktree: W2, gate: 'test', start: HOLDER_START })}\n`);
    const d = deps({ env: { WINGFOIL_GATE_SLOTS: '2', WINGFOIL_GATE_HOLDER: '2' }, live: [2], worktree: W3 });
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: true });
    expect(existsSync(gateWorktreeLockPath(dir, W3))).toBe(false);
    expect(existsSync(gateTracePath(dir))).toBe(false);
  });

  it('a slot wait that throws leaves no worktree lock behind', async () => {
    writeFileSync(gateLockPath(dir), `${JSON.stringify({ pid: 2, worktree: W2, gate: 'test', start: HOLDER_START })}\n`);
    const d = deps({
      live: [2],
      onSleep: () => {
        throw new Error('interrupted');
      },
    });
    await expect(acquireHeavyGate(d.options)).rejects.toThrow('interrupted');
    expect(existsSync(gateWorktreeLockPath(dir, W1))).toBe(false);
    expect(releaseHeavyGate({ dir, pid: ME })).toBe(false);
  });
});
