#!/usr/bin/env node
// The approver's push of a line, and the runner home brought level after it, in one command (directive runner, 1.2.28).
// It shows what would go to origin, asks yes or no in the approver's own terminal (the answer is the approver's OK to
// the push: without a yes nothing is pushed), pushes from the runner home what the line's checkout holds, then
// fast-forwards the home to the trusted ref and installs its dependencies when the lock changed. Never run by an agent.
// Usage: node scripts/runner/sync.mjs --line <line> [--branch <branch>] [--config <file>]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';
import { versionLine } from '../lib/version.mjs';

console.log(versionLine());
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name) => { const at = process.argv.indexOf(name); return at === -1 ? null : process.argv[at + 1]; };
const stop = (message) => { console.error(`sync: ${message}`); process.exit(2); };
const say = (message) => console.log(`sync: ${message}`);
const lineName = arg('--line');
if (!lineName) stop('usage: sync.mjs --line <line> [--branch <branch>] [--config <file>]');
const marker = lib.AGENT_MARKERS.find((name) => process.env[name]);
if (marker) stop(`${marker} is set: a push is confirmed from the approver's own terminal, never from an agent`);
// The question is the approver's OK: only a terminal answers it, never a pipe, a file or a flag.
if (!process.stdin.isTTY || !process.stdout.isTTY) stop("the push is confirmed in the approver's own terminal: run sync.mjs in an interactive terminal, with no pipe and no redirection");

const config = lib.readConfig(arg('--config') ?? join(REPO, 'config/runner.yaml'));
let line;
try { line = lib.lineConfig(config, lineName); } catch (error) { stop(error.message); }
const branch = arg('--branch') ?? line.branch;
if (!lib.safeRef(branch)) stop(`${branch} is not a plain branch name`);
const HOME = lib.expandHome(config.paths?.runner) ?? REPO;
const ref = config.paths?.trusted_ref ?? 'origin/main';
const co = line.checkout;
// The checkout is written by agents, and this command runs as the approver: git runs without hooks or fsmonitor.
Object.assign(process.env, lib.safeGitEnv(process.env));
const NET_MS = 120000;
const g = (cwd, args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: lib.NETWORK_GIT.includes(args.find((a) => !a.startsWith('-') && !a.includes('=')) ?? '') ? NET_MS : undefined });
const first = (r) => String(r.stderr || r.stdout || r.error?.message || `exit ${r.status}`).trim().split('\n')[0];

// 1. Where it runs: the runner home, as run.mjs and gate.mjs; a home only behind the trusted ref is what this command
// mends, anything else stops it. The checkout's git config runs nothing either.
const problems = lib.homeTrustProblems({ config, home: HOME, repo: REPO, git: (args) => g(HOME, args), fetch: true, onFetch: (f) => { if (f.error) stop(`could not fetch ${f.remote} in the runner home (${f.error}): nothing pushed`); } });
const blocking = problems.filter((p) => !p.includes('(clean, a fast-forward brings it level)'));
if (blocking.length) stop(blocking.join('\nsync: '));
if (!existsSync(join(co, '.git'))) stop(`the checkout of line ${lineName} is not at ${co}`);
const unsafe = lib.unsafeGitConfig(g(co, lib.GIT_CONFIG_LIST).stdout);
if (unsafe.length) stop(unsafe.map((l) => lib.gitConfigProblem("the checkout's git config", l)).join('\nsync: '));

