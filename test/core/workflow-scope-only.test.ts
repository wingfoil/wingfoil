/**
 * task-412 (`dl-160` option (B), `bug-349`, `bug-335`) — the scope-only key of a selection, the warning for a selection
 * that never empties, the warning for a selection that captures an untyped verb, and the start state of an instance
 * bound to an element. Black-box, from `spec-003` § "Selections" and § "Diagnostics" and `spec-017` §4.2–§4.4, §4.7 as
 * amended, and the approver's seven rulings of the design gate (2026-12-30), cited as "point N" below.
 *
 * Classification (`dl-014` T1): every case below is red-first unless it is marked `characterization`, which passes on
 * the code as it stands (the behaviour is unchanged by the task).
 *
 * A "none" case under a `red-first` title (a warning that must not fire, a phase that must stay open) passes before
 * green, because the code that could over-warn does not exist yet: it guards green against over-warning, and the
 * positive case beside it is the one that fails first.
 *
 * - AC 2 and points 3, 4: a scope-only entry targets the phase's actions and is no `selection` evidence.
 * - AC 3 and points 1, 2: `W_PHASE_SELECTION_NEVER_EMPTIES` and its computation.
 * - AC 5 and point 7: `W_PHASE_SELECTION_CAPTURES_VERB`.
 * - `E_PHASE_SCOPE_ONLY_UNSELECTED`, the loader row of the key.
 * - AC 6 and point 6: the start state of an element-bound instance.
 */
import { CORE_MODULES, deduceWorkflowStateAtHead, loadWorkflowRegistryAtRev, type InstanceDeduction } from '../../src/core';
import { loadWorkflowsYaml } from '../../src/core/loaders';
import { ValidationError } from '../../src/validation';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

interface Diag {
  code: string;
  severity: string;
  file: string;
  path: string;
  message: string;
}

const MAIN_FILE = 'workflows/custom/main.yaml';
const NEVER = 'W_PHASE_SELECTION_NEVER_EMPTIES';
const CAPTURES = 'W_PHASE_SELECTION_CAPTURES_VERB';
const UNDETERMINED = 'W_PHASE_EXIT_STATE_UNDETERMINED';

