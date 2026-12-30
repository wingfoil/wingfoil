/**
 * task-407 (`bug-293`, `bug-305`, `bug-441`, `bug-421`, `bug-436`) — the workflow loader's and the bindings' misuse reported as
 * diagnostics (`spec-003-workflows-yaml-schema` § Diagnostics; the design ruled D1 (b), D2 to D5 (a)). Written black-box from
 * the task's acceptance criteria and the design's tables, before the implementation (`dl-134` §1).
 *
 * - AC 1 (red-first, D1 (b)): under a Memory `iterate_over: T`, a `where.type` value other than `T` is
 *   `E_PHASE_WHERE_TYPE_MISMATCH`, one per value; an empty list is the same code. Characterization: `T` itself, a `{…}` value
 *   and a collection `iterate_over` raise nothing.
 * - AC 2 (red-first, D2 (a)): a selection with `type: []` is `E_PHASE_SELECTION_UNTYPED`.
 * - AC 3 (red-first, D3 (a)): an unknown key under `fallback` is `E_VALIDATION` with WingFoil's own message.
 * - AC 4 (red-first, D4 (a)): an unknown key in `produces`, `approval` and `awaits` reports WingFoil's own whole message.
 * - AC 5 (red-first): `args` with `manual: true` on an action binding is refused; a check and a `run` action keep their rows.
 * - AC 6 (red-first, D5 (a)): `W_BINDING_KEY_UNUSED` for each binding key no loaded workflow names.
 *
 * AC 7 (a bad file neither startable nor includable) is `test/cli/workflow-bad-file-reads.integration.test.ts`.
 */
import { loadWorkflowRegistryAtRev } from '../../src/core';
import { ValidationError } from '../../src/validation';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

interface Diag {
  code: string;
  severity: string;
  file: string;
  path: string;
  message: string;
}

const MAIN_FILE = 'workflows/custom/main.yaml';
const SUB_FILE = 'workflows/custom/sub.yaml';
const BINDINGS_FILE = '.wingfoil/workflows/bindings.yaml';

const MEMORY_YAML = `version: 1.0
types:
  task:
    path: "docs/tasks/{id}.md"
    template:
      frontmatter:
        required: [ title ]
      file: "memory/templates/task.md"
    states:
      sequence: [ draft, pending, backlog, in-progress, in-review, approved, done ]
      gates:
        pending:   { reject: draft }
        in-review: { reject: in-progress }
      waiting: [ backlog, approved ]
  bug:
    path: "docs/bugs/{id}.md"
    states:
      sequence: [ draft, open, triaged, closed ]
      gates:
        open: { reject: closed }
      waiting: [ triaged ]
`;

