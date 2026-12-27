/**
 * task-402 AC 3 and AC 6 (`dl-224` (a), D5 (a); `spec-017` §3.2, §7.4, §7.8, §7.13, §10 as amended at the design gate,
 * and the approver's additions of the gate) — a run in a side state is a PARKED run: not an instance, not open.
 *
 * - red-first: every command that takes a run's `<ref>` refuses a parked run, `NOT_FOUND`, `workflow is parked: <id>`,
 *   with the hint `resume it with: wingfoil memory resume <id> --reason "<why>"`, nothing written: `next`, `end`,
 *   `status <ref>`, `finalize`, `adopt`, `rekey`, `tree`, and `memory add --workflow`.
 * - red-first: `workflow status` prints `parked workflows: <n>` and one line per plan (`  <id> (<workflow>) — <side>`),
 *   the JSON has a sorted `parked` array of `{ id, workflow, status }`, empty when nothing is parked; with no open run it
 *   prints `no open workflows` first; with a `<ref>` it leaves the parked runs out.
 * - red-first: `workflow end` closes `active → done` after the `memory resume`; `workflow tree` reads the run again as open
 *   after the resume, as closed after the end, and, for a run deprecated while parked, ends it at the `memory deprecate`.
 * - red-first: a phase plan (`parent` set) in a side state is in no list and no refusal.
 * - red-first: `workflow remove` refuses while a parked run of the workflow exists.
 *
 * Through the registered `CORE_MODULES` operations, on the fixture of `./helpers/parked-run-fixture.ts`.
 */
import { enumerateOperations, CORE_MODULES } from '../../src/core';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { callTree, treeValue } from './helpers/closed-run-fixture';
import { PARKED_PATH, PARKED_RUN, call, memoryAt, ok, startActiveRun, statusOf, writeParkedProject, writeParkedRun } from './helpers/parked-run-fixture';

const HINT = `resume it with: wingfoil memory resume ${PARKED_RUN} --reason "<why>"`;
const parkedRefusal = (): unknown => ({
  ok: false,
  error: expect.objectContaining({ code: 'NOT_FOUND', message: `workflow is parked: ${PARKED_RUN}` }),
});

type Json = Record<string, unknown>;

function render(name: string, value: unknown): string {
  const found = enumerateOperations(CORE_MODULES).find((entry) => entry.module.name === 'workflow' && entry.operation.name === name);
  if (found?.operation.renderConsole === undefined) throw new Error(`${name} has no console renderer`);
  return found.operation.renderConsole(value as never);
}

describe('a parked run refuses every command that takes its <ref> (D5 (a), the gate\'s addition 1)', () => {
  let repo: string;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    await writeParkedRun(repo);
  });
  afterAll(() => removeTempDir(repo));

  it.each([
    ['workflowNext', {}],
    ['workflowEnd', {}],
    ['workflowStatus', {}],
    ['workflowFinalize', { options: { step: 'report-bug.triage' } }],
    ['workflowAdopt', { options: { step: 'report-bug.triage', reason: 'x' } }],
    ['workflowRekey', { options: { from: 'report-bug.triage', to: 'report-bug.review', reason: 'x' } }],
  ])('red-first: %s on the parked run answers "workflow is parked", with the resume hint, nothing written', async (name, extra) => {
    const unchanged = snapshotPersistence(repo);
    const result = await call(repo, 'workflow', name, { positional: PARKED_RUN, ...extra });
    expect(result).toEqual(parkedRefusal());
    // The hint is its own field of the error: JSON.stringify of the result would escape the quotes of the command.
    expect(result.ok ? undefined : result.error.hint).toBe(HINT);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red-first: `memory add --workflow <parked run>` is refused the same way, nothing written', async () => {
    const unchanged = snapshotPersistence(repo);
    const result = await call(repo, 'memory', 'memoryAdd', { options: { type: 'bug', title: 'b', workflow: PARKED_RUN } });
    expect(result).toEqual(parkedRefusal());
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red-first: `workflow tree <parked run>` is refused the same way, nothing written', async () => {
    const unchanged = snapshotPersistence(repo);
    expect(await callTree(repo, { positional: PARKED_RUN })).toEqual(parkedRefusal());
    assertPersistenceUnchanged(repo, unchanged);
  });
});

