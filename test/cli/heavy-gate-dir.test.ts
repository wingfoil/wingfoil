/**
 * task-386 AC 4 (`bug-507`; approver ruling D8, 2026-12-05) — a heavy gate uses the gate directory only when it is a
 * real directory (not a symlink) owned by the current user, and refuses a trace path that is a symlink: otherwise it
 * stops with one stderr line naming the directory (or the trace) and the reason, exits non-zero, runs nothing and
 * writes nothing.
 *
 * - CLI (`node scripts/heavy-gate.cjs <gate> -- <command>`, `CI=true`, the surrounding run's gate variables removed): a
 *   `WINGFOIL_GATE_DIR` that is a symlink to a real directory, a real directory whose `heavy-gate.trace.jsonl` is a
 *   symlink to a file, and a regular file at `WINGFOIL_GATE_DIR`. The reproduction in the design's notes shows today's
 *   behaviour: both links followed, exit 0, the gate's records appended to the link's target.
 * - API: the owner check through the injected `uid` option (`HeavyGateOptions.uid`) on a real temp directory; a
 *   positive control with the default `uid` beside it.
 *
 * No root and no `chown`: the links are real symlinks in a `mkdtemp` directory, the owner mismatch is the injected
 * `uid`. On a platform without symlinks the link cases are skipped, and without `process.getuid` the owner case (D8).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GATE_DIR_ENV, GATE_HOLDER_ENV, GATE_SLOTS_ENV, acquireHeavyGate, gateLockPath, gateTracePath } from '../../scripts/heavy-gate.cjs';

const REPO_ROOT = join(__dirname, '..', '..');
const SCRIPT = join(REPO_ROOT, 'scripts', 'heavy-gate.cjs');

const HAS_SYMLINKS = process.platform !== 'win32';
const HAS_UID = typeof process.getuid === 'function';

let base: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'wf-heavy-gate-dir-test-'));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

/** Run the CLI's `build` gate on `gateDirectory`, its command writing `probe`; the stderr lines. */
function runGate(gateDirectory: string, probe: string) {
  const env: Record<string, string | undefined> = { ...process.env, CI: 'true', [GATE_DIR_ENV]: gateDirectory };
  delete env[GATE_HOLDER_ENV];
  delete env[GATE_SLOTS_ENV];
  const run = spawnSync(process.execPath, [SCRIPT, 'build', '--', process.execPath, '-e', `require('fs').writeFileSync(${JSON.stringify(probe)}, 'ran')`], {
    cwd: REPO_ROOT,
    encoding: 'utf-8',
    env,
  });
  return { status: run.status, lines: run.stderr.split('\n').filter((line) => line !== '') };
}

(HAS_SYMLINKS ? describe : describe.skip)('task-386 AC 4 — the CLI refuses a gate directory or a trace that is not what it should be (bug-507)', () => {
  it('WINGFOIL_GATE_DIR a symlink to a real directory: exit 1, one stderr line naming the link and "is a symlink", the command not run, the target untouched', () => {
    const target = join(base, 'target');
    mkdirSync(target);
    const link = join(base, 'link');
    symlinkSync(target, link);
    const probe = join(base, 'probe');
    const run = runGate(link, probe);
    expect(run.status).toBe(1);
    expect(run.lines).toHaveLength(1);
    expect(run.lines[0]).toContain(link);
    expect(run.lines[0]).toContain('is a symlink');
    expect(existsSync(probe)).toBe(false);
    expect(readdirSync(target)).toEqual([]);
  });

  it('a real directory whose heavy-gate.trace.jsonl is a symlink to a file: exit 1, one line naming the trace and "is a symlink", the file unchanged, no lock', () => {
    const gateDirectory = join(base, 'gate');
    mkdirSync(gateDirectory, { mode: 0o700 });
    const own = join(base, 'own');
    writeFileSync(own, 'own\n');
    symlinkSync(own, gateTracePath(gateDirectory));
    const probe = join(base, 'probe');
    const run = runGate(gateDirectory, probe);
    expect(run.status).toBe(1);
    expect(run.lines).toHaveLength(1);
    expect(run.lines[0]).toContain('is a symlink');
    expect(run.lines[0]).toContain(gateTracePath(gateDirectory));
    expect(readFileSync(own, 'utf-8')).toBe('own\n');
    expect(existsSync(gateLockPath(gateDirectory))).toBe(false);
    expect(existsSync(probe)).toBe(false);
  });
});

describe('task-386 AC 4 — a regular file at WINGFOIL_GATE_DIR is refused (bug-507)', () => {
  it('exit 1, one stderr line naming the path and "is not a directory", the command not run, the file unchanged', () => {
    const file = join(base, 'not-a-dir');
    writeFileSync(file, 'a file\n');
    const probe = join(base, 'probe');
    const run = runGate(file, probe);
    expect(run.status).toBe(1);
    expect(run.lines).toHaveLength(1);
    expect(run.lines[0]).toContain(file);
    expect(run.lines[0]).toContain('is not a directory');
    expect(existsSync(probe)).toBe(false);
    expect(readFileSync(file, 'utf-8')).toBe('a file\n');
  });
});

(HAS_UID ? describe : describe.skip)('task-386 AC 4 — the owner check, through the injected uid (bug-507, D8)', () => {
  function options(dir: string, extra: { uid?: number } = {}) {
    return {
      dir,
      gate: 'test',
      worktree: '/abs/worktree',
      pid: 4242,
      env: {},
      loadavg: () => [0, 0, 0],
      cpus: () => 12,
      isAlive: () => false,
      now: () => Date.parse('2026-12-05T10:00:00.000Z'),
      sleep: async () => {
        throw new Error('the gate waited: no wait is expected on an empty gate directory');
      },
      log: () => undefined,
      pollMs: 1,
      ...extra,
    };
  }

  it('a real directory owned by another uid than the one given: rejects naming "owned by uid" and both uids, nothing written', async () => {
    const me = process.getuid!();
    const dir = join(base, 'gate');
    mkdirSync(dir, { mode: 0o700 });
    let caught: unknown;
    try {
      await acquireHeavyGate(options(dir, { uid: me + 1 }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();
    const message = String((caught as { message?: unknown }).message);
    expect(message).toContain('owned by uid');
    expect(message).toContain(String(me));
    expect(message).toContain(String(me + 1));
    expect(readdirSync(dir)).toEqual([]);
  });

  it('positive control: the same kind of directory with the default uid is acquired', async () => {
    const dir = join(base, 'gate');
    mkdirSync(dir, { mode: 0o700 });
    await expect(acquireHeavyGate(options(dir))).resolves.toEqual({ nested: false });
    expect(existsSync(gateLockPath(dir))).toBe(true);
  });
});
