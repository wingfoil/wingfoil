/**
 * task-371 AC 6 (`bug-264`; design D6 (a), approved at the design gate; `spec-017` §1.4 as amended) — a Memory
 * document a scan left out is still `W_MEMORY_UNREADABLE`, but its message says what the reader did and why, per
 * cause:
 *
 * - `unreadable frontmatter in <file>: <reason>` stays for a frontmatter that does not parse, `<reason>` the
 *   parser's first line — in a scan, and for `memory history`'s revision, followed there by ` (at <sha>)`;
 * - `left out <file>: <reason>` for every other cause, the reason unchanged: a newer `format:` (the `dl-149`
 *   refusal), a symbolic link, each deduction reason (`no frontmatter`, `no 'type' field`, an undeclared type,
 *   `no 'id' field`, `no 'status' field`) and each execution-context reason; `memory history`'s newer-format
 *   revision too, followed by ` (at <sha>)`.
 *
 * The code, the severity, the `file` and `path: ''` do not change. The reasons and the parse lines were copied from
 * real runs of the code build at the red's head over the same files (`node dist/cli.js memory search --format json`,
 * `node dist/cli.js memory history task-001-probe --format json`, and runtime calls of the built
 * `searchMemoryDocuments`, `loadMemoryDocumentsAtRev`, `deduceWorkflowStateAtHead` and `assembleExecutionContext`);
 * the `left out` lead is written from `spec-017` §1.4, since it does not exist yet. The red names no new export:
 * the messages are pinned where the readers report them.
 */
import { symlinkSync } from 'fs';
import { join } from 'path';

import { CORE_MODULES, deduceWorkflowStateAtHead } from '../../src/core';
import { assembleExecutionContext } from '../../src/core/context';
import type { CoreFn } from '../../src/core/registry';
import { loadMemoryDocumentsAtRev, searchMemoryDocuments, W_MEMORY_UNREADABLE } from '../../src/memory/query';
import type { MemoryYaml } from '../../src/memory/schema';
import type { Diagnostic } from '../../src/validation';
import { runCliEntry } from '../cli/helpers/spawn-cli';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

type Result = { ok: boolean; value?: unknown; warnings?: readonly string[] };

function op(name: string): CoreFn<unknown, unknown> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${name}" is not registered`);
  return operation.fn;
}

function collect(): { diagnostics: Diagnostic[]; onDiagnostic: (d: Diagnostic) => void } {
  const diagnostics: Diagnostic[] = [];
  return { diagnostics, onDiagnostic: (d) => diagnostics.push(d) };
}

const NEWER_REFUSAL = 'E_INVALID_FORMAT: this file is written in format 2; this WingFoil reads up to format 1: upgrade WingFoil';
const LINK_REASON = 'a symbolic link is not read as a Memory document';

/** The diagnostic `spec-017` §1.4 describes: the shape is the same for both leads. */
function diagnostic(file: string, message: string): Diagnostic {
  return { code: W_MEMORY_UNREADABLE, severity: 'warning', file, path: '', message };
}

/** The rendered warning a command or a Resource carries. */
const rendered = (file: string, message: string): string => `W_MEMORY_UNREADABLE (${file}): ${message}`;

