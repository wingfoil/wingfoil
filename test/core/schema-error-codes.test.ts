/**
 * task-394 (`bug-205`; spec-001 § StateMachine errors, spec-002 § format, spec-003 § Diagnostics, spec-009 §3 as
 * amended at the design gate, rulings D1 (a), D2 (a), D4 (a), D5 (a)) — the configuration loaders report the declared
 * `E_INVALID_*` codes instead of the generic `E_VALIDATION`.
 *
 * - `E_INVALID_MEMORY_YAML_SCHEMA`, `E_INVALID_DNA_YAML_SCHEMA`, `E_INVALID_WORKFLOWS_YAML_SCHEMA`: every issue Zod
 *   itself raises on `memory.yaml`, `dna.yaml` and the manifest `workflows.yaml`.
 * - `E_INVALID_STATE_GRAPH`: every state-machine rule (a `gates`, `waiting`, `returns` or `limits` state outside
 *   `sequence`, a `returns` target that is not earlier, `deprecated` declared).
 * - characterization: WingFoil's other named rules, an included workflow file, `bindings.yaml`, `roles.yaml` keep
 *   `E_VALIDATION`.
 *
 * Black-box: the loaders are read from outside, as the CLI calls them; each failure is read as `code path` pairs.
 */
import { loadDnaYaml, loadDnaYamlAtRev, loadMemoryYaml, loadMemoryYamlAtRev, loadWorkflowsYaml } from '../../src/core/loaders';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { runCliEntry } from '../cli/helpers/spawn-cli';

const MEMORY = (extra = '', sequence = '[ draft, pending, done ]', statesExtra = ''): string => `version: 1.1
types:
  task:
    path: "docs/04_memory/{release}/{id}.md"
    id_pattern: "task-{n}-{slug}"
    states:
      sequence: ${sequence}
${statesExtra}${extra}`;

const DNA = (modules = '  - name: core\n    path: src/core\n', format = ''): string =>
  `version: 1.1\n${format}modules:\n${modules}stacks:\n  technologies:\n    - name: TypeScript\n      category: language\n` +
  'team:\n  members:\n    - name: Test User\n      roles: [ developer ]\n  roles:\n    - name: developer\npaths:\n  sources: [ src/ ]\n';

/** The `[code, path]` pairs a failing load reports: its `diagnostics` array, else the lines of its message. */
function failures(load: () => unknown): string[][] {
  try {
    load();
  } catch (err) {
    const diagnostics = (err as { diagnostics?: { code: string; path: string }[] }).diagnostics;
    if (Array.isArray(diagnostics)) return diagnostics.map((d) => [d.code, d.path]);
    return [...String((err as Error).message).matchAll(/(E_[A-Z_]+) (\S*)/g)].map((m) => [m[1] as string, m[2] as string]);
  }
  throw new Error('expected the load to fail');
}
const codes = (load: () => unknown): string[] => failures(load).map(([code]) => code as string);

describe('E_INVALID_MEMORY_YAML_SCHEMA — a shape failure Zod itself raises on memory.yaml (task-394 AC 3)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));
  const write = (text: string): void => writeFixtureFile(repo, '.wingfoil/memory.yaml', text);

  it('a file without `version`', () => {
    write(MEMORY().replace('version: 1.1\n', ''));
    expect(failures(() => loadMemoryYaml(repo))).toEqual([['E_INVALID_MEMORY_YAML_SCHEMA', 'version']]);
  });

  it('`format: 1.5`', () => {
    write(`format: 1.5\n${MEMORY()}`);
    expect(failures(() => loadMemoryYaml(repo))).toEqual([['E_INVALID_MEMORY_YAML_SCHEMA', 'format']]);
  });

  it('the same failure is reported at a revision', () => {
    write(`format: 1.5\n${MEMORY()}`);
    commitAll(repo, 'bad format');
    expect(codes(() => loadMemoryYamlAtRev(repo, 'HEAD'))).toEqual(['E_INVALID_MEMORY_YAML_SCHEMA']);
  });

  it.each([
    ['an empty list', 'values:\n          kind: []\n'],
    ['a non-list', 'values:\n          kind: feature\n'],
    ['a non-string entry', 'values:\n          kind: [ 1, 2 ]\n'],
  ])('a malformed `values` key — %s', (_name, values) => {
    write(MEMORY(`    template:\n      frontmatter:\n        required: [ title ]\n        ${values}      file: "memory/templates/task.md"\n`));
    expect(codes(() => loadMemoryYaml(repo))).toContain('E_INVALID_MEMORY_YAML_SCHEMA');
  });

  it('characterization: a well-formed `values` key loads', () => {
    write(MEMORY(`    template:\n      frontmatter:\n        required: [ title ]\n        values:\n          kind: [ feature, fix ]\n      file: "memory/templates/task.md"\n`));
    expect(loadMemoryYaml(repo).types.task).toBeDefined();
  });
});

