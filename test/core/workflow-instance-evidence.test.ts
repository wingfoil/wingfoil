/**
 * task-390 AC 3 (`bug-488`; `spec-017` §4.3 `produces` and `selection`, §4.8; design rulings D3 (a), D4 (a)) — a step's
 * evidence is read for its own instance: among Memory documents only the instance's **own** count for `produces`, and a
 * selection of a type that an earlier phase of the same workflow adds (`memory.add(type: T)`) counts only own
 * documents; a selection of any other type still sweeps the repository (`dl-016` §1), and a file outside Memory counts
 * by existence.
 *
 * "Own" (the design): a counted linkage or adoption names it; it is the bound element; or a `wf(<type>): add` commit
 * inside the instance's walk names it and no linkage or adoption gives it to another instance.
 *
 * Black-box: `deduceWorkflowStateAtHead` through the `src/core` barrel, on a Kanban-shaped scaffold (a `plan` phase
 * that adds the task, a `review` phase that selects it and holds the approver's gate), two instances of it.
 *
 * - red-first: the second instance's next step is `kanban.plan` (it asks for its own task), and its `review` awaits its
 *   own task alone while another instance's task is also pending.
 * - characterization: a first instance passes `plan` with an unlinked task added after its start; a selection with no
 *   earlier `memory.add` of its type still selects a document older than the instance; a `produces` file outside
 *   Memory counts by existence.
 */
import { deduceWorkflowStateAtHead, type InstanceDeduction } from '../../src/core';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1.0
types:
  task:
    path: "docs/tasks/{id}.md"
    states:
      sequence: [ draft, pending, in-progress, in-review, done ]
      gates:
        pending:   { reject: draft }
        in-review: { reject: in-progress }
  bug:
    path: "docs/bugs/{id}.md"
    states:
      sequence: [ draft, open, triaged, closed ]
      gates:
        open: { reject: closed }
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

/** The scaffold: `plan` adds the task and `produces` it; `review` selects tasks in review and holds the approver's gate. */
const KANBAN = `name: kanban
kind: main
phases:
  - name: plan
    actions:
      - 'memory.add(type: task)'
    produces:
      - "docs/tasks/"
  - name: review
    where: { type: [task], status: [in-review] }
    actions:
      - memory.approve
    approval: { by_role: approver }
`;

/** A sweep: its selection reads a type no earlier phase of the workflow adds, and its `note` produces a plain file. */
const SWEEP = `name: sweep
kind: main
phases:
  - name: triage
    where: { type: [bug], status: [open] }
    actions:
      - memory.approve
    approval: { by_role: approver }
`;

/** A main whose only phase produces a file outside Memory. */
const REPORT = `name: report
kind: main
phases:
  - name: write-report
    produces:
      - "docs/report.md"
`;

function doc(type: string, id: string, status: string, extra = ''): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;
}

const planFile = (id: string, workflow: string, status: string): string => doc('plan', id, status, `workflow: "${workflow}"\nphase: ""\nelement: ""\nparent: ""\n`);

function commit(root: string, files: Record<string, string>, subject: string, trailers: Record<string, string> = {}): string {
  for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
  git(root, ['add', '-A']);
  const block = Object.entries(trailers)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
  git(root, ['commit', '--allow-empty', '--quiet', '-m', subject, ...(block === '' ? [] : ['-m', block])]);
  return git(root, ['rev-parse', 'HEAD']).trim();
}

function writeProject(root: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/kanban.yaml\n  - workflows/custom/sweep.yaml\n  - workflows/custom/report.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/kanban.yaml', KANBAN);
  writeFixtureFile(root, '.wingfoil/workflows/custom/sweep.yaml', SWEEP);
  writeFixtureFile(root, '.wingfoil/workflows/custom/report.yaml', REPORT);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  commitAll(root, 'fixture configuration');
}