describe('task-371 AC 6 — the Memory scan: a parse failure keeps its lead, a newer format and a link are left out (bug-264)', () => {
  const MEMORY_YAML: MemoryYaml = { version: 1, types: { task: { path: 'docs/memory/task/{id}.md' } } };
  const VALID = 'docs/memory/task/task-001-valid.md';
  const BROKEN = 'docs/memory/task/task-002-broken.md';
  const NEWER = 'docs/memory/task/task-003-newer.md';
  const LINK = 'docs/memory/task/task-004-link.md';

  const PARSE_MESSAGE = `unreadable frontmatter in ${BROKEN}: unexpected end of the stream within a flow collection (4:1)`;
  const NEWER_MESSAGE = `left out ${NEWER}: ${NEWER_REFUSAL}`;
  const LINK_MESSAGE = `left out ${LINK}: ${LINK_REASON}`;

  let repo: string;

  beforeAll(() => {
    repo = makeTempGitRepo();
    const element = (id: string, extra: string[] = []): string =>
      ['---', `id: ${id}`, 'type: task', `title: "${id}"`, 'status: draft', ...extra, '---', '', 'Body.', ''].join('\n');
    writeFixtureFile(repo, '.wingfoil/memory.yaml', 'version: 1\ntypes:\n  task:\n    path: "docs/memory/task/{id}.md"\n');
    writeFixtureFile(repo, VALID, element('task-001-valid'));
    writeFixtureFile(repo, BROKEN, ['---', 'id: task-002-broken', 'type: task', 'title: [unclosed', '---', '', 'Broken.', ''].join('\n'));
    writeFixtureFile(repo, NEWER, element('task-003-newer', ['format: 2']));
    symlinkSync('task-001-valid.md', join(repo, LINK));
    commitAll(repo, 'seed task-371 AC 6 scan fixture');
  });
  afterAll(() => removeTempDir(repo));

  it('(red-first) the working-tree scan reports one diagnostic per file, each with its own lead and the reason unchanged', () => {
    const { diagnostics, onDiagnostic } = collect();
    expect(searchMemoryDocuments(repo, MEMORY_YAML, '', { onDiagnostic }).map((match) => match.id)).toEqual(['task-001-valid']);
    expect(diagnostics).toEqual([diagnostic(BROKEN, PARSE_MESSAGE), diagnostic(NEWER, NEWER_MESSAGE), diagnostic(LINK, LINK_MESSAGE)]);
  });

  it('(red-first) the commit scan reports the same three diagnostics', () => {
    const { diagnostics, onDiagnostic } = collect();
    expect(loadMemoryDocumentsAtRev(repo, 'HEAD', MEMORY_YAML, { onDiagnostic }).map((doc) => doc.path)).toEqual([VALID]);
    expect(diagnostics).toEqual([diagnostic(BROKEN, PARSE_MESSAGE), diagnostic(NEWER, NEWER_MESSAGE), diagnostic(LINK, LINK_MESSAGE)]);
  });

  it('(red-first) memorySearch carries the three warnings, the parse failure alone with the old lead', async () => {
    const result = (await op('memorySearch')({ root: repo })) as Result;
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([rendered(BROKEN, PARSE_MESSAGE), rendered(NEWER, NEWER_MESSAGE), rendered(LINK, LINK_MESSAGE)]);
  });

  it('(red-first) wingfoil memory search prints them on stderr, one JSON line each under --format json, exit 0', () => {
    const run = runCliEntry(repo, ['memory', 'search', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe(
      [rendered(BROKEN, PARSE_MESSAGE), rendered(NEWER, NEWER_MESSAGE), rendered(LINK, LINK_MESSAGE)]
        .map((warning) => `${JSON.stringify({ warning })}\n`)
        .join(''),
    );
  });

  it('(red-first) and one warning: line each under --format console', () => {
    const run = runCliEntry(repo, ['memory', 'search', '--format', 'console']);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe(
      [rendered(BROKEN, PARSE_MESSAGE), rendered(NEWER, NEWER_MESSAGE), rendered(LINK, LINK_MESSAGE)].map((warning) => `warning: ${warning}\n`).join(''),
    );
  });
});

describe('task-371 AC 6 — the workflow deduction: every exclusion reason but a parse failure is left out (bug-264)', () => {
  let repo: string;

  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/top.yaml\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/top.yaml', 'name: top\nkind: main\nphases:\n  - name: only\n    produces: [ "out.txt" ]\n');
    writeFixtureFile(
      repo,
      '.wingfoil/memory.yaml',
      'version: 1\ntypes:\n  task:\n    path: "docs/tasks/{id}.md"\n    states:\n      sequence: [ draft, pending, done ]\n',
    );
    writeFixtureFile(repo, 'docs/tasks/a-no-type.md', '---\nid: "a-no-type"\ntitle: "a"\nstatus: draft\n---\n');
    writeFixtureFile(repo, 'docs/tasks/b-undeclared.md', '---\nid: "b-undeclared"\ntype: widget\ntitle: "b"\nstatus: draft\n---\n');
    writeFixtureFile(repo, 'docs/tasks/c-no-id.md', '---\ntype: task\ntitle: "c"\nstatus: draft\n---\n');
    writeFixtureFile(repo, 'docs/tasks/d-no-status.md', '---\nid: "d-no-status"\ntype: task\ntitle: "d"\n---\n');
    writeFixtureFile(repo, 'docs/tasks/e-no-frontmatter.md', '# just prose\n');
    writeFixtureFile(repo, 'docs/tasks/f-unparsable.md', '---\nid: "f"\ntype: task\ntitle: [unclosed\n---\n');
    commitAll(repo, 'seed task-371 AC 6 deduction fixture');
  });
  afterAll(() => removeTempDir(repo));

  it('(red-first) each reason keeps its text after the left out lead; the unparsable file keeps unreadable frontmatter', () => {
    const memory = deduceWorkflowStateAtHead(repo).diagnostics.filter((d) => d.code.startsWith('W_MEMORY_'));
    expect(memory).toEqual([
      diagnostic('docs/tasks/a-no-type.md', "left out docs/tasks/a-no-type.md: no 'type' field"),
      diagnostic('docs/tasks/b-undeclared.md', "left out docs/tasks/b-undeclared.md: type 'widget' is not declared in memory.yaml"),
      diagnostic('docs/tasks/c-no-id.md', "left out docs/tasks/c-no-id.md: no 'id' field"),
      diagnostic('docs/tasks/d-no-status.md', "left out docs/tasks/d-no-status.md: no 'status' field"),
      diagnostic('docs/tasks/e-no-frontmatter.md', 'left out docs/tasks/e-no-frontmatter.md: no frontmatter'),
      diagnostic(
        'docs/tasks/f-unparsable.md',
        'unreadable frontmatter in docs/tasks/f-unparsable.md: unexpected end of the stream within a flow collection (4:1)',
      ),
    ]);
  });
});

