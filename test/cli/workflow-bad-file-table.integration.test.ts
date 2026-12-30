/**
 * task-407, second pass (reject of 2026-12-26, point 1) — the whole table of the design's item 5, one row per command,
 * with one workflow file declaring neither `startable` nor `includable` (`bug-482`, D6 (a)):
 *
 * - the read `workflow tree` answers (exit 0) with the file's diagnostic in `diagnostics` (the others of the table are in
 *   `workflow-bad-file-reads.integration.test.ts`, the Resources in `test/mcp/workflow-bad-file-resources.test.ts`);
 * - the writes `end`, `finalize`, `adopt` (`--plan` too), `rekey`, `create`, `remove`, `memory add --workflow` and
 *   `agent execute` refuse (exit 1) with today's message, which names the file, and write no commit
 *   (characterization: they pass on the first run; `workflow start` is pinned in the sibling suite).
 *
 * AC 6, the two missing cases: a binding key used only by a file of AC 7 does not warn (the file counts as loaded), and this
 * repository's own registry has no diagnostic.
 *
 * AC 5's half on a check binding (`args` with `manual: true`) is pinned in `test/core/workflow-evidence.test.ts`
 * (task-298 AC 1), so no second test is written for it here.
 *
 * Black-box: the compiled CLI (`dist/cli.js`, built by the jest global setup) in a scratch git repository; only exit codes,
 * output, the JSON `diagnostics` array, the commit count and the working-tree status are read.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

const CODE = 'E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE';
const TIMEOUT = 60_000;

const MEMORY_YAML = `version: 1.0
types:
  plan:
    path: "docs/plans/{scope}/{id}.md"
    id_pattern: "{workflow}-{phase}-plan"
    template:
      frontmatter:
        required: [ title, workflow, phase ]
      file: "memory/templates/plan.md"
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
      roles: [ developer, approver ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
`;

const PLAN_TEMPLATE = '---\nid: ""\ntype: plan\ntitle: ""\nstatus: draft\nworkflow: ""\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Steps\n';
const MAIN ='name: main\nstartable: true\nphases:\n  - name: do\n    role: developer\n';
const DRAFT = 'name: draft\nphases:\n  - name: idle\n';

interface Diag {
  readonly code: string;
  readonly severity: string;
  readonly path: string;
}

function project(repo: string, extra: Record<string, string> = {}): void {
  writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/main.yaml\n  - workflows/custom/draft.yaml\n');
  writeFixtureFile(repo, '.wingfoil/workflows/custom/main.yaml', MAIN);
  writeFixtureFile(repo, '.wingfoil/workflows/custom/draft.yaml', DRAFT);
  writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(repo, '.wingfoil/memory/templates/plan.md', PLAN_TEMPLATE);
  for (const [path, content] of Object.entries(extra)) writeFixtureFile(repo, path, content);
  commitAll(repo, 'fixture');
}

function commitCount(repo: string): number {
  return Number(spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo, encoding: 'utf-8' }).stdout.trim());
}

function dirty(repo: string): string {
  return spawnSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf-8' }).stdout;
}

function diagnosticsOf(stdout: string): Diag[] {
  return (JSON.parse(stdout) as { diagnostics: Diag[] }).diagnostics;
}

describe('task-407 AC 7 — the table of design item 5, one row per command', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    project(repo);
  });
  afterEach(() => removeTempDir(repo));

  it('read `workflow tree main --preview`: exit 0 and the file\'s diagnostic, severity error, in diagnostics', () => {
    const run = runCliEntry(repo, ['workflow', 'tree', 'main', '--preview', '--format', 'json']);
    expect(run.status).toBe(0);
    const bad = diagnosticsOf(run.stdout).filter((d) => d.code === CODE);
    expect(bad).toHaveLength(1);
    expect(bad[0]?.severity).toBe('error');
  }, TIMEOUT);

  it.each([
    ['end', ['workflow', 'end', 'main']],
    ['finalize', ['workflow', 'finalize', 'main', '--step', 'main.do', '--reason', 'done by hand']],
    ['adopt', ['workflow', 'adopt', 'main', '--step', 'main.do', '--element', 'plan:p-1', '--reason', 'created by hand']],
    ['adopt --plan', ['workflow', 'adopt', 'main', '--plan']],
    ['rekey', ['workflow', 'rekey', 'main', '--from', 'main.do', '--to', 'main.did', '--reason', 'renamed']],
    ['create', ['workflow', 'create', 'another', '--kind', 'main']],
    ['remove', ['workflow', 'remove', 'main']],
    ['memory add --workflow', ['memory', 'add', '--type', 'plan', '--title', 'a plan', '--workflow', 'main']],
    ['agent execute', ['agent', 'execute', '--next']],
  ])('characterization, write `%s`: refuses with exit 1, names the file, writes no commit', (_row, args) => {
    const before = commitCount(repo);
    const run = runCliEntry(repo, args);
    expect(run.status).toBe(1);
    expect(`${run.stdout}${run.stderr}`).toContain(CODE);
    expect(`${run.stdout}${run.stderr}`).toContain('draft.yaml');
    expect(commitCount(repo)).toBe(before);
    expect(dirty(repo)).toBe('');
  }, TIMEOUT);
});

describe('task-407 AC 6 — W_BINDING_KEY_UNUSED beside a file of AC 7, and on this repository', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    project(repo, {
      '.wingfoil/workflows/custom/draft.yaml': 'name: draft\nphases:\n  - name: idle\n    checks:\n      pre: [ "draft.check" ]\n',
      '.wingfoil/workflows/bindings.yaml': 'version: 1.0\nchecks:\n  draft.check: { manual: true }\n  dead.key: { manual: true }\n',
    });
  });
  afterEach(() => removeTempDir(repo));

  it('characterization: a key named only by the file of AC 7 does not warn; a key nobody names still does', () => {
    const run = runCliEntry(repo, ['workflow', 'list', '--format', 'json']);
    expect(run.status).toBe(0);
    const diagnostics = diagnosticsOf(run.stdout);
    expect(diagnostics.filter((d) => d.code === 'W_BINDING_KEY_UNUSED').map((d) => d.path)).toEqual(['checks.dead.key']);
    expect(diagnostics.filter((d) => d.code === CODE)).toHaveLength(1);
  }, TIMEOUT);

  it('characterization: this repository\'s registry has no W_BINDING_KEY_UNUSED', () => {
    const run = runCliEntry(join(__dirname, '..', '..'), ['workflow', 'list', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(diagnosticsOf(run.stdout).filter((d) => d.code === 'W_BINDING_KEY_UNUSED')).toEqual([]);
  }, TIMEOUT);
});
