/**
 * task-383 AC 3 (red-first, `bug-485`; `spec-017` §7.13 "A preview" as amended at the design gate, §8 `TreeResult`,
 * §10) — `wingfoil workflow tree <name> --preview` returns what a start would deduce: the tree, the adoptions it would
 * need with their candidates, and the frontier, committing nothing.
 *
 * Through the registered `CORE_MODULES` operation `workflow.workflowTree` (`./helpers/closed-run-fixture.ts`'s
 * lookup: until it is registered each case fails at runtime with `workflow.workflowTree is not registered`), on the
 * held fixture (`./helpers/held-ungated-fixture.ts`) with `start: false` (no instance plan committed) and, for the
 * adoptions, `creatingPhase` (`seed-release-line`, `memory.add(type: release-line)`); the refusals also on
 * `writeRefProject` (`./helpers/ref-not-open-fixture.ts`).
 *
 * The adoptions and the phase's missing evidence are the code build's own answers on the started copy of the same
 * project (`node dist/cli.js workflow adopt sw-life-cycle-1-plan --plan --format json`, `workflow status --format
 * json`); the refusal texts are `workflow start … --dry-run`'s on the same projects; the plan ids are those `workflow
 * start sw-life-cycle --dry-run` derives (`spec-017` §7.1). All recorded in the task's red notes. The CLI bytes and
 * the identity case are `test/cli/workflow-tree.integration.test.ts`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { exitCodeForThrow } from '../../src/core/exit-code';
import { UsageError } from '../../src/core/usage-error';
import { git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { callTree, treeValue } from './helpers/closed-run-fixture';
import { HELD_FRONTIER, HELD_INSTANCE, HELD_TREE, writeHeldUngatedProject } from './helpers/held-ungated-fixture';
import { writeRefProject } from './helpers/ref-not-open-fixture';

const FEATURES = join(__dirname, '..', '..', 'docs', '02_requirements', '02_bdd', 'features', 'p4-workflow');
const P4_5 = readFileSync(join(FEATURES, 'P4.5-workflow-status.feature'), 'utf-8');

type Json = Record<string, unknown>;
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;

const PREVIEW = { preview: true } as const;

/** The three git reads a "commits nothing" check compares (design AC 3), besides the persistence snapshot. */
function gitState(root: string): string[] {
  return [
    git(root, ['rev-parse', 'HEAD']),
    git(root, ['status', '--porcelain=v1', '--untracked-files=all']),
    git(root, ['for-each-ref']),
  ];
}

describe('task-383 BDD — P4.5 "Preview what a start would deduce, writing nothing"', () => {
  it('the feature file carries the scenario', () => {
    expect(P4_5.split('\n')).toContain('  Scenario: Preview what a start would deduce, writing nothing');
  });
});

describe('task-383 AC 3 (bug-485) — workflow tree <name> --preview on a project with no instance started', () => {
  let repo: string;
  let value: Json;
  let before: ReturnType<typeof snapshotPersistence>;
  let gitBefore: string[];
  beforeAll(async () => {
    repo = makeTempGitRepo();
    writeHeldUngatedProject(repo, { start: false });
    before = snapshotPersistence(repo);
    gitBefore = gitState(repo);
    value = asJson(treeValue(await callTree(repo, { positional: 'sw-life-cycle', flags: PREVIEW })));
  });
  afterAll(() => removeTempDir(repo));

  it('Preview what a start would deduce, writing nothing — the tree a start would deduce, its frontier, and HEAD, the working tree and every ref unchanged', () => {
    expect(value['tree']).toEqual(HELD_TREE);
    expect((value['frontier'] as { key: string }[]).map((step) => step.key)).toEqual(HELD_FRONTIER);
    assertPersistenceUnchanged(repo, before, 'workflow tree --preview');
    expect(gitState(repo)).toEqual(gitBefore);
    expect(existsSync(join(repo, 'docs', 'plans'))).toBe(false);
  });

  it('preview true; run: open, no plan status, no start commit, no end commit, deduced at HEAD', () => {
    expect(value['preview']).toBe(true);
    const run = value['run'] as Json;
    expect({ ...run, instance: undefined }).toEqual({
      instance: undefined,
      open: true,
      planStatus: null,
      startCommit: null,
      endCommit: null,
      deducedAt: git(repo, ['rev-parse', 'HEAD']).trim(),
    });
  });

  it('run.instance: the plan id spec-017 §7.1 derives, an empty start commit (D6), the active instance, plan draft', () => {
    const instance = (value['run'] as Json)['instance'] as Json;
    expect(instance['id']).toBe(HELD_INSTANCE);
    expect(instance['workflow']).toBe('sw-life-cycle');
    expect(instance['startCommit']).toBe('');
    expect(instance['active']).toBe(true);
    expect(instance['planStatus']).toBe('draft');
  });

  it('no adoption is needed: no frontier step is blocked on a creation', () => {
    expect(value['adoptions']).toEqual([]);
  });
});