const MEMORY_YAML = `version: 1.0
types:
  task:
    path: "docs/tasks/{id}.md"
    states:
      sequence: [ draft, pending, backlog, in-progress, done ]
      gates:
        pending: { reject: draft }
      waiting: [ backlog ]
  bug:
    path: "docs/bugs/{id}.md"
    states:
      sequence: [ draft, open, triaged, planned, closed ]
      gates:
        open:    { reject: closed }
        triaged: { reject: closed }
      waiting: [ triaged, planned ]
  decision-log:
    path: "docs/dls/{id}.md"
    states:
      sequence: [ draft, in-discussion, ready ]
      gates:
        in-discussion: { reject: draft }
  retrospective:
    path: "docs/dls/{id}.md"
    states:
      sequence: [ draft, in-discussion, ready ]
      gates:
        in-discussion: { reject: draft }
  adr:
    path: "docs/adrs/{id}.md"
    states:
      sequence: [ draft, pending, accepted, superseded ]
      gates:
        pending: { reject: draft }
  change-proposal:
    path: "docs/cps/{id}.md"
    states:
      sequence: [ draft, in-analysis, accepted, scheduled ]
      gates:
        in-analysis: { reject: draft }
  release:
    path: "docs/releases/{id}.md"
    states:
      sequence: [ draft, planning, in-development, released ]
      gates:
        planning: { reject: draft }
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

function writeProject(root: string, workflows: Record<string, string>): void {
  const include = Object.keys(workflows)
    .map((file) => `  - ${file}\n`)
    .join('');
  writeFixtureFile(root, '.wingfoil/workflows.yaml', `version: 1.0\ninclude:\n${include}`);
  for (const [file, body] of Object.entries(workflows)) writeFixtureFile(root, `.wingfoil/${file}`, body);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  commitAll(root, 'fixture');
}

function diagnosticsAtHead(root: string): Diag[] {
  try {
    return [...(loadWorkflowRegistryAtRev(root, 'HEAD').diagnostics as Diag[])];
  } catch (err) {
    expect(err).toBeInstanceOf(ValidationError);
    return [...(err as { diagnostics: Diag[] }).diagnostics];
  }
}

const only = (diagnostics: readonly Diag[], ...codes: string[]): Diag[] => diagnostics.filter((d) => codes.includes(d.code));

const never = (phase: string, type: string, status: string, index = 1): Diag => ({
  code: NEVER,
  severity: 'warning',
  file: MAIN_FILE,
  path: `phases[${index}].where`,
  message: `selection of phase '${phase}' cannot move ${type} out of its filter from status '${status}' and does not declare it scope_only`,
});

/** A release-bound main: the first phase submits the release (`draft → planning`), then `body` (the phase under test). */
function releaseMain(body: string): string {
  return `name: main\nkind: main\nelement: release\nphases:\n  - name: define-scope\n    actions:\n      - memory.submit\n${body}`;
}

describe('task-412 AC 3 (dl-160; spec-017 §4.3 "A selection that never empties") — W_PHASE_SELECTION_NEVER_EMPTIES', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: build-backlog\'s shape — ready decision-logs that no action moves — warns with the spec message, in where order', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        "  - name: build-backlog\n    where: { type: [decision-log], status: [ready] }\n    actions:\n      - 'memory.add(type: task)'\n      - memory.submit\n",
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([never('main.build-backlog', 'decision-log', 'ready')]);
  });

  it('red-first: declared scope only, the same phase raises none', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        "  - name: build-backlog\n    where: { type: [decision-log], status: [ready] }\n    scope_only: { decision-log: [ready] }\n    actions:\n      - 'memory.add(type: task)'\n      - memory.submit\n",
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([]);
  });

  it('red-first: one warning per (type, status), in where.type then where.status order; an entry the key names is skipped', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        "  - name: sweep\n    where: { type: [decision-log, bug], status: [ready, closed] }\n    scope_only: { decision-log: [ready] }\n    actions:\n      - 'memory.add(type: task)'\n",
      ),
    });
    // bug has `closed` but no `ready`: only the entries of a type with that status exist.
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([never('main.sweep', 'bug', 'closed')]);
  });

  it('red-first: a selection whose entries leave by `release` (assign-bugs\' shape) raises none — D2 (a)', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        '  - name: assign-bugs\n    where: { type: [bug], status: [open], release: [""] }\n    actions:\n      - element.set_release("v0.4")\n',
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([]);
  });

  it('red-first: point 2 — set_release counts only when `where` has a release key; without it the entry never leaves', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain('  - name: assign-bugs\n    where: { type: [bug], status: [open] }\n    actions:\n      - element.set_release("v0.4")\n'),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([never('main.assign-bugs', 'bug', 'open')]);
  });

  it('red-first: an approve from a gate status moves the entry out of the filter (triage-bugs\' shape): none', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain('  - name: triage-bugs\n    where: { type: [bug], status: [open] }\n    actions:\n      - memory.approve\n'),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([]);
  });

  it('red-first: a refused transition leaves the entry where it is — an approve from a non-gate status', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain('  - name: sweep\n    where: { type: [bug], status: [planned] }\n    actions:\n      - memory.approve\n'),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([never('main.sweep', 'bug', 'planned')]);
  });

  it('red-first: point 1 — retrospective.approve\'s shape (a typed set_state on elements an earlier phase created): none', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        "  - name: capture\n    actions:\n      - 'memory.add(type: retrospective)'\n  - name: approve\n    where: { type: [retrospective], status: [draft, in-discussion] }\n    actions:\n      - retrospective.set_state(ready)\n    approval: { by_role: approver }\n",
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([]);
  });

  it('red-first: point 2 — reconcile-governance\'s shape: in-discussion reaches ready, which scope_only names, so it has left; none', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        '  - name: reconcile-governance\n    where: { type: [decision-log], status: [in-discussion, ready] }\n    scope_only: { decision-log: [ready] }\n    actions:\n      - memory.approve\n',
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([]);
  });

  it('red-first: point 2 — the same phase without the key warns for both entries (ready is in the filter), in status order', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        '  - name: reconcile-governance\n    where: { type: [decision-log], status: [in-discussion, ready] }\n    actions:\n      - memory.approve\n',
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([
      never('main.reconcile-governance', 'decision-log', 'in-discussion'),
      never('main.reconcile-governance', 'decision-log', 'ready'),
    ]);
  });

  it('red-first: point 2 — a type with no such status in its machine is no entry (adr has no `ready`): only the decision-log is reported', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        "  - name: sweep\n    where: { type: [decision-log, adr], status: [ready] }\n    actions:\n      - 'memory.add(type: task)'\n",
      ),
    });
    expect(only(diagnosticsAtHead(repo), NEVER)).toEqual([never('main.sweep', 'decision-log', 'ready')]);
  });

  it('characterization: a phase with no selection raises neither new warning', () => {
    writeProject(repo, { [MAIN_FILE]: releaseMain('  - name: next\n    actions:\n      - memory.submit\n') });
    expect(only(diagnosticsAtHead(repo), NEVER, CAPTURES)).toEqual([]);
  });
});

describe('task-412 AC 5 and point 7 (bug-349; spec-017 §4.3 "A selection that captures a verb") — W_PHASE_SELECTION_CAPTURES_VERB', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  const captures = (phase: string, verb: string, type: string, state: string, path: string): Diag => ({
    code: CAPTURES,
    severity: 'warning',
    file: MAIN_FILE,
    path,
    message: `selection of phase '${phase}' captures '${verb}', which acts on none of its entries and would move the bound ${type} from '${state}'`,
  });

  it("red-first: bug-349's step 2 — a memory.submit over `scheduled` change-proposals (the last state) retargets the verb", () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain('  - name: close-out\n    where: { type: [change-proposal], status: [scheduled] }\n    actions:\n      - memory.approve\n'),
    });
    expect(only(diagnosticsAtHead(repo), CAPTURES)).toEqual([captures('main.close-out', 'memory.approve', 'release', 'planning', 'phases[1].actions[0]')]);
  });

  it('red-first: a memory.approve over open bugs acts on the selection (triage-bugs\' shape): none', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain('  - name: triage-bugs\n    where: { type: [bug], status: [open] }\n    actions:\n      - memory.approve\n'),
    });
    expect(only(diagnosticsAtHead(repo), CAPTURES)).toEqual([]);
  });

  it('characterization: a verb the bound element cannot take either raises none (a reject from `draft` is refused for the release)', () => {
    writeProject(repo, {
      [MAIN_FILE]:
        'name: main\nkind: main\nelement: release\nphases:\n  - name: only\n    where: { type: [change-proposal], status: [scheduled] }\n    actions:\n      - memory.reject\n',
    });
    expect(only(diagnosticsAtHead(repo), CAPTURES)).toEqual([]);
  });

  it("red-first: point 7 — an entry is tested in the status the phase's earlier actions leave it in", () => {
    // element.set_state(ready) takes the draft entry to `ready`, where an approve moves nothing; the bound release (planning, a gate) takes it.
    writeProject(repo, {
      [MAIN_FILE]: releaseMain(
        '  - name: finish\n    where: { type: [decision-log], status: [draft] }\n    actions:\n      - element.set_state(ready)\n      - memory.approve\n',
      ),
    });
    expect(only(diagnosticsAtHead(repo), CAPTURES)).toEqual([captures('main.finish', 'memory.approve', 'release', 'planning', 'phases[1].actions[1]')]);
  });

  it('red-first: the verb that can move an entry in the status it is in there is not reported (the same phase, submit first)', () => {
    writeProject(repo, {
      [MAIN_FILE]: releaseMain('  - name: finish\n    where: { type: [decision-log], status: [draft] }\n    actions:\n      - memory.submit\n'),
    });
    expect(only(diagnosticsAtHead(repo), CAPTURES)).toEqual([]);
  });
});

describe('task-412 — E_PHASE_SCOPE_ONLY_UNSELECTED (loader row; spec-003 § Diagnostics)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  function errorsOf(phases: string): Diag[] {
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/main.yaml\n');
    writeFixtureFile(repo, `.wingfoil/${MAIN_FILE}`, `name: main\nkind: main\nphases:\n${phases}`);
    try {
      loadWorkflowsYaml(repo);
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      return (err as { diagnostics: Diag[] }).diagnostics.filter((d) => d.code === 'E_PHASE_SCOPE_ONLY_UNSELECTED');
    }
    throw new Error('expected loadWorkflowsYaml to throw');
  }

  const row = (path: string, message: string): Diag => ({ code: 'E_PHASE_SCOPE_ONLY_UNSELECTED', severity: 'error', file: MAIN_FILE, path, message });

  it('red-first: scope_only on a phase with no selection', () => {
    expect(errorsOf('  - name: a\n    scope_only: { decision-log: [ready] }\n')).toEqual([
      row('phases[0].scope_only', 'scope_only needs a selection (where without iterate_over)'),
    ]);
  });

  it('red-first: a type the selection does not select', () => {
    expect(errorsOf('  - name: a\n    where: { type: [decision-log], status: [ready] }\n    scope_only: { adr: [ready] }\n')).toEqual([
      row('phases[0].scope_only.adr', "scope_only names type 'adr', which the selection does not select"),
    ]);
  });

  it('red-first: a status the selection does not select, for a selected type', () => {
    expect(errorsOf('  - name: a\n    where: { type: [decision-log], status: [ready] }\n    scope_only: { decision-log: [draft] }\n')).toEqual([
      row('phases[0].scope_only.decision-log', "scope_only names status 'draft', which the selection does not select"),
    ]);
  });

  it('red-first: a well-formed key (a status string or a list) loads without that error', () => {
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/main.yaml\n');
    writeFixtureFile(
      repo,
      `.wingfoil/${MAIN_FILE}`,
      'name: main\nkind: main\nphases:\n  - name: a\n    where: { type: [decision-log, bug], status: [ready, open] }\n    scope_only: { decision-log: ready, bug: [open] }\n',
    );
    const result = loadWorkflowsYaml(repo) as unknown as { workflows: ReadonlyArray<{ phases: ReadonlyArray<Record<string, unknown>> }> };
    expect(result.workflows[0]!.phases[0]!['scope_only']).toEqual({ 'decision-log': 'ready', bug: ['open'] });
  });
});

// ---- evidence: what a scope-only entry is and is not ---------------------------------------------------------------

const BACKLOG_SCOPE = `name: backlog
kind: main
phases:
  - name: build
    where: { type: [decision-log], status: [ready] }
    scope_only: { decision-log: [ready] }
    actions:
      - 'memory.add(type: task)'
