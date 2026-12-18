/**
 * task-390 AC 6 (`bug-555`; `spec-017` §7.13 "A closed run"; design ruling D6 (a)) — `workflow tree <closed instance
 * plan id>` finds the end commit of a closed run across a rename or move of its plan file: the plan is followed by
 * its `id`, so the answer (`endCommit`, `deducedAt`, the tree) is the one the unmoved plan gives, not
 * `workflow run never opened`.
 *
 * Fixture: the closed run of `./helpers/closed-run-fixture.ts` (ended by `finalize`), then the plan file is moved
 * with `git mv` in later commits. Through the registered `workflow.workflowTree` operation, as
 * `workflow-tree-closed.test.ts` does.
 *
 * - red-first: after one move; after two moves; when the file's body is also rewritten in the move.
 * - characterization: a plan written as `done`, with no end commit, still answers `workflow run never opened: <ref>`
 *   (`workflow-tree-closed.test.ts`, the `old-1-plan` case, is its pin); the unmoved run answers as before.
 *
 * Not covered here: a move and an end in one commit, and an open plan moved (`spec-017` §3.2): they need a fixture of
 * their own, which `green` may add beside this file without editing it.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { commitAll, git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { callTree, CLOSED_INSTANCE, treeValue, writeClosedRunProject, type ClosedRunCommits } from './helpers/closed-run-fixture';

type Json = Record<string, unknown>;
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;

const ORIGINAL = `docs/plans/${CLOSED_INSTANCE}.md`;

/** Move `from` to `to` in a commit of its own, optionally appending a line to the file in the same commit. */
function move(root: string, from: string, to: string, rewrite = false): void {
  mkdirSync(dirname(join(root, to)), { recursive: true });
  git(root, ['mv', from, to]);
  // a plan can only move to a path its type declares: the real configuration nests plans by scope
  const memoryYaml = join(root, '.wingfoil/memory.yaml');
  writeFileSync(memoryYaml, readFileSync(memoryYaml, 'utf-8').replace('docs/plans/{id}.md', 'docs/plans/{scope}/{id}.md'));
  if (rewrite) appendFileSync(join(root, to), '\nA paragraph added while the file moved, so the content differs from the original.\n');
  commitAll(root, `docs: move ${from} to ${to}`);
}

describe('task-390 AC 6 (bug-555; D6 (a)) — a closed run is found across a move of its plan', () => {
  let repo: string;
  let commits: ClosedRunCommits;
  let reference: Json;
  beforeEach(async () => {
    repo = makeTempGitRepo();
    commits = writeClosedRunProject(repo, { end: 'finalize' });
    reference = asJson(treeValue(await callTree(repo, { positional: CLOSED_INSTANCE })));
  });
  afterEach(() => removeTempDir(repo));

  it('characterization: before any move the run ends at the plan\'s finalize and is deduced at the record', () => {
    expect(reference['run']).toMatchObject({ open: false, endCommit: commits.end, deducedAt: commits.record });
  });

  it('red-first: after the plan is moved, the run gives the same end commit, deducedAt and tree', async () => {
    move(repo, ORIGINAL, 'docs/plans/archive/bug-ingest-1-plan.md');
    const moved = asJson(treeValue(await callTree(repo, { positional: CLOSED_INSTANCE })));
    expect(moved['run']).toEqual(reference['run']);
    expect(moved['tree']).toEqual(reference['tree']);
  });

  it('red-first: after two moves the answer is the same', async () => {
    move(repo, ORIGINAL, 'docs/plans/archive/bug-ingest-1-plan.md');
    move(repo, 'docs/plans/archive/bug-ingest-1-plan.md', 'docs/plans/done/bug-ingest-1-plan.md');
    const moved = asJson(treeValue(await callTree(repo, { positional: CLOSED_INSTANCE })));
    expect(moved['run']).toEqual(reference['run']);
    expect(moved['tree']).toEqual(reference['tree']);
  });

  it('red-first: when the file\'s body is also rewritten in the move, the answer is the same', async () => {
    move(repo, ORIGINAL, 'docs/plans/archive/bug-ingest-1-plan.md', true);
    const moved = asJson(treeValue(await callTree(repo, { positional: CLOSED_INSTANCE })));
    expect(moved['run']).toEqual(reference['run']);
    expect(moved['tree']).toEqual(reference['tree']);
  });
});
