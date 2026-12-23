/**
 * task-393 AC 2 and AC 3 (`bug-494`).
 *
 * AC 2: the unmodified-target check compares the blob at `HEAD`, in the index and in the working tree, so an edit
 * `git status` hides (`assume-unchanged`, `skip-worktree`, `core.ignoreStat`) is refused before anything is
 * committed. AC 3: a refusal known only after the commit (a hook's edit) undoes the commit, restores the index and
 * the working tree, and says so; when it cannot be undone (a `post-commit` hook commits again) it says that instead.
 *
 * Black-box: registered operations on throwaway repositories, messages as pinned by the task's design
 * (`spec-008` §6, as revised). POSIX-only for the hook cases (a shebang and the executable bit).
 * Deterministic (REQ-SYS-07): fixed fixtures and order.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1
defaults:
  states:
    sequence: [draft, pending, approved]
    gates:
      pending: { reject: draft }
types:
  task:
    path: "docs/memory/{release}/{id}.md"
    amendable: true
    template:
      file: "memory/templates/task.md"
      frontmatter:
        required: [title, release]
    states:
      sequence: [draft, pending, backlog, in-progress, in-review, approved, done]
      gates:
        pending: { reject: draft }
        in-review: { reject: in-progress }
      waiting: [backlog, approved]
`;

const DNA = `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Claude Code
      email: 352896614+wingfoil-dev@users.noreply.github.com
      roles: [ approver, developer ]
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ approver, developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

function taskDoc(id: string, status: string): string {
  return `---\nid: "${id}"\ntype: task\ntitle: "A task"\nstatus: ${status}\nrelease: "v0.2"\ntmpl_version: 260703\n---\n\n## Description\n\nReal content.\n`;
}

type AnyFn = CoreFn<unknown, unknown>;

function memoryOp(name: string): AnyFn {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${name}" operation not registered on the memory module`);
  return operation.fn as AnyFn;
}

function dnaOp(name: string): AnyFn {
  const operation = CORE_MODULES.find((module) => module.name === 'dna')?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${name}" operation not registered on the dna module`);
  return operation.fn as AnyFn;
}

function gitOut(repo: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' }).trim();
}

const head = (repo: string): string => gitOut(repo, ['rev-parse', 'HEAD']);
const DOC = 'docs/memory/v0.2/task-101.md';
const HIDDEN = 'A HIDDEN EDIT git status does not show';
const itOnPosix = process.platform === 'win32' ? it.skip : it;

const LONG_AGO = new Date('2020-01-01T00:00:00Z');

/** Hides an edit of DOC from `git status` and asserts it: the precondition of every hidden-edit test. */
function hide(repo: string, how: 'assume-unchanged' | 'skip-worktree' | 'ignoreStat'): void {
  const file = join(repo, DOC);
  if (how === 'ignoreStat') {
    // git 2.43 hides an edit only for index entries added after the setting, so add the document again; its mtime
    // is moved back first so the entry is never racy against the index file (deterministic, REQ-SYS-07).
    gitOut(repo, ['config', 'core.ignoreStat', 'true']);
    utimesSync(file, LONG_AGO, LONG_AGO);
    gitOut(repo, ['add', '--', DOC]);
  }
  gitOut(repo, ['status', '--porcelain']);
  if (how === 'assume-unchanged') gitOut(repo, ['update-index', '--assume-unchanged', '--', DOC]);
  if (how === 'skip-worktree') gitOut(repo, ['update-index', '--skip-worktree', '--', DOC]);
  writeFileSync(file, `${readFileSync(file, 'utf-8')}${HIDDEN}\n`, 'utf-8');
  if (how === 'ignoreStat') utimesSync(file, LONG_AGO, LONG_AGO);
  expect(readFileSync(file, 'utf-8')).toContain(HIDDEN);
  expect(gitOut(repo, ['status', '--porcelain', '--', DOC])).toBe('');
}

