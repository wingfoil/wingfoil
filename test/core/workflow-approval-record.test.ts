/**
 * task-390 AC 1 and AC 2 (`bug-559`; `spec-017` §4.8 "Records", §2 `W_APPROVAL_RECORD_REFUSED`; `spec-020` §4.10;
 * design rulings D1 (a), D2 (a)) — the deduction completes a phase that declares `approval:` from a
 * `workflow: finalize` record only when the record carries one `Approver:` line that the authority rule accepts
 * (role `approver`, naming the commit's author, who holds that role in the `dna.yaml` of the record's first parent).
 * Otherwise the phase stays current and finalizable, with one `W_APPROVAL_RECORD_REFUSED` warning per skipped record.
 *
 * AC 1 (classified a characterization at the design gate, then inverted by AC 2): the first case records, as a
 * comment and an assertion on the trailers alone, that the record of the defect is the one the suite writes; the
 * suite never pins the defect, it asserts AC 2's outcome.
 *
 * Black-box: `deduceWorkflowStateAtHead` through the `src/core` barrel, on fixture repositories whose records are
 * hand-written in the shape `workflow finalize` writes (`AGENTS.md` §5.1, `spec-017` §7.9).
 *
 * - red-first (AC 2): no line; a line with a role other than `approver`; an author without `approver` at the first
 *   parent; a line naming someone other than the author; two lines; a refused record followed by a valid one.
 * - characterization (AC 2): a valid record completes; it still does after its author loses the role in a later
 *   commit; the record of a checkpoint (a phase with no `approval:`) needs no line.
 */
import { deduceWorkflowStateAtHead, type Deduction, type InstanceDeduction } from '../../src/core';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1.0
types:
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const APPROVER = { name: 'WingFoil Test', email: 'wf-test@example.invalid' } as const;
const DEVELOPER = { name: 'Dev Eloper', email: 'dev@example.invalid' } as const;

const dnaYaml = (approverRoles: string): string => `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: ${APPROVER.name}
      email: ${APPROVER.email}
      roles: [ ${approverRoles} ]
    - name: ${DEVELOPER.name}
      email: ${DEVELOPER.email}
      roles: [ developer ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
`;

/** A main with an approval gate that holds no gate of Memory, then a checkpoint: both complete from records. */
const GATE_FLOW = `name: gate-flow
kind: main
phases:
  - name: sign-off
    role: approver
    approval: { by_role: approver }
  - name: wrap-up
    role: developer
`;

const INSTANCE = 'gate-1-plan';
const STEP = 'gate-flow.sign-off';

function planFile(status: string): string {
  return `---\nid: "${INSTANCE}"\ntype: plan\ntitle: "${INSTANCE}"\nstatus: ${status}\nworkflow: "gate-flow"\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Body\n`;
}

function writeProject(root: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/gate-flow.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/gate-flow.yaml', GATE_FLOW);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', dnaYaml('approver'));
  commitAll(root, 'fixture configuration');
  writeFixtureFile(root, `docs/plans/${INSTANCE}.md`, planFile('draft'));
  commitAll(root, `wf(plan): add ${INSTANCE}\n\nWingFoil-Start: gate-flow`);
  writeFixtureFile(root, `docs/plans/${INSTANCE}.md`, planFile('active'));
  commitAll(root, `wf(plan): submit ${INSTANCE}`);
}

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();

/** Write the record of `step`, as `workflow finalize` writes it, with `body` lines between the subject and the trailers. */
function writeRecord(root: string, step: string, bodyLines: readonly string[], author: { name: string; email: string } = APPROVER): string {
  const body = bodyLines.length === 0 ? [] : ['-m', bodyLines.join('\n')];
  git(root, [
    'commit',
    '--quiet',
    '--allow-empty',
    `--author=${author.name} <${author.email}>`,
    '-m',
    `workflow: finalize ${INSTANCE} ${step}`,
    ...body,
    '-m',
    `WingFoil-Phase: ${step} completed\nWingFoil-Instance: ${INSTANCE}`,
  ]);
  return head(root);
}

const line = (who: { name: string; email: string }, role: string): string => `Approver: ${who.name} <${who.email}> (${role})`;

