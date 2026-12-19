/**
 * task-390 AC 6 (`bug-555`; `spec-017` §3.2, §7.13 "A closed run"; design ruling D6 (a)) — the two cases
 * `workflow-tree-moved.test.ts` leaves out:
 *
 * - an open marked plan that is moved while another marked plan exists: the move commit carries no start marker, so
 *   the plan is no instance any more (§3.2) — the move ended the run as an instance, and it is the run's end commit;
 * - a move and an end in one commit: that commit is the end commit.
 *
 * In every case `workflow tree <plan id>` answers a closed run ending at that commit, deduced at its first parent,
 * and never `workflow run never opened`. Through the registered `workflow.workflowTree` operation.
 *
 * - red-first: the three cases below (the moved plan later set to `done` at its new path included).
 * - characterization: a plan written as `done` and never open still answers `workflow run never opened`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { callTree, treeValue } from './helpers/closed-run-fixture';

const MEMORY_YAML = `version: 1.0
types:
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

const CHECKLIST = `name: checklist
kind: main
phases:
  - name: tick
    role: developer
`;

const planFile = (id: string, status: string): string =>
  `---\nid: "${id}"\ntype: plan\ntitle: "${id}"\nstatus: ${status}\nworkflow: "checklist"\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Body\n`;

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();
const PLAN_1 = 'checklist-1-plan';
const PLAN_2 = 'checklist-2-plan';
const ORIGINAL = `docs/plans/${PLAN_1}.md`;
const MOVED = `docs/plans/archive/${PLAN_1}.md`;

function startPlan(root: string, id: string): void {
  writeFixtureFile(root, `docs/plans/${id}.md`, planFile(id, 'draft'));
  commitAll(root, `wf(plan): add ${id}\n\nWingFoil-Start: checklist`);
  writeFixtureFile(root, `docs/plans/${id}.md`, planFile(id, 'active'));
  commitAll(root, `wf(plan): submit ${id}`);
}

/** Move the plan (`git mv`), the type's path now nesting by scope, optionally closing it in the same commit. */
function movePlan(root: string, status: 'active' | 'done'): string {
  mkdirSync(dirname(join(root, MOVED)), { recursive: true });
  git(root, ['mv', ORIGINAL, MOVED]);
  const memoryYaml = join(root, '.wingfoil/memory.yaml');
  writeFileSync(memoryYaml, readFileSync(memoryYaml, 'utf-8').replace('docs/plans/{id}.md', 'docs/plans/{scope}/{id}.md'));
  if (status === 'done') writeFixtureFile(root, MOVED, planFile(PLAN_1, 'done'));
  commitAll(root, status === 'done' ? `wf(plan): finalize ${PLAN_1} [active → done]` : `docs: move ${ORIGINAL} to ${MOVED}`);
  return head(root);
}

function writeProject(root: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/checklist.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/checklist.yaml', CHECKLIST);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  commitAll(root, 'fixture configuration');
}

describe('task-390 AC 6 (bug-555; D6 (a)) — a move that ends the run as an instance, and a move with an end, are end commits', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: another marked plan started, then the open plan moved — the run ends at the move, deduced at its first parent', async () => {
    startPlan(repo, PLAN_1);
    startPlan(repo, PLAN_2);
    const before = head(repo);
    const moveSha = movePlan(repo, 'active');
    const run = (treeValue(await callTree(repo, { positional: PLAN_1 })) as { run: Record<string, unknown> }).run;
    expect(run).toMatchObject({ open: false, endCommit: moveSha, deducedAt: before });
  });

  it('red-first: the same, when the moved plan is later set to done at its new path, the end commit is still the move', async () => {
    startPlan(repo, PLAN_1);
    startPlan(repo, PLAN_2);
    const before = head(repo);
    const moveSha = movePlan(repo, 'active');
    writeFixtureFile(repo, MOVED, planFile(PLAN_1, 'done'));
    commitAll(repo, `wf(plan): finalize ${PLAN_1} [active → done]`);
    const run = (treeValue(await callTree(repo, { positional: PLAN_1 })) as { run: Record<string, unknown> }).run;
    expect(run).toMatchObject({ open: false, endCommit: moveSha, deducedAt: before });
  });

  it('red-first: a move and an end in one commit — that commit is the end commit', async () => {
    startPlan(repo, PLAN_1);
    startPlan(repo, PLAN_2);
    const before = head(repo);
    const sha = movePlan(repo, 'done');
    const run = (treeValue(await callTree(repo, { positional: PLAN_1 })) as { run: Record<string, unknown> }).run;
    expect(run).toMatchObject({ open: false, endCommit: sha, deducedAt: before });
  });

  it('characterization: a plan written as done, never open, still answers `workflow run never opened`', async () => {
    writeFixtureFile(repo, `docs/plans/${PLAN_1}.md`, planFile(PLAN_1, 'done'));
    commitAll(repo, `wf(plan): add ${PLAN_1}\n\nWingFoil-Start: checklist`);
    const result = await callTree(repo, { positional: PLAN_1 });
    expect(result.ok ? null : result.error).toMatchObject({ code: 'NOT_FOUND', message: `workflow run never opened: ${PLAN_1}` });
  });
});
