/**
 * `task-399` (`bug-279`, AC 1–2) — `memory add` refuses a Memory type whose `path` lies in an in-root location
 * REQ-SEC-06 declares off-limits (`.git/`, the three `built-in/` directories of REQ-SEC-07, `.wingfoil/run/`),
 * with a `VALIDATION` refusal naming the key, and writes nothing (design rulings D1 (a), D2 (a)).
 * Black-box: the registered `memory.memoryAdd` `CoreFn`, throwaway repositories.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import type { CoreFn } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const NOTE_TEMPLATE = `---
id: ""
type: note
title: ""
status: draft
---

<!-- note body -->
`;

function memoryYaml(dir: string): string {
  return `version: 1
types:
  note:
    path: "${dir}/{id}.md"
    id_pattern: "note-{n}-{slug}"
    template:
      file: "memory/templates/note.md"
      frontmatter:
        required: [id, type, title, status]
`;
}

function memoryAddFn(): CoreFn<unknown, { id: string; path: string }> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations.memoryAdd;
  if (!operation) throw new Error('fixture bug: memoryAdd not registered');
  return operation.fn as CoreFn<unknown, { id: string; path: string }>;
}

function out(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' });
}

function seed(dir: string): string {
  const repo = makeTempGitRepo();
  writeFixtureFile(repo, '.wingfoil/memory.yaml', memoryYaml(dir));
  writeFixtureFile(repo, '.wingfoil/memory/templates/note.md', NOTE_TEMPLATE);
  commitAll(repo, 'seed');
  return repo;
}

async function add(repo: string): Promise<CoreResult<{ id: string; path: string }>> {
  // A throw is not a refusal: it is reported as a code of its own, so the code assertion fails with the text.
  return memoryAddFn()({ root: repo, options: { type: 'note', title: 'probe' } }).catch(
    (error: unknown) => ({ ok: false, error: { code: 'THROWN', message: String(error) } }) as never,
  );
}

const OFF_LIMITS: Array<[string, string]> = [
  ['.wingfoil/agents/built-in', '.wingfoil/agents/built-in/'],
  ['.wingfoil/workflows/built-in', '.wingfoil/workflows/built-in/'],
  ['.wingfoil/directives/built-in', '.wingfoil/directives/built-in/'],
  ['.git/wf', '.git/'],
  ['.wingfoil/run', '.wingfoil/run/'],
  ['sub/.git/wf', '.git/'],
  ['.GIT/wf', '.git/'],
];

describe('memory add — off-limits in-root locations (REQ-SEC-06, bug-279)', () => {
  let repo = '';
  afterEach(() => removeTempDir(repo));

  it.each(OFF_LIMITS)('refuses a type path in %s with a VALIDATION naming the key, and writes nothing', async (dir, location) => {
    repo = seed(dir);
    const headBefore = out(repo, ['rev-parse', 'HEAD']);
    const result = await add(repo);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(result.error.message).toContain(`it lies in '${location}'`);
    expect(result.error.message).toContain('off-limits');
    expect(result.error.message).toContain('Nothing has been written');
    expect(result.error.message).toContain('memory.yaml types.note.path');
    expect(out(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);
    expect(out(repo, ['status', '--porcelain'])).toBe('');
    expect(existsSync(join(repo, dir))).toBe(false);
  });

  it('refuses a type directory that is a symbolic link to a built-in/ directory, and writes nothing there', async () => {
    repo = seed('docs/alias');
    mkdirSync(join(repo, '.wingfoil/agents/built-in'), { recursive: true });
    mkdirSync(join(repo, 'docs'), { recursive: true });
    symlinkSync(join(repo, '.wingfoil/agents/built-in'), join(repo, 'docs/alias'));
    commitAll(repo, 'alias');
    const headBefore = out(repo, ['rev-parse', 'HEAD']);
    const result = await add(repo);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(result.error.message).toContain('.wingfoil/agents/built-in/');
    expect(out(repo, ['rev-parse', 'HEAD'])).toBe(headBefore);
    expect(out(repo, ['status', '--porcelain'])).toBe('');
  });

  it.each([['.wingfoil/memory'], ['.wingfoil/directives/custom'], ['.gitx/wf'], ['docs/built-in']])(
    'still accepts a type path in %s (characterization)',
    async (dir) => {
      repo = seed(dir);
      const result = await add(repo);
      expect(result.ok).toBe(true);
    },
  );
});
