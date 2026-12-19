/**
 * task-390 AC 3 (`bug-488`; `spec-017` §4.3 "own", §4.8 "One owner") — a document in a `W_PROVENANCE_CONFLICT` is
 * nobody's: two sibling adoptions of one task by two instances, merged, give the task to neither, so neither
 * instance's `plan` step counts the task as its own `produces` evidence, though its `wf(task): add` commit lies in
 * both walks.
 *
 * - red-first: both instances stay at `kanban.plan` after the merge.
 * - characterization: with one adoption only, the adopting instance passes `plan`.
 *
 * Black-box: `deduceWorkflowStateAtHead` through the `src/core` barrel, on the Kanban-shaped scaffold of
 * `workflow-instance-evidence.test.ts`.
 */
import { deduceWorkflowStateAtHead, type InstanceDeduction } from '../../src/core';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1.0
types:
  task:
    path: "docs/tasks/{id}.md"
    states:
      sequence: [ draft, pending, in-progress, done ]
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
    - name: Roberto
      email: wf-test@example.invalid
      roles: [ developer, approver ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
`;

const KANBAN = `name: kanban
kind: main
phases:
  - name: plan
    actions:
      - 'memory.add(type: task)'
    produces:
      - "docs/tasks/"
`;

const doc = (type: string, id: string, status: string, extra = ''): string =>
  `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;

const planFile = (id: string, status: string): string => doc('plan', id, status, 'workflow: "kanban"\nphase: ""\nelement: ""\nparent: ""\n');

function commit(root: string, files: Record<string, string>, subject: string, trailer = ''): void {
  for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
  git(root, ['add', '-A']);
  git(root, ['commit', '--allow-empty', '--quiet', '-m', subject, ...(trailer === '' ? [] : ['-m', trailer])]);
}

function start(root: string, id: string): void {
  commit(root, { [`docs/plans/${id}.md`]: planFile(id, 'draft') }, `wf(plan): add ${id}`, 'WingFoil-Start: kanban');
  commit(root, { [`docs/plans/${id}.md`]: planFile(id, 'active') }, `wf(plan): submit ${id}`);
}

/** An adoption record of `task:<id>` by `instance`, the shape `workflow adopt` writes (spec-017 §4.8). */
const adopt = (root: string, instance: string, task: string): void =>
  commit(
    root,
    {},
    `workflow: adopt ${instance} kanban.plan task:${task}`,
    `WingFoil-Instance: ${instance}\nWingFoil-Step: kanban.plan\nWingFoil-Adopted: task:${task}`,
  );

const keys = (value: InstanceDeduction): string[] => value.frontier.map((step) => step.key);

function instance(root: string, id: string): InstanceDeduction {
  const found = deduceWorkflowStateAtHead(root).instances.find((entry) => entry.instance.id === id);
  if (!found) throw new Error(`no instance ${id}`);
  return found;
}

describe('task-390 AC 3 (bug-488; spec-017 §4.3) — a document in a provenance conflict is nobody\'s', () => {
  let repo: string;
  let base: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/kanban.yaml\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/kanban.yaml', KANBAN);
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    commitAll(repo, 'fixture configuration');
    start(repo, 'kanban-1-plan');
    start(repo, 'kanban-2-plan');
    // a task added inside both walks, linked to neither
    commit(repo, { 'docs/tasks/task-9.md': doc('task', 'task-9', 'draft') }, 'wf(task): add task-9');
    base = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: two sibling adoptions of the task by the two instances, merged, leave both at kanban.plan', () => {
    git(repo, ['checkout', '--quiet', '-b', 'side-1']);
    adopt(repo, 'kanban-1-plan', 'task-9');
    git(repo, ['checkout', '--quiet', base]);
    git(repo, ['checkout', '--quiet', '-b', 'side-2']);
    adopt(repo, 'kanban-2-plan', 'task-9');
    git(repo, ['checkout', '--quiet', base]);
    git(repo, ['merge', '--quiet', '--no-ff', '--no-edit', 'side-1']);
    git(repo, ['merge', '--quiet', '--no-ff', '--no-edit', 'side-2']);
    expect(keys(instance(repo, 'kanban-1-plan'))).toContain('kanban.plan');
    expect(keys(instance(repo, 'kanban-2-plan'))).toContain('kanban.plan');
  });

  it('characterization: with one adoption only, the adopting instance passes plan', () => {
    adopt(repo, 'kanban-1-plan', 'task-9');
    expect(keys(instance(repo, 'kanban-1-plan'))).not.toContain('kanban.plan');
  });
});