/** Start an instance: the marked add, then the submit. */
function start(root: string, id: string, workflow: string): void {
  commit(root, { [`docs/plans/${id}.md`]: planFile(id, workflow, 'draft') }, `wf(plan): add ${id}`, { 'WingFoil-Start': workflow });
  commit(root, { [`docs/plans/${id}.md`]: planFile(id, workflow, 'active') }, `wf(plan): submit ${id}`);
}

/** A task the instance created through `memory add --workflow … --step …`, then moved to `status`. */
function addLinkedTask(root: string, id: string, instance: string, status: string): void {
  commit(root, { [`docs/tasks/${id}.md`]: doc('task', id, 'draft') }, `wf(task): add ${id}`, { 'WingFoil-Instance': instance, 'WingFoil-Step': 'kanban.plan' });
  commit(root, { [`docs/tasks/${id}.md`]: doc('task', id, status) }, `wf(task): submit ${id}`);
}

function instance(root: string, id: string): InstanceDeduction {
  const found = deduceWorkflowStateAtHead(root).instances.find((entry) => entry.instance.id === id);
  if (!found) throw new Error(`no instance ${id}`);
  return found;
}

const keys = (value: InstanceDeduction): string[] => value.frontier.map((step) => step.key);

describe('task-390 AC 3 (bug-488; D3 (a), D4 (a)) — the second instance of a workflow reads its own evidence', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
    start(repo, 'kanban-1-plan', 'kanban');
    addLinkedTask(repo, 'task-1', 'kanban-1-plan', 'in-review');
    start(repo, 'kanban-2-plan', 'kanban');
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: the second instance has not created a task, so its next step is kanban.plan and its produces is missing', () => {
    const second = instance(repo, 'kanban-2-plan');
    expect(keys(second)).toEqual(['kanban.plan']);
    expect(second.frontier[0]).toMatchObject({ evidence: { missing: ['produces'] } });
  });

  it('red-first: after it creates its own task, review awaits that task alone while the first instance\'s task is also pending', () => {
    addLinkedTask(repo, 'task-2', 'kanban-2-plan', 'in-review');
    const second = instance(repo, 'kanban-2-plan');
    expect(second.frontier).toHaveLength(1);
    expect(second.frontier[0]!.key).toContain('kanban.review');
    expect(second.frontier[0]!.approval?.elements.map((entry) => entry.id)).toEqual(['task-2']);
  });

  it('characterization: the first instance still awaits its own task at review', () => {
    const first = instance(repo, 'kanban-1-plan');
    expect(first.frontier[0]!.key).toContain('kanban.review');
    expect(first.frontier[0]!.approval?.elements.map((entry) => entry.id)).toEqual(['task-1']);
  });
});

describe('task-390 AC 3 (D3 (a), D4 (a)) — what still reads the repository', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
  });
  afterEach(() => removeTempDir(repo));

  it('characterization: a first instance passes plan with a task added after its start without --workflow', () => {
    start(repo, 'kanban-1-plan', 'kanban');
    commit(repo, { 'docs/tasks/task-9.md': doc('task', 'task-9', 'draft') }, 'wf(task): add task-9');
    expect(keys(instance(repo, 'kanban-1-plan'))).not.toContain('kanban.plan');
  });

  it('characterization: a selection of a type no earlier phase adds selects a document older than the instance', () => {
    commit(repo, { 'docs/bugs/bug-old.md': doc('bug', 'bug-old', 'open') }, 'wf(bug): add bug-old');
    start(repo, 'sweep-1-plan', 'sweep');
    expect(JSON.stringify(instance(repo, 'sweep-1-plan').frontier)).toContain('bug-old');
  });

  it('characterization: a produces file outside Memory counts by existence, though it predates the instance', () => {
    commit(repo, { 'docs/report.md': 'written before the run\n' }, 'docs: write the report');
    start(repo, 'report-1-plan', 'report');
    expect(keys(instance(repo, 'report-1-plan'))).toEqual([]);
  });
});
