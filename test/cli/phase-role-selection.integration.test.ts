/**
 * task-418 (`dl-229`), ACs 2–6 — a phase's role selected by a field of its element, on the compiled CLI with the fake
 * adapter, from the registered operations and the amended specs (`spec-003` Layer 2, `spec-017` §2 and §6.2,
 * `spec-016` §3.2 and §3.7), the design's table and the approver's six points of 2026-12-30. Written without reading
 * the implementation (`dl-134` §1).
 *
 * All red-first: the object form of `role` does not exist yet, so a loader refuses it. The one characterization case is
 * the plain string role, which keeps today's meaning (AC 2).
 *
 * Wire shapes are those of `spec-017` §8: `Step.role`, `Step.roleSelection { field, value, by }`; `workflow next` prints
 * `selected by <field>: <value>`, ` (default)`, `selected by default: field '<field>' has no value` and
 * `(unresolved: field '<field>')` (§6.2).
 */
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { commitAll, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { TASK_ID } from '../agent/helpers/agent-execute-fixture';
import { elementWithStatus, RELEASE_ID, SIBLING_ID, seedStep, startInstance, STEP_WORKFLOWS } from '../agent/helpers/agent-execute-step-fixture';
import { CLI_ENTRY, spawnCapture } from './helpers/spawn-cli';

const repos: string[] = [];
const scratch: string[] = [];
afterAll(() => {
  for (const repo of repos) removeTempDir(repo);
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

interface Run {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly fake: string[][];
}

function cli(repo: string, args: readonly string[]): Run {
  const tmp = mkdtempSync(join(tmpdir(), 'wf-role-sel-'));
  scratch.push(tmp);
  const recordFile = join(tmp, 'fake.jsonl');
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_(AUTHOR|COMMITTER)_|WINGFOIL_FAKE_AGENT_)/.test(name)));
  const run = spawnCapture(process.execPath, [CLI_ENTRY, ...args], {
    cwd: repo,
    env: { ...inherited, TMPDIR: tmp, TMP: tmp, TEMP: tmp, WINGFOIL_FAKE_AGENT_RECORD: recordFile },
  });
  const fake = existsSync(recordFile)
    ? readFileSync(recordFile, 'utf-8').split('\n').filter((line) => line !== '').map((line) => (JSON.parse(line) as { argv: string[] }).argv)
    : [];
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, fake };
}

const both = (run: Run): string => `${run.stdout}\n${run.stderr}`;

const FEATURE_FIX = '{ by_field: kind, cases: { feature: developer, fix: reviewer } }';
const WITH_DEFAULT = '{ by_field: kind, cases: { feature: developer, fix: reviewer }, default: developer }';

const delivery = (): string => `name: delivery
startable: true
element: release
description: "Deliver one release"
phases:
  - name: build
    iterate_over: task
    where: { status: [ backlog ] }
    include: pickloop
`;

const pickloop = (role: string, extra = ''): string => `name: pickloop
includable: true
element: task
phases:
  - name: implement
    role: ${role}
${extra}    actions:
      - agent.execute
`;

/** The fixture with `delivery-1` open over two backlog tasks whose `kind` is given (`null`: no such field). */
function project(role: string, kinds: { first: string | null; second: string | null }, extra = ''): string {
  const workflows = { ...STEP_WORKFLOWS, 'workflows/custom/delivery.yaml': delivery(), 'workflows/custom/pickloop.yaml': pickloop(role, extra) };
  const repo = seedStep((dir) => {
    const write = (id: string, kind: string | null): void =>
      writeFixtureFile(dir, `docs/04_memory/v0.1/${id}.md`, elementWithStatus('task', id, 'backlog', '## Description\n\nA task.\n\n## Execution Notes', `${kind === null ? '' : `kind: "${kind}"\n`}bug: []\n`));
    write(TASK_ID, kinds.first);
    write(SIBLING_ID, kinds.second);
  }, workflows);
  repos.push(repo);
  startInstance(repo, 'delivery-1', 'delivery', RELEASE_ID);
  return repo;
}

interface StepView {
  key: string;
  role: string | null;
  agentRole?: boolean;
  roleSelection: { field: string; value: string | null; by: 'case' | 'default' | null } | null;
}

