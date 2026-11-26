/**
 * task-383 G1 (`bug-485`; `spec-017` §7.13, §8 `PhaseNode` / `RunTree`) — the run's tree the deduction builds beside its
 * progress, `deduceWorkflowState(snapshot, { tree: true })`, on snapshots read from fixture repositories.
 *
 * - The tree is opt-in (D4): without the option no instance carries `tree`, and the rest of the answer is the same value
 *   with or without it.
 * - The held fixture's nested tree: two levels of `iterate_over`, entries in candidate order, `pending` nodes bare.
 * - A leaf's evidence: `created`, every `produces` entry, the `record` commit, the `state` commit by D3 (b) — the newest
 *   bracketed transition of the instance's walk leaving the element in its status, never one before the start.
 * - A plain `include` carries its sub's tree; an `iterate_over` a `complete` entry and a vacuous completion.
 */
import { readDeductionSnapshotAtHead } from '../../src/core/workflow-deduction';
import { deduceWorkflowState, type Deduction, type PhaseNode, type RunTree } from '../../src/workflow/deduce';
import { CLOSED_BUG, writeClosedRunProject } from '../core/helpers/closed-run-fixture';
import { HELD_TREE, writeHeldUngatedProject } from '../core/helpers/held-ungated-fixture';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

function withRepo<T>(fn: (repo: string) => T): T {
  const repo = makeTempGitRepo();
  try {
    return fn(repo);
  } finally {
    removeTempDir(repo);
  }
}

const head = (repo: string): string => git(repo, ['rev-parse', 'HEAD']).trim();

/** The deduction with every `tree` key removed, serialized. */
function withoutTrees(deduction: Deduction): string {
  return JSON.stringify({
    ...deduction,
    instances: deduction.instances.map((entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'tree'))),
  });
}

function node(tree: RunTree, phase: string): PhaseNode {
  const found = tree.phases.find((entry) => entry.phase === phase);
  if (found === undefined) throw new Error(`no phase ${phase} in ${tree.workflow}`);
  return found;
}

describe('deduceWorkflowState(…, { tree: true }) — the run as a tree (task-383 G1)', () => {
  it('attaches no tree without the option, and the rest of the answer is the same value (D4)', () => {
    withRepo((repo) => {
      writeHeldUngatedProject(repo);
      const snapshot = readDeductionSnapshotAtHead(repo);
      const plain = deduceWorkflowState(snapshot);
      const explicit = deduceWorkflowState(snapshot, {});
      const treed = deduceWorkflowState(snapshot, { tree: true });
      expect(plain.instances).toHaveLength(1);
      for (const entry of [...plain.instances, ...explicit.instances]) expect(Object.keys(entry)).not.toContain('tree');
      expect(JSON.stringify(explicit)).toBe(JSON.stringify(plain));
      expect(treed.instances[0]!.tree).toBeDefined();
      expect(withoutTrees(treed)).toBe(JSON.stringify(plain));
    });
  });

  it("builds the held fixture's nested tree: iterations in candidate order, pending phases bare", () => {
    withRepo((repo) => {
      writeHeldUngatedProject(repo);
      const deduction = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true });
      expect(deduction.instances[0]!.tree).toEqual(HELD_TREE);
      expect(Object.keys(node(deduction.instances[0]!.tree!, 'sunset'))).toEqual(['phase', 'state']);
    });
  });

  it("gives a closed run's leaves their created, produces, state and record evidence at the end's first parent", () => {
    withRepo((repo) => {
      const commits = writeClosedRunProject(repo, { end: 'finalize' });
      // At HEAD the plan is done: no instance, no tree.
      expect(deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true }).instances).toEqual([]);
      git(repo, ['checkout', '--quiet', commits.record!]);
      const deduction = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true });
      const bug = { type: 'bug', id: CLOSED_BUG, status: 'triaged' };
      expect(deduction.instances[0]!.tree).toEqual({
        workflow: 'bug-ingest',
        scope: { element: bug },
        phases: [
          {
            phase: 'capture',
            state: 'complete',
            step: `bug-ingest.capture@bug:${CLOSED_BUG}`,
            evidence: {
              kinds: ['created'],
              missing: [],
              state: null,
              created: [bug],
              produces: [{ pattern: 'docs/bugs/{id}.md', resolved: [`docs/bugs/${CLOSED_BUG}.md`], exists: true }],
              record: null,
            },
          },
          {
            phase: 'triage',
            state: 'complete',
            step: `bug-ingest.triage@bug:${CLOSED_BUG}`,
            evidence: { kinds: ['state'], missing: [], state: { element: bug, commit: commits.approve }, created: [], produces: [], record: null },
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
  });

  it('leaves a state commit null when only a bracketless submit set the status, and the later phases bare', () => {
    withRepo((repo) => {
      const commits = writeClosedRunProject(repo, { end: 'deprecate' });
      git(repo, ['checkout', '--quiet', commits.bugSubmit]);
      const tree = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true }).instances[0]!.tree!;
      const triage = node(tree, 'triage');
      expect(triage.state).toBe('current');
      expect(triage.evidence).toEqual({
        kinds: ['state'],
        missing: ['state'],
        state: { element: { type: 'bug', id: CLOSED_BUG, status: 'open' }, commit: null },
        created: [],
        produces: [],
        record: null,
      });
      expect(node(tree, 'close-out')).toEqual({ phase: 'close-out', state: 'pending' });
    });
  });
});