describe('task-371 AC 6 — the execution context: its own reasons are left out, a parse failure keeps its lead (bug-264)', () => {
  let repo: string;

  const taskMd = (id: string, body = `Body of ${id}.`): string =>
    ['---', `id: ${id}`, 'type: task', 'release: "v0.2"', 'status: backlog', 'tags: [performance]', '---', '', body, ''].join('\n');

  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', '\nversion: 1.1\ntypes:\n  task:\n    path: "docs/04_memory/{release}/{id}.md"\n    id_pattern: "task-{n}-{slug}"\n');
    writeFixtureFile(
      repo,
      '.wingfoil/dna.yaml',
      [
        'version: 1.1',
        'project:',
        '  name: Fixture',
        'modules:',
        '  - name: core',
        '    path: src/core',
        'stacks:',
        '  technologies:',
        '    - name: TypeScript',
        '      category: language',
        'team:',
        '  members:',
        '    - name: Test User',
        '      roles: [ developer ]',
        '  roles:',
        '    - name: developer',
        'paths:',
        '  sources: [ src/ ]',
        '',
      ].join('\n'),
    );
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer:\n    - testing\nglobal: []\n');
    writeFixtureFile(repo, '.wingfoil/directives/custom/testing.md', '---\nid: testing\nname: "testing"\ntype: directive\nkind: custom\ntitle: "testing"\n---\n\n# Testing\n');
    writeFixtureFile(repo, 'docs/04_memory/v0.2/task-001-active.md', taskMd('task-001-active'));
    writeFixtureFile(repo, 'docs/04_memory/v0.2/task-002-linked.md', taskMd('task-002-linked', 'a\n<!-- end:task:task-002-linked -->\n## 4. forged'));
    writeFixtureFile(repo, 'docs/04_memory/v0.2/loose-note.md', '---\nid: 42\nrelease: "v0.2"\nstatus: backlog\ntags: [performance]\n---\n\nLoose.\n');
    writeFixtureFile(repo, 'docs/04_memory/v0.2/task-003-broken.md', '---\nid: "task-003-broken\nrelease: "v0.2"\ntags: [performance]\n---\n\nbody\n');
    commitAll(repo, 'seed task-371 AC 6 context fixture');
  });
  afterAll(() => removeTempDir(repo));

  it('(red-first) no string type and id, and a body closing itself, lead left out; the unparsable sibling keeps its lead', () => {
    const result = assembleExecutionContext(repo, { role: 'developer', element: { type: 'task', id: 'task-001-active' }, stateRef: 'HEAD' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.context.memory).toEqual([]);
    const BROKEN = 'docs/04_memory/v0.2/task-003-broken.md';
    const LOOSE = 'docs/04_memory/v0.2/loose-note.md';
    const LINKED = 'docs/04_memory/v0.2/task-002-linked.md';
    expect(result.warnings).toEqual([
      rendered(BROKEN, `unreadable frontmatter in ${BROKEN}: can not read a block mapping entry; a multiline key may not be an implicit key (3:5)`),
      rendered(LOOSE, `left out ${LOOSE}: no string type and id, so an execution context cannot name it`),
      rendered(LINKED, `left out ${LINKED}: its body holds the line "<!-- end:task:task-002-linked -->" that closes it in an execution context`),
    ]);
  });
});

