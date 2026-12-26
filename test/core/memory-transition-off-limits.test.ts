/**
 * `task-399` (`bug-279`, AC 1–2) — a Memory transition verb refuses a document already committed in a
 * `built-in/` directory (REQ-SEC-06, REQ-SEC-07), and `memory add` refuses a `path` token whose value makes the
 * rendered path lie in `.git/`. Black-box, through the registered `memory` operations, throwaway repositories.
 *
 * - the transition: a document committed under `.wingfoil/<kind>/built-in/` (a project that kept Memory there
 *   before the refusal existed) cannot be moved through its states: `VALIDATION`, exit `1`, the full message, the
 *   file unchanged and no commit. `.git/` and `.wingfoil/run/` cannot hold a committed document, so the three
 *   `built-in/` directories are the whole class a transition can reach;
 * - the `{scope}` token: a value of `.git` (or `.GIT`, or a nested `.git`) is refused at the write, the one moment
 *   the value is known (design ruling D2 (a)).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';

const NOTE_TEMPLATE = `---
id: ""
type: note
title: ""
status: draft
---

<!-- note body -->
`;

const STATES = `defaults:
  states:
    sequence: [draft, pending, approved]
    gates:
      pending: { reject: draft }
`;

function memoryFn(name: string): CoreFn<unknown, unknown> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: ${name} not registered`);
  return operation.fn;
}

/** A throw is not a refusal: it is reported as a code of its own, so the code assertion fails with the text. */
async function call(name: string, params: Record<string, unknown>): Promise<CoreResult<unknown>> {
  return (memoryFn(name)(params as never) as Promise<CoreResult<unknown>>).catch(
    (error: unknown) => ({ ok: false, error: { code: 'THROWN', message: String(error) } }) as never,
  );
}

function head(repo: string): string {
  return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf-8' }).trim();
}

const BUILT_IN: Array<[string]> = [['.wingfoil/agents/built-in'], ['.wingfoil/workflows/built-in'], ['.wingfoil/directives/built-in']];

describe('memory submit — a document committed in a built-in/ directory (REQ-SEC-06, bug-279)', () => {
  let repo = '';
  afterEach(() => removeTempDir(repo));

  it.each(BUILT_IN)('refuses to move a document in %s, with the full message, exit 1 and nothing written', async (dir) => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', `version: 1\n${STATES}types:\n  note:\n    path: "${dir}/{id}.md"\n`);
    const planted = `---\nid: "note-001-planted"\ntype: note\ntitle: "A planted note"\nstatus: draft\n---\n\n## Body\n\nReal content.\n`;
    writeFixtureFile(repo, `${dir}/note-001-planted.md`, planted);
    commitAll(repo, 'seed: a document committed under a built-in directory');
    const sha = head(repo);
    const unchanged = snapshotPersistence(repo, [`${dir}/note-001-planted.md`]);

    const result = await call('memorySubmit', { root: repo, positional: 'note-001-planted' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toBe(
      `cannot write '${dir}/note-001-planted.md': it lies in '${dir}/', which is off-limits to Memory documents and the run log. Nothing has been written; change memory.yaml types.note.path.`,
    );
    expect(readFileSync(join(repo, dir, 'note-001-planted.md'), 'utf-8')).toBe(planted);
    expect(head(repo)).toBe(sha);
    assertPersistenceUnchanged(repo, unchanged);
  });
});

describe('memory add — a {scope} token value that places the document in .git/ (REQ-SEC-06, bug-279)', () => {
  let repo = '';
  afterEach(() => removeTempDir(repo));

  function seed(): string {
    const root = makeTempGitRepo();
    writeFixtureFile(
      root,
      '.wingfoil/memory.yaml',
      `version: 1\ntypes:\n  note:\n    path: "docs/{scope}/{id}.md"\n    id_pattern: "note-{n}-{slug}"\n    template:\n      file: "memory/templates/note.md"\n      frontmatter:\n        required: [id, type, title, status]\n`,
    );
    writeFixtureFile(root, '.wingfoil/memory/templates/note.md', NOTE_TEMPLATE);
    commitAll(root, 'seed');
    return root;
  }

  it.each([
    ['.git', '.git/'],
    ['.GIT', '.git/'],
    ['sub/.git', '.git/'],
  ])('refuses scope=%s with the full message, exit 1 and nothing written', async (scope, location) => {
    repo = seed();
    const sha = head(repo);
    const unchanged = snapshotPersistence(repo);

    const result = await call('memoryAdd', { root: repo, options: { type: 'note', title: 'probe', set: [`scope=${scope}`] } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(exitCodeForResult(result)).toBe(1);
    const escaped = `cannot write 'docs/${scope}/note-[^']*\\.md': it lies in '${location.replace('.', '\\.')}', which is off-limits to Memory documents and the run log\\. Nothing has been written; change memory\\.yaml types\\.note\\.path\\.`;
    expect(result.error.message).toMatch(new RegExp(`^${escaped}$`));
    expect(head(repo)).toBe(sha);
    assertPersistenceUnchanged(repo, unchanged);
    expect(existsSync(join(repo, 'docs', scope))).toBe(false);
  });

  it('still accepts scope=.gitx (characterization)', async () => {
    repo = seed();
    const result = await call('memoryAdd', { root: repo, options: { type: 'note', title: 'probe', set: ['scope=.gitx'] } });
    expect(result.ok).toBe(true);
  });
});
