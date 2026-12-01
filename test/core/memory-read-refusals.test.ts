/**
 * task-372 refactor (characterization; `dl-200` (a), W1-R5; `spec-008` §6 and §12's `memory show`, `memory types` and
 * `memory validate` rows) — the refusals of the three new reads that the red's suites do not reach: a project with no
 * readable `memory.yaml`, an ambiguous or unusable reference, and the rarer path operands of `memory validate`.
 *
 * Each case pins what the green's code already does (it passes against `334d4cb8d`); no behaviour is added. The
 * fixtures are the Scrum scaffold of `./helpers/memory-validate-fixture` or a bare temp repository.
 */
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES, loadMemoryDocument, loadMemoryYaml } from '../../src/core';
import * as loaders from '../../src/core/loaders';
import * as query from '../../src/memory/query';
import type { CoreResult } from '../../src/core/types';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { CLEAN_ID, CLEAN_PATH, CLEAN_TEXT, copyProject, fixtureDoc, memoryValidateFixture, PENDING_ID, PENDING_PATH } from './helpers/memory-validate-fixture';

jest.setTimeout(120_000);

type Result = CoreResult<unknown> & { failed?: { message: string } };

async function run(name: 'memoryShow' | 'memoryTypes' | 'memoryValidate' | 'memorySubmit', root: string, positional?: string): Promise<Result> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: no \`${name}\` operation`);
  return (await operation.fn({ root, ...(positional === undefined ? {} : { positional, positionals: [positional] }) })) as Result;
}

function refusal(result: Result): { code: string; message: string } {
  if (result.ok) throw new Error('expected a refusal');
  return { code: result.error.code, message: result.error.message };
}

describe('task-372 — memory show and memory types refuse a project whose memory.yaml cannot be read', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach(removeTempDir));
  function repo(files: Record<string, string>, directories: readonly string[] = []): string {
    const dir = makeTempGitRepo();
    dirs.push(dir);
    for (const [path, content] of Object.entries(files)) writeFixtureFile(dir, path, content);
    for (const path of directories) mkdirSync(join(dir, path), { recursive: true });
    return dir;
  }

  it.each([['memoryShow', 'task-1'], ['memoryTypes', undefined]] as const)('%s: no .wingfoil/ → VALIDATION, the not-initialized message', async (name, positional) => {
    const { code, message } = refusal(await run(name, repo({}), positional));
    expect(code).toBe('VALIDATION');
    expect(message).toMatch(/WingFoil not initialized/);
  });

  it('a .wingfoil/ with no memory.yaml → NOT_FOUND, naming the file', async () => {
    const { code, message } = refusal(await run('memoryTypes', repo({}, ['.wingfoil'])));
    expect(code).toBe('NOT_FOUND');
    expect(message).toMatch(/^\.wingfoil\/memory\.yaml is missing/);
  });

  it('a failure of the loader that is not a refusal propagates (a programmer bug, not a result)', async () => {
    const spy = jest.spyOn(loaders, 'loadMemoryYaml').mockImplementation(() => {
      throw new Error('not a refusal');
    });
    try {
      await expect(run('memoryTypes', repo({}, ['.wingfoil']))).rejects.toThrow('not a refusal');
    } finally {
      spy.mockRestore();
    }
  });

  it('a memory.yaml that is a directory → IO', async () => {
    const { code, message } = refusal(await run('memoryTypes', repo({}, ['.wingfoil/memory.yaml'])));
    expect(code).toBe('IO');
    expect(message).toMatch(/^\.wingfoil\/memory\.yaml is a directory/);
  });

  it.each([
    ['unparsable YAML', 'types: [\n'],
    ['a schema it does not satisfy', 'version: 1\ntypes:\n  note:\n    id_pattern: "note-{n}"\n'],
  ])('a memory.yaml with %s → VALIDATION', async (_label, content) => {
    const { code } = refusal(await run('memoryShow', repo({ '.wingfoil/memory.yaml': content }), 'note-1'));
    expect(code).toBe('VALIDATION');
  });
});

