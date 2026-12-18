#!/usr/bin/env node
/**
 * The heavy test gates, keyed per worktree under a machine-wide cap (`dl-170` Decisions 1–4, Q1 amended, Q2 (C);
 * `dl-250` (b); `task-349`, `task-386`).
 *
 * A heavy gate is the full test suite (`npm test` with no suite filter), the coverage run (`npm run test:coverage`,
 * `npm run test:report`) and the production type-check or build (`npm run typecheck`, `npm run build`) and the latency pass (`npm run test:latency`, `task-387`). Several
 * worktrees running them at once overload the machine, and the wall-clock assertions of every one of them then fail
 * for reasons that are not regressions. So each heavy gate takes a slot of the machine-wide lock first:
 *
 * - The lock files live outside every worktree, in `<os.tmpdir()>/wingfoil-heavy-gate-<uid>/` (`WINGFOIL_GATE_DIR`
 *   overrides the directory): one per machine user, emptied by a reboot, so a pid recorded before a reboot is never
 *   taken for a live one. Each holds one JSON line, `{"pid","worktree","gate","start"}`, and no secret.
 * - The gate directory is used only when it is a real directory, not a symlink, owned by the current user, and the
 *   trace in it is not a symlink (`bug-507`): otherwise the gate stops with one error naming the path and the reason,
 *   before writing anything. Only the last path component is checked; the owner check is skipped where there is no
 *   `process.getuid` (Windows). A missing directory is created with mode `0700`; the trace is opened with
 *   `O_NOFOLLOW` where the platform defines it.
 * - The cap is `WINGFOIL_GATE_SLOTS`, the number of worktrees that may hold a slot at once: default 1 (unset or
 *   empty), so an unset variable is the single lock of Q1 (a); a positive integer `^[1-9][0-9]*$` otherwise, and any
 *   other value stops the gate (D7). Slot 1 is `heavy-gate.lock`, slot k ≥ 2 `heavy-gate.<k>.lock`.
 * - A gate's slot is keyed per worktree: it first takes its worktree's lock `heavy-gate.worktree-<key>.lock`, `<key>`
 *   the first 16 hex digits of the sha256 of the worktree's realpath, so two gates of one worktree share its slot (the
 *   second waits for the first). Holding it, the gate waits while N live holders hold slots and, unless `CI=true`,
 *   while the 1-minute load average is above the number of cores (Decision 3; ruling D3 (b): a CI runner skips the
 *   load wait, never the lock); then it takes the first free slot. It says so once on stderr for each kind of wait,
 *   naming the holders' pids and worktrees, and waits with no time limit.
 * - A lock whose pid is not running, or whose content is not a lock record, was left by a gate killed before its
 *   release: it is taken over, per slot, under `<lock>.break` so that two takers cannot both end up holding it (the
 *   algorithm of `test/dist-lock.cjs`, `bug-095`), with one stderr line.
 * - Every lock is created atomically: the content is written to a private file, then hard-linked onto the lock path,
 *   and a link onto an existing path fails. A release removes the slot and the worktree lock that record the
 *   releaser's pid.
 * - A gate started inside a gate is nested: the holder hands its children `WINGFOIL_GATE_HOLDER=<its pid>`, and a gate
 *   whose `WINGFOIL_GATE_HOLDER` names the live pid a slot records returns at once, writing nothing — so the jest
 *   global setup's build inside `npm test`, or a `npm run build` a suite spawns, never waits on its own lock.
 *
 * Every hold leaves a trace a later reader can check (the format `task-344`'s `scripts/check-phase-report.cjs`
 * reads): one `<dir>/heavy-gate.trace.jsonl` per gate directory, whatever slot a run takes, append-only, one JSON
 * record per line, trace version 2 — `acquire` `{v, event, gate, slot, pid, worktree, start, waited_ms, filtered}`,
 * `release` `{v, event, gate, slot, pid, worktree, start, end, status, signal}` and `takeover`
 * `{v, event, gate, slot, pid, worktree, at, stale: {pid, worktree, gate, start}}`. `filtered` is `false` for a run of
 * the full suite, `true` for a filtered one and `null` when the caller cannot tell (the CLI's own gates); a release
 * follows one rule for every gate (`bug-508`): an exit records `status: <code>, signal: null`, a signal
 * `status: null, signal: "<NAME>"`. No environment, no argument vector and no secret: only whether a run was
 * filtered. A record that cannot be written is reported once on stderr; the gate goes on.
 *
 * Determinism: the lock changes when a gate runs, never what it computes; the clock, the load, the cores, the
 * liveness check, the sleep and the log are injectable, and the tests inject all of them.
 *
 * Usage: node scripts/heavy-gate.cjs <test|coverage|build|typecheck|latency> -- <command> [args…]
 * The command runs under the lock, with `WINGFOIL_GATE_HOLDER` in its environment, and the script exits with its
 * status (1 when it ended on a signal, saying so on stderr). A missing gate name or `--` is a usage error, exit 2; a
 * refused gate directory or an invalid `WINGFOIL_GATE_SLOTS` is one stderr line, exit 1.
 */
