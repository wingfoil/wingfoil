/**
 * task-358 AC 1 (e) (red-first, `bug-469` Expected; `spec-003-workflows-yaml-schema` Layer 3) — on this repository,
 * `workflow next` and `workflow status` print no `W_WORKFLOW_UNBOUND_TOKEN`, in either output form: every token is bound
 * `run` or `manual: true` in `.wingfoil/workflows/bindings.yaml`.
 *
 * The compiled CLI (`dist/cli.js`, rebuilt by the jest global setup) is spawned through the shared helper with this
 * repository as its working directory, as an operator runs it. The count before (68 on the task's base) is in the
 * task's Execution Notes. `W_INSTANCE_PRE_MARKER` (spec-017 §3.2) is expected on `workflow status` while open instances
 * predate the start marker, and is not asserted here. The registry half (no diagnostic at all at `HEAD`) is
 * `test/core/workflow-bindings-complete.test.ts`.
 *
 * task-388 (`bug-534`, characterization of AC 1 and AC 2, design ruling: filter, no clean checkout): the CLI answers
 * from `HEAD` (spec-017 §1.2), so the cases above read the configuration as `HEAD` holds it and assert only on
 * `W_WORKFLOW_UNBOUND_TOKEN`; a pending amendment (an element edited and left uncommitted, `dl-047`) adds only
 * `W_UNCOMMITTED_INPUTS`. The last `describe` pins both halves of AC 2 on a scratch `git clone --local` of `HEAD`.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { removeTempDir } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

const ROOT = join(__dirname, '..', '..');
const UNBOUND = 'W_WORKFLOW_UNBOUND_TOKEN';
const UNCOMMITTED = 'W_UNCOMMITTED_INPUTS';

interface Diag {
  readonly code: string;
}

function unboundIn(stdout: string): Diag[] {
  const payload = JSON.parse(stdout) as { diagnostics: readonly Diag[] };
  return payload.diagnostics.filter((d) => d.code === UNBOUND);
}

describe('task-358 AC 1 (e) — workflow next and workflow status report no unbound token on this repository', () => {
  it('workflow next --format json: exit 0, no W_WORKFLOW_UNBOUND_TOKEN among its diagnostics', () => {
    const run = runCliEntry(ROOT, ['workflow', 'next', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(unboundIn(run.stdout)).toEqual([]);
  });

  it('workflow status --format json: exit 0, no W_WORKFLOW_UNBOUND_TOKEN among its diagnostics', () => {
    const run = runCliEntry(ROOT, ['workflow', 'status', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(unboundIn(run.stdout)).toEqual([]);
  });

  it('workflow next (console): exit 0, no unbound token on either stream; stdout holds no W_ code and no diagnostic(s) line', () => {
    const run = runCliEntry(ROOT, ['workflow', 'next']);
    expect(run.status).toBe(0);
    expect(`${run.stdout}${run.stderr}`).not.toContain(UNBOUND);
    // task-373 D7 (dl-176 (a)): diagnostics are stderr warnings, so stdout carries no code and no count of them.
    expect(run.stdout).not.toMatch(/\bW_[A-Z_]+/);
    expect(run.stdout).not.toMatch(/diagnostic\(s\)/);
  });

  it('workflow status (console): exit 0, no unbound token on either stream', () => {
    const run = runCliEntry(ROOT, ['workflow', 'status']);
    expect(run.status).toBe(0);
    expect(`${run.stdout}${run.stderr}`).not.toContain(UNBOUND);
  });
});

describe('task-388 AC 1, AC 2 (bug-534) — the verdict follows HEAD, not the working tree, on a scratch clone', () => {
  let dir: string;
  const CLONE_TIMEOUT_MS = 60_000;

  function git(...args: string[]): string {
    const run = spawnSync(
      'git',
      ['-C', dir, '-c', 'user.name=Unbound Fixture', '-c', 'user.email=unbound-fixture@example.invalid', ...args],
      { encoding: 'utf-8' },
    );
    if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr}`);
    return run.stdout.trim();
  }

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'wf-unbound-none-')), 'repo');
    expect(spawnSync('git', ['clone', '-q', '--local', ROOT, dir]).status).toBe(0);
  }, CLONE_TIMEOUT_MS);

  afterEach(() => {
    if (dir !== undefined) removeTempDir(join(dir, '..'));
  });

  it('an uncommitted edit to a Memory element: workflow next passes — exit 0, the dirty input is seen, no unbound token', () => {
    const element = git('ls-files', 'docs/04_memory/bugs').split('\n')[0];
    expect(element).toBeDefined();
    if (element === undefined) throw new Error('no bug file found under docs/04_memory/bugs in the scratch clone');
    appendFileSync(join(dir, element), '\nA pending amendment, left uncommitted.\n');
    expect(git('status', '--short')).not.toBe('');

    const json = runCliEntry(dir, ['workflow', 'next', '--format', 'json']);
    expect(json.status).toBe(0);
    const codes = (JSON.parse(json.stdout) as { diagnostics: readonly Diag[] }).diagnostics.map((d) => d.code);
    expect(codes).toContain(UNCOMMITTED);
    expect(codes).not.toContain(UNBOUND);

    const consoleRun = runCliEntry(dir, ['workflow', 'next']);
    expect(consoleRun.status).toBe(0);
    expect(`${consoleRun.stdout}${consoleRun.stderr}`).not.toContain(UNBOUND);
    expect(consoleRun.stdout).not.toMatch(/\bW_[A-Z_]+/);
    expect(consoleRun.stdout).not.toMatch(/diagnostic\(s\)/);
  }, CLONE_TIMEOUT_MS);

  it('an unbound token committed at HEAD: workflow next still reports W_WORKFLOW_UNBOUND_TOKEN', () => {
    const file = join(dir, '.wingfoil', 'workflows', 'custom', 'dev-loop.yaml');
    const text = readFileSync(file, 'utf-8');
    const needle = 'post: ["tests.exist", ';
    expect(text).toContain(needle);
    writeFileSync(file, text.replace(needle, 'post: ["tests.exist", "fixture.unbound-token-388", '));
    git('add', '.wingfoil/workflows/custom/dev-loop.yaml');
    git('commit', '-q', '--no-verify', '-m', 'test: commit a check token bindings.yaml does not bind');
    expect(git('status', '--short')).toBe('');

    const json = runCliEntry(dir, ['workflow', 'next', '--format', 'json']);
    expect(json.status).toBe(0);
    expect(unboundIn(json.stdout).length).toBeGreaterThan(0);
  }, CLONE_TIMEOUT_MS);
});