`;

const BACKLOG_PLAIN = BACKLOG_SCOPE.replace('    scope_only: { decision-log: [ready] }\n', '');

const MIXED = `name: mixed
kind: main
phases:
  - name: build
    where: { type: [decision-log, bug], status: [ready, triaged] }
    scope_only: { decision-log: [ready] }
    actions:
      - 'memory.add(type: task)'
`;

const ONLY_SCOPE = `name: only-scope
kind: main
phases:
  - name: sweep
    where: { type: [decision-log], status: [ready] }
    scope_only: { decision-log: [ready] }
    actions:
      - agent.execute
`;

function doc(type: string, id: string, status: string, extra = ''): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;
}

const planFile = (id: string, workflow: string, status: string, element = ''): string =>
  doc('plan', id, status, `workflow: "${workflow}"\nphase: ""\nelement: "${element}"\nparent: ""\n`);

function commit(root: string, files: Record<string, string>, subject: string, trailers: Record<string, string> = {}): string {
  for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
  git(root, ['add', '-A']);
  const block = Object.entries(trailers)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
  git(root, ['commit', '--allow-empty', '--quiet', '-m', subject, ...(block === '' ? [] : ['-m', block])]);
  return git(root, ['rev-parse', 'HEAD']).trim();
}

function start(root: string, id: string, workflow: string, element = ''): void {
  commit(root, { [`docs/plans/${id}.md`]: planFile(id, workflow, 'draft', element) }, `wf(plan): add ${id}`, { 'WingFoil-Start': workflow });
  commit(root, { [`docs/plans/${id}.md`]: planFile(id, workflow, 'active', element) }, `wf(plan): submit ${id}`);
}

function instance(root: string, id: string): InstanceDeduction {
  const found = deduceWorkflowStateAtHead(root).instances.find((entry) => entry.instance.id === id);
  if (!found) throw new Error(`no instance ${id}`);
  return found;
}

/** The frontier's step keys without their `@<type>:<id>` scope suffix. */
const keys = (value: InstanceDeduction): string[] => value.frontier.map((step) => step.key.split('@')[0]!);
const missing = (value: InstanceDeduction): string[] => [...((value.frontier[0] as unknown as { evidence: { missing: string[] } }).evidence.missing)];

describe('task-412 AC 2 and points 3, 4 (spec-017 §4.3) — a scope-only entry is no `selection` evidence', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo, {
      'workflows/custom/backlog.yaml': BACKLOG_SCOPE,
      'workflows/custom/backlog-plain.yaml': BACKLOG_PLAIN.replace('name: backlog', 'name: backlog-plain'),
      'workflows/custom/mixed.yaml': MIXED,
      'workflows/custom/only-scope.yaml': ONLY_SCOPE,
    });
    commit(repo, { 'docs/dls/dl-1.md': doc('decision-log', 'dl-1', 'ready') }, 'wf(decision-log): add dl-1');
  });
  afterEach(() => removeTempDir(repo));

  const addTask = (id: string, instanceId: string, step: string): void => {
    commit(repo, { [`docs/tasks/${id}.md`]: doc('task', id, 'draft') }, `wf(task): add ${id}`, { 'WingFoil-Instance': instanceId, 'WingFoil-Step': step });
  };

  it('red-first: point 4 — nothing created while a scope-only entry matches: the phase stays open on `created`, not on `selection`', () => {
    start(repo, 'backlog-1-plan', 'backlog');
    const found = instance(repo, 'backlog-1-plan');
    expect(keys(found)).toEqual(['backlog.build']);
    expect(missing(found)).toContain('created');
    expect(missing(found)).not.toContain('selection');
  });

  it('red-first: once the step created its task, the ready decision-log no longer holds the phase', () => {
    start(repo, 'backlog-1-plan', 'backlog');
    addTask('task-1', 'backlog-1-plan', 'backlog.build');
    expect(keys(instance(repo, 'backlog-1-plan'))).toEqual([]);
  });

  it('characterization: without the key the same ready decision-log is `selection` evidence and holds the phase after the task exists', () => {
    start(repo, 'backlog-plain-1-plan', 'backlog-plain');
    addTask('task-1', 'backlog-plain-1-plan', 'backlog-plain.build');
    const found = instance(repo, 'backlog-plain-1-plan');
    expect(keys(found)).toEqual(['backlog-plain.build']);
    expect(missing(found)).toContain('selection');
  });

  it('red-first: an entry the key does not name (a triaged bug) still holds the phase', () => {
    commit(repo, { 'docs/bugs/bug-1.md': doc('bug', 'bug-1', 'triaged') }, 'wf(bug): add bug-1');
    start(repo, 'mixed-1-plan', 'mixed');
    addTask('task-1', 'mixed-1-plan', 'mixed.build');
    const found = instance(repo, 'mixed-1-plan');
    expect(keys(found)).toEqual(['mixed.build']);
    expect(missing(found)).toContain('selection');
  });

  it('red-first: point 3 — a selection whose every entry is scope only is no evidence, so a phase with nothing else needs a record', () => {
    start(repo, 'only-scope-1-plan', 'only-scope');
    const found = instance(repo, 'only-scope-1-plan');
    expect(keys(found)).toEqual(['only-scope.sweep']);
    expect(missing(found)).toContain('record');
    expect(missing(found)).not.toContain('selection');
  });

  it("red-first: point 5 — `workflow show` prints the key when the phase declares it", async () => {
    const op = CORE_MODULES.find((m) => m.name === 'workflow')!.operations['workflowShow']!;
    const result = await op.fn({ root: repo, positional: 'backlog' });
    expect(JSON.stringify(result)).toContain('scope_only');
  });
});

// ---- the start of an instance bound to an element (bug-335, point 6) ----------------------------------------------

const APPROVE_FIRST = `name: approve-first
kind: main
element: task
phases:
  - name: approve
    actions:
      - memory.approve