describe('workflow status lists parked runs apart (D5 (a), AC 3)', () => {
  let repo: string;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    await writeParkedRun(repo);
  });
  afterAll(() => removeTempDir(repo));

  it('red-first: the JSON has a `parked` array of { id, workflow, status } and the run is no open instance', async () => {
    const value = ok(await call(repo, 'workflow', 'workflowStatus'), 'workflow status') as Json;
    expect(value['parked']).toEqual([{ id: PARKED_RUN, workflow: 'report-bug', status: 'parked' }]);
    expect(JSON.stringify(value['instances'] ?? [])).not.toContain(PARKED_RUN);
  });

  it('red-first: the console prints `no open workflows`, then the heading `parked workflows: 1` and the run\'s line', async () => {
    const text = render('workflowStatus', ok(await call(repo, 'workflow', 'workflowStatus'), 'workflow status'));
    expect(text).toContain('no open workflows\n');
    expect(text).toContain(`parked workflows: 1\n  ${PARKED_RUN} (report-bug) — parked\n`);
    expect(text.indexOf('no open workflows')).toBeLessThan(text.indexOf('parked workflows: 1'));
  });

  it('red-first: with no run parked the JSON has an empty `parked` array and the console no heading', async () => {
    const clean = makeTempGitRepo();
    try {
      writeParkedProject(clean);
      await startActiveRun(clean);
      const value = ok(await call(clean, 'workflow', 'workflowStatus'), 'workflow status') as Json;
      expect(value['parked']).toEqual([]);
      expect(render('workflowStatus', value)).not.toContain('parked workflows');
    } finally {
      removeTempDir(clean);
    }
  });

  it('red-first: two parked runs are sorted by id', async () => {
    const two = makeTempGitRepo();
    try {
      await writeParkedRun(two);
      writeFixtureFile(two, 'docs/plans/report-bug/aaa-plan.md', `---\nid: "aaa-plan"\ntype: plan\ntitle: "aaa"\nstatus: parked\nworkflow: "report-bug"\nphase: "2"\nelement: ""\nparent: ""\n---\n\n## Steps\n`);
      commitAll(two, 'a second parked run');
      const value = ok(await call(two, 'workflow', 'workflowStatus'), 'workflow status') as Json;
      expect((value['parked'] as { id: string }[]).map((p) => p.id)).toEqual(['aaa-plan', PARKED_RUN]);
      expect(render('workflowStatus', value)).toContain('parked workflows: 2\n');
    } finally {
      removeTempDir(two);
    }
  });
});

describe('a phase plan in a side state is no parked run (the gate\'s addition 2, spec-017 §3.2)', () => {
  let repo: string;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    await writeParkedRun(repo);
    writeFixtureFile(repo, 'docs/plans/report-bug/phase-9-plan.md', `---\nid: "phase-9-plan"\ntype: plan\ntitle: "phase"\nstatus: parked\nworkflow: "report-bug"\nphase: "triage"\nelement: ""\nparent: "report-bug.triage"\n---\n\n## Steps\n`);
    commitAll(repo, 'a parked phase plan');
  });
  afterAll(() => removeTempDir(repo));

  it('red-first: it is in no list of `workflow status`', async () => {
    const value = ok(await call(repo, 'workflow', 'workflowStatus'), 'workflow status') as Json;
    expect((value['parked'] as { id: string }[]).map((p) => p.id)).toEqual([PARKED_RUN]);
  });

  it('red-first: it is in no refusal either: its id answers `unknown workflow`, as any phase plan', async () => {
    const result = await call(repo, 'workflow', 'workflowNext', { positional: 'phase-9-plan' });
    expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND', message: 'unknown workflow: phase-9-plan' } });
  });
});

