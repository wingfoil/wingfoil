#!/usr/bin/env node
// The runner of one line (directive runner; docs/bootstrap.md § 7). One step per run:
//   lock → fetch → notices → weekly mains → workflow status → gates → halts and budget → adapter
//   → worktree → distinct_from → pre checks → headless launch → post checks → finalize → run
//   record → push → unlock.
// The same file runs in every project that adopts the runner: the project is read from package.json and dna.yaml.
//
// Usage: node scripts/runner/run.mjs --line <line> [--dry-run] [--config <file>] [--resume] [--until-idle [--max-steps <n>] [--stop-on-notice]]
//        node scripts/runner/run.mjs --line <line> --until-idle --requests <file|dir>   the ordered requests of a
//          scenario (1.2.9): each starts an instance of requests.workflow, in order, once the one before has ended
//        node scripts/runner/run.mjs --line <line> --close <N-id> --how "<what solved it>"
//        node scripts/runner/run.mjs --line <line> --renumber <element id>   a number another branch took
//        node scripts/runner/run.mjs --status
//        node scripts/runner/run.mjs --line <line> --settle   end the line's complete runs and close its ruled gates,
//          launching nothing (1.2.28): what a loop stopped by its stop file runs for each line before it ends
//        node scripts/runner/run.mjs --migrate-state   move the state folder dfd-runner to wingfoil-runner, leaving a link
//        node scripts/runner/run.mjs --line <line> --doctor   what the project still lacks to run
//        node scripts/runner/run.mjs --update <patch> --digest sha256:<hex> [--branch <name>]   the approver's update of
//          the runner: the patch applied on a branch of its own from the trusted ref, the digest checked; tests,
//          review and merge are the workflow's
//          [--red-amend <task id> --files <file>[,<file>…] --because <decision id> [--note "<text>"]]
//        node scripts/runner/run.mjs --line <line> --watch [--max-steps <n>] [--max-hours <h>] [--stop-on-notice]
//          the loop (1.2.10): runs the line step after step, waits on what passes by itself and tries again,
//          stops on what it cannot do (config loop:, launch.stop_before) and prints the balance
//        node scripts/runner/run.mjs --lines <a,b,…|all> --watch   the same for several lines at once
//        node scripts/runner/run.mjs [--line <line> | --lines <a,b,…|all>] --stop   the approver stops a loop at
//          its next round (1.2.14): a stop file in the state folder, for the line or (no line) every line
//   --dry-run  read the next step and print what the run would do; launch and write nothing (it fetches
//              origin's refs, 1.2.20, and says how far the checkout is behind, without moving it)
//   --stop-on-notice  with --until-idle, stop after a step whose run opened a new notice (a notice
//              already open and seen again does not count)
//   --config   another runner configuration (default: config/runner.yaml)
//   --resume   close the line's halt notices (two review rejects, errors in a row, a wrong
//              model): the approver's command, after ruling the cause; never the runner's
//   --red-amend  the approver's order: launch, now, a red amendment of the task's named test
//              files, which contradict the accepted decision --because names (directive runner);
//              --note, optional, is quoted verbatim in the amendment prompt as the approver's instruction
// Exit 0 when the run did something; 10 when it only waits; 11 when the line is halted; 1 on an
// unexpected failure; 3 on a bad command line. A loop (--watch): 0 when it ends on nothing left, a
// stop file, launch.stop_before or a limit; 11 on a halt; 13 on a notice that holds the line (with loop.stop_on
// none, 1.2.20, neither ends it: the loop waits for the approver's --resume or ruling and goes on).
// Each step of a loop (--until-idle, --watch) runs as a process of its own (1.2.10): the home, the
// state folder and the configuration are judged again before every step.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, appendFileSync, mkdtempSync } from 'node:fs';
import { constants, cpus, homedir, loadavg, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import * as lib from './lib.mjs';
import { versionLine, VERSION_LINE } from '../lib/version.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Where the approver's commands run: always the governed runner, never a line's clone of it. */
let HOME_REPO = REPO;

function arg(name, fallback = null) {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
}
const DRY = process.argv.includes('--dry-run');
const RESUME = process.argv.includes('--resume');
const UNTIL_IDLE = process.argv.includes('--until-idle');
const WATCH = process.argv.includes('--watch');
const LINES = arg('--lines');
/** A step started by a loop (1.2.10): it never loops itself, and the loop printed the versions. */
const LOOP_CHILD = process.env.WINGFOIL_RUNNER_LOOP_CHILD === '1';
/**
 * The model credentials the runner was started with (1.2.26): taken out of its environment at once, so that no child
 * (a check, a test, git, the CLI, another agent) inherits them; a claude launch and the loop's own runs get them back.
 */
const INHERITED_CREDENTIALS = lib.takeCredentials(process.env);
const STOP_ON_NOTICE = process.argv.includes('--stop-on-notice');
/** The loop's stop_on, passed to its child run (1.2.12): after a notice of its own the child launches nothing more. */
const LOOP_STOP_ON = LOOP_CHILD && ['new', 'open', 'line', 'none'].includes(process.env.WINGFOIL_RUNNER_LOOP_STOP_ON) ? process.env.WINGFOIL_RUNNER_LOOP_STOP_ON : null;
const CLOSE = arg('--close');
const CHECK_GIT = process.argv.includes('--check-git');
/**
 * A run that only settles the line (1.2.28, a project's report: a loop stopped right after a gate left the run the ruling
 * completed open until a plain run): it ends the complete runs the line owns and closes the notices of gates ruled, then
 * stops before halts, holds and launches. A loop runs it for each line when a stop file ends it.
 */
const SETTLE = process.argv.includes('--settle');
const CONTAINER = process.argv.includes('--container');
const RECORD_DIR = arg('--record-dir');
const REQUESTS = arg('--requests');
const READ = process.argv.includes('--read') ? process.argv.slice(process.argv.indexOf('--read') + 1) : null;
const RENUMBER = arg('--renumber');
const STATUS = process.argv.includes('--status');
const STOP = process.argv.includes('--stop');
const DOCTOR = process.argv.includes('--doctor');
// The configuration checked on its own (1.2.16): no home, checkout, WingFoil or network.
const CHECK_CONFIG = process.argv.includes('--check-config');
const MIGRATE_STATE = process.argv.includes('--migrate-state');
const UPDATE = arg('--update');
const AMEND_TASK = arg('--red-amend');
const AMEND_ORDER = AMEND_TASK
  ? { decision: arg('--because'), files: String(arg('--files') ?? '').split(',').map((f) => f.trim()).filter(Boolean), by: 'the approver', note: arg('--note') ?? null }
  : null;

/** The run's journal while it runs (1.2.10): every command, every printed line, every notice. */
let JOURNAL = null;
function sh(command, args, options = {}) {
  const t = Date.now();
  const run = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (JOURNAL) JOURNAL.commands.push(lib.journalCommand({ command, args, cwd: options.cwd ?? (args[0] === '-C' ? args[1] : null), status: run.status, signal: run.signal, ms: Date.now() - t, stdout: run.stdout, stderr: run.stderr }));
  return { status: run.status, signal: run.signal, stdout: run.stdout ?? '', stderr: run.stderr ?? '', error: run.error };
}
/** The network settings of this run (lib.networkSettings, 1.2.15): read with the configuration. */
let NET = lib.networkSettings({});
/** A git that failed on the network after every new try (1.2.15): the line waits, no failure notice. */
class NetworkDown extends Error {}
const sleepSync = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
/**
 * A git, tried again while it fails on the network (1.2.15): a fetch, push or ls-remote that meets a DNS
 * failure or a dropped connection waits and tries again, up to network.retries times.
 */
function netSh(argv, options = {}) {
  return lib.withNetworkRetry(() => sh('git', argv, options), {
    argv, retries: NET.retries, firstMs: NET.retrySeconds * 1000, sleep: sleepSync,
    onRetry: ({ attempt, ms, error }) => console.error(`runner: git ${lib.gitSubcommand(argv)} failed on the network (${error}): try ${attempt + 1} of ${NET.retries + 1} in ${Math.round(ms / 1000)}s`),
  });
}
function git(cwd, args, env) {
  const argv = ['-C', cwd, ...args];
  const run = netSh(argv, env ? { env } : {});
  if (run.status !== 0) {
    const message = `git ${args.join(' ')}: ${run.stderr.trim()}`;
    throw lib.networkFailure(argv, run) ? new NetworkDown(message) : new Error(message);
  }
  return run.stdout.trim();
}
/** `npx wingfoil … --format json` in a checkout: { status, stdout, stderr, value }. */
let CLI = ['npx', '--no-install', 'wingfoil'];
/** The project's pinned WingFoil, plain: { status, stdout, stderr }. */
/** The CLI the runner itself runs: the runner home's copy, never the checkout's (lib.trustedCli). */
let RUNNER_CLI = CLI;
const wf = (cwd, args) => sh(RUNNER_CLI[0], [...RUNNER_CLI.slice(1), ...args], { cwd });
function wingfoil(cwd, args, env) {
  if (lib.writesWithCli(args)) guardPath(cwd); // the CLI commits: judged right before (C)
  const run = sh(RUNNER_CLI[0], [...RUNNER_CLI.slice(1), ...args, '--format', 'json'], { cwd, ...(env ? { env } : {}) });
  let value = null;
  try { value = run.stdout.trim() ? JSON.parse(run.stdout) : null; } catch { /* not JSON */ }
  return { ...run, value };
}
/** A phase's description (lib.phaseDescription), read once a run for each workflow with `workflow show`. */
function phaseText(ctx, line, step) {
  ctx.workflowShown ??= new Map();
  if (!ctx.workflowShown.has(step.workflow)) ctx.workflowShown.set(step.workflow, wingfoil(line.checkout, ['workflow', 'show', step.workflow], identityEnv(ctx.lineIdentity)).value);
  return lib.phaseDescription(ctx.workflowShown.get(step.workflow), step.phase);
}
function firstLine(run) {
  const lines = (text) => String(text ?? '').trim().split('\n').filter((l) => l && !VERSION_LINE.test(l));
  return lib.errorLine(lines(run.stderr)) ?? lib.errorLine(lines(run.stdout)) ?? '';
}
const now = () => new Date().toISOString();
// The versions come first in whatever a run prints, once; a run that prints nothing stays silent.
let versionShown = false;
const showVersion = () => { if (!versionShown && !LOOP_CHILD) { versionShown = true; console.log(versionLine()); } };
// The line's name is coloured in a terminal only: a journal or a log file stays plain (1.2.0).
// Long element ids and long lines are cut on screen only (1.2.19, lib.shortIds, lib.fitLine): the journal keeps every line whole.
const COLOUR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
// A message may carry its details on lines of their own (1.2.23, a notice's reason under it): each is printed with the
// stamp and the line's name, so a grep still finds it. `grey` (1.2.23): what the run waits on and what the loop does
// (loop starts, loop ends, its balance) are light grey in a terminal, so what happened stands out.
const print = (ctx, message, { grey = false } = {}) => {
  showVersion();
  const stamp = lib.logStamp();
  for (const part of String(message).split('\n')) {
    JOURNAL?.log.push(`${stamp} ${lib.renderLabels(part)}`);
    // On screen (1.2.19): long ids cut, then the line cut to log_width (120), the stamp and the line's name included.
    const width = ctx.set?.logWidth ?? lib.LOG_WIDTH;
    const room = width > 0 ? Math.max(30, width - `${stamp} [${ctx.project} ${ctx.line.name}] `.length) : 0;
    const text = lib.renderLabels(lib.fitLine(lib.shortIds(part), room), COLOUR);
    console.log(`${stamp} [${lib.projectLabel(ctx.project, COLOUR)} ${lib.lineLabel(ctx.line.name, COLOUR)}] ${grey && COLOUR ? lib.greyText(text) : text}`);
  }
};
const printWait = (ctx, message) => print(ctx, message, { grey: true });
const S = (key) => lib.stepLabel(key);
/** A line that says the run did something: what the run was waiting on is printed before it. */
const log = (ctx, message) => {
  ctx.acted = true;
  for (const line of (ctx.waiting ?? []).splice(0)) if (!ctx.shown?.has(line)) printWait(ctx, line);
  print(ctx, message);
};
/** A line that says the run only waits: printed at the end of the run, unless it repeats the last one. */
// The lines already told that an allowed workflow has no open run (once a process, so a --watch says it once).
const unstartedSaid = new Set();
const unownedSaid = new Set(); // 1.2.22: the open runs no line owns, said once per process
const waitLine = (ctx, message) => { (ctx.waiting ??= []).push(message); (ctx.waits ??= []).push(message); };
/**
 * What a step met when it was not launched (1.2.10): its class in the loop's balance, and what the run
 * waits on (lib.waitKind). `left-out` is the configuration's choice (launch.allow, launch.optional),
 * not a wait. A run-wide wait passes no step.
 */
function hold(ctx, step, kind, why = '', retryAt = null) {
  if (step) (ctx.classes ??= new Map()).set(`${step.instance}/${step.key}`, { step: step.key, element: lib.stepElement(step).ref, kind, why: lib.renderLabels(String(why)), ...(step.standsFor && step.standsFor !== step.key ? { stands_for: `${step.instance}/${step.standsFor}` } : {}) });
  if (kind !== 'left-out') (ctx.waitKinds ??= new Set()).add(kind);
  if (retryAt) ctx.retryAt = ctx.retryAt ? Math.min(ctx.retryAt, retryAt) : retryAt;
}
const waitOf = (ctx) => lib.waitKind({ kinds: [...(ctx.waitKinds ?? [])], launched: ctx.launched, halted: ctx.halted });

/** What a run waits on, for a loop of the project's own (1.2.10): beside the wait's signature. */
const waitFields = (ctx) => ({ wait: waitOf(ctx), retry_at: ctx.retryAt ?? null });
/**
 * What one run left for the loop that started it (1.2.10): in the state folder, beside the ledger,
 * where no agent writes; the loop reads it after the run, never the checkout's .git.
 */
/** What the last run showed of its waits (1.2.11, B-3): in the state folder, where no agent writes; .git/…waiting stays for callers. */
const waitStateFile = (lineName) => join(dirname(lib.ledgerFile(PROJECT)), `waiting-${String(lineName).replace(/[^\w.@-]+/g, '_')}.json`);
function writeWaitState(lineName, body) {
  try { mkdirSync(dirname(waitStateFile(lineName)), { recursive: true, mode: 0o700 }); writeFileSync(waitStateFile(lineName), body, { mode: 0o600 }); } catch { /* shown again next time */ }
}
const lastRunFile = (lineName) => join(dirname(lib.ledgerFile(PROJECT)), `last-run-${String(lineName).replace(/[^\w.@-]+/g, '_')}.json`);
// ---- desktop notifications (1.2.15) --------------------------------------------------------------
// Every notification goes through tell(): a problem with a key is said once while it lasts, and past
// notify_per_minute the rest are held back and counted, so the runner never floods the desktop.
const notifyFile = (project) => join(dirname(lib.ledgerFile(project)), 'notify.json');
function readNotifyState(project) {
  try { return JSON.parse(readFileSync(notifyFile(project), 'utf8')); } catch { return {}; }
}
function writeNotifyState(project, state) {
  try { mkdirSync(dirname(notifyFile(project)), { recursive: true, mode: 0o700 }); writeFileSync(notifyFile(project), `${JSON.stringify(state)}\n`, { mode: 0o600 }); } catch { /* a lost state sends one more */ }
}
function tell(config, title, body, { key = null, important = false } = {}) {
  if (!config?.notify || DRY) return;
  const project = PROJECT;
  const decided = lib.notifyDecision(readNotifyState(project), { key, body, perMinute: lib.notifySettings(config).perMinute, important });
  writeNotifyState(project, decided.state);
  if (decided.send) sh(config.notify, [title, decided.body]);
}
function forgetNotify(config, key) {
  if (!config?.notify || DRY) return;
  const project = PROJECT;
  const state = readNotifyState(project);
  if (state?.keys?.[key]) writeNotifyState(project, lib.notifyForget(state, key));
}
function writeLastRun(ctx, exit) {
  try {
    mkdirSync(dirname(lastRunFile(ctx.line.name)), { recursive: true, mode: 0o700 });
    const body = { line: ctx.line.name, at: Date.now(), exit, launched: ctx.lastLaunch ?? null, wait: waitOf(ctx), retry_at: ctx.retryAt ?? null, noticed: Boolean(ctx.noticed), halted: Boolean(ctx.halted), classes: [...(ctx.classes?.values() ?? [])] };
    writeFileSync(lastRunFile(ctx.line.name), `${JSON.stringify(body)}\n`, { mode: 0o600 });
  } catch { /* the loop falls back on the exit code */ }
}

/** At the end of a run: what it waited on, once; a run that acted starts the count again. */
function finishOutput(ctx) {
  const lines = ctx.waiting ?? [];
  const file = plainFile(join(ctx.line.checkout, '.git', lib.markName('.waiting')), ctx.line.checkout);
  if (DRY) { lines.forEach((line) => printWait(ctx, line)); return; }
  if (ctx.acted || lines.length === 0) {
    lines.filter((line) => !ctx.shown?.has(line)).forEach((line) => printWait(ctx, line));
    // The wait this run has just shown is not shown again by the next one.
    if (ctx.waits?.length) { const body = JSON.stringify({ ...lib.repeatedWait(null, ctx.waits, Date.now(), 0).state, ...waitFields(ctx) }); writeFileSync(file, body); writeWaitState(ctx.line.name, body); }
    else { rmSync(file, { force: true }); rmSync(waitStateFile(ctx.line.name), { force: true }); }
    return;
  }
  let previous = null;
  try { previous = JSON.parse(readFileSync(waitStateFile(ctx.line.name), 'utf8')); } catch { /* the first run that waits */ }
  const everyMs = (ctx.config.limits?.log_repeat_minutes ?? 60) * 60000;
  const { print: out, state } = lib.repeatedWait(previous, lines, Date.now(), everyMs);
  out.forEach((line) => printWait(ctx, line));
  const body = JSON.stringify({ ...state, ...waitFields(ctx) });
  writeFileSync(file, body);
  writeWaitState(ctx.line.name, body);
}

/**
 * The environment of what the runner runs outside the sandbox on code an agent wrote (npm ci, the
 * checks, the live checks, the scripted integration's tests): no credential to publish with, git
 * without hooks (lib.agentEnv, lib.safeGitEnv).
 */
const toolEnv = (extra = {}) => lib.safeGitEnv(lib.agentEnv(process.env, extra));

function identityEnv(identity, extra = {}) {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email,
    GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email,
    ...extra,
  };
}

// ---- commits and notices ------------------------------------------------------------------

/** Commit these paths only, as the given identity (the line's agent by default). */
function commit(ctx, paths, subject, identity = ctx.lineIdentity, message = `${subject}\n\n${lib.RUNNER_LINE}`) {
  guardCheckout(ctx); // right before every runner commit: nothing since the last check may have planted a filter (C)
  const env = identityEnv(identity);
  git(ctx.line.checkout, ['add', '--', ...paths], env);
  const staged = sh('git', ['-C', ctx.line.checkout, 'diff', '--cached', '--quiet', '--', ...paths]).status !== 0;
  if (!staged) return false;
  git(ctx.line.checkout, ['commit', '-q', '-m', lib.withAttribution(message, ctx.attribution), '--', ...paths], env);
  return true;
}

/**
 * The attribution pair added to the commit a CLI command just wrote for a launched agent (1.2.25, co_author.runner_commits):
 * WingFoil 0.3.2 has no flag for it, so the commit is amended with --trailer, only when it is the one commit made since
 * `before` and carries no pair yet.
 */
function attributeCliCommit(ctx, checkout, before, identity) {
  if (!ctx.attribution?.length) return;
  const head = sh('git', ['-C', checkout, 'rev-parse', 'HEAD']).stdout.trim();
  if (!head || head === before) return;
  if (sh('git', ['-C', checkout, 'rev-parse', 'HEAD~1']).stdout.trim() !== before) { log(ctx, `the CLI wrote more than one commit since ${before.slice(0, 7)}: not attributed`); return; }
  if (/^(Co-Authored-By|AI-Model):/mi.test(sh('git', ['-C', checkout, 'log', '-1', '--format=%B']).stdout)) return;
  guardCheckout(ctx);
  git(checkout, ['commit', '-q', '--amend', '--no-edit', '--allow-empty', ...ctx.attribution.flatMap((t) => ['--trailer', t])], identityEnv(identity));
}

/**
 * The runner's line added to the commit the WingFoil CLI just wrote when the runner ran it on its own (1.2.27, the
 * contract of lib.RUNNER_LINE): the CLI has no flag for it, so the commit is amended, only when it is the one commit made
 * since `before`. A CLI call for a launched agent is attributed instead (attributeCliCommit).
 */
function markCliCommit(ctx, checkout, before, identity = ctx.lineIdentity) {
  if (DRY || !before || ctx.config.runner_line_amend === false) return; // the project turned the amend off (1.2.29)
  const head = sh('git', ['-C', checkout, 'rev-parse', 'HEAD']).stdout.trim();
  if (!head || head === before) return;
  if (sh('git', ['-C', checkout, 'rev-parse', 'HEAD~1']).stdout.trim() !== before) { log(ctx, `the CLI wrote more than one commit since ${before.slice(0, 7)}: the runner's line is not added`); return; }
  const message = sh('git', ['-C', checkout, 'log', '-1', '--format=%B']).stdout;
  const marked = lib.withRunnerLine(message);
  if (marked.trim() === message.trim()) return;
  guardPath(checkout);
  git(checkout, ['commit', '-q', '--amend', '--allow-empty', '-m', marked], identityEnv(identity));
}
/** A CLI call the runner makes on its own, its commit marked with the runner's line (1.2.27). */
function runnerCli(ctx, cwd, args, env) {
  const before = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']).stdout.trim();
  const run = wingfoil(cwd, args, env);
  if (run.status === 0) markCliCommit(ctx, cwd, before);
  return run;
}

/**
 * The merge a failed check asked for (1.2.27, lib.askedMerge), in the task's worktree: only a local branch, only when it
 * is not in the task's branch yet; a merge commit with the runner's line, by the line's identity. A conflict is undone
 * and returned as held, for the approver.
 */
function mergeAsked(ctx, worktree, branch) {
  guardWorktree(ctx, worktree.path);
  const env = lib.safeGitEnv(identityEnv(ctx.lineIdentity));
  if (sh('git', ['-C', worktree.path, 'check-ref-format', '--branch', branch]).status !== 0) return { why: 'names no branch' };
  if (sh('git', ['-C', worktree.path, 'rev-parse', '-q', '--verify', `refs/heads/${branch}^{commit}`]).status !== 0) return { held: true, why: 'cannot run: there is no such local branch' };
  if (sh('git', ['-C', worktree.path, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, 'HEAD']).status === 0) return { why: 'already merged' };
  if (sh('git', ['-C', worktree.path, 'status', '--porcelain', '--untracked-files=no']).stdout.trim()) return { held: true, why: 'cannot run: the worktree has uncommitted changes' };
  const run = sh('git', ['-C', worktree.path, ...lib.SAFE_GIT_FLAGS.split(' ').filter(Boolean), 'merge', '-q', '--no-ff', '-m', `merge: ${branch} into ${worktree.branch}`, '-m', lib.RUNNER_LINE, `refs/heads/${branch}`], { env });
  if (run.status === 0) return { done: true };
  sh('git', ['-C', worktree.path, 'merge', '--abort'], { env });
  return { held: true, why: `stopped (${firstLine(run)}); the runner undid it` };
}

/** A Memory file by its id, or by the short id a list gives (`bug-469` for `bug-469-<slug>.md`), or null (1.2.25). */
function memoryFileById(checkout, type, id) {
  const files = walkMd(join(checkout, lib.memoryDir(PATHS.memoryYaml, type)));
  return files.find((file) => basename(file, '.md') === id) ?? files.find((file) => basename(file, '.md').startsWith(`${id}-`)) ?? null;
}

/** The full sha of the last reject recorded on an element's file (`wf(<type>): reject …`), or null (1.2.25, a sync body's {reject}). */
function lastReject(checkout, element) {
  const file = memoryFileById(checkout, element.type, element.id);
  if (!file) return null;
  // A park counts as a reject too (1.2.30): the review's reject by the fallback is a park from in-review.
  const sha = sh('git', ['-C', checkout, 'log', '-1', '--format=%H', '-E', `--grep=^wf\\(${element.type}\\): (reject|park) `, '--', file]).stdout.trim();
  return sha || null;
}

/**
 * The elements a step's declared `<T>.sync_state(for_each: <S>.<field>)` names (1.2.29): the ids its element's field
 * lists, as written and as their files give them. A reviewer may submit these (a project's bug syncs).
 */
function syncTargets(checkout, step, element) {
  const ids = [];
  for (const action of step.actions ?? []) {
    if (!/^[\w-]+\.sync_state$/.test(action.token ?? '')) continue;
    const field = /for_each:\s*[\w-]+\.([\w-]+)/.exec(action.text ?? '')?.[1];
    const type = action.token.split('.')[0];
    const own = field ? memoryFileById(checkout, element.type, element.id) : null;
    for (const id of own ? lib.frontmatterList(readFileSync(own, 'utf8'), field) : []) {
      ids.push(id);
      const file = memoryFileById(checkout, type, id);
      const full = file ? lib.frontmatterValue(readFileSync(file, 'utf8'), 'id') : null;
      if (full) ids.push(full);
    }
  }
  return [...new Set(ids)];
}

/**
 * The project's hand records (1.2.25, config hand_records): WingFoil 0.3.2 refuses memory submit from a waiting state
 * (backlog, approved), and a project records those moves as commits of a fixed form. The runner writes them in the
 * line's checkout, on its branch: a manual element.set_state from the commit WingFoil gives for it (hand_records.set_state),
 * then the syncs hand_records.sync_state declares for the step's phase, of the elements the step's element lists.
 * Each commit changes the `status:` line of one file. Returns the subjects written.
 */
function writeHandRecords(ctx, step, element, { setState = true, sync: withSync = true, vars = {} } = {}) {
  const cfg = ctx.config.hand_records;
  if (!cfg) return [];
  const co = ctx.line.checkout;
  const written = [];
  written.missing = [];
  const write = (file, text, subject, body) => {
    const values = { element: element.id, branch: ctx.line.branch, ...vars };
    // A body that needs a value the runner has not got is not written with the name left in it (1.2.27).
    const missing = lib.missingTemplateVars(body, values);
    if (missing.length) { written.missing.push({ subject, missing }); log(ctx, `${S(step.key)}: hand record "${subject}" not written: its body needs ${missing.map((m) => `{${m}}`).join(', ')}, which ${element.id} has not got`); return; }
    writeFileSync(plainFile(file, co), text);
    if (commit(ctx, [file], subject, ctx.lineIdentity, lib.handRecordMessage({ subject, body: lib.fillTemplate(body, values), trailers: cfg.trailers }))) written.push(subject);
  };
  if (setState && cfg.set_state) {
    for (const action of (step.actions ?? []).filter((a) => a.token === 'element.set_state' && a.binding?.kind === 'manual')) {
      for (const subject of String(action.binding.expectedCommit ?? '').split('\n').filter(Boolean)) {
        const parsed = lib.parseHandSubject(subject);
        const file = parsed ? memoryFileById(co, parsed.type, parsed.id) : null;
        const moved = file ? lib.withStatus(readFileSync(file, 'utf8'), parsed.chain[0], parsed.chain.at(-1)) : null;
        if (!moved) { log(ctx, `${S(step.key)}: hand record "${subject}" not written: ${file ? `${parsed.id} is not ${parsed.chain[0]}` : 'its element file is not found'}`); continue; }
        write(file, moved, subject, cfg.bodies?.[parsed.verb]);
      }
    }
  }
  const sync = cfg.sync_state?.phases?.[step.phase];
  if (withSync && sync && (step.actions ?? []).some((a) => a.token === 'bug.sync_state')) {
    const field = cfg.sync_state.field ?? 'bug';
    const type = cfg.sync_state.type ?? 'bug';
    const done = cfg.sync_state.done_states ?? ['done'];
    const own = memoryFileById(co, element.type, element.id);
    const listed = own ? lib.frontmatterList(readFileSync(own, 'utf8'), field) : [];
    // The other elements of the same type that list an item and are not done yet keep it from its last state.
    const others = cfg.sync_state.hold_before ? walkMd(join(co, lib.memoryDir(PATHS.memoryYaml, element.type))).filter((f) => f !== own).map((f) => readFileSync(f, 'utf8')).filter((t) => !done.includes(lib.frontmatterValue(t, 'status'))).map((t) => lib.frontmatterList(t, field)) : [];
    const items = listed.map((id) => {
      const file = memoryFileById(co, type, id);
      const text = file ? readFileSync(file, 'utf8') : null;
      return { id: (text && lib.frontmatterValue(text, 'id')) || id, short: id, file, text, status: text ? lib.frontmatterValue(text, 'status') : null, othersOpen: others.some((list) => list.some((other) => other === id || id.startsWith(`${other}-`) || other.startsWith(`${id}-`))) };
    });
    for (const missing of items.filter((i) => !i.file)) log(ctx, `${S(step.key)}: ${type} ${missing.short} listed in ${element.id} has no file: not synced`);
    for (const item of lib.syncChains(sync.edges, items.filter((i) => i.file), cfg.sync_state.hold_before ?? null)) {
      write(item.file, lib.withStatus(item.text, item.chain[0], item.chain.at(-1)), lib.handSubject({ type, verb: 'sync', id: item.id, chain: item.chain }), sync.body);
    }
  }
  return written;
}

/** The approver's rulings (lib.ledgerFile, outside any repository, signed): written by gate.mjs and --close. */
let PROJECT = 'project';
// A governance run reads no container ruling, a container run only its own (1.2.2, C-1).
const readLedger = () => lib.ledgerForMode(lib.readLedger(PROJECT), CONTAINER);
const appendLedger = (entry) => lib.appendLedger(PROJECT, { ...entry, container: CONTAINER || undefined });

/**
 * A file the runner writes in the checkout: inside it, and with no symbolic link an agent could have
 * planted on its way, the file itself or any folder above it up to the checkout (L2).
 */
function plainFile(path, root) {
  const rel = relative(root, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`${path} is outside ${root}: the runner does not write there`);
  let at = root;
  for (const part of rel.split(sep)) {
    at = join(at, part);
    if (existsSync(at) && lstatSync(at).isSymbolicLink()) throw new Error(`${at} is a symbolic link: the runner does not write through it`);
  }
  return path;
}

/** The checkout's git config would run a program: nothing more is done in it, not even a notice's commit (N2). */
class UnsafeCheckout extends Error {}
/** A worktree's dependencies the runner will not install: a security refusal, which only the approver closes (1.2.1, R2-2). */
class UnsafeLock extends Error {}
function guardPath(path) {
  const listed = sh('git', ['-C', path, ...lib.GIT_CONFIG_LIST]);
  // A config git cannot even read is not judged safe (1.1.14, L-b).
  if (listed.status !== 0) throw new UnsafeCheckout(`${path}: git cannot read its config, so the runner does nothing in it: ${firstLine(listed)}`);
  const unsafe = lib.unsafeGitConfig(listed.stdout);
  if (unsafe.length) throw new UnsafeCheckout(`${path}: the runner does nothing in it: ${unsafe.slice(0, 3).map((l) => lib.gitConfigProblem('its git config', l)).join('; ')}. Inspect it with git -C ${path} config --list --show-scope --show-origin, remove what you did not set, then run the line again.`);
}
function guardCheckout(ctx, path = ctx.line.checkout) { guardPath(path); }
/** A task worktree: its git folder is the one the runner made, then its config is judged (1.1.13, B). */
function guardWorktree(ctx, path) {
  if (!path || !existsSync(path)) return;
  const problems = lib.worktreeProblems(path, ctx.line.checkout);
  if (problems.length) throw new UnsafeCheckout(`${path}: the worktree's git folder is not the one the runner made, so the runner does nothing in it: ${problems[0]}. Remove the worktree (git ${lib.SAFE_GIT_FLAGS} -C ${ctx.line.checkout} worktree remove --force ${path}) once you have looked at it.`);
  guardPath(path);
}
/** After code an agent wrote has run outside the sandbox (tests, checks, installs): judged again (1.1.13, C). */
function guardAfterAgentCode(ctx, worktree) {
  guardCheckout(ctx);
  if (worktree && worktree !== ctx.line.checkout) guardWorktree(ctx, worktree);
}

const noticesFile = (ctx) => plainFile(join(ctx.line.checkout, ctx.set.notices), ctx.line.checkout);
const noticesText = (ctx) => readFileSync(noticesFile(ctx), 'utf8');

/** The names that replace this machine's paths in a committed notice (notices.paths: relative). */
function noticePlaces(ctx) {
  const places = { [tmpdir()]: '<tmp>', [homedir()]: '<home>', [HOME_REPO]: '<runner home>' };
  for (const name of Object.keys(ctx.config.lines)) {
    const entry = ctx.config.lines[name];
    places[lib.expandHome(entry.worktrees)] = `<${name} worktrees>`;
    places[lib.expandHome(entry.checkout)] = `<${name} checkout>`;
  }
  return places;
}