// 2. What would go: the checkout's branch fetched into the home, pinned to the commit shown, against origin's copy.
const fetched = g(HOME, ['fetch', '-q', '--no-tags', co, `refs/heads/${branch}`]);
if (fetched.status !== 0) stop(`git fetch of ${branch} from the checkout ${co} failed: ${first(fetched)}`);
const sha = g(HOME, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}']).stdout.trim();
if (!/^[0-9a-f]{40,64}$/.test(sha)) stop(`no commit of ${branch} in the checkout ${co}`);
const origin = g(HOME, ['fetch', '-q', '--no-tags', 'origin']);
if (origin.status !== 0) stop(`git fetch origin in the runner home failed: ${first(origin)}; nothing pushed`);
const base = g(HOME, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`]).stdout.trim() || null;
const EMPTY_TREE = g(HOME, ['hash-object', '-t', 'tree', '/dev/null']).stdout.trim();
let pushed = false;
if (base === sha) say(`origin/${branch} already has ${sha.slice(0, 12)}: nothing to push`);
else if (base && g(HOME, ['merge-base', '--is-ancestor', sha, base]).status === 0) say(`origin/${branch} is ahead of the checkout's ${branch}: nothing to push`);
else {
  if (base && g(HOME, ['merge-base', '--is-ancestor', base, sha]).status !== 0) {
    stop(`origin/${branch} has commits the checkout's ${branch} lacks: a push would not be a fast-forward. Merge origin into the checkout first: ${lib.approverGit({ home: HOME, line: lineName, checkout: co, commands: [['fetch', 'origin'], ['merge', `origin/${branch}`]] })}; then run sync.mjs again`);
  }
  const range = base ? `${base}..${sha}` : sha;
  const count = Number(g(HOME, ['rev-list', '--count', range]).stdout.trim()) || 0;
  const from = base ?? EMPTY_TREE;
  console.log(`\nTo push to origin/${branch}${base ? '' : ' (a new branch)'}: ${count} commit${count === 1 ? '' : 's'}, up to ${sha.slice(0, 12)}`);
  console.log(g(HOME, ['log', '--format=  %h %s', '-n', '30', range]).stdout.trimEnd());
  if (count > 30) console.log(`  … and ${count - 30} more`);
  console.log(`\nFiles:\n${g(HOME, ['diff', '--stat=120', from, sha]).stdout.trimEnd()}`);
  // The machine's own paths in what goes out, as a notice would hide them (lib.publicText's places).
  const places = { [tmpdir()]: '<tmp>', [homedir()]: '<home>', [HOME]: '<runner home>' };
  for (const [name, entry] of Object.entries(config.lines ?? {})) {
    places[lib.expandHome(entry.worktrees)] = `<${name} worktrees>`;
    places[lib.expandHome(entry.checkout)] = `<${name} checkout>`;
  }
  const hits = lib.machinePathHits(g(HOME, ['diff', from, sha]).stdout, places);
  console.log(hits.length ? `\nWARNING: the added lines name paths of this machine: ${hits.join(', ')}` : '\nNo path of this machine in the added lines.');
  // The project's own checks of what goes out (1.2.29, config sync_checks, a project's report: the push runs with no
  // hook): each runs from the runner home, in the checkout, before the question; one that fails stops here.
  for (const check of lib.syncChecks(config)) {
    const argv = lib.checkArgv(check, HOME, (p) => existsSync(p));
    const env = { ...process.env, WINGFOIL_SYNC_BASE: base ?? EMPTY_TREE, WINGFOIL_SYNC_HEAD: sha, WINGFOIL_SYNC_BRANCH: branch };
    const run = spawnSync(argv[0], argv.slice(1), { cwd: co, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.status !== 0) stop(`the check ${argv.join(' ')} failed (exit ${run.status ?? run.signal}): nothing pushed\n${String(run.stdout + run.stderr).trim().split('\n').slice(-15).join('\n')}`);
    say(`check passed: ${argv.join(' ')}`);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\nPush ${count} commit${count === 1 ? '' : 's'} of ${branch} to origin? [y/N] `);
  rl.close();
  if (!lib.syncConfirmed(answer)) { say('not confirmed: nothing pushed, the home is not touched'); process.exit(1); }
  const push = spawnSync('git', ['-C', HOME, 'push', 'origin', `${sha}:refs/heads/${branch}`], { stdio: 'inherit', timeout: NET_MS });
  if (push.status !== 0) stop(`git push to origin/${branch} failed (exit ${push.status ?? push.error?.code}): the home is not touched`);
  pushed = true;
  say(`pushed ${sha.slice(0, 12)} to origin/${branch}`);
}

// 2b. The checkout's tags on what origin now holds, origin lacks (1.2.29, a project's report: a release tag needed a push
// by hand): shown, and pushed only on a yes of their own.
const ours = g(co, ['tag', '--merged', sha]).stdout.split('\n').map((s) => s.trim()).filter(Boolean);
const remote = new Set(g(HOME, ['ls-remote', '--tags', 'origin']).stdout.split('\n').map((l) => l.split('\t')[1]?.replace(/^refs\/tags\//, '').replace(/\^\{\}$/, '')).filter(Boolean));
const newTags = ours.filter((tag) => !remote.has(tag) && lib.safeRef(tag));
if (newTags.length && (pushed || base === sha || (base && g(HOME, ['merge-base', '--is-ancestor', sha, base]).status === 0))) {
  console.log(`\nTags of the checkout on ${branch} that origin has not got: ${newTags.slice(0, 20).join(', ')}${newTags.length > 20 ? ` … and ${newTags.length - 20} more` : ''}`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Push ${newTags.length} tag${newTags.length === 1 ? '' : 's'} to origin? [y/N] `);
  rl.close();
  if (!lib.syncConfirmed(answer)) say('tags not pushed');
  else for (const tag of newTags) {
    const got = g(HOME, ['fetch', '-q', '--no-tags', co, `refs/tags/${tag}`]);
    const object = got.status === 0 ? g(HOME, ['rev-parse', '--verify', 'FETCH_HEAD']).stdout.trim() : '';
    const sent = object ? spawnSync('git', ['-C', HOME, 'push', 'origin', `${object}:refs/tags/${tag}`], { stdio: 'inherit', timeout: NET_MS }) : { status: 1 };
    say(sent.status === 0 ? `tag ${tag} pushed` : `tag ${tag} not pushed (${object ? `git push exit ${sent.status}` : 'not fetched from the checkout'})`);
  }
}

// 3. The home brought level with the trusted ref: a fast-forward of a clean home only, and npm ci when the lock moved.
// While a run of a line holds its lock the home stays as it is: a run reads it.
const fetchTrusted = lib.fetchTrustedRef({ ref, git: (args) => g(HOME, args) });
if (fetchTrusted.error) stop(`could not fetch ${fetchTrusted.remote} in the runner home (${fetchTrusted.error})${pushed ? ': the push is done, run sync.mjs again for the home' : ''}`);
const head = g(HOME, ['rev-parse', 'HEAD']).stdout.trim();
const target = g(HOME, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).stdout.trim();
let moved = false;
if (!target) stop(`the trusted ref ${ref} does not exist in the runner home ${HOME}`);
if (head === target) say(`the runner home is level with ${ref}`);
else if (g(HOME, ['merge-base', '--is-ancestor', head, target]).status !== 0) say(`the runner home is not behind ${ref} (it has commits of its own): not touched`);
else if (g(HOME, ['status', '--porcelain', '--untracked-files=all', '--', ...lib.HOME_PATHS]).stdout.trim()) say(`the runner home has changes of its own in what decides what runs: not touched; look at them (git -C ${lib.shellWord(HOME)} status)`);
else {
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const limits = { staleMinutes: config.limits?.lock_stale_minutes ?? 120, alive };
  const running = Object.entries(config.lines ?? {}).filter(([, e]) => {
    const dir = join(lib.expandHome(e.checkout) ?? '', '.git');
    return [lib.markName('.lock'), lib.markName('.lock', true)].some((name) => existsSync(join(dir, name)) && lib.liveLock(join(dir, name), limits));
  }).map(([name]) => name);
  if (running.length) {
    say(`a run of line ${running.join(', ')} is in progress and reads the home: the home stays behind ${ref}; run sync.mjs again when it ends${pushed ? ' (nothing more will be pushed)' : ''}`);
    process.exit(pushed ? 0 : 10);
  }
  const lockMoved = Boolean(g(HOME, ['diff', '--name-only', head, target, '--', 'package-lock.json']).stdout.trim());
  const ff = g(HOME, ['merge', '--ff-only', '--quiet', target]);
  if (ff.status !== 0) stop(`git merge --ff-only ${ref} in the runner home failed: ${first(ff)}`);
  moved = true;
  say(`the runner home is brought level with ${ref} (${target.slice(0, 12)})`);
  if (lockMoved) {
    say('package-lock.json changed: npm ci --ignore-scripts in the runner home');
    const ci = spawnSync('npm', ['ci', '--ignore-scripts'], { cwd: HOME, stdio: 'inherit' });
    if (ci.status !== 0) stop(`npm ci --ignore-scripts failed in the runner home (exit ${ci.status}): run it there by hand (cd ${lib.shellWord(HOME)} && npm ci --ignore-scripts)`);
  }
}

// 4. The line's loop: whether it goes on by itself, or the one command that starts it again.
let lastRun = null;
try {
  const project = JSON.parse(readFileSync(join(HOME, 'package.json'), 'utf8')).name;
  lastRun = JSON.parse(readFileSync(join(dirname(lib.ledgerFile(project)), `last-run-${String(lineName).replace(/[^\w.@-]+/g, '_')}.json`), 'utf8'));
} catch { /* no run recorded */ }
say(lib.loopAfterSync({ lastRun, home: HOME, line: lineName, moved }));
