/**
 * task-397 AC 1–3 (P4.21, `bug-424`; `spec-017` §3.1, §4.8, §7.12 "The workflow form", §10; `spec-008` §12; design D1
 * (a) as ruled at the design gate) — `workflow rekey` with two bare workflow names, driven in process through the
 * registered `CORE_MODULES` operation `workflow.workflowRekey`, on the fixture of `./helpers/rekey-fixture` (`life`:
 * `seed`, `close`; `release-line:rl-v1` adopted into `life.seed`) after the workflow `life` was renamed `course`:
 *
 * - AC 1: the record (subject, body, trailers, no file change), each refusal of §7.12 in its order with its code and
 *   exact message and nothing written, and the repeat that writes nothing;
 * - AC 2: after the record the instance is deduced against `course` — no `W_INSTANCE_WORKFLOW_UNKNOWN`, `next` prints
 *   `course`'s step — for an instance with no start marker (unknown at once) and for one `workflowStart` opened;
 * - AC 3: the earlier linkage, phase record and adoption read under the new name, scopes kept; a phase renamed as well
 *   leaves an orphan that a step `rekey` maps; two renames in a row; `remapped` may be `0` with a commit; the step form
 *   is untouched (its messages stay).
 *
 * Not asserted before the record on an instance opened with `workflowStart`: `task-396` removes the unknown-workflow
 * warning there (design, "Risks" 1).
 */
import { deduceWorkflowStateAtHead } from '../../src/core';
import { runAsDryRun } from '../../src/core/dry-run';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreResult } from '../../src/core/types';
import { UsageError } from '../../src/core/usage-error';
import { commitAll, git, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { asIdentity, asMorgan, buildRekeyRepo, call, commitWith, DEVELOPER, lifeYaml, ok, renameWorkflow } from './helpers/rekey-fixture';

const VALID = { from: 'life', to: 'course', reason: 'workflow renamed' } as const;
const SUBJECT = 'workflow: rekey life-1-plan life course';

interface RekeyView {
  readonly instance: { readonly id: string; readonly workflow: string };
  readonly from: string;
  readonly to: string;
  readonly remapped: number;
  readonly commit: string | null;
  readonly next: { readonly key: string } | null;
}

interface NextView {
  readonly next: { readonly key: string } | null;
}

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();
const count = (root: string): number => Number(git(root, ['rev-list', '--count', 'HEAD']).trim());
const rekey = (root: string, ref: string | undefined, options: Record<string, unknown>, flags?: Record<string, boolean>): Promise<CoreResult<unknown>> =>
  call('workflowRekey', root, ref, options, flags);

/** The deduction at `HEAD`: the open instances' (id, workflow) pairs and the diagnostic codes. */
function deduced(root: string): { instances: { id: string; workflow: string }[]; codes: string[] } {
  const state = deduceWorkflowStateAtHead(root);
  return { instances: state.instances.map((entry) => ({ id: entry.instance.id, workflow: entry.instance.workflow })), codes: state.diagnostics.map((d) => d.code) };
}

async function expectRefusal(root: string, run: () => Promise<CoreResult<unknown>>, code: string, message: string): Promise<void> {
  const unchanged = snapshotPersistence(root);
  const result = await run();
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe(code);
  expect(result.error.message).toBe(message);
  expect(exitCodeForResult(result)).toBe(1);
  assertPersistenceUnchanged(root, unchanged);
}

/** The instance with no start marker, then `life` renamed `course`: the instance's workflow is unknown at once. */
const renamedLegacy = async (): Promise<string> => {
  const root = await buildRekeyRepo({ rename: false, legacy: true });
  renameWorkflow(root, 'course');
  return root;
};

describe('task-397 AC 1 — the record of the workflow form (red-first)', () => {
  let root: string;
  beforeEach(async () => {
    root = await renamedLegacy();
  });
  afterEach(() => removeTempDir(root));

  it('premise (characterization): the renamed workflow leaves the plan unknown, no instance, and `next` refuses it', async () => {
    expect(deduced(root)).toMatchObject({ instances: [], codes: expect.arrayContaining(['W_INSTANCE_WORKFLOW_UNKNOWN']) });
    const next = await call('workflowNext', root, 'life-1-plan');
    expect(next.ok).toBe(false);
  });

  it('one empty commit: the subject, Approver and Reason, the trailers before WingFoil-Version; exit 0', async () => {
    const before = count(root);
    const result = await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID }));
    const value = ok<RekeyView>(result);
    expect(exitCodeForResult(result)).toBe(0);
    expect(count(root)).toBe(before + 1);
    expect(git(root, ['show', '--stat', '--format=', 'HEAD']).trim()).toBe('');
    expect(git(root, ['log', '-1', '--format=%an <%ae>']).trim()).toBe('Morgan <morgan@example.invalid>');
    const message = git(root, ['log', '-1', '--format=%B']).trim();
    const prefix =
      `${SUBJECT}\n\n` +
      'Approver: Morgan <morgan@example.invalid> (approver)\nReason: workflow renamed\n\n' +
      'WingFoil-Instance: life-1-plan\nWingFoil-Rekey-From: life\nWingFoil-Rekey-To: course\nWingFoil-Version: ';
    expect(message.startsWith(prefix)).toBe(true);
    expect(message.slice(prefix.length)).toMatch(/^[^\n]+$/);
    expect(value).toMatchObject({ from: 'life', to: 'course', commit: head(root) });
  });

  it('a repeat writes nothing: ok, commit null, remapped 0, exit 0', async () => {
    ok(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    const before = count(root);
    const unchanged = snapshotPersistence(root);
    const result = await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID }));
    const value = ok<RekeyView>(result);
    expect(exitCodeForResult(result)).toBe(0);
    expect(value).toMatchObject({ from: 'life', to: 'course', remapped: 0, commit: null });
    expect(count(root)).toBe(before);
    assertPersistenceUnchanged(root, unchanged);
  });

  it('--dry-run: the same commit is previewed and nothing is written', async () => {
    const unchanged = snapshotPersistence(root);
    const result = await asMorgan(() => runAsDryRun(() => rekey(root, 'life-1-plan', { ...VALID })));
    ok(result);
    expect(exitCodeForResult(result)).toBe(0);
    assertPersistenceUnchanged(root, unchanged);
  });
});