'use strict';

const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const {
  closeSync,
  constants: fsConstants,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} = require('node:fs');
const os = require('node:os');
const { join, resolve } = require('node:path');

/** The environment variable that overrides the gate directory (D5). */
const GATE_DIR_ENV = 'WINGFOIL_GATE_DIR';

/** The environment variable a holder hands every process it starts: the holder's pid. */
const GATE_HOLDER_ENV = 'WINGFOIL_GATE_HOLDER';

/** The cap: the number of worktrees that may hold a slot at once (`dl-250` (b)). */
const GATE_SLOTS_ENV = 'WINGFOIL_GATE_SLOTS';

/** The gate names the CLI accepts. */
const GATE_NAMES = ['test', 'coverage', 'build', 'typecheck', 'latency'];

/** The trace format's version, the first key of every record. */
const TRACE_VERSION = 2;

const DEFAULT_POLL_MS = 2000;

/** A slot file's name: `heavy-gate.lock` (slot 1) or `heavy-gate.<k>.lock`. */
const SLOT_FILE_RE = /^heavy-gate(?:\.([1-9][0-9]*))?\.lock$/;

/** A worktree lock's name. */
const WORKTREE_LOCK_RE = /^heavy-gate\.worktree-[0-9a-f]{16}\.lock$/;

/**
 * The machine-wide gate directory.
 *
 * @param {Readonly<Record<string, string | undefined>>} env
 * @param {{ tmpdir?: string, uid?: number }} [options]
 * @returns {string}
 */
function gateDir(env, { tmpdir = os.tmpdir(), uid = process.getuid() } = {}) {
  const override = env[GATE_DIR_ENV];
  if (override !== undefined && override !== '') return override;
  return join(tmpdir, `wingfoil-heavy-gate-${uid}`);
}

/**
 * The cap `WINGFOIL_GATE_SLOTS`: 1 when unset or empty, the integer for `^[1-9][0-9]*$`; anything else throws (D7).
 *
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {number}
 */
function gateSlots(env) {
  const value = env[GATE_SLOTS_ENV];
  if (value === undefined || value === '') return 1;
  if (!/^[1-9][0-9]*$/.test(value)) {
    throw new Error(`${GATE_SLOTS_ENV} is ${JSON.stringify(value)}; it must be a positive integer without leading zeros, or unset for 1 (dl-250 (b))`);
  }
  return Number(value);
}

/**
 * Slot `slot` of the lock (default 1): slot 1 is `<dir>/heavy-gate.lock`, slot k ≥ 2 `<dir>/heavy-gate.<k>.lock`.
 *
 * @param {string} dir @param {number} [slot] @returns {string}
 */
function gateLockPath(dir, slot = 1) {
  return join(dir, slot === 1 ? 'heavy-gate.lock' : `heavy-gate.${slot}.lock`);
}

