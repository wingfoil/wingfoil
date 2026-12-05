/**
 * task-386 (`dl-250` (b); approver rulings D1–D13, 2026-12-05) — the heavy-gate lock keyed per worktree under the
 * machine-wide cap `WINGFOIL_GATE_SLOTS`, and the one trace (version 2) every slot writes to.
 *
 * - AC 1 (red-first): `gateSlots` reads the cap (unset or empty → 1, `^[1-9][0-9]*$` → that number, anything else
 *   throws naming the variable, D7); slot 1 is today's `<dir>/heavy-gate.lock`, slot k ≥ 2 `<dir>/heavy-gate.<k>.lock`;
 *   the worktree's lock `<dir>/heavy-gate.worktree-<key>.lock`, `<key>` the first 16 hex digits of the sha256 of the
 *   worktree's realpath (D1 (a)). Under a cap of 2 two worktrees hold at once and a third waits with one line naming
 *   both holders; two gates of one worktree share its slot (the second waits on the worktree's lock); a stale slot is
 *   taken over per slot; with the variable unset the wait line is today's; an invalid cap stops the gate, through the
 *   API and through the CLI.
 * - AC 2 (red-first): one trace per gate directory, whatever the cap, holding every worktree's records, each with
 *   `v: 2` and its `slot`, keys in the declared order.
 *
 * Determinism: time, load, cores, liveness, sleep and the log are injected (the `deps()` pattern of
 * `heavy-gate.test.ts`); every lock lives in a `mkdtemp` directory and every call gets an environment built here,
 * never `process.env`.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import {
  GATE_DIR_ENV,
  GATE_HOLDER_ENV,
  GATE_SLOTS_ENV,
  TRACE_VERSION,
  acquireHeavyGate,
  gateDir,
  gateLockPath,
  gateSlots,
  gateTracePath,
  gateWorktreeLockPath,
  releaseHeavyGate,
} from '../../scripts/heavy-gate.cjs';

const REPO_ROOT = join(__dirname, '..', '..');
const SCRIPT = join(REPO_ROOT, 'scripts', 'heavy-gate.cjs');

const T0 = Date.parse('2026-12-05T10:00:00.000Z');
const T1 = Date.parse('2026-12-05T10:05:00.000Z');
const T2 = Date.parse('2026-12-05T10:20:00.000Z');
const T0_ISO = '2026-12-05T10:00:00.000Z';
const T1_ISO = '2026-12-05T10:05:00.000Z';
const T2_ISO = '2026-12-05T10:20:00.000Z';
const HOLDER_START = '2026-12-05T09:00:00.000Z';

const W1 = '/abs/worktree-1';
const W2 = '/abs/worktree-2';
const W3 = '/abs/worktree-3';
const ME = 4242;
const DEAD_PID = 999002;
const LIVE = new Set([1, 2, 3, 4, ME]);

const ACQUIRE_KEYS = ['v', 'event', 'gate', 'slot', 'pid', 'worktree', 'start', 'waited_ms', 'filtered'];
const RELEASE_KEYS = ['v', 'event', 'gate', 'slot', 'pid', 'worktree', 'start', 'end', 'status', 'signal'];
const TAKEOVER_KEYS = ['v', 'event', 'gate', 'slot', 'pid', 'worktree', 'at', 'stale'];
const LOCK_KEYS = ['pid', 'worktree', 'gate', 'start'];

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wf-heavy-gate-slots-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

type JsonRecord = Record<string, unknown>;

/** The one JSON line of the lock file at `path`, parsed. */
function lockAt(path: string): JsonRecord {
  const raw = readFileSync(path, 'utf-8');
  expect(raw.split('\n').filter((line) => line !== '')).toHaveLength(1);
  return JSON.parse(raw.trim()) as JsonRecord;
}

/** Every trace line, parsed; `[]` when the trace was never written. */
function traceRecords(): JsonRecord[] {
  const path = gateTracePath(dir);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf-8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as JsonRecord);
}

/** Write a slot file as another holder left it; its content. */
function plant(path: string, holder: { pid: number; worktree: string; gate: string; start: string }): string {
  const content = `${JSON.stringify(holder)}\n`;
  writeFileSync(path, content);
  return content;
}

/**
 * The injected dependencies of one gate: a fixed clock, load 0 on 12 cores, the pids of `LIVE` alive and every other
 * dead, a `sleep` that resolves at once and runs `onSleep(n)` on its n-th call, and a log that collects.
 */
