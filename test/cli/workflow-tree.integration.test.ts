/**
 * task-383 AC 1–3 (red-first, `bug-485`; `spec-017` §7.13, §8's `tree` console sentence, §10; `spec-008` §12) —
 * `wingfoil workflow tree` on the compiled CLI: `--format json` prints the operation's value, `--format console` the
 * lines of the design's item 6 (one line per phase node indented by its depth, ruling D9), each refusal its exit
 * code and its `error:` / `hint:` lines on stderr, and a preview writes nothing in either format.
 *
 * Today the CLI answers `error: unknown command 'tree'`, exit 2 (`node dist/cli.js workflow tree
 * sw-life-cycle-1-plan`, recorded in the task's design notes), so every case fails on its assertion. The refusal
 * texts of a missing `<ref>` follow the registrar's form (`node dist/cli.js workflow show` → `error: missing required
 * argument: <ref>` / `hint: usage: wingfoil workflow show <ref>`, exit 2). The operation's own cases are
 * `test/core/workflow-tree-{closed,open,preview}.test.ts`.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureGitEnv, git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { CLOSED_INSTANCE, writeClosedRunProject, type ClosedRunCommits } from '../core/helpers/closed-run-fixture';
import { HELD_FRONTIER, HELD_INSTANCE, writeHeldUngatedProject } from '../core/helpers/held-ungated-fixture';
import { writeRefProject } from '../core/helpers/ref-not-open-fixture';
import { CLI_ENTRY, runCliEntry, spawnCapture } from './helpers/spawn-cli';

const rev = (root: string, what: string): string => git(root, ['rev-parse', what]).trim();

/** The three git reads a "commits nothing" check compares (design AC 3). */
function gitState(root: string): string[] {
  return [git(root, ['rev-parse', 'HEAD']), git(root, ['status', '--porcelain=v1', '--untracked-files=all']), git(root, ['for-each-ref'])];
}

const lines = (text: string): string[] => text.split('\n');

describe('task-383 AC 1 — workflow tree <closed instance plan id> on the compiled CLI', () => {
  let repo: string;
  let commits: ClosedRunCommits;
  beforeAll(() => {
    repo = makeTempGitRepo();
    commits = writeClosedRunProject(repo, { end: 'finalize' });
  });
  afterAll(() => removeTempDir(repo));

  it('--format json: exit 0, the TreeResult of the closed run (open false, end commit, deduced at its first parent)', () => {
    const run = runCliEntry(repo, ['workflow', 'tree', CLOSED_INSTANCE, '--format', 'json']);
    expect(run.status).toBe(0);
    const value = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(Object.keys(value)).toEqual(['baseline', 'run', 'preview', 'tree', 'frontier', 'adoptions', 'diagnostics']);
    expect(value['run']).toEqual(expect.objectContaining({ open: false, planStatus: 'done', startCommit: commits.add, endCommit: commits.end, deducedAt: commits.record }));
  });

  it('--format console: exactly the head lines, one line per phase, no frontier, no adoption', () => {
    const run = runCliEntry(repo, ['workflow', 'tree', CLOSED_INSTANCE, '--format', 'console']);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      [
        `run ${CLOSED_INSTANCE} (bug-ingest) — closed, plan done`,
        '  element: bug:bug-1-crash (triaged)',
        `  start: ${commits.add}, end: ${commits.end}, deduced at: ${commits.record}`,
        'phases:',
        '  capture complete',
        '  triage complete',
        '  close-out complete',
        'frontier: none',
        'adoptions: none',
        '',
      ].join('\n'),
    );
    // The default format is the console.
    expect(runCliEntry(repo, ['workflow', 'tree', CLOSED_INSTANCE]).stdout).toBe(run.stdout);
  });

  it('--element without --preview: exit 2, "invalid flag combination: --element needs --preview", nothing written', () => {
    const before = snapshotPersistence(repo);
    const run = runCliEntry(repo, ['workflow', 'tree', CLOSED_INSTANCE, '--element', 'bug:bug-1-crash']);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain('error: invalid flag combination: --element needs --preview\n');
    assertPersistenceUnchanged(repo, before, 'workflow tree --element without --preview');
  });

  it('no <ref>: exit 2, the registrar\'s missing-argument lines', () => {
    const run = runCliEntry(repo, ['workflow', 'tree']);
    expect([run.status, run.stdout, run.stderr]).toEqual([2, '', 'error: missing required argument: <ref>\nhint: usage: wingfoil workflow tree <ref>\n']);
  });

  it('--help names the command, its <ref>, --preview and --element', () => {
    const run = runCliEntry(repo, ['workflow', 'tree', '--help']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('Usage: wingfoil workflow tree [options] <ref>');
    expect(run.stdout).toContain('--preview');
    expect(run.stdout).toContain('--element');
  });
});

describe('task-383 AC 1 — the <ref> refusals on the compiled CLI: exit 1, the error line (and the hint line) on stderr', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeRefProject(repo);
  });
  afterAll(() => removeTempDir(repo));

  it.each([
    ['old-1-plan', 'error: workflow run never opened: old-1-plan\n'],
    ['phase-1-plan', 'error: phase-1-plan is a phase plan of release-cycle.ship, not a workflow run\n'],
    ['release-cycle', 'error: workflow is not open: release-cycle\nhint: wingfoil workflow tree release-cycle --preview shows what a start would deduce\n'],
    ['ghost', 'error: unknown workflow: ghost\n'],
  ])('workflow tree %s', (ref, stderr) => {
    const before = snapshotPersistence(repo);
    const run = runCliEntry(repo, ['workflow', 'tree', ref]);
    expect([run.status, run.stdout, run.stderr]).toEqual([1, '', stderr]);
    assertPersistenceUnchanged(repo, before, `workflow tree ${ref}`);
  });
});

