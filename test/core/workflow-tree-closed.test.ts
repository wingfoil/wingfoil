/**
 * task-383 AC 1 (red-first, `bug-485`; `spec-017` §7.13 "A closed run", §8 `TreeResult` / `RunTree` / `PhaseNode` /
 * `PhaseEvidence`, §10) — `wingfoil workflow tree <closed instance plan id>` returns the closed run: its workflow,
 * its element, its start and end commits, and each phase with its state, its record commit and its created elements,
 * deduced at the end commit's FIRST PARENT, not at `HEAD`.
 *
 * Through the registered `CORE_MODULES` operation `workflow.workflowTree` (looked up with `enumerateOperations`,
 * `./helpers/closed-run-fixture.ts`), so until it is registered every case fails at runtime with
 * `workflow.workflowTree is not registered` (no TS2305). Fixtures: `writeClosedRunProject` (a self-creating
 * `bug-ingest` run, ended by `finalize` or by `deprecate`, the bug moved to `closed` after the end) and
 * `writeRefProject` (`./helpers/ref-not-open-fixture.ts`) for the four `<ref>` refusals.
 *
 * The values are the code build's own answers on the same project at the end commit's first parent (`node
 * dist/cli.js workflow status --format json` after `git checkout <commit>`), recorded in the task's red notes.
 * The CLI bytes are `test/cli/workflow-tree.integration.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { callTree, CLOSED_BUG, CLOSED_INSTANCE, treeValue, writeClosedRunProject, type ClosedRunCommits } from './helpers/closed-run-fixture';
import { writeRefProject } from './helpers/ref-not-open-fixture';

const FEATURES = join(__dirname, '..', '..', 'docs', '02_requirements', '02_bdd', 'features', 'p4-workflow');
const P4_5 = readFileSync(join(FEATURES, 'P4.5-workflow-status.feature'), 'utf-8');

const TREE_KEYS = ['baseline', 'run', 'preview', 'tree', 'frontier', 'adoptions', 'diagnostics'];

const bug = (status: string): { type: string; id: string; status: string } => ({ type: 'bug', id: CLOSED_BUG, status });

type Json = Record<string, unknown>;
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;

/** Every `status` an object of type `bug` carries anywhere in the payload. */
function bugStatuses(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) bugStatuses(item, into);
  } else if (typeof value === 'object' && value !== null) {
    const record = value as Json;
    if (record['type'] === 'bug' && typeof record['status'] === 'string') into.push(record['status']);
    for (const child of Object.values(record)) bugStatuses(child, into);
  }
  return into;
}

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();

describe('task-383 BDD — P4.5 "Read a closed run at its end"', () => {
  it('the feature file carries the scenario', () => {
    expect(P4_5.split('\n')).toContain('  Scenario: Read a closed run at its end');
  });
});

describe('task-383 AC 1 (bug-485) — workflow tree <closed instance plan id>: the run deduced at its end commit\'s first parent', () => {
  let repo: string;
  let commits: ClosedRunCommits;
  let value: Json;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    commits = writeClosedRunProject(repo, { end: 'finalize' });
    value = asJson(treeValue(await callTree(repo, { positional: CLOSED_INSTANCE })));
  });
  afterAll(() => removeTempDir(repo));

  it('Read a closed run at its end — the TreeResult keys in spec-017 §8 order, baseline HEAD, preview false, no frontier, no adoption, no diagnostic', () => {
    expect(Object.keys(value)).toEqual(TREE_KEYS);
    expect(value['baseline']).toEqual({ rev: 'HEAD', commit: head(repo) });
    expect(value['preview']).toBe(false);
    expect(value['frontier']).toEqual([]);
    expect(value['adoptions']).toEqual([]);
    expect(value['diagnostics']).toEqual([]);
  });

  it('run: the instance at the end commit\'s first parent, open false, plan done, start = the marked add, end = the plan\'s finalize, deducedAt = the end\'s first parent (the record)', () => {
    expect(git(repo, ['rev-parse', `${commits.end}^1`]).trim()).toBe(commits.record);
    expect(value['run']).toEqual({
      instance: {
        id: CLOSED_INSTANCE,
        workflow: 'bug-ingest',
        created: [bug('triaged')],
        planStatus: 'active',
        startCommit: commits.add,
        active: true,
        abandoned: false,
        element: bug('triaged'),
        context: null,
      },
      open: false,
      planStatus: 'done',
      startCommit: commits.add,
      endCommit: commits.end,
      deducedAt: commits.record,
    });
  });

  it('tree: the workflow, its scope, and each phase complete with its step, its evidence, its created element and its record commit', () => {
    expect(value['tree']).toEqual({
      workflow: 'bug-ingest',
      scope: { element: bug('triaged') },
      phases: [
        {
          phase: 'capture',
          state: 'complete',
          step: `bug-ingest.capture@bug:${CLOSED_BUG}`,
          evidence: {
            kinds: ['created'],
            missing: [],
            state: null,
            created: [bug('triaged')],
            produces: [{ pattern: 'docs/bugs/{id}.md', resolved: [`docs/bugs/${CLOSED_BUG}.md`], exists: true }],
            record: null,
          },
        },
        {
          phase: 'triage',
          state: 'complete',
          step: `bug-ingest.triage@bug:${CLOSED_BUG}`,
          // D3 (b): no re-entry names the bug, so the commit is the newest bracketed transition of the walk into
          // its status — the approve `[open → triaged]`.
          evidence: { kinds: ['state'], missing: [], state: { element: bug('triaged'), commit: commits.approve }, created: [], produces: [], record: null },
        },
        {
          phase: 'close-out',
          state: 'complete',
          step: `bug-ingest.close-out@bug:${CLOSED_BUG}`,
          evidence: { kinds: ['record'], missing: [], state: null, created: [], produces: [], record: commits.record },
        },
      ],
    });
  });

  it('every element status in the payload is the one at deducedAt (triaged), none the one at HEAD (closed)', () => {
    const statuses = bugStatuses(value);
    expect(statuses.length).toBeGreaterThan(0);
    expect([...new Set(statuses)]).toEqual(['triaged']);
  });

  it('reads only: HEAD, the working tree and every ref are unchanged', async () => {
    const before = snapshotPersistence(repo);
    await callTree(repo, { positional: CLOSED_INSTANCE });
    assertPersistenceUnchanged(repo, before, 'workflow tree (closed run)');
  });
});

