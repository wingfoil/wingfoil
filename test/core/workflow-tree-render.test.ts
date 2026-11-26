/**
 * task-383 G2 (`bug-485`; `spec-017` §7.13, §8's `tree` console sentence; design item 6, ruling D9) — the pure console
 * renderer of `workflow tree`, on hand-built `TreeResult` values: the cases the CLI suite's fixtures do not reach (a
 * plain include's sub, a complete include and a complete iteration entry on one line, a vacuous and a skipped node, a
 * collection-entry scope, the three adoption sentences, the preview head), a plan that has an end commit but was no
 * instance before it, and the preview's usage error and refusals the red suites do not reach (task-383 G3).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { UsageError } from '../../src/core/usage-error';
import { NO_PLAN_TYPE_MESSAGE } from '../../src/core/workflow-start-end';
import { renderTreeConsole, workflowTreeAtHead, type TreeResult } from '../../src/core/workflow-tree';
import type { Instance, RunTree } from '../../src/workflow/deduce';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

import { writeHeldUngatedProject } from './helpers/held-ungated-fixture';

const REL = { type: 'release', id: 'rel-1', status: 'active' };

const INSTANCE: Instance = {
  id: 'ship-1-plan',
  workflow: 'ship',
  element: REL,
  context: null,
  created: [],
  planStatus: 'active',
  startCommit: 'a'.repeat(40),
  active: true,
  abandoned: false,
};

const leaf = (phase: string, state: 'complete' | 'current', missing: string[] = []): RunTree['phases'][number] => ({
  phase,
  state,
  step: `x.${phase}`,
  evidence: { kinds: ['record'], missing: missing as never, state: null, created: [], produces: [], record: null },
});

const TREE: RunTree = {
  workflow: 'ship',
  scope: { element: REL },
  phases: [
    { phase: 'check', state: 'complete', sub: { workflow: 'check', scope: { element: REL }, phases: [leaf('look', 'complete')] } },
    { phase: 'chores', state: 'complete', vacuous: true, iterations: { counts: { eligible: 0, entered: 0, complete: 0, late: 0, note: 'no elements matched the iterate_over filter' }, entries: [] } },
    { phase: 'optional-notes', state: 'skipped' },
    {
      phase: 'targets',
      state: 'current',
      iterations: {
        counts: { eligible: 1, entered: 0, complete: 1, late: 0 },
        entries: [
          { scope: { item: { collection: 'bindings:targets', key: 'eu' } }, state: 'complete', tree: { workflow: 'deploy', scope: { item: { collection: 'bindings:targets', key: 'eu' } }, phases: [leaf('push', 'complete')] } },
          { scope: { item: { collection: 'bindings:targets', key: 'us' } }, state: 'eligible', tree: { workflow: 'deploy', scope: { item: { collection: 'bindings:targets', key: 'us' } }, phases: [leaf('push', 'current', ['record'])] } },
        ],
      },
    },
    { phase: 'review', state: 'pending' },
  ],
};

function result(overrides: Partial<TreeResult> = {}): TreeResult {
  return {
    baseline: { rev: 'HEAD', commit: 'b'.repeat(40) },
    run: { instance: INSTANCE, open: true, planStatus: 'active', startCommit: 'a'.repeat(40), endCommit: null, deducedAt: 'b'.repeat(40) },
    preview: false,
    tree: TREE,
    frontier: [],
    adoptions: [],
    diagnostics: [],
    ...overrides,
  };
}

describe('renderTreeConsole (task-383 G2)', () => {
  it('prints one line per node by depth: a complete include and a complete entry on one line, a current include\'s sub nested', () => {
    expect(renderTreeConsole(result())).toBe(
      [
        'run ship-1-plan (ship) — open, plan active',
        '  element: release:rel-1 (active)',
        `  start: ${'a'.repeat(40)}, end: none, deduced at: ${'b'.repeat(40)}`,
        'phases:',
        '  check complete',
        '  chores complete (no elements matched the iterate_over filter)',
        '  optional-notes skipped',
        '  targets current (eligible 1, complete 1)',
        '    bindings:targets#eu complete',
        '    bindings:targets#us eligible',
        '      push current (missing: record)',
        '  review pending',
        'frontier: none',
        'adoptions: none',
        '',
      ].join('\n'),
    );
  });

  it("nests a current include's sub, says vacuous without a note, and prints the three adoption sentences", () => {
    const tree: RunTree = {
      workflow: 'ship',
      scope: null,
      phases: [
        { phase: 'scan', state: 'complete', vacuous: true, step: 'ship.scan', evidence: { kinds: ['selection'], missing: [], state: null, created: [], produces: [], record: null } },
        { phase: 'check', state: 'current', sub: { workflow: 'check', scope: null, phases: [leaf('look', 'current', ['record'])] } },
      ],
    };
    const refs = [
      { type: 'release-line', id: 'rl-1', status: 'active' },
      { type: 'release-line', id: 'rl-2', status: 'planning' },
    ];
    const out = renderTreeConsole(
      result({
        run: { instance: { ...INSTANCE, element: null }, open: false, planStatus: 'done', startCommit: 'a'.repeat(40), endCommit: 'c'.repeat(40), deducedAt: 'd'.repeat(40) },
        tree,
        adoptions: [
          { step: 'ship.seed', type: 'release-line', candidates: [] },
          { step: 'ship.seed', type: 'release-line', candidates: [refs[0]!] },
          { step: 'ship.seed', type: 'release-line', candidates: refs },
        ],
      }),
    );
    expect(out.split('\n')).toEqual([
      'run ship-1-plan (ship) — closed, plan done',
      '  element: (none)',
      `  start: ${'a'.repeat(40)}, end: ${'c'.repeat(40)}, deduced at: ${'d'.repeat(40)}`,
      'phases:',
      '  scan complete (vacuous)',
      '  check current',
      '    look current (missing: record)',
      'frontier: none',
      'adoptions:',
      '  - step ship.seed: no candidate of type release-line',
      '  - step ship.seed: 1 candidate release-line:rl-1',
      '  - step ship.seed: 2 candidates release-line:rl-1, release-line:rl-2',
      '',
    ]);
  });

  it('heads a preview with "— preview" and no start commit', () => {
    const out = renderTreeConsole(result({ preview: true, run: { instance: { ...INSTANCE, startCommit: '' }, open: true, planStatus: null, startCommit: null, endCommit: null, deducedAt: 'b'.repeat(40) } }));
    expect(out.split('\n').slice(0, 3)).toEqual(['run ship-1-plan (ship) — preview', '  element: release:rel-1 (active)', `  start: none, end: none, deduced at: ${'b'.repeat(40)}`]);
  });
});

describe('workflowTreeAtHead on a plan that was never an instance (task-383 G2)', () => {
  it('answers "workflow run never opened" when the plan has an end commit but names a workflow the registry does not load', () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo);
      const plan = (status: string): string => `---\nid: "x-1-plan"\ntype: plan\ntitle: "x"\nstatus: ${status}\nworkflow: "nope"\nphase: ""\nelement: ""\nparent: ""\n---\n`;
      writeFixtureFile(repo, 'docs/plans/x-1-plan.md', plan('draft'));
      commitAll(repo, 'wf(plan): add x-1-plan\n\nWingFoil-Start: nope');
      writeFixtureFile(repo, 'docs/plans/x-1-plan.md', plan('done'));
      commitAll(repo, 'wf(plan): finalize x-1-plan [draft → done]');
      expect(workflowTreeAtHead(repo, { ref: 'x-1-plan' })).toEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'workflow run never opened: x-1-plan', details: { ref: 'x-1-plan' } },
      });
    } finally {
      removeTempDir(repo);
    }
  });
});

describe('workflowTreeAtHead --preview: the usage error and the refusals before the element (task-383 G3)', () => {
  it('a malformed --element is a usage error, before any read', () => {
    expect(() => workflowTreeAtHead('/nonexistent-root', { ref: 'sw-life-cycle', preview: true, element: 'no-colon' })).toThrow(UsageError);
  });

  it('refuses a root with no .wingfoil/ (VALIDATION) and a memory.yaml with no plan type', () => {
    const repo = makeTempGitRepo();
    try {
      expect(workflowTreeAtHead(repo, { ref: 'sw-life-cycle', preview: true })).toEqual({ ok: false, error: expect.objectContaining({ code: 'VALIDATION' }) });
      writeHeldUngatedProject(repo, { start: false });
      const memory = readFileSync(join(repo, '.wingfoil', 'memory.yaml'), 'utf-8');
      writeFixtureFile(repo, '.wingfoil/memory.yaml', memory.slice(0, memory.indexOf('  plan:')));
      commitAll(repo, 'drop the plan type');
      expect(workflowTreeAtHead(repo, { ref: 'sw-life-cycle', preview: true })).toEqual({ ok: false, error: { code: 'VALIDATION', message: NO_PLAN_TYPE_MESSAGE } });
    } finally {
      removeTempDir(repo);
    }
  });

  it('--element none on a workflow that declares no element previews it with no element', () => {
    const repo = makeTempGitRepo();
    try {
      writeHeldUngatedProject(repo, { start: false });
      const result = workflowTreeAtHead(repo, { ref: 'sw-life-cycle', preview: true, element: 'none' });
      expect(result.ok && result.value.run.instance.element).toBeNull();
      expect(result.ok && result.value.preview).toBe(true);
    } finally {
      removeTempDir(repo);
    }
  });
});