describe('task-383 AC 2 — workflow tree <open ref> --format console: one line per node, indented by its depth (D9)', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeHeldUngatedProject(repo);
  });
  afterAll(() => removeTempDir(repo));

  it('exactly the design\'s lines for the held fixture\'s nested tree', () => {
    const run = runCliEntry(repo, ['workflow', 'tree', HELD_INSTANCE, '--format', 'console']);
    expect(run.status).toBe(0);
    expect(lines(run.stdout)).toEqual([
      `run ${HELD_INSTANCE} (sw-life-cycle) — open, plan draft`,
      '  element: (none)',
      `  start: ${rev(repo, 'HEAD^1')}, end: none, deduced at: ${rev(repo, 'HEAD')}`,
      'phases:',
      '  inception complete',
      '  specification complete',
      '  delivery current (eligible 1, entered 1)',
      '    release-line:rl-1 entered',
      '      approve complete',
      '      releases current (eligible 1, entered 1)',
      '        release:release-1 eligible',
      '          sprint-planning current (missing: state)',
      '          sprint-execution pending',
      '          sprint-review pending',
      '        release:release-2 entered',
      '          sprint-planning complete',
      '          sprint-execution complete',
      '          sprint-review current (missing: state)',
      '      close pending',
      '    release-line:rl-2 eligible',
      '      approve current (missing: state)',
      '      releases pending',
      '      close pending',
      '  sunset pending',
      'frontier:',
      ...HELD_FRONTIER.map((key) => `  - ${key}`),
      'adoptions: none',
      '',
    ]);
  });

  it('--format json: the workflow name and the instance id print the same value', () => {
    const byId = runCliEntry(repo, ['workflow', 'tree', HELD_INSTANCE, '--format', 'json']);
    const byName = runCliEntry(repo, ['workflow', 'tree', 'sw-life-cycle', '--format', 'json']);
    expect(byId.status).toBe(0);
    expect(JSON.parse(byName.stdout)).toEqual(JSON.parse(byId.stdout));
  });
});

describe('task-383 AC 3 — workflow tree <name> --preview on the compiled CLI writes nothing', () => {
  it.each(['json', 'console'])('--format %s: exit 0, HEAD, the working tree and every ref unchanged, no plan file', (format) => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo, { start: false });
      const before = snapshotPersistence(repo);
      const gitBefore = gitState(repo);
      const run = runCliEntry(repo, ['workflow', 'tree', 'sw-life-cycle', '--preview', '--format', format]);
      expect(run.status).toBe(0);
      if (format === 'json') expect((JSON.parse(run.stdout) as { preview: unknown }).preview).toBe(true);
      else expect(lines(run.stdout)[0]).toBe(`run ${HELD_INSTANCE} (sw-life-cycle) — preview`);
      assertPersistenceUnchanged(repo, before, `workflow tree --preview --format ${format}`);
      expect(gitState(repo)).toEqual(gitBefore);
      expect(existsSync(join(repo, 'docs', 'plans'))).toBe(false);
    } finally {
      removeTempDir(repo);
    }
  });

  it('--format console with an adoption to make: the head lines, the current phase\'s missing record, and the adoption in workflow adopt --plan\'s sentence', () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo, { start: false, creatingPhase: true });
      const run = runCliEntry(repo, ['workflow', 'tree', 'sw-life-cycle', '--preview']);
      expect(run.status).toBe(0);
      const out = lines(run.stdout);
      expect(out.slice(0, 3)).toEqual([`run ${HELD_INSTANCE} (sw-life-cycle) — preview`, '  element: (none)', `  start: none, end: none, deduced at: ${rev(repo, 'HEAD')}`]);
      expect(out).toContain('  seed-release-line current (missing: record)');
      expect(out.slice(-3)).toEqual(['adoptions:', '  - step sw-life-cycle.seed-release-line: 2 candidates release-line:rl-1, release-line:rl-2', '']);
    } finally {
      removeTempDir(repo);
    }
  });

  it('checks no git identity: with user.name and user.email unset, the preview exits 0 with the same value, while workflow start --dry-run refuses', () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo, { start: false });
      const withIdentity = runCliEntry(repo, ['workflow', 'tree', 'sw-life-cycle', '--preview', '--format', 'json']);
      expect(withIdentity.status).toBe(0);
      git(repo, ['config', '--unset', 'user.name']);
      git(repo, ['config', '--unset', 'user.email']);
      const env = fixtureGitEnv();
      const preview = spawnCapture('node', [CLI_ENTRY, 'workflow', 'tree', 'sw-life-cycle', '--preview', '--format', 'json'], { cwd: repo, env });
      expect(preview.status).toBe(0);
      expect(JSON.parse(preview.stdout)).toEqual(JSON.parse(withIdentity.stdout));
      // The contrast (the code build on the same project): start checks the writer's identity first.
      const start = spawnCapture('node', [CLI_ENTRY, 'workflow', 'start', 'sw-life-cycle', '--dry-run'], { cwd: repo, env });
      expect(start.status).toBe(1);
      expect(start.stderr).toContain('error: git identity not configured (user.name/user.email)\n');
    } finally {
      removeTempDir(repo);
    }
  });
});