describe('task-397 AC 2 — after the record the instance follows the renamed workflow (red-first)', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) removeTempDir(root);
  });

  it('an instance with no start marker: one instance of course, no W_INSTANCE_WORKFLOW_UNKNOWN, next is course.close', async () => {
    const root = await renamedLegacy();
    roots.push(root);
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    expect(value.instance).toMatchObject({ id: 'life-1-plan', workflow: 'course' });
    expect(value.next?.key).toMatch(/^course\.close(@|$)/);
    expect(deduced(root).instances).toEqual([{ id: 'life-1-plan', workflow: 'course' }]);
    expect(deduced(root).codes).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
    expect(ok<NextView>(await call('workflowNext', root, 'life-1-plan')).next?.key).toMatch(/^course\.close(@|$)/);
    expect(ok<NextView>(await call('workflowNext', root, 'course')).next?.key).toMatch(/^course\.close(@|$)/);
  });

  it('an instance workflowStart opened (task-396 keeps its start configuration): after the record it is course, next is course.close', async () => {
    const root = await buildRekeyRepo({ rename: false });
    roots.push(root);
    renameWorkflow(root, 'course');
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    expect(value.instance).toMatchObject({ id: 'life-1-plan', workflow: 'course' });
    expect(deduced(root).instances).toEqual([{ id: 'life-1-plan', workflow: 'course' }]);
    expect(deduced(root).codes).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
    expect(ok<NextView>(await call('workflowNext', root, 'life-1-plan')).next?.key).toMatch(/^course\.close(@|$)/);
  });

  it('a plan whose document was amended to the new name is not affected: still one instance of course', async () => {
    const root = await renamedLegacy();
    roots.push(root);
    const path = 'docs/plans/life/life-1-plan.md';
    writeFixtureFile(root, path, git(root, ['show', `HEAD:${path}`]).replace('workflow: life', 'workflow: course'));
    commitAll(root, 'amend the plan to course');
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    expect(value.instance).toMatchObject({ id: 'life-1-plan', workflow: 'course' });
    expect(deduced(root).instances).toEqual([{ id: 'life-1-plan', workflow: 'course' }]);
  });

  it('two renames in a row (life → course → class): the instance is class, next is class.close', async () => {
    const root = await renamedLegacy();
    roots.push(root);
    ok(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    git(root, ['mv', '.wingfoil/workflows/custom/course.yaml', '.wingfoil/workflows/custom/class.yaml']);
    writeFixtureFile(root, '.wingfoil/workflows/custom/class.yaml', lifeYaml('seed').replace('name: life\n', 'name: class\n'));
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/class.yaml\n');
    commitAll(root, 'rename workflow course to class');
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { from: 'course', to: 'class', reason: 'renamed again' })));
    expect(value).toMatchObject({ from: 'course', to: 'class', remapped: 1 });
    expect(value.instance.workflow).toBe('class');
    expect(value.next?.key).toMatch(/^class\.close(@|$)/);
  });

  it('a rename back (life → course → life): the instance is life again', async () => {
    const root = await renamedLegacy();
    roots.push(root);
    ok(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    git(root, ['rm', '--quiet', '.wingfoil/workflows/custom/course.yaml']);
    writeFixtureFile(root, '.wingfoil/workflows/custom/life.yaml', lifeYaml('seed'));
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/life.yaml\n');
    commitAll(root, 'rename workflow course back to life');
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { from: 'course', to: 'life', reason: 'renamed back' })));
    expect(value.instance.workflow).toBe('life');
    expect(value.next?.key).toMatch(/^life\.close(@|$)/);
    expect(deduced(root).codes).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
  });

  it('a run with no record yet: ok with a commit, remapped 0', async () => {
    const root = await buildRekeyRepo({ rename: false, legacy: true });
    roots.push(root);
    // A second plan, no adoption, no record: nothing names `life.<phase>` for it.
    writeFixtureFile(root, 'docs/plans/life/life-2-plan.md', '---\nid: life-2-plan\ntype: plan\ntitle: life-2-plan\nstatus: active\nworkflow: life\nphase: "2"\nelement: ""\nparent: ""\n---\n\n## Steps\n');
    commitAll(root, 'wf(plan): add life-2-plan');
    renameWorkflow(root, 'course');
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-2-plan', { ...VALID })));
    expect(value).toMatchObject({ from: 'life', to: 'course', remapped: 0 });
    expect(value.commit).toBe(head(root));
    expect(value.instance.workflow).toBe('course');
  });
});