function deps(over: {
  pid: number;
  worktree: string;
  env?: Record<string, string>;
  gate?: string;
  isAlive?: (pid: number) => boolean;
  onSleep?: (n: number) => void;
  now?: () => number;
}) {
  const lines: string[] = [];
  let sleeps = 0;
  const options = {
    dir,
    gate: over.gate ?? 'test',
    worktree: over.worktree,
    pid: over.pid,
    env: over.env ?? { [GATE_SLOTS_ENV]: '2' },
    loadavg: () => [0, 0, 0],
    cpus: () => 12,
    isAlive: over.isAlive ?? ((pid: number) => LIVE.has(pid)),
    now: over.now ?? (() => T0),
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

describe('task-386 AC 1 — the cap, the slot files and the worktree key', () => {
  it('the cap variable is WINGFOIL_GATE_SLOTS and the trace version is 2', () => {
    expect(GATE_SLOTS_ENV).toBe('WINGFOIL_GATE_SLOTS');
    expect(TRACE_VERSION).toBe(2);
  });

  it('gateSlots: 1 when unset or empty, the integer for ^[1-9][0-9]*$', () => {
    expect(gateSlots({})).toBe(1);
    expect(gateSlots({ WINGFOIL_GATE_SLOTS: '' })).toBe(1);
    expect(gateSlots({ WINGFOIL_GATE_SLOTS: '1' })).toBe(1);
    expect(gateSlots({ WINGFOIL_GATE_SLOTS: '3' })).toBe(3);
    expect(gateSlots({ WINGFOIL_GATE_SLOTS: '12' })).toBe(12);
  });

  it.each(['0', '-1', '2.5', 'x', '03'])('gateSlots: %j throws an Error naming WINGFOIL_GATE_SLOTS and the value (D7)', (value) => {
    let caught: unknown;
    try {
      gateSlots({ WINGFOIL_GATE_SLOTS: value });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();
    const message = (caught as { message?: unknown }).message;
    expect(typeof message).toBe('string');
    expect(message as string).toContain('WINGFOIL_GATE_SLOTS');
    expect(message as string).toContain(value);
  });

  it('slot 1 is today\'s <dir>/heavy-gate.lock (the default), slot k >= 2 is <dir>/heavy-gate.<k>.lock', () => {
    expect(gateLockPath(dir)).toBe(join(dir, 'heavy-gate.lock'));
    expect(gateLockPath(dir, 1)).toBe(join(dir, 'heavy-gate.lock'));
    expect(gateLockPath(dir, 2)).toBe(join(dir, 'heavy-gate.2.lock'));
    expect(gateLockPath(dir, 3)).toBe(join(dir, 'heavy-gate.3.lock'));
  });

  it('the worktree lock lives in the gate directory, keyed by the first 16 hex digits of the sha256 of the realpath', () => {
    const base = mkdtempSync(join(tmpdir(), 'wf-heavy-gate-slots-wt-'));
    try {
      const real = join(base, 'real');
      const other = join(base, 'other');
      mkdirSync(real);
      mkdirSync(other);
      const link = join(base, 'link');
      symlinkSync(real, link);
      const key = createHash('sha256').update(realpathSync(real)).digest('hex').slice(0, 16);
      expect(dirname(gateWorktreeLockPath(dir, real))).toBe(dir);
      expect(basename(gateWorktreeLockPath(dir, real))).toBe(`heavy-gate.worktree-${key}.lock`);
      expect(gateWorktreeLockPath(dir, link)).toBe(gateWorktreeLockPath(dir, real));
      expect(gateWorktreeLockPath(dir, other)).not.toBe(gateWorktreeLockPath(dir, real));
      // A worktree that does not exist is keyed by the path as given.
      const given = createHash('sha256').update(W1).digest('hex').slice(0, 16);
      expect(gateWorktreeLockPath(dir, W1)).toBe(join(dir, `heavy-gate.worktree-${given}.lock`));
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('task-386 AC 1 — a gate takes the slot of its worktree and waits while N worktrees hold slots', () => {
  it('cap 2: the gates of two worktrees both hold at once, slot 1 and slot 2, with no wait line', async () => {
    const a = deps({ pid: 1, worktree: W1 });
    const b = deps({ pid: 2, worktree: W2, now: () => T1 });
    await expect(acquireHeavyGate(a.options)).resolves.toEqual({ nested: false });
    await expect(acquireHeavyGate(b.options)).resolves.toEqual({ nested: false });
    expect([a.lines, b.lines, a.sleeps(), b.sleeps()]).toEqual([[], [], 0, 0]);
    const slot1 = lockAt(gateLockPath(dir, 1));
    const slot2 = lockAt(gateLockPath(dir, 2));
    expect(Object.keys(slot1)).toEqual(LOCK_KEYS);
    expect(slot1).toEqual({ pid: 1, worktree: W1, gate: 'test', start: T0_ISO });
    expect(slot2).toEqual({ pid: 2, worktree: W2, gate: 'test', start: T1_ISO });
  });

  it('cap 2: a third worktree waits with exactly one line naming both holders in slot order, then takes slot 1 once its holder releases', async () => {
    await acquireHeavyGate(deps({ pid: 1, worktree: W1 }).options);
    await acquireHeavyGate(deps({ pid: 2, worktree: W2, now: () => T1 }).options);
    const c = deps({
      pid: 3,
      worktree: W3,
      now: () => T2,
      onSleep: (n) => {
        if (n === 2) releaseHeavyGate({ dir, pid: 1, now: () => T2, status: 0 });
      },
    });
    await expect(acquireHeavyGate(c.options)).resolves.toEqual({ nested: false });
    expect(c.sleeps()).toBeGreaterThanOrEqual(2);
    expect(c.lines).toEqual([
      `heavy gate test: waiting for one of the 2 slots of WINGFOIL_GATE_SLOTS, held by pid 1 in ${W1} since ${T0_ISO}; pid 2 in ${W2} since ${T1_ISO} (dl-250).`,
    ]);
    expect(lockAt(gateLockPath(dir, 1))).toEqual({ pid: 3, worktree: W3, gate: 'test', start: T2_ISO });
    expect(lockAt(gateLockPath(dir, 2))).toMatchObject({ pid: 2, worktree: W2 });
  });

  it('cap 2: a second gate of the same worktree waits on the worktree\'s lock (one line naming pid 1), takes no other slot meanwhile, and acquires after the release', async () => {
    await acquireHeavyGate(deps({ pid: 1, worktree: W1, gate: 'coverage' }).options);
    const slot2SeenWhileWaiting: boolean[] = [];
    const second = deps({
      pid: 4,
      worktree: W1,
      now: () => T1,
      onSleep: (n) => {
        slot2SeenWhileWaiting.push(existsSync(join(dir, 'heavy-gate.2.lock')));
        if (n === 2) releaseHeavyGate({ dir, pid: 1, now: () => T1, status: 0 });
      },
    });
    await expect(acquireHeavyGate(second.options)).resolves.toEqual({ nested: false });
    expect(second.sleeps()).toBeGreaterThanOrEqual(2);
    expect(slot2SeenWhileWaiting.slice(0, 2)).toEqual([false, false]);
    expect(second.lines).toEqual([
      `heavy gate test: waiting for the lock ${gateWorktreeLockPath(dir, W1)} of this worktree, held by pid 1 (gate coverage) since ${T0_ISO} (dl-250).`,
    ]);
    expect(lockAt(gateLockPath(dir, 1))).toEqual({ pid: 4, worktree: W1, gate: 'test', start: T1_ISO });
    expect(existsSync(join(dir, 'heavy-gate.2.lock'))).toBe(false);
  });

  it('cap 2: a stale slot is taken over per slot — slot 2 left by a dead pid is taken with one line naming heavy-gate.2.lock and a takeover record of slot 2, slot 1 untouched', async () => {
    const slot1 = plant(gateLockPath(dir, 1), { pid: 2, worktree: W2, gate: 'coverage', start: HOLDER_START });
    plant(join(dir, 'heavy-gate.2.lock'), { pid: DEAD_PID, worktree: W3, gate: 'build', start: HOLDER_START });
    const d = deps({ pid: ME, worktree: W1 });
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: false });
    expect(d.lines).toEqual([
      `heavy gate test: took over the lock ${join(dir, 'heavy-gate.2.lock')} left by pid ${DEAD_PID} in ${W3}, which is not running (dl-170).`,
    ]);
    expect(readFileSync(gateLockPath(dir, 1), 'utf-8')).toBe(slot1);
    expect(lockAt(gateLockPath(dir, 2))).toEqual({ pid: ME, worktree: W1, gate: 'test', start: T0_ISO });
    expect(existsSync(`${gateLockPath(dir, 2)}.break`)).toBe(false);
    const takeover = traceRecords().find((record) => record.event === 'takeover');
    expect(takeover).toBeDefined();
    expect(Object.keys(takeover!)).toEqual(TAKEOVER_KEYS);
    expect(takeover).toEqual({
      v: 2,
      event: 'takeover',
      gate: 'test',
      slot: 2,
      pid: ME,
      worktree: W1,
      at: T0_ISO,
      stale: { pid: DEAD_PID, worktree: W3, gate: 'build', start: HOLDER_START },
    });
  });

  it('WINGFOIL_GATE_SLOTS unset: one slot, today\'s wait line, the worktree\'s lock held while waiting and released with the slot', async () => {
    plant(gateLockPath(dir), { pid: 2, worktree: W2, gate: 'coverage', start: HOLDER_START });
    const worktreeLockWhileWaiting: boolean[] = [];
    const d = deps({
      pid: ME,
      worktree: W1,
      env: {},
      onSleep: (n) => {
        worktreeLockWhileWaiting.push(existsSync(gateWorktreeLockPath(dir, W1)));
        if (n === 2) rmSync(gateLockPath(dir)); // the holder releases
      },
    });
    await expect(acquireHeavyGate(d.options)).resolves.toEqual({ nested: false });
    expect(d.lines).toEqual([
      `heavy gate test: waiting for the machine-wide lock ${gateLockPath(dir)}, held by pid 2 in ${W2} since ${HOLDER_START} (dl-170).`,
    ]);
    expect(worktreeLockWhileWaiting.slice(0, 2)).toEqual([true, true]);
    expect(existsSync(join(dir, 'heavy-gate.2.lock'))).toBe(false);
    expect(lockAt(gateLockPath(dir))).toMatchObject({ pid: ME, worktree: W1 });
    expect(releaseHeavyGate({ dir, pid: ME, now: () => T1, status: 0 })).toBe(true);
    expect(existsSync(gateLockPath(dir))).toBe(false);
    expect(existsSync(gateWorktreeLockPath(dir, W1))).toBe(false);
  });

  it('an invalid WINGFOIL_GATE_SLOTS stops the gate: acquireHeavyGate rejects naming the variable, and nothing is written in the gate directory (D7)', async () => {
    const d = deps({ pid: ME, worktree: W1, env: { WINGFOIL_GATE_SLOTS: '0' } });
    let caught: unknown;
    try {
      await acquireHeavyGate(d.options);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();
    expect(String((caught as { message?: unknown }).message)).toContain('WINGFOIL_GATE_SLOTS');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('an invalid WINGFOIL_GATE_SLOTS through the CLI: exit 1, one stderr line naming the variable, the command not run (D7)', () => {
    const probeDir = mkdtempSync(join(tmpdir(), 'wf-heavy-gate-slots-probe-'));
    try {
      const probe = join(probeDir, 'ran');
      const env: Record<string, string | undefined> = { ...process.env, CI: 'true', [GATE_DIR_ENV]: dir, [GATE_SLOTS_ENV]: '0' };
      delete env[GATE_HOLDER_ENV];
      const run = spawnSync(process.execPath, [SCRIPT, 'build', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(probe)}, 'ran')`], {
        cwd: REPO_ROOT,
        encoding: 'utf-8',
        env,
      });
      expect(run.status).toBe(1);
      const lines = run.stderr.split('\n').filter((line) => line !== '');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('WINGFOIL_GATE_SLOTS');
      expect(existsSync(probe)).toBe(false);
      expect(existsSync(gateLockPath(dir))).toBe(false);
    } finally {
      rmSync(probeDir, { recursive: true, force: true });
    }
  });
});

describe('task-386 AC 2 — one trace per gate directory keeps every hold, each line keyed by its worktree and slot', () => {
  it('cap 2: the holds of two worktrees go to the one trace, version 2, with their slot, keys in the declared order; the trace path ignores the cap', async () => {
    expect(gateTracePath(gateDir({ WINGFOIL_GATE_DIR: dir, WINGFOIL_GATE_SLOTS: '3' }))).toBe(gateTracePath(dir));
    await acquireHeavyGate(deps({ pid: 1, worktree: W1 }).options);
    await acquireHeavyGate(deps({ pid: 2, worktree: W2, gate: 'coverage', now: () => T1 }).options);
    expect(releaseHeavyGate({ dir, pid: 1, now: () => T2, status: 0 })).toBe(true);
    expect(releaseHeavyGate({ dir, pid: 2, now: () => T2, status: 1 })).toBe(true);
    const records = traceRecords();
    expect(records).toEqual([
      { v: 2, event: 'acquire', gate: 'test', slot: 1, pid: 1, worktree: W1, start: T0_ISO, waited_ms: 0, filtered: null },
      { v: 2, event: 'acquire', gate: 'coverage', slot: 2, pid: 2, worktree: W2, start: T1_ISO, waited_ms: 0, filtered: null },
      { v: 2, event: 'release', gate: 'test', slot: 1, pid: 1, worktree: W1, start: T0_ISO, end: T2_ISO, status: 0, signal: null },
      { v: 2, event: 'release', gate: 'coverage', slot: 2, pid: 2, worktree: W2, start: T1_ISO, end: T2_ISO, status: 1, signal: null },
    ]);
    const declared: Record<string, string[]> = { acquire: ACQUIRE_KEYS, release: RELEASE_KEYS };
    for (const record of records) expect(Object.keys(record)).toEqual(declared[record.event as string]);
    expect(records.every((record) => record.v === TRACE_VERSION)).toBe(true);
    expect(readdirSync(dir).filter((name) => name.endsWith('.jsonl'))).toEqual(['heavy-gate.trace.jsonl']);
  });
});