/** Every frontier step `workflow next` reports, by element id. */
function stepsOf(repo: string): { byTask: Record<string, StepView>; run: Run } {
  const run = cli(repo, ['workflow', 'next', '--format', 'json']);
  const parsed = JSON.parse(run.stdout) as { next: StepView; more: StepView[] };
  const byTask: Record<string, StepView> = {};
  for (const step of [parsed.next, ...parsed.more]) byTask[step.key.slice(step.key.indexOf('@task:') + '@task:'.length)] = step;
  return { byTask, run };
}

const stepKey = (task: string): string => `pickloop.implement@task:${task}`;

describe('task-418 AC 2 — the loader reads the object form and still reads a string', () => {
  it('characterization: a plain string role keeps its meaning', () => {
    const repo = project('developer', { first: 'feature', second: 'fix' });
    const { byTask, run } = stepsOf(repo);
    expect(run.status).toBe(0);
    expect(byTask[TASK_ID]).toMatchObject({ role: 'developer', agentRole: true });
    expect(byTask[SIBLING_ID]).toMatchObject({ role: 'developer', agentRole: true });
  });

  it('red-first: the step of a plain string role reports roleSelection null (spec-017 §6.2, §8)', () => {
    const { byTask } = stepsOf(project('developer', { first: 'feature', second: 'fix' }));
    expect(byTask[TASK_ID]).toHaveProperty('roleSelection', null);
  });

  it('a well-formed selection, with and without default, loads', () => {
    for (const role of [FEATURE_FIX, WITH_DEFAULT]) {
      const repo = project(role, { first: 'feature', second: 'fix' });
      const run = cli(repo, ['workflow', 'show', 'pickloop', '--format', 'json']);
      expect([run.status, run.stderr]).toEqual([0, '']);
    }
  });

  it.each([
    ['an unknown key', '{ by_field: kind, cases: { feature: developer }, extra: x }', "role must be a role name or { by_field, cases, default } with no other key (unknown key 'extra')"],
    ['a missing by_field', '{ cases: { feature: developer } }', 'role must be a role name or { by_field, cases, default } with no other key'],
    ['an empty cases', '{ by_field: kind, cases: {} }', 'role.cases must map at least one value to a role'],
    ['a cases that is not a map', '{ by_field: kind, cases: [ developer ] }', 'role must be a role name or { by_field, cases, default } with no other key'],
  ])('%s is E_VALIDATION at phases[0].role, with WingFoil\'s own message', (_name, role, message) => {
    const repo = project(role, { first: 'feature', second: 'fix' });
    const run = cli(repo, ['workflow', 'show', 'pickloop', '--format', 'json']);
    expect(run.status).not.toBe(0);
    expect(both(run)).toContain('E_VALIDATION');
    expect(both(run)).toContain('phases[0].role');
    expect(both(run)).toContain(message);
  });

  it('one E_PHASE_ROLE_UNKNOWN per entry naming an unknown role, at its path; a role named twice is counted once', () => {
    const repo = project('{ by_field: kind, cases: { feature: ghost, fix: ghost, other: developer }, default: phantom }', { first: 'feature', second: 'fix' });
    const run = cli(repo, ['workflow', 'show', 'pickloop', '--format', 'json']);
    expect(run.status).not.toBe(0);
    const text = both(run);
    expect(text).toContain('phases[0].role.cases.feature');
    expect(text).toContain('phases[0].role.cases.fix');
    expect(text).toContain('phases[0].role.default');
    expect(text).not.toContain('phases[0].role.cases.other');
    expect(text.match(/E_PHASE_ROLE_UNKNOWN/g)).toHaveLength(3);
  });

  it('a reviewer case with mode: resume is E_PHASE_MODE_NOT_INDEPENDENT', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' }, '    mode: resume\n');
    const run = cli(repo, ['workflow', 'show', 'pickloop', '--format', 'json']);
    expect(run.status).not.toBe(0);
    expect(both(run)).toContain('E_PHASE_MODE_NOT_INDEPENDENT');
    expect(both(run)).toContain('reviewer');
  });
});