describe('E_INVALID_STATE_GRAPH — every state-machine rule (task-394 AC 3, D2 (a))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));
  const write = (text: string): void => writeFixtureFile(repo, '.wingfoil/memory.yaml', text);

  it.each([
    ['a `gates` key outside `sequence`', '      gates: { nosuch: { reject: draft } }\n'],
    ['a `waiting` state outside `sequence`', '      waiting: [ nosuch ]\n'],
    ['a `returns` key outside `sequence`', '      returns: { nosuch: draft }\n'],
    ['a `limits` key outside `sequence`', '      limits: { nosuch: 1 }\n'],
    ['a `returns` target that is not earlier', '      returns: { draft: done }\n'],
  ])('%s', (_name, states) => {
    write(MEMORY('', '[ draft, pending, done ]', states));
    const found = codes(() => loadMemoryYaml(repo));
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found)).toEqual(new Set(['E_INVALID_STATE_GRAPH']));
  });

  it('`deprecated` declared in `sequence`', () => {
    write(MEMORY('', '[ draft, deprecated, done ]'));
    expect(new Set(codes(() => loadMemoryYaml(repo)))).toEqual(new Set(['E_INVALID_STATE_GRAPH']));
  });

  it('the invalid-gate code is not the generic one (bug-205)', () => {
    write(MEMORY('', '[ draft, pending, done ]', '      gates: { nosuch: { reject: draft } }\n'));
    expect(codes(() => loadMemoryYaml(repo))).not.toContain('E_VALIDATION');
  });

  it('a file with a shape failure and a bad gate reports both codes', () => {
    write(`format: 1.5\n${MEMORY('', '[ draft, pending, done ]', '      gates: { nosuch: { reject: draft } }\n')}`);
    const found = new Set(codes(() => loadMemoryYaml(repo)));
    expect(found).toEqual(new Set(['E_INVALID_MEMORY_YAML_SCHEMA', 'E_INVALID_STATE_GRAPH']));
  });

  it('characterization: a type `path` with a `..` segment keeps E_VALIDATION (D4 (a))', () => {
    write(MEMORY().replace('docs/04_memory/{release}/{id}.md', '../escape/{id}.md'));
    expect(codes(() => loadMemoryYaml(repo))).toEqual(['E_VALIDATION']);
  });

  it('characterization: a reserved type name keeps E_VALIDATION (D4 (a))', () => {
    write(`${MEMORY()}  dna:\n    path: "x/{id}.md"\n    id_pattern: "dna-{n}"\n    states:\n      sequence: [ draft, done ]\n`);
    expect(codes(() => loadMemoryYaml(repo))).toEqual(['E_VALIDATION']);
  });
});

describe('E_INVALID_DNA_YAML_SCHEMA (task-394 AC 3)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));
  const write = (text: string): void => writeFixtureFile(repo, '.wingfoil/dna.yaml', text);

  it('a `dna.yaml` without `modules`', () => {
    write(DNA().replace(/modules:\n {2}- name: core\n {4}path: src\/core\n/, ''));
    expect(failures(() => loadDnaYaml(repo))).toEqual([['E_INVALID_DNA_YAML_SCHEMA', 'modules']]);
  });

  it('`format: 1.5`', () => {
    write(DNA(undefined, 'format: 1.5\n'));
    expect(failures(() => loadDnaYaml(repo))).toEqual([['E_INVALID_DNA_YAML_SCHEMA', 'format']]);
  });

  it('the same failure at a revision', () => {
    write(DNA(undefined, 'format: 1.5\n'));
    commitAll(repo, 'bad format');
    expect(codes(() => loadDnaYamlAtRev(repo, 'HEAD'))).toEqual(['E_INVALID_DNA_YAML_SCHEMA']);
  });

  it('`dna show --format json` carries the code in the error', () => {
    write(DNA(undefined, 'format: 1.5\n'));
    const result = runCliEntry(repo, ['dna', 'show', '--format', 'json']);
    expect(result.status).toBe(1);
    expect((JSON.parse(result.stderr) as { error: string }).error).toMatch(/^E_INVALID_DNA_YAML_SCHEMA format \(/);
  });
});

describe('E_INVALID_WORKFLOWS_YAML_SCHEMA — the manifest only (task-394 AC 3, D5 (a))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  it('a manifest with `include: []`', () => {
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude: []\n');
    expect(failures(() => loadWorkflowsYaml(repo))).toEqual([['E_INVALID_WORKFLOWS_YAML_SCHEMA', 'include']]);
  });

  it('characterization: an included workflow file keeps E_VALIDATION', () => {
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/broken.yaml\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/broken.yaml', 'name: broken\nkind: sub\nphases:\n  - name: p\n    optional: maybe\n');
    expect(failures(() => loadWorkflowsYaml(repo))).toEqual([['E_VALIDATION', 'phases[0].optional']]);
  });
});

describe('the working tree and HEAD agree (task-394 AC 3)', () => {
  it('memory.yaml: the same code from the working tree and from the committed bytes', () => {
    const repo = makeTempGitRepo();
    try {
      writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY('', '[ draft, pending, done ]', '      gates: { nosuch: { reject: draft } }\n'));
      commitAll(repo, 'bad gate');
      expect(codes(() => loadMemoryYaml(repo))).toEqual(codes(() => loadMemoryYamlAtRev(repo, 'HEAD')));
      expect(codes(() => loadMemoryYamlAtRev(repo, 'HEAD'))).toContain('E_INVALID_STATE_GRAPH');
    } finally {
      removeTempDir(repo);
    }
  });
});
