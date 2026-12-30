#!/usr/bin/env node
/**
 * `npm test` — the parallel jest run, plus the latency suites alone when asked for
 * (`task-154-give-latency-budgets-statistical-shape-guard-says-what`, `bug-013`).
 *
 * The latency suites (`test/latency-suites.cjs`) time spawned commands against REQ-PERF-02's and
 * REQ-PERF-03's budgets, and operations in-process against REQ-PERF-01's to REQ-PERF-04's (task-357,
 * `bug-221`). A wall-clock is only about the code on an otherwise idle machine: inside jest's parallel
 * run, or beside other jobs, the measured cost moves by seconds with nothing in the code changed. So
 * `jest.config.js` leaves them out, no budget runs in the parallel run, and they run, alone and in one worker
 * (`jest.latency.config.js`), only when asked for explicitly — the approver's ruling of 2026-10-03,
 * so that no publish is ever blocked by wall-clock noise:
 *
 * - no arguments: the parallel run; then, only if it passed and `WINGFOIL_LATENCY=1` is set, the
 *   latency pass. CI and `prepublishOnly` do not set it.
 * - arguments naming a latency suite (`npm test -- test/cli/command-latency.test.ts`): that
 *   invocation goes to the latency config, with the arguments unchanged.
 * - any other arguments (`npm test -- test/core/foo.test.ts`, `npm test -- --silent`): only the
 *   parallel run, with them, exactly as a bare `jest <args>` did before this script existed.
 *
 * `npm run test:latency` runs the latency pass on its own, as the gate `latency` of `scripts/heavy-gate.cjs`
 * (`task-387`, `bug-510`); the workflow gate that runs it is `wave.wave-checks`, check `latency.passing`, on an idle
 * machine.
 *
 * A run with no suite filter is a heavy gate (`dl-170` Decision 1, task-349): every invocation it plans — the
 * parallel run and an opted-in latency pass — runs inside one hold of the machine-wide lock of
 * `scripts/heavy-gate.cjs`, which waits while another worktree holds it or the machine is loaded. `npm run
 * test:coverage` and `npm run test:report` come through here with `--coverage`, so they hold it as the gate
 * `coverage`. A targeted run (an argument naming a suite, or a path filter: {@link isHeavyRun}) spawns jest as
 * before, without the lock.
 *
 * The gate is told whether a heavy run was filtered (`dl-250` (b), `bug-594`, approver ruling D4): {@link isFullRun}
 * says a run is full only when every argument is on its allow-list, and `filtered` goes on the trace's `acquire`
 * record, so `scripts/check-phase-report.cjs` accepts only a full run as `gate test` or `gate coverage`. A jest run
 * ended by a signal is handed to the gate as `{ status: null, signal }`, so the release records the signal
 * (`bug-508`, one rule for every gate); `npm test` still exits 1.
 *
 * A heavy run on another Node than `.nvmrc` declares prints one `warning:` line first and goes on (`task-419`,
 * `bug-596`); the exit status never changes.
 *
 * Usage: node scripts/run-tests.cjs [jest args…]
 */
'use strict';

const { spawnSync } = require('node:child_process');
const { realpathSync } = require('node:fs');
const { resolve } = require('node:path');

const { LATENCY_SUITES } = require('../test/latency-suites.cjs');
const { gateDir, withHeavyGate } = require('./heavy-gate.cjs');
const { declaredNode, nodeMismatch } = require('./node-version.cjs');

/** The jest config holding the suites that must run alone. */
const LATENCY_CONFIG = 'jest.latency.config.js';

/** The environment variable that opts `npm test` (no arguments) into the latency pass, when `1`. */
const LATENCY_ENV = 'WINGFOIL_LATENCY';

/**
 * Whether `arg` names one of the latency suites (`test/…` or `./test/…`).
 *
 * @param {string} arg
 * @returns {boolean}
 */