describe('task-372 — memory show refuses a reference it cannot use', () => {
  let dir: string;
  beforeAll(() => {
    dir = memoryValidateFixture();
    writeFixtureFile(dir, 'docs/memory/task/task-001-twin.md', fixtureDoc('task-001-twin', 'task', 'Twin', 'draft'));
    writeFixtureFile(dir, 'docs/memory/task/odd-001-listed.md', '---\nid: odd-001-listed\ntype: [task]\ntitle: "Odd"\nstatus: draft\n---\n');
  });
  afterAll(() => removeTempDir(dir));

  it('a short reference two documents answer to → CONFLICT, both candidates named', async () => {
    const result = await run('memoryShow', dir, 'task-1');
    expect(refusal(result)).toEqual({ code: 'CONFLICT', message: 'ambiguous reference: task-1 matches 2 elements' });
    expect(JSON.stringify(result.ok ? null : result.error.details)).toMatch(/task-001-probe-task[\s\S]*task-001-twin|task-001-twin[\s\S]*task-001-probe-task/);
  });

  it('a document the type-scoped read no longer finds after the id lookup (a race) → NOT_FOUND, `document not found: <id>`', async () => {
    const spy = jest.spyOn(query, 'findMemoryDocumentByTypeAndId').mockReturnValue(undefined);
    try {
      expect(refusal(await run('memoryShow', dir, 'task-002-blank-title'))).toEqual({ code: 'NOT_FOUND', message: 'document not found: task-002-blank-title' });
    } finally {
      spy.mockRestore();
    }
  });

  it('a document whose type is not a name → NOT_FOUND, `document not found: <id>`', async () => {
    expect(refusal(await run('memoryShow', dir, 'odd-001-listed'))).toEqual({ code: 'NOT_FOUND', message: 'document not found: odd-001-listed' });
  });
});

describe('task-372 — memory validate: the rarer path operands', () => {
  let dir: string;
  beforeAll(() => {
    dir = memoryValidateFixture();
    symlinkSync('task', join(dir, 'docs/memory/linked'));
    mkdirSync(join(dir, 'docs/memory/task/folder.md'));
    writeFixtureFile(dir, 'docs/memory/task/broken.md', '---\nid: [\n---\n');
    writeFixtureFile(dir, 'docs/memory/task/no-id.md', '---\ntype: task\ntitle: "No id"\nstatus: draft\n---\n');
  });
  afterAll(() => removeTempDir(dir));

  it('a path reached through a symbolic-link directory: refused, naming the link', async () => {
    const { message } = refusal(await run('memoryValidate', dir, 'docs/memory/linked/task-001-probe-task.md'));
    expect(message).toBe(
      'docs/memory/linked/task-001-probe-task.md is reached through the symbolic link docs/memory/linked: a symbolic link is not read as a Memory document',
    );
  });

  it('a directory a pattern produces → `no such file`', async () => {
    expect(refusal(await run('memoryValidate', dir, 'docs/memory/task/folder.md'))).toEqual({ code: 'NOT_FOUND', message: 'no such file: docs/memory/task/folder.md' });
  });

  it('an unparsable frontmatter → `cannot read the id of <path>: <reason>`', async () => {
    const { code, message } = refusal(await run('memoryValidate', dir, 'docs/memory/task/broken.md'));
    expect(code).toBe('VALIDATION');
    expect(message).toMatch(/^cannot read the id of docs\/memory\/task\/broken\.md: /);
  });

  it('a frontmatter with no id → `cannot read the id of <path>: its frontmatter declares no id`', async () => {
    expect(refusal(await run('memoryValidate', dir, 'docs/memory/task/no-id.md'))).toEqual({
      code: 'VALIDATION',
      message: 'cannot read the id of docs/memory/task/no-id.md: its frontmatter declares no id',
    });
  });

  it('a short reference to a located document memory submit refuses: the report carries its location, no `to`', async () => {
    const result = await run('memoryValidate', dir, 'task-3');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({ target: 'task-3', id: PENDING_ID, path: PENDING_PATH, type: 'task', from: 'pending' });
    expect(Object.keys(result.value as object)).not.toContain('to');
  });
});

describe('task-372 — memory validate with no readable committed memory.yaml', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach(removeTempDir));

  const TASK_ONLY_YAML = 'version: 1\ntypes:\n  task:\n    path: "docs/memory/task/{id}.md"\n';

  /** A project whose `HEAD` holds no commit, a commit without `memory.yaml`, or an unreadable committed one. */
  function project(head: 'none' | 'without-config' | 'invalid-config'): string {
    if (head === 'invalid-config') {
      const dir = memoryValidateFixture();
      dirs.push(dir);
      writeFixtureFile(dir, '.wingfoil/memory.yaml', 'types: [\n');
      commitAll(dir, 'break the committed configuration');
      return dir;
    }
    const dir = makeTempGitRepo();
    dirs.push(dir);
    if (head === 'without-config') {
      writeFixtureFile(dir, 'README.md', '# Fixture\n');
      commitAll(dir, 'seed: no configuration');
    }
    writeFixtureFile(dir, '.wingfoil/memory.yaml', TASK_ONLY_YAML);
    writeFixtureFile(dir, CLEAN_PATH, CLEAN_TEXT);
    return dir;
  }

  it.each([['none'], ['without-config'], ['invalid-config']] as const)(
    'HEAD %s: the path names its id, and memory submit\'s own refusal is the one finding, the document not located',
    async (commit) => {
      const result = await run('memoryValidate', project(commit), CLEAN_PATH);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const report = result.value as { target: string; findings: { code: string; message: string }[] };
      expect(Object.keys(report)).toEqual(['target', 'findings']);
      expect(report.target).toBe(CLEAN_PATH);
      expect(report.findings).toHaveLength(1);
      expect(report.findings[0]?.message).toMatch(/^cannot resolve the state machine: /);
      expect(result.failed?.message).toMatch(new RegExp(`^memory submit would refuse ${CLEAN_PATH.replace(/[./]/g, '\\$&')}: cannot resolve the state machine: `));
    },
  );
});