function notice(ctx, { key, element, reason, command, packet = null }) {
  // In container mode the printed commands take --container (and run.mjs the --record-dir), or they refuse to run (1.2.9).
  if (CONTAINER) command = lib.containerCommand(command, RECORD_DIR);
  const committed = (text) => (ctx.set.noticePaths === 'relative' ? lib.publicText(text, noticePlaces(ctx)) : text);
  const { text, added } = lib.addNotice(noticesText(ctx), { key, at: now(), line: ctx.line.name, element, reason: committed(reason), command: committed(String(command).replaceAll('npx wingfoil', CLI.join(' '))), packet: packet ? { ...packet, evidence: committed(packet.evidence) } : null });
  const entry = lib.notices(added ? text : noticesText(ctx)).find((n) => n.open && n.key === key);
  const label = lib.noticeLabel(entry?.id ?? key, key);
  if (!added) {
    // An open block under the runner's key that the runner never signed is not its own (1.2.6, G-2):
    // an agent may have written it, with a Ready or an evidence of its own, to mislead the approver.
    const signed = readLedger();
    if (entry && !key.startsWith('security-') && lib.noticeTrust(lib.openedNotices(signed), entry) && !lib.legacyNotice(signed, ctx.line.name, entry.id)) {
      notice(ctx, { key: `security-${ctx.line.name}-unsigned-${entry.id}`, element: 'runner', reason: `security refusal: ${entry.id} is open under the runner's key ${key}, but the runner never signed it: an agent may have written it (it does not close by itself: read it in ${ctx.set.notices}, remove it if the runner did not open it, then close this notice with run.mjs --line ${ctx.line.name} --close <its id> --how "<what you found>")`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(ctx.line.name)} --read memory history ${lib.shellWord(element)}` });
    }
    waitLine(ctx, `${label} open:${lib.noticeDetail(reason)}`);
    return;
  }
  JOURNAL?.events.push({ at: now(), kind: 'notice', id: entry?.id ?? null, key, element, reason });
  log(ctx, `${lib.verbLabel('notice')} ${label}:${lib.noticeDetail(reason)}`);
  ctx.noticed = true; // a new notice: --stop-on-notice ends the loop after this run (1.2.5)
  (ctx.waits ??= []).push(`${label} open:${lib.noticeDetail(reason)}`); // what the next run would repeat
  const runnable = String(command).replaceAll('{id}', entry?.id ?? '').replaceAll('npx wingfoil', CLI.join(' '));
  print(ctx, `  → ${runnable}`);
  if (DRY) return;
  writeFileSync(noticesFile(ctx), text);
  commit(ctx, [ctx.set.notices], `docs(notices): ${lib.cite(ctx.line.name, element)} ${committed(reason)}`.slice(0, 100));
  // What the runner opened, signed with the seal of its text, so gate.mjs and waiting.json tell it from
  // a notice an agent wrote (1.2.2 container, C-3; every mode since 1.2.3, F-1).
  if (entry) appendLedger({ kind: 'notice', line: ctx.line.name, notice: entry.id, key, seal: lib.noticeSeal(entry.text) });
  tell(ctx.config, `${ctx.project} · ${ctx.line.name}`, `${reason}\n${runnable}`);
}

function closeNotices(ctx, keys, how) {
  if (keys.length === 0) return;
  let text = noticesText(ctx);
  const closed = [];
  const ids = [];
  const open = lib.notices(text);
  for (const key of keys) {
    const r = lib.closeNotice(text, key, { at: now(), how });
    if (r.closed) { text = r.text; closed.push(key); ids.push(lib.noticeLabel(open.find((n) => n.open && n.key === key)?.id ?? key, key)); }
  }
  if (closed.length === 0) return;
  JOURNAL?.events.push({ at: now(), kind: 'closed', keys: closed, how });
  log(ctx, `${lib.verbLabel('closed')} ${ids.join(', ')}: ${how}`);
  if (DRY) return;
  writeFileSync(noticesFile(ctx), text);
  // A closed notice is no longer trusted (1.2.3, F-1): its block copied back under Open is not the runner's.
  for (const key of closed) appendLedger({ kind: 'notice-closed', line: ctx.line.name, notice: open.find((n) => n.open && n.key === key)?.id ?? null, key });
  commit(ctx, [ctx.set.notices], `docs(notices): close ${closed.join(', ')}`.slice(0, 100));
}

// ---- lock ----------------------------------------------------------------------------------

/**
 * The approver asked a loop to stop (1.2.14, B3): the line's or the project's stop file in the state
 * folder (lib.stopFiles), or the home's .git/wingfoil-runner.stop. The checkout's own .git/… an agent
 * can create: oldStopFile names it, and it stops nothing.
 */
const homeStop = () => join(HOME_REPO, '.git', lib.markName('.stop'));
const stopAsked = (line) => { const f = lib.stopFiles(PROJECT, line.name); return [f.line, f.all, homeStop()].some((p) => existsSync(p)); };
const oldStopFile = (checkout) => [lib.markName('.stop'), 'dfd-stop'].map((name) => join(checkout, '.git', name)).find((p) => existsSync(p)) ?? null;
const oldStopWarning = (lineName, file) => `the stop file ${file} is ignored since 1.2.14 (an agent can create it there): node scripts/runner/run.mjs --line ${lineName} --stop`;

/** A lock a runner from before 1.2.1 holds under its old name: alive and not stale, it counts as held. */
function legacyLockHeld(ctx, file) {
  if (!existsSync(file)) return null;
  let lock;
  try { lock = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return lib.lockIsStale(lock, { staleMinutes: ctx.config.limits.lock_stale_minutes, alive }) ? null : lock;
}

/**
 * The lock for the approver's own commands (--resume, --close; 1.2.30, seen in a test box): a loop's round holds the lock
 * for seconds, so they wait for it up to a minute and a half; still held, they fail and say so, never exit 0 undone.
 */
function takeApproverLock(ctx, what) {
  for (let waited = 0; ; waited += 2000) {
    const file = takeLock(ctx, { quiet: waited < 90000 });
    if (file || ctx.lockStale || waited >= 90000) {
      if (!file) { console.error(`${what} not done: ${ctx.lockStale ? 'the line has a stale lock (see its notice)' : 'a run of the line still holds its lock after 90 s'}; run it again`); process.exitCode = 3; }
      return file;
    }
    if (waited === 0) log(ctx, `a run of the line holds its lock: ${what} waits for it (up to 90 s)`);
    sleepSync(2000);
  }
}

function takeLock(ctx, { quiet = false } = {}) {
  const file = plainFile(join(ctx.line.checkout, '.git', lib.markName('.lock')), ctx.line.checkout);
  const legacy = legacyLockHeld(ctx, join(ctx.line.checkout, '.git', lib.markName('.lock', true)));
  if (legacy) { log(ctx, `a run of an older runner is in progress (pid ${legacy.pid}); exiting`); return null; }
  if (!DRY) {
    // Taken atomically (wx): two runs started together cannot both hold it (L1).
    try { writeFileSync(file, JSON.stringify({ pid: process.pid, started: now() }), { flag: 'wx' }); return file; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  if (existsSync(file)) {
    let lock;
    try { lock = JSON.parse(readFileSync(file, 'utf8')); } catch { lock = { pid: 0, started: '1970-01-01T00:00:00.000Z' }; }
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    if (lib.lockIsStale(lock, { staleMinutes: ctx.config.limits.lock_stale_minutes, alive })) {
      ctx.lockStale = true;
      notice(ctx, { key: `lock-${ctx.line.name}-${lock.started}`, element: 'runner', reason: `stale lock (pid ${lock.pid}, since ${lock.started})`, command: `check that no runner runs (pgrep -af scripts/runner/run.mjs), then rm ${lib.shellWord(file)}` });
    } else if (!quiet) {
      log(ctx, `a run is in progress (pid ${lock.pid}); exiting`);
    }
    return null;
  }
  return DRY ? file : null;
}

/** The lock says the run is alive: refreshed before each step of --until-idle, so a long run is never stale (L1). */
function refreshLock(file) {
  if (DRY || !file) return;
  let lock = null;
  try { lock = JSON.parse(readFileSync(file, 'utf8')); } catch { /* unreadable: not ours */ }
  if (lock?.pid !== process.pid) throw new Error(`the lock ${file} is no longer this run's (pid ${lock?.pid ?? 'unknown'})`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, started: now() }));
}

// ---- run records, Memory -------------------------------------------------------------------

/** The project's folders, read once from its dna.yaml and memory.yaml. */
const PATHS = { runs: 'docs/runs', memoryYaml: null, dna: {} };
const dna = () => PATHS.dna;

function walkMd(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const kind = lstatSync(path);
    if (kind.isSymbolicLink()) return []; // never followed: a link could loop or leave the checkout (L2)
    return kind.isDirectory() ? walkMd(path) : name.endsWith('.md') ? [path] : [];
  });
}

/** An element's Memory file in the checkout, wherever its type's path template puts it. */
function elementFile(checkout, type, id) {
  return walkMd(join(checkout, lib.memoryDir(PATHS.memoryYaml, type))).find((file) => basename(file) === `${id}.md`) ?? null;
}

/**
 * The ids of the project's directives (`.wingfoil/directives/<kind>/<id>.md` in the checkout, at any depth), or null when the folder is not
 * there (1.2.17): the prompt names a directive only if the project has it.
 */
function projectDirectives(checkout) {
  const dir = join(checkout, '.wingfoil', 'directives');
  return existsSync(dir) ? new Set(walkMd(dir).map((file) => basename(file, '.md'))) : null;
}

/** Every release of the checkout: { id, file (relative), releaseLine, text }. */
function releaseFiles(checkout) {
  const root = lib.memoryDir(PATHS.memoryYaml, 'release');
  return walkMd(join(checkout, root)).map((file) => {
    const text = readFileSync(file, 'utf8');
    const releaseLine = lib.releaseLineId(lib.frontmatterValue(text, 'release-line'), basename(dirname(file)));
    return { id: basename(file, '.md'), file: relative(checkout, file), releaseLine, text };
  });
}

function readRecords(checkout) {
  const dir = join(checkout, PATHS.runs);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .flatMap((f) => lib.parseRunRecords(readFileSync(join(dir, f), 'utf8'), join(dir, f)));
}

/** An element's status, read from its Memory file in the checkout, or null. */
function elementFields(checkout, type, id) {
  const file = elementFile(checkout, type, id);
  if (!file) return {};
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'));
  return fm ? yaml.load(fm[1]) ?? {} : {};
}

/** An element's status and its type's final state, found by id among the Memory types (1.2.5). */
function memoryState(checkout, memoryYaml, id) {
  const type = Object.keys(memoryYaml?.types ?? {}).find((t) => elementFile(checkout, t, id));
  return { type: type ?? null, status: type ? elementFields(checkout, type, id).status ?? null : null, final: type ? lib.finalState(memoryYaml, type) : undefined };
}

function elementStatus(checkout, element) {
  return elementFields(checkout, element.type, element.id).status ?? null;
}

/** The ids in a task's needs whose origin is that task. */
function needsTheTaskRaised(checkout, element) {
  const types = { adr: 'adr', dl: 'decision-log', bug: 'bug', task: 'task' };
  const originOf = (id) => elementFields(checkout, types[id.split('-')[0]] ?? 'task', id).origin ?? null;
  return lib.needsItRaised(elementFields(checkout, element.type, element.id).needs, element.id, originOf);
}

// ---- what settles an element ---------------------------------------------------------------

/**
 * The elements that settle `element`, in the line's checkout: those its `needs` lists and those
 * whose `origin` is it, among tasks, adrs, decision-logs and bugs. Each is { type, id, title,
 * status, decidedAt }; decidedAt (from `memory history`) only for one in a decided state.
 */
function settlingElements(line, memoryYaml, element) {
  const front = (file) => {
    const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'));
    return match ? (yaml.load(match[1]) ?? {}) : {};
  };
  const all = Object.keys(lib.DECIDED_STATES).flatMap((type) => {
    if (!memoryYaml?.types?.[type]?.path) return [];
    return walkMd(join(line.checkout, lib.memoryDir(memoryYaml, type))).map((file) => ({ type, id: basename(file, '.md'), fm: front(file) }));
  });
  const self = all.find((e) => e.type === element.type && e.id === element.id);
  const needs = new Set(Array.isArray(self?.fm.needs) ? self.fm.needs : []);
  return all.filter((e) => e !== self && (needs.has(e.id) || e.fm.origin === element.id)).map((e) => {
    const status = e.fm.status ?? null;
    let move = null;
    if ((lib.DECIDED_STATES[e.type] ?? []).includes(status)) {
      const history = wf(line.checkout, ['memory', 'history', e.id]);
      try { move = lib.reachedBy(JSON.parse(history.stdout.slice(history.stdout.indexOf('{'))).entries, status); } catch { move = null; }
    }
    return { type: e.type, id: e.id, title: e.fm.title ?? e.id, status, decidedAt: move?.timestamp ?? null, reason: move?.reason ?? null };
  });
}

// ---- worktree ------------------------------------------------------------------------------

/**
 * A worktree's dependencies are complete, or are installed again: an install killed halfway leaves
 * no project CLI, and `npx` would then run another WingFoil. The mark is the lockfile's hash.
 */
function ensureDependencies(ctx, path) {
  const lockfile = join(path, 'package-lock.json');
  const hash = existsSync(lockfile) ? createHash('sha256').update(readFileSync(lockfile)).digest('hex') : 'none';
  const mark = join(git(path, ['rev-parse', '--absolute-git-dir']), lib.markName('.dependencies'));
  const complete = existsSync(join(path, 'node_modules/.bin/wingfoil')) && existsSync(mark) && readFileSync(mark, 'utf8') === hash;
  if (complete) return;
  rmSync(mark, { force: true });
  const hosts = ctx.config.integration?.registries ?? ['registry.npmjs.org'];
  // What npm ci reads besides the lock (1.2.1, L-1): a shrinkwrap wins over the lock, and a
  // worktree .npmrc could choose the registry or the git program; link targets are real paths.
  if (existsSync(join(path, 'npm-shrinkwrap.json'))) throw new UnsafeLock(`${path} has an npm-shrinkwrap.json, which npm ci would use in place of package-lock.json: the runner installs from package-lock.json only`);
  const npmrc = existsSync(join(path, '.npmrc')) ? lib.npmrcProblems(readFileSync(join(path, '.npmrc'), 'utf8')) : [];
  if (npmrc.length) throw new UnsafeLock(`${path}/.npmrc is refused: ${npmrc.join(', ')} (allowed keys: ${lib.NPMRC_KEYS.join(', ')})`);
  const lockText = existsSync(lockfile) ? readFileSync(lockfile, 'utf8') : null;
  const foreign = lockText === null ? [] : lib.foreignResolved(lockText, hosts);
  if (foreign.length) throw new UnsafeLock(`package-lock.json in ${path} is refused, outside integration.registries or not pinned: ${foreign.join(', ')}`);
  const root = realpathSync(path);
  for (const link of lockText === null ? [] : lib.lockLinks(lockText)) {
    let real = null;
    try { real = realpathSync(join(path, link)); } catch { /* not there yet: npm creates nothing outside for it */ }
    if (real && real !== root && !real.startsWith(`${root}/`)) throw new UnsafeLock(`package-lock.json in ${path} links ${link}, which is ${real}, outside the worktree`);
  }
  // Install scripts are code from the lockfile's packages: they run only when the project says so.
  const [command, ...rest] = ctx.config.integration?.setup_command ?? ['npm', 'ci', '--silent', ...(ctx.config.integration?.install_scripts ? [] : ['--ignore-scripts'])];
  const ci = sh(command, rest, { cwd: path, env: toolEnv(lib.npmInstallEnv(hosts)) });
  if (ci.status !== 0) throw new Error(`${command} ${rest.join(' ')} in ${path}: ${firstLine(ci)}`);
  if (!existsSync(join(path, 'node_modules/.bin/wingfoil'))) throw new Error(`${path} has no node_modules/.bin/wingfoil after ${command} ${rest.join(' ')}`);
  writeFileSync(plainFile(mark, ctx.line.checkout), hash);
}

/** The folders Memory's element types live in, from the project's memory.yaml ('.' left out). */
function memoryFolders() {
  return [...new Set(Object.keys(PATHS.memoryYaml?.types ?? {}).map((type) => lib.memoryDir(PATHS.memoryYaml, type)))].filter((d) => d && d !== '.');
}

/**
 * What a step left uncommitted (1.2.2): the files `git status` lists in the line's checkout and, when
 * the step had a worktree of its own, in it, each named with where it is.
 */
function uncommittedAfter(ctx, worktree) {
  const places = [[ctx.line.checkout, 'checkout'], ...(worktree && worktree !== ctx.line.checkout ? [[worktree, 'worktree']] : [])];
  // Memory's folders are looked at with the ignored files too (1.2.3, F-11): an ignore rule hides no element.
  const memory = memoryFolders();
  return places.flatMap(([path, label]) => {
    const files = lib.porcelainPaths(sh('git', ['-C', path, 'status', '--porcelain', '--untracked-files=all']).stdout);
    const hidden = memory.length ? lib.porcelainPaths(sh('git', ['-C', path, 'status', '--porcelain', '--untracked-files=all', '--ignored=matching', '--', ...memory]).stdout) : [];
    return [...new Set([...files, ...hidden])].map((file) => `${label}:${file}`);
  });
}

/** The heartbeat of a long command (runWatched): a line every few minutes on the runner's output, until it is stopped. */
const HEARTBEAT = `const [prefix, label, every, limit, parent] = process.argv.slice(1);
const two = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => \`\${d.getFullYear()}-\${two(d.getMonth() + 1)}-\${two(d.getDate())} \${two(d.getHours())}:\${two(d.getMinutes())}:\${two(d.getSeconds())}\`;
const started = Date.now();
setInterval(() => {
  try { process.kill(Number(parent), 0); } catch { process.exit(0); }
  console.log(\`\${stamp()} \${prefix} \${label}: still running, \${Math.round((Date.now() - started) / 60000)} min of at most \${limit}\`);
}, Number(every));`;
const HEARTBEAT_MINUTES = 5;

/** The Claude token file config credentials.claude_token_file names (1.2.26), or null. */
const tokenFileOf = (config) => lib.expandHome(config?.credentials?.claude_token_file) || null;
/** The GitHub token file of the CI checks, credentials.github_token_file (1.2.27), or null. */
const githubTokenFileOf = (config) => lib.expandHome(config?.credentials?.github_token_file) || null;
const GITHUB_TOKEN_TEXT = { what: 'the GitHub token file', renew: 'a fine-grained token with read access to Actions, written there with mode 0600', warn: false };
/** The folders the token file must stay out of: every line's checkout and worktrees, the runner home, the state folder. */
const tokenOutside = (config) => [HOME_REPO, lib.stateDir(process.env), ...Object.values(config?.lines ?? {}).flatMap((e) => [lib.expandHome(e.checkout), lib.expandHome(e.worktrees)])];
/** The token's checks (lib.tokenFileProblems), on the file's lstat: never its content. */
function tokenFileCheck(config, file = tokenFileOf(config), text = {}) {
  let stat = null;
  try { stat = lstatSync(file); } catch { /* missing */ }
  return { file, ...lib.tokenFileProblems({ file, stat, uid: process.getuid?.(), inside: tokenOutside(config), ...text }) };
}
/** The GitHub token of the CI checks (1.2.27), read only when one waits and never logged; or the first problem of its file. */
function readGithubToken(config) {
  const file = githubTokenFileOf(config);
  if (!file) return { error: 'no GitHub token: set credentials.github_token_file in config/runner.local.yaml' };
  const check = tokenFileCheck(config, file, GITHUB_TOKEN_TEXT);
  if (check.problems.length) return { error: check.problems[0] };
  try { return { token: readFileSync(file, 'utf8').trim() || null, error: null }; } catch { return { error: `the GitHub token file ${file} cannot be read` }; }
}
/** The token for a claude launch (1.2.26), read only here and never logged; or the first problem of its file. */
function readClaudeToken(config) {
  const check = tokenFileCheck(config);
  if (check.problems.length) return { error: check.problems[0] };
  try { return { token: readFileSync(check.file, 'utf8').trim() || null, error: null }; } catch { return { error: `the Claude token file ${check.file} cannot be read` }; }
}

/**
 * A long command the runner waits for (1.2.25, the approver: while a full suite ran, the log said nothing for 40 minutes):
 * a line when it starts, its output in a file of the line's journal folder to follow with tail -f, a line every
 * HEARTBEAT_MINUTES while it runs, and the caller's line at its end. The output is read back from the file.
 */
function runWatched(ctx, label, argv, { cwd, env, timeoutMs }) {
  const dir = join(lib.journalDir({ project: PROJECT, line: ctx.line.name }), 'live');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${label.replace(/[^\w.@-]+/g, '_')}.log`);
  rmSync(file, { force: true }); // never through a link left in its place
  const fd = openSync(file, 'wx', 0o600);
  const limit = `${Math.round(timeoutMs / 60000)} min`;
  log(ctx, `${label}: started, at most ${limit}; its output: tail -f ${file}`);
  const beat = spawn(process.execPath, ['-e', HEARTBEAT, `[${ctx.project} ${ctx.line.name}]`, label, String(HEARTBEAT_MINUTES * 60000), limit, String(process.pid)], { stdio: ['ignore', 'inherit', 'ignore'] });
  beat.unref();
  const started = Date.now();
  let run;
  try { run = spawnSync(argv[0], argv.slice(1), { cwd, env, timeout: timeoutMs, stdio: ['ignore', fd, fd] }); } finally { try { beat.kill(); } catch { /* already gone */ } closeSync(fd); }
  const output = readFileSync(file, 'utf8');
  if (JOURNAL) JOURNAL.commands.push(lib.journalCommand({ command: argv[0], args: argv.slice(1), cwd, status: run.status, signal: run.signal, ms: Date.now() - started, stdout: output, stderr: '' }));
  return { status: run.status, signal: run.signal, error: run.error, output, ms: Date.now() - started };
}

/** The live checks of a step, run by the runner outside any agent's sandbox, before the launch. */
/** A GitHub API read (1.2.27) with curl: the token goes in a header on curl's stdin, never in its arguments or the journal. */
function githubGet(token, path) {
  const run = spawnSync('curl', ['-sS', '--max-time', '30', '-H', '@-', '-H', 'Accept: application/vnd.github+json', '-H', 'X-GitHub-Api-Version: 2022-11-28', '-A', 'wingfoil-runner', '-w', '\n%{http_code}', `https://api.github.com${path}`], { input: `Authorization: Bearer ${token}\n`, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error || run.status !== 0) return { error: `the GitHub API cannot be reached (${run.error?.code ?? `curl exit ${run.status}`}: ${String(run.stderr ?? '').trim().split('\n')[0]})` };
  const at = run.stdout.lastIndexOf('\n');
  const code = Number(run.stdout.slice(at + 1));
  let value = null;
  try { value = JSON.parse(run.stdout.slice(0, at)); } catch { /* not JSON */ }
  if (code !== 200) return { error: `the GitHub API answered ${code} for ${path.split('?')[0]}${value?.message ? `: ${value.message}` : ''}` };
  return { value };
}

/**
 * The project's CI on a commit (1.2.27, lib.ciVerdict): the commit pushed to the runner's ref for the element, then its
 * GitHub Actions runs read until they end, at most the setting's minutes. A fault of the machine or of the setting (no
 * token, no GitHub origin, a push or an API that fails, no run, a CI still running) is an environment fault: the line
 * halts; a red CI fails the check like any check, its runs and failed jobs as its output.
 */
function waitForCi(ctx, { cwd, element, ci, label }) {
  const fault = (why) => ({ ok: false, environment: true, why: `environment: ${why}`, output: '' });
  const settings = lib.ciSettings(ci, ctx.config.limits.step_timeout_minutes);
  const sha = sh('git', ['-C', cwd, 'rev-parse', 'HEAD']).stdout.trim();
  if (!sha) return fault(`${label}: no commit in ${cwd}`);
  const url = sh('git', ['-C', ctx.line.checkout, 'remote', 'get-url', 'origin']).stdout.trim();
  const repo = lib.githubRepo(url);
  if (!repo) return fault(`${label}: origin is not a GitHub repository, and the runner reads the CI from GitHub Actions only`);
  const token = readGithubToken(ctx.config);
  if (token.error || !token.token) return fault(`${label}: ${token.error ?? 'the GitHub token file is empty'}`);
  // With push off the runner pushes nothing unless the project let it (1.2.29, config ci_push.allowed).
  if (!lib.ciPushAllowed(ctx.config)) return fault(`${label}: the CI needs the commit on origin and push is off; set ci_push.allowed: true to let the runner push its CI ref, or take ci: away`);
  const ref = lib.ciRefFor(ctx.config, ctx.line.name, element.id, sh('git', ['-C', cwd, 'symbolic-ref', '-q', '--short', 'HEAD']).stdout.trim() || null);
  if (DRY) return { ok: true, why: '', output: '' };
  // The commit on origin, on the runner's own ref (the approver's choice, ci_push.ref from 1.2.29).
  const pushed = netSh(['-C', cwd, 'push', '-q', '--force', url, `${sha}:refs/heads/${ref}`], { env: identityEnv(ctx.lineIdentity) });
  if (pushed.status !== 0) return fault(`${label}: the push of ${sha.slice(0, 8)} to ${ref} failed: ${firstLine(pushed)}`);
  log(ctx, `${label}: ${sha.slice(0, 8)} pushed to ${ref}, waiting for its CI (at most ${Math.round(settings.timeoutMs / 60000)} min)`);
  const started = Date.now();
  let lastSaid = started;
  for (;;) {
    const read = githubGet(token.token, `/repos/${repo.owner}/${repo.repo}/actions/runs?head_sha=${sha}&per_page=100`);
    if (read.error) return fault(`${label}: ${read.error}`);
    const verdict = lib.ciVerdict({ runs: read.value?.workflow_runs ?? [], sha, workflows: settings.workflows, waitedMs: Date.now() - started, startMs: settings.startMs, timeoutMs: settings.timeoutMs });
    if (verdict.state === 'pending') {
      if (Date.now() - lastSaid >= HEARTBEAT_MINUTES * 60000) { lastSaid = Date.now(); log(ctx, `${label}: the CI of ${sha.slice(0, 8)} still runs, ${Math.round((Date.now() - started) / 60000)} min${verdict.output ? ` (${verdict.output.split('\n').join('; ')})` : ''}`); }
      sleepSync(lib.CI_DEFAULTS.poll_seconds * 1000);
      continue;
    }
    const minutes = Math.round((Date.now() - started) / 60000);
    log(ctx, `${label}: the CI of ${sha.slice(0, 8)} ${verdict.state === 'pass' ? 'passed' : verdict.state} after ${minutes} min`);
    if (verdict.state === 'pass') return { ok: true, why: '', output: verdict.output };
    if (verdict.state !== 'fail') return { ok: false, environment: true, why: verdict.why, output: verdict.output };
    // The failed jobs of each red run, for the step that resumes after it.
    const jobs = (read.value?.workflow_runs ?? []).filter((r) => r.head_sha === sha && verdict.why.includes(`${r.name} `)).map((r) => {
      const j = githubGet(token.token, `/repos/${repo.owner}/${repo.repo}/actions/runs/${r.id}/jobs?per_page=100`);
      return j.error ? '' : lib.ciFailedJobs(j.value?.jobs ?? []);
    }).filter(Boolean);
    return { ok: false, why: verdict.why, output: [verdict.output, ...jobs].join('\n') };
  }
}
/** The runner's CI ref of an element, deleted on origin once the element is integrated (1.2.27); quietly, it may be absent. */
function dropCiRef(ctx, element) {
  if (DRY || !lib.usesCi(ctx.config, homeBindings())) return;
  const url = sh('git', ['-C', ctx.line.checkout, 'remote', 'get-url', 'origin']).stdout.trim();
  if (!lib.githubRepo(url)) return;
  // Only the runner's own ref is deleted: a ref with the task's branch in it is the project's (1.2.29).
  if (String(ctx.config.ci_push?.ref ?? '').includes('{branch}')) return;
  const ref = lib.ciRefFor(ctx.config, ctx.line.name, element.id);
  const gone = netSh(['-C', ctx.line.checkout, 'push', '-q', url, `:refs/heads/${ref}`], { env: identityEnv(ctx.lineIdentity) });
  if (gone.status === 0) log(ctx, `${ref} deleted on origin: ${element.id} is integrated`);
}

function runLiveChecks(ctx, step, cwd) {
  return (ctx.config.live_checks ?? []).filter((check) => lib.stepMatches(check.steps, step)).map((check) => {
    // A live check on the CI of the step's head (1.2.27): its runs' list as the tail the step is told.
    if (check.ci) {
      const t = Date.now();
      const waited = waitForCi(ctx, { cwd, element: lib.stepElement(step), ci: check.ci, label: `live check ${check.name}` });
      const tail = [waited.why, waited.output].filter(Boolean).join('\n').split('\n').slice(-20).join('\n');
      return { name: check.name, ok: waited.ok, status: waited.ok ? 0 : 1, tail, ms: Date.now() - t, ...(!waited.ok && waited.environment ? { environment: waited.why } : {}) };
    }
    // A fault of the machine, as for a bound check (1.2.28, a project's report): exit 75 or an `environment:` line; a
    // time limit or a signal too (1.2.29). It is tried again after a wait when limits.environment_retries says so.
    const retry = lib.environmentRetry(ctx.config.limits);
    let run;
    let environment;
    let ms = 0;
    for (let attempt = 0; ; attempt += 1) {
      run = runWatched(ctx, `live check ${check.name}`, check.run, { cwd, env: toolEnv(check.env ?? {}), timeoutMs: lib.checkTimeoutMinutes(ctx.config.limits) * 60000 });
      ms += run.ms; // in the record's notes (1.2.15): a 15-minute suite before a 48-second review shows
      environment = run.status === 0 ? null : lib.environmentFault({ status: run.status, signal: run.signal, error: run.error, stdout: run.output });
      if (!environment || attempt >= retry.tries) break;
      log(ctx, `live check ${check.name}: ${environment}; tried again in ${Math.round(retry.ms / 60000)} min (${attempt + 1} of ${retry.tries})`);
      sleepSync(retry.ms);
    }
    const tail = run.output.trim().split('\n').slice(-20).join('\n');
    log(ctx, `live check ${check.name}: ${run.status === 0 ? 'passed' : `failed (${run.status === null ? `stopped${run.signal ? ` by ${run.signal}` : ''}` : `exit ${run.status}`})${environment ? ', a fault of the machine' : ''}`} in ${Math.round(ms / 1000)}s`);
    return { name: check.name, ok: run.status === 0, status: run.status, tail, ms, ...(environment ? { environment } : {}) };
  });
}

/** A file in the line's journal (1.2.10): private, never through a link (lib.writeRecordFile). */
function journalWrite(ctx, rel, text) {
  const file = join(lib.journalDir({ project: PROJECT, line: ctx.line.name }), rel);
  lib.writeRecordFile(dirname(file), basename(file), text);
}
/** What one launch was, for studying how agents run (1.2.10): its harness, context, model, use, tools, outcome. */
function journalStep(ctx, f) {
  const day = lib.journalDay();
  const dir = `${day}/step-${String(f.record.id).replace(/[^\w.@-]+/g, '_')}`;
  const sha = (file) => { try { const st = lstatSync(file); return st.isFile() ? { size: st.size, sha256: createHash('sha256').update(readFileSync(file)).digest('hex') } : null; } catch { return null; } };
  const context = Object.fromEntries(lib.CONTEXT_FILES.map((name) => [name, sha(join(f.worktree.path, name))]).filter(([, v]) => v));
  const userContext = sha(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'CLAUDE.md'));
  const stream = lib.streamSummary(f.launch.stdout);
  const full = ctx.journal.stream === 'full';
  // A failed check keeps its reason and, in a file beside run.json, the tail of its output (1.2.25), whatever journal.stream says.
  const checkFile = (c, kind) => `check-${kind}-${String(c.token).replace(/[^\w.@-]+/g, '_')}.txt`;
  const checkEntry = (c, kind) => ({ token: c.token, ok: c.ok, ...(c.why ? { why: c.why } : {}), ...(c.output ? { output: checkFile(c, kind) } : {}) });
  const run = {
    run: f.record.id, line: ctx.line.name, at: now(), giro: JOURNAL?.name ?? null,
    step: { workflow: f.step.workflow, instance: f.step.instance, key: f.step.key, phase: f.step.phase, role: f.step.role, mode: f.step.mode ?? 'fresh', request: f.request ? { index: f.request.index, count: f.request.count, set: f.request.set } : null },
    element: { ref: f.element.ref, status_before: f.statusBefore ?? null, status_after: elementStatus(ctx.line.checkout, f.element) ?? null },
    harness: { agent: f.agent, adapter: f.scripted ? 'script' : f.adapter, command: f.scripted ? null : f.manifest.command, argv: f.scripted ? [] : f.argv, manifest: f.manifestText, permissions: { fragment: f.fragment ?? null, runner: f.denies }, mcp_config: f.mcpConfigText, env_names: f.envNames, timeout_minutes: f.minutes, versions: { agent_cli: f.version || null, wingfoil: f.record.wingfoil, runner: versionLine(), node: process.version } },
    context: { worktree: f.worktree.path, branch: f.worktree.branch, state_ref: f.record.state_ref, files: context, user_claude_md: userContext, prompt_chars: f.prompt.length, session: f.session ?? null, resumed: f.step.mode === 'resume' },
    // A script step launches no model: no expected one either (1.2.12, the journal showed the adapter's).
    model: { expected: f.scripted ? null : f.expected, reported: f.out.model, all: stream.models },
    use: { tokens: f.out.tokens, cost_usd: stream.cost_usd, turns: stream.turns, duration_ms: f.record.duration_ms, awake_ms: f.awakeMs ?? null, ...lib.suspendedMark(f.record.duration_ms, f.awakeMs), duration_api_ms: stream.duration_api_ms },
    stream: { format: stream.format, events: stream.events, init: stream.init, tools: stream.tools, mcp: stream.mcp, commands: stream.commands, denials: stream.denials, errors: stream.errors },
    outcome: { exit: f.record.exit_status, result: f.record.result, reason: lib.parseNotes(f.record.notes).reason ?? null, usage_limit: /limit=1/.test(f.record.notes ?? ''), pre: (f.pre ?? []).map((c) => checkEntry(c, 'pre')), post: (f.checks ?? []).map((c) => checkEntry(c, 'post')), live: (f.liveResults ?? []).map((c) => ({ name: c.name, ok: c.ok })), notes: f.record.notes },
  };
  journalWrite(ctx, `${dir}/run.json`, `${JSON.stringify(run, null, 2)}\n`);
  for (const [kind, list] of [['pre', f.pre], ['post', f.checks]]) for (const c of list ?? []) if (c.output) journalWrite(ctx, `${dir}/${checkFile(c, kind)}`, `${c.output}\n`);
  if (!full) return;
  journalWrite(ctx, `${dir}/prompt.md`, f.prompt);
  journalWrite(ctx, `${dir}/stream.jsonl`, String(f.launch.stdout ?? ''));
  journalWrite(ctx, `${dir}/stderr.txt`, String(f.launch.stderr ?? ''));
  if (f.scripted) return;
  for (const file of lib.transcriptCandidates({ command: f.manifest.command, session: f.session })) {
    try {
      const st = lstatSync(file);
      if (!st.isFile() || st.size > 64 * 1024 * 1024) continue;
      journalWrite(ctx, `${dir}/transcript.jsonl`, readFileSync(file, 'utf8'));
      break;
    } catch { /* not this one */ }
  }
}
/**
 * The post checks a resumed check-failed run failed, with the tail of their output from its step folder in the journal
 * (1.2.25): the next prompt carries it. A day already compressed leaves the tokens only, from the record's notes.
 */