function namesLatencySuite(arg) {
  const path = arg.replace(/^\.\//, '');
  return LATENCY_SUITES.includes(path);
}

/**
 * The jest invocations `npm test` makes for `args` under `env`, in order: each entry is one jest argv.
 *
 * @param {readonly string[]} args
 * @param {Readonly<Record<string, string | undefined>>} env
 * @returns {string[][]}
 */
function plannedRuns(args, env) {
  if (args.some(namesLatencySuite)) return [['-c', LATENCY_CONFIG, ...args]];
  if (args.length > 0) return [[...args]];
  return env[LATENCY_ENV] === '1' ? [[], ['-c', LATENCY_CONFIG]] : [[]];
}

/** The jest options that select suites by path: a run given one is targeted. */
const PATH_FILTER_OPTION = /^--(testPathPatterns?|findRelatedTests)(=|$)/;

/** A non-option argument that names a suite or a source file. */
const SUITE_ARGUMENT = /^(\.\/)?(test|src)\//;

/**
 * Whether `args` make `npm test` a heavy gate (`dl-170` Decision 1): `false` for a targeted run — an argument
 * naming a suite (`test/…`, `./test/…`, `src/…`, `./src/…`, or ending in `.test.ts`), or a path filter
 * (`--testPathPattern`, `--testPathPatterns`, `--findRelatedTests`) — `true` otherwise, the empty list included.
 * Erring towards heavy only costs a wait.
 *
 * @param {readonly string[]} args
 * @returns {boolean}
 */
function isHeavyRun(args) {
  return !args.some((arg) =>
    arg.startsWith('-') ? PATH_FILTER_OPTION.test(arg) : SUITE_ARGUMENT.test(arg) || arg.endsWith('.test.ts'),
  );
}

/** The arguments that leave a run of the full suite full (`dl-250` (b), D4). */
const FULL_RUN_FLAGS = new Set(['--coverage', '--json', '--silent', '--ci', '--runInBand', '-i', '--verbose']);

/** The valued options that leave a run full, in their `=` form only. */
const FULL_RUN_VALUED = /^--(maxWorkers|outputFile|coverageReporters)=/;

/**
 * Whether `args` are a run of the full suite (D4): `true` when every argument is one of `--coverage`, `--json`,
 * `--silent`, `--ci`, `--runInBand`, `-i`, `--verbose`, or `--maxWorkers=…`, `--outputFile=…`,
 * `--coverageReporters=…` in their `=` form; `false` for anything else, a filtered run. Erring towards filtered costs
 * a gate line, never a false claim.
 *
 * @param {readonly string[]} args
 * @returns {boolean}
 */
function isFullRun(args) {
  return args.every((arg) => FULL_RUN_FLAGS.has(arg) || FULL_RUN_VALUED.test(arg));
}

/**
 * The gate name of a heavy run: `coverage` when `--coverage` is among `args`, else `test`.
 *
 * @param {readonly string[]} args
 * @returns {string}
 */
function gateName(args) {
  return args.includes('--coverage') ? 'coverage' : 'test';
}

/** The process exit code of a run's result: a status as itself, a signal (or `null`) as 1. */
function exitCode(result) {
  return typeof result === 'number' ? result : 1;
}

/**
 * Run {@link plannedRuns} for `args`: a heavy run inside one hold of `gate`, told whether the run is filtered
 * ({@link isFullRun}); a targeted run without one. Resolves to the first non-zero exit status, or 0; a run that ended
 * on a signal (`spawn` returned `{ status: null, signal }`, or `null`) is handed to the gate as
 * `{ status: null, signal }` and counts as 1, and a failing run stops the ones after it.
 *
 * @param {import('./run-tests.d.cts').RunTestsOptions} options
 * @returns {Promise<number>}
 */
async function runTests({ args, env, spawn, gate, warnNode }) {
  const runs = plannedRuns(args, env);
  const runAll = (childEnv) => {
    for (const argv of runs) {
      const result = spawn(argv, childEnv);
      if (result === null || typeof result === 'object') return { status: null, signal: result === null ? null : result.signal };
      if (result !== 0) return result;
    }
    return 0;
  };
  if (!isHeavyRun(args)) return exitCode(runAll({ ...env }));
  if (warnNode) warnNode();
  return exitCode(await gate({ gate: gateName(args), env, filtered: !isFullRun(args) }, runAll));
}

/* istanbul ignore next -- the CLI entry point; runTests is the logic, tested directly with a fake spawn and gate. */
async function main() {
  const repoRoot = resolve(__dirname, '..');
  const jestBin = require.resolve('jest/bin/jest', { paths: [repoRoot] });
  const spawn = (argv, env) => {
    const run = spawnSync(process.execPath, [jestBin, ...argv], { cwd: repoRoot, stdio: 'inherit', env });
    if (run.error) throw run.error;
    if (run.status === null) {
      process.stderr.write(`run-tests: jest ${argv.join(' ')} ended on signal ${run.signal}, not an exit\n`);
      return { status: null, signal: run.signal };
    }
    return run.status;
  };
  const worktree = realpathSync(repoRoot);
  const gate = (options, run) =>
    withHeavyGate({ dir: gateDir(options.env), gate: options.gate, worktree, env: options.env, filtered: options.filtered }, run);
  const warnNode = () => {
    if (process.env.CI === 'true') return;
    const declared = declaredNode(repoRoot);
    const mismatch = declared === null ? null : nodeMismatch(declared, process.versions.node);
    if (mismatch !== null) process.stderr.write(`warning: ${mismatch}\n`);
  };
  return runTests({ args: process.argv.slice(2), env: process.env, spawn, gate, warnNode });
}

/* istanbul ignore next -- the CLI entry point. */
if (require.main === module) {
  main().then(
    (status) => process.exit(status),
    (err) => {
      process.stderr.write(`run-tests: ${err && err.message ? err.message : String(err)}\n`);
      process.exit(1);
    },
  );
}

module.exports = { plannedRuns, isHeavyRun, isFullRun, gateName, runTests, LATENCY_CONFIG, LATENCY_ENV };
