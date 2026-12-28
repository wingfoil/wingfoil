/**
 * task-393, third reject (2026-12-23), findings (2) and (4): a file the restore could not put back is named, relative
 * to the root, in the error of `writeAndCommit` — both when a file write fails and when git refuses the commit
 * (`CommitFailure.fileProblem`, "the working tree could not be put back"). Tested on the storage function directly,
 * because black-box hooks cannot make a plain file write fail. Deterministic (REQ-SYS-07): fixed fixtures and order.
 */
import * as fs from 'node:fs';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { E_COMMIT_FAILED, StorageError, writeAndCommit } from '../../src/storage';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from './helpers/git-fixture';

// fs's exports cannot be spied on, so the write is replaced through a module mock that passes through by default; both
// specifiers are mocked because the sources may import either.
jest.mock('node:fs', () => {
  const actual = jest.requireActual('node:fs');
  return { ...actual, writeFileSync: jest.fn(actual.writeFileSync) };
});

const itOnPosix = process.platform === 'win32' ? it.skip : it;

describe('writeAndCommit: a file the restore could not put back is named (task-393, third review)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, 'docs/kept.md', 'one\ntwo\n');
    commitAll(repo, 'seed');
  });
  afterEach(() => {
    (fs.writeFileSync as unknown as jest.Mock).mockImplementation(jest.requireActual('node:fs').writeFileSync);
    removeTempDir(repo);
  });

  function thrownBy(fn: () => unknown): unknown {
    try {
      fn();
    } catch (error) {
      return error;
    }
    return undefined;
  }

  it('a write that fails after another file was written, and a restore that fails: the error names the file left behind, relative to the root', () => {
    const real = jest.requireActual('node:fs').writeFileSync;
    let keptCalls = 0;
    (fs.writeFileSync as unknown as jest.Mock).mockImplementation(((target: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      const name = String(target);
      if (name.endsWith('docs/kept.md')) {
        keptCalls += 1;
        // the first write is the real one; the restore of the old bytes fails
        if (keptCalls > 1) throw Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' });
      }
      if (name.endsWith('docs/second.md')) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
      return (real as (...args: unknown[]) => void)(target, ...rest);
    }) as typeof fs.writeFileSync);

    const error = thrownBy(() => writeAndCommit(repo, [{ path: 'docs/kept.md', content: 'rewritten\n' }, { path: 'docs/second.md', content: 's\n' }], 'wf(x): two'));

    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain('ENOSPC');
    expect(message).toContain('docs/kept.md');
    expect(message).toMatch(/could not be put back|not restored|could not be restored/);
    expect(message).not.toContain(repo);
    expect(git(repo, ['log', '--format=%s']).trim().split('\n')).toEqual(['seed']);
  });

  itOnPosix('a commit git refuses and a file that cannot be put back: E_COMMIT_FAILED says "the working tree could not be put back" and names the file', () => {
    // The refusing hook also turns the file's path into a directory, so putting the old bytes back fails.
    const hook = join(repo, '.git/hooks/pre-commit');
    writeFileSync(hook, '#!/bin/sh\nrm -f docs/kept.md\nmkdir docs/kept.md\necho "no" >&2\nexit 1\n');
    chmodSync(hook, 0o755);

    const error = thrownBy(() => writeAndCommit(repo, [{ path: 'docs/kept.md', content: 'rewritten\n' }], 'refused'));

    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe(E_COMMIT_FAILED);
    const message = (error as StorageError).message;
    expect(message).toContain('no');
    expect(message).toContain('the working tree could not be put back');
    expect(message).toContain('docs/kept.md');
    expect(message).not.toContain(repo);
    expect(git(repo, ['log', '--format=%s']).trim().split('\n')).toEqual(['seed']);
  });
});