function resumedCheckFailures(ctx, record) {
  if (record?.result !== 'check-failed') return [];
  const root = lib.journalDir({ project: PROJECT, line: ctx.line.name });
  const folder = `step-${String(record.id).replace(/[^\w.@-]+/g, '_')}`;
  const files = {};
  let days = [];
  try { days = readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse(); } catch { /* no journal yet */ }
  for (const day of days) {
    const dir = join(root, day, folder);
    try { if (!lstatSync(dir).isDirectory()) continue; } catch { continue; }
    for (const name of readdirSync(dir).filter((n) => n.startsWith('check-post-'))) {
      try { const st = lstatSync(join(dir, name)); if (st.isFile() && st.size <= 1024 * 1024) files[name] = readFileSync(join(dir, name), 'utf8'); } catch { /* gone */ }
    }
    break;
  }
  return lib.resumedCheckOutput(record.id, lib.parseNotes(record.notes).checks, files);
}

/** The journal's days past the window, each compressed into archive/<day>.tar.gz; nothing is deleted unless its archive reads back (1.2.10). */
function compressJournal(ctx) {
  const root = lib.journalDir({ project: PROJECT, line: ctx.line.name });
  let names;
  try { names = readdirSync(root); } catch { return; }
  for (const day of lib.daysToCompress(names, lib.journalDay(), ctx.journal.compressDays)) {
    mkdirSync(join(root, 'archive'), { recursive: true, mode: 0o700 });
    let target = join(root, 'archive', `${day}.tar.gz`);
    for (let n = 2; existsSync(target); n += 1) target = join(root, 'archive', `${day}-${n}.tar.gz`);
    const made = spawnSync('tar', ['-czf', target, '-C', root, day], { encoding: 'utf8' });
    const reads = made.status === 0 && spawnSync('tar', ['-tzf', target], { encoding: 'utf8' }).status === 0;
    if (reads) { chmodSync(target, 0o600); rmSync(join(root, day), { recursive: true, force: true }); } else rmSync(target, { force: true });
  }
}
/** The run's own page in the journal (1.2.10): what it did and decided, and every command it ran. */
function journalRun(ctx, exit) {
  if (!JOURNAL) return;
  // A run that only waited, as the one before it did, leaves no page: the loop's file has the wait.
  if (!ctx.acted && !JOURNAL.events.length && [0, 10].includes(exit)) return;
  const body = { line: ctx.line.name, started: JOURNAL.started, at: now(), args: process.argv.slice(2), exit, launched: ctx.lastLaunch ?? null, wait: waitOf(ctx), retry_at: ctx.retryAt ?? null, classes: [...(ctx.classes?.values() ?? [])], events: JOURNAL.events, log: JOURNAL.log, commands: JOURNAL.commands };
  try { journalWrite(ctx, `${JOURNAL.name}.json`, `${JSON.stringify(body, null, 2)}\n`); } catch (error) { console.error(`runner: journal: ${error.message}`); }
}

/** The project's last agent launch, any line (1.2.10): beside the ledger, outside every repository. */
const launchFile = () => join(dirname(lib.ledgerFile(PROJECT)), 'last-launch.json');
function lastLaunchOf(ctx, lineName) {
  try {
    const last = JSON.parse(readFileSync(launchFile(), 'utf8'));
    return last.line === lineName ? 0 : Number(last.at) || 0; // a line's own launches are not spaced
  } catch { return 0; }
}
function markLaunch(ctx) {
  try {
    mkdirSync(dirname(launchFile()), { recursive: true, mode: 0o700 });
    writeFileSync(launchFile(), JSON.stringify({ line: ctx.line.name, at: Date.now() }), { mode: 0o600 });
  } catch { /* the spacing is a courtesy: a launch never fails on it */ }
}

/** Where an agent's usage-limit hold is kept, per CLI. */
const limitFile = (ctx, command, legacy = false) => join(ctx.line.checkout, '.git', lib.markName(`.limit-${command}`, legacy));
/** The hold in force: the runner's own file, or one an older runner left under the old name. */
function limitHeld(ctx, command) {
  const read = (file) => { try { return Number(readFileSync(file, 'utf8')) || 0; } catch { return 0; } };
  return Math.max(read(limitFile(ctx, command)), read(limitFile(ctx, command, true)));
}

function worktreeFor(ctx, element) {
  if (!(ctx.config.worktree_types ?? ['task', 'bug']).includes(element.type)) return { path: ctx.line.checkout, branch: ctx.line.branch };
  const path = join(ctx.line.worktrees, element.id);
  const prefix = ctx.line.name === 'trunk' ? ctx.line.agent : ctx.line.name;
  const branch = lib.taskBranch(ctx.set.taskBranch, { owner: prefix, id: element.id });
  if (DRY) return { path, branch };
  if (existsSync(path)) {
    guardWorktree(ctx, path); // before any git there: the agent may have repointed its git folder (B)
    // A run killed halfway leaves its edits here: they are kept aside, never inherited by the next step.
    if (sh('git', ['-C', path, 'status', '--porcelain']).stdout.trim()) {
      git(path, ['stash', 'push', '-u', '-q', '-m', `${lib.MARK} interrupted ${now()}`], identityEnv(ctx.lineIdentity));
      log(ctx, `${lib.elementLabel(element.ref)}: uncommitted work of an interrupted run kept in the stash of ${path}`);
    }
    ensureDependencies(ctx, path);
    guardAfterAgentCode(ctx, path);
    return { path, branch };
  }
  mkdirSync(ctx.line.worktrees, { recursive: true });
  const exists = sh('git', ['-C', ctx.line.checkout, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0;
  git(ctx.line.checkout, ['worktree', 'add', '-q', ...(exists ? [path, branch] : ['-b', branch, path, ctx.line.branch])]);
  ensureDependencies(ctx, path);
  guardAfterAgentCode(ctx, path);
  return { path, branch };
}

// ---- checks --------------------------------------------------------------------------------

/** The check bindings of the runner's home (.wingfoil/workflows/bindings.yaml): token → { run, severity }. */
function homeBindings() {
  const file = join(HOME_REPO, '.wingfoil/workflows/bindings.yaml');
  return existsSync(file) ? (yaml.load(readFileSync(file, 'utf8'))?.checks ?? {}) : {};
}

/** The phase names of a workflow, in order, from the line's checkout (1.2.6: what "later" means). */
function phaseNames(line, workflow) {
  const file = ['custom', 'built-in'].map((kind) => join(line.checkout, '.wingfoil/workflows', kind, `${workflow}.yaml`)).find(existsSync);
  if (!file) return [];
  try { return (yaml.load(readFileSync(file, 'utf8')).phases ?? []).map((p) => p.name); } catch { return []; }
}

/**
 * An optional step whose bound pre checks fail is skipped for its element (1.2.6, WingFoil v1.0's
 * semantics, P4.12): a signed `skip` entry with the tokens and what they said, a log line, and the
 * next step of the element is chosen. A step with an unbound pre token, or no pre check, is never
 * skipped. Its pre checks run again only once the element ran a step since its last skip.
 */
function skipOptional(ctx, step, element, records) {
  const pre = step.checks?.pre ?? [];
  if (!pre.length) return false;
  const bindings = homeBindings();
  if (pre.some((c) => !bindings[c.token]?.run)) return false;
  const lastRun = Math.max(0, ...records.filter((r) => r.element === element.ref).map((r) => Date.parse(lib.parseNotes(r.notes).at ?? '') || 0));
  const earlier = lib.skipsOf(readLedger(), ctx.line.name, element.ref).find((k) => k.step === step.key && k.instance === step.instance && Date.parse(k.at) > lastRun);
  if (earlier) { waitLine(ctx, `${S(step.key)} skipped for ${lib.elementLabel(element.ref)}: pre ${(earlier.tokens ?? []).join(', ')} failed`); return true; }
  const checks = runChecks(ctx, pre, ctx.line.checkout, element);
  guardAfterAgentCode(ctx, ctx.line.checkout);
  const failed = checks.filter((c) => !c.ok);
  if (!failed.length) return false;
  // A fault of the machine says nothing about the element (1.2.26): never a skip; the launch's pre checks hold the step.
  if (failed.some((c) => c.environment)) return false;
  const why = failed.map((c) => `${c.token}: ${c.why}`).join('; ').slice(0, 300);
  log(ctx, `${S(step.key)} skipped for ${lib.elementLabel(element.ref)}: pre ${failed.map((c) => c.token).join(', ')} failed — ${why}`);
  if (!DRY) appendLedger({ kind: 'skip', line: ctx.line.name, element: element.ref, instance: step.instance, step: step.key, phase: step.phase, tokens: failed.map((c) => c.token), why });
  ctx.acted = true;
  return true;
}

/** A workflow's phases in a checkout (custom first, then built-in), or null. */
function workflowPhases(checkout, name) {
  const file = ['custom', 'built-in'].map((kind) => join(checkout, '.wingfoil/workflows', kind, `${name}.yaml`)).find(existsSync);
  try { return file ? yaml.load(readFileSync(file, 'utf8'))?.phases ?? null : null; } catch { return null; }
}

/** Red's bound post checks, from the step's own workflow and the home's bindings (a red amendment). */
function redChecks(line, workflow) {
  const file = ['custom', 'built-in'].map((kind) => join(line.checkout, '.wingfoil/workflows', kind, `${workflow}.yaml`)).find(existsSync);
  const red = (yaml.load(readFileSync(file, 'utf8')).phases ?? []).find((p) => p.name === 'red');
  return { checks: red?.checks?.post ?? [], bindings: homeBindings() };
}

/**
 * The bound checks of a step, run in the element's worktree (cwd) but from the line's checkout: a
 * check script is governance, so the copy a task branch carries (older, or changed by the task)
 * is never the one run (lib.checkArgv); lib.checkEnv tells it where Memory and the run records are.
 */
function runChecks(ctx, checks, cwd, element, launch = {}, { answer = null, confirmed = [], unchecked = false } = {}) {
  const done = [];
  const bindings = homeBindings();
  for (const check of checks) {
    // The binding and its script come from the runner's home, whatever the checkout's say (H2).
    const binding = bindings[check.token];
    // A manual check (1.2.19): confirmed by the approver before the launch, or by the agent in its answer (null before
    // the launch: it is read after, among the post checks).
    if (lib.checkBindingKind(binding) === 'manual') {
      if (confirmed.includes(check.token)) { done.push({ token: check.token, ok: true, manual: 'confirmed', why: '' }); continue; }
      if (unchecked) { done.push({ token: check.token, ok: true, manual: 'unchecked', why: '' }); continue; } // a scripted step: no agent to confirm it
      const ok = answer === null || lib.manualAttested(answer, check.token);
      done.push({ token: check.token, ok, manual: 'attested', why: ok ? '' : `manual check not confirmed: the answer has no line "Manual check ${check.token}: …"` });
      continue;
    }
    // A check on the project's CI (1.2.27, bindings.yaml ci:): the CI of the commit the check would have run on.
    if (lib.checkBindingKind(binding) === 'ci') {
      const waited = waitForCi(ctx, { cwd, element, ci: binding.ci, label: `check ${check.token}` });
      const ok = waited.ok || (binding.severity === 'warn' && !waited.environment);
      done.push({ token: check.token, ok, why: waited.ok ? '' : waited.why, ...(waited.environment && !waited.ok ? { environment: true } : {}), ...(waited.ok ? {} : { output: [waited.why, waited.output].filter(Boolean).join('\n') }) });
      continue;
    }
    const bound = binding?.run;
    if (!bound) { done.push({ token: check.token, ok: false, why: check.binding?.argv ? 'not bound in the runner home' : 'not bound' }); continue; }
    const env = toolEnv({ ...lib.checkEnv({ line: ctx.line, element, skipped: lib.skipsOf(readLedger(), ctx.line.name, element.ref), ...launch }), ...lib.withAliases({ RUNS: PATHS.runs, CLI: JSON.stringify(CLI), ROLE: launch.role || null }) });
    const argv = lib.checkArgv(bound, HOME_REPO, (p) => existsSync(p));
    // A time limit for a bound check (1.2.29): limits.check_timeout_minutes, else the step's.
    const run = sh(argv[0], argv.slice(1), { cwd, env, timeout: lib.checkTimeoutMinutes(ctx.config.limits) * 60000 });
    const ok = run.status === 0 || binding.severity === 'warn';
    const environment = ok ? null : lib.environmentFault(run); // a fault of the machine (1.2.26): the line halts
    done.push({ token: check.token, ok, why: run.status === 0 ? '' : environment ?? lib.checkReason(run) ?? firstLine(run), ...(environment ? { environment: true } : {}), ...(run.status === 0 ? {} : { output: lib.checkOutputTail(run) }) });
  }
  return done;
}

// ---- the lines' releases, brought level on the trunk ------------------------------------------

/**
 * A line's release is created on the trunk (scope) and advances on its line only. Before every run
 * the trunk reads, from each line's branch, the state of each release of that line's release-line,
 * and brings the trunk's copy level with `memory submit` (the CLI: directive cli-only-writes), as
 * the line's agent. Its steps stay skipped on the trunk (lib.ownsStep); the trunk's delivery then
 * completes once the lines' releases are released. Needs the lines' branches: lineBranches.
 */
function catchUpLineReleases(ctx) {
  const { line, config } = ctx;
  const memory = yaml.load(readFileSync(join(line.checkout, '.wingfoil/memory.yaml'), 'utf8'));
  const sequence = memory.types?.release?.states?.sequence ?? [];
  for (const [name, entry] of Object.entries(config.lines)) {
    if (name === 'trunk') continue;
    const other = lib.lineConfig(config, name);
    const rl = lib.releaseLineOf(other);
    const ref = `refs/remotes/${name}/${entry.branch}`;
    if (sh('git', ['-C', line.checkout, 'rev-parse', '--verify', '--quiet', ref]).status !== 0) continue;
    for (const release of releaseFiles(line.checkout).filter((r) => r.releaseLine === rl)) {
      const { id } = release;
      const there = sh('git', ['-C', line.checkout, 'show', `${ref}:${release.file}`]);
      if (there.status !== 0) continue;
      const lineStatus = lib.statusOf(there.stdout);
      const trunkStatus = lib.statusOf(release.text);
      const steps = lib.catchUpSteps(sequence, trunkStatus, lineStatus);
      const key = `behind-${name}-${id}`;
      if (lib.isBehind(sequence, trunkStatus, lineStatus)) {
        // The catch-up only moves forward: a reject on the line (release-submit) leaves the trunk
        // ahead until the line passes it again; the approver is told, nothing is moved back.
        notice(ctx, { key, element: `release:${id}`, reason: `${id} is ${trunkStatus} on the trunk but ${lineStatus} on ${name} (a reject on the line); the trunk catches up again once the line passes ${trunkStatus}`, command: `nothing to do: the notice closes once ${name} brings ${id} back to ${trunkStatus}` });
        continue;
      }
      closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), key), `the trunk is level with ${name}`);
      if (steps === 0) continue;
      log(ctx, `${lib.elementLabel(id)}: ${trunkStatus} on the trunk, ${lineStatus} on ${name}: ${steps} submit(s)`);
      if (DRY) continue;
      const env = identityEnv({ name: other.agent, email: ctx.agentEmail(other.agent) });
      for (let i = 0; i < steps; i += 1) {
        const run = runnerCli(ctx, line.checkout, ['memory', 'submit', id], env);
        if (run.status !== 0) throw new Error(`memory submit ${id} (catching up with ${name}): ${firstLine(run)}`);
      }
    }
  }
}

// ---- a line opens its next release ------------------------------------------------------------

/**
 * On a line: when none of its releases is in development, the next planned one moves to
 * in-development (`memory submit`, the CLI: directive cli-only-writes), as the line's agent; the
 * trunk then catches up (catchUpLineReleases). A workflow phase cannot do it: a phase iterating
 * over line releases pulls every one of them, planned ones included, into delivery.
 */
function openNextLineRelease(ctx) {
  const { line } = ctx;
  const releases = releaseFiles(line.checkout).filter((r) => r.releaseLine === lib.releaseLineOf(line))
    .map((r) => ({ id: r.id, status: lib.statusOf(r.text), scope: lib.scopeOf(r.text) }));
  if (!releases.length) return;
  const id = lib.nextLineRelease(releases);
  if (!id) return;
  // The release before it closes its flow first: what its retrospective decides reaches the next one.
  const status = wingfoil(line.checkout, ['workflow', 'status'], identityEnv(ctx.lineIdentity));
  if (!status.value) throw new Error(`workflow status: ${firstLine(status)}`);
  const owner = ownership(ctx, status.value);
  const owned = lib.frontier(status.value).steps.filter((s) => lib.ownsStep(s, { line, lifeCycle: ctx.config.life_cycle ?? 'sw-life-cycle', releaseWorkflows: ctx.config.release_workflows ?? ['release-flow'], releaseLineOfRelease: owner.releaseLineOfRelease, releaseStatusOf: owner.releaseStatusOf, startedHere: owner.startedHere(s.instance) }));
  const open = lib.releaseFlowSteps(owned, releases);
  if (open.length) { waitLine(ctx, `${id} waits for ${open.join(', ')}`); return; }
  log(ctx, `opening ${id}: no release of ${lib.releaseLineOf(line)} is in development`);
  if (DRY) return;
  const run = runnerCli(ctx, line.checkout, ['memory', 'submit', id], identityEnv(ctx.lineIdentity));
  if (run.status !== 0) throw new Error(`memory submit ${id} (the line's next release): ${firstLine(run)}`);
}

// ---- which steps are this line's --------------------------------------------------------------

/**
 * Where each open instance was started, and the release-line of each release. On the trunk an
 * instance is its own when its start commit is on main's first-parent history (a plan merged from
 * a line by a convergence is not); on a line, when its start commit is not in main's history (the
 * plans inherited from the trunk are).
 */
function ownership(ctx, status) {
  const { line } = ctx;
  const starts = new Map((status.open ?? []).map((o) => [o.instance.id, o.instance.startCommit]));
  const workflows = new Map((status.open ?? []).map((o) => [o.instance.id, o.instance.workflow]));
  let firstParent = null;
  const mainRef = ['refs/remotes/origin/main', 'refs/heads/main'].find((r) => sh('git', ['-C', line.checkout, 'rev-parse', '--verify', '--quiet', r]).status === 0);
  const originRef = line.name === 'trunk' ? [`refs/remotes/origin/${line.branch}`].find((r) => sh('git', ['-C', line.checkout, 'rev-parse', '--verify', '--quiet', r]).status === 0) : undefined;
  const startedHere = (id) => {
    const commit = starts.get(id);
    if (!commit) return false;
    if (line.name === 'trunk') {
      // 1.2.22: also the first parent of origin/<branch>. With push off the runner merges origin into the checkout with
      // the line as first parent, so a run started on origin (the main session's) came in by the second parent and no
      // line owned it. The other lines take only starts that are not on main, so no run gets two owners.
      firstParent ??= lib.trunkStarts(git(line.checkout, ['rev-list', '--first-parent', 'HEAD']), originRef ? git(line.checkout, ['rev-list', '--first-parent', originRef]) : '');
      return firstParent.has(commit);
    }
    if (!mainRef) return true;
    return sh('git', ['-C', line.checkout, 'merge-base', '--is-ancestor', commit, mainRef]).status !== 0;
  };
  const releases = releaseFiles(line.checkout);
  const lines = new Map(releases.map((r) => [r.id, r.releaseLine]));
  const statuses = new Map(releases.map((r) => [r.id, lib.statusOf(r.text)]));
  return { startedHere, startOf: (id) => starts.get(id), releaseLineOfRelease: (id) => lines.get(id) ?? null, releaseStatusOf: (id) => statuses.get(id) ?? null, workflowOf: (id) => workflows.get(id) };
}

// ---- workflows the runner starts -----------------------------------------------------------

function startDue(ctx, week) {
  const { line, config } = ctx;
  const env = identityEnv(ctx.lineIdentity);
  for (const main of lib.weeklyMains(config, line)) {
    const plan = lib.weeklyPlanId(main, line.name, week);
    if (existsSync(join(line.checkout, lib.memoryDir(PATHS.memoryYaml, 'plan'), `${plan}.md`))) continue;
    log(ctx, `starting ${main} for ${week}`);
    if (DRY) continue;
    const run = wingfoil(line.checkout, ['workflow', 'start', main, '--title', `${main} — ${line.name} ${week}`, '--set', `phase=${line.name}-${week.toLowerCase()}`], env);
    if (run.status !== 0) throw new Error(`workflow start ${main}: ${firstLine(run)}`);
  }
  // On a line: `adapt` once for every release sync merged into it (docs/pack-deviations.md D5).
  const adapt = config.adapt_workflow ?? 'adapt';
  if (line.name !== 'trunk' && adapt) {
    const trailers = git(line.checkout, ['log', lib.syncTrailerFormat(), line.branch]);
    for (const id of lib.syncedReleases(trailers)) {
      if (existsSync(join(line.checkout, lib.memoryDir(PATHS.memoryYaml, 'plan'), `${adapt}-${id}-plan.md`))) continue;
      log(ctx, `starting ${adapt} for ${id}`);
      if (DRY) continue;
      const run = wingfoil(line.checkout, ['workflow', 'start', adapt, '--element', `release:${id}`, '--title', `${adapt} — ${line.name} ${id}`], env);
      if (run.status !== 0) throw new Error(`workflow start ${adapt} ${id}: ${firstLine(run)}`);
    }
  }
  // The life cycle, once, on the trunk; the lines inherit it.
  const cycle = config.life_cycle ?? 'sw-life-cycle';
  if (line.name === 'trunk' && cycle && config.life_cycle_start === true) {
    const plansDir = join(line.checkout, lib.memoryDir(PATHS.memoryYaml, 'plan'));
    const plans = existsSync(plansDir) ? readdirSync(plansDir) : [];
    if (!plans.some((f) => f.startsWith(`${cycle}-`))) {
      log(ctx, `starting ${cycle}`);
      if (!DRY) {
        const run = wingfoil(line.checkout, ['workflow', 'start', cycle], env);
        if (run.status !== 0) throw new Error(`workflow start ${cycle}: ${firstLine(run)}`);
      }
    }
  }
}

// ---- the run's requests (1.2.9) ---------------------------------------------------------------

/**
 * `--requests`: the scenario's requests, one instance of requests.workflow each, in order. The next
 * starts once the instance of the one before is no longer open (ended, or complete and ended by this
 * run); each start is signed in the ledger with its index and instance, so the order survives the
 * runs and the request reaches the steps of its instance (requestFor).
 */
function startRequest(ctx) {
  const { line, requests } = ctx;
  if (!requests) return;
  const status = wingfoil(line.checkout, ['workflow', 'status'], identityEnv(ctx.lineIdentity));
  if (!status.value) throw new Error(`workflow status: ${firstLine(status)}`);
  const openIds = new Set((status.value.open ?? []).filter((o) => !o.complete).map((o) => o.instance.id));
  const progress = lib.requestProgress({ entries: readLedger(), line: line.name, set: requests.set, count: requests.texts.length, openIds });
  ctx.requestProgress = progress;
  if (progress.current) return;
  if (!progress.next) { log(ctx, `requests: all ${requests.texts.length} served`); return; }
  const index = progress.next;
  log(ctx, `requests: starting ${requests.workflow} for request ${index} of ${requests.texts.length}`);
  if (DRY) return;
  const run = wingfoil(line.checkout, ['workflow', 'start', requests.workflow, '--title', `${requests.workflow} — ${line.name} request ${index} of ${requests.texts.length}`], identityEnv(ctx.lineIdentity));
  const instance = run.value?.instance?.id;
  if (run.status !== 0 || !instance) throw new Error(`workflow start ${requests.workflow} for request ${index}: ${firstLine(run)}`);
  appendLedger({ kind: 'request', line: line.name, set: requests.set, index, count: requests.texts.length, instance, workflow: requests.workflow });
  ctx.requestProgress = { current: { index, instance, set: requests.set }, started: index, next: null, done: false };
  ctx.acted = true;
}

/** The request an instance of this line serves, with its text, or null (1.2.9). */
function requestFor(ctx, instance) {
  if (!ctx.requests) return null;
  const entry = lib.requestOf(readLedger(), ctx.line.name, instance);
  if (!entry || entry.set !== ctx.requests.set) return null;
  return { index: entry.index, count: ctx.requests.texts.length, set: entry.set, text: ctx.requests.texts[entry.index - 1] };
}

// ---- merges keep each branch's notices ---------------------------------------------------------

/**
 * Every line's runner writes its own docs/notices.md, so a merge between branches (sync, a
 * convergence) would conflict on it every time. In every checkout (and its worktrees, which share
 * .git/info) the runner sets the merge rule `docs/notices.md merge=ours` and the driver `ours`: a
 * merge keeps the receiving branch's notices. Machine-local, so a repository file is not needed;
 * a merge made by hand elsewhere keeps git's default.
 */