describe('task-383 AC 1 (bug-485) — a run ended by memory deprecate is read at the state the deprecate abandoned', () => {
  let repo: string;
  let commits: ClosedRunCommits;
  let value: Json;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    commits = writeClosedRunProject(repo, { end: 'deprecate' });
    value = asJson(treeValue(await callTree(repo, { positional: CLOSED_INSTANCE })));
  });
  afterAll(() => removeTempDir(repo));

  it('run: plan deprecated, end = the deprecate, deducedAt = the bug\'s submit', () => {
    const run = value['run'] as Json;
    expect(run['open']).toBe(false);
    expect(run['planStatus']).toBe('deprecated');
    expect(run['startCommit']).toBe(commits.add);
    expect(run['endCommit']).toBe(commits.end);
    expect(run['deducedAt']).toBe(commits.bugSubmit);
  });

  it('every element status is open; capture complete, triage current with state missing, close-out pending with no key but phase and state', () => {
    expect([...new Set(bugStatuses(value))]).toEqual(['open']);
    const phases = (value['tree'] as { phases: Json[] }).phases;
    expect(phases.map((node) => [node['phase'], node['state']])).toEqual([
      ['capture', 'complete'],
      ['triage', 'current'],
      ['close-out', 'pending'],
    ]);
    expect((phases[1]!['evidence'] as Json)['missing']).toEqual(['state']);
    expect(phases[2]).toEqual({ phase: 'close-out', state: 'pending' });
    expect(value['frontier']).toEqual([]);
    expect(value['adoptions']).toEqual([]);
  });
});

describe('task-383 AC 1 — the <ref> refusals of workflow tree (spec-017 §7.13, §10), each NOT_FOUND, nothing written', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeRefProject(repo);
  });
  afterAll(() => removeTempDir(repo));

  it.each([
    ['an instance plan written done, with no end commit', 'old-1-plan', 'workflow run never opened: old-1-plan'],
    ['a phase plan\'s id', 'phase-1-plan', 'phase-1-plan is a phase plan of release-cycle.ship, not a workflow run'],
    ['a name that is neither a workflow nor a plan', 'ghost', 'unknown workflow: ghost'],
  ])('%s: %s → "%s"', async (_label, ref, message) => {
    const before = snapshotPersistence(repo);
    const result = await callTree(repo, { positional: ref });
    expect(result).toEqual({ ok: false, error: expect.objectContaining({ code: 'NOT_FOUND', message }) });
    assertPersistenceUnchanged(repo, before, `workflow tree ${ref}`);
  });

  it('a loaded workflow with no open instance: "workflow is not open: release-cycle", with the --preview hint', async () => {
    const result = await callTree(repo, { positional: 'release-cycle' });
    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({
        code: 'NOT_FOUND',
        message: 'workflow is not open: release-cycle',
        hint: 'wingfoil workflow tree release-cycle --preview shows what a start would deduce',
      }),
    });
  });
});