describe('task-418 AC 3 — workflow next resolves the role from the element, at the commit it reads', () => {
  it('two tasks at one phase, one role each, and the field that chose it', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' });
    const { byTask } = stepsOf(repo);
    expect(byTask[TASK_ID]).toMatchObject({ role: 'developer', agentRole: true, roleSelection: { field: 'kind', value: 'feature', by: 'case' } });
    expect(byTask[SIBLING_ID]).toMatchObject({ role: 'reviewer', agentRole: true, roleSelection: { field: 'kind', value: 'fix', by: 'case' } });
    const text = cli(repo, ['workflow', 'next']).stdout;
    expect(text).toContain('selected by kind: feature');
    expect(text).toContain('selected by kind: fix');
  });

  it('a value no case names takes the default, and next says so', () => {
    const repo = project(WITH_DEFAULT, { first: 'chore', second: 'fix' });
    const { byTask, run } = stepsOf(repo);
    expect(byTask[TASK_ID]).toMatchObject({ role: 'developer', roleSelection: { field: 'kind', value: 'chore', by: 'default' } });
    expect(run.status).toBe(0);
    expect(cli(repo, ['workflow', 'next']).stdout).toContain('selected by kind: chore (default)');
  });

  it('point 1: a field with no value takes the default and next names the field (a misspelt by_field is seen)', () => {
    const repo = project(WITH_DEFAULT, { first: null, second: 'fix' });
    const { byTask } = stepsOf(repo);
    expect(byTask[TASK_ID]).toMatchObject({ role: 'developer', roleSelection: { field: 'kind', value: null, by: 'default' } });
    expect(cli(repo, ['workflow', 'next']).stdout).toContain("selected by default: field 'kind' has no value");
  });

  it('the role follows a commit that changes the field', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' });
    expect(stepsOf(repo).byTask[TASK_ID]).toMatchObject({ role: 'developer' });
    writeFixtureFile(repo, `docs/04_memory/v0.1/${TASK_ID}.md`, elementWithStatus('task', TASK_ID, 'backlog', '## Description\n\nA task.\n\n## Execution Notes', 'kind: "fix"\nbug: []\n'));
    commitAll(repo, 'change kind');
    expect(stepsOf(repo).byTask[TASK_ID]).toMatchObject({ role: 'reviewer', roleSelection: { field: 'kind', value: 'fix', by: 'case' } });
  });

  it('--assigned-to filters on the resolved role', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' });
    const run = cli(repo, ['workflow', 'next', '--assigned-to', 'reviewer', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(stepKey(SIBLING_ID));
    expect(run.stdout).not.toContain(stepKey(TASK_ID));
  });
});

describe('task-418 AC 4 — no case and no default: an error naming the field, where a role is needed', () => {
  it.each([
    ['a value no case names', 'chore'],
    ['a field with no value', null],
  ])('%s: the step has role null, by null and the warning; next exits 0; agent execute refuses', (_name, kind) => {
    const repo = project(FEATURE_FIX, { first: kind, second: 'fix' });
    const { byTask, run } = stepsOf(repo);
    expect(run.status).toBe(0);
    expect(byTask[TASK_ID]).toMatchObject({ role: null, agentRole: false, roleSelection: { field: 'kind', value: kind, by: null } });
    expect(both(run)).toContain('W_PHASE_ROLE_UNRESOLVED');
    expect(both(run)).toContain("selects its role by field 'kind'");
    expect(cli(repo, ['workflow', 'next']).stdout).toContain("(unresolved: field 'kind')");

    const refused = cli(repo, ['agent', 'execute', '--step', stepKey(TASK_ID), '--dry-run', '--format', 'json']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("selects its role by field 'kind'");
    expect(refused.fake).toEqual([]);
  });

  it('--role gives the refused step a role', () => {
    const repo = project(FEATURE_FIX, { first: 'chore', second: 'fix' });
    const run = cli(repo, ['agent', 'execute', '--step', stepKey(TASK_ID), '--role', 'developer', '--dry-run', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ run: { role: 'developer', element: `task:${TASK_ID}` } });
  });

  it('only a frontier step gets the warning: the resolved sibling carries none', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' });
    expect(both(cli(repo, ['workflow', 'next', '--format', 'json']))).not.toContain('W_PHASE_ROLE_UNRESOLVED');
  });
});