describe('task-397 AC 3 — the earlier records are remapped across the rename (red-first)', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) removeTempDir(root);
  });

  it('remapped counts an adoption, a phase record and a linkage that named life.seed → 3, and all read as course.seed', async () => {
    const root = await buildRekeyRepo({
      rename: false,
      legacy: true,
      beforeRename: (repo) => {
        commitWith(repo, 'workflow: finalize life-1-plan life.seed', { 'WingFoil-Phase': 'life.seed completed', 'WingFoil-Instance': 'life-1-plan' });
        writeFixtureFile(repo, 'docs/rl/rl-v2.md', '---\nid: "rl-v2"\ntype: release-line\ntitle: "rl-v2"\nstatus: draft\n---\n\n## Body\n');
        commitWith(repo, 'wf(release-line): add rl-v2', { 'WingFoil-Instance': 'life-1-plan', 'WingFoil-Step': 'life.seed' });
      },
    });
    roots.push(root);
    renameWorkflow(root, 'course');
    const value = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    expect(value.remapped).toBe(3);
    // Complete under the new name: the instance is on `close`, and no record is an orphan.
    expect(value.next?.key).toMatch(/^course\.close(@|$)/);
    expect(deduceWorkflowStateAtHead(root).diagnostics.filter((d) => d.code === 'W_PROVENANCE_ORPHAN')).toEqual([]);
  });

  it('a phase renamed as well: the record leaves an orphan course.seed, and a step rekey maps it to course.seed-line', async () => {
    const root = await buildRekeyRepo({ rename: false, legacy: true });
    roots.push(root);
    git(root, ['rm', '--quiet', '.wingfoil/workflows/custom/life.yaml']);
    writeFixtureFile(root, '.wingfoil/workflows/custom/course.yaml', lifeYaml('seed-line').replace('name: life\n', 'name: course\n'));
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/course.yaml\n');
    commitAll(root, 'rename workflow life to course and its phase seed to seed-line');

    ok(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    const orphans = deduceWorkflowStateAtHead(root).diagnostics.filter((d) => d.code === 'W_PROVENANCE_ORPHAN');
    expect(orphans.map((d) => d.message).join('\n')).toContain('course.seed');

    const step = ok<RekeyView>(await asMorgan(() => rekey(root, 'life-1-plan', { from: 'course.seed', to: 'course.seed-line', reason: 'phase renamed' })));
    expect(step).toMatchObject({ from: 'course.seed', to: 'course.seed-line', remapped: 1 });
    expect(deduceWorkflowStateAtHead(root).diagnostics.filter((d) => d.code === 'W_PROVENANCE_ORPHAN')).toEqual([]);
    expect(step.next?.key).toMatch(/^course\.close(@|$)/);
  });
});