// --- A fixture of its own: a bound main with a plain include and two iterations ------------------------------------

const MEMORY_YAML = `version: 1.0
types:
  release:
    path: "docs/releases/{id}.md"
    states:
      sequence: [ draft, planning, active, done ]
      gates:
        planning: { reject: draft }
  bug:
    path: "docs/bugs/{id}.md"
    states:
      sequence: [ draft, open, closed ]
  task:
    path: "docs/tasks/{id}.md"
    states:
      sequence: [ draft, open, closed ]
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ approver, developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

/** `approve` (state, to `active`), the bugs iterated (one closed: a complete entry), the tasks iterated (none: vacuous), a plain include. */
const SHIP = `name: ship
kind: main
element: release
phases:
  - name: approve
    role: developer
    actions:
      - element.set_state(active)
  - name: fixes
    include: close-bug
    iterate_over: bug
  - name: chores
    include: close-task
    iterate_over: task
  - name: review
    include: check
`;

const CLOSE_BUG = `name: close-bug
includable: true
element: bug
phases:
  - name: close
    role: developer
    actions:
      - element.set_state(closed)
`;

const CLOSE_TASK = `name: close-task
includable: true
element: task
phases:
  - name: close
    role: developer
    actions:
      - element.set_state(closed)
`;

const CHECK = `name: check
includable: true
element: release
phases:
  - name: look
    role: developer