function ensureMergeRules(ctx) {
  const info = join(ctx.line.checkout, '.git', 'info');
  const file = plainFile(join(info, 'attributes'), ctx.line.checkout);
  const rule = `${ctx.set.notices} merge=ours`;
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (!text.split('\n').includes(rule) && !DRY) {
    mkdirSync(info, { recursive: true });
    writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${rule}\n`);
  }
  if (sh('git', ['-C', ctx.line.checkout, 'config', '--get', 'merge.ours.driver']).stdout.trim() !== 'true' && !DRY) {
    git(ctx.line.checkout, ['config', 'merge.ours.driver', 'true']);
  }
}

// ---- the trunk sees every line's ids -------------------------------------------------------

/**
 * The trunk writes scope, so its ids must not collide with the lines' (docs/bootstrap.md § 5).
 * WingFoil counts ids on every local and remote-tracking branch, and WIP limits on the same ones.
 * So for a step that needs them (config line_branches: one that allocates ids, or one of sync,
 * branch, converge, which work on the lines) each line's checkout on this machine is fetched
 * into the trunk's clone as a remote, and the lines' new ids are seen even while nothing is pushed.
 * From 1.2.7 (R2-24) a step that may raise an element gets them too, unless it moves into a WIP limit
 * (lib.wantsLineBranches). For every other step those branches are removed, so a line's tasks in progress never block the
 * trunk's. The trunk's clone is single-branch on origin (main only), so the lines' branches pushed
 * to origin never reach it by a fetch of origin (directive agent-branches).
 */
function lineBranches(ctx, wanted) {
  for (const [name, entry] of Object.entries(ctx.config.lines)) {
    if (name === ctx.line.name) continue;
    const other = lib.lineConfig(ctx.config, name);
    const ref = `refs/remotes/${name}/${entry.branch}`;
    if (!wanted) {
      if (sh('git', ['-C', ctx.line.checkout, 'rev-parse', '--verify', '--quiet', ref]).status === 0) git(ctx.line.checkout, ['update-ref', '-d', ref]);
      continue;
    }
    if (!existsSync(join(other.checkout, '.git'))) continue;
    const url = sh('git', ['-C', ctx.line.checkout, 'remote', 'get-url', name]);
    if (url.status !== 0) git(ctx.line.checkout, ['remote', 'add', '-t', entry.branch, name, other.checkout]);
    else if (url.stdout.trim() !== other.checkout) git(ctx.line.checkout, ['remote', 'set-url', name, other.checkout]);
    git(ctx.line.checkout, ['fetch', '-q', name]);
  }
}

/** A number this step took that another branch gives to a different element becomes a notice. */
function noticeIdClashes(ctx, before) {
  const { line } = ctx;
  const memory = Object.keys(PATHS.memoryYaml?.types ?? {}).map((type) => lib.memoryDir(PATHS.memoryYaml, type));
  const added = sh('git', ['-C', line.checkout, 'diff', '--name-only', '--diff-filter=A', before, 'HEAD', '--', ...new Set(memory)]).stdout.split('\n').filter((f) => lib.numberedId(f));
  if (!added.length) return;
  lineBranches(ctx, true);
  const others = Object.entries(ctx.config.lines).filter(([name]) => name !== line.name).flatMap(([name, entry]) =>
    sh('git', ['-C', line.checkout, 'ls-tree', '-r', '--name-only', `refs/remotes/${name}/${entry.branch}`, '--', ...new Set(memory)]).stdout.split('\n').filter(Boolean));
  lineBranches(ctx, false);
  for (const file of lib.idClashes(added, others)) {
    const number = lib.numberedId(file);
    if ((ctx.config.known_duplicates ?? []).includes(number)) continue;
    const created = lib.creationStep(git(line.checkout, ['log', '--diff-filter=A', '-n', '1', '--format=%B', '--', file]));
    // A free-standing element (raised, or added by hand) is renumbered at once, still under the lock.
    if (!created && !DRY) {
      try { if (renumberElement(ctx, basename(file, '.md'), { auto: true })) continue; } catch (error) { log(ctx, `renumber ${basename(file, '.md')} failed: ${error.message}`); }
    }
    notice(ctx, { key: `id-clash-${line.name}-${number}`, element: 'runner', reason: `${basename(file, '.md')} takes a number another branch already gives to a different element`, command: created
      ? `add ${number} to known_duplicates in config/runner.yaml (governance-evolution): ${created.step} created it, and replacing it would reopen that step`
      : lib.safeId(basename(file, '.md')) ? `cd ${HOME_REPO} && node scripts/runner/run.mjs --line ${line.name} --renumber ${basename(file, '.md')}` : `rename ${lib.shellQuote(basename(file))} by hand: its name is not a plain id` });
  }
}

/**
 * One step at a time, across the lines, may take new ids: the number is read when the agent adds the
 * element, so two lines launched together would otherwise take the same one. The lock is in the
 * trunk's clone; a line that finds it held waits for its next run.
 */
function idLockFile(ctx) {
  const trunk = ctx.config.lines.trunk ? lib.lineConfig(ctx.config, 'trunk').checkout : ctx.line.checkout;
  return join(trunk, '.git', lib.markName('.ids.lock'));
}
function takeIdLock(ctx) {
  const file = idLockFile(ctx);
  const legacy = legacyLockHeld(ctx, file.replace(/[^/]+$/, lib.markName('.ids.lock', true)));
  if (legacy) return legacy.line ?? 'another line';
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, line: ctx.line.name, started: now() }), { flag: 'wx' });
      ctx.idLock = file;
      return null;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let lock;
      try { lock = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
      if (!lib.lockIsStale(lock, { staleMinutes: ctx.config.limits.lock_stale_minutes, alive })) return lock.line;
      rmSync(file, { force: true });
    }
  }
  return 'another line';
}
function releaseIdLock(ctx) {
  if (ctx.idLock) rmSync(ctx.idLock, { force: true });
  ctx.idLock = null;
}

/**
 * An element whose number another branch took gets a free one. WingFoil has no verb for it, and an
 * id is never changed by hand: a new element takes the content through its draft and the CLI, and the
 * old one is deprecated. An approved element goes back to the approver. An element a workflow step
 * created is refused: deprecating it reopens that step for good (WingFoil 0.3.2), so its number is
 * declared in known_duplicates instead.
 */
function renumberElement(ctx, oldId, { auto = false } = {}) {
  const { line } = ctx;
  const memory = PATHS.memoryYaml;
  const type = Object.keys(memory.types ?? {}).find((t) => elementFile(line.checkout, t, oldId));
  if (!type) { console.error(`${oldId} is not an element of line ${line.name}`); process.exitCode = 3; return; }
  const created = lib.creationStep(git(line.checkout, ['log', '--diff-filter=A', '-n', '1', '--format=%B', '--', relative(line.checkout, elementFile(line.checkout, type, oldId))]));
  if (created) { console.error(`${oldId} was created by ${created.step}: replacing it would reopen that step. Add ${lib.numberedId(`${oldId}.md`)} to known_duplicates in config/runner.yaml instead.`); process.exitCode = 3; return; }
  const holder = Object.keys(ctx.config.lines).length > 1 && !ctx.idLock ? takeIdLock(ctx) : null;
  if (holder) { console.error(`line ${holder} is taking new ids: try again when its step ends`); process.exitCode = 10; return; }
  const env = identityEnv(ctx.lineIdentity);
  const oldFile = elementFile(line.checkout, type, oldId);
  const oldText = readFileSync(oldFile, 'utf8');
  const fields = elementFields(line.checkout, type, oldId);
  lineBranches(ctx, true);
  const added = runnerCli(ctx, line.checkout, ['memory', 'add', '--type', type, '--title', String(fields.title ?? oldId)], env);
  lineBranches(ctx, false);
  const newId = added.value?.id;
  if (added.status !== 0 || !newId) throw new Error(`memory add: ${firstLine(added)}`);
  const newFile = elementFile(line.checkout, type, newId);
  writeFileSync(newFile, lib.renumberedText(oldText, { oldId, newId, status: elementFields(line.checkout, type, newId).status }));
  commit(ctx, [relative(line.checkout, newFile)], `docs(${type}): ${newId} takes the content of ${oldId}`);
  const sequence = memory.types?.[type]?.states?.sequence ?? [];
  while (sequence.indexOf(elementFields(line.checkout, type, newId).status) < sequence.indexOf(fields.status)) {
    if (runnerCli(ctx, line.checkout, ['memory', 'submit', newId], env).status !== 0) break;
  }
  const because = `renumbered as ${newId}: another branch gives ${lib.numberedId(`${oldId}.md`)} to a different element`;
  const dropped = runnerCli(ctx, line.checkout, ['memory', 'deprecate', oldId, '--reason', because], env);
  if (dropped.status !== 0) throw new Error(`memory deprecate ${oldId}: ${firstLine(dropped)}`);
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `id-clash-${line.name}-${lib.numberedId(`${oldId}.md`)}`), `renumbered as ${newId}`);
  if (ctx.config.push) pushOrigin(ctx, ['--follow-tags'], [line.branch]);
  const status = elementFields(line.checkout, type, newId).status;
  log(ctx, `${lib.elementLabel(oldId)} is now ${lib.elementLabel(newId)} (${status}); the old element is deprecated`);
  const others = walkMd(join(line.checkout, lib.memoryDir(memory, type), '..')).filter((f) => f !== oldFile && readFileSync(f, 'utf8').includes(oldId)).map((f) => basename(f, '.md'));
  if (others.length) print(ctx, `  these still cite ${oldId}: ${others.join(', ')}`);
  const approve = `cd ${HOME_REPO} && node scripts/runner/gate.mjs --line ${line.name} --element ${newId} --expect ${lib.shellWord(status)} --reason ${lib.shellQuote(`Renumbered from ${oldId}, the content is unchanged`)}`;
  // The state name comes from the checkout's memory.yaml, which agents write (1.1.19, L-4).
  if (status !== fields.status && !lib.safeId(status)) print(ctx, `  ${newId} stays in a state whose name is not plain (${JSON.stringify(status)}): approve it by hand after checking memory.yaml`);
  else if (status !== fields.status && auto) notice(ctx, { key: `renumbered-${line.name}-${newId}`, element: `${type}:${newId}`, reason: `${oldId} was renumbered as ${newId} and stays ${status}, short of ${fields.status}`, command: approve });
  else if (status !== fields.status) print(ctx, `  → ${approve}`);
  return true;
}

/** Only the runner pushes: the agents' `git push origin` has nowhere to go. */
const PUSH_GUARD = 'the-runner-pushes-not-the-agent';
function ensurePushGuard(ctx) {
  if (!ctx.set.pushGuard || DRY) return;
  const current = sh('git', ['-C', ctx.line.checkout, 'config', '--get', 'remote.origin.pushurl']).stdout.trim();
  if (current !== PUSH_GUARD) git(ctx.line.checkout, ['config', 'remote.origin.pushurl', PUSH_GUARD]);
}
function pushOrigin(ctx, flags, refspecs) {
  const url = git(ctx.line.checkout, ['remote', 'get-url', 'origin']);
  git(ctx.line.checkout, ['push', '-q', ...flags, url, ...refspecs], identityEnv(ctx.lineIdentity));
  homeBehindAfterPush(ctx, refspecs);
}

/**
 * After a push that reaches the trusted ref (1.2.8): when the runner home's files that decide what
 * runs are now behind it, the log names the approver's command that brings the home level. The home
 * is not touched: the next run stops on it until the approver runs that command.
 */
function homeBehindAfterPush(ctx, refspecs) {
  const ref = ctx.config.paths?.trusted_ref ?? 'origin/main';
  const branch = lib.pushedTrustedBranch(ref, refspecs);
  if (!branch || CONTAINER || DRY) return;
  const head = sh('git', ['-C', HOME_REPO, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).stdout.trim();
  if (!head) return;
  const changed = sh('git', ['-C', ctx.line.checkout, 'diff', '--name-only', head, `refs/heads/${branch}`, '--', ...lib.HOME_PATHS]);
  const files = changed.status === 0 ? changed.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : null;
  if (files && !files.length) return;
  const lock = !files || files.includes('package-lock.json');
  log(ctx, `the runner home is now behind ${ref}${files ? ` in ${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''}` : ''}; the next run stops until it is level: ${lib.homeCatchUp({ home: HOME_REPO, ref, lock, fetch: true })}`);
}

/** Worktrees whose element is closed go, when nothing is left in them; the branch stays. */
function pruneWorktrees(ctx) {
  const { line, config } = ctx;
  if (DRY || !existsSync(line.worktrees)) return;
  sh('git', ['-C', line.checkout, 'worktree', 'prune']);
  for (const id of readdirSync(line.worktrees)) {
    const type = (config.worktree_types ?? ['task', 'bug']).find((t) => elementFile(line.checkout, t, id));
    if (!type || elementFields(line.checkout, type, id).status !== lib.finalState(PATHS.memoryYaml, type)) continue;
    sh('git', ['-C', line.checkout, 'worktree', 'remove', join(line.worktrees, id)]);
  }
}

/**
 * The closing step of a task, without an agent: the task's branch rebased onto the line's and merged
 * into it from the line's checkout (directive agent-branches). A conflict or a failing test leaves the
 * line as it was and answers blocked. Its answer has the form of an agent's.
 */
/**
 * The task's branch brought up to date with the line's before a step of integration.refresh_before (1.2.14, a project: 3
 * reviews in 9 rejected as "stale integration"), in the task's worktree, with the line's identity. Always a merge
 * (1.2.15, A2): a rebase rewrote a branch already on origin (a CI push, an earlier review round), and the next push
 * would have needed force. Nothing happens when the branch is not behind or the worktree has uncommitted files (the
 * log says why). A conflict is aborted, the branch left as it was, and a notice says why: the step is held, since its
 * review would only see a stale branch. Returns 'held' then.
 */
function refreshTaskBranch(ctx, step, worktree, element) {
  const { line } = ctx;
  if (!lib.stepMatches(ctx.set.refreshBefore, step) || worktree.path === line.checkout || !worktree.branch) return null;
  const key = `refresh-${line.name}-${element.id}`;
  const lineRef = `refs/heads/${line.branch}`;
  const behind = Number(sh('git', ['-C', worktree.path, 'rev-list', '--count', `HEAD..${lineRef}`]).stdout.trim()) || 0;
  if (!behind) { closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), key), `${worktree.branch} is level with ${line.branch}`); return null; }
  const why = `${worktree.branch} not updated with ${line.branch} before ${step.key}`;
  if (sh('git', ['-C', worktree.path, 'status', '--porcelain']).stdout.trim()) { log(ctx, `${why}: the worktree has uncommitted files`); return null; }
  const done = sh('git', ['-C', worktree.path, 'merge', '-q', '--no-edit', lineRef], { env: identityEnv(ctx.lineIdentity) });
  if (done.status !== 0) {
    sh('git', ['-C', worktree.path, 'merge', '--abort']);
    log(ctx, `${why}: the merge conflicts, so the branch is left as it was (${firstLine(done)})`);
    notice(ctx, { key, element: element.ref, reason: `${why}: merging ${line.branch} into it conflicts (${firstLine(done)}), and ${step.key} would see a stale branch; the step waits`, command: `${lib.approverGit({ home: HOME_REPO, line: line.name, checkout: worktree.path, commands: [['merge', lineRef]] })} (solve the conflict and commit in the task's worktree; the next run brings it level and launches ${step.key})` });
    hold(ctx, step, 'approver', 'the task branch does not merge with the line');
    return 'held';
  }
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), key), `${worktree.branch} merged with ${line.branch}`);
  log(ctx, `${worktree.branch} updated with ${line.branch} before ${step.key}: ${behind} commit(s), merge`);
  // The line may have changed the lock: the worktree's dependencies follow it, judged as always.
  try { ensureDependencies(ctx, worktree.path); } catch (error) { if (error instanceof UnsafeLock) throw error; log(ctx, `the dependencies of ${worktree.branch} are not updated: ${error.message.split('\n')[0]}`); }
  return null;
}

function integrateScripted(ctx, step, element, worktree) {
  const { line } = ctx;
  const co = line.checkout;
  const env = identityEnv(ctx.lineIdentity);
  const integration = `integration/${element.id}`;
  const answer = (text) => ({ status: 0, signal: null, stderr: '', stdout: JSON.stringify({ type: 'result', result: text, is_error: false }) });
  const undo = () => { sh('git', ['-C', co, 'rebase', '--abort']); sh('git', ['-C', co, 'merge', '--abort']); sh('git', ['-C', co, 'switch', '-q', line.branch]); sh('git', ['-C', co, 'branch', '-q', '-D', integration]); };
  // Back on the line's branch, its own dependencies again (1.2.4): the mark holds the lock's hash, so
  // only a lock that differs installs anything. A failure here is logged: the next run tries again.
  const restoreDependencies = () => { try { ensureDependencies(ctx, co); } catch (error) { log(ctx, `the dependencies of ${line.branch} in ${co} are not restored: ${error.message.split('\n')[0]}`); } };
  const run = (args) => sh('git', ['-C', co, ...args], { env });
  // A branch that holds merge commits is merged, never rebased (1.2.24, R4): a plain rebase drops a
  // merge commit, and with it the changes the merge made of its own.
  const merges = sh('git', ['-C', co, 'rev-list', '--merges', `${line.branch}..${worktree.branch}`]).stdout.split('\n').filter(Boolean);
  const merging = ctx.set.update === 'merge' || merges.length > 0;
  if (merging && ctx.set.update !== 'merge') log(ctx, `${worktree.branch} holds ${merges.length} merge commit(s) (${merges.map((h) => h.slice(0, 7)).join(', ')}): merged with ${line.branch}, not rebased, so no merge's own change is lost`);
  const update = merging ? ['merge', '-q', '--no-edit', line.branch] : ['rebase', '-q', line.branch];
  const created = run(['switch', '-q', '--create', integration, worktree.branch]);
  if (created.status !== 0) { undo(); return answer(`RESULT: blocked git switch of ${worktree.branch}: ${firstLine(created)}`); }
  const updated = run(update);
  if (updated.status !== 0) {
    // Conflicts in Memory's folders alone take the line's side (1.2.24, R4): Memory lives on the line, a
    // task branch's copy of an element is a stray. Any other conflict blocks, and the notice names the files.
    const settled = lib.settleMemoryConflicts({
      git: (args, quiet) => sh('git', ['-C', co, ...args], quiet ? { env: { ...env, GIT_EDITOR: 'true' } } : {}),
      folders: memoryFolders(), merging,
      rebasing: () => { const gitDir = sh('git', ['-C', co, 'rev-parse', '--absolute-git-dir']).stdout.trim(); return ['rebase-merge', 'rebase-apply'].some((f) => existsSync(join(gitDir, f))); },
    });
    if (!settled.ok) { undo(); return answer(`RESULT: blocked git ${update[0]} of ${worktree.branch}${settled.files.length ? ` conflicts in ${settled.files.slice(0, 8).join(', ')}${settled.files.length > 8 ? ', …' : ''}` : ''}: ${firstLine(updated)}`); }
    log(ctx, `${worktree.branch} ${update[0]} onto ${line.branch}: the conflicts in Memory (${settled.taken.join(', ')}) take ${line.branch}'s side`);
  }
  // The tests run with the integration branch's dependencies (1.2.4): a task that adds one has it in
  // its lock. The lock is judged as in a worktree; a refusal puts the checkout back on its branch first.
  try { ensureDependencies(ctx, co); } catch (error) {
    undo();
    restoreDependencies();
    if (error instanceof UnsafeLock) throw error;
    return answer(`RESULT: blocked the dependencies of ${integration} could not be installed: ${error.message.split('\n')[0]}`);
  }
  // The integration's tests on the project's CI (1.2.27, integration.ci): the integration branch's head pushed to the
  // runner's ref and its runs awaited, in place of integration.test_command.
  if (ctx.config.integration?.ci) {
    const waited = waitForCi(ctx, { cwd: co, element, ci: ctx.config.integration.ci, label: `CI of ${integration}` });
    if (!waited.ok) {
      undo(); restoreDependencies();
      const blocked = answer(`RESULT: blocked the CI of ${integration} after the update onto ${line.branch}: ${waited.why}${waited.output ? `\n${waited.output}` : ''}`);
      // A fault of the machine (no run, a CI past its time, no token, an API that fails) halts the line (1.2.28), as a
      // bound check's does: the record says env=1 (lib.haltReason).
      return waited.environment ? { ...blocked, environment: true } : blocked;
    }
  } else {
    const tests = runWatched(ctx, `tests of ${integration}`, ctx.set.testCommand, { cwd: co, env: lib.safeGitEnv(lib.agentEnv(env)), timeoutMs: ctx.config.limits.step_timeout_minutes * 60000 });
    log(ctx, `tests of ${integration}: ${tests.status === 0 ? 'passed' : `failed (exit ${tests.status})`} in ${Math.round(tests.ms / 1000)}s`);
    guardPath(co); // the tests are the agent's code: judged again before the merge (C)
    if (tests.status !== 0) { undo(); restoreDependencies(); return answer(`RESULT: blocked the tests fail after the rebase onto ${line.branch} (${ctx.set.testCommand.join(' ')}, exit ${tests.status})`); }
  }
  const merge = ctx.set.merge === 'no-ff' ? ['merge', '-q', '--no-ff', '-m', `merge: ${element.id}`, '-m', lib.RUNNER_LINE, integration] : ['merge', '-q', '--ff-only', integration];
  const moved = run(['switch', '-q', line.branch]);
  const merged = moved.status === 0 ? run(merge) : moved;
  if (merged.status !== 0) { undo(); restoreDependencies(); return answer(`RESULT: blocked the merge into ${line.branch} failed: ${firstLine(merged)}`); }
  const approvedHead = sh('git', ['-C', co, 'rev-parse', integration]).stdout.trim();
  run(['branch', '-q', '-D', integration]);
  // A done whose move is a hand record (1.2.25, config hand_records): written after the merge, on the line's branch.
  if (ctx.config.hand_records?.set_state && lib.handSetState(step)) {
    const written = writeHandRecords(ctx, step, element, { vars: { approved: approvedHead, merge: sh('git', ['-C', co, 'rev-parse', 'HEAD']).stdout.trim() } });
    for (const subject of written) log(ctx, `${S(step.key)}: ${subject} (hand record, written by the runner)`);
    if (!written.length) return answer(`RESULT: blocked no hand record written for ${element.id} after the merge: see the log`);
  } else if ((step.actions ?? []).some((a) => a.token === 'memory.submit')) {
    const submitted = runnerCli(ctx, co, ['memory', 'submit', element.id], env);
    if (submitted.status !== 0) return answer(`RESULT: blocked memory submit ${element.id}: ${firstLine(submitted)}`);
  }
  return answer(`${worktree.branch} integrated into ${line.branch}\nRESULT: completed`);
}

// ---- one run -------------------------------------------------------------------------------

/**
 * The checkout is on another branch than lines.<line>.branch: after a change of that setting (a
 * stage switch), or left there by an interrupted step. When nothing would be lost (no uncommitted
 * file, no operation under way, every commit of the current branch already on origin) and origin
 * has the configured branch, the runner switches the single-branch clone itself (1.1.16): it adds
 * the branch to the fetched ones, fetches it and switches, all with the forced git settings, after
 * judging the config. Otherwise it returns false and a notice asks the approver.
 */