describe('task-397 AC 1 — the refusals of the workflow form, in order, nothing written (red-first)', () => {
  let root: string;
  beforeEach(async () => {
    root = await renamedLegacy();
  });
  afterEach(() => removeTempDir(root));

  it('<ref> selects nothing: NOT_FOUND "unknown workflow: <ref>"', async () => {
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'nope', { ...VALID })), 'NOT_FOUND', 'unknown workflow: nope');
  });

  it('a workflow name does not select the unknown plan: NOT_FOUND', async () => {
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'course', { ...VALID })), 'NOT_FOUND', 'unknown workflow: course');
  });

  it('<from> still loaded at HEAD: CONFLICT "cannot rekey <from>: it is still declared"', async () => {
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { ...VALID, from: 'course', to: 'life' })), 'CONFLICT', 'cannot rekey course: it is still declared');
  });

  it('<to> not loaded at HEAD: NOT_FOUND "unknown workflow: <to>"', async () => {
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { ...VALID, to: 'nope' })), 'NOT_FOUND', 'unknown workflow: nope');
  });

  it('<from> still declared comes before <to> unknown', async () => {
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { ...VALID, from: 'course', to: 'nope' })), 'CONFLICT', 'cannot rekey course: it is still declared');
  });

  it('<from> is the instance\'s workflow and <to> is not startable: CONFLICT "cannot rekey <from>: <to> is not startable"', async () => {
    writeFixtureFile(root, '.wingfoil/workflows/custom/helper.yaml', 'name: helper\nincludable: true\nphases:\n  - name: only\n    role: developer\n');
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/course.yaml\n  - workflows/custom/helper.yaml\n');
    commitAll(root, 'add a workflow that is not startable');
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { ...VALID, to: 'helper' })), 'CONFLICT', 'cannot rekey life: helper is not startable');
  });

  it('<from> is another workflow and the instance\'s own is not loaded: NOT_FOUND "workflow is not open: <ref>"', async () => {
    writeFixtureFile(root, '.wingfoil/workflows/custom/other.yaml', 'name: other\nstartable: true\nphases:\n  - name: only\n    role: developer\n');
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/course.yaml\n  - workflows/custom/other.yaml\n');
    commitAll(root, 'add a startable workflow');
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { ...VALID, from: 'gone', to: 'other' })), 'NOT_FOUND', 'workflow is not open: life-1-plan');
  });

  it('<from> is another workflow and <to> is neither the instance\'s nor one it includes: CONFLICT "<to> is not <workflow> or a workflow it includes"', async () => {
    // First move the instance to `course`, so its own workflow is loaded.
    ok(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    writeFixtureFile(root, '.wingfoil/workflows/custom/other.yaml', 'name: other\nstartable: true\nphases:\n  - name: only\n    role: developer\n');
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/course.yaml\n  - workflows/custom/other.yaml\n');
    commitAll(root, 'add a startable workflow');
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { from: 'gone', to: 'other', reason: 'x' })), 'CONFLICT', 'other is not course or a workflow it includes');
  });

  it('<from> neither the instance\'s workflow nor named by a record: CONFLICT "no record of <instance> names <from>"', async () => {
    ok(await asMorgan(() => rekey(root, 'life-1-plan', { ...VALID })));
    await expectRefusal(root, () => asMorgan(() => rekey(root, 'life-1-plan', { from: 'gone', to: 'course', reason: 'x' })), 'CONFLICT', 'no record of life-1-plan names gone');
  });

  it('no approver authority: VALIDATION "user not authorized to rekey", before the instance', async () => {
    // A team member without the approver role: the git identity passes (spec-017 §7.12 order), authority refuses.
    await expectRefusal(root, () => asIdentity(DEVELOPER, () => rekey(root, 'nope', { ...VALID })), 'VALIDATION', 'user not authorized to rekey');
  });
});

describe('task-397 AC 3 — the step form is unchanged (characterization)', () => {
  let root: string;
  beforeAll(async () => {
    root = await buildRekeyRepo();
  });
  afterAll(() => removeTempDir(root));

  it.each<[string, string, Record<string, unknown>]>([
    ['--from a bare name with --to a step key', 'invalid flag value: --from must be <workflow>.<phase>', { from: 'seed', to: 'life.seed-line', reason: 'x' }],
    ['--from a step key with --to a bare name', 'invalid flag value: --to must be <workflow>.<phase>', { from: 'life.seed', to: 'life', reason: 'x' }],
    ['--from with an @<scope> suffix', 'invalid flag value: --from must be <workflow>.<phase>', { from: 'life.seed@task:task-1', to: 'life.seed-line', reason: 'x' }],
  ])('%s → "%s", exit 2, nothing written', async (_label, message, options) => {
    const unchanged = snapshotPersistence(root);
    await asMorgan(async () => {
      await expect(rekey(root, 'life-1-plan', options)).rejects.toThrow(UsageError);
      await expect(rekey(root, 'life-1-plan', options)).rejects.toThrow(message);
    });
    assertPersistenceUnchanged(root, unchanged);
  });
});
