/**
 * `task-399` (`bug-545`, AC 4) — the state dump covers only git-backed state: `.wingfoil/run/**` and the paths
 * `.wingfoil/.gitignore` ignores are left out, so a dump taken while a launch's registry entry exists equals one
 * taken in a fresh clone (REQ-SYS-01).
 */
import { computeStateSnapshot, serializeSnapshot } from '../../src/storage/snapshot';
import { cloneTempRepo, commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from './helpers/git-fixture';

function seed(): string {
  const repo = makeTempGitRepo();
  writeFixtureFile(repo, '.wingfoil/.gitignore', 'run/\n');
  writeFixtureFile(repo, '.wingfoil/dna.yaml', 'version: 1.1\n');
  writeFixtureFile(repo, 'docs/04_memory/v0.1/task-1.md', '---\nid: task-1\nstatus: draft\n---\n\nbody\n');
  commitAll(repo, 'seed');
  return repo;
}

describe('computeStateSnapshot — git-backed state only (bug-545)', () => {
  let repo = '';
  let clone = '';
  afterEach(() => {
    removeTempDir(repo);
    if (clone) removeTempDir(clone);
    clone = '';
  });

  it('a registry entry under .wingfoil/run/ does not enter the dump: it equals the fresh clone one', () => {
    repo = seed();
    writeFixtureFile(repo, '.wingfoil/run/abc.json', '{"pid":1234,"started_ms":99}\n');
    clone = cloneTempRepo(repo);
    const dump = computeStateSnapshot(repo);
    expect(dump.map((e) => e.path).filter((p) => p.startsWith('.wingfoil/run'))).toEqual([]);
    expect(serializeSnapshot(dump)).toBe(serializeSnapshot(computeStateSnapshot(clone)));
  });

  it('an untracked file under .wingfoil/ does not enter the dump either', () => {
    repo = seed();
    writeFixtureFile(repo, '.wingfoil/scratch.txt', 'untracked\n');
    clone = cloneTempRepo(repo);
    expect(serializeSnapshot(computeStateSnapshot(repo))).toBe(serializeSnapshot(computeStateSnapshot(clone)));
  });

  it('a registry entry committed by force is still left out', () => {
    repo = seed();
    writeFixtureFile(repo, '.wingfoil/run/forced.json', '{"pid":1}\n');
    git(repo, ['add', '--force', '.wingfoil/run/forced.json']);
    git(repo, ['commit', '--quiet', '-m', 'force add the registry']);
    expect(computeStateSnapshot(repo).map((e) => e.path)).not.toContain('.wingfoil/run/forced.json');
  });

  it('keeps an uncommitted edit of a tracked file (characterization)', () => {
    repo = seed();
    writeFixtureFile(repo, '.wingfoil/dna.yaml', 'version: 9\n');
    const byPath = new Map(computeStateSnapshot(repo).map((e) => [e.path, e.content]));
    expect(byPath.get('.wingfoil/dna.yaml')).toBe('version: 9\n');
  });
});