describe('task-372 — the shared lookup and the located refusals the checks report', () => {
  let dir: string;
  beforeAll(() => {
    dir = memoryValidateFixture();
    writeFixtureFile(dir, 'docs/memory/task/widget-001-odd.md', fixtureDoc('widget-001-odd', 'widget', 'Odd', 'draft'));
    writeFixtureFile(dir, 'docs/memory/task/task-007-newer.md', '---\nid: task-007-newer\ntype: task\ntitle: "Newer"\nstatus: draft\nformat: 99\n---\n');
    commitAll(dir, 'seed: an undeclared type and a newer format');
  });
  afterAll(() => removeTempDir(dir));

  it('loadMemoryDocument: a type that holds no document with the id answers no document, and the warnings', () => {
    const read = loadMemoryDocument(dir, loadMemoryYaml(dir), 'task', 'task-999-x');
    expect(read.document).toBeUndefined();
    expect(Object.keys(read)).toEqual(['warnings']);
  });

  it('a committed document of an undeclared type: memory submit\'s refusal, the document not located', async () => {
    const result = await run('memoryValidate', dir, 'widget-001-odd');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const report = result.value as { findings: { message: string }[] };
    expect(Object.keys(report)).toEqual(['target', 'findings']);
    expect(report.findings[0]?.message).toMatch(/^unknown memory type 'widget'/);
  });

  it('a committed document in a newer format, by id: memory submit\'s refusal, the document not located', async () => {
    const result = await run('memoryValidate', dir, 'task-007-newer');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const report = result.value as { findings: { message: string }[] };
    expect(Object.keys(report)).toEqual(['target', 'findings']);
    expect(report.findings[0]?.message).toContain('newer format');
  });

  it('a working-tree copy this build reads, of a document HEAD holds in a newer format, by path: memory submit\'s refusal', async () => {
    const copy = copyProject(dir);
    try {
      writeFixtureFile(copy, 'docs/memory/task/task-007-newer.md', fixtureDoc('task-007-newer', 'task', 'Newer', 'draft'));
      const result = await run('memoryValidate', copy, 'docs/memory/task/task-007-newer.md');
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const report = result.value as { findings: { message: string }[] };
      expect(Object.keys(report)).toEqual(['target', 'findings']);
      expect(report.findings[0]?.message).toContain('newer format');
    } finally {
      removeTempDir(copy);
    }
  });

  it('the same document by path: its id cannot be read by this build, a path refusal', async () => {
    const { code, message } = refusal(await run('memoryValidate', dir, 'docs/memory/task/task-007-newer.md'));
    expect(code).toBe('VALIDATION');
    expect(message).toMatch(/^cannot read the id of docs\/memory\/task\/task-007-newer\.md: /);
  });
});

describe('task-372 — memory submit reports a commit that carries more than it declares', () => {
  const itOnPosix = process.platform === 'win32' ? it.skip : it;
  let dir: string;
  beforeAll(() => {
    dir = copyProject(memoryValidateFixtureOnce());
  });
  afterAll(() => removeTempDir(dir));

  itOnPosix('a pre-commit hook that stages another file: the committed-scope check refuses after the commit', async () => {
    const hook = join(dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\nprintf "injected\\n" > INJECTED.md\ngit add -- INJECTED.md\n', 'utf-8');
    chmodSync(hook, 0o755);
    const { code, message } = refusal(await run('memorySubmit', dir, CLEAN_ID));
    expect(code).toBe('VALIDATION');
    expect(message).toContain('carries more than the change it declares');
  });
});

let onceFixture: string | undefined;
/** One validate fixture for the hook case, removed after the suite. */
function memoryValidateFixtureOnce(): string {
  onceFixture ??= memoryValidateFixture();
  return onceFixture;
}
afterAll(() => {
  if (onceFixture !== undefined) removeTempDir(onceFixture);
});