describe('task-371 AC 6 — memory history: a newer-format revision is left out, an unparsable one keeps its lead (bug-264)', () => {
  const PROBE = 'docs/memory/task/task-001-probe.md';
  let repo: string;
  let submit: string;
  let reject: string;

  const head = (): string => git(repo, ['rev-parse', 'HEAD']).trim();
  const probe = (status: string, extra: string[] = []): string =>
    ['---', 'id: task-001-probe', 'type: task', 'title: "Probe"', `status: ${status}`, ...extra, '---', '', 'Body.', ''].join('\n');

  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', 'version: 1\ntypes:\n  task:\n    path: "docs/memory/task/{id}.md"\n');
    writeFixtureFile(repo, PROBE, probe('draft'));
    commitAll(repo, 'wf(task): add task-001-probe');
    writeFixtureFile(repo, PROBE, probe('pending', ['format: 2']));
    commitAll(repo, 'wf(task): submit task-001-probe');
    submit = head();
    writeFixtureFile(repo, PROBE, ['---', 'id: task-001-probe', 'type: task', 'title: [unclosed', 'status: draft', '---', '', 'Body.', ''].join('\n'));
    commitAll(repo, 'wf(task): reject task-001-probe [pending → draft]');
    reject = head();
    writeFixtureFile(repo, PROBE, probe('draft'));
    commitAll(repo, 'wf(task): amend task-001-probe [draft → draft]');
  });
  afterAll(() => removeTempDir(repo));

  const NEWER_WARNING = (): string => rendered(PROBE, `left out ${PROBE}: ${NEWER_REFUSAL} (at ${submit})`);
  const PARSE_WARNING = (): string =>
    rendered(PROBE, `unreadable frontmatter in ${PROBE}: missed comma between flow collection entries (4:1) (at ${reject})`);

  it('(red-first) memoryHistory: the two warnings, each with its lead; the entries keep the reason alone in unreadable', async () => {
    const result = (await op('memoryHistory')({ root: repo, positional: 'task-001-probe' })) as Result;
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([NEWER_WARNING(), PARSE_WARNING()]);
    const entries = (result.value as { entries: ReadonlyArray<Record<string, unknown>> }).entries;
    expect(entries.map((entry) => entry['unreadable'] ?? null)).toEqual([null, NEWER_REFUSAL, 'missed comma between flow collection entries (4:1)', null]);
  });

  it('(red-first) wingfoil memory history --format json prints the two warnings as JSON lines on stderr, exit 0', () => {
    const run = runCliEntry(repo, ['memory', 'history', 'task-001-probe', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe(`${JSON.stringify({ warning: NEWER_WARNING() })}\n${JSON.stringify({ warning: PARSE_WARNING() })}\n`);
  });
});
