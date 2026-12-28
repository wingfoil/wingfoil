/**
 * `task-399` (`bug-509`, AC 5) — the failure of `readPathsAtRev` reports git's own text whichever way the race
 * between git's exit and the pipe goes, so two identical runs take the same branches of `src/storage/commit.ts`.
 */
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readPathsAtRev } from '../../src/storage';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from './helpers/git-fixture';

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return String((error as Error).message);
  }
  throw new Error('expected a throw');
}

describe('readPathsAtRev — a deterministic failure message (bug-509)', () => {
  let repo = '';
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, 'a.md', 'A\n');
    commitAll(repo, 'seed');
  });
  afterEach(() => removeTempDir(repo));

  it('a missing root and a batch larger than the pipe: git text "fatal: cannot change to", never the EPIPE', () => {
    const paths = Array.from({ length: 200_000 }, (_, i) => `p/${i}.md`);
    for (let run = 0; run < 3; run += 1) {
      const message = messageOf(() => readPathsAtRev(join(repo, 'does-not-exist'), 'HEAD', paths));
      expect(message).toMatch(/fatal: cannot change to/);
      expect(message).not.toMatch(/EPIPE/);
    }
  });

  it('a git that reads its whole input and exits 128: its stderr text (characterization)', () => {
    const bin = mkdtempSync(join(tmpdir(), 'wf-fake-git-'));
    try {
      const script = join(bin, 'git');
      writeFileSync(script, '#!/bin/sh\ncat >/dev/null\necho "fatal: provoked" >&2\nexit 128\n');
      chmodSync(script, 0o755);
      const message = messageOf(() => readPathsAtRev(repo, 'HEAD', ['a.md'], { env: { PATH: bin } }));
      expect(message).toContain('fatal: provoked');
    } finally {
      removeTempDir(bin);
    }
  });

  it('an empty PATH: the spawn error (characterization)', () => {
    expect(() => readPathsAtRev(repo, 'HEAD', ['a.md'], { env: { PATH: '' } })).toThrow(/E_GIT_READ_FAILED/);
  });
});
