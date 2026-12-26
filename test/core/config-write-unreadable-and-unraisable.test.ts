/**
 * task-400 AC 1 and AC 2 at the command level (red-first; `bug-454`, `bug-425`; `spec-008` §6, `spec-006` §6 item 7,
 * `spec-017` §10; design rulings D1 (a)), through the registered `CORE_MODULES` operations on throwaway repositories.
 *
 * - AC 1 (`bug-454`): `directive assign` on an unreadable `roles.yaml`, `workflow create` and `workflow remove` on an
 *   unreadable `workflows.yaml`, refuse as the read commands do since `task-309`: code `IO`, exit 1,
 *   `.wingfoil/<file> cannot be read: permission denied`, never the host path nor Node's raw text; `HEAD` unchanged.
 *   A mode-000 file proves nothing to `root`, so those cases skip there.
 * - AC 2 (`bug-425`): a tool write of `roles.yaml`, `workflows.yaml` and `dna.yaml` whose `version:` is `1e1` commits
 *   `version: 10.1`; a `version:` it cannot raise in place is refused as `VALIDATION`, exit 1, with the message of
 *   `spec-008` §6, nothing written, also under `--dry-run`.
 *
 * The plain absent-file cases (`version: 1.0` on first write) are `directive-assign.test.ts` and
 * `workflow-create-remove-arms.test.ts`, unchanged.
 */
import { chmodSync } from 'fs';
import { join } from 'path';

import { CORE_MODULES, enumerateOperations } from '../../src/core';
import { runAsDryRun } from '../../src/core/dry-run';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';