function switchLineBranch(ctx, current) {
  const { line } = ctx;
  guardCheckout(ctx);
  const co = line.checkout;
  const gitDir = git(co, ['rev-parse', '--absolute-git-dir']);
  if (['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'sequencer'].some((f) => existsSync(join(gitDir, f)))) return false;
  if (sh('git', ['-C', co, 'status', '--porcelain']).stdout.trim()) return false;
  const pushed = sh('git', ['-C', co, 'rev-list', '--count', `origin/${current}..${current}`]);
  if (pushed.status !== 0 || pushed.stdout.trim() !== '0') return false;
  if (!netSh(['-C', co, 'ls-remote', '--heads', 'origin', line.branch]).stdout.trim()) return false;
  git(co, ['remote', 'set-branches', '--add', 'origin', line.branch]);
  git(co, ['fetch', '-q', 'origin', line.branch]);
  // An ignored file the target branch tracks would be overwritten by the switch (1.2.1, I-2).
  const ignored = new Set(sh('git', ['-C', co, 'ls-files', '-o', '-i', '--exclude-standard', '-z']).stdout.split('\0').filter(Boolean));
  const tracked = sh('git', ['-C', co, 'ls-tree', '-r', '-z', '--name-only', `origin/${line.branch}`]).stdout.split('\0').filter(Boolean);
  if (tracked.some((f) => ignored.has(f))) return false;
  const local = sh('git', ['-C', co, 'rev-parse', '--verify', '--quiet', `refs/heads/${line.branch}`]).status === 0;
  git(co, local ? ['switch', '-q', line.branch] : ['switch', '-q', '-c', line.branch, '--track', `origin/${line.branch}`]);
  if (local) sh('git', ['-C', co, 'merge', '-q', '--ff-only', `origin/${line.branch}`]);
  guardCheckout(ctx);
  log(ctx, `switched the checkout from '${current}' to '${line.branch}' (lines.${line.name}.branch); nothing was left unpushed`);
  return true;
}

/**
 * The checkout's origin is the runner home's (1.2.1, I-5): an agent that repoints origin to a
 * repository it controls would choose what the runner merges and switches to.
 */
function originMismatch(ctx) {
  if (CONTAINER) return null;
  const url = (dir) => sh('git', ['-C', dir, 'remote', 'get-url', 'origin']).stdout.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const home = url(HOME_REPO);
  const own = url(ctx.line.checkout);
  return home && own !== home ? { home, own } : null;
}

/** The branch notice written on an agent's branch, kept to be shown on the line's branch once back (1.2.1). */
const branchMark = (ctx) => join(ctx.line.checkout, '.git', lib.markName('.branch-notice'));

/**
 * A dry run moves nothing (1.2.20): it fetches origin's refs only, without touching the checkout, and
 * says how far the checkout is behind origin's branch, since it reads the checkout as it is.
 */
function dryRunBehind(ctx) {
  const { line } = ctx;
  if (originMismatch(ctx)) { log(ctx, "dry run: the checkout's origin is not the runner home's, nothing fetched"); return; }
  const fetched = netSh(['-C', line.checkout, 'fetch', '-q', 'origin']);
  if (fetched.status !== 0) { log(ctx, `dry run: fetch failed (${firstLine(fetched)}), the dry run reads the checkout as it is`); return; }
  const ref = `refs/remotes/origin/${line.branch}`;
  if (sh('git', ['-C', line.checkout, 'rev-parse', '--verify', '--quiet', ref]).status !== 0) return;
  const count = Number(sh('git', ['-C', line.checkout, 'rev-list', '--count', `HEAD..${ref}`]).stdout.trim()) || 0;
  const said = lib.dryRunBehindLine(count, line.branch);
  if (said) log(ctx, said);
}

/**
 * The line notices whose cause is gone, closed before anything else (1.2.22, a project's report: with the worktree
 * clean and the lock removed, the next --watch still ended on them, stop_on line, and the approver closed both by
 * hand). A stale-lock notice: this run holds the line's lock now. An uncommitted-files notice: nothing is left
 * uncommitted in the checkout nor in the element's worktree (`lib.uncommittedElement` reads the element from the key).
 */
function closeGoneCauses(ctx) {
  const { line } = ctx;
  const text = noticesText(ctx);
  closeNotices(ctx, lib.openNoticeKeys(text, `lock-${line.name}-`), 'the lock is gone: this run holds the line\'s lock');
  const gone = lib.openNoticeKeys(text, `uncommitted-${line.name}-`).filter((key) => {
    const id = lib.uncommittedElement(key, line.name);
    const worktree = id ? join(line.worktrees, id) : null;
    return !uncommittedAfter(ctx, worktree && existsSync(worktree) ? worktree : null).length;
  });
  closeNotices(ctx, gone, 'nothing is left uncommitted');
  // A proposed amendment ends when the checkout is clean: gate.mjs --amend committed it, or the approver dropped it.
  const amends = lib.openNoticeKeys(text, `amend-${line.name}-`);
  if (amends.length && !uncommittedAfter(ctx, null).length) closeNotices(ctx, amends, 'the amendment was committed or dropped');
}

function runOnce(ctx) {
  const { line, config } = ctx;
  const week = lib.isoWeek().label;
  const lineEnv = identityEnv(ctx.lineIdentity);

  ensureMergeRules(ctx);
  ensurePushGuard(ctx);
  pruneWorktrees(ctx);
  if (!DRY) closeGoneCauses(ctx);
  if (!DRY) {
    const mismatch = originMismatch(ctx);
    if (mismatch) {
      hold(ctx, null, 'line');
      notice(ctx, { key: `origin-${line.name}`, element: 'runner', reason: `the checkout's origin is ${JSON.stringify(mismatch.own)}, not the runner home's ${JSON.stringify(mismatch.home)}: nothing is fetched or merged from it`, command: `git ${lib.SAFE_GIT_FLAGS} -C ${lib.shellWord(line.checkout)} remote -v; if nothing there is yours: git ${lib.SAFE_GIT_FLAGS} -C ${lib.shellWord(line.checkout)} remote set-url origin ${lib.shellWord(mismatch.home)}` });
      return;
    }
    closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `origin-${line.name}`), 'origin is the home\'s again');
    git(line.checkout, ['fetch', '-q', 'origin']);
    const branch = git(line.checkout, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (branch !== line.branch) {
      if (!switchLineBranch(ctx, branch)) {
        hold(ctx, null, 'line');
        // The branch is the agent's to name: only a plain one reaches a command (1.1.19, H-1).
        if (!lib.safeRef(branch)) notice(ctx, { key: `branch-${line.name}`, element: 'runner', reason: `the checkout is on a branch whose name is not plain (${JSON.stringify(branch)}), not on '${line.branch}', and holds work origin does not have (or uncommitted files)`, command: `no command: an agent named this branch, and its name could run code in a shell. Inspect ${line.checkout} by hand without pasting the name, then put it back on ${line.branch}` });
        if (!existsSync(branchMark(ctx))) writeFileSync(plainFile(branchMark(ctx), line.checkout), JSON.stringify({ branch: lib.safeRef(branch) ? branch : null, at: now() }));
        if (lib.safeRef(branch)) notice(ctx, { key: `branch-${line.name}`, element: 'runner', reason: `the checkout is on '${branch}', not on '${line.branch}', and holds work origin does not have (or uncommitted files)`, command: `${lib.approverGit({ home: HOME_REPO, line: line.name, checkout: line.checkout, commands: [['status', '--short'], ['log', '--oneline', `origin/${branch}..${branch}`]] })}; review it, then push it from the runner home (cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/sync.mjs --line ${lib.shellWord(line.name)} --branch ${lib.shellWord(branch)}) or drop it, then run the line again` });
        return;
      }
    }
    if (sh('git', ['-C', line.checkout, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${line.branch}`]).status === 0) {
      // Fast-forward when it can. With push off the checkout's own commits (records, notices,
      // Memory) and origin's (the approver's pushes) diverge: then a merge, never a rebase, since
      // run records and plans cite the commits by their ids. A conflict stops the line.
      const ff = sh('git', ['-C', line.checkout, 'merge', '-q', '--ff-only', `origin/${line.branch}`], { env: lineEnv });
      if (ff.status !== 0) {
        // Signed like every commit of the runner (1.2.24, R6): an authorship check finds whose it is.
        const merge = sh('git', ['-C', line.checkout, 'merge', '-q', '--no-edit', '-m', lib.syncMergeMessage(line.branch), `origin/${line.branch}`], { env: lineEnv });
        if (merge.status !== 0) {
          sh('git', ['-C', line.checkout, 'merge', '--abort']);
          hold(ctx, null, 'line');
          notice(ctx, { key: `diverged-${line.name}`, element: 'runner', reason: `origin/${line.branch} does not merge into the checkout: ${firstLine(merge)}`, command: `${lib.approverGit({ home: HOME_REPO, line: line.name, checkout: line.checkout, commands: [['merge', `origin/${line.branch}`]] })} (solve the conflict, commit; then push from the runner home: cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/sync.mjs --line ${lib.shellWord(line.name)})` });
          return;
        }
        log(ctx, `merged origin/${line.branch} into the checkout`);
      }
    }
    closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `diverged-${line.name}`), 'origin merges again');
  } else dryRunBehind(ctx);
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `branch-${line.name}`), 'the checkout is back on its branch');
  // The branch notice went to the agent's branch: the line's own notices keep a closed copy of it.
  if (!DRY && existsSync(branchMark(ctx))) {
    let seen = {};
    try { seen = JSON.parse(readFileSync(branchMark(ctx), 'utf8')); } catch { /* an unreadable mark: the copy says less */ }
    rmSync(branchMark(ctx), { force: true });
    const key = `branch-${line.name}-${String(seen.at ?? now()).replace(/[^0-9TZ]/g, '')}`;
    notice(ctx, { key, element: 'runner', reason: `the checkout was on ${seen.branch ? `'${seen.branch}'` : 'a branch whose name was not plain'}, not on '${line.branch}', since ${seen.at ?? 'an earlier run'}; that notice was written on that branch`, command: 'nothing to do: the checkout is back on its branch' });
    closeNotices(ctx, [key], 'the checkout is back on its branch');
  }
  closeNotices(ctx, (config.known_duplicates ?? []).flatMap((number) => lib.openNoticeKeys(noticesText(ctx), `id-clash-${line.name}-${number}`)), 'declared in known_duplicates');

  // Budget notices that no longer hold are closed (the budget set, a new week).
  const records = readRecords(line.checkout);
  const budget = CONTAINER ? null : lib.budgetStop({ line, records, week, weights: ctx.set.weights });
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `budget-${line.name}-`).filter((k) => k !== budget?.key), 'the budget allows the line again');

  // A relative CLI (cli: node node_modules/…) is what the agents run in the line's checkout too (1.2.25): its dependencies
  // are kept there as in a worktree, or every Memory command an agent runs there fails.
  if (!DRY && lib.relativeCliProgram(CLI)) {
    try { ensureDependencies(ctx, line.checkout); } catch (error) { if (error instanceof UnsafeLock) throw error; log(ctx, `the dependencies of the line's checkout are not installed: ${error.message.split('\n')[0]}`); }
  }
  // A settling run starts nothing (1.2.28): no weekly run, no request.
  if (!SETTLE) {
    startDue(ctx, week);
    startRequest(ctx);
  }
  if (line.name !== 'trunk') openNextLineRelease(ctx);
  if (line.name === 'trunk' && !DRY) { lineBranches(ctx, true); catchUpLineReleases(ctx); }
  else if (line.name === 'trunk') catchUpLineReleases(ctx);

  const status = wingfoil(line.checkout, ['workflow', 'status'], lineEnv);
  if (!status.value) throw new Error(`workflow status: ${firstLine(status)}`);
  const all = lib.frontier(status.value);
  lib.markApprovalDue(all.steps, readLedger(), line.name); // phases with approval: whose agent is done wait for the approver (1.2.25)
  // Only this line's steps and instances (lib.ownsStep): the gates of the others are not noticed
  // here, the trunk's runner notices its own.
  const owner = ownership(ctx, status.value);
  const owned = all.steps.filter((s) => lib.ownsStep(s, { line, lifeCycle: config.life_cycle ?? 'sw-life-cycle', releaseWorkflows: config.release_workflows ?? ['release-flow'], releaseLineOfRelease: owner.releaseLineOfRelease, releaseStatusOf: owner.releaseStatusOf, startedHere: owner.startedHere(s.instance) }));
  // The steps lines.<line>.release_states leaves to another time (1.2.17): said in the log, never launched nor noticed.
  const outside = all.steps.map((s) => [s, lib.outsideReleaseStates(s, { line, releaseLineOfRelease: owner.releaseLineOfRelease, releaseStatusOf: owner.releaseStatusOf })]).filter(([, why]) => why);
  if (outside.length) log(ctx, `${outside.length} step(s) left alone by release_states: ${outside.slice(0, 3).map(([s, why]) => `${s.key} (${why})`).join('; ')}`);
  // Only what the project declares: anything else is neither launched nor proposed to the approver.
  const steps = owned.filter((s) => lib.stepMatches(ctx.set.allow, s));
  for (const s of owned) if (!steps.includes(s)) hold(ctx, s, 'left-out', 'outside launch.allow');
  if (owned.length > steps.length) waitLine(ctx, `${owned.length - steps.length} step(s) outside launch.allow: ${owned.filter((s) => !steps.includes(s)).map((s) => s.key).slice(0, 3).join(', ')}`);
  const cycle = config.life_cycle ?? 'sw-life-cycle';
  // Nothing to launch and an allowed workflow with no open run: the runner starts no element's workflow (1.2.20).
  if (!steps.length && !unstartedSaid.has(line.name)) {
    const self = [...lib.weeklyMains(config, line), config.adapt_workflow ?? 'adapt', ...lib.includedWorkflows(cycle, (name) => workflowPhases(line.checkout, name)), ctx.requests?.workflow];
    const idle = lib.unstartedWorkflows(ctx.set.allow, (status.value.open ?? []).map((o) => o.instance?.workflow), self);
    if (idle.length) {
      unstartedSaid.add(line.name);
      log(ctx, `no open run of ${idle.slice(0, 3).join(', ')}: the runner starts no element's workflow, start one with \`wingfoil workflow start ${idle[0]} --element <type>:<id>\``);
    }
  }
  // An open run of launch.allow that the trunk reaches and no line owns (1.2.22): said once, instead of a silent "no open step".
  if (line.name === 'trunk') {
    const reached = (commit) => sh('git', ['-C', line.checkout, 'merge-base', '--is-ancestor', commit, 'HEAD']).status === 0;
    const orphans = lib.unownedRuns({ open: status.value.open ?? [], allow: ctx.set.allow, line, skip: [cycle, ...(config.release_workflows ?? ['release-flow'])], startedHere: owner.startedHere, reached }).filter((o) => !unownedSaid.has(o.id));
    for (const o of orphans) unownedSaid.add(o.id);
    if (orphans.length) log(ctx, lib.unownedRunsLine(orphans, line.branch));
  }
  // A run the line owns and launch.allow lets it act on is ended once complete (1.2.15, a project's request: before, every
  // complete run started here, a plan the project closes with memory submit included). The life cycle stays the trunk's.
  const complete = all.complete.filter((id) => (owner.workflowOf(id) === cycle ? line.name === 'trunk' : owner.startedHere(id) && !lib.notOwned(line, id, owner.workflowOf(id)) && lib.workflowAllowed(ctx.set.allow, owner.workflowOf(id))));
  for (const id of complete) {
    log(ctx, `ending ${id}`);
    if (DRY) continue;
    const end = wingfoil(line.checkout, ['workflow', 'end', id], lineEnv);
    if (end.status === 0) continue;
    // WingFoil 0.3.2 refuses to end a plan whose type has no waiting state: the project closes it (memory submit);
    // the run stays open and says so, instead of a runner failure on every run.
    if (/illegal transition/i.test(`${end.stdout}\n${end.stderr}`)) { waitLine(ctx, `${id} is complete but WingFoil refuses to end it (${firstLine(end)}): close its element as the project does (memory submit), or list it in lines.${line.name}.not_owned`); continue; }
    throw new Error(`workflow end ${id}: ${firstLine(end)}`);
  }

  // Gates: one notice per step waiting for the approver; the notices of gates ruled are closed.
  const gates = steps.filter(lib.waitsForApprover);
  for (const gate of gates) hold(ctx, gate, 'approver', 'gate: waits for the approver');
  const gateKey = (s) => lib.gateKey(line.name, s);
  for (const gate of gates) {
    const element = lib.stepElement(gate);
    const known = lib.openNoticeKeys(noticesText(ctx), gateKey(gate)).length > 0;
    const packet = known ? null : lib.gatePacket({
      step: gate, element, records, head: git(line.checkout, ['rev-parse', 'HEAD']),
      dirty: sh('git', ['-C', line.checkout, 'status', '--porcelain']).stdout.split('\n').filter(Boolean).map((l) => l.slice(3)),
      openNotices: lib.notices(noticesText(ctx)).filter((n) => n.open && !n.key.startsWith('gate-') && n.text.includes(lib.cite(line.name, element.id))).map((n) => n.id),
      resolvedRuns: lib.resolvedRuns(readLedger(), line.name),
      skips: lib.skipsOf(readLedger(), line.name, element.ref),
    });
    notice(ctx, { key: gateKey(gate), element: element.ref, reason: `${gate.key} waits for the approver`, packet, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/gate.mjs --line ${lib.shellWord(line.name)} {id} --reason ${lib.shellQuote(packet?.reason ?? '')}` });
  }
  const waiting = new Set(gates.map(gateKey));
  // A gate that no longer waits: ruled by the approver only when gate.mjs signed a ruling on its N-id (1.2.15, C2); a
  // step re-run or a frontier that moved on is said as such, never as the approver's ruling.
  const gone = lib.openNoticeKeys(noticesText(ctx), `gate-${line.name}-`).filter((k) => !waiting.has(k));
  if (gone.length) {
    const ruled = lib.ruledNoticeIds(readLedger(), line.name);
    const idOf = (k) => lib.notices(noticesText(ctx)).find((n) => n.open && n.key === k)?.id;
    closeNotices(ctx, gone.filter((k) => ruled.has(idOf(k))), 'the approver ruled the gate');
    closeNotices(ctx, gone.filter((k) => !ruled.has(idOf(k))), 'no longer waiting: the step is not on the frontier as a gate any more (re-run, or the workflow moved on), and no ruling of the approver is recorded for it');
  }

  if (SETTLE) { waitLine(ctx, 'settled: the complete runs are ended and the ruled gates closed; nothing is launched (--settle)'); return; }

  // A halted line waits for the approver's --resume.
  const halts = lib.openNoticeKeys(noticesText(ctx), `halt-${line.name}-`);
  if (halts.length) {
    const all = lib.notices(noticesText(ctx));
    const why = halts.map((key) => { const n = all.find((e) => e.open && e.key === key); return `${n?.id ?? key} ${/\*\*Reason:\*\* (.*)/.exec(n?.text ?? '')?.[1] ?? ''}`.trim(); });
    hold(ctx, null, 'line');
    waitLine(ctx, `halted by ${why.join('; ')}`);
    waitLine(ctx, `  → ${CONTAINER ? lib.containerCommand(`cd ${HOME_REPO} && node scripts/runner/run.mjs --line ${line.name} --resume`, RECORD_DIR) : `cd ${HOME_REPO} && node scripts/runner/run.mjs --line ${line.name} --resume`}`);
    ctx.halted = true;
    return;
  }

  // A step that waits on Memory (what a task needs, still open) is neither launched nor noticed;
  // nor is one whose move WingFoil refuses at a WIP limit (asked with memory submit --dry-run).
  const memoryYaml = yaml.load(readFileSync(join(line.checkout, '.wingfoil/memory.yaml'), 'utf8'));
  let step = null;
  let limited = 0;
  let blocked = 0;
  let manual = 0;
  let depending = 0;
  const openBlocked = [...lib.openNoticeKeys(noticesText(ctx), `blocked-${line.name}-`), ...lib.openNoticeKeys(noticesText(ctx), `decision-${line.name}-`)];
  if (AMEND_ORDER) {
    // The approver's order: the amendment runs on the task's own frontier step, whatever comes first.
    step = steps.find((s) => lib.stepElement(s).id === AMEND_TASK && s.role) ?? null;
    if (!step) { log(ctx, `--red-amend ${AMEND_TASK}: no open step of that task on the frontier`); return; }
  }
  // Before the approver's sitting (gate_windows, R2-19) the steps that lead to a gate go first, so
  // that the gates are ready when the sitting opens; notices and notifications are never delayed.
  const lead = lib.inGateLead(ctx.set.gateWindows);
  if (lead) waitLine(ctx, 'a gate window opens soon: the steps that lead to a gate go first');
  const ordered = lead ? lib.gateFirst(steps, (s) => lib.leadsToGate(s, lib.stepElement(s), memoryYaml)) : steps;
  // An optional step that is held (a notice, its needs, depends_on, launch.manual) holds the later
  // steps of its element and instance too, or they would run past it for good (1.2.8).
  const heldOptional = new Map();
  const holdOptional = (candidate, why) => { if (candidate.optional) heldOptional.set(lib.optionalHoldKey(candidate), `${S(candidate.key)} (${why})`); };
  // The steps that may launch, in order, met lazily (1.2.10): a step held at launch (its adapter at its
  // usage limit, a pre check, a push or distinct notice) lets the next one run.
  function* eligible() {
  for (const candidate of lib.optionalFirst(ordered)) {
    if (lib.waitsForApprover(candidate)) continue;
    if (lib.waitsOnMemory(candidate)) { hold(ctx, candidate, 'work', 'waits on Memory'); continue; }
    const holder = heldOptional.get(lib.optionalHoldKey(candidate));
    if (holder) { hold(ctx, candidate, 'work', `the optional ${lib.renderLabels(holder)} comes first`); blocked += 1; waitLine(ctx, `${S(candidate.key)} waits: the optional ${holder} comes first`); continue; }
    if (!lib.launchesOptional(candidate, ctx.set.optional)) { hold(ctx, candidate, 'left-out', 'optional, passed over (launch.optional)'); waitLine(ctx, `${S(candidate.key)} is optional: passed over (launch.optional)`); continue; }
    // An optional step runs before the later steps of its element, or is skipped for it (1.2.6).
    if (candidate.optional) {
      const target = lib.stepElement(candidate);
      if (lib.laterStepRan({ records, element: target, step: candidate, phases: phaseNames(line, candidate.workflow) })) { hold(ctx, candidate, 'left-out', 'optional, a later step already ran'); waitLine(ctx, `${S(candidate.key)} is optional: passed over, a later step of ${target.ref} already ran`); continue; }
      if (skipOptional(ctx, candidate, target, records)) { hold(ctx, candidate, 'left-out', 'optional, skipped: its pre checks fail'); continue; }
    }
    if (lib.stepMatches(ctx.set.stopBefore, candidate)) {
      // launch.stop_before (1.2.10): never launched by the runner; the loop stops on it.
      hold(ctx, candidate, 'stop', 'launch.stop_before: launched by hand');
      holdOptional(candidate, 'launch.stop_before');
      waitLine(ctx, `${S(candidate.key)} is in launch.stop_before: launch it by hand (cd ${HOME_REPO} && node scripts/runner/run.mjs --line ${line.name} --read workflow next ${candidate.instance})`);
      continue;
    }
    if (lib.stepMatches(ctx.set.manual, candidate)) {
      hold(ctx, candidate, 'approver', 'run by hand (launch.manual)');
      manual += 1;
      holdOptional(candidate, 'run by hand');
      notice(ctx, { key: `manual-${line.name}-${candidate.instance}-${candidate.key}`, element: lib.stepElement(candidate).ref, reason: `${candidate.key} is run by hand (launch.manual)`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --read workflow next ${lib.shellWord(candidate.instance)}` });
      continue;
    }
    const stateOf = (id) => memoryState(line.checkout, memoryYaml, id);
    const fields = elementFields(line.checkout, lib.stepElement(candidate).type, lib.stepElement(candidate).id);
    const dependencies = lib.openDependencies(fields.depends_on, stateOf);
    if (dependencies.length) { hold(ctx, candidate, 'work', `waits for ${dependencies.join(', ')}`); depending += 1; holdOptional(candidate, `waits for ${dependencies.join(', ')}`); waitLine(ctx, `${S(candidate.key)} waits for ${lib.elementList(dependencies)}`); continue; }
    // An element waits, whatever its workflow's gates (1.2.5): while an element its needs list is
    // open, and after a run that answered blocked on what it raised or needs, until each is closed.
    const lastOfElement = records.filter((r) => r.element === lib.stepElement(candidate).ref).at(-1);
    const waitsFor = lib.heldFor({ needs: fields.needs, last: lastOfElement, stateOf, openStates: ctx.set.openStates });
    // A hold on what the step raised that no frontier step moves would never end (1.2.16, D16): a notice says so.
    const unmoved = waitsFor.length ? lib.unmovedHolds({ last: lastOfElement, steps, stateOf, openStates: ctx.set.openStates }) : [];
    const unmovedKey = `unmoved-${line.name}-${lib.stepElement(candidate).id}`;
    if (unmoved.length) notice(ctx, { key: unmovedKey, element: lib.stepElement(candidate).ref, reason: `${candidate.key} waits for ${unmoved.join(', ')}, which it raised, and no step on the frontier moves ${unmoved.length > 1 ? 'them' : 'it'} (a raised-* phase before which the workflow moved on, or a state WingFoil offers no step for)`, command: `move ${unmoved.join(', ')} by hand (approve, close or reject; its history: cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --read memory history ${lib.shellWord(unmoved[0])}): the hold ends and this notice closes on the next run` });
    else { const left = lib.openNoticeKeys(noticesText(ctx), unmovedKey).filter((k) => k === unmovedKey); if (left.length) closeNotices(ctx, left, 'nothing the step raised is left without a step that moves it'); }
    if (waitsFor.length) { hold(ctx, candidate, 'work', `waits for ${waitsFor.join(', ')}`); depending += 1; holdOptional(candidate, `waits for ${waitsFor.join(', ')}`); waitLine(ctx, `${S(candidate.key)} waits for ${lib.elementList(waitsFor)}`); continue; }
    // A step that answered blocked waits for the approver to close its notice: it is not relaunched.
    const held = lib.blockedNotice(candidate, openBlocked, line.name);
    if (held) { hold(ctx, candidate, 'approver', `blocked by ${held}`); blocked += 1; holdOptional(candidate, 'blocked by an open notice'); waitLine(ctx, `${S(candidate.key)} blocked by ${lib.noticeLabel(lib.notices(noticesText(ctx)).find((n) => n.open && n.key === held)?.id ?? held, held)}`); continue; }
    const target = lib.stepElement(candidate);
    if (lib.limitedMove(candidate, target, memoryYaml)) {
      const probe = wingfoil(line.checkout, ['memory', 'submit', target.id, '--dry-run'], lineEnv);
      if (probe.status !== 0 && lib.wipRefused(`${probe.stdout}\n${probe.stderr}`)) {
        hold(ctx, candidate, 'work', 'held by a WIP limit');
        limited += 1;
        waitLine(ctx, `${S(candidate.key)} held by a WIP limit`);
        continue;
      }
    }
    yield candidate;
  }
  }
  let tried = 0;
  for (const candidate of AMEND_ORDER ? [step] : eligible()) {
    // A notice this run opened (a gate, a step held for push) ends the loop after it: no free step is launched
    // first (1.2.12, approver; before, the loop stopped one launch late).
    const stopWhy = DRY ? null : lib.stopsAfterNotice({ stopOn: LOOP_STOP_ON, noticed: ctx.noticed, open: lib.loopOpenNotices(readLedger(), line.name), ignore: ctx.loop.ignoreNotices, onHalt: ctx.loop.onHalt, onFailure: ctx.loop.onFailure });
    if (stopWhy) { log(ctx, `no further launch in this run: ${stopWhy}`); return; }
    tried += 1;
    let outcome;
    try { outcome = attempt(candidate); } catch (error) {
      // on_failure: step (1.2.30, the continuous loop): a failure before the launch holds only that step, with its own
      // notice, and the line goes on with the next candidate. After a launch, and for the security refusals, the
      // failure stays the line's.
      if (ctx.loop.onFailure !== 'step' || ctx.launched || error instanceof UnsafeLock || error instanceof UnsafeCheckout || error instanceof NetworkDown) throw error;
      const said = ctx.set.noticePaths === 'relative' ? lib.publicText(error.message, noticePlaces(ctx)) : error.message;
      const target = lib.stepElement(candidate);
      notice(ctx, { key: lib.stepFailureKey(line.name, candidate), element: target?.id ? `${line.name}:${target.id}` : 'runner', reason: `runner failure on ${candidate.key}: ${said.split('\n')[0]} (on_failure: step; the notice closes by itself once the step reaches its launch)`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --dry-run` });
      hold(ctx, candidate, 'work', 'held by a runner failure (on_failure: step)');
      waitLine(ctx, `${S(candidate.key)} held by a runner failure`);
      continue;
    }
    if (outcome !== 'held') return;
  }
  const waits = steps.filter(lib.waitsOnMemory).length;
  if (gates.length || waits || limited || blocked || manual || depending) {
    const summary = lib.waitingLine({ gates: gates.length, waits, limited, blocked: blocked + manual + depending });
    if (summary) waitLine(ctx, summary);
  } else if (!tried && !(ctx.classes?.size)) waitLine(ctx, 'no open step');
  // Every step the line owns has a class now (1.2.10): one without is the runner's fault, never silent.
  const missing = AMEND_ORDER ? [] : lib.unaccountedSteps(owned, ctx.classes ?? new Map());
  if (missing.length) {
    notice(ctx, { key: `unaccounted-${line.name}-${missing[0]}`, element: 'runner', reason: `the runner neither launched nor held ${missing.join(', ')}: a fault of the runner, to report`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --dry-run` });
  }
  return;

  /** One step taken to its launch; 'held' when something of its own holds it, so the next may run. */
  function attempt(chosen) {
  let step = chosen;
  ctx.attribution = []; // no agent launched yet: the runner's commits are its own (1.2.25)
  const element = lib.stepElement(step);
  if (budget) { hold(ctx, null, 'line'); notice(ctx, { key: budget.key, element: 'runner', reason: budget.reason, command: budget.command }); return; }
  // The project's lines launch one at a time, loop.launch_gap_seconds apart (1.2.10): the load each
  // reads is the one before the other's agent started.
  const gapUntil = DRY ? null : lib.launchGapUntil(lastLaunchOf(ctx, line.name), Date.now(), ctx.loop.launchGapSeconds);
  if (gapUntil) { hold(ctx, null, 'time', '', gapUntil); waitLine(ctx, `another line launched less than ${ctx.loop.launchGapSeconds}s ago: the launch waits`); return; }
  const resumedAt = lib.lastResume(noticesText(ctx), line.name);
  const halt = lib.haltReason({ line, records, limits: config.limits, element: element.ref, resumedAt, repo: HOME_REPO, tokenFile: tokenFileOf(config) });
  if (halt) { notice(ctx, { key: halt.key, element: element.ref, reason: halt.reason, command: halt.command }); ctx.halted = true; return; }

  if (lib.needsPush(step, config.push_workflows) && !config.push) {
    notice(ctx, { key: `push-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `${step.key} writes the lines' branches and needs push on`, command: 'set push: true in config/runner.yaml (docs/pack-deviations.md D5)' });
    hold(ctx, step, 'approver', 'needs push on');
    return 'held';
  }
  closeNotices(ctx, lib.pushNoticesToClose(noticesText(ctx), line.name, config.push), 'push is on');
  // The load is read once nothing of the step's own holds it (1.2.22, a project's report: said before a halt or a
  // held step, "the machine is busy" read as the reason the loop ended). A dry run launches nothing: it says the
  // machine is busy and still shows the step.
  if (lib.loadTooHigh(loadavg()[0], cpus().length, config.limits?.max_load)) {
    hold(ctx, null, 'time', '', Date.now() + 60000);
    waitLine(ctx, DRY ? 'the machine is busy: a real run would wait for a lower load' : 'the machine is busy: the launch waits for a lower load');
    if (!DRY) return;
  }
  if (!DRY && Object.keys(config.lines).length > 1) {
    // A step that may raise an adr, a decision-log or a bug takes ids too: it holds the lock, and a
    // number it takes that another line already gives is renumbered after it (noticeIdClashes).
    const raises = lib.stepMatches(ctx.set.raising, step);
    const takes = lib.takesIds(step, { rule: config.line_branches, raises });
    const holder = takes ? takeIdLock(ctx) : null;
    if (holder) { hold(ctx, step, 'time', `line ${holder} is taking new ids`, Date.now() + 30000); waitLine(ctx, `${S(step.key)} waits: line ${holder} is taking new ids`); return 'held'; }
    // A step that may raise sees the other lines' ids too (1.2.7, R2-24), unless it moves into a WIP limit.
    lineBranches(ctx, lib.wantsLineBranches(step, { rule: config.line_branches, raises, limited: lib.limitedMove(step, element, memoryYaml) }));
  }

  // A step resumed after a park or a reject is told why; every step is told how it completes.
  let returned = null;
  if (element.type !== 'plan') {
    const history = wf(line.checkout, ['memory', 'history', element.id]);
    try { returned = lib.lastReturn(JSON.parse(history.stdout.slice(history.stdout.indexOf('{'))).entries); } catch { returned = null; }
  }
  // A red amendment (asked by the return's reasons, or ordered by the approver) runs instead of the
  // frontier step, as red: the frontier step resumes on the next run.
  const due = AMEND_ORDER ?? lib.amendmentDue({ step, returned, records, elementRef: element.ref });
  const amend = due ? { by: 'the review', ...due } : null;
  if (amend) {
    if (!amend.decision || !amend.files.length) throw new Error('--red-amend needs --files <file>[,<file>…] and --because <decision id>');
    step = lib.amendmentStep(step, redChecks(line, step.workflow));
  }
  const asked = amend ? null : lib.askedAmendment(records, element.ref);
  const amendedAsk = asked ? lib.amendmentAfter(records, element.ref, { timestamp: asked.at }) : null;
  // The step is told of an amendment asked by its own request, by the return it resumes after, or
  // (any asker, the approver's order first) one later than the task's last green or refactor run.
  const sinceWork = amend || !['green', 'refactor'].includes(step.phase) ? null : lib.amendmentSinceWork(records, element.ref);
  const amended = amend ? null : (amendedAsk ? { ...amendedAsk, asked: `${asked.phase} (run ${asked.run})` }
    : lib.amendmentAfter(records, element.ref, returned) ?? (sinceWork ? { ...sinceWork, since: true } : null));
  const picked = lib.pickAdapter(config, line, step.role, ctx.team);
  // The adapter (command, arguments, sandbox) comes from the runner's home, never the checkout (H2).
  const manifestFileOf = (name) => {
    const file = ['custom', 'built-in'].map((kind) => join(HOME_REPO, '.wingfoil/agents', kind, `${name}.yaml`)).find(existsSync);
    if (!file) throw new Error(`adapter manifest '${name}' not found under ${HOME_REPO}/.wingfoil/agents/`);
    return file;
  };
  const fallbacks = ctx.set.fallbackAdapters;
  const limitOf = (name) => lib.limitKey(name, yaml.load(readFileSync(manifestFileOf(name), 'utf8'))?.command, fallbacks);
  // At its usage limit an adapter waits, or hands the step to its stand-in in config fallback_adapters (1.2.20, RQ3), or
  // the step to another agent entry in config fallback_agents (1.2.21, RQ3 as corrected).
  const atLimit = lib.agentAtLimit(picked, { role: step.role, team: ctx.team, fallbackAgents: ctx.set.fallbackAgents, fallbackAdapters: fallbacks, heldUntil: (name) => limitHeld(ctx, limitOf(name)) });
  const hhmm = (ms) => lib.logStamp(new Date(ms)).slice(11, 16);
  const waitForLimit = (held, why) => {
    const what = limitOf(picked.adapter).replace(/^adapter-/, '');
    hold(ctx, step, 'time', `${what} at its usage limit`, held);
    waitLine(ctx, `${S(step.key)}: ${what} is at its usage limit${fallbacks[picked.adapter] ? `, and so is ${fallbacks[picked.adapter]}` : ''}${why ? `; ${why}` : ''}: its launches wait until ${hhmm(held)}`);
    return 'held';
  };
  if (atLimit.held) return waitForLimit(atLimit.held, atLimit.why);
  const { agent, adapter } = atLimit;
  const identity = { name: agent, email: ctx.agentEmail(agent) };
  const manifestFile = manifestFileOf(adapter);
  const manifest = yaml.load(readFileSync(manifestFile, 'utf8'));
  if (atLimit.standIn) {
    // A stand-in never runs a step distinct_from keeps from it (a reviewer of its own code): the step waits for the limit.
    const conflict = lib.standInConflict(records, element.ref, step.distinctFrom, agent);
    if (conflict) return waitForLimit(atLimit.until, `its stand-in ${conflict}`);
    print(ctx, `${S(step.key)}: ${atLimit.standIn} is at its usage limit until ${hhmm(atLimit.until)}: this launch runs as ${agent} on ${adapter} (fallback_agents)`);
  } else if (atLimit.fallback) print(ctx, `${S(step.key)}: ${atLimit.fallback} is at its usage limit: this launch runs on ${adapter} (fallback_adapters)`);
  const session = manifest.session?.id === 'assign' ? randomUUID() : null;
  const who = { agent, adapter, role: step.role, line };
  const newSession = manifest.session?.resume?.supported === false;
  const violation = lib.distinctViolation(records, element.ref, step.distinctFrom, { ...who, session, newSession });
  if (violation) {
    notice(ctx, { key: `distinct-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `distinct_from: ${violation}`, command: lib.distinctUnblock({ config, line, step }) });
    hold(ctx, step, 'approver', 'distinct_from');
    return 'held';
  }
  // Manual checks (1.2.19): the agent confirms them in its answer, but the ones config manual_checks.hold names wait
  // for the approver, who confirms them with gate.mjs before the launch. One confirmation lets one launch through.
  const bindingsNow = homeBindings();
  const manualTokens = [...new Set([...(step.checks?.pre ?? []), ...(step.checks?.post ?? [])].map((c) => c.token).filter((t) => lib.checkBindingKind(bindingsNow[t]) === 'manual'))];
  const heldTokens = manualTokens.filter((t) => lib.tokenMatches(ctx.set.manualHold, t));
  const confirmKey = lib.confirmKey(line.name, step);
  // The confirmations this instance already used: each lets it launch once (1.2.27, one notice for all the instances).
  const usedHere = new Set(records.filter((r) => lib.parseNotes(r.notes).instance === String(step.instance).replace(/\s+/g, '_')).map((r) => lib.parseNotes(r.notes).confirmed).filter(Boolean));
  const confirmation = heldTokens.length ? lib.confirmationOf(readLedger(), [confirmKey, lib.legacyConfirmKey(line.name, step)], usedHere) : null;
  // A step that could not launch anyway is not asked to confirm (1.2.30, a project's report: confirmations asked for
  // steps another rule held): the side-effect-free state check runs first. A phase in hand_records.launch_after may
  // still launch for a rework, so it keeps the order of 1.2.29.
  if (heldTokens.length && confirmation?.ruling !== 'approve' && !(ctx.config.hand_records?.launch_after ?? []).includes(step.phase)) {
    const earlyHandSet = Boolean(ctx.config.hand_records?.set_state && lib.handSetState(step));
    const earlyPolicy = lib.submitPolicy({ step, element, memoryYaml, approval: lib.phaseApproval(workflowPhases(line.checkout, step.workflow), step.phase), handSet: earlyHandSet, cli: CLI, scripts: {}, sync: [] });
    if (lib.unreachableState(step, { submits: earlyPolicy.own, handSet: earlyHandSet })) {
      notice(ctx, { key: `state-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `${step.key} must move ${element.ref} out of ${element.status ?? 'its state'}, and no action of its phase lets its launch do it (an element.set_state that is no plain submit, no memory.submit): the step is not launched, and its manual checks are not asked`, command: `give ${step.workflow}.${step.phase} a memory.submit action, or turn on hand_records.set_state in config/runner.yaml (cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --check-config lists such phases); then run the line again` });
      hold(ctx, step, 'approver', 'its launch cannot move its element');
      return 'held';
    }
  }
  if (heldTokens.length && confirmation?.ruling !== 'approve') {
    // A rejected confirmation waits for the element to change before it is asked again (1.2.30, manual_checks.reask:
    // change): the step is held without a new notice.
    if (confirmation && ctx.set.manualReask === 'change') {
      const file = memoryFileById(line.checkout, element.type, element.id);
      const committed = file ? sh('git', ['-C', line.checkout, 'log', '-1', '--format=%cI', '--', relative(line.checkout, file)]).stdout.trim() : '';
      const recorded = records.filter((r) => r.element === element.ref).map((r) => lib.parseNotes(r.notes).at).filter(Boolean).sort().at(-1) ?? '';
      const changedAt = [committed, recorded].filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
      if (!lib.reaskDue({ confirmation, reask: 'change', changedAt })) {
        hold(ctx, step, 'approver', `manual checks rejected by ${confirmation.notice}: asked again once ${element.id} changes`);
        return 'held';
      }
    }
    const before = confirmation ? ` (${confirmation.notice} rejected them: ${confirmation.reason}; confirm them again once they hold)` : '';
    notice(ctx, { key: confirmKey, element: element.ref, reason: `${step.key} waits for the approver to confirm its manual checks: ${heldTokens.join(', ')} (one confirmation for every ${step.key} of line ${line.name}, each launches once)${before}`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/gate.mjs --line ${lib.shellWord(line.name)} {id} --reason "<what you checked>" [--reject]` });
    hold(ctx, step, 'approver', 'manual checks wait for the approver');
    return 'held';
  }
  const confirmedTokens = heldTokens; // reached only when the approver confirmed them

  // The hand records of a step that moves its element out of a waiting state (1.2.25, config hand_records): written by the
  // runner before the launch; a step their state was all it waited for closes, and nothing is launched for it.
  if (!DRY && ctx.config.hand_records && !lib.stepMatches(ctx.set.integrate, step)) {
    // A review the runner submits writes its syncs after that submit, on accept (1.2.29, a project's report: a parked
    // review left the bugs in-review).
    const written = writeHandRecords(ctx, step, element, { sync: !lib.runnerSubmits(step), vars: { reject: lastReject(line.checkout, element) } });
    for (const subject of written) log(ctx, `${S(step.key)}: ${subject} (hand record, written by the runner)`);
    // A record the runner could not fill (1.2.27): the step waits for the approver, who looks at the element's history.
    if (written.missing.length) {
      const what = written.missing.map((m) => `"${m.subject}" (needs ${m.missing.map((n) => `{${n}}`).join(', ')})`).join('; ');
      notice(ctx, { key: `hand-record-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `${step.key} waits: hand record(s) ${what} not written, ${element.id} has no such commit in its history`, command: `git -C ${lib.shellWord(line.checkout)} log --oneline -10 -- ${lib.shellWord(relative(line.checkout, memoryFileById(line.checkout, element.type, element.id) ?? '.'))}` });
      hold(ctx, step, 'approver', 'a hand record waits for a value');
      return 'held';
    }
    if (written.length && !lib.nextStep(wingfoil(line.checkout, ['workflow', 'next', step.instance], lineEnv).value, step.key)) {
      // A phase that does its rework after a reject or a park (1.2.29, config hand_records.launch_after): its record is
      // written and the step is still launched, its state evidence being there already.
      const rework = (ctx.config.hand_records.launch_after ?? []).includes(step.phase) && lastReject(line.checkout, element);
      if (!rework) {
        hold(ctx, step, 'left-out', 'closed by its hand records');
        log(ctx, `${S(step.key)}: closed by its hand records, nothing to launch`);
        return 'held';
      }
      step = { ...step, evidence: { ...step.evidence, missing: (step.evidence?.missing ?? []).filter((k) => k !== 'state') } };
      log(ctx, `${S(step.key)}: its hand records are written and it is launched for the rework after ${String(rework).slice(0, 12)} (hand_records.launch_after)`);
    }
  }
  // What the launch may submit (1.2.29): its own element when the phase moves it, by memory.submit or by an
  // element.set_state that is a plain submit; the elements it adds; the elements a declared sync_state names.
  const handSet = Boolean(ctx.config.hand_records?.set_state && lib.handSetState(step));
  const approvalOf = lib.phaseApproval(workflowPhases(line.checkout, step.workflow), step.phase);
  const cliScripts = (() => { try { return lib.cliScripts(JSON.parse(readFileSync(join(line.checkout, 'package.json'), 'utf8'))); } catch { return {}; } })();
  const syncIds = syncTargets(line.checkout, step, element);
  const policy = lib.submitPolicy({ step, element, memoryYaml, approval: approvalOf, handSet, cli: CLI, scripts: cliScripts, sync: syncIds });
  // A step whose launch cannot move its element (1.2.29): held with a notice, not launched until errors_in_a_row.
  if (lib.unreachableState(step, { submits: policy.own, handSet })) {
    notice(ctx, { key: `state-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `${step.key} must move ${element.ref} out of ${element.status ?? 'its state'}, and no action of its phase lets its launch do it (an element.set_state that is no plain submit, no memory.submit): the step is not launched`, command: `give ${step.workflow}.${step.phase} a memory.submit action, or turn on hand_records.set_state in config/runner.yaml (cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --check-config lists such phases); then run the line again` });
    hold(ctx, step, 'approver', 'its launch cannot move its element');
    return 'held';
  }
  // The worktree only now (1.2.25): a step held above (distinct_from, manual checks) made one, a task branch and an npm ci
  // for nothing, and the worktrees of tasks that may never start piled up.
  const worktree = worktreeFor(ctx, element);
  const stateRef = git(line.checkout, ['rev-parse', 'HEAD']);
  // The run this launch picks up from, blocked or rejected before (1.2.15, C5): in the record's notes.
  const resumes = lib.resumedRun({ records, step, element: element.ref, line: line.name });
  const resumedRecord = records.find((r) => r.id === resumes);
  const failedChecks = resumedCheckFailures(ctx, resumedRecord);
  // A failed check that asked for a merge (1.2.27, a project's report): the runner merges that branch into the task's
  // branch itself before the attempt; on a conflict the step waits for the approver instead of launching for nothing.
  if (!DRY && resumedRecord && worktree.path !== line.checkout) {
    // The record's reason when the check's output is gone: its `_` may be a space or the name's own (1.2.29).
    const fromNotes = () => lib.askedMergeInNotes(lib.parseNotes(resumedRecord.notes).reason).find((name) => lib.safeRef(name) && sh('git', ['-C', worktree.path, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`]).status === 0) ?? null;
    const branch = lib.askedMerge(failedChecks.map((c) => c.tail)) ?? fromNotes();
    if (branch) {
      const merged = mergeAsked(ctx, worktree, branch);
      if (merged.held) {
        notice(ctx, { key: `merge-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `${step.key}: a check asked to merge ${branch} into ${worktree.branch}, and the merge ${merged.why}: merge it by hand in the worktree, then --resume`, command: `cd ${lib.shellWord(worktree.path)} && git merge --no-ff ${lib.shellWord(branch)}` });
        hold(ctx, step, 'approver', `the merge of ${branch} waits for the approver`);
        return 'held';
      }
      if (merged.done) log(ctx, `${S(step.key)}: merged ${branch} into ${worktree.branch}, as the failed check of ${resumes} asked (written by the runner)`);
    }
  }
  const liveResults = DRY ? [] : runLiveChecks(ctx, step, worktree.path);
  if (liveResults.length) guardAfterAgentCode(ctx, worktree.path);
  // A live check that blamed the machine (1.2.28, a project's report: a suite stopped by the machine's load reached the
  // reviewer as a red result, and two rejections halted the line on the code): the step is not launched and the line
  // halts at once, as for a bound check; --resume runs the live checks again.
  const machine = liveResults.filter((r) => !r.ok && r.environment);
  if (machine.length) {
    ctx.halted = true;
    notice(ctx, { key: `halt-${line.name}-environment`, element: element.ref, reason: `the live checks of ${step.key} reported a fault of the machine, not of the code (${machine.map((r) => `${r.name}: ${r.environment}`).join('; ').slice(0, 300)}): fix the environment, then --resume; ${step.key} was not launched`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --resume` });
    hold(ctx, step, 'line', 'a live check blamed the machine');
    return 'held';
  }
  const lastOther = records.filter((r) => r.element === element.ref && r.phase !== step.phase && r.result === 'completed').at(-1);
  // The approver's rulings come from the signed ledger gate.mjs and --close write in the state folder,
  // never from commit messages or notices an agent could write (M2).
  const ledger = readLedger();
  const rulings = lib.ledgerGateRulings(ledger, { line: line.name, instance: step.instance, element: element.ref, since: lib.parseNotes(lastOther?.notes).at ?? null });
  const decisions = lib.ledgerDecisions(ledger, { line: line.name, element: element.id, phase: step.phase, since: lib.parseNotes(lastOther?.notes).at ?? null });
  // What the approver decided since the step last stopped: after a return, or after its last run
  // ended blocked (what it raised was ruled meanwhile); and how they closed that run's notice.
  const lastOwn = records.filter((r) => r.element === element.ref && r.phase === step.phase).at(-1);
  const stoppedAt = returned?.timestamp ?? (lastOwn?.result === 'blocked' ? lib.parseNotes(lastOwn.notes).at ?? null : null);
  const decided = stoppedAt && element.type === 'task' ? lib.decidedSince(stoppedAt, settlingElements(line, memoryYaml, element)) : [];
  const closedBlock = lastOwn?.result === 'blocked' ? lib.ledgerClose(ledger, { line: line.name, key: `blocked-${line.name}-${lastOwn.id}` }) : null;
  const unblocked = closedBlock?.how ? { id: closedBlock.notice, how: closedBlock.how } : null;
  const exit = lib.exitLine(step, element, lib.nextState(memoryYaml, element.type, element.status), { submits: policy.own });
  // The request this instance serves (--requests, 1.2.9): its text goes to the instance's steps until one
  // of them has completed, so a first step that failed and runs again still gets it.
  const request = requestFor(ctx, step.instance);
  // What the phase asks, in the workflow's words (1.2.15): the frontier gives the actions, not the description.
  const phase = amend ? null : phaseText(ctx, line, step);
  const requestText = request && !records.some((r) => r.result === 'completed' && lib.parseNotes(r.notes).instance === step.instance) ? request : null;
  const placeholders = ctx.set.noticePaths === 'relative' ? lib.promptPlaceholders({ home: HOME_REPO, checkout: line.checkout, line: line.name, worktree: worktree.path, worktrees: line.worktrees }) : null;
  const trailerEmail = lib.coAuthorEmail(ctx.set.coAuthorEmails, { agent, adapter, email: identity.email });
  const prompt = lib.buildPrompt({ manual: manualTokens.filter((t) => !confirmedTokens.includes(t)), confirmed: confirmedTokens, request: requestText, placeholders, project: ctx.project, step, element, line, worktree: worktree.path, checkout: line.checkout, branch: worktree.branch, stateRef, returned, decided, exit, author: { email: trailerEmail, model: lib.adapterModel(manifest) }, amend, amended: amended ? { id: amended.id, head: lib.parseNotes(amended.notes).head, asked: amended.asked ?? null, since: amended.since ?? false } : null , push: Boolean(config.push), integrate: lib.stepMatches(ctx.set.integrate, step), raising: lib.stepMatches(ctx.set.raising, step), sessionContext: ctx.set.sessionContext, phase, cli: CLI.join(' '), rulings, decisions, unblocked, merge: ctx.set.merge, elementPath: elementFile(line.checkout, element.type, element.id), liveResults, failedChecks, runsTests: ctx.set.testCommand.join(' '), versions: lib.versionCommands(CLI), lineBranchNames: Object.entries(config.lines).filter(([n]) => n !== 'trunk').map(([, e]) => e.branch), coAuthor: ctx.set.coAuthor === 'agent' ? agent : null, directives: projectDirectives(line.checkout), update: ctx.set.update, minutes: lib.stepTimeout(config.limits, step), interrupted: worktree.path === line.checkout ? [] : lib.interruptedStashes(sh('git', ['-C', worktree.path, 'stash', 'list', '--format=%gd%x09%s']).stdout), rejectByFallback: lib.rejectsByFallback(config, step) });
  const mcp = lib.mcpValues(CLI);
  const tmp = mkdtempSync(join(tmpdir(), `${lib.MARK}-`));
  const mcpConfigText = lib.substitute([manifest.mcp?.template ?? ''], mcp)[0];
  const mcpFile = join(tmp, 'mcp.json');
  writeFileSync(mcpFile, mcpConfigText);
  const values = { bootstrap: prompt, mcp_config_file: mcpFile, mcp_config: mcpConfigText.trim(), session_id: session ?? '', worktree: worktree.path, checkout: line.checkout };
  const extra = structuredClone(config.adapter_extra_args?.[adapter] ?? { position: 'end', args: [] });
  const gitDir = existsSync(join(worktree.path, '.git')) ? git(worktree.path, ['rev-parse', '--absolute-git-dir']) : join(line.checkout, '.git', 'worktrees', basename(worktree.path));
  // The adapter's own permission fragment when it declares one (WingFoil 0.4), with the runner's
  // denies after it; else the runner's list of tools (1.2.5).
  const fragment = lib.adapterPermissions(manifest, step.role);
  // The folders the step reaches besides its worktree get the same denies (1.2.8): the line's
  // checkout and each --add-dir of the adapter's extra args, after their placeholders are filled.
  const roots = [...new Set([line.checkout, ...lib.addedDirs(lib.substitute(extra.args ?? [], values))].filter((r) => r && lib.resolveReal(r) !== lib.resolveReal(worktree.path)))];
  const access = { role: step.role, cli: CLI, scripts: cliScripts, sources: dna().paths?.sources ?? [], sourcesReadOnly: ctx.set.sourcesReadOnly, readDeny: ctx.set.readDeny?.[step.role] ?? [], roots, deny: [...ctx.set.deny, ...(ctx.set.denyByRole?.[step.role] ?? []), ...policy.denies, ...(tokenFileOf(config) ? [`Read(/${tokenFileOf(config)})`] : []), ...(githubTokenFileOf(config) ? [`Read(/${githubTokenFileOf(config)})`] : [])] };
  const toolArgs = fragment ? (manifest.command === 'claude' ? ['--disallowedTools', ...lib.runnerDenies(access)] : []) : lib.permissionArgs({ command: manifest.command, extra: [...ctx.set.extraTools, ...(ctx.set.extraByRole?.[step.role] ?? [])], ...access });
  extra.args = [...lib.withoutToolLists(extra.args ?? []), ...lib.worktreeGitArgs({ command: manifest.command, worktree: worktree.path, checkout: line.checkout, gitDir }), ...toolArgs, ...lib.codexFeatureArgs(manifest.command)];
  if (session) extra.args = [...extra.args, ...(manifest.session.assign_args ?? [])];
  const argv = lib.launchArgs(manifest, extra, values, fragment ?? []);
  const bypass = lib.bypassArgs(argv);
  if (bypass.length) { rmSync(tmp, { recursive: true, force: true }); throw new Error(`adapter ${adapter} would launch with ${bypass.join(' ')}, which turns the agent CLI's permission checks or sandbox off: the runner never launches it`); }
  // A Codex feature the runner turns off, turned back on by the adapter or the configuration (1.2.14).
  const reenabled = manifest.command === 'codex' ? lib.reenabledFeatures(argv) : [];
  if (reenabled.length) { rmSync(tmp, { recursive: true, force: true }); throw new Error(`adapter ${adapter} would launch with ${reenabled.join(' ')}, a Codex feature that reaches outside the sandbox and the runner's checks: the runner never launches it`); }
  // opencode (1.2.14): its argv checked, its config the runner's (lib.opencodeConfig), only in container mode.
  let opencode = null;
  if (manifest.command === 'opencode') {
    const problems = lib.opencodeArgProblems(argv);
    if (problems.length) { rmSync(tmp, { recursive: true, force: true }); throw new Error(`adapter ${adapter} cannot run under the runner: ${problems.join('; ')}`); }
    try { opencode = lib.opencodeConfig({ mcpText: mcpConfigText, project: config.opencode?.config }); } catch (error) { rmSync(tmp, { recursive: true, force: true }); throw new Error(`adapter ${adapter}: ${error.message}`, { cause: error }); }
  }
  if (DRY) {
    showVersion();
    console.log(JSON.stringify({ line: line.name, step: step.key, amend, instance: step.instance, element: element.ref, agent, adapter, model: lib.adapterModel(manifest), worktree: worktree.path, command: manifest.command, argv: argv.map((a) => (a === prompt ? '<prompt>' : a)) }, null, 2));
    console.log(`--- prompt ---\n${prompt}`);
    rmSync(tmp, { recursive: true, force: true });
    return;
  }

  const scripted = ctx.set.scripted && lib.stepMatches(ctx.set.integrate, step) && worktree.path !== line.checkout;
  // The commits the runner writes from here on are caused by this agent (1.2.25, co_author.runner_commits): they carry its pair.
  // A scripted integration launches no agent: its commits are the runner's own.
  ctx.attribution = ctx.set.runnerCommits && !scripted ? lib.attributionTrailers({ name: agent, email: trailerEmail, model: lib.adapterModel(manifest) }) : [];
  // opencode has no sandbox of its own: the runner launches it only in container mode (approver, 2026-12-03).
  if (!scripted && opencode && !CONTAINER) {
    rmSync(tmp, { recursive: true, force: true });
    notice(ctx, { key: `opencode-container-${line.name}-${adapter}`, element: element.ref, reason: `adapter ${adapter} runs opencode, which has no sandbox: the runner launches it only in container mode (--container)`, command: `run the line in its container (run.mjs --container --record-dir <dir>), or give ${step.key} another agent in config/runner.yaml` });
    hold(ctx, step, 'approver', 'opencode runs only in container mode');
    return 'held';
  }
  if (!scripted && opencode) closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `opencode-container-${line.name}-${adapter}`), 'the line runs in container mode');
  if (!scripted && refreshTaskBranch(ctx, step, worktree, element) === 'held') { rmSync(tmp, { recursive: true, force: true }); return 'held'; }
  const pre = runChecks(ctx, step.checks?.pre ?? [], worktree.path, element, {}, { confirmed: confirmedTokens });
  if (!DRY && (step.checks?.pre ?? []).length) guardAfterAgentCode(ctx, worktree.path);
  if (pre.some((c) => !c.ok)) {
    rmSync(tmp, { recursive: true, force: true });
    const failed = pre.filter((c) => !c.ok).map((c) => `${c.token}: ${c.why}`).join('; ');
    const machine = pre.some((c) => !c.ok && c.environment) ? ' (a fault of the machine, not of the code)' : '';
    notice(ctx, { key: `pre-${line.name}-${step.instance}-${step.key}`, element: element.ref, reason: `pre checks of ${step.key} fail${machine}: ${failed}`, command: `fix the cause, then the next run launches ${step.key}` });
    hold(ctx, step, 'approver', 'pre checks fail');
    return 'held';
  }
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `pre-${line.name}-${step.instance}-${step.key}`), 'the pre checks pass');
  if (confirmation) closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), confirmKey), `the approver confirmed the manual checks (${confirmation.notice})`);

  // An agent whose sandbox the machine cannot start is not launched (docs/setup.md): no attempt.
  const sandbox = lib.sandboxCheck(manifest.command, line, { setup: config.paths?.setup, home: HOME_REPO, exists: (f) => existsSync(f) });
  if (!scripted && sandbox && existsSync(sandbox.argv[1][0])) {
    const probe = sh(...sandbox.argv, { env: toolEnv() }); // the home's script, without credentials (N7)
    if (probe.status !== 0) {
      rmSync(tmp, { recursive: true, force: true });
      notice(ctx, { key: sandbox.key, element: element.ref, reason: sandbox.reason, command: sandbox.command });
      hold(ctx, step, 'approver', "the agent's sandbox does not start");
      return 'held';
    }
    closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), sandbox.key), "Codex's sandbox works");
  }

  const base = git(worktree.path, ['rev-parse', 'HEAD']);
  const checkoutBase = git(line.checkout, ['rev-parse', 'HEAD']);
  const statusBefore = elementStatus(line.checkout, element);
  const started = Date.now();
  // The time the machine was awake (1.2.29, a project's report: a 5.9 h step had 97 s of API time, the machine slept):
  // the monotonic clock stops while the machine is suspended, the wall clock does not.
  const awakeFrom = process.hrtime.bigint();
  // A failure the line had before any launch is behind this run, which got as far as a launch (1.2.15): closed now, not
  // after the step. A failure after a launch (a push) still closes only at the end of a run that does not fail.
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `failure-${line.name}-pre-`), 'the run got past the point where the line failed before');
  closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), lib.stepFailureKey(line.name, step)).filter((k) => k === lib.stepFailureKey(line.name, step)), 'the step got past the point where it failed before');
  // The Claude token (1.2.26, credentials.claude_token_file): read for a claude launch only, set in that child only. A
  // file the runner cannot trust or read halts the line before anything is paid for, naming the file to renew.
  let claudeToken = null;
  if (!scripted && !DRY && tokenFileOf(config) && Object.keys(lib.claudeCredentials({ command: manifest.command, token: 'x' })).length) {
    const read = readClaudeToken(config);
    if (read.error) {
      rmSync(tmp, { recursive: true, force: true });
      ctx.halted = true;
      notice(ctx, { key: `halt-${line.name}-auth`, element: element.ref, reason: `${read.error}; the line halts before ${step.key} is launched`, command: `fix the file (claude setup-token, then write the token there with mode 0600), then cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --resume` });
      hold(ctx, step, 'line', 'the Claude token file');
      return 'held';
    }
    claudeToken = read.token;
  }
  log(ctx, lib.launchLine(step, element, scripted ? 'the runner' : adapter).replace(step.key, S(step.key)));
  // The agent commits as its own identity (directive git-conventions), whatever the checkout's
  // git configuration says.
  const minutes = lib.stepTimeout(config.limits, step);
  // `timeout` signals the whole process group: the tests a killed agent left running die with it.
  ctx.launched = true;
  // The line acts again: a wait file written by an earlier run (blocked by N-…) no longer says what it does (1.2.15, C1).
  if (!DRY) { rmSync(plainFile(join(line.checkout, '.git', lib.markName('.waiting')), line.checkout), { force: true }); rmSync(waitStateFile(line.name), { force: true }); }
  if (!scripted) markLaunch(ctx);
  const agentEnvironment = lib.agentEnv(identityEnv(identity, { ...lib.withAliases({ LINE: line.name }), WINGFOIL_AGENT: identity.name, ...(opencode ? lib.opencodeEnv(tmp, opencode) : {}), ...lib.addedDirsEnv(manifest.command, argv) }), lib.claudeCredentials({ command: scripted ? null : manifest.command, token: claudeToken, inherited: INHERITED_CREDENTIALS }));
  const launch = scripted ? integrateScripted(ctx, step, element, worktree) : sh('timeout', ['-k', '30', `${minutes}m`, manifest.command, ...argv], { cwd: worktree.path, env: agentEnvironment, timeout: (minutes + 2) * 60000 });
  const duration = Date.now() - started;
  const awakeMs = Number((process.hrtime.bigint() - awakeFrom) / 1000000n);
  rmSync(tmp, { recursive: true, force: true });
  guardAfterAgentCode(ctx, worktree.path); // before any git after the agent: it can write the checkout's .git and the worktree's (N2, B)
  const out = lib.parseOutput(launch.stdout);
  let { result, reason } = launch.status === 0
    ? lib.parseResult(out.text)
    : { result: 'error', reason: lib.exitReason(launch, minutes, out.errorText) };
  if (result !== 'error' && out.isError) { result = 'error'; reason = out.errorText || 'the agent reported an error'; }
  const usageLimited = result === 'error' && !scripted && lib.usageLimit(`${reason}\n${out.errorText}\n${launch.stderr}`);
  if (usageLimited) writeFileSync(plainFile(limitFile(ctx, lib.limitKey(adapter, manifest.command, fallbacks)), line.checkout), String(Date.now() + lib.limitHoldMs(`${reason}\n${launch.stderr}`, config.limits?.usage_limit_wait_minutes ?? 30, config.limits?.usage_limit_max_minutes ?? 720)));

  // A command no role may run stops the line, whatever the run answered.
  const forbidden = scripted ? [] : lib.forbiddenCommands(out.commands, cliScripts);
  if (forbidden.length) { result = 'error'; reason = `forbidden command: ${forbidden[0].slice(0, 160)}`; }
  // A command permissions.deny names stops the line too (1.2.17): Claude Code refuses it, other CLIs are audited here.
  const deniedRun = scripted ? [] : lib.deniedCommands(out.commands, access.deny);
  // A memory submit the step does not hold (1.2.28): it moved the element past a phase that never ran, so the line
  // halts for the approver, as for a forbidden command. Claude Code refuses it (a refused try moved nothing); other
  // CLIs, with no per-command lists, are caught here.
  // Every CLI is audited, Claude Code included (1.2.29: a project's script that runs the CLI passed its denies).
  const existed = (id) => Object.keys(memoryYaml?.types ?? {}).some((type) => memoryFileById(line.checkout, type, id));
  const strayed = scripted ? [] : lib.straySubmits(out.commands, policy, { element, scripts: cliScripts, existed });
  if (!forbidden.length && strayed.length) { result = 'error'; reason = `memory submit ${strayed[0].id || '(no id)'} in ${step.key}, which its phase does not hold: ${String(strayed[0].command).slice(0, 160)}`; }
  else if (!forbidden.length && deniedRun.length) { result = 'error'; reason = `command denied by permissions.deny: ${deniedRun[0].slice(0, 160)}`; }
  // An opencode tool outside the runner's list, called or tried (execute, automation_*…), stops the line too (1.2.14).
  const offList = scripted || !opencode ? [] : lib.opencodeToolProblems(lib.streamSummary(launch.stdout).tools, opencode);
  if (offList.length) { result = 'error'; reason = `opencode tool outside the runner's list: ${offList.slice(0, 3).join(', ')}`; }
  const expected = lib.adapterModel(manifest);
  const wrongModel = !lib.modelMatches(out.model, expected);
  if (wrongModel) { result = 'error'; reason = `model ${out.model} reported, ${expected} expected by ${adapter}`; }
  const ranSession = out.session ?? session;
  const after = lib.distinctViolation(records, element.ref, step.distinctFrom, { ...who, session: ranSession });
  if (result === 'completed' && after) { result = 'error'; reason = `distinct_from: ${after}`; }
  // A step that created a new element of its own type instead of revising its element (1.2.20, RQ2) is blocked at once:
  // a retry would only add another, and finalize fails on the evidence until the line halts.
  if (result === 'completed' && !scripted) {
    const folder = lib.memoryDir(PATHS.memoryYaml, element.type);
    const added = folder ? sh('git', ['-C', line.checkout, 'diff', '--name-only', '--diff-filter=A', checkoutBase, 'HEAD', '--', folder]).stdout.split('\n').filter((f) => f.endsWith('.md')).map((f) => basename(f, '.md')) : [];
    const duplicate = lib.duplicateCreated({ element, step, returned, added });
    if (duplicate) { result = 'blocked'; reason = duplicate; }
  }

  // A reviewer step that moves the element (1.2.4, N7): the runner submits it after an answer
  // completed, while the element is where the step found it; a park stays a reject (below).
  if (result === 'completed' && !scripted && lib.runnerSubmits(step) && elementStatus(line.checkout, element) === statusBefore) {
    const beforeSubmit = git(line.checkout, ['rev-parse', 'HEAD']);
    const submitted = wingfoil(line.checkout, ['memory', 'submit', element.id], identityEnv(identity));
    if (submitted.status !== 0) { result = 'blocked'; reason = `memory submit ${element.id} after the review: ${firstLine(submitted)}`; }
    else {
      attributeCliCommit(ctx, line.checkout, beforeSubmit, identity);
      log(ctx, `${lib.elementLabel(element.ref)}: memory submit after the accepted review`);
      // The review's sync records, after the submit and on accept only (1.2.29).
      if (!DRY && ctx.config.hand_records?.sync_state) for (const subject of writeHandRecords(ctx, step, element, { setState: false })) log(ctx, `${S(step.key)}: ${subject} (hand record, written by the runner)`);
    }
  }

  const checksStarted = Date.now();
  // The post checks, and the pre manual checks the agent was to confirm in its answer (1.2.19).
  const attestPre = (step.checks?.pre ?? []).filter((c) => manualTokens.includes(c.token) && !confirmedTokens.includes(c.token));
  const checks = result === 'completed' ? runChecks(ctx, [...(step.checks?.post ?? []), ...attestPre], worktree.path, element, { base, model: expected, role: step.role, coAuthorEmail: trailerEmail === identity.email ? null : trailerEmail }, { answer: String(out.text ?? ''), confirmed: confirmedTokens, unchecked: scripted }) : [];
  if (checks.length) guardAfterAgentCode(ctx, worktree.path); // the checks ran the agent's code (C)
  // The live checks ran before the launch, for this step: their time is the step's checks' time too (1.2.15).
  const checksMs = Date.now() - checksStarted + liveResults.reduce((sum, c) => sum + (c.ms ?? 0), 0);
  // A red amendment changes only the files it names.
  if (amend && result === 'completed') {
    const outside = lib.amendmentScope(lib.nulPaths(git(worktree.path, ['diff', '-z', '--name-only', base, 'HEAD'])), amend.files);
    checks.push({ token: 'amendment-scope', ok: outside.length === 0, why: outside.length ? `changed outside the amendment: ${outside.join(', ')}` : '' });
  }
  // What a role may write (config role_scope): the step's commits and what it left uncommitted.
  const scope = worktree.path === line.checkout || scripted ? null : config.role_scope?.[step.role];
  let outside = [];
  if (scope && result === 'completed') {
    const committed = lib.nulPaths(sh('git', ['-C', worktree.path, 'log', '-z', '--no-merges', '--format=', '--name-only', 'HEAD', '--not', base, line.branch, '--']).stdout);
    const left = lib.porcelainZPaths(sh('git', ['-C', worktree.path, 'status', '--porcelain', '-z']).stdout);
    outside = [...new Set(lib.roleScopeProblems([...committed, ...left], scope.allow))];
    if (outside.length && scope.mode !== 'report') checks.push({ token: 'role-scope', ok: false, why: `${step.role} changed ${outside.slice(0, 5).join(', ')}` });
  }
  // A read-only role changes no source (1.2.8), whatever its CLI and wherever it wrote: in the
  // task's worktree or in the line's checkout, committed or not.
  // An integrating step brings the task's commits into the line: those are not the role's own.
  if (!scripted && result === 'completed' && (ctx.set.sourcesReadOnly ?? []).includes(step.role) && !lib.stepMatches(ctx.set.integrate, step)) {
    const sources = dna().paths?.sources ?? [];
    // NUL-separated (1.2.14, G-4): without -z git quotes a non-ASCII path and the prefix test misses it.
    const changed = (root, from, ...also) => [
      ...lib.nulPaths(sh('git', ['-C', root, 'log', '-z', '--no-merges', '--format=', '--name-only', 'HEAD', '--not', from, ...also, '--']).stdout),
      ...lib.porcelainZPaths(sh('git', ['-C', root, 'status', '--porcelain', '-z', '--untracked-files=all']).stdout),
    ];
    const inWorktree = lib.sourcesTouched(changed(worktree.path, base), sources);
    const inCheckout = worktree.path === line.checkout ? [] : lib.sourcesTouched(changed(line.checkout, checkoutBase, ...(worktree.branch ? [`refs/heads/${worktree.branch}`] : [])), sources);
    const touched = [...inWorktree, ...inCheckout.map((f) => `${f} (line checkout)`)];
    if (touched.length) checks.push({ token: 'sources-read-only', ok: false, why: `${step.role} changed sources: ${touched.slice(0, 5).join(', ')}${touched.length > 5 ? ', …' : ''}` });
  }
  // What a role may not read (config permissions.read_deny, 1.2.5). Claude Code is denied the paths
  // at the launch; the commands a CLI reports having run (Codex) are audited here, best effort.
  const readDeny = scripted ? [] : ctx.set.readDeny?.[step.role] ?? [];
  if (readDeny.length && result === 'completed') {
    const read = lib.readScopeCommands(out.commands, readDeny, { roots: [worktree.path, line.checkout] });
    if (read.length) checks.push({ token: 'read-scope', ok: false, why: `${step.role} read under ${readDeny.join(', ')}: ${read[0].slice(0, 120)}` });
  }
  // Nothing a step changed is left uncommitted, in the line's checkout or the task's worktree (1.2.2):
  // a checkout left dirty refuses every next transition and every ruling. Whatever the answer, the
  // files are named in a notice; a step that answered completed is check-failed as well.
  // Codex's own apps (codex_apps/github…) read with the account's credentials, outside the sandbox (1.2.14): the
  // runner turns them off; a call that still happened fails the step.
  const apps = scripted ? [] : lib.appsCalls(lib.streamSummary(launch.stdout).mcp);
  if (apps.length && result === 'completed') checks.push({ token: 'codex-apps', ok: false, why: `called Codex's apps, which the runner turns off: ${apps.slice(0, 3).join(', ')}` });
  const uncommitted = scripted ? [] : uncommittedAfter(ctx, worktree.path);
  if (uncommitted.length && result === 'completed') checks.push({ token: 'uncommitted', ok: false, why: `${uncommitted.slice(0, 5).join(', ')}${uncommitted.length > 5 ? ', …' : ''}` });
  // An integrating step that completed must leave the task's commits on the line's branch.
  if (result === 'completed' && lib.stepMatches(ctx.set.integrate, step) && worktree.path !== line.checkout && worktree.branch) {
    const cherry = sh('git', ['-C', line.checkout, 'cherry', line.branch, worktree.branch]).stdout;
    const missing = lib.integrationMissing({ cherry,
      merge: lib.notIntegrated(cherry).length ? sh('git', ['-C', line.checkout, 'merge-tree', '--write-tree', line.branch, worktree.branch]) : null,
      lineTree: git(line.checkout, ['rev-parse', `${line.branch}^{tree}`]) });
    // The commits on the line are not enough (1.2.25, a project's report): a revert after them takes the change away. The
    // files the task changed since its fork point (the first base a run of the element recorded) must not be back as
    // they were before it.
    const firstBase = records.filter((r) => r.element === element.ref).map((r) => r.state_ref).find(Boolean);
    const fork = !missing.length && firstBase ? sh('git', ['-C', line.checkout, 'merge-base', firstBase, worktree.branch]).stdout.trim() : '';
    const blob = (ref, file) => sh('git', ['-C', line.checkout, 'rev-parse', '-q', '--verify', `${ref}:${file}`]).stdout.trim() || null;
    const reverted = fork ? lib.revertedFiles(lib.nulPaths(sh('git', ['-C', line.checkout, 'diff', '-z', '--name-only', fork, worktree.branch, '--']).stdout)
      .map((file) => ({ file, fork: blob(fork, file), branch: blob(worktree.branch, file), head: blob(line.branch, file) }))) : [];
    checks.push({ token: 'integrated', ok: missing.length === 0 && reverted.length === 0,
      why: missing.length ? `${missing.length} commit(s) of ${worktree.branch} are not on ${line.branch} (${missing[0].slice(0, 8)})`
        : reverted.length ? `${line.branch} has ${reverted.length} file(s) of ${worktree.branch} back as they were before the task (a revert?): ${reverted.slice(0, 5).join(', ')}` : '' });
  }
  // An agent of a worktree step commits in its worktree, never on the line's branch in the checkout (1.2.25, a project's
  // report: a merge run by mistake from the checkout's shell). What the step's commits there changed, outside Memory, the
  // run records and the notices, fails the step; an integrating step merges there by design.
  if (!scripted && result === 'completed' && worktree.path !== line.checkout && !lib.stepMatches(ctx.set.integrate, step)) {
    const inCheckout = lib.nulPaths(sh('git', ['-C', line.checkout, 'log', '-z', '-m', '--first-parent', '--format=', '--name-only', `${checkoutBase}..HEAD`, '--']).stdout);
    const stray = lib.outsideFolders(inCheckout, [...memoryFolders(), PATHS.runs, ctx.set.notices]);
    if (stray.length) checks.push({ token: 'line-checkout', ok: false, why: `commits on ${line.branch} in the line's checkout changed ${stray.slice(0, 5).join(', ')}${stray.length > 5 ? ', …' : ''}: a worktree step commits in its worktree` });
  }
  const failed = checks.filter((c) => !c.ok);
  if (failed.length) { result = 'check-failed'; reason = failed.map((c) => `${c.token}: ${c.why}`).join('; '); }
  // A check that blamed the environment (1.2.26): still check-failed, so the element goes back as for any failed check
  // and the resumed step is told the output, but the record says env=1 and the line halts on it (lib.haltReason).
  // 1.2.28: the CI of a scripted integration too (integration.ci).
  const environmentFailed = failed.some((c) => c.environment) || Boolean(scripted && launch.environment);

  // A reviewer that parked the element rejected it, whatever its RESULT line says.
  const movedBack = lib.nextState(memoryYaml, element.type, elementStatus(line.checkout, element)) === statusBefore;
  if (lib.stepMatches(ctx.set.review, step) && result === 'completed' && movedBack) {
    result = 'rejected'; reason = reason || `returned to ${elementStatus(line.checkout, element)}`;
  }
  // The review's reject by the workflow's fallback (1.2.30, config review.reject_route: fallback, a project's report: a
  // park from in-progress reopens only start, and the task never reaches red again). WingFoil takes a phase's fallback
  // only when the element leaves a gate state backwards: the runner submits the element, so that the review holds the
  // in-review gate, then parks it back with the reviewer's reasons. The park needs `returns: {in-review: in-progress}`
  // in the project's memory.yaml; without it the element stays in review and the approver rejects it with one command.
  if (result === 'rejected' && !scripted && !DRY && lib.rejectsByFallback(ctx.config, step) && elementStatus(line.checkout, element) === statusBefore) {
    const why = (reason || 'rejected in review').slice(0, 1500);
    const beforeSubmit = git(line.checkout, ['rev-parse', 'HEAD']);
    const submitted = wingfoil(line.checkout, ['memory', 'submit', element.id], identityEnv(identity));
    if (submitted.status !== 0) {
      notice(ctx, { key: `review-reject-${line.name}-${element.id}`, element: element.ref, reason: `${step.key} rejected ${element.ref}, and the runner could not submit it to take the workflow's fallback: ${firstLine(submitted)}. The reviewer's reasons: ${why.slice(0, 300)}`, command: `fix the cause (a WIP limit of in-review?), then return ${element.ref} by hand: cd ${lib.shellWord(line.checkout)} && npx wingfoil memory park ${lib.shellWord(element.id)} --reason "<the reasons>"` });
    } else {
      attributeCliCommit(ctx, line.checkout, beforeSubmit, identity);
      const parked = wingfoil(line.checkout, ['memory', 'park', element.id, '--reason', why], lineEnv);
      if (parked.status === 0) log(ctx, `${lib.elementLabel(element.ref)}: rejected in review, submitted and parked back to ${elementStatus(line.checkout, element)} (review.reject_route: fallback)`);
      else notice(ctx, { key: `review-reject-${line.name}-${element.id}`, element: element.ref, reason: `${step.key} rejected ${element.ref}; the runner submitted it, and the park back was refused: ${firstLine(parked)} (memory.yaml needs returns: {${elementStatus(line.checkout, element)}: ${statusBefore}} for its type). The reviewer's reasons: ${why.slice(0, 300)}`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/gate.mjs --line ${lib.shellWord(line.name)} --element ${lib.shellWord(element.id)} --reject --reason ${lib.shellWord(why.slice(0, 200))}` });
    }
  }
  const head = git(worktree.path, ['rev-parse', 'HEAD']);

  // A done whose move is a hand record, integrated by the agent (1.2.27, a project's report: with integration.mode agent
  // no record moved the task, and every finalize was refused). Written after the agent's merge and its checks, on the
  // line's branch, the approved head being the task branch's head; the script integration writes them itself.
  if (result === 'completed' && !scripted && !DRY && ctx.config.hand_records?.set_state && lib.handSetState(step) && lib.stepMatches(ctx.set.integrate, step) && worktree.branch && worktree.path !== line.checkout) {
    const written = writeHandRecords(ctx, step, element, { vars: { approved: git(line.checkout, ['rev-parse', worktree.branch]), merge: git(line.checkout, ['rev-parse', 'HEAD']) } });
    for (const subject of written) log(ctx, `${S(step.key)}: ${subject} (hand record, written by the runner)`);
    if (!written.length) { result = 'blocked'; reason = `no hand record written for ${element.id} after the agent's integration: see the log`; }
  }

  // An integrated element's CI ref is not needed any more (1.2.27).
  if (result === 'completed' && lib.stepMatches(ctx.set.integrate, step)) dropCiRef(ctx, element);

  // A step whose evidence is a state, a created element or a produced file closes by itself once
  // the agent's commits are in: finalize only a step still on the frontier and still an agent's.
  if (result === 'completed') {
    const next = wingfoil(line.checkout, ['workflow', 'next', step.instance], lineEnv).value;
    const approval = lib.phaseApproval(workflowPhases(line.checkout, step.workflow), step.phase);
    const closing = lib.afterRunStep(next, step.key, { approval });
    // A step that now waits for the approver (a review submitted above) is left to its gate (1.2.20); a phase that
    // declares approval: is the approver's to finalize, recorded in the ledger so that the next runs hold it (1.2.25).
    if (closing === 'approver' && approval && !DRY) appendLedger({ kind: 'approval-due', line: line.name, instance: step.instance, step: step.key, element: element.ref, reentry: lib.nextStep(next, step.key)?.reentryCommit ?? null });
    if (closing === 'approver') log(ctx, `${S(step.key)}: waits for the approver now, left to its gate`);
    if (closing === 'finalize') {
      const beforeFinalize = git(line.checkout, ['rev-parse', 'HEAD']);
      const fin = wingfoil(line.checkout, ['workflow', 'finalize', step.instance, '--step', step.key], identityEnv(identity));
      if (fin.status !== 0) { result = 'error'; reason = `finalize: ${firstLine(fin)}`; } else attributeCliCommit(ctx, line.checkout, beforeFinalize, identity);
    }
  }

  const logFile = plainFile(join(line.checkout, PATHS.runs, `${element.id}.jsonl`), line.checkout);
  mkdirSync(dirname(logFile), { recursive: true });
  const own = existsSync(logFile) ? lib.parseRunRecords(readFileSync(logFile, 'utf8'), logFile) : [];
  const version = sh(manifest.command, manifest.version_args ?? ['--version']).stdout.trim().split('\n')[0];
  // Green or refactor may ask for a red amendment in its blocked answer: read from the full reason.
  const ask = result === 'blocked' && !amend && ['green', 'refactor'].includes(step.phase) ? lib.parseAmendment(reason) : null;
  // A step that answered blocked on what it raised or needs waits for those elements: the runner
  // holds the element itself until each is closed, whether or not the workflow has a gate over them
  // (1.2.5). Ids it cannot find, or ids already closed, hold nothing: the run opens a blocked notice.
  const named = result === 'blocked' && !ask && lib.stepMatches(ctx.set.raising, step) ? lib.raisedIds(reason) : null;
  const awaited = named ? lib.waitingIds(named, (id) => memoryState(line.checkout, memoryYaml, id), ctx.set.openStates) : null;
  const holds = Boolean(awaited && !awaited.unknown.length && awaited.open.length);
  const record = {
    id: lib.nextRunId(own, element.id, step.phase), element: element.ref, workflow: step.workflow, phase: step.phase,
    role: step.role, mode: step.mode ?? 'fresh', agent: scripted ? 'runner' : agent, adapter: scripted ? 'script' : adapter, agent_version: scripted ? lib.NOT_REPORTED : version || lib.NOT_REPORTED,
    model: out.model, session: scripted ? lib.NOT_REPORTED : ranSession ?? lib.NOT_REPORTED, tokens: out.tokens,
    wingfoil: wf(line.checkout, ['--version']).stdout.trim() || lib.NOT_REPORTED,
    state_ref: base, duration_ms: duration, exit_status: launch.status ?? `signal:${launch.signal ?? 'SIGKILL'}`,
    result, notes: lib.formatNotes({ line: line.name, week, at: now(), started: new Date(started).toISOString(), check_ms: checksMs, changed: sh('git', ['-C', worktree.path, 'diff', '--shortstat', base, head]).stdout.trim().replace(/[^0-9,]+/g, '-'), step: step.key, instance: step.instance, request: request ? `${request.index}/${request.count}` : undefined, head, amend: amend?.decision, held: holds ? awaited.open.join(',') : undefined, limit: usageLimited ? 1 : undefined, env: environmentFailed ? 1 : undefined, outside: outside.length || undefined, ask: lib.askNote(ask), checks: checks.map((c) => `${c.token}:${c.ok ? (c.manual ?? 'pass') : 'fail'}`).join(','), confirmed: confirmation?.notice, fallback: atLimit.fallback ?? undefined, stands_in: atLimit.standIn ?? undefined, primary_until: atLimit.standIn ? new Date(atLimit.until).toISOString() : undefined, live: lib.liveNote(liveResults), resumes: resumes ?? undefined, reason: ctx.set.noticePaths === 'relative' ? lib.publicText(reason, noticePlaces(ctx)) : reason }),
  };
  appendFileSync(logFile, lib.runRecordLine(record));
  ctx.lastLaunch = { step: step.key, element: element.ref, run: record.id, result, tokens: out.tokens, duration_ms: duration };
  try {
    journalStep(ctx, { record, step, element, request, agent, adapter, scripted, manifest, manifestText: readFileSync(manifestFile, 'utf8'), argv: argv.map((a) => (a === prompt ? '<prompt.md>' : a)), prompt, mcpConfigText, fragment, denies: toolArgs, minutes, envNames: Object.keys(agentEnvironment).sort(), worktree, session: ranSession, statusBefore, out, launch, expected, checks, pre, liveResults, version, awakeMs });
  } catch (error) { print(ctx, `journal: ${error.message}`); }
  if (RECORD_DIR) {
    // The caller's copy of the launch (R4): the record, the agent's whole stream, its exit; private,
    // and never written through a link (1.2.2, C-4).
    lib.writeRecordFile(RECORD_DIR, `${record.id.replaceAll('/', '_')}.json`, `${JSON.stringify(lib.launchRecord({ record, line: line.name, step, adapter: record.adapter, model: out.model, stdout: launch.stdout, stderr: launch.stderr, request: request ? { index: request.index, count: request.count, set: request.set } : null }), null, 2)}\n`);
  }
  commit(ctx, [join(PATHS.runs, `${element.id}.jsonl`)], lib.recordSubject(record), identity);
  if (line.name !== 'trunk' && Object.keys(config.lines).length > 1) { lineBranches(ctx, false); noticeIdClashes(ctx, stateRef); }
  log(ctx, `${S(step.key)} ${lib.outcomeLine({ result, reason, durationMs: duration, tokens: out.tokens })}`);

  // A failed post check after the step moved its element returns it: the step comes back onto the
  // frontier and is told why (lib.lastReturn), instead of the next step going on past the check.
  const statusAfter = elementStatus(line.checkout, element);
  const back = lib.checkReturn({ failed, statusBefore, statusAfter, type: element.type, memoryYaml });
  if (back === 'park') {
    const parked = wingfoil(line.checkout, ['memory', 'park', element.id, '--reason', lib.checkReturnReason(step.key, record.id, failed)], lineEnv);
    if (parked.status === 0) log(ctx, `${lib.elementLabel(element.ref)} parked back from ${statusAfter}: a post check failed`);
    else notice(ctx, { key: `check-failed-${line.name}-${record.id}`, element: element.ref, reason: `${step.key} moved ${element.ref} to ${statusAfter}, then failed its post checks (${reason}); the park was refused: ${firstLine(parked)}`, command: `fix the step's commits, return ${element.ref} by hand (its history: cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --read memory history ${lib.shellWord(element.id)}), then close this notice` });
  } else if (back === 'notice') {
    notice(ctx, { key: `check-failed-${line.name}-${record.id}`, element: element.ref, reason: `${step.key} moved ${element.ref} to ${statusAfter}, then failed its post checks: ${reason}`, command: `fix the step's commits, return ${element.ref} by hand (its history: cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --read memory history ${lib.shellWord(element.id)}), then close this notice` });
  }

  // A step that left files uncommitted waits on a notice that names them (1.2.2); the next run of the
  // same step that leaves nothing behind closes it.
  const leftBefore = scripted ? [] : lib.openNoticeKeys(noticesText(ctx), `uncommitted-${line.name}-${element.id}/${step.phase}/`);
  if (leftBefore.length && !uncommitted.length && !uncommittedAfter(ctx, worktree.path).length) closeNotices(ctx, leftBefore, 'nothing is left uncommitted');
  // An amendment the step prepared (1.2.22, a project's report: a step could not hand one to gate.mjs --amend, which
  // wants the element's file uncommitted, without the uncommitted-files notice): the element's own file, alone.
  const amendWhy = result === 'blocked' && !ask ? lib.amendProposal(reason) : null;
  const ownFile = amendWhy ? elementFile(line.checkout, element.type, element.id) : null;
  const amendOnly = Boolean(amendWhy) && lib.amendLeftOnly(uncommitted, ownFile ? relative(line.checkout, ownFile) : null);
  if (amendOnly) notice(ctx, { key: `amend-${line.name}-${record.id}`, element: element.ref, reason: `amendment proposed (run ${record.id}): ${amendWhy}; ${relative(line.checkout, ownFile)} holds it, uncommitted, and the line waits until it is committed or dropped`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/gate.mjs --line ${lib.shellWord(line.name)} --element ${lib.shellWord(element.id)} --amend --reason "<ruling>" (it shows the diff; run it again with --diff <hash> to commit it, or drop it: ${lib.approverGit({ home: HOME_REPO, line: line.name, checkout: line.checkout, commands: [['restore', '--', relative(line.checkout, ownFile)]] })})` });
  if (uncommitted.length && !amendOnly) {
    const files = uncommitted.map((f) => f.replace(/^checkout:/, `${line.checkout}/`).replace(/^worktree:/, `${worktree.path}/`));
    notice(ctx, { key: `uncommitted-${line.name}-${record.id}`, element: element.ref, reason: `${step.key} left uncommitted files${result === 'check-failed' && failed.some((c) => c.token === 'uncommitted') ? ' after answering completed, so it is recorded as check-failed' : ` (it answered ${result})`}: ${uncommitted.slice(0, 8).join(', ')}${uncommitted.length > 8 ? ', …' : ''}`, command: `look at ${files.length === 1 ? 'the file' : 'the files'} (${lib.approverGit({ home: HOME_REPO, line: line.name, checkout: line.checkout, commands: [['status', '--short']] })}); commit what belongs to ${element.ref} (a Memory body edit included) or discard it, then run the line again: the step runs again and this notice closes when nothing is left uncommitted` });
  }
  // A step that raised elements or wrote needs is held by dev-loop's gates, not by a notice; approvals have theirs.
  // nor is one that asked for a red amendment: the runner launches it on the next run.
  // A step that asks for the approver's ruling waits on a decision notice, ruled with gate.mjs.
  const question = result === 'blocked' && !ask ? lib.decisionQuestion(reason) : null;
  if (question) notice(ctx, { key: `decision-${line.name}-${record.id}`, element: element.ref, reason: `decision (run ${record.id}): ${question}`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/gate.mjs --line ${lib.shellWord(line.name)} {id} --reason "<ruling>" [--reject]` });
  if (holds) log(ctx, `${lib.elementLabel(element.ref)} waits for ${lib.elementList(awaited.open)}: not launched again before ${awaited.open.length > 1 ? 'they are' : 'it is'} closed`);
  const unheld = named && !holds ? (awaited.unknown.length ? `; ${awaited.unknown.join(', ')} not found, so nothing holds the step` : '; what it names is already closed, so nothing holds the step') : '';
  if (result === 'blocked' && !question && !holds && !ask && !amendOnly && !environmentFailed) notice(ctx, { key: `blocked-${line.name}-${record.id}`, element: element.ref, reason: `blocked (run ${record.id}): ${reason}${unheld}`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --close {id} --how "<what solved it>"` });
  if (result === 'blocked' && element.type === 'task' && lib.raisedIds(reason)) {
    const own = needsTheTaskRaised(line.checkout, element);
    if (own.length) notice(ctx, { key: `needs-raised-${line.name}-${element.id}`, element: element.ref, reason: `the needs of ${element.ref} list what the task raised (${own.join(', ')}): the gate over needs waits for elements no step can write`, command: `remove those ids from the task's needs in ${lib.shellWord(relative(line.checkout, elementFile(line.checkout, element.type, element.id)))}, then cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/gate.mjs --line ${lib.shellWord(line.name)} --element ${lib.shellWord(element.id)} --amend --reason "<why>"` });
  }
  if (offList.length) { ctx.halted = true; notice(ctx, { key: `halt-${line.name}-opencode-tools-${record.id.replaceAll('/', '-')}`, element: element.ref, reason: `${step.key} called opencode tools outside the runner's list: ${offList.slice(0, 5).join(', ')}`, command: `look at the run's journal, then cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --resume` }); }
  if (!forbidden.length && strayed.length) { ctx.halted = true; notice(ctx, { key: `halt-${line.name}-submit-${record.id.replaceAll('/', '-')}`, element: element.ref, reason: `${step.key} ran memory submit ${strayed.map((s) => s.id || '(no id)').join(', ')}, which its phase does not hold: ${strayed.length === 1 ? 'that element' : 'those elements'} may now be past a phase that never ran; look at the state (npx wingfoil memory history ${strayed[0].id || element.id}) and move it back if needed`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --resume` }); }
  if (forbidden.length) { ctx.halted = true; notice(ctx, { key: `halt-${line.name}-forbidden-${record.id.replaceAll('/', '-')}`, element: element.ref, reason: `${step.key} ran a command no role may run: ${forbidden[0].slice(0, 160)}`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --resume` }); }
  if (wrongModel) notice(ctx, { key: `halt-${line.name}-model-${adapter}`, element: element.ref, reason, command: `check adapter ${adapter} and the tier mapping of line ${line.name}, then node scripts/runner/run.mjs --line ${lib.shellWord(line.name)} --resume` });
  const haltAfter = lib.haltReason({ line, records: [...records, record], limits: config.limits, element: element.ref, resumedAt, repo: HOME_REPO, tokenFile: tokenFileOf(config) });
  if (haltAfter) ctx.halted = true;
  if (haltAfter) notice(ctx, { key: haltAfter.key, element: element.ref, reason: haltAfter.reason, command: haltAfter.command });
  if (config.push) {
    // The runner pushes, never the agent: the line's branch with its release tags, and after a
    // completed sync or branch step on the trunk the lines' branches it wrote.
    pushOrigin(ctx, ['--follow-tags'], [line.branch]);
    if (result === 'completed' && line.name === 'trunk' && lib.needsPush(step, config.push_workflows)) {
      const names = Object.entries(config.lines).filter(([n]) => n !== 'trunk').map(([, e]) => e.branch);
      const sha = (ref) => { const r = sh('git', ['-C', line.checkout, 'rev-parse', '--verify', '--quiet', ref]); return r.status === 0 ? r.stdout.trim() : null; };
      const local = Object.fromEntries(names.map((b) => [b, sha(`refs/heads/${b}`)]));
      const remote = Object.fromEntries(names.map((b) => [b, netSh(['-C', line.checkout, 'ls-remote', 'origin', `refs/heads/${b}`], { env: lineEnv }).stdout.split(/\s/)[0] || null]));
      for (const b of lib.lineBranchesToPush(config, local, remote)) {
        pushOrigin(ctx, [], [`refs/heads/${b}:refs/heads/${b}`]);
        log(ctx, `pushed ${b}`);
      }
    }
  } else if (!CONTAINER) {
    // push: false (1.2.28, the approver: sequences of commands handed over for every push): the one command that
    // pushes the line's branch from the home and brings the home level, said when the branch is ahead of origin's copy.
    const ahead = Number(sh('git', ['-C', line.checkout, 'rev-list', '--count', `refs/remotes/origin/${line.branch}..refs/heads/${line.branch}`]).stdout.trim()) || 0;
    if (ahead) log(ctx, `${line.branch} holds ${ahead} commit${ahead === 1 ? '' : 's'} origin does not have (its last copy): to push and bring the home level: cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/sync.mjs --line ${lib.shellWord(line.name)}`);
  }
  }
}

/** One view of every line: what it waits on, its next step, its budget. */
function printStatus(config, project) {
  showVersion();
  const week = lib.isoWeek().label;
  console.log(`${project} · ${week}`);
  for (const name of Object.keys(config.lines)) {
    const line = lib.lineConfig(config, name);
    if (!existsSync(join(line.checkout, '.git'))) { console.log(`\n${name}: no checkout at ${line.checkout}`); continue; }
    const ctx = { config, line, project, set: lib.settings(config) };
    const text = noticesText(ctx);
    const open = lib.notices(text).filter((n) => n.open);
    const halted = open.some((n) => lib.noticeKind(n.key) === 'halt');
    const running = [false, true].some((legacy) => existsSync(join(line.checkout, '.git', lib.markName('.lock', legacy))));
    const spent = lib.weekTokens(readRecords(line.checkout), name, week, ctx.set.weights);
    const waits = lib.gateWaits(text).sort((a, b) => a - b);
    const status = wingfoil(line.checkout, ['workflow', 'status']);
    const owner = status.value ? ownership(ctx, status.value) : null;
    const steps = status.value ? lib.markApprovalDue(lib.frontier(status.value).steps, readLedger(), name).filter((s) => lib.stepMatches(ctx.set.allow, s) && lib.ownsStep(s, { line, lifeCycle: config.life_cycle ?? 'sw-life-cycle', releaseWorkflows: config.release_workflows ?? ['release-flow'], releaseLineOfRelease: owner.releaseLineOfRelease, releaseStatusOf: owner.releaseStatusOf, startedHere: owner.startedHere(s.instance) })) : [];
    const next = steps.find((s) => !lib.waitsForApprover(s) && !lib.waitsOnMemory(s));
    console.log(`\n${name}: ${running ? 'running' : halted ? 'HALTED' : open.length ? 'waiting' : next ? 'ready' : 'idle'}`);
    console.log(`  next step: ${next ? lib.renderLabels(S(next.key), COLOUR) : 'none'}`);
    console.log(`  budget: ${spent} of ${line.weekly_token_budget ?? 'unset'} weighted tokens`);
    if (waits.length) console.log(`  gates closed: ${waits.length}, median wait ${waits[waits.length >> 1]} min`);
    for (const n of open) console.log(`  ${n.id} ${lib.noticeKind(n.key)}: ${/\*\*Reason:\*\* (.*)/.exec(n.text)?.[1] ?? n.key}`);
  }
}

/** What the project lacks to run under the runner, read from the project itself. */
/**
 * What makes the runner home untrustworthy (N3, N4): it is, or holds, a line's checkout or worktrees;
 * the folder the scripts run from is; its files that decide what runs (lib.HOME_PATHS) differ from
 * the trusted ref; or its own git config runs programs.
 */
function homeProblems(config) {
  // 1.2.15: the home's origin/main is fetched before it is judged, or a push from a line's checkout
  // leaves it where it was and a home behind the pushed commit looks level (seen in a project on 1.2.14).
  const onFetch = (f) => { if (f.error) console.error(`runner: warning: could not fetch ${f.remote} in the runner home (${f.error}): the home is judged against its last copy of ${config.paths?.trusted_ref ?? 'origin/main'}`); };
  return lib.homeTrustProblems({ config, home: HOME_REPO, repo: REPO, git: (args) => netSh(['-C', HOME_REPO, ...args]), drift: !CONTAINER, fetch: !CONTAINER, onFetch });
}

/**
 * A clean home only behind the trusted ref in the project's version (1.2.23: a release commit moves package.json and
 * package-lock.json, nothing else): the runner brings it level with a fast-forward and says so. The files that changed,
 * or null when it did nothing. Nothing else that decides what runs may differ (lib.versionOnlyCatchUp), so the
 * dependencies are the same and no npm ci is needed.
 */
function releaseCatchUp(config) {
  const ref = config.paths?.trusted_ref ?? 'origin/main';
  const g = (args) => sh('git', ['-C', HOME_REPO, ...args]);
  if (g(['status', '--porcelain', '--untracked-files=all', '--', ...lib.HOME_PATHS]).stdout.trim()) return null;
  if (g(['merge-base', '--is-ancestor', 'HEAD', ref]).status !== 0) return null;
  const files = g(['diff', '--name-only', 'HEAD', ref, '--', ...lib.HOME_PATHS]).stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  const show = (rev, file) => { const r = g(['show', `${rev}:${file}`]); return r.status === 0 ? r.stdout : null; };
  if (!lib.versionOnlyCatchUp(files, show, ref)) return null;
  return g(['merge', '--ff-only', '--quiet', ref]).status === 0 ? files : null;
}

function printDoctor(config, line) {
  showVersion();
  const co = line.checkout;
  const exists = existsSync(join(co, '.git'));
  const read = (path) => { try { return readFileSync(join(co, path), 'utf8'); } catch { return ''; } };
  PATHS.memoryYaml = yaml.load(read('.wingfoil/memory.yaml')) ?? {};
  const manifests = (dir) => (existsSync(join(co, dir)) ? walkYaml(join(co, dir)) : []).map((file) => { try { return yaml.load(readFileSync(file, 'utf8')); } catch { return null; } }).filter(Boolean);
  const adapters = Object.fromEntries((existsSync(join(HOME_REPO, '.wingfoil/agents')) ? walkYaml(join(HOME_REPO, '.wingfoil/agents')) : []).map((file) => { try { return yaml.load(readFileSync(file, 'utf8')); } catch { return null; } }).filter(Boolean).map((m) => [m.name, m]));
  const workflows = Object.fromEntries(manifests('.wingfoil/workflows').filter((m) => m.name && m.phases).map((m) => [m.name, m.phases.map((p) => p.name)]));
  const commands = new Set(Object.values(adapters).map((m) => m.command).filter(Boolean));
  const problems = lib.doctor({
    config, adapters, workflows, dna: yaml.load(read('.wingfoil/dna.yaml')) ?? {}, notices: read(lib.settings(config).notices),
    version: exists ? wf(co, ['--version']).stdout.trim() : '',
    listStatus: exists ? wf(co, ['workflow', 'list']).status : 1,
    releaseLines: walkMd(join(co, lib.memoryDir(PATHS.memoryYaml, 'release-line'))).map((file) => basename(file, '.md')).filter((id) => id.startsWith('rl-')),
    checkout: { path: co, exists, expected: line.branch, branch: exists ? git(co, ['rev-parse', '--abbrev-ref', 'HEAD']) : null, cli: existsSync(join(co, 'node_modules/.bin/wingfoil')), relativeCli: lib.relativeCliProgram(CLI) ? exists && existsSync(join(co, lib.relativeCliProgram(CLI))) : null },
    cli: { missing: [...commands].filter((c) => sh(c, ['--version']).status !== 0) },
    container: CONTAINER,
  });
  // What code outside the sandbox trusts (1.1.11): the home is not a line's checkout, and holds the
  // CLI, the adapters and a team with no agent sharing the approver's email.
  const inside = (path, dir) => path === dir || path.startsWith(`${dir}/`);
  for (const [name, entry] of Object.entries(config.lines ?? {})) {
    const other = { checkout: lib.expandHome(entry.checkout), worktrees: lib.expandHome(entry.worktrees) };
    if (other.checkout && inside(HOME_REPO, other.checkout)) problems.push(`the runner home ${HOME_REPO} is line ${name}'s checkout, which agents write: set paths.runner to the runner's own home, a clone no agent works in`);
    if (other.worktrees && inside(HOME_REPO, other.worktrees)) problems.push(`the runner home ${HOME_REPO} is inside line ${name}'s worktrees`);
  }
  const program = lib.cliProgram(RUNNER_CLI);
  if (program.startsWith('/') && !existsSync(program)) problems.push(`the WingFoil CLI is not installed in the runner home: ${program}`);
  try { problems.push(...lib.identityProblems((yaml.load(readFileSync(join(HOME_REPO, '.wingfoil/dna.yaml'), 'utf8')) ?? {}).team)); } catch { problems.push(`${HOME_REPO}/.wingfoil/dna.yaml cannot be read`); }
  if (exists) problems.push(...lib.unsafeGitConfig(sh('git', ['-C', co, ...lib.GIT_CONFIG_LIST]).stdout).map((l) => lib.gitConfigProblem('the checkout\'s git config', l)));
  problems.push(...homeProblems(config));
  // The Claude token file (1.2.26): its place, kind, mode, owner and age, never its content.
  if (tokenFileOf(config)) {
    const token = tokenFileCheck(config);
    problems.push(...token.problems);
    if (token.old) console.log(`warning  ${token.old}`);
  }
  // The CI checks (1.2.27): their settings, a GitHub origin and the GitHub token file (never its content).
  const ciBindings = (() => { try { return yaml.load(readFileSync(join(HOME_REPO, '.wingfoil/workflows/bindings.yaml'), 'utf8'))?.checks ?? {}; } catch { return {}; } })();
  for (const [token, binding] of Object.entries(ciBindings)) if (binding?.ci) problems.push(...lib.ciSettingsProblems(binding.ci, `bindings ${token}.ci`));
  if (lib.usesCi(config, ciBindings)) {
    if (!lib.githubRepo(sh('git', ['-C', co, 'remote', 'get-url', 'origin']).stdout.trim())) problems.push('a check waits on the CI, and origin is not a GitHub repository');
    if (!githubTokenFileOf(config)) problems.push('a check waits on the CI, and credentials.github_token_file is not set');
    else problems.push(...tokenFileCheck(config, githubTokenFileOf(config), GITHUB_TOKEN_TEXT).problems);
    if (sh('curl', ['--version']).status !== 0) problems.push('a check waits on the CI, and curl is not installed');
    // 1.2.29: the push the CI needs, with push off, and the ref the project's guard must accept.
    for (const p of lib.ciPushProblems(config, ciBindings)) if (!problems.includes(p)) problems.push(p);
    if (lib.ciPushAllowed(config)) console.log(`info  the CI checks push each element's commit to origin, on ${config.ci_push?.ref ?? lib.CI_REF_DEFAULT}: a ref guard of the project must accept it`);
  }
  // 1.2.14: what the runner turns off in every Codex launch, and an adapter or extra args that turn it back on.
  for (const [name, m] of Object.entries(adapters).filter(([, m]) => m.command === 'codex')) {
    const back = lib.reenabledFeatures([...(m.launch?.headless?.args ?? []), ...(config.adapter_extra_args?.[name]?.args ?? [])]);
    if (back.length) problems.push(`adapter ${name} turns back on a Codex feature the runner turns off: ${back.join(' ')}`);
  }
  for (const warning of lib.extraArgsWarnings(config)) console.log(`warning  ${warning}`); // 1.2.15 (B1)
  // distinct_from rules the configuration alone breaks, seen before red, green and refactor are paid for (1.2.16).
  const phasesOf = Object.fromEntries(manifests('.wingfoil/workflows').filter((m) => m.name && Array.isArray(m.phases)).map((m) => [m.name, m.phases]));
  for (const warning of lib.distinctConflicts({ config, team: (yaml.load(read('.wingfoil/dna.yaml')) ?? {}).team, adapters, workflows: phasesOf })) console.log(`warning  ${warning}`);
  // The checks of the launched phases no command decides (1.2.19): until 1.2.18 a manual one was taken for unbound, and
  // nothing said so before a launch. A manual check is said; an unbound one fails every step that has it.
  const set = lib.settings(config);
  for (const row of lib.checkBindingReport({ workflows: phasesOf, bindings: homeBindings(), allow: set.allow, hold: set.manualHold })) {
    if (row.kind === 'unbound') problems.push(lib.checkBindingLine(row));
    else console.log(`info  ${lib.checkBindingLine(row)}`);
  }
  // A launched phase whose produces are always there (1.2.21): it is never launched, and its instance may end first.
  if (exists) {
    const tree = sh('git', ['-C', co, 'ls-tree', '-r', '-z', '--name-only', 'HEAD']).stdout.split('\0').filter(Boolean);
    for (const row of lib.preexistingProduces({ workflows: phasesOf, allow: set.allow, exists: (path) => lib.producesInTree(tree, path) })) console.log(`warning  ${lib.preexistingProducesLine(row)}`);
  }
  // The launched phases whose launch cannot move their element (1.2.29): the runner holds those steps.
  const elementsOf = Object.fromEntries(manifests('.wingfoil/workflows').filter((m) => m.name && Array.isArray(m.phases)).map((m) => [m.name, m.element]));
  for (const row of lib.stateMoveProblems({ workflows: phasesOf, elements: elementsOf, memoryYaml: PATHS.memoryYaml ?? (() => { try { return yaml.load(read('.wingfoil/memory.yaml')); } catch { return null; } })(), handRecords: config.hand_records, allow: set.allow })) console.log(`warning  ${lib.stateMoveLine(row)}`);
  // release_states naming a state the project's releases do not have (1.2.17): such a line would own no release step.
  const releaseSequence = PATHS.memoryYaml?.types?.release?.states?.sequence ?? [];
  for (const [name, entry] of Object.entries(config.lines ?? {})) for (const s of (Array.isArray(entry?.release_states) && releaseSequence.length ? entry.release_states : [])) if (!releaseSequence.includes(s)) console.log(`warning  line '${name}' release_states names '${s}', which is not a release state (${releaseSequence.join(', ')})`);
  if (commands.has('codex')) console.log(`info  every Codex launch runs with these features off: ${lib.CODEX_OFF_FEATURES.join(', ')}`);
  // 1.2.14: an opencode adapter's argv, and where it runs.
  for (const [name, m] of Object.entries(adapters).filter(([, m]) => m.command === 'opencode')) {
    for (const p of lib.opencodeArgProblems(m.launch?.headless?.args ?? [])) problems.push(`adapter ${name}: ${p}`);
    try { lib.opencodeConfig({ mcpText: lib.substitute([m.mcp?.template ?? ''], lib.mcpValues(CLI))[0], project: config.opencode?.config }); } catch (error) { problems.push(`adapter ${name}: ${error.message}`); }
  }
  if (commands.has('opencode')) console.log(`info  opencode runs only in container mode (--container), with the tools ${lib.OPENCODE_ALLOWED.join(', ')} and its MCP servers'; the project's opencode config is switched off`);
  problems.forEach((p) => console.log(`FAIL  ${p}`));
  console.log(problems.length ? `${problems.length} problem(s) to solve before the runner can adopt this project` : 'ok: the project can run under the runner');
  process.exitCode = problems.length ? 1 : 0;
}

function walkYaml(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walkYaml(path) : name.endsWith('.yaml') ? [path] : [];
  });
}

