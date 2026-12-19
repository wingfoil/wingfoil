/**
 * task-390 AC 3 (`bug-488`; `spec-017` §4.3, §7.10) — `memory add --workflow <second instance> --step kanban.plan` is
 * accepted on the second instance of a workflow while the first instance already holds a task of its own: the step
 * is the second instance's current one (it has no task of its own), so the add is not refused as "not on the
 * frontier", and the task it adds is linked to that instance, which then leaves `kanban.plan`.
 *
 * Black-box: the registered `memory.memoryAdd` operation and `deduceWorkflowStateAtHead`, on the Kanban-shaped
 * scaffold of `workflow-instance-evidence.test.ts`. The fixture pins its own git identity, so a launched session's
 * environment does not make the verb answer `E_NOT_A_MEMBER`.
 *
 * - characterization: the add is accepted on the second instance; afterwards that instance's next step is no longer
 *   `kanban.plan`. It passes on first run, since the instance-bounded reading is already in the code; it pins the
 *   criterion's `memory add --workflow` path, which no test drove.
 */
import { CORE_MODULES, deduceWorkflowStateAtHead, enumerateOperations } from '../../src/core';
import type { CoreResult } from '../../src/core/types';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1.0
types:
  task:
    path: "docs/tasks/{id}.md"
    id_pattern: "task-{n}"
    template:
      frontmatter:
        required: [ title ]
      file: "memory/templates/task.md"
    states:
      sequence: [ draft, pending, done ]
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const TASK_TEMPLATE = `---
id: ""
type: task
title: ""
status: draft
---

## Body

<!-- placeholder -->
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

const IDENTITY = { GIT_AUTHOR_NAME: 'Roberto', GIT_AUTHOR_EMAIL: 'wf-test@example.invalid', GIT_COMMITTER_NAME: 'Roberto', GIT_COMMITTER_EMAIL: 'wf-test@example.invalid' };

describe('task-390 AC 3 (bug-488) — memory add --workflow is accepted on the second instance', () => {
  let repo: string;
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const [key, value] of Object.entries(IDENTITY)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/kanban.yaml\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/kanban.yaml', KANBAN);
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/memory/templates/task.md', TASK_TEMPLATE);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer: []\nglobal: []\n');
    commitAll(repo, 'fixture configuration');
    start(repo, 'kanban-1-plan');
    commit(repo, { 'docs/tasks/task-1.md': doc('task', 'task-1', 'pending') }, 'wf(task): add task-1', 'WingFoil-Instance: kanban-1-plan\nWingFoil-Step: kanban.plan');
    start(repo, 'kanban-2-plan');
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    removeTempDir(repo);
  });

  it('characterization (passes on first run: the behaviour exists since the AC 3 code): the add is accepted, links the task to the second instance, and its next step is no longer kanban.plan', async () => {
    const found = enumerateOperations(CORE_MODULES).find((entry) => entry.module.name === 'memory' && entry.operation.name === 'memoryAdd');
    if (found === undefined) throw new Error('memory.memoryAdd is not registered');
    const raw = await found.operation.fn({ root: repo, options: { type: 'task', title: 'Second task', workflow: 'kanban-2-plan', step: 'kanban.plan' } });
    const result = (typeof raw === 'object' && raw !== null && 'ok' in raw ? raw : { ok: true, value: raw }) as CoreResult<unknown>;
    expect(result.ok ? null : result.error).toBeNull();
    const second = deduceWorkflowStateAtHead(repo).instances.find((entry) => entry.instance.id === 'kanban-2-plan');
    expect(second?.frontier.map((step) => step.key) ?? []).not.toContain('kanban.plan');
  });
});