describe('task-383 AC 3 (bug-485) — the adoptions a start would need, with their candidates', () => {
  let repo: string;
  let value: Json;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    writeHeldUngatedProject(repo, { start: false, creatingPhase: true });
    const before = snapshotPersistence(repo);
    value = asJson(treeValue(await callTree(repo, { positional: 'sw-life-cycle', flags: PREVIEW })));
    assertPersistenceUnchanged(repo, before, 'workflow tree --preview (creating phase)');
  });
  afterAll(() => removeTempDir(repo));

  it('adoptions: seed-release-line\'s step, its type and its two candidates, as workflow adopt --plan lists them', () => {
    expect(value['adoptions']).toEqual([
      {
        step: 'sw-life-cycle.seed-release-line',
        type: 'release-line',
        candidates: [
          { type: 'release-line', id: 'rl-1', status: 'active' },
          { type: 'release-line', id: 'rl-2', status: 'planning' },
        ],
      },
    ]);
  });

  it('the tree: seed-release-line is the current phase, its record missing', () => {
    const node = (value['tree'] as { phases: Json[] }).phases[2]!;
    expect(node['phase']).toBe('seed-release-line');
    expect(node['state']).toBe('current');
    expect((node['evidence'] as Json)['missing']).toEqual(['record']);
  });
});

describe('task-383 AC 3 (bug-485) — a preview beside an open instance of the same workflow', () => {
  let repo: string;
  let value: Json;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    writeHeldUngatedProject(repo);
    value = asJson(treeValue(await callTree(repo, { positional: 'sw-life-cycle', flags: PREVIEW })));
  });
  afterAll(() => removeTempDir(repo));

  it('the preview\'s id is the next free one (sw-life-cycle-1-2-plan), it is the active instance, and the frontier is its own, not the open sw-life-cycle-1-plan\'s', () => {
    const instance = (value['run'] as Json)['instance'] as Json;
    expect(instance['id']).toBe('sw-life-cycle-1-2-plan');
    expect(instance['active']).toBe(true);
    const frontier = value['frontier'] as { instance: string }[];
    expect(frontier.length).toBeGreaterThan(0);
    expect([...new Set(frontier.map((step) => step.instance))]).toEqual(['sw-life-cycle-1-2-plan']);
  });
});

describe('task-383 AC 3 — the preview\'s refusals: start\'s, at HEAD (spec-017 §7.13, §10)', () => {
  it('an open instance id is no workflow name under --preview: NOT_FOUND "unknown workflow: sw-life-cycle-1-plan"', async () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo);
      const result = await callTree(repo, { positional: HELD_INSTANCE, flags: PREVIEW });
      expect(result).toEqual({ ok: false, error: expect.objectContaining({ code: 'NOT_FOUND', message: `unknown workflow: ${HELD_INSTANCE}` }) });
    } finally {
      removeTempDir(repo);
    }
  });

  it('a sub workflow: VALIDATION "cannot start a sub workflow directly: sprint"', async () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo, { start: false });
      const result = await callTree(repo, { positional: 'sprint', flags: PREVIEW });
      expect(result).toEqual({ ok: false, error: expect.objectContaining({ code: 'VALIDATION', message: 'cannot start a sub workflow directly: sprint' }) });
    } finally {
      removeTempDir(repo);
    }
  });

  describe('a workflow that declares an element (release-cycle, element: release)', () => {
    let repo: string;
    beforeAll(() => {
      repo = makeTempGitRepo();
      writeRefProject(repo);
    });
    afterAll(() => removeTempDir(repo));

    it('with no --element: VALIDATION "workflow \'release-cycle\' needs a release element: give --element release:<id>"', async () => {
      const result = await callTree(repo, { positional: 'release-cycle', flags: PREVIEW });
      expect(result).toEqual({
        ok: false,
        error: expect.objectContaining({ code: 'VALIDATION', message: "workflow 'release-cycle' needs a release element: give --element release:<id>" }),
      });
    });

    it('with --element release:minor-1: accepted, the instance bound to minor-1 at its HEAD status, nothing written', async () => {
      const before = snapshotPersistence(repo);
      const value = asJson(treeValue(await callTree(repo, { positional: 'release-cycle', flags: PREVIEW, options: { element: 'release:minor-1' } })));
      expect(value['preview']).toBe(true);
      expect(((value['run'] as Json)['instance'] as Json)['element']).toEqual({ type: 'release', id: 'minor-1', status: 'released' });
      assertPersistenceUnchanged(repo, before, 'workflow tree release-cycle --preview --element');
    });
  });
});

describe('task-383 AC 3 — --element without --preview is a usage error (exit 2) before any read (spec-008 §12)', () => {
  it('throws UsageError "invalid flag combination: --element needs --preview", nothing written', async () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo);
      const before = snapshotPersistence(repo);
      let thrown: unknown;
      try {
        await callTree(repo, { positional: HELD_INSTANCE, options: { element: 'release-line:rl-1' } });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(UsageError);
      expect((thrown as Error).message).toBe('invalid flag combination: --element needs --preview');
      expect(exitCodeForThrow(thrown).exitCode).toBe(2);
      assertPersistenceUnchanged(repo, before, '--element without --preview');
    } finally {
      removeTempDir(repo);
    }
  });
});
