/**
 * task-416 AC 1 (red-first; `bug-296`; `dl-090` Q4; design D1 (a), D4 (a), approved at 7e2ce3aa; `spec-008` §6 and §12's
 * `memory validate` row, `spec-006` §3, as amended) — the step form of `wingfoil memory validate`, through the REAL
 * compiled CLI: `memory validate --workflow <ref> --step <key> [--require <fields>]`.
 *
 * - exit 0, stdout the report `{ instance, step, require, elements: [{ type, id, path, findings: [{ code, message }] }] }`,
 *   when every element the step created carries its type's `template.frontmatter.required` fields (and each `--require`
 *   field), or when the step created none;
 * - exit 1, the report, then `error: required fields not filled in <n> of <m> elements of <key>`, on a finding;
 * - exit 2, no report, for a malformed call (a `<document>` with the step flags, one step flag alone, `--require` alone,
 *   a blank or malformed list), an instance or a step that does not resolve, a phase with no `memory.add` and no scope
 *   element (D4 (a): a broken binding is `2`, never `1`);
 * - read-only (HEAD, the index and the working tree are unchanged); the content is read at `HEAD`, not the working tree;
 * - characterization: `memory validate <document>` keeps its report and its `missing required argument: <document>` (exit 2).
 *
 * Expected red: the command refuses `--workflow`, `error: unknown option '--workflow'`, exit 2.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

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
  bug:
    path: "docs/bugs/{id}.md"
    id_pattern: "bug-{n}-{slug}"
    template:
      frontmatter:
        required: [ title, severity ]
      file: "memory/templates/bug.md"
    states:
      sequence: [ draft, open, closed ]
`;

const PLAN_TEMPLATE = '---\nid: ""\ntype: plan\ntitle: ""\nstatus: draft\nworkflow: ""\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Steps\n';
const BUG_TEMPLATE = '---\nid: ""\ntype: bug\ntitle: ""\nstatus: draft\nseverity: ""\n---\n\n## Description\n';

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
    - name: Alex
      email: alex@example.invalid
      roles: [ developer ]
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;

const INGEST = `name: ingest
startable: true
phases:
  - name: capture
    role: developer
    actions:
      - 'memory.add(type: bug)'
      - memory.submit
    produces:
      - { type: bug, path: "docs/bugs/{id}.md" }
  - name: review
    role: developer
    actions:
      - memory.approve
`;

const INSTANCE = 'ingest-1-plan';
const KEY = 'ingest.capture';

function writeProject(root: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/ingest.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/ingest.yaml', INGEST);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/memory/templates/plan.md', PLAN_TEMPLATE);
  writeFixtureFile(root, '.wingfoil/memory/templates/bug.md', BUG_TEMPLATE);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(root, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer: []\nglobal: []\n');
  writeFixtureFile(root, 'README.md', '# Fixture\n');
  commitAll(root, 'fixture');
}

/** `workflow start ingest`, a body line, `memory submit`: the instance is open (`active`). */
function startInstance(root: string): void {
  expect(runCliEntry(root, ['workflow', 'start', 'ingest']).status).toBe(0);
  appendFileSync(join(root, 'docs/plans/ingest', `${INSTANCE}.md`), '\nThe plan of this run.\n');
  expect(runCliEntry(root, ['memory', 'submit', INSTANCE]).status).toBe(0);
}

/** One bug the step created: `memory add` with the step link, then `severity` written into the draft and committed. */
function addBug(root: string, title: string, severity: string): string {
  const run = runCliEntry(root, ['memory', 'add', '--type', 'bug', '--title', title, '--workflow', INSTANCE, '--step', KEY, '--format', 'json']);
  if (run.status !== 0) throw new Error(`memory add exited ${run.status}: ${run.stderr}`);
  const id = (JSON.parse(run.stdout) as { ids?: string[]; id?: string }).ids?.[0] ?? (JSON.parse(run.stdout) as { id: string }).id;
  const path = join(root, 'docs/bugs', `${id}.md`);
  const text = readFileSync(path, 'utf-8');
  const filled = text.replace(/^severity: .*$/m, `severity: ${severity}`);
  // A draft already carries `severity: ""`: writing the same text leaves nothing to commit, and `memory add` committed it.
  if (filled !== text) {
    writeFixtureFile(root, `docs/bugs/${id}.md`, filled);
    commitAll(root, `fill ${id}`);
  }
  return id;
}

interface Report {
  instance: string;
  step: string;
  require: string[];
  elements: { type: string; id: string; path: string; findings: { code: string; message: string }[] }[];
}

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();