describe('task-418 point 2 — D3: a phase with no bound element is unresolved, default or not', () => {
  const NO_ELEMENT = `name: floating
startable: true
phases:
  - name: wander
    role: ${WITH_DEFAULT}
    actions:
      - agent.execute
`;

  it('a phase bound to no element that declares a default', () => {
    const repo = seedStep(() => undefined, { ...STEP_WORKFLOWS, 'workflows/custom/floating.yaml': NO_ELEMENT });
    repos.push(repo);
    startInstance(repo, 'floating-1', 'floating');
    const run = cli(repo, ['workflow', 'next', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ next: { role: null, roleSelection: { field: 'kind', value: null, by: null } } });
    expect(both(run)).toContain("step floating.wander selects its role by field 'kind' but has no bound element");
  });

  it('a phase iterated over a dna: collection is bound to an entry, not to the element that encloses it', () => {
    const entries = `name: entries
startable: true
element: release
phases:
  - name: each
    iterate_over: dna:team.roles
    include: entry
`;
    const entry = `name: entry
includable: true
phases:
  - name: act
    role: ${WITH_DEFAULT}
    actions:
      - agent.execute
`;
    const repo = seedStep(() => undefined, { ...STEP_WORKFLOWS, 'workflows/custom/entries.yaml': entries, 'workflows/custom/entry.yaml': entry });
    repos.push(repo);
    startInstance(repo, 'entries-1', 'entries', RELEASE_ID);
    const run = cli(repo, ['workflow', 'next', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ next: { role: null, roleSelection: { by: null } } });
    expect(both(run)).toContain('has no bound element');
  });

  it('workflow tree --preview of a workflow that creates its element: role null, no warning', () => {
    const creating = `name: creating
startable: true
phases:
  - name: make
    role: developer
    actions:
      - 'memory.add(type: task)'
  - name: work
    role: ${WITH_DEFAULT}
    actions:
      - agent.execute
`;
    const repo = seedStep(() => undefined, { ...STEP_WORKFLOWS, 'workflows/custom/creating.yaml': creating });
    repos.push(repo);
    const run = cli(repo, ['workflow', 'tree', 'creating', '--preview', '--format', 'json']);
    expect(run.status).toBe(0);
    expect(both(run)).not.toContain('W_PHASE_ROLE_UNRESOLVED');
  });
});

describe('task-418 point 3 — workflow show keeps directives (empty for a selection) beside roleDirectives', () => {
  it('reports the role as declared and the directives of each role it names', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' });
    const run = cli(repo, ['workflow', 'show', 'pickloop', '--format', 'json']);
    expect(run.status).toBe(0);
    const text = run.stdout;
    const shown = JSON.parse(text) as { workflow: { phases: { name: string; role: unknown; directives: string[]; roleDirectives?: Record<string, string[]> }[] } };
    const phase = shown.workflow.phases.find((p) => p.name === 'implement')!;
    expect(phase.role).toEqual({ by_field: 'kind', cases: { feature: 'developer', fix: 'reviewer' } });
    expect(phase.directives).toEqual([]);
    expect(phase.roleDirectives).toMatchObject({ developer: expect.arrayContaining(['testing']), reviewer: expect.arrayContaining(['code-review']) });
  });
});

describe('task-418 AC 5 / AC 6 (P5.3.2) — agent execute runs the step under the resolved role', () => {
  it('two elements whose field differs run one phase under two roles, each with its role\'s directives', () => {
    const repo = project(FEATURE_FIX, { first: 'feature', second: 'fix' });
    const first = cli(repo, ['agent', 'execute', '--step', stepKey(TASK_ID), '--dry-run', '--format', 'json']);
    const second = cli(repo, ['agent', 'execute', '--step', stepKey(SIBLING_ID), '--dry-run', '--format', 'json']);
    expect([first.status, second.status]).toEqual([0, 0]);
    expect(JSON.parse(first.stdout)).toMatchObject({ run: { role: 'developer', element: `task:${TASK_ID}` } });
    expect(JSON.parse(second.stdout)).toMatchObject({ run: { role: 'reviewer', element: `task:${SIBLING_ID}` } });

    const launch = (task: string): string => {
      const run = cli(repo, ['agent', 'execute', '--step', stepKey(task)]);
      expect(run.status).toBe(0);
      const argv = run.fake.find((args) => args.includes('--prompt'))!;
      return argv[argv.indexOf('--prompt') + 1]!;
    };
    expect(launch(TASK_ID)).toContain(`act as role "developer" on element task:${TASK_ID}.`);
    expect(launch(SIBLING_ID)).toContain(`act as role "reviewer" on element task:${SIBLING_ID}.`);
  });
});