describe('a hidden edit is refused before anything is committed (task-393 AC 2, bug-494)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA);
    writeFixtureFile(repo, DOC, taskDoc('task-101', 'pending'));
    commitAll(repo, 'seed');
  });
  afterEach(() => removeTempDir(repo));

  const HOW = ['assume-unchanged', 'skip-worktree', 'ignoreStat'] as const;
  const VERBS: ReadonlyArray<[string, Record<string, unknown>]> = [
    ['memoryDeprecate', { reason: 'gone' }],
    ['memoryApprove', { reason: 'ok' }],
    ['memorySubmit', {}],
  ];

  for (const how of HOW) {
    for (const [verb, options] of VERBS) {
      it(`${verb} refuses a hidden edit under ${how}, writes nothing, and the message names the cause`, async () => {
        if (verb === 'memorySubmit') {
          writeFixtureFile(repo, DOC, taskDoc('task-101', 'draft'));
          commitAll(repo, 'draft');
        }
        hide(repo, how);
        const before = head(repo);

        const result = await memoryOp(verb)({ root: repo, positional: 'task-101', options });

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(exitCodeForResult(result)).toBe(1);
        expect(result.error.message).toContain(`refusing to commit ${DOC}: it carries uncommitted modifications that git status does not show`);
        expect(result.error.message).toContain('Nothing has been written');
        expect(head(repo)).toBe(before);
        expect(gitOut(repo, ['show', `HEAD:${DOC}`])).not.toContain(HIDDEN);
        expect(readFileSync(join(repo, DOC), 'utf-8')).toContain(HIDDEN);
      });
    }
  }

  it('memoryAmend refuses a hidden edit that git status does not show', async () => {
    writeFixtureFile(repo, DOC, taskDoc('task-101', 'approved'));
    commitAll(repo, 'approved');
    gitOut(repo, ['update-index', '--assume-unchanged', '--', DOC]);
    writeFileSync(join(repo, DOC), `${readFileSync(join(repo, DOC), 'utf-8')}${HIDDEN}\n`, 'utf-8');
    expect(gitOut(repo, ['status', '--porcelain', '--', DOC])).toBe('');
    const before = head(repo);
    const result = await memoryOp('memoryAmend')({ root: repo, positional: 'task-101', options: { reason: 'fix' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('git status does not show');
    expect(head(repo)).toBe(before);
  });

  it('a non-Memory write (dna set) refuses a hidden edit of its file too (D6)', async () => {
    gitOut(repo, ['update-index', '--assume-unchanged', '--', '.wingfoil/dna.yaml']);
    writeFileSync(join(repo, '.wingfoil/dna.yaml'), `${readFileSync(join(repo, '.wingfoil/dna.yaml'), 'utf-8')}# ${HIDDEN}\n`, 'utf-8');
    expect(gitOut(repo, ['status', '--porcelain', '--', '.wingfoil/dna.yaml'])).toBe('');
    const before = head(repo);
    const result = await dnaOp('dnaSet')({ root: repo, positionals: ['paths.sources'], options: { value: 'lib/' } });
    expect(result.ok).toBe(false);
    expect(head(repo)).toBe(before);
  });

  it('characterization: a marked file with no edit is not refused by this check', async () => {
    gitOut(repo, ['update-index', '--assume-unchanged', '--', DOC]);
    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-101', options: { reason: 'gone' } });
    expect(result.ok).toBe(true);
  });

  it.each([['true'], ['false']])('characterization: CRLF content under core.autocrlf=%s is not taken for an edit', async (autocrlf) => {
    const crlf = taskDoc('task-101', 'pending').replace(/\n/g, '\r\n');
    writeFixtureFile(repo, DOC, crlf);
    commitAll(repo, 'crlf');
    gitOut(repo, ['config', 'core.autocrlf', autocrlf]);
    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-101', options: { reason: 'gone' } });
    expect(result.ok).toBe(true);
  });

  it('characterization: a visible edit keeps today\'s refusal, not the hidden-edit one', async () => {
    writeFileSync(join(repo, DOC), `${readFileSync(join(repo, DOC), 'utf-8')}A VISIBLE EDIT\n`, 'utf-8');
    const result = await memoryOp('memoryApprove')({ root: repo, positional: 'task-101', options: { reason: 'ok' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('the body');
    expect(result.error.message).not.toContain('git status does not show');
  });

  it('characterization: submit still carries a visible edit', async () => {
    writeFixtureFile(repo, DOC, taskDoc('task-101', 'draft'));
    commitAll(repo, 'draft');
    writeFileSync(join(repo, DOC), `${readFileSync(join(repo, DOC), 'utf-8')}A VISIBLE EDIT\n`, 'utf-8');
    const result = await memoryOp('memorySubmit')({ root: repo, positional: 'task-101', options: {} });
    expect(result.ok).toBe(true);
    expect(gitOut(repo, ['show', `HEAD:${DOC}`])).toContain('A VISIBLE EDIT');
  });
});

describe('a commit that carries more than its scope is undone (task-393 AC 3, bug-494)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA);
    writeFixtureFile(repo, DOC, taskDoc('task-101', 'pending'));
    writeFixtureFile(repo, 'other.txt', 'one\n');
    commitAll(repo, 'seed');
  });
  afterEach(() => removeTempDir(repo));

  function hook(name: string, body: string): void {
    const file = join(repo, '.git', 'hooks', name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`, 'utf-8');
    chmodSync(file, 0o755);
  }

  const elementBytes = (): string => readFileSync(join(repo, DOC), 'utf-8');

  itOnPosix('a pre-commit hook that edits the element: exit 1, undone message, HEAD, bytes and index as before', async () => {
    writeFileSync(join(repo, 'other.txt'), 'two\n', 'utf-8');
    gitOut(repo, ['add', '--', 'other.txt']);
    const indexBefore = gitOut(repo, ['ls-files', '-s']);
    const bytesBefore = elementBytes();
    const before = head(repo);
    hook('pre-commit', `printf 'INJECTED\\n' >> "${DOC}"\ngit add -- "${DOC}"`);

    const result = await memoryOp('memoryApprove')({ root: repo, positional: 'task-101', options: { reason: 'ok' } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toContain('carries more than the change it declares');
    expect(result.error.message).toContain('the commit was undone, and the branch');
    expect(head(repo)).toBe(before);
    expect(elementBytes()).toBe(bytesBefore);
    expect(gitOut(repo, ['ls-files', '-s'])).toBe(indexBefore);
    expect(gitOut(repo, ['status', '--porcelain', '--', DOC])).toBe('');
    expect(gitOut(repo, ['diff', '--cached', '--name-only'])).toBe('other.txt');
  });

  itOnPosix('a pre-commit hook that adds a file: exit 1, undone, HEAD as before', async () => {
    const before = head(repo);
    hook('pre-commit', `printf 'x\\n' > stow.txt\ngit add -- stow.txt`);

    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-101', options: { reason: 'gone' } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('the commit was undone');
    expect(head(repo)).toBe(before);
    expect(elementBytes()).toContain('status: pending');
    expect(gitOut(repo, ['status', '--porcelain', '--', DOC])).toBe('');
  });

  itOnPosix('an index that cannot be restored after the undo: the message names the index and does not claim it is as it was', async () => {
    // The pre-commit hook edits the element (scope violation); the post-commit hook leaves a stale index lock, which
    // the undo finds when it restores the index.
    hook('pre-commit', `printf 'INJECTED\\n' >> "${DOC}"\ngit add -- "${DOC}"`);
    hook('post-commit', 'touch .git/index.lock');

    const result = await memoryOp('memoryApprove')({ root: repo, positional: 'task-101', options: { reason: 'ok' } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toContain('index');
    expect(result.error.message).not.toMatch(/index entry are as they were/);
  });

  // Second review (2026-12-23): once the branch has been moved back the commit is undone, whatever the restores after it do.
  itOnPosix('a reset of the other paths that fails after the branch moved back: still "undone", HEAD back, the failure named relative to the root', async () => {
    const before = head(repo);
    hook('pre-commit', `printf 'x\\n' > stow.txt\ngit add -- stow.txt`);
    hook('post-commit', 'touch .git/index.lock');

    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-101', options: { reason: 'gone' } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    expect(head(repo)).toBe(before);
    expect(result.error.message).toContain('carries more than the change it declares');
    expect(result.error.message).toContain('undone');
    expect(result.error.message).not.toContain('could not be undone');
    expect(result.error.message).not.toContain('is still on the branch');
    expect(result.error.message).toContain('index');
    expect(result.error.message).toContain('stow.txt');
    expect(result.error.message).not.toContain(repo);
    expect(result.error.message).not.toMatch(/the branch, .* are as they were$/);
  });

  itOnPosix('a written file that cannot be restored after the undo: "undone", HEAD back, the file named relative to the root, the rest still tried', async () => {
    const before = head(repo);
    hook('pre-commit', `printf 'x\\n' > stow.txt\ngit add -- stow.txt`);
    // After the commit the element's path becomes a directory: writing the old bytes back fails.
    hook('post-commit', `rm -f "${DOC}"\nmkdir "${DOC}"`);

    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-101', options: { reason: 'gone' } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    expect(head(repo)).toBe(before);
    expect(result.error.message).toContain('undone');
    expect(result.error.message).not.toContain('could not be undone');
    expect(result.error.message).not.toContain('is still on the branch');
    expect(result.error.message).toContain(DOC);
    expect(result.error.message).not.toContain(repo);
    expect(result.error.message).not.toMatch(/the branch, .* are as they were$/);
    // The restore of the other paths was tried although the file's failed: stow.txt is no longer staged.
    expect(gitOut(repo, ['diff', '--cached', '--name-only'])).toBe('');
  });

  itOnPosix('a post-commit hook that commits again: exit 1, "could not be undone", nothing moved', async () => {
    hook('post-commit', `if [ ! -f .git/second ]; then touch .git/second; printf 'y\\n' > extra.txt; git add extra.txt; git commit --no-verify -q -m second; fi`);

    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-101', options: { reason: 'gone' } });
    const tip = head(repo);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toContain('it could not be undone');
    expect(result.error.message).toContain('is still on the branch');
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe('second');
    expect(tip).toBe(head(repo));
  });
});