describe('task-416 AC 1 — memory validate --workflow <ref> --step <key> [--require <fields>]', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
    startInstance(repo);
  });
  afterEach(() => removeTempDir(repo));

  it('every created element carries its required fields: exit 0, the report lists each with no finding', () => {
    const a = addBug(repo, 'First', 'high');
    const b = addBug(repo, 'Second', 'low');
    const run = runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const report = JSON.parse(run.stdout) as Report;
    expect(report).toMatchObject({ instance: INSTANCE, step: KEY });
    expect(report.elements.map((e) => e.id).sort()).toEqual([a, b].sort());
    expect(report.elements.every((e) => e.type === 'bug' && e.findings.length === 0)).toBe(true);
  });

  it('two created elements, one with a blank field: exit 1, the report, then the count line', () => {
    addBug(repo, 'Filled', 'high');
    const blank = addBug(repo, 'Blank', '""');
    const run = runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--format', 'json']);
    expect(run.status).toBe(1);
    const report = JSON.parse(run.stdout) as Report;
    const found = report.elements.filter((e) => e.findings.length > 0);
    expect(found.map((e) => e.id)).toEqual([blank]);
    expect(found[0]?.findings[0]?.message).toContain('missing required field: severity');
    expect(run.stderr).toContain(`required fields not filled in 1 of 2 elements of ${KEY}`);
  });

  it('--require adds a field the type does not require: missing is a finding, filled passes; the brackets are optional', () => {
    addBug(repo, 'First', 'high');
    const missing = runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--require', '[title, severity, owner]', '--format', 'json']);
    expect(missing.status).toBe(1);
    expect(JSON.stringify((JSON.parse(missing.stdout) as Report).elements[0]?.findings)).toContain('owner');
    const bare = runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--require', 'title, severity', '--format', 'json']);
    expect([bare.status, bare.stderr]).toEqual([0, '']);
  });

  it('a step that created no element passes with an empty list', () => {
    const run = runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    expect((JSON.parse(run.stdout) as Report).elements).toEqual([]);
  });

  it('HEAD decides: a field blanked in the working tree only is not a finding', () => {
    const id = addBug(repo, 'Clean', 'high');
    const path = join(repo, 'docs/bugs', `${id}.md`);
    writeFixtureFile(repo, `docs/bugs/${id}.md`, readFileSync(path, 'utf-8').replace(/^severity: .*$/m, 'severity: ""'));
    const run = runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
  });

  it('writes nothing: HEAD and the index are unchanged', () => {
    addBug(repo, 'First', 'high');
    const before = { head: head(repo), index: git(repo, ['ls-files', '-s']), status: git(repo, ['status', '--porcelain']) };
    runCliEntry(repo, ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY]);
    expect({ head: head(repo), index: git(repo, ['ls-files', '-s']), status: git(repo, ['status', '--porcelain']) }).toEqual(before);
  });

  it.each([
    ['a <document> with --workflow', ['memory', 'validate', 'bug-1-x', '--workflow', INSTANCE, '--step', KEY]],
    ['--workflow alone', ['memory', 'validate', '--workflow', INSTANCE]],
    ['--step alone', ['memory', 'validate', '--step', KEY]],
    ['--require without the step flags', ['memory', 'validate', '--require', 'title']],
    ['a blank --require', ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--require', ' ']],
    ['a malformed --require', ['memory', 'validate', '--workflow', INSTANCE, '--step', KEY, '--require', 'title,,x']],
    ['an instance that does not resolve', ['memory', 'validate', '--workflow', 'nope-1-plan', '--step', KEY]],
    ['a step that does not resolve', ['memory', 'validate', '--workflow', INSTANCE, '--step', 'ingest.nowhere']],
    ['an unfilled {step.key}', ['memory', 'validate', '--workflow', INSTANCE, '--step', '{step.key}']],
    ['a phase with no memory.add and no scope element', ['memory', 'validate', '--workflow', INSTANCE, '--step', 'ingest.review']],
  ])('%s: exit 2, no report', (_label, args) => {
    const run = runCliEntry(repo, args);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/^error: /);
    // The command exists with these flags: the refusal is the step form's own, not the parser's unknown option.
    expect(run.stderr).not.toContain('unknown option');
  });

  it('characterization: `memory validate` with no operand keeps `missing required argument: <document>` (exit 2)', () => {
    const run = runCliEntry(repo, ['memory', 'validate']);
    expect(run.status).toBe(2);
    expect(run.stderr).toContain('missing required argument: <document>');
  });
});