describe('the parked run is resumed, ended, deprecated (AC 3, AC 6, the gate\'s addition 1)', () => {
  let repo: string;
  beforeEach(async () => {
    repo = makeTempGitRepo();
    await writeParkedRun(repo);
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: after `memory resume`, `workflow end` still closes `active → done`', async () => {
    ok(await memoryAt(repo, 'memoryResume', PARKED_RUN, 'the approver answered'), 'memory resume');
    expect(statusOf(repo, PARKED_PATH)).toBe('active');
    ok(await call(repo, 'workflow', 'workflowEnd', { positional: PARKED_RUN }), 'workflow end');
    expect(statusOf(repo, PARKED_PATH)).toBe('done');
    expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe(`wf(plan): finalize ${PARKED_RUN} [active → done]`);
  });

  it('red-first: `workflow tree` reads the run again as open after the `memory resume`', async () => {
    ok(await memoryAt(repo, 'memoryResume', PARKED_RUN, 'back'), 'memory resume');
    const run = (treeValue<Json>(await callTree(repo, { positional: PARKED_RUN })) as Json)['run'] as Json;
    expect(run['open']).toBe(true);
    expect(run['planStatus']).toBe('active');
    expect(run['endCommit'] ?? null).toBeNull();
  });

  it('red-first: `workflow tree` reads the run as closed after the `workflow end`, the end at the finalize and not at the park', async () => {
    ok(await memoryAt(repo, 'memoryResume', PARKED_RUN, 'back'), 'memory resume');
    ok(await call(repo, 'workflow', 'workflowEnd', { positional: PARKED_RUN }), 'workflow end');
    const end = git(repo, ['rev-parse', 'HEAD']).trim();
    const run = (treeValue<Json>(await callTree(repo, { positional: PARKED_RUN })) as Json)['run'] as Json;
    expect(run['open']).toBe(false);
    expect(run['planStatus']).toBe('done');
    expect(run['endCommit']).toBe(end);
  });

  it('red-first: a run deprecated while parked ends at the `memory deprecate`, not at the park, with commits made in between', async () => {
    const parkCommit = git(repo, ['rev-parse', 'HEAD']).trim();
    writeFixtureFile(repo, 'NOTES.md', 'a commit between the park and the deprecate\n');
    commitAll(repo, 'chore: between');
    ok(await memoryAt(repo, 'memoryDeprecate', PARKED_RUN, 'abandoned'), 'memory deprecate');
    const deprecate = git(repo, ['rev-parse', 'HEAD']).trim();
    const run = (treeValue<Json>(await callTree(repo, { positional: PARKED_RUN })) as Json)['run'] as Json;
    expect(run['open']).toBe(false);
    expect(run['planStatus']).toBe('deprecated');
    expect(run['endCommit']).toBe(deprecate);
    expect(run['endCommit']).not.toBe(parkCommit);
  });

  it('red-first: `workflow remove` refuses while a parked run of the workflow exists, nothing written', async () => {
    const unchanged = snapshotPersistence(repo);
    const result = await call(repo, 'workflow', 'workflowRemove', { positional: 'report-bug' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain(PARKED_RUN);
    assertPersistenceUnchanged(repo, unchanged);
  });
});

describe('a machine that declares a side state, no run parked (characterization)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeParkedProject(repo);
  });
  afterEach(() => removeTempDir(repo));

  it('`workflow end` on an active plan is unchanged: `active → done`', async () => {
    await startActiveRun(repo);
    ok(await call(repo, 'workflow', 'workflowEnd', { positional: PARKED_RUN }), 'workflow end');
    expect(statusOf(repo, PARKED_PATH)).toBe('done');
  });

  it('a workflow name as `<ref>` with no open run answers "workflow is not open"', async () => {
    expect(await call(repo, 'workflow', 'workflowStatus', { positional: 'report-bug' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'workflow is not open: report-bug' },
    });
  });
});