const TASK_TEMPLATE = '---\nid: ""\ntype: task\ntitle: ""\nstatus: draft\nrelease: ""\n---\n\n## Body\n';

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
      email: roberto@example.invalid
      roles: [ approver ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
`;

/** A repository with the fixture configuration, `workflows` as `{ file: body }` and an optional bindings file, all committed. */
function writeProject(root: string, workflows: Record<string, string>, bindings?: string): void {
  const include = Object.keys(workflows)
    .map((file) => `  - ${file}\n`)
    .join('');
  writeFixtureFile(root, '.wingfoil/workflows.yaml', `version: 1.0\ninclude:\n${include}`);
  for (const [file, body] of Object.entries(workflows)) writeFixtureFile(root, `.wingfoil/${file}`, body);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/memory/templates/task.md', TASK_TEMPLATE);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  if (bindings !== undefined) writeFixtureFile(root, BINDINGS_FILE, bindings);
  commitAll(root, 'fixture');
}

/** The registry's full ordered diagnostics at `HEAD`, whether the load succeeds or throws. */
function diagnosticsAtHead(root: string): Diag[] {
  try {
    return [...(loadWorkflowRegistryAtRev(root, 'HEAD').diagnostics as Diag[])];
  } catch (err) {
    expect(err).toBeInstanceOf(ValidationError);
    return [...(err as { diagnostics: Diag[] }).diagnostics];
  }
}

const brief = (diagnostics: readonly Diag[], code: string): string[] =>
  diagnostics.filter((d) => d.code === code).map((d) => `${d.severity} ${d.path}: ${d.message}`);

const SUB = 'name: sub\nincludable: true\nphases:\n  - name: go\n';

/** A `main` whose first phase iterates `iterate_over` with the `where` body given. */
function iterating(iterateOver: string, whereBody: string): Record<string, string> {
  return {
    [MAIN_FILE]: `name: main\nstartable: true\nphases:\n  - name: loop\n    include: sub\n    iterate_over: ${iterateOver}\n    where: { ${whereBody} }\n`,
    [SUB_FILE]: SUB,
  };
}

describe('task-407 AC 1 — where.type under a Memory iterate_over (bug-293, D1 (b))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  it.each([
    ['another memory type', 'type: bug', ['error phases[0].where.type: where.type \'bug\' is not the iterated type \'task\'']],
    ['an unknown type', 'type: tsak', ['error phases[0].where.type: where.type \'tsak\' is not the iterated type \'task\'']],
    ['a list, one wrong value, at its index', 'type: [task, bug]', ['error phases[0].where.type[1]: where.type \'bug\' is not the iterated type \'task\'']],
    ['an empty list', 'type: []', ['error phases[0].where.type: where.type is an empty list: it matches no task']],
  ])('%s is E_PHASE_WHERE_TYPE_MISMATCH', (_name, where, expected) => {
    writeProject(repo, iterating('task', where));
    expect(brief(diagnosticsAtHead(repo), 'E_PHASE_WHERE_TYPE_MISMATCH')).toEqual(expected);
  });

  it.each([
    ['type: task'],
    ['type: [task]'],
    ['type: "{element.type}"'],
  ])('characterization: `%s` raises no E_PHASE_WHERE_TYPE_MISMATCH', (where) => {
    writeProject(repo, iterating('task', where));
    expect(brief(diagnosticsAtHead(repo), 'E_PHASE_WHERE_TYPE_MISMATCH')).toEqual([]);
  });

  it('characterization: a collection iterate_over keeps `type` as an entry field — no diagnostic', () => {
    writeProject(repo, iterating('dna:modules', 'type: bug'));
    expect(brief(diagnosticsAtHead(repo), 'E_PHASE_WHERE_TYPE_MISMATCH')).toEqual([]);
  });
});

describe('task-407 AC 2 — a selection whose type is an empty list (bug-293, D2 (a))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  it('where: { type: [] } without iterate_over is E_PHASE_SELECTION_UNTYPED at phases[0].where.type', () => {
    writeProject(repo, { [MAIN_FILE]: 'name: main\nstartable: true\nphases:\n  - name: pick\n    where: { type: [] }\n' });
    expect(brief(diagnosticsAtHead(repo), 'E_PHASE_SELECTION_UNTYPED')).toEqual([
      'error phases[0].where.type: a selection (where without iterate_over) names at least one type: its type key is an empty list',
    ]);
  });

  it('characterization: a selection with a type raises no E_PHASE_SELECTION_UNTYPED', () => {
    writeProject(repo, { [MAIN_FILE]: 'name: main\nstartable: true\nphases:\n  - name: pick\n    where: { type: task }\n' });
    expect(brief(diagnosticsAtHead(repo), 'E_PHASE_SELECTION_UNTYPED')).toEqual([]);
  });
});

describe('task-407 AC 3, AC 4 — an unknown key reports WingFoil\'s own message (bug-305, bug-441, D3 (a), D4 (a))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  const validation = (body: string): string[] => {
    writeProject(repo, { [MAIN_FILE]: `name: main\nstartable: true\nphases:\n${body}` });
    return brief(diagnosticsAtHead(repo), 'E_VALIDATION');
  };

  it('AC 3: fallback with a stray `actions` list is E_VALIDATION naming the key and the rule', () => {
    expect(
      validation('  - name: start\n  - name: review\n    fallback: { step: start, actions: [ "memory.park" ] }\n'),
    ).toEqual([
      "error phases[1].fallback: fallback takes only step and set_state (unknown key 'actions'): the reject path's actions go first in the fallback step's own actions",
    ]);
  });

  it('AC 3: characterization — fallback with step and set_state loads without E_VALIDATION', () => {
    expect(validation('  - name: start\n  - name: review\n    fallback: { step: start, set_state: backlog }\n')).toEqual([]);
  });

  it('AC 4: an unknown key in a produces entry', () => {
    expect(validation("  - name: a\n    produces:\n      - { type: task, path: 'docs/x.md', extra: 1 }\n")).toEqual([
      "error phases[0].produces[0]: a produces entry must be a path or { type, path } with no other key (unknown key 'extra')",
    ]);
  });

  it('AC 4: a produces entry without path', () => {
    expect(validation('  - name: a\n    produces:\n      - { type: task }\n')).toEqual([
      'error phases[0].produces[0]: a produces entry must be a path or { type, path } with no other key',
    ]);
  });

  it('AC 4: an unknown key in an approval', () => {
    expect(validation('  - name: a\n    approval: { by_role: approver, extra: 1 }\n')).toEqual([
      "error phases[0].approval: approval must be either { by_role } or { by_person } with no other key (unknown key 'extra')",
    ]);
  });

  it('AC 4: an approval with both keys', () => {
    expect(validation('  - name: a\n    approval: { by_role: approver, by_person: Roberto }\n')).toEqual([
      'error phases[0].approval: approval must be either { by_role } or { by_person } with no other key',
    ]);
  });

  it('AC 4: an unknown key in awaits', () => {
    expect(validation('  - name: a\n    awaits: { party: a vendor, evidence: vendor.ack, extra: 1 }\n')).toEqual([
      "error phases[0].awaits: awaits takes only party and evidence (unknown key 'extra')",
    ]);
  });

  it('AC 4: characterization — every valid form loads without E_VALIDATION', () => {
    expect(
      validation(
        "  - name: a\n    produces:\n      - 'docs/x.md'\n      - { type: task, path: 'docs/y.md' }\n    approval: { by_role: approver }\n  - name: b\n    approval: { by_person: Roberto }\n    awaits: { party: a vendor, evidence: vendor.ack }\n",
      ),
    ).toEqual([]);
  });
});

describe('task-407 AC 5 — args does not apply to a manual action binding (bug-421)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  const MAIN = { [MAIN_FILE]: 'name: main\nstartable: true\nphases:\n  - name: a\n    actions: [ "demo.act" ]\n' };

  it('{ manual: true, args } on an action is E_VALIDATION at actions.<token>.args', () => {
    writeProject(repo, MAIN, 'version: 1.0\nactions:\n  demo.act: { manual: true, args: { k: x } }\n');
    expect(brief(diagnosticsAtHead(repo), 'E_VALIDATION')).toEqual(['error actions.demo.act.args: args does not apply to a manual action binding']);
  });

  it('characterization: a run action with args loads without E_VALIDATION', () => {
    writeProject(repo, MAIN, 'version: 1.0\nactions:\n  demo.act: { run: [ node, act.cjs ], args: { k: x } }\n');
    expect(brief(diagnosticsAtHead(repo), 'E_VALIDATION')).toEqual([]);
  });

  it('characterization: a manual action without args loads without E_VALIDATION', () => {
    writeProject(repo, MAIN, 'version: 1.0\nactions:\n  demo.act: { manual: true }\n');
    expect(brief(diagnosticsAtHead(repo), 'E_VALIDATION')).toEqual([]);
  });
});

describe('task-407 AC 6 — W_BINDING_KEY_UNUSED (bug-436, D5 (a))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  const WORKFLOW =
    'name: main\nstartable: true\nphases:\n  - name: a\n    actions: [ "demo.act" ]\n    checks:\n      pre: [ "demo.used" ]\n  - name: b\n    awaits: { party: a vendor, evidence: vendor.ack }\n';

  it('reports each dead check and action key as a warning on the bindings file, in file order', () => {
    writeProject(
      repo,
      { [MAIN_FILE]: WORKFLOW },
      'version: 1.0\nchecks:\n  demo.used: { manual: true }\n  demo.dead1: { manual: true }\n  demo.dead2: { manual: true }\n  vendor.ack: { manual: true }\nactions:\n  demo.act: { manual: true }\n  demo.deadact: { manual: true }\n',
    );
    const diagnostics = diagnosticsAtHead(repo);
    expect(brief(diagnostics, 'W_BINDING_KEY_UNUSED')).toEqual([
      "warning checks.demo.dead1: check binding 'demo.dead1' names no check token of a loaded workflow",
      "warning checks.demo.dead2: check binding 'demo.dead2' names no check token of a loaded workflow",
      "warning actions.demo.deadact: action binding 'demo.deadact' names no action token of a loaded workflow",
    ]);
    for (const d of diagnostics.filter((x) => x.code === 'W_BINDING_KEY_UNUSED')) expect(d.file).toMatch(/bindings\.yaml$/);
  });

  it('a key in the wrong section is dead: an action token bound under checks', () => {
    writeProject(repo, { [MAIN_FILE]: WORKFLOW }, 'version: 1.0\nchecks:\n  demo.used: { manual: true }\n  vendor.ack: { manual: true }\n  demo.act: { manual: true }\n');
    expect(brief(diagnosticsAtHead(repo), 'W_BINDING_KEY_UNUSED')).toEqual([
      "warning checks.demo.act: check binding 'demo.act' names no check token of a loaded workflow",
    ]);
  });

  it('D5 (a): a key whose token exists only in a workflow the manifest does not include warns', () => {
    writeProject(repo, { [MAIN_FILE]: WORKFLOW }, 'version: 1.0\nchecks:\n  demo.used: { manual: true }\n  vendor.ack: { manual: true }\n  only.elsewhere: { manual: true }\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/left-out.yaml', 'name: left-out\nstartable: true\nphases:\n  - name: z\n    checks:\n      pre: [ "only.elsewhere" ]\n');
    commitAll(repo, 'a workflow file the manifest leaves out');
    expect(brief(diagnosticsAtHead(repo), 'W_BINDING_KEY_UNUSED')).toEqual([
      "warning checks.only.elsewhere: check binding 'only.elsewhere' names no check token of a loaded workflow",
    ]);
  });

  it('characterization: a key used only by awaits.evidence, or by checks.pre/post, does not warn', () => {
    writeProject(
      repo,
      { [MAIN_FILE]: WORKFLOW.replace('pre: [ "demo.used" ]', 'pre: [ "demo.used" ]\n      post: [ "demo.post(note: x)" ]') },
      'version: 1.0\nchecks:\n  demo.used: { manual: true }\n  demo.post: { manual: true }\n  vendor.ack: { manual: true }\nactions:\n  demo.act: { manual: true }\n',
    );
    expect(brief(diagnosticsAtHead(repo), 'W_BINDING_KEY_UNUSED')).toEqual([]);
  });
});
