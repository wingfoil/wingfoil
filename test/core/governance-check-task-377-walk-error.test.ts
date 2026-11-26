/**
 * task-377 (refactor; developer's own case) — `supersededSince` answers `false` only for a walk that does not read
 * (`ValidationError`, spec-020 §4.8); any other failure of the walk is git's and propagates, as every other walk of the
 * git reader does. The walk is replaced through `jest.mock` of `src/memory`'s `reconstructMemoryTransitions`, which
 * throws a plain `Error` here, so the case needs no broken repository.
 */
import { execFileSync } from 'node:child_process';

import { createGitHistoryReader } from '../../src/core/governance-check';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { ADR, DNA, MEMORY_YAML, adrDoc } from './helpers/in-memory-history-reader';

jest.mock('../../src/memory', () => {
  const actual = jest.requireActual('../../src/memory');
  return {
    ...actual,
    reconstructMemoryTransitions: () => {
      throw new Error('git failed');
    },
  };
});

const roots: string[] = [];
afterAll(() => roots.forEach(removeTempDir));

it('task-377 — supersededSince rethrows a failure of the walk that is no ValidationError', () => {
  const root = makeTempGitRepo();
  roots.push(root);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA);
  writeFixtureFile(root, ADR('a-0'), adrDoc('a-0', 'accepted'));
  git(root, ['add', '-A']);
  execFileSync('git', ['commit', '--quiet', '-m', 'chore: configure wingfoil'], {
    cwd: root,
    env: { ...process.env, GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.invalid', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.invalid' },
  });
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const reader = createGitHistoryReader(root, { head });
  expect(() => reader.supersededSince('a-0', head)).toThrow('git failed');
});
