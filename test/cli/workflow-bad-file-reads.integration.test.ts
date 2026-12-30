/**
 * task-407 AC 7 (`bug-482`, design ruling D6 (a), D7 (a); `spec-003-workflows-yaml-schema` § Diagnostics "Shape",
 * `spec-017-workflow-commands-and-state-deduction` §2) — with one workflow file declaring neither `startable` nor
 * `includable`, the commands that only read answer (exit 0) and carry `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE` in
 * `diagnostics`; every command that writes still refuses (exit 1) and writes no commit; a second error in the project still
 * fails the reads.
 *
 * The compiled CLI (`dist/cli.js`, built by the jest global setup) is spawned in a scratch git repository holding the fixture
 * configuration. Black-box: only exit codes, the JSON `diagnostics` array and the commit count are read.
 */
import { spawnSync } from 'node:child_process';

import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

const CODE = 'E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE';

const MEMORY_YAML = `version: 1.0
types:
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;

const MAIN = 'name: main\nstartable: true\nphases:\n  - name: do\n    role: developer\n';
const DRAFT = 'name: draft\nphases:\n  - name: idle\n';

interface Diag {
  readonly code: string;
  readonly severity: string;
}

function project(repo: string, extra: Record<string, string> = {}): void {
  writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/main.yaml\n  - workflows/custom/draft.yaml\n');
  writeFixtureFile(repo, '.wingfoil/workflows/custom/main.yaml', MAIN);
  writeFixtureFile(repo, '.wingfoil/workflows/custom/draft.yaml', DRAFT);
  writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
  for (const [path, content] of Object.entries(extra)) writeFixtureFile(repo, path, content);
  commitAll(repo, 'fixture');
}

function commitCount(repo: string): number {
  const run = spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo, encoding: 'utf-8' });
  return Number(run.stdout.trim());
}

function diagnosticsOf(stdout: string): Diag[] {
  return (JSON.parse(stdout) as { diagnostics: Diag[] }).diagnostics;
}

describe('task-407 AC 7 — one workflow file neither startable nor includable (bug-482)', () => {
  let repo: string;
  const TIMEOUT = 60_000;
  beforeEach(() => {
    repo = makeTempGitRepo();
    project(repo);
  });
  afterEach(() => removeTempDir(repo));

  it.each([
    [['workflow', 'list']],
    [['workflow', 'list', '--all']],
    [['workflow', 'show', 'main']],
    [['workflow', 'status']],
    [['workflow', 'next']],
    [['agent', 'list']],
  ])('read `%j`: exit 0 and the file\'s diagnostic, severity error, in diagnostics', (args) => {
    const run = runCliEntry(repo, [...args, '--format', 'json']);
    expect(run.status).toBe(0);
    const bad = diagnosticsOf(run.stdout).filter((d) => d.code === CODE);
    expect(bad).toHaveLength(1);
    expect(bad[0]?.severity).toBe('error');
  }, TIMEOUT);

  it('workflow list answers with the other workflows; --all also shows the bad one, plain list leaves it out', () => {
    const plain = runCliEntry(repo, ['workflow', 'list', '--format', 'json']);
    expect(plain.stdout).toContain('"main"');
    expect(plain.stdout).not.toContain('"draft"');
    const all = runCliEntry(repo, ['workflow', 'list', '--all', '--format', 'json']);
    expect(all.stdout).toContain('"draft"');
  }, TIMEOUT);

  it('workflow show <the bad workflow> shows it as neither startable nor includable', () => {
    const run = runCliEntry(repo, ['workflow', 'show', 'draft', '--format', 'json']);
    expect(run.status).toBe(0);
    const payload = JSON.parse(run.stdout) as { workflow?: { startable?: boolean; includable?: boolean } };
    expect(payload.workflow?.startable).toBe(false);
    expect(payload.workflow?.includable).toBe(false);
  }, TIMEOUT);

  it.each([
    [['workflow', 'start', 'main']],
    [['workflow', 'start', 'main', '--dry-run']],
    [['workflow', 'start', 'draft']],
  ])('characterization, write `%j`: refuses with exit 1, names the file, writes no commit', (args) => {
    const before = commitCount(repo);
    const run = runCliEntry(repo, args);
    expect(run.status).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain(CODE);
    expect(`${run.stdout}${run.stderr}`).toContain('draft.yaml');
    expect(commitCount(repo)).toBe(before);
  }, TIMEOUT);

  it('a second error in the project still fails the reads', () => {
    writeFixtureFile(repo, '.wingfoil/workflows/custom/main.yaml', 'name: main\nstartable: true\nphases:\n  - name: do\n    role: nobody\n');
    commitAll(repo, 'a second error');
    const run = runCliEntry(repo, ['workflow', 'list', '--format', 'json']);
    expect(run.status).toBe(1);
  }, TIMEOUT);
});