const MEMORY_YAML = 'version: 1.0\ntypes:\n  plan:\n    path: "docs/plans/{id}.md"\n    states:\n      sequence: [ draft, active, done ]\n      waiting: [ active ]\n';
const dnaYaml = (version: string): string => `${version}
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
const MAIN = 'name: main-flow\nstartable: true\nphases:\n  - name: one\n    role: developer\n';
const ROLES = (version: string): string => `${version}\nassignments:\n  developer:\n    - code-quality\nglobal: []\n`;
const MANIFEST = (version: string): string => `${version}\ninclude:\n  - workflows/custom/main-flow.yaml\n`;
const DIRECTIVE = '---\nid: testing\nname: "testing"\ntype: directive\nkind: custom\ntitle: "testing"\n---\n\n# testing\n';

/** A committed project; the three versioned files take the given `version:` lines (`version: 1.0` when omitted). */
function project(versions: { roles?: string; workflows?: string; dna?: string } = {}): string {
  const root = makeTempGitRepo();
  writeFixtureFile(root, '.wingfoil/workflows.yaml', MANIFEST(versions.workflows ?? 'version: 1.0'));
  writeFixtureFile(root, '.wingfoil/workflows/custom/main-flow.yaml', MAIN);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', dnaYaml(versions.dna ?? 'version: 1.0'));
  writeFixtureFile(root, '.wingfoil/roles.yaml', ROLES(versions.roles ?? 'version: 1.0'));
  writeFixtureFile(root, '.wingfoil/directives/custom/testing.md', DIRECTIVE);
  commitAll(root, 'fixture');
  return root;
}

function operation(module: 'directive' | 'workflow' | 'dna', name: string): CoreFn<unknown, unknown> {
  const found = enumerateOperations(CORE_MODULES).find((entry) => entry.module.name === module && entry.operation.name === name);
  if (found === undefined) throw new Error(`${name} is not registered`);
  return found.operation.fn;
}

const assign = (root: string): Promise<CoreResult<unknown>> =>
  operation('directive', 'directiveAssign')({ root, options: { directive: 'testing', role: 'developer' } }) as Promise<CoreResult<unknown>>;
const create = (root: string): Promise<CoreResult<unknown>> =>
  operation('workflow', 'workflowCreate')({ root, positional: 'x-flow', options: { kind: 'main' } }) as Promise<CoreResult<unknown>>;
const remove = (root: string): Promise<CoreResult<unknown>> =>
  operation('workflow', 'workflowRemove')({ root, positional: 'main-flow' }) as Promise<CoreResult<unknown>>;
const dnaSet = (root: string): Promise<CoreResult<unknown>> =>
  operation('dna', 'dnaSet')({ root, positionals: ['project.license'], options: { value: 'MIT' } }) as Promise<CoreResult<unknown>>;

/** `'ok'`, or the failure's code and message, so a red run says why. */
const outcome = (result: CoreResult<unknown>): string => (result.ok ? 'ok' : `${result.error.code}: ${result.error.message}`);

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();
const committed = (root: string, file: string): string => git(root, ['show', `HEAD:.wingfoil/${file}`]);

function refusal(result: CoreResult<unknown>): { code: string; message: string } {
  if (result.ok) throw new Error('expected a refusal');
  return result.error as { code: string; message: string };
}

const unprivileged = typeof process.getuid === 'function' && process.getuid() !== 0;
const itUnprivileged = unprivileged ? it : it.skip;

describe('task-400 AC 1 — an unreadable roles.yaml or workflows.yaml is refused as the read commands refuse it (bug-454)', () => {
  let root: string;
  afterEach(() => removeTempDir(root));

  const CASES: ReadonlyArray<readonly [string, string, (root: string) => Promise<CoreResult<unknown>>]> = [
    ['directive assign', 'roles.yaml', assign],
    ['workflow create', 'workflows.yaml', create],
    ['workflow remove', 'workflows.yaml', remove],
  ];

  itUnprivileged.each(CASES)('%s with a mode-000 %s: IO, exit 1, the file named from the project root, nothing written', async (_command, file, run) => {
    root = project();
    const before = head(root);
    const snapshot = snapshotPersistence(root);
    chmodSync(join(root, '.wingfoil', file), 0o000);
    let result: CoreResult<unknown>;
    try {
      result = await run(root);
    } finally {
      chmodSync(join(root, '.wingfoil', file), 0o644);
    }

    expect(refusal(result)).toEqual({ code: 'IO', message: `.wingfoil/${file} cannot be read: permission denied` });
    expect(exitCodeForResult(result)).toBe(1);
    const message = refusal(result).message;
    expect(message).not.toContain(root);
    for (const raw of ['EACCES', 'permission denied, open']) expect(message).not.toContain(raw);
    expect(head(root)).toBe(before);
    assertPersistenceUnchanged(root, snapshot);
  });
});

describe('task-400 AC 2 — a tool write raises the version YAML reads, whatever its spelling (bug-425, D1 (a))', () => {
  let root: string;
  afterEach(() => removeTempDir(root));

  it('directive assign on roles.yaml with `version: 1e1` commits `version: 10.1`', async () => {
    root = project({ roles: 'version: 1e1' });
    const result = await assign(root);
    expect(outcome(result)).toBe('ok');
    expect(committed(root, 'roles.yaml')).toContain('version: 10.1\n');
    expect(committed(root, 'roles.yaml')).not.toContain('1e1');
  });

  it('workflow create on workflows.yaml with `version: 1e1` commits `version: 10.1`', async () => {
    root = project({ workflows: 'version: 1e1' });
    const result = await create(root);
    expect(outcome(result)).toBe('ok');
    expect(committed(root, 'workflows.yaml')).toContain('version: 10.1\n');
  });

  it('workflow remove on workflows.yaml with `version: 1e1` commits `version: 10.1`', async () => {
    root = project({ workflows: 'version: 1e1' });
    writeFixtureFile(root, '.wingfoil/workflows/custom/second.yaml', 'name: second\nstartable: true\nphases:\n  - name: one\n    role: developer\n');
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1e1\ninclude:\n  - workflows/custom/main-flow.yaml\n  - workflows/custom/second.yaml\n');
    commitAll(root, 'second workflow');
    const result = await operation('workflow', 'workflowRemove')({ root, positional: 'second' });
    expect(outcome(result as CoreResult<unknown>)).toBe('ok');
    expect(committed(root, 'workflows.yaml')).toContain('version: 10.1\n');
  });

  it('dna set on dna.yaml with `version: 1e1` commits `version: 10.1`', async () => {
    root = project({ dna: 'version: 1e1' });
    const result = await dnaSet(root);
    expect(outcome(result)).toBe('ok');
    expect(committed(root, 'dna.yaml')).toContain('version: 10.1\n');
  });
});

describe('task-400 AC 2 — a version that cannot be raised in place is refused before anything is written (bug-425)', () => {
  let root: string;
  afterEach(() => removeTempDir(root));

  const LINE = 'version: !!float 1.2';
  const CASES: ReadonlyArray<readonly [string, string, string, (root: string) => Promise<CoreResult<unknown>>, Record<string, string>]> = [
    ['directive assign', 'roles.yaml', 'roles', assign, {}],
    ['workflow create', 'workflows.yaml', 'workflows', create, {}],
    ['dna set', 'dna.yaml', 'dna', dnaSet, {}],
  ];

  it.each(CASES)('%s on a %s whose version is `' + LINE + '`: VALIDATION, exit 1, the message of spec-008 §6, nothing written', async (_command, file, key, run) => {
    root = project({ [key]: LINE });
    const before = head(root);
    const snapshot = snapshotPersistence(root);

    const result = await run(root);

    expect(refusal(result)).toEqual({
      code: 'VALIDATION',
      message: `.wingfoil/${file}: the version cannot be raised as it is written ('${LINE}'): write 'version:' at the start of a line with a plain number, commit it, then retry. Nothing has been written.`,
    });
    expect(exitCodeForResult(result)).toBe(1);
    expect(head(root)).toBe(before);
    assertPersistenceUnchanged(root, snapshot);
  });

  it.each(CASES)('%s under --dry-run refuses the same way, writing nothing', async (_command, file, key, run) => {
    root = project({ [key]: LINE });
    const before = head(root);
    const snapshot = snapshotPersistence(root);

    const result = await runAsDryRun(() => run(root));

    expect(refusal(result as CoreResult<unknown>).code).toBe('VALIDATION');
    expect(refusal(result as CoreResult<unknown>).message).toContain(`.wingfoil/${file}: the version cannot be raised as it is written`);
    expect(head(root)).toBe(before);
    assertPersistenceUnchanged(root, snapshot);
  });
});