/**
 * The worktree's lock `<dir>/heavy-gate.worktree-<key>.lock`, `<key>` the first 16 hex digits of the sha256 of the
 * worktree's realpath (the path as given when it does not exist).
 *
 * @param {string} dir @param {string} worktree @returns {string}
 */
function gateWorktreeLockPath(dir, worktree) {
  let real = worktree;
  try {
    real = realpathSync(worktree);
  } catch {
    // a worktree that does not exist is keyed by the path as given
  }
  const key = createHash('sha256').update(real).digest('hex').slice(0, 16);
  return join(dir, `heavy-gate.worktree-${key}.lock`);
}

/** @param {string} dir @returns {string} */
function gateTracePath(dir) {
  return join(dir, 'heavy-gate.trace.jsonl');
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return err.code === 'EPERM';
  }
}

function defaultLog(message) {
  process.stderr.write(`${message}\n`);
}

function defaultSleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function defaultUid() {
  return typeof process.getuid === 'function' ? process.getuid() : undefined;
}

/** `lstat` of `path`, or `null` when it does not exist. */
function lstatOrNull(path) {
  try {
    return lstatSync(path);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Make sure the gate directory may be used (`bug-507`, D8): created when missing (mode `0700`); then a real directory,
 * not a symlink, owned by `uid` (skipped when `uid` is undefined), whose trace is not a symlink. Throws otherwise,
 * having written nothing.
 */
function checkGateDir(dir, uid) {
  let stat = lstatOrNull(dir);
  if (stat === null) {
    mkdirSync(dir, { recursive: true, mode: 0o700 }); // one per user: nobody else writes the locks or the trace
    stat = lstatSync(dir);
  }
  if (stat.isSymbolicLink()) throw new Error(`the gate directory ${dir} is a symlink; refusing it (bug-507)`);
  if (!stat.isDirectory()) throw new Error(`the gate directory ${dir} is not a directory; refusing it (bug-507)`);
  if (uid !== undefined && stat.uid !== uid) {
    throw new Error(`the gate directory ${dir} is owned by uid ${stat.uid}, not by uid ${uid}; refusing it (bug-507)`);
  }
  const trace = gateTracePath(dir);
  const traceStat = lstatOrNull(trace);
  if (traceStat !== null && traceStat.isSymbolicLink()) throw new Error(`the trace ${trace} is a symlink; refusing it (bug-507)`);
}

/**
 * A lock's record: `null` when there is no lock, `{ valid: false }` when its content is not a lock record, else
 * `{ valid: true, pid, worktree, gate, start }`.
 */
function readLock(lockPath) {
  let raw;
  try {
    raw = readFileSync(lockPath, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.trim());
  } catch {
    return { valid: false };
  }
  if (parsed === null || typeof parsed !== 'object' || !Number.isInteger(parsed.pid) || parsed.pid <= 0) {
    return { valid: false };
  }
  return { valid: true, pid: parsed.pid, worktree: parsed.worktree, gate: parsed.gate, start: parsed.start };
}

/** The slot numbers whose files are present in `dir`, in ascending order. */
function presentSlots(dir) {
  const slots = [];
  for (const name of readdirSync(dir)) {
    const match = SLOT_FILE_RE.exec(name);
    if (match !== null) slots.push(match[1] === undefined ? 1 : Number(match[1]));
  }
  return slots.sort((a, b) => a - b);
}

/** Create `path` holding `content`, atomically; `false` when it already exists. */
function tryCreate(path, content, pid) {
  const temp = `${path}.${pid}.tmp`;
  writeFileSync(temp, content);
  try {
    linkSync(temp, path);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Remove `path` when it exists. */
function unlinkIfPresent(path) {
  try {
    unlinkSync(path);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/** Append `line` to `path`, refusing to follow a symlink where the platform can (`O_NOFOLLOW`, `bug-507`). */
function appendNoFollow(path, line) {
  const flags = fsConstants.O_WRONLY | fsConstants.O_APPEND | fsConstants.O_CREAT | (fsConstants.O_NOFOLLOW ?? 0);
  const fd = openSync(path, flags, 0o600);
  try {
    writeSync(fd, line);
  } finally {
    closeSync(fd);
  }
}

/**
 * A trace writer that reports its first failure on `log` and is silent after it: a broken trace never blocks a gate.
 */
function traceWriter(dir, gate, log) {
  let reported = false;
  return (record) => {
    try {
      appendNoFollow(gateTracePath(dir), `${JSON.stringify(record)}\n`);
    } catch (err) {
      if (reported) return;
      reported = true;
      log(`heavy gate ${gate}: cannot write the trace ${gateTracePath(dir)} (${err.code ?? err.message}); the gate goes on (dl-170).`);
    }
  };
}

/** The pid a break lock records, or `null` when it is gone or its content is not a pid record. */
function readBreakHolder(breakPath) {
  let raw;
  try {
    raw = readFileSync(breakPath, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return { gone: true };
    throw err;
  }
  try {
    const parsed = JSON.parse(raw.trim());
    if (parsed !== null && typeof parsed === 'object' && Number.isInteger(parsed.pid) && parsed.pid > 0) {
      return { gone: false, pid: parsed.pid, raw };
    }
  } catch {
    // not a record: treated as left by a dead process
  }
  return { gone: false, pid: null, raw };
}

/**
 * Delete the lock if it is still stale, holding `<lock>.break` while doing so. Returns `{ removed }`, the stale
 * record it removed; `{ blockedBy }`, the live pid holding the break lock; or `{}` when it removed nothing (the lock
 * or the break lock changed meanwhile, or a break lock left by a dead process was removed: the caller polls again).
 *
 * A break lock is held for a few system calls. One whose pid is not running (or whose content is not a pid record)
 * was left by a process killed inside that window and is removed, so it cannot hold every gate on the machine
 * forever; one whose pid is running is named in the wait line, with what to do if no gate is starting.
 */
function breakStale(lockPath, pid, isAlive, onBreakRemoved) {
  const breakPath = `${lockPath}.break`;
  if (!tryCreate(breakPath, `${JSON.stringify({ pid })}\n`, pid)) {
    const breaker = readBreakHolder(breakPath);
    if (breaker.gone) return {};
    if (breaker.pid !== null && isAlive(breaker.pid)) return { blockedBy: breaker.pid };
    // Re-read just before removing, so a break lock recreated meanwhile by a live taker is not removed.
    let now;
    try {
      now = readFileSync(breakPath, 'utf-8');
    } catch (err) {
      if (err.code === 'ENOENT') return {};
      throw err;
    }
    if (now !== breaker.raw) return {};
    unlinkIfPresent(breakPath);
    onBreakRemoved(breaker.pid);
    return {};
  }
  try {
    const held = readLock(lockPath);
    if (held === null || (held.valid && isAlive(held.pid))) return {};
    unlinkIfPresent(lockPath);
    return { removed: held };
  } finally {
    unlinkIfPresent(breakPath);
  }
}

/**
 * Try to take over the stale lock `lockPath` (`held` is its record). Returns `'retry'` when the caller should try
 * again at once (the lock was taken over, or a dead break lock removed), else `{ blockedBy }` for the wait line.
 */
function takeOver(lockPath, held, { gate, pid, isAlive, log, onTakenOver }) {
  const breakPath = `${lockPath}.break`;
  let removedBreak = false;
  const broken = breakStale(lockPath, pid, isAlive, (breakerPid) => {
    removedBreak = true;
    log(
      breakerPid === null
        ? `heavy gate ${gate}: removed the break lock ${breakPath}, whose content is not a pid record (dl-170).`
        : `heavy gate ${gate}: removed the break lock ${breakPath} left by pid ${breakerPid}, which is not running (dl-170).`,
    );
  });
  if (removedBreak) return 'retry'; // a break lock left by a dead process: try the takeover again at once
  if (broken.blockedBy !== undefined) {
    return {
      reason:
        `the break lock ${breakPath}, held by pid ${broken.blockedBy} while it takes over the lock left by ` +
        (held.valid ? `pid ${held.pid}` : 'an unreadable record') +
        ` (remove ${breakPath} if no heavy gate is starting)`,
    };
  }
  if (broken.removed !== undefined) onTakenOver(broken.removed);
  return 'retry';
}

/** The slot a live `WINGFOIL_GATE_HOLDER` holds (a gate inside a gate), or `null`. */
function nestedSlot(env, dir, isAlive) {
  const named = env[GATE_HOLDER_ENV];
  if (named === undefined || !/^[1-9][0-9]*$/.test(named)) return null;
  for (const slot of presentSlots(dir)) {
    const held = readLock(gateLockPath(dir, slot));
    if (held !== null && held.valid && held.pid === Number(named) && isAlive(held.pid)) return slot;
  }
  return null;
}

/** Take the worktree's lock, waiting while another live gate of the worktree holds it (`dl-250` (b)). */
async function acquireWorktreeLock(lockPath, { gate, worktree, pid, isAlive, now, sleep, log, pollMs }) {
  let announced = false;
  for (;;) {
    const record = { pid, worktree, gate, start: new Date(now()).toISOString() };
    if (tryCreate(lockPath, `${JSON.stringify(record)}\n`, pid)) return;
    const held = readLock(lockPath);
    if (held === null) continue; // released between the create and the read
    let reason;
    if (!held.valid || !isAlive(held.pid)) {
      const outcome = takeOver(lockPath, held, {
        gate,
        pid,
        isAlive,
        log,
        onTakenOver: (stale) =>
          log(
            stale.valid
              ? `heavy gate ${gate}: took over the lock ${lockPath} of this worktree, left by pid ${stale.pid}, which is not running (dl-250).`
              : `heavy gate ${gate}: took over the lock ${lockPath} of this worktree, whose content is not a lock record (dl-250).`,
          ),
      });
      if (outcome === 'retry') continue;
      reason = outcome.reason;
    } else {
      reason = `the lock ${lockPath} of this worktree, held by pid ${held.pid} (gate ${held.gate}) since ${held.start}`;
    }
    if (!announced) {
      log(`heavy gate ${gate}: waiting for ${reason} (dl-250).`);
      announced = true;
    }
    await sleep(pollMs);
  }
}

/**
 * Take a slot of the machine-wide lock (see the module comment).
 *
 * @param {import('./heavy-gate.d.cts').HeavyGateOptions} options
 * @returns {Promise<{ nested: boolean }>}
 */
async function acquireHeavyGate({
  dir,
  gate,
  worktree,
  pid = process.pid,
  env = process.env,
  loadavg = os.loadavg,
  cpus = () => os.cpus().length,
  isAlive = isPidAlive,
  now = Date.now,
  sleep = defaultSleep,
  log = defaultLog,
  pollMs = DEFAULT_POLL_MS,
  uid = defaultUid(),
  filtered = null,
}) {
  const cap = gateSlots(env); // an invalid cap stops the gate before anything is written (D7)
  checkGateDir(dir, uid);
  if (nestedSlot(env, dir, isAlive) !== null) return { nested: true };

  const startedAt = now();
  const worktreeLock = gateWorktreeLockPath(dir, worktree);
  await acquireWorktreeLock(worktreeLock, { gate, worktree, pid, isAlive, now, sleep, log, pollMs });
  try {
    await acquireSlot({ dir, gate, worktree, pid, env, loadavg, cpus, isAlive, now, sleep, log, pollMs, cap, startedAt, filtered });
  } catch (err) {
    const held = readLock(worktreeLock);
    if (held !== null && held.valid && held.pid === pid) unlinkIfPresent(worktreeLock);
    throw err;
  }
  return { nested: false };
}

/** Holding the worktree's lock: wait for the load and for a free slot, then take the first one. */
async function acquireSlot({ dir, gate, worktree, pid, env, loadavg, cpus, isAlive, now, sleep, log, pollMs, cap, startedAt, filtered }) {
  const trace = traceWriter(dir, gate, log);
  const waitForLoad = env.CI !== 'true';
  let announced = false;
  for (;;) {
    const load = loadavg()[0];
    const cores = cpus();
    const loadHigh = waitForLoad && load > cores;
    const reasons = [];
    // The slots in the cap and any other slot file present (a cap lowered meanwhile): stale ones are taken over,
    // live ones counted.
    const slots = [...new Set([...Array.from({ length: cap }, (_, index) => index + 1), ...presentSlots(dir)])].sort((a, b) => a - b);
    const live = [];
    const free = [];
    let retry = false;
    for (const slot of slots) {
      const lockPath = gateLockPath(dir, slot);
      const held = readLock(lockPath);
      if (held === null) {
        if (slot <= cap) free.push(slot);
        continue;
      }
      if (held.valid && isAlive(held.pid)) {
        live.push({ ...held, slot });
        continue;
      }
      const outcome = takeOver(lockPath, held, {
        gate,
        pid,
        isAlive,
        log,
        onTakenOver: (stale) => {
          const takenAt = new Date(now()).toISOString();
          log(
            stale.valid
              ? `heavy gate ${gate}: took over the lock ${lockPath} left by pid ${stale.pid} in ${stale.worktree}, which is not running (dl-170).`
              : `heavy gate ${gate}: took over the lock ${lockPath}, whose content is not a lock record (dl-170).`,
          );
          trace({
            v: TRACE_VERSION,
            event: 'takeover',
            gate,
            slot,
            pid,
            worktree,
            at: takenAt,
            stale: stale.valid
              ? { pid: stale.pid, worktree: stale.worktree, gate: stale.gate, start: stale.start }
              : { pid: null, worktree: null, gate: null, start: null },
          });
        },
      });
      if (outcome === 'retry') {
        retry = true;
        break;
      }
      reasons.push(outcome.reason);
    }
    if (retry) continue;
    if (!loadHigh && live.length < cap && free.length > 0) {
      const at = now();
      const start = new Date(at).toISOString();
      const record = { pid, worktree, gate, start };
      const taken = free.find((slot) => tryCreate(gateLockPath(dir, slot), `${JSON.stringify(record)}\n`, pid));
      if (taken !== undefined) {
        trace({ v: TRACE_VERSION, event: 'acquire', gate, slot: taken, pid, worktree, start, waited_ms: Math.max(0, at - startedAt), filtered });
        return;
      }
      continue; // taken between the read and the create
    }
    let suffix = 'dl-170';
    if (live.length >= cap) {
      if (cap === 1) {
        const held = live[0];
        reasons.unshift(`the machine-wide lock ${gateLockPath(dir, held.slot)}, held by pid ${held.pid} in ${held.worktree} since ${held.start}`);
      } else {
        const holders = live.map((held) => `pid ${held.pid} in ${held.worktree} since ${held.start}`).join('; ');
        reasons.unshift(`one of the ${cap} slots of ${GATE_SLOTS_ENV}, held by ${holders}`);
        suffix = 'dl-250';
      }
    }
    if (loadHigh) reasons.push(`the 1-minute load average ${load.toFixed(2)} to fall to the ${cores} cores`);
    if (!announced && reasons.length > 0) {
      log(`heavy gate ${gate}: waiting for ${reasons.join(' and ')} (${suffix}).`);
      announced = true;
    }
    await sleep(pollMs);
  }
}

/**
 * Remove the slot and the worktree lock that record `pid`, and write the `release` record: `status` the exit code
 * and `signal` null for an exit, `status` null and `signal` the signal's name for a signal (`bug-508`).
 *
 * @param {{ dir: string, pid?: number, now?: () => number, status?: number | null, signal?: string | null }} options
 * @returns {boolean} Whether a slot was removed.
 */
function releaseHeavyGate({ dir, pid = process.pid, now = Date.now, status = null, signal = null }) {
  let slots;
  try {
    slots = presentSlots(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  let held = null;
  for (const slot of slots) {
    const record = readLock(gateLockPath(dir, slot));
    if (record !== null && record.valid && record.pid === pid) {
      held = { ...record, slot };
      break;
    }
  }
  if (held === null) return false;
  try {
    unlinkSync(gateLockPath(dir, held.slot));
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  for (const name of readdirSync(dir)) {
    if (!WORKTREE_LOCK_RE.test(name)) continue;
    const record = readLock(join(dir, name));
    if (record !== null && record.valid && record.pid === pid) unlinkIfPresent(join(dir, name));
  }
  traceWriter(dir, held.gate, defaultLog)({
    v: TRACE_VERSION,
    event: 'release',
    gate: held.gate,
    slot: held.slot,
    pid,
    worktree: held.worktree,
    start: held.start,
    end: new Date(now()).toISOString(),
    status: signal === null ? status : null,
    signal,
  });
  return true;
}

/**
 * A run's result as the release records it: a number or `null` is the status (no signal); `{ status: null, signal }`
 * is a signal (`null` when unnamed).
 */
function runOutcome(result) {
  if (result !== null && typeof result === 'object') {
    return { status: null, signal: typeof result.signal === 'string' ? result.signal : null };
  }
  return { status: typeof result === 'number' ? result : null, signal: null };
}

/**
 * Acquire, run `run` with the environment plus `WINGFOIL_GATE_HOLDER`, release unless nested; resolves to `run`'s
 * exit status, `null` when it ended on a signal.
 *
 * @param {import('./heavy-gate.d.cts').HeavyGateOptions} options
 * @param {(childEnv: Record<string, string | undefined>) => import('./heavy-gate.d.cts').GateRunResult | Promise<import('./heavy-gate.d.cts').GateRunResult>} run
 * @returns {Promise<number | null>}
 */
async function withHeavyGate(options, run) {
  const env = options.env ?? process.env;
  const pid = options.pid ?? process.pid;
  const { nested } = await acquireHeavyGate(options);
  const holder = nested ? env[GATE_HOLDER_ENV] : String(pid);
  if (nested) return runOutcome(await run({ ...env, [GATE_HOLDER_ENV]: holder })).status;
  let outcome = { status: null, signal: null };
  try {
    outcome = runOutcome(await run({ ...env, [GATE_HOLDER_ENV]: holder }));
    return outcome.status;
  } finally {
    releaseHeavyGate({ dir: options.dir, pid, now: options.now, status: outcome.status, signal: outcome.signal });
  }
}

const USAGE = `usage: node scripts/heavy-gate.cjs <${GATE_NAMES.join('|')}> -- <command> [args…]`;

/* istanbul ignore next -- the CLI entry point; its behaviour is pinned by spawning it (test/cli/heavy-gate.test.ts). */
async function main(argv) {
  const [gate, separator, command, ...args] = argv;
  if (!GATE_NAMES.includes(gate) || separator !== '--' || command === undefined) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const worktree = realpathSync(resolve(__dirname, '..'));
  return withHeavyGate({ dir: gateDir(process.env), gate, worktree }, (childEnv) => {
    const run = spawnSync(command, args, { stdio: 'inherit', env: childEnv, shell: false });
    if (run.error) {
      process.stderr.write(`heavy gate ${gate}: cannot run ${command}: ${run.error.message}\n`);
      return 1;
    }
    if (run.status === null) {
      process.stderr.write(`heavy gate ${gate}: ${command} ended on signal ${run.signal}, not an exit\n`);
      return { status: null, signal: run.signal };
    }
    return run.status;
  });
}

/* istanbul ignore next -- the CLI entry point. */
if (require.main === module) {
  main(process.argv.slice(2)).then(
    (status) => process.exit(status === null ? 1 : status),
    (err) => {
      process.stderr.write(`heavy gate: ${err && err.message ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}

module.exports = {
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
  withHeavyGate,
};