`;

function doc(type: string, id: string, status: string, extra = ''): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;
}

/** The configuration, then a bracketed approve of `rel-1` BEFORE the start, then the marked start, then a closed bug. */
function writeShipProject(repo: string): { early: string; start: string } {
  const files: Record<string, string> = {
    'workflows/custom/ship.yaml': SHIP,
    'workflows/custom/close-bug.yaml': CLOSE_BUG,
    'workflows/custom/close-task.yaml': CLOSE_TASK,
    'workflows/custom/check.yaml': CHECK,
  };
  writeFixtureFile(repo, '.wingfoil/workflows.yaml', `version: 1.0\ninclude:\n${Object.keys(files).map((file) => `  - ${file}\n`).join('')}`);
  for (const [file, content] of Object.entries(files)) writeFixtureFile(repo, `.wingfoil/${file}`, content);
  writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(repo, 'docs/releases/rel-1.md', doc('release', 'rel-1', 'planning'));
  commitAll(repo, 'fixture configuration');
  writeFixtureFile(repo, 'docs/releases/rel-1.md', doc('release', 'rel-1', 'active'));
  commitAll(repo, 'wf(release): approve rel-1 [planning → active]\n\nApprover: WingFoil Test <wf-test@example.invalid> (approver)\nReason: Accept the release.');
  const early = head(repo);
  writeFixtureFile(repo, 'docs/plans/ship-1-plan.md', doc('plan', 'ship-1-plan', 'draft', 'workflow: "ship"\nphase: ""\nelement: "rel-1"\nparent: ""\n'));
  commitAll(repo, 'wf(plan): add ship-1-plan\n\nWingFoil-Start: ship');
  const start = head(repo);
  writeFixtureFile(repo, 'docs/bugs/bug-1.md', doc('bug', 'bug-1', 'closed'));
  commitAll(repo, 'seed a closed bug by hand');
  return { early, start };
}

const REL_1 = { type: 'release', id: 'rel-1', status: 'active' };

describe('deduceWorkflowState(…, { tree: true }) — includes, iterations and the walk (task-383 G1)', () => {
  it('carries a plain include as its sub, a complete entry, a vacuous iteration, and no state commit from before the start', () => {
    withRepo((repo) => {
      const { early } = writeShipProject(repo);
      const tree = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true }).instances[0]!.tree!;
      const bug1 = { type: 'bug', id: 'bug-1', status: 'closed' };
      expect(tree).toEqual({
        workflow: 'ship',
        scope: { element: REL_1 },
        phases: [
          {
            phase: 'approve',
            state: 'complete',
            step: 'ship.approve@release:rel-1',
            // The approve that set `active` precedes the start: outside the instance's walk, so no commit (D3 (b)).
            evidence: { kinds: ['state'], missing: [], state: { element: REL_1, commit: null }, created: [], produces: [], record: null },
          },
          {
            phase: 'fixes',
            state: 'complete',
            iterations: {
              counts: { eligible: 0, entered: 0, complete: 1, late: 0 },
              entries: [
                {
                  scope: { element: bug1 },
                  state: 'complete',
                  tree: {
                    workflow: 'close-bug',
                    scope: { element: bug1 },
                    phases: [
                      {
                        phase: 'close',
                        state: 'complete',
                        step: 'close-bug.close@bug:bug-1',
                        evidence: { kinds: ['state'], missing: [], state: { element: bug1, commit: null }, created: [], produces: [], record: null },
                      },
                    ],
                  },
                },
              ],
            },
          },
          {
            phase: 'chores',
            state: 'complete',
            vacuous: true,
            iterations: { counts: { eligible: 0, entered: 0, complete: 0, late: 0, note: 'no elements matched the iterate_over filter' }, entries: [] },
          },
          {
            phase: 'review',
            state: 'current',
            sub: {
              workflow: 'check',
              scope: { element: REL_1 },
              phases: [
                {
                  phase: 'look',
                  state: 'current',
                  step: 'check.look@release:rel-1',
                  evidence: { kinds: ['record'], missing: ['record'], state: null, created: [], produces: [], record: null },
                },
              ],
            },
          },
        ],
      });
      expect(early).toMatch(/^[0-9a-f]{40}$/);
    });
  });

  it("takes the newest bracketed transition of the instance's walk as the state commit, and the record's commit", () => {
    withRepo((repo) => {
      writeShipProject(repo);
      git(repo, ['commit', '--quiet', '--allow-empty', '-m', 'wf(release): amend rel-1 [active → active]', '-m', 'Approver: WingFoil Test <wf-test@example.invalid> (approver)\nReason: Fix a typo.']);
      const amend = head(repo);
      git(repo, ['commit', '--quiet', '--allow-empty', '-m', 'workflow: finalize ship-1-plan check.look@release:rel-1', '-m', 'WingFoil-Phase: check.look completed\nWingFoil-Instance: ship-1-plan\nWingFoil-Element: release:rel-1']);
      const record = head(repo);
      const deduction = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true });
      const tree = deduction.instances[0]!.tree!;
      expect(node(tree, 'approve').evidence!.state).toEqual({ element: REL_1, commit: amend });
      const review = node(tree, 'review');
      expect(review.state).toBe('complete');
      expect(review.sub!.phases[0]!.evidence!.record).toBe(record);
      expect(deduction.instances[0]!.complete).toBe(true);
    });
  });

  it('gives an abandoned instance an empty tree on its element', () => {
    withRepo((repo) => {
      writeShipProject(repo);
      writeFixtureFile(repo, 'docs/releases/rel-1.md', doc('release', 'rel-1', 'deprecated'));
      commitAll(repo, 'wf(release): deprecate rel-1 [active → deprecated]');
      const [entry] = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true }).instances;
      expect(entry!.instance.abandoned).toBe(true);
      expect(entry!.tree).toEqual({ workflow: 'ship', scope: { element: { type: 'release', id: 'rel-1', status: 'deprecated' } }, phases: [] });
    });
  });
});

describe('deduceWorkflowState(…, { tree: true }) — the state commit across re-entries and instances (task-383 refactor)', () => {
  it("takes §4.8's commit for a re-entered element, and none from stateTransitions when the snapshot carries none", () => {
    withRepo((repo) => {
      writeShipProject(repo);
      writeFixtureFile(repo, 'docs/releases/rel-1.md', doc('release', 'rel-1', 'planning'));
      commitAll(repo, 'wf(release): park rel-1 [active → planning]\n\nReason: Hold the release.');
      const park = head(repo);
      const snapshot = readDeductionSnapshotAtHead(repo);
      const planning = { type: 'release', id: 'rel-1', status: 'planning' };
      expect(node(deduceWorkflowState(snapshot, { tree: true }).instances[0]!.tree!, 'approve').evidence!.state).toEqual({ element: planning, commit: park });

      writeFixtureFile(repo, 'docs/releases/rel-1.md', doc('release', 'rel-1', 'active'));
      commitAll(repo, 'wf(release): approve rel-1 [planning → active]\n\nApprover: WingFoil Test <wf-test@example.invalid> (approver)\nReason: Resume.');
      const resumed = readDeductionSnapshotAtHead(repo);
      const withoutField = { ...resumed, stateTransitions: undefined };
      // §4.8 names the approve (the element was re-entered); without the field only §4.8 answers, and it still does.
      expect(node(deduceWorkflowState(withoutField, { tree: true }).instances[0]!.tree!, 'approve').evidence!.state!.commit).toBe(head(repo));
    });
  });

  it("reads each instance's own walk: a transition between two starts, through a merge, counts for the older instance only", () => {
    withRepo((repo) => {
      writeShipProject(repo);
      // A diamond after the first start: the newer start's ancestors in the walk are reached twice.
      git(repo, ['checkout', '--quiet', '-b', 'side']);
      writeFixtureFile(repo, 'docs/side.md', '# side\n');
      commitAll(repo, 'a side commit');
      git(repo, ['checkout', '--quiet', '-']);
      git(repo, ['commit', '--quiet', '--allow-empty', '-m', 'wf(release): amend rel-1 [active → active]', '-m', 'Approver: WingFoil Test <wf-test@example.invalid> (approver)\nReason: Fix a typo.']);
      const amend = head(repo);
      git(repo, ['merge', '--quiet', '--no-ff', '--no-edit', 'side']);
      writeFixtureFile(repo, 'docs/plans/ship-2-plan.md', doc('plan', 'ship-2-plan', 'draft', 'workflow: "ship"\nphase: ""\nelement: "rel-1"\nparent: ""\n'));
      commitAll(repo, 'wf(plan): add ship-2-plan\n\nWingFoil-Start: ship');
      const deduction = deduceWorkflowState(readDeductionSnapshotAtHead(repo), { tree: true });
      const commitOf = (id: string): string | null =>
        node(deduction.instances.find((entry) => entry.instance.id === id)!.tree!, 'approve').evidence!.state!.commit;
      expect(deduction.instances.map((entry) => entry.instance.id)).toEqual(['ship-2-plan', 'ship-1-plan']);
      expect(commitOf('ship-1-plan')).toBe(amend);
      expect(commitOf('ship-2-plan')).toBeNull();
    });
  });
});