/**
 * The approver's update of the runner (1.2.7): the patch applied in a worktree of the
 * home at the trusted ref, the new manifest checked against the digest the release announced, the
 * result committed on a branch of its own and pushed when push is on. The home itself is not touched:
 * the branch goes through the project's workflow (tests, review, merge) like any task's.
 */
function updateRunner(config, patchFile, digest, branchName) {
  if (lib.AGENT_MARKERS.some((name) => process.env[name])) { console.error('--update is the approver\'s: it is never run from an agent\'s shell'); return 3; }
  const plan = lib.updatePlan({ patch: patchFile, digest, branch: branchName });
  if (plan.problem) { console.error(`runner: --update: ${plan.problem}`); return 3; }
  const patch = resolve(patchFile);
  if (!existsSync(patch)) { console.error(`runner: --update: no patch at ${patch}`); return 3; }
  const ref = config.paths?.trusted_ref ?? 'origin/main';
  const home = HOME_REPO;
  if (/^origin\//.test(ref)) netSh(['-C', home, 'fetch', '-q', 'origin']);
  const tmp = mkdtempSync(join(tmpdir(), `${lib.MARK}-update-`));
  const wt = join(tmp, 'wt');
  try {
    git(home, ['worktree', 'add', '-q', '--detach', wt, ref]);
    const fits = sh('git', ['-C', wt, 'apply', '--check', patch]);
    if (fits.status !== 0) { console.error(`runner: --update: the patch does not apply on ${ref}:\n${fits.stderr.trim()}`); return 2; }
    git(wt, ['apply', '--index', patch]);
    // 1.2.8: the check runs here, not in the patched manifest.mjs, so a patch cannot vouch for
    // itself; and the patch may touch the runner's common files only.
    const read = (path) => { try { return readFileSync(join(wt, path)); } catch { return null; } };
    const touched = git(wt, ['diff', '--cached', '--no-renames', '--name-status']).split('\n').filter(Boolean).map((row) => { const [status, ...path] = row.split('\t'); return { path: path.join('\t'), deleted: status === 'D' }; });
    const problems = lib.updateTreeProblems({
      manifest: read(lib.MANIFEST_PATH), digest, touched,
      installed: sh('git', ['-C', wt, 'show', `HEAD:${lib.MANIFEST_PATH}`]).stdout,
      hashOf: (path) => { const bytes = read(path); return bytes == null ? null : createHash('sha256').update(bytes).digest('hex'); },
    });
    if (problems.length) { console.error(`runner: --update: the patched tree is not the runner of ${digest}:\nrunner: ${problems.join('\nrunner: ')}`); return 2; }
    const version = readFileSync(join(wt, 'scripts/runner/VERSION'), 'utf8').trim();
    const branch = plan.branch ?? lib.updateBranch(version);
    if (sh('git', ['-C', home, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0) { console.error(`runner: --update: the branch ${branch} exists already in ${home}`); return 2; }
    git(wt, ['switch', '-q', '-c', branch]);
    git(wt, ['commit', '-q', '-m', lib.updateMessage({ version, digest, patch: basename(patch), ref })]);
    console.log(`runner: ${branch} holds runner ${version} on ${ref} (${digest.slice(0, 19)}…, ${basename(patch)})`);
    if (config.push) {
      git(home, ['push', '-q', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);
      console.log(`runner: pushed ${branch} to origin`);
    } else console.log(`runner: push is off: cd ${lib.shellWord(home)} && git push origin ${lib.shellWord(branch)}`);
    console.log('runner: next, the workflow: a task on that branch, its tests, its review and its merge');
    return 0;
  } catch (error) {
    console.error(`runner: --update: ${error.message}`);
    return 1;
  } finally {
    sh('git', ['-C', home, 'worktree', 'remove', '--force', wt]);
    rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  if (CHECK_CONFIG) {
    const file = arg('--config', join(REPO, 'config/runner.yaml'));
    let config;
    try { config = lib.readConfig(file); } catch (error) { console.error(`runner: ${file} does not load: ${error.message}`); process.exit(1); }
    const { problems, warnings } = lib.configProblems(config);
    // The checks no command decides (1.2.19), when the project's .wingfoil/ sits beside the config folder: offline, read
    // from the files only.
    const wingfoil = join(dirname(dirname(resolve(file))), '.wingfoil/workflows');
    if (existsSync(wingfoil)) {
      let bindings;
      try { bindings = yaml.load(readFileSync(join(wingfoil, 'bindings.yaml'), 'utf8'))?.checks ?? {}; } catch { bindings = {}; }
      const phases = Object.fromEntries(walkYaml(wingfoil).map((f) => { try { return yaml.load(readFileSync(f, 'utf8')); } catch { return null; } }).filter((m) => m?.name && Array.isArray(m.phases)).map((m) => [m.name, m.phases]));
      const set = lib.settings(config);
      for (const row of lib.checkBindingReport({ workflows: phases, bindings, allow: set.allow, hold: set.manualHold })) warnings.push(lib.checkBindingLine(row));
      // 1.2.21: produces already there, read from the working copy beside the config folder.
      const root = dirname(dirname(resolve(file)));
      const there = (path) => { const at = join(root, path); return path.endsWith('/') ? existsSync(at) && statSync(at).isDirectory() && readdirSync(at).length > 0 : existsSync(at); };
      for (const row of lib.preexistingProduces({ workflows: phases, allow: set.allow, exists: there })) warnings.push(lib.preexistingProducesLine(row));
      // 1.2.29: the launched phases whose launch cannot move their element.
      let memoryYaml = null;
      try { memoryYaml = yaml.load(readFileSync(join(dirname(wingfoil), 'memory.yaml'), 'utf8')); } catch { /* no memory.yaml */ }
      const elements = Object.fromEntries(walkYaml(wingfoil).map((f) => { try { return yaml.load(readFileSync(f, 'utf8')); } catch { return null; } }).filter((m) => m?.name && Array.isArray(m.phases)).map((m) => [m.name, m.element]));
      for (const row of lib.stateMoveProblems({ workflows: phases, elements, memoryYaml, handRecords: config.hand_records, allow: set.allow })) warnings.push(lib.stateMoveLine(row));
    }
    for (const w of warnings) console.log(`warning  ${w}`);
    for (const p of problems) console.log(`problem  ${p}`);
    console.log(problems.length ? `runner: ${file}: ${problems.length} problem(s)` : `runner: ${file}: ok${warnings.length ? ` (${warnings.length} warning(s))` : ''}`);
    process.exit(problems.length ? 1 : 0);
  }
  if (MIGRATE_STATE) {
    if (lib.AGENT_MARKERS.some((name) => process.env[name])) { console.error('--migrate-state is the approver\'s: it is never run from an agent\'s shell'); process.exit(3); }
    const moved = lib.migrateStateFolder();
    console.log(`runner: ${moved.why}`);
    process.exit(moved.done ? 0 : 2);
  }
  if (STOP) {
    // The approver stops a loop (1.2.14, B3): a file in the state folder, which no agent writes.
    if (lib.AGENT_MARKERS.some((name) => process.env[name])) { console.error('--stop is the approver\'s: it is never run from an agent\'s shell'); process.exit(3); }
    const config = lib.readConfig(arg('--config', join(REPO, 'config/runner.yaml')));
    HOME_REPO = lib.expandHome(config.paths?.runner) ?? REPO;
    PROJECT = JSON.parse(readFileSync(join(HOME_REPO, 'package.json'), 'utf8')).name;
    const names = LINES === 'all' || (!LINES && !arg('--line')) ? [null] : LINES ? LINES.split(',').map((n) => n.trim()).filter(Boolean) : [arg('--line')];
    for (const name of names) {
      if (name && !config.lines?.[name]) { console.error(`runner: no line ${name} in the configuration`); process.exit(2); }
      const file = name ? lib.stopFiles(PROJECT, name).line : lib.stopFiles(PROJECT).all;
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, `${now()}\n`, { mode: 0o600 });
      console.log(`runner: ${name ? `line ${name}` : 'every line'} stops at its next round: ${file} (the loop removes it when it stops)`);
    }
    return;
  }
  // --doctor without --line checks the trunk, as --status and --update do (1.2.25, a project's note).
  const lineName = arg('--line') ?? (STATUS || UPDATE || DOCTOR ? 'trunk' : null);
  if (!lineName) { console.error('usage: run.mjs --line <line> (--line is required; --doctor, --status and --update default to trunk) [--dry-run] [--config <file>] [--resume] [--red-amend <task id> --files <f>[,<f>…] --because <decision id> [--note "<text>"]]'); process.exit(3); }
  if (AMEND_ORDER && (!AMEND_ORDER.decision || !AMEND_ORDER.files.length)) { console.error('--red-amend needs --files <file>[,<file>…] and --because <decision id>'); process.exit(3); }
  const config = lib.readConfig(arg('--config', join(REPO, 'config/runner.yaml')));
  const project = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).name;
  HOME_REPO = lib.expandHome(config.paths?.runner) ?? REPO;
  CLI = lib.settings(config).cli;
  NET = lib.networkSettings(config);
  // Every git the runner runs, and every child's, goes without hooks or fsmonitor (H1); the CLI the
  // runner runs is the home's copy (H1, H2). The agents keep the project's own CLI.
  Object.assign(process.env, lib.safeGitEnv(process.env));
  RUNNER_CLI = lib.trustedCli(CLI, HOME_REPO);
  const program = lib.cliProgram(RUNNER_CLI);
  if (program.startsWith('/') && !existsSync(program)) { console.error(`runner: the WingFoil CLI is not installed in the runner home: ${program} (npm ci in ${HOME_REPO})`); process.exit(2); }
  PROJECT = JSON.parse(readFileSync(join(HOME_REPO, 'package.json'), 'utf8')).name;
  // Container mode: the caller's, never a configuration's (lib.containerProblems).
  const container = lib.containerProblems({ flag: CONTAINER, env: process.env, config });
  if (container.length) { console.error(`runner: ${container.join('\nrunner: ')}`); process.exit(2); }
  if (CONTAINER) {
    if (!RECORD_DIR) { console.error('runner: --container needs --record-dir <dir>: the caller reads the launches and what waits there'); process.exit(2); }
    const records = lib.recordDirProblems(RECORD_DIR, config);
    if (records.length) { console.error(`runner: ${records.join('\nrunner: ')}`); process.exit(2); }
    // No push, no notification, no budget, no drift check of the home: the caller owns the run.
    Object.assign(config, { push: false, notify: null });
    for (const entry of Object.values(config.lines ?? {})) entry.weekly_token_budget = null;
  }
  // A state folder that would give a new key and an empty ledger stops the run (1.2.3, F-5).
  const stateProblems = lib.stateFolderProblems(process.env);
  if (stateProblems.length) { console.error(`runner: ${stateProblems.join('\nrunner: ')}`); if (!DOCTOR && !STATUS) process.exit(2); }
  if (!DOCTOR && !STATUS) {
    // The runner trusts its home: it refuses to start from a line's checkout, from a home whose files
    // differ from the trusted ref, or from one whose git config runs programs (N3, N4). In container
    // mode only the drift is the caller's (1.2.2, C-2).
    let problems = homeProblems(config);
    // 1.2.23: behind only in the project's version (a release commit), the runner brings the home level itself.
    const caught = problems.length && !CONTAINER && !DRY ? releaseCatchUp(config) : null;
    if (caught) {
      console.log(`runner: the runner home was behind ${config.paths?.trusted_ref ?? 'origin/main'} only in the project's version (${caught.join(', ')}): brought level with git merge --ff-only`);
      problems = homeProblems(config);
    }
    if (problems.length) {
      console.error(`runner: ${problems.join('\nrunner: ')}`);
      // A clean home only behind, in more than the version (1.2.23): a loop waits for the approver's fast-forward and
      // goes on by itself, instead of ending; a home that differs still stops everything.
      const behindOnly = problems.every((p) => p.includes('(clean, a fast-forward brings it level)'));
      tell(config, `${project} · ${lineName}: ${behindOnly && LOOP_CHILD ? 'WAITING' : 'STOPPED'}`, problems.join('\n'), { key: behindOnly ? `home-behind-${lineName}` : null });
      if (behindOnly && LOOP_CHILD) {
        try {
          mkdirSync(dirname(lastRunFile(lineName)), { recursive: true, mode: 0o700 });
          writeFileSync(lastRunFile(lineName), `${JSON.stringify({ line: lineName, at: Date.now(), exit: 10, launched: null, wait: 'the runner home is behind: its fast-forward', retry_at: null, noticed: false, halted: false, classes: [] })}\n`, { mode: 0o600 });
        } catch { /* the loop falls back on the exit code */ }
        process.exit(10);
      }
      process.exit(2);
    }
  }
  if (UPDATE) { process.exitCode = updateRunner(config, UPDATE, arg('--digest'), arg('--branch')); return; }
  let line;
  try { line = lib.lineConfig(config, lineName); } catch (error) { console.error(`runner: ${error.message}`); process.exit(2); }
  const ctx = { config, line, project, set: lib.settings(config), loop: lib.loopSettings(config), journal: lib.journalSettings(config) };
  // The journal of every run that may write (1.2.10): what it did, what it decided, every command.
  if (!DRY && !DOCTOR && !STATUS && !READ && !CHECK_GIT) {
    const stamp = lib.logStamp();
    JOURNAL = { name: `${stamp.slice(0, 10)}/run-${stamp.slice(11).replaceAll(':', '')}-${process.pid}`, started: now(), commands: [], log: [], events: [] };
    try { compressJournal(ctx); } catch (error) { console.error(`runner: journal: ${error.message}`); }
  }
  if (REQUESTS && !DOCTOR && !STATUS) {
    // The scenario's requests (1.2.9): read once, at the start; a changed input is a new set.
    const workflow = config.requests?.workflow;
    if (!workflow || !lib.safeId(String(workflow))) { console.error('runner: --requests needs requests.workflow in the configuration: the workflow each request starts'); process.exit(2); }
    if (!UNTIL_IDLE && !DRY && !LOOP_CHILD) console.error('runner: --requests without --until-idle runs one step per call: the next request starts on a later call');
    const read = lib.readRequests(resolve(REQUESTS));
    if (read.problem) { console.error(`runner: ${read.problem}`); process.exit(2); }
    ctx.requests = { workflow: String(workflow), texts: read.texts, set: lib.requestSetId(read.texts) };
  }

  if (DOCTOR) { printDoctor(config, line); return; }
  if (CHECK_GIT) {
    // What a notice's hand command runs first (lib.approverGit): the checkout's and its worktrees'
    // git folders and config, judged without touching them; exit 11 when git there would run a program.
    try {
      guardPath(line.checkout);
      const wts = existsSync(line.worktrees) ? readdirSync(line.worktrees).map((n) => join(line.worktrees, n)).filter((p) => existsSync(join(p, '.git'))) : [];
      for (const wt of wts) guardWorktree({ line }, wt);
      console.log(`ok: line ${line.name}'s checkout and ${wts.length} worktree(s): their git config runs nothing`);
    } catch (error) { console.error(`runner: ${error.message}`); process.exitCode = 11; }
    return;
  }
  if (READ) {
    // A read-only verb for the approver, with the home's CLI in the line's checkout after its git config
    // is judged: never the checkout's own npx (1.2.0, L-5).
    if (!lib.readAllowed(READ)) { console.error(`runner: --read takes ${lib.APPROVER_READS.join(', ')}`); process.exitCode = 3; return; }
    try { guardPath(line.checkout); } catch (error) { console.error(`runner: ${error.message}`); process.exitCode = 11; return; }
    const run = sh(RUNNER_CLI[0], [...RUNNER_CLI.slice(1), ...READ], { cwd: line.checkout });
    process.stdout.write(run.stdout); process.stderr.write(run.stderr);
    process.exitCode = run.status ?? 1;
    return;
  }
  if (!existsSync(join(line.checkout, '.git'))) {
    // No notices file to write in: a missing checkout is told by the log and a notification only.
    const origin = sh('git', ['-C', REPO, 'remote', 'get-url', 'origin']).stdout.trim() || '<origin>';
    // Every checkout is single-branch: the trunk's holds main (the lines' branches come from their
    // checkouts, only for the steps that allocate ids: lineBranches); a line's, main and the line.
    const cmd = line.branch === 'main'
      ? `git clone --single-branch --branch main ${origin} ${line.checkout} && (cd ${line.checkout} && npm ci)`
      : `git clone --single-branch --branch ${line.branch} ${origin} ${line.checkout} && (cd ${line.checkout} && git remote set-branches --add origin main && git fetch -q origin && npm ci)`;
    log(ctx, `the line's checkout is missing: ${cmd}`);
    hold(ctx, null, 'line');
    if (!DRY) writeLastRun(ctx, 0);
    tell(config, `${project} · ${line.name}`, `the line's checkout is missing\n${cmd}`, { key: `checkout-missing-${line.name}` });
    return;
  }
  forgetNotify(config, `checkout-missing-${line.name}`); // back: the next time it goes missing is said again
  const projectDna = yaml.load(readFileSync(join(line.checkout, '.wingfoil/dna.yaml'), 'utf8'));
  PATHS.dna = projectDna;
  PATHS.runs = lib.runsDir(projectDna);
  PATHS.memoryYaml = yaml.load(readFileSync(join(line.checkout, '.wingfoil/memory.yaml'), 'utf8'));
  // The team (who an agent is, which email it commits with) comes from the runner's home (H2).
  const homeDna = yaml.load(readFileSync(join(HOME_REPO, '.wingfoil/dna.yaml'), 'utf8')) ?? {};
  const team = lib.identityProblems(homeDna.team);
  if (team.length) { console.error(`runner: ${team.join('; ')} in ${HOME_REPO}/.wingfoil/dna.yaml`); process.exit(2); }
  ctx.team = homeDna.team ?? null;
  ctx.agentEmail = (name) => {
    const email = homeDna.team?.agents?.find((a) => a.name === name)?.email;
    if (!email) throw new Error(`agent '${name}' has no email in ${HOME_REPO}/.wingfoil/dna.yaml team.agents`);
    return email;
  };
  ctx.lineIdentity = { name: line.agent, email: ctx.agentEmail(line.agent) };

  if (STATUS) { printStatus(config, project); return; }
  const lock = RESUME || CLOSE ? takeApproverLock(ctx, RESUME ? '--resume' : `--close ${CLOSE}`) : takeLock(ctx);
  if (!lock && (RESUME || CLOSE)) return;
  if (!lock) { hold(ctx, null, 'time', '', Date.now() + 60000); if (!DRY) writeLastRun(ctx, 0); journalRun(ctx, 0); if (ctx.waiting?.length) finishOutput(ctx); return; }
  try {
    guardCheckout(ctx);
    if (RESUME) {
      closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `halt-${line.name}-`), 'resumed by the approver');
      if (config.push && !DRY) pushOrigin(ctx, ['--follow-tags'], [line.branch]);
      return;
    }
    if (RENUMBER) { try { renumberElement(ctx, RENUMBER); } finally { releaseIdLock(ctx); } return; }
    if (CLOSE) {
      const entry = lib.notices(noticesText(ctx)).find((n) => n.open && n.id === CLOSE);
      if (!entry) { console.error(`${CLOSE} is not an open notice of line ${lineName}`); process.exitCode = 3; return; }
      const how = arg('--how') ?? 'closed by the approver';
      if (lib.AGENT_MARKERS.some((name) => process.env[name])) { console.error('--close is the approver\'s: it is never run from an agent\'s shell'); process.exitCode = 3; return; }
      closeNotices(ctx, [entry.key], how);
      if (!DRY) appendLedger({ kind: 'close', line: line.name, notice: entry.id, key: entry.key, how });
      if (config.push && !DRY) pushOrigin(ctx, ['--follow-tags'], [line.branch]);
      return;
    }
    const most = Number(arg('--max-steps', 20));
    let runs = 0;
    let loop;
    do {
      let shown = [];
      try { shown = DRY ? [] : JSON.parse(readFileSync(waitStateFile(line.name), 'utf8')).signature.split('\n'); } catch { /* nothing shown yet */ }
      refreshLock(lock);
      guardCheckout(ctx); // again before every step: the last one's agent may have changed it (N2)
      Object.assign(ctx, { acted: false, launched: false, halted: false, noticed: false, waiting: [], waits: [], shown: new Set(shown) });
      try { runOnce(ctx); } finally { releaseIdLock(ctx); }
      // A step that runs to its end clears the failures the line had before (1.1.19).
      closeNotices(ctx, lib.openNoticeKeys(noticesText(ctx), `failure-${line.name}-`), 'the line ran again without a failure');
      finishOutput(ctx);
      // What a run wrote without launching (a notice, a closed instance) reaches origin as well.
      if (config.push && !DRY && ctx.acted && !ctx.launched) pushOrigin(ctx, ['--follow-tags'], [line.branch]);
      runs += 1;
      loop = lib.untilIdleNext({ untilIdle: UNTIL_IDLE, dry: DRY, stopOnNotice: STOP_ON_NOTICE, launched: ctx.launched, halted: ctx.halted, noticed: ctx.noticed, runs, most, stopAsked: () => stopAsked(line) });
    } while (loop.next);
    if (loop.why) log(ctx, loop.why);
    const waiting = CONTAINER ? lib.waitingItems(noticesText(ctx), line.name, { home: HOME_REPO, opened: lib.openedNotices(readLedger()) }) : [];
    if (CONTAINER && !DRY) lib.writeRecordFile(RECORD_DIR, 'waiting.json', `${JSON.stringify({ line: line.name, at: now(), items: waiting, ...(ctx.requests ? { requests: lib.requestSummary(ctx.requests, ctx.requestProgress) } : {}) }, null, 2)}\n`);
    // Container mode: 12 when the run stops on what its caller must rule (waiting.json).
    process.exitCode = DRY ? 0 : ctx.halted ? 11 : CONTAINER && waiting.length && !ctx.launched ? 12 : ctx.acted || runs > 1 ? 0 : 10;
    if (!DRY) writeLastRun(ctx, process.exitCode);
  } catch (error) {
    if (error instanceof UnsafeCheckout) {
      // Nothing is written in that checkout, not even a notice: its git would run the program.
      console.error(`runner ${lineName}: ${error.message}`);
      tell(config, `${project} · ${lineName}: STOPPED`, error.message);
      process.exitCode = 11;
      return;
    }
    if (error instanceof NetworkDown) {
      // 1.2.15: the network, not the project, failed, after every new try: the line waits (a loop
      // sleeps until then and goes on), no failure notice, exit 10 as a run that did nothing.
      const at = Date.now() + NET.waitMinutes * 60000;
      hold(ctx, null, 'time', '', at);
      for (const line of (ctx.waiting ?? []).splice(0)) printWait(ctx, line);
      log(ctx, `the network did not answer after ${NET.retries + 1} tries (${error.message.split('\n')[0]}): the line waits and tries again at ${lib.logStamp(new Date(at)).slice(11, 16)} (network.wait_minutes)`);
      process.exitCode = 10;
      if (!DRY) writeLastRun(ctx, 10);
      return;
    }
    for (const line of (ctx.waiting ?? []).splice(0)) printWait(ctx, line);
    console.error(`runner ${lineName}: ${error.message}`);
    process.exitCode = 1;
    try {
      const said = ctx.set.noticePaths === 'relative' ? lib.publicText(error.message, noticePlaces(ctx)) : error.message;
      // A security refusal stays open until the approver closes it: a later run that does not reach
      // the same point proves nothing about its cause (1.2.1, R2-2).
      if (error instanceof UnsafeLock) {
        notice(ctx, { key: `security-${lineName}-${said.slice(0, 60).replace(/[^A-Za-z0-9.-]+/g, '_')}`, element: 'runner', reason: `security refusal: ${error.message.split('\n')[0]} (it does not close by itself: remove the cause, then close it with run.mjs --line ${lineName} --close <its id> --how "<what you removed>")`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(lineName)} --dry-run` });
        return;
      }
      notice(ctx, { key: `failure-${lineName}-${ctx.launched ? '' : 'pre-'}${said.slice(0, 60).replace(/[^A-Za-z0-9.-]+/g, '_')}`, element: 'runner', reason: `runner failure: ${error.message.split('\n')[0]} (the notice closes by itself once the line runs again without a failure)`, command: `cd ${lib.shellWord(HOME_REPO)} && node scripts/runner/run.mjs --line ${lib.shellWord(lineName)} --dry-run` });
    } catch { /* the notice itself failed: the exit code reports it */ }
  } finally {
    if (!DRY) rmSync(lock, { force: true });
    journalRun(ctx, process.exitCode ?? 0);
  }
}

// ---- the loop (1.2.10) ---------------------------------------------------------------------------

/** The arguments a loop's step runs with: the loop's own flags out, one line in. */
function childArgs(lineName) {
  const valued = new Set(['--lines', '--line', '--max-steps', '--max-hours']);
  const plain = new Set(['--watch', '--until-idle', '--stop-on-notice']);
  const out = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (valued.has(argv[i])) { i += 1; continue; }
    if (!plain.has(argv[i])) out.push(argv[i]);
  }
  return ['--line', lineName, ...out];
}

/** One step of a loop, as a process of its own: its exit code and what it left in the state folder. */
/** Whether a gate.mjs --wait holds the line's next run (1.2.22): its mark is a plain file, its process alive. */
function gateWaiting(lineName, config) {
  const file = lib.gateWaitFile(PROJECT, lineName);
  try {
    if (!lstatSync(file).isFile()) return false;
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    return lib.gateWaitHolds(readFileSync(file, 'utf8'), { staleMinutes: config.limits.lock_stale_minutes, alive });
  } catch { return false; }
}

/** Removes the line's lock when it names `pid`, a run that ended by a signal (1.2.22): never through a link. */
function releaseChildLock(checkout, pid) {
  const file = join(checkout, '.git', lib.markName('.lock'));
  try {
    if (!lstatSync(file).isFile()) return;
    if (lib.lockOf(readFileSync(file, 'utf8'))?.pid === pid) rmSync(file, { force: true });
  } catch { /* no lock, or not readable: nothing to remove */ }
}

function runStep(lineName, stopOn = null, onChild = null, checkout = null) {
  const started = Date.now();
  return new Promise((done) => {
    const env = { ...process.env, ...INHERITED_CREDENTIALS, WINGFOIL_RUNNER_LOOP_CHILD: '1' };
    if (stopOn) env.WINGFOIL_RUNNER_LOOP_STOP_ON = stopOn; else delete env.WINGFOIL_RUNNER_LOOP_STOP_ON;
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...childArgs(lineName)], { stdio: 'inherit', env });
    onChild?.(child);
    child.on('exit', (code, signal) => {
      const exit = code ?? (signal ? 1 : 0);
      // A run ended by a signal (a Ctrl-C a few seconds in) skips its own cleanup: the lock it holds is removed here, and
      // only when it names that run's pid (1.2.22, a project's report: the next start opened a stale-lock notice).
      if ((signal || code >= 128) && checkout) releaseChildLock(checkout, child.pid);
      let left = null;
      try { left = JSON.parse(readFileSync(lastRunFile(lineName), 'utf8')); } catch { /* none */ }
      if (!left || Number(left.at) < started) left = { exit, launched: null, wait: 'none', noticed: false, classes: [] };
      done({ ...left, exit, launched: left.launched ?? null });
    });
  });
}

async function runLoop() {
  const config = lib.readConfig(arg('--config', join(REPO, 'config/runner.yaml')));
  HOME_REPO = lib.expandHome(config.paths?.runner) ?? REPO;
  PROJECT = JSON.parse(readFileSync(join(HOME_REPO, 'package.json'), 'utf8')).name;
  const loop = lib.loopSettings(config);
  const names = LINES === 'all' ? Object.keys(config.lines ?? {}) : LINES ? LINES.split(',').map((n) => n.trim()).filter(Boolean) : [arg('--line')].filter(Boolean);
  if (!names.length) { console.error('usage: run.mjs --line <line> --watch | --lines <a,b,…|all> --watch'); process.exit(3); }
  if (CONTAINER && (WATCH || LINES)) { console.error('runner: --watch and --lines are the approver\'s loop: in container mode the caller loops (exit 12, waiting.json)'); process.exit(2); }
  if (LINES && !WATCH) { console.error('runner: --lines goes with --watch'); process.exit(3); }
  const lines = [];
  for (const name of names) {
    try { lines.push({ name, entry: lib.lineConfig(config, name) }); } catch (error) { console.error(`runner: ${error.message}`); process.exit(2); }
  }
  const stopOn = STOP_ON_NOTICE ? 'new' : WATCH ? loop.stopOn : null;
  const maxSteps = arg('--max-steps') !== null ? Number(arg('--max-steps')) : WATCH ? 0 : 20;
  const maxHours = arg('--max-hours') !== null ? Number(arg('--max-hours')) : WATCH ? loop.maxHours : 0;
  const maxParallel = loop.maxParallel || lines.length;
  const started = Date.now();
  const loopName = `loop-${lib.logStamp().slice(11).replaceAll(':', '')}-${process.pid}.jsonl`;
  const note = (name, entry) => {
    try {
      const dir = join(lib.journalDir({ project: PROJECT, line: name }), lib.journalDay());
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (lstatSync(dir).isSymbolicLink() || lstatSync(join(dir, loopName), { throwIfNoEntry: false })?.isSymbolicLink()) return; // never through a link
      appendFileSync(join(dir, loopName), `${JSON.stringify({ at: now(), ...entry })}\n`, { mode: 0o600 });
    } catch { /* the journal never stops the loop */ }
  };
  const say = (name, message, { grey = false } = {}) => { print({ project: PROJECT, line: { name } }, message, { grey }); note(name, { say: lib.renderLabels(message) }); };
  showVersion();
  const state = lines.map(({ name, entry }) => ({ name, checkout: entry.checkout, launches: [], runs: 0, quick: 0, due: 0, running: false, done: false, why: null, exit: 0, classes: [], limited: false }));
  const globalStops = [homeStop(), lib.stopFiles(PROJECT).all];
  const lineStop = (l) => lib.stopFiles(PROJECT, l.name).line;
  // The old place, which an agent can write, stops nothing: said once per line (1.2.14, B3).
  const warnedOld = new Set();
  const finish = (l, why, exit = 0) => {
    Object.assign(l, { done: true, why, exit });
    if (why) say(l.name, `loop ends: ${why}`, { grey: true });
  };
  let wake = null;
  const nap = (ms) => new Promise((r) => { const t = setTimeout(r, ms); wake = () => { clearTimeout(t); r(); }; });
  // A signal ends the loop and says so (1.2.15): the running steps get the same signal (a Ctrl-C reaches them
  // already), the loop waits for them, writes its end in the journal and notifies; a second signal leaves at once.
  let interrupted = null;
  const children = new Map();
  const onSignal = (signal) => {
    if (interrupted) {
      tell(config, `${PROJECT}: ${WATCH ? 'watch' : 'loop'} interrupted (${signal}, twice)`, 'left at once: the running steps may leave a lock (the next run says how to remove it)', { important: true });
      process.exit(128 + (constants.signals[signal] ?? 1));
    }
    interrupted = signal;
    for (const child of children.values()) { try { child.kill(signal); } catch { /* already gone */ } }
    wake?.();
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const s of signals) process.on(s, onSignal);
  if (WATCH) for (const l of state) say(l.name, `loop starts (--watch, stop_on ${stopOn}${loop.onHalt === 'wait' ? ', on_halt wait' : ''}${loop.onFailure !== 'end' ? `, on_failure ${loop.onFailure}` : ''}${maxHours ? `, at most ${maxHours}h` : ''}${maxSteps ? `, at most ${maxSteps} step(s)` : ''})`, { grey: true });
  // The old flag wins over loop.stop_on: say so, loud, before the first round (1.2.12, seen live: three loops ran as `new`
  // with `open` in the configuration and no word about it).
  const flagWarning = lib.stopOnNoticeWarning({ watch: WATCH, stopOnNotice: STOP_ON_NOTICE, stopOn: loop.stopOn, configured: Boolean(config.loop?.stop_on) });
  if (flagWarning) for (const l of state) say(l.name, flagWarning);
  while (state.some((l) => !l.done)) {
    const stopAll = globalStops.some((p) => existsSync(p));
    for (const l of state.filter((x) => !x.done && !x.running)) {
      if (interrupted) { finish(l, `interrupted (${interrupted})`, 128 + (constants.signals[interrupted] ?? 1)); continue; }
      const old = oldStopFile(l.checkout);
      if (old && !warnedOld.has(l.name)) { warnedOld.add(l.name); say(l.name, oldStopWarning(l.name, old)); }
      if (stopAll || existsSync(lineStop(l))) {
        rmSync(lineStop(l), { force: true });
        // One settling run first (1.2.28): a run a gate's ruling completed is ended now, not at the next start.
        const settled = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...childArgs(l.name), '--settle'], { stdio: 'inherit', env: { ...process.env, ...INHERITED_CREDENTIALS, WINGFOIL_RUNNER_LOOP_CHILD: '1' } });
        finish(l, `stop asked (stop file)${settled.status === 0 || settled.status === 10 ? ', the line settled' : `, the settling run ended with exit ${settled.status}`}`);
        continue;
      }
      if (l.haltWait && l.due > Date.now() && !lib.loopOpenNotices(readLedger(), l.name).some((n) => lib.noticeKind(n.key) === 'halt')) {
        say(l.name, 'the halt is closed: the line goes on', { grey: true });
        Object.assign(l, { due: 0, haltWait: false, lastWait: null });
      }
      if (l.due > Date.now() || state.filter((x) => x.running).length >= maxParallel) continue;
      // A gate.mjs --wait for this line (1.2.22): no new run starts until the gate has taken the lock and ended.
      if (gateWaiting(l.name, config)) { if (!l.gateSaid) say(l.name, 'a gate waits for the line: the next run starts once it is ruled', { grey: true }); l.gateSaid = true; continue; }
      l.gateSaid = false;
      l.running = true;
      runStep(l.name, stopOn, (child) => children.set(l.name, child), lib.expandHome(l.checkout)).then((run) => {
        children.delete(l.name);
        l.running = false;
        l.runs += 1;
        if (run.launched) { l.launches.push(run.launched); l.lastWait = null; }
        l.classes = run.launched ? null : run.classes ?? []; // after a launch, what is left is not known yet
        const open = lib.loopOpenNotices(readLedger(), l.name); // the signed ledger, not the checkout's file (1.2.11, B-2)
        const noticeStopWhy = stopOn ? lib.noticeStop({ open, stopOn, ignore: loop.ignoreNotices, noticed: run.noticed, onHalt: loop.onHalt, onFailure: loop.onFailure }) : null;
        if (interrupted) { finish(l, `interrupted (${interrupted})`, 128 + (constants.signals[interrupted] ?? 1)); wake?.(); return; }
        const next = lib.watchNext({ watch: WATCH, run, launches: l.launches.length, maxSteps, startedMs: started, nowMs: Date.now(), maxHours, pollMinutes: loop.pollMinutes, stopAsked: false, noticeStopWhy, quickReruns: l.quick, stopOn, onHalt: loop.onHalt, onFailure: loop.onFailure });
        l.quick = next.action === 'again' && !run.launched ? l.quick + 1 : 0;
        if (next.action === 'end') {
          l.limited = /--max-(steps|hours)/.test(next.why ?? '');
          finish(l, next.why, next.exit === 10 && l.launches.length ? 0 : next.exit);
        } else if (next.action === 'sleep') {
          l.due = Date.now() + next.ms;
          // Said once per wait: the same wait, polled again, prints nothing.
          const sig = `${next.why === 'failure' ? 'failure' : run.wait}|${(run.classes ?? []).map((c) => `${c.step}:${c.kind}`).join(',')}`;
          if (sig !== l.lastWait) say(l.name, `waiting (${next.why === 'approver' && (run.exit === 11 || run.wait === 'line') ? `approver: ${run.exit === 11 ? 'the line is halted, --resume' : 'a notice holds the line, its ruling'} lets it go on` : next.why === 'failure' ? 'failure: the run failed, its notice says why (on_failure)' : run.wait ?? next.why}): tries again every ${Math.max(1, Math.round(next.ms / 60000))} min while it lasts`, { grey: true });
          l.lastWait = sig;
          // A halted line wakes as soon as --resume closes its halt (1.2.30, on_halt: wait), not one poll later.
          l.haltWait = next.why === 'approver' && run.exit === 11;
        } else l.due = 0;
        wake?.();
      });
    }
    if (state.every((l) => l.done)) break;
    const dues = state.filter((l) => !l.done && !l.running).map((l) => l.due - Date.now());
    await nap(Math.max(200, Math.min(10000, ...dues.filter((ms) => ms > 0), 10000)));
  }
  if (state.every((l) => l.done)) for (const p of globalStops) if (existsSync(p)) rmSync(p, { force: true });
  for (const l of state) note(l.name, { kind: 'end', why: l.why, exit: l.exit, launches: l.launches, classes: l.classes });
  if (WATCH) for (const l of state) for (const text of lib.balanceLines([{ line: l.name, launches: l.launches, classes: l.classes, why: l.why, limited: l.limited }])) say(l.name, text, { grey: true });
  for (const s of signals) process.off(s, onSignal);
  const ended = lib.loopEndNotice({ project: PROJECT, watch: WATCH, signal: interrupted, lines: state.map((l) => ({ name: l.name, why: l.why, exit: l.exit, launches: l.launches.length })) });
  if (ended) tell(config, ended.title, ended.body, { important: true });
  const codes = state.map((l) => l.exit);
  process.exitCode = codes.includes(11) ? 11 : codes.includes(13) ? 13 : codes.find((c) => c !== 0) ?? 0;
}

const LOOP_WANTED = !LOOP_CHILD && !DRY && (WATCH || LINES || UNTIL_IDLE)
  && !(CHECK_CONFIG || CLOSE || RESUME || READ || STATUS || DOCTOR || UPDATE || MIGRATE_STATE || RENUMBER || CHECK_GIT || AMEND_ORDER || STOP);
if (LOOP_WANTED) await runLoop();
else main();