function instance(root: string): InstanceDeduction {
  const found = deduceWorkflowStateAtHead(root).instances.find((entry) => entry.instance.id === INSTANCE);
  if (!found) throw new Error(`no instance ${INSTANCE}`);
  return found;
}

const keys = (value: InstanceDeduction): string[] => value.frontier.map((step) => step.key);
const refused = (deduction: Deduction) => deduction.diagnostics.filter((d) => d.code === 'W_APPROVAL_RECORD_REFUSED');

describe('task-390 AC 1 — the defect of bug-559 is a record with the trailers alone, and the suite asserts the outcome AC 2 requires', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
  });
  afterAll(() => removeTempDir(repo));

  it('a hand-written record with the WingFoil-Phase and WingFoil-Instance trailers and no Approver: line does not complete the approval phase', () => {
    expect(keys(instance(repo))).toEqual([STEP]);
    const sha = writeRecord(repo, STEP, []);
    // the record names the step and the instance exactly as workflow finalize does: only the line is missing
    expect(git(repo, ['log', '-1', '--format=%B', sha])).toContain(`WingFoil-Phase: ${STEP} completed`);
    expect(git(repo, ['log', '-1', '--format=%B', sha])).not.toContain('Approver:');
    expect(keys(instance(repo))).toEqual([STEP]);
  });
});

describe('task-390 AC 2 (bug-559; D1 (a), D2 (a)) — a record of an approval: phase counts only with an Approver: line the authority rule accepts', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
  });
  afterEach(() => removeTempDir(repo));

  it.each([
    ['no Approver: line', (): string[] => [], APPROVER, 'it has no Approver: line'],
    ['a line whose role is not approver', (): string[] => [line(APPROVER, 'developer')], APPROVER, null],
    ['an author who does not hold approver at the first parent', (): string[] => [line(DEVELOPER, 'approver')], DEVELOPER, null],
    ['a line naming someone other than the author', (): string[] => [line(DEVELOPER, 'approver')], APPROVER, null],
    ['two Approver: lines', (): string[] => [line(APPROVER, 'approver'), line(APPROVER, 'approver')], APPROVER, null],
  ])('%s: the step stays current and finalizable, with one W_APPROVAL_RECORD_REFUSED naming the record', (_label, body, author, problem) => {
    const sha = writeRecord(repo, STEP, body(), author);
    const value = instance(repo);
    expect(keys(value)).toEqual([STEP]);
    const warnings = refused(deduceWorkflowStateAtHead(repo));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'W_APPROVAL_RECORD_REFUSED', severity: 'warning', file: `docs/plans/${INSTANCE}.md`, path: sha });
    expect(warnings[0]!.message).toContain(`record ${sha} does not complete ${STEP}, an approval: phase: `);
    if (problem !== null) expect(warnings[0]!.message).toContain(problem);
  });

  it('a refused record followed by a valid one completes the phase, with no warning', () => {
    writeRecord(repo, STEP, []);
    expect(keys(instance(repo))).toEqual([STEP]);
    writeRecord(repo, STEP, [line(APPROVER, 'approver')]);
    expect(keys(instance(repo))).toEqual(['gate-flow.wrap-up']);
    expect(refused(deduceWorkflowStateAtHead(repo))).toEqual([]);
  });

  it('characterization: a valid record completes the phase', () => {
    writeRecord(repo, STEP, [line(APPROVER, 'approver')]);
    expect(keys(instance(repo))).toEqual(['gate-flow.wrap-up']);
    expect(refused(deduceWorkflowStateAtHead(repo))).toEqual([]);
  });

  it('characterization: it still completes after its author loses the role in a later commit (authority is read at the first parent)', () => {
    writeRecord(repo, STEP, [line(APPROVER, 'approver')]);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', dnaYaml('developer'));
    commitAll(repo, 'the member leaves the approver role');
    expect(keys(instance(repo))).toEqual(['gate-flow.wrap-up']);
    expect(refused(deduceWorkflowStateAtHead(repo))).toEqual([]);
  });

  it('characterization: the record of a checkpoint (a phase with no approval:) needs no line', () => {
    writeRecord(repo, STEP, [line(APPROVER, 'approver')]);
    writeRecord(repo, 'gate-flow.wrap-up', []);
    expect(keys(instance(repo))).toEqual([]);
    expect(refused(deduceWorkflowStateAtHead(repo))).toEqual([]);
  });
});