`;

const SUBMIT_FIRST = `name: submit-first
kind: main
element: task
phases:
  - name: submit
    actions:
      - memory.submit
`;

const SUBMIT_THEN_APPROVE = `name: two-step
kind: main
element: task
phases:
  - name: submit
    actions:
      - memory.submit
  - name: approve
    actions:
      - memory.approve
`;

describe('task-412 AC 6 and point 6 (bug-335; spec-017 §4.4) — the start state of an instance bound to an element', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo, {
      'workflows/custom/approve-first.yaml': APPROVE_FIRST,
      'workflows/custom/submit-first.yaml': SUBMIT_FIRST,
      'workflows/custom/two-step.yaml': SUBMIT_THEN_APPROVE,
    });
  });
  afterEach(() => removeTempDir(repo));

  const task = (status: string): Record<string, string> => ({ 'docs/tasks/task-1.md': doc('task', 'task-1', status) });

  it('red-first: the load check raises no W_PHASE_EXIT_STATE_UNDETERMINED for a first phase that approves — some state lets it apply', () => {
    expect(only(diagnosticsAtHead(repo), UNDETERMINED).filter((d) => d.path.startsWith('phases[0]'))).toEqual([]);
  });

  it('red-first: started on an element at the gate, the approve is determined and completes the phase with no record', () => {
    commit(repo, task('pending'), 'wf(task): add task-1');
    start(repo, 'approve-first-1-plan', 'approve-first', 'task-1');
    expect(keys(instance(repo, 'approve-first-1-plan'))).toEqual(['approve-first.approve']);
    commit(repo, task('backlog'), 'wf(task): approve task-1 [pending → backlog]');
    expect(keys(instance(repo, 'approve-first-1-plan'))).toEqual([]);
  });

  it('red-first: started on an element still in `draft`, the start is the earliest state that applies (the gate), and the approve completes it', () => {
    commit(repo, task('draft'), 'wf(task): add task-1');
    start(repo, 'approve-first-1-plan', 'approve-first', 'task-1');
    commit(repo, task('pending'), 'wf(task): submit task-1');
    commit(repo, task('backlog'), 'wf(task): approve task-1 [pending → backlog]');
    expect(keys(instance(repo, 'approve-first-1-plan'))).toEqual([]);
  });

  it('red-first: the seed is the start commit\'s status — an element moved after the start keeps it (approved, then moved on)', () => {
    commit(repo, task('pending'), 'wf(task): add task-1');
    start(repo, 'approve-first-1-plan', 'approve-first', 'task-1');
    commit(repo, task('backlog'), 'wf(task): approve task-1 [pending → backlog]');
    commit(repo, task('in-progress'), 'wf(task): start task-1 [backlog → in-progress]');
    expect(keys(instance(repo, 'approve-first-1-plan'))).toEqual([]);
  });

  it('characterization: a first phase that submits, started past draft, reads as before the change (the type\'s first state is used)', () => {
    commit(repo, task('pending'), 'wf(task): add task-1');
    start(repo, 'submit-first-1-plan', 'submit-first', 'task-1');
    // draft → pending is the phase's exit; the element is already at pending, so the phase is complete.
    expect(keys(instance(repo, 'submit-first-1-plan'))).toEqual([]);
  });

  it('red-first: a workflow no state of the machine determines still raises the warning at load (the static computation stays)', () => {
    writeProject(repo, { 'workflows/custom/undetermined.yaml': 'name: undetermined\nkind: main\nelement: task\nphases:\n  - name: a\n    actions:\n      - memory.approve\n  - name: b\n    actions:\n      - memory.approve\n' });
    expect(only(diagnosticsAtHead(repo), UNDETERMINED).map((d) => d.path)).toContain('phases[1].actions[0]');
  });
});
