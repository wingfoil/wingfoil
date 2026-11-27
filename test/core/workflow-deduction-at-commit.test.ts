/**
 * task-383 G1 (`bug-485`; `spec-017` §1.1, §1.2, §7.13; design D5) — `readDeductionSnapshotAtCommit(root, sha, label,
 * options?)`, the snapshot reader at any commit: `readDeductionSnapshotAtHead` is it at `HEAD` with the label `HEAD`;
 * at an older commit every input is that commit's, the files are named with the label, and `options.dirty` replaces
 * the working-tree read. The walk's bracketed transitions (`stateTransitions`) are read with it, newest first.
 */
import { readDeductionSnapshotAtCommit, readDeductionSnapshotAtHead } from '../../src/core/workflow-deduction';
import { deduceWorkflowState } from '../../src/workflow/deduce';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

import { CLOSED_BUG, CLOSED_INSTANCE, writeClosedRunProject } from './helpers/closed-run-fixture';

function withRepo<T>(fn: (repo: string) => T): T {
  const repo = makeTempGitRepo();
  try {
    return fn(repo);
  } finally {
    removeTempDir(repo);
  }
}

const head = (repo: string): string => git(repo, ['rev-parse', 'HEAD']).trim();
const statusOf = (snapshot: ReturnType<typeof readDeductionSnapshotAtHead>, id: string): unknown =>
  snapshot.documents.find((document) => document.frontmatter['id'] === id)?.frontmatter['status'];

describe('readDeductionSnapshotAtCommit (task-383 G1)', () => {
  it("is readDeductionSnapshotAtHead's value at HEAD's sha with the label HEAD", () => {
    withRepo((repo) => {
      writeClosedRunProject(repo, { end: 'finalize' });
      expect(readDeductionSnapshotAtCommit(repo, head(repo), 'HEAD')).toEqual(readDeductionSnapshotAtHead(repo));
    });
  });

  it("reads every input at the older commit: its documents, its tree, its open instance and that instance's walk", () => {
    withRepo((repo) => {
      const commits = writeClosedRunProject(repo, { end: 'finalize' });
      const atHead = readDeductionSnapshotAtHead(repo);
      expect(statusOf(atHead, CLOSED_INSTANCE)).toBe('done');
      expect(statusOf(atHead, CLOSED_BUG)).toBe('closed');
      expect(atHead.starts.size).toBe(0);

      const snapshot = readDeductionSnapshotAtCommit(repo, commits.record!, commits.record!);
      expect(snapshot.commit).toBe(commits.record);
      expect(statusOf(snapshot, CLOSED_INSTANCE)).toBe('active');
      expect(statusOf(snapshot, CLOSED_BUG)).toBe('triaged');
      expect(snapshot.tree).toEqual(git(repo, ['ls-tree', '-r', '--name-only', commits.record!]).trim().split('\n').sort());
      expect([...snapshot.starts.values()].map((start) => start.commit)).toEqual([commits.add]);
      // The walk's bracketed transitions, newest first: the approve; the bracketless adds and submits are not among them.
      expect(snapshot.stateTransitions!.map((entry) => [entry.commit, entry.id, entry.to])).toEqual([[commits.approve, CLOSED_BUG, 'triaged']]);
      // A re-entry names nothing here, so §4.8's own transition list stays empty.
      expect(snapshot.transitions).toEqual([]);

      const deduction = deduceWorkflowState(snapshot);
      expect(deduction.baseline).toEqual({ rev: 'HEAD', commit: commits.record });
      expect(deduction.instances.map((entry) => [entry.instance.id, entry.instance.startCommit, entry.complete])).toEqual([[CLOSED_INSTANCE, commits.add, true]]);
    });
  });

  it('reads the dirty paths from the working tree unless options.dirty gives them (D5)', () => {
    withRepo((repo) => {
      const commits = writeClosedRunProject(repo, { end: 'finalize' });
      writeFixtureFile(repo, `docs/bugs/${CLOSED_BUG}.md`, '---\nid: "bug-1-crash"\ntype: bug\ntitle: "x"\nstatus: closed\n---\n\nedited\n');
      const bugPath = `docs/bugs/${CLOSED_BUG}.md`;
      expect(readDeductionSnapshotAtHead(repo).dirty).toEqual([bugPath]);
      expect(readDeductionSnapshotAtCommit(repo, commits.record!, commits.record!).dirty).toEqual([bugPath]);
      expect(readDeductionSnapshotAtCommit(repo, commits.record!, commits.record!, { dirty: [] }).dirty).toEqual([]);
      const given = ['docs/elsewhere.md'];
      const snapshot = readDeductionSnapshotAtCommit(repo, commits.record!, commits.record!, { dirty: given });
      expect(snapshot.dirty).toEqual(given);
      expect(snapshot.dirty).not.toBe(given);
    });
  });

  it("names the files it reads with the label: an older commit's memory.yaml error carries that commit's sha", () => {
    withRepo((repo) => {
      writeClosedRunProject(repo, { end: 'finalize' });
      writeFixtureFile(repo, '.wingfoil/memory.yaml', 'version: 1.0\ntypes: [ unclosed\n');
      commitAll(repo, 'break memory.yaml');
      const broken = head(repo);
      writeFixtureFile(repo, 'docs/later.md', '# later\n');
      commitAll(repo, 'a later commit');
      const read = (label: string): string => {
        try {
          readDeductionSnapshotAtCommit(repo, broken, label);
        } catch (error) {
          return String((error as Error).message);
        }
        throw new Error('expected the read to refuse the broken memory.yaml');
      };
      expect(read(broken)).toContain(`${broken}:.wingfoil/memory.yaml`);
      expect(read('HEAD')).toContain('HEAD:.wingfoil/memory.yaml');
    });
  });
});
