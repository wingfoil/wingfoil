/**
 * task-402 AC 1 and AC 6 (`dl-224` (a), `bug-334`; `spec-001-memory-yaml-schema` as amended at the design gate, D1 (a),
 * D2 (a), D3 (a)) — a state machine declares a **side state** outside `sequence`:
 * `side: { <state>: { from: <sequence state> } }`.
 *
 * - red-first: a machine with `side: { parked: { from: active } }` loads; each rule of D3 broken once is
 *   `E_INVALID_STATE_GRAPH`.
 * - red-first: `resolveWaitingTarget` (the target of `workflow end`) refuses a `waiting` state whose next state is not
 *   the last of `sequence` (D2 (a)), with `dl-154`'s message and the detail of the design notes.
 * - characterization: a machine without `side` loads and behaves as before.
 *
 * Black-box: the loader and the registered `StateMachine` schema, read from outside; the engine through
 * `resolveWaitingTarget` / `resolveTypeTransition` as `spec-001` names them.
 */
import { loadMemoryYaml } from '../../src/core/loaders';
import { MemoryYaml, StateMachine } from '../../src/memory/schema';
import { E_INVALID_TRANSITION, isMachineEdge, resolveWaitingTarget } from '../../src/memory/state-machine';
import { ValidationError } from '../../src/validation';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const memoryYaml = (states: string): string => `version: 1.1
types:
  plan:
    path: "docs/plans/{id}.md"
    states:
${states}`;

const PLAN = (side: string, sequence = '[ draft, active, done ]', extra = '      waiting: [ active ]\n'): string =>
  memoryYaml(`      sequence: ${sequence}\n${extra}${side}`);

function failures(load: () => unknown): string[] {
  try {
    load();
  } catch (err) {
    const diagnostics = (err as { diagnostics?: { code: string }[] }).diagnostics;
    if (Array.isArray(diagnostics)) return diagnostics.map((d) => d.code);
    return [...String((err as Error).message).matchAll(/(E_[A-Z_]+)/g)].map((m) => m[1] as string);
  }
  throw new Error('expected the load to fail');
}

describe('a declared side state (AC 1, dl-224 (a), D1 (a))', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));
  const write = (text: string): void => writeFixtureFile(repo, '.wingfoil/memory.yaml', text);

  it('red-first: `side: { parked: { from: active } }` loads and is kept as written', () => {
    write(PLAN('      side: { parked: { from: active } }\n'));
    const plan = loadMemoryYaml(repo).types['plan']!;
    expect((plan.states as unknown as { side: unknown }).side).toEqual({ parked: { from: 'active' } });
  });

  it('red-first: the schema takes `side` as an optional record of `{ from }`', () => {
    const parsed = StateMachine.parse({ sequence: ['draft', 'active', 'done'], waiting: ['active'], side: { parked: { from: 'active' } } });
    expect((parsed as unknown as { side: unknown }).side).toEqual({ parked: { from: 'active' } });
  });

  it.each([
    ['a side state that is a member of `sequence`', '[ draft, active, parked, done ]', '      side: { parked: { from: active } }\n', ''],
    ['a side state named `deprecated`', '[ draft, active, done ]', '      side: { deprecated: { from: active } }\n', ''],
    ['a side state that is a `gates` reject target', '[ draft, pending, active, done ]', '      side: { parked: { from: active } }\n', '      gates: { pending: { reject: parked } }\n'],
    ['a `from` outside `sequence`', '[ draft, active, done ]', '      side: { parked: { from: nosuch } }\n', ''],
    ['a `from` that is the last state', '[ draft, active, done ]', '      side: { parked: { from: done } }\n', ''],
    ['a `from` that is also a `returns` key', '[ draft, active, done ]', '      side: { parked: { from: active } }\n', '      returns: { active: draft }\n'],
    ['two side states with one `from`', '[ draft, active, done ]', '      side: { parked: { from: active }, held: { from: active } }\n', ''],
  ])('red-first: %s is E_INVALID_STATE_GRAPH', (_name, sequence, side, extra) => {
    write(PLAN(side, sequence, extra));
    const found = failures(() => loadMemoryYaml(repo));
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found)).toEqual(new Set(['E_INVALID_STATE_GRAPH']));
  });

  it('red-first: `waiting`, `gates`, `returns` and `limits` keep naming `sequence` states only: a side state in `waiting` is refused', () => {
    write(PLAN('      side: { parked: { from: active } }\n', '[ draft, active, done ]', '      waiting: [ active, parked ]\n'));
    expect(new Set(failures(() => loadMemoryYaml(repo)))).toEqual(new Set(['E_INVALID_STATE_GRAPH']));
  });

  it('red-first: a `from` that is not a string is a shape failure, not a load', () => {
    expect(StateMachine.safeParse({ sequence: ['draft', 'active', 'done'], side: { parked: { from: 3 } } }).success).toBe(false);
  });

  it('characterization: a machine without `side` loads, and so does one with a `returns` edge on another state', () => {
    write(PLAN(''));
    expect(loadMemoryYaml(repo).types['plan']).toBeDefined();
    write(PLAN('      returns: { active: draft }\n'));
    expect(loadMemoryYaml(repo).types['plan']).toBeDefined();
  });

  it('red-first: both edges of a side state are edges of the machine (`isMachineEdge`)', () => {
    const machine = StateMachine.parse({ sequence: ['draft', 'active', 'done'], waiting: ['active'], side: { parked: { from: 'active' } } });
    expect(isMachineEdge(machine, 'active', 'parked')).toBe(true);
    expect(isMachineEdge(machine, 'parked', 'active')).toBe(true);
    expect(isMachineEdge(machine, 'parked', 'done')).toBe(false);
    expect(isMachineEdge(machine, 'draft', 'parked')).toBe(false);
  });
});

describe('resolveWaitingTarget finalizes only into the last state (AC 6, bug-334, D2 (a))', () => {
  const machineOf = (sequence: string[], waiting: string[], side?: Record<string, { from: string }>) =>
    MemoryYaml.parse({ version: 1, types: { plan: { path: 'docs/{id}.md', states: { sequence, waiting, ...(side ? { side } : {}) } } } });

  it('red-first: a waiting state whose next state is not the last is refused with dl-154\'s message and the detail', () => {
    const yaml = machineOf(['draft', 'active', 'review', 'done'], ['active']);
    try {
      resolveWaitingTarget(yaml, 'plan', 'active', 'docs/x.md');
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      const issue = (error as ValidationError).issues[0]!;
      expect(issue.code).toBe(E_INVALID_TRANSITION);
      expect(issue.message).toBe("illegal transition active -> (none) for type 'plan'");
      expect(issue.detail).toContain("only a `waiting` state whose next `sequence` state is the last ('done') can be finalized (spec-001); 'active' is not one");
    }
  });

  it('characterization: a waiting state whose next state is the last still finalizes into it', () => {
    const yaml = machineOf(['draft', 'active', 'done'], ['active']);
    expect(resolveWaitingTarget(yaml, 'plan', 'active', 'docs/x.md')).toBe('done');
  });

  it('red-first: a plan with a side state still closes `active → done`', () => {
    const yaml = machineOf(['draft', 'active', 'done'], ['active'], { parked: { from: 'active' } });
    expect(resolveWaitingTarget(yaml, 'plan', 'active', 'docs/x.md')).toBe('done');
  });
});
