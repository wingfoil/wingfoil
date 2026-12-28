/**
 * task-402 AC 2 (`dl-224` (a), D4 (a); `spec-008-cli-grammar` §2 as amended at the design gate) — `memory park` enters a
 * side state and `memory resume <id> --reason <text>` leaves it back to its `from` state.
 *
 * - `park` on a plan `active` commits `wf(plan): park <id> [active → parked]`, a `Reason:` and no `Approver:`.
 * - `resume` commits `wf(plan): resume <id> [parked → active]`, a `Reason:`, no `Approver:`; it is a mutating
 *   operation of the `memory` module with a required `--reason`.
 * - `resume` without `--reason` (exit 2), from `active`, and on a type with no side state is refused, nothing written;
 *   `submit`, `approve` and `reject` from the side state are refused; `deprecate` from it stays legal.
 * - `MEMORY_OPERATIONS` lists `resume` after `park`; `memory history` reads the commit back with its `Reason:`.
 * - the governance check accepts both commits, flags a `resume` along any other hop and one with no `Reason:`.
 *
 * Exercises the REAL, registered `CORE_MODULES` `memory.memoryResume` operation, in a throwaway repo.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import type { CoreFn } from '../../src/core/registry';
import { exitCodeForResult, exitCodeForThrow } from '../../src/core/exit-code';
import { checkBody, checkState, checkVerbEdge } from '../../src/core/governance-check';
import { MEMORY_OPERATIONS } from '../../src/memory/audit';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { STAMP_TRAILER } from '../storage/helpers/stamp-trailer';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { governedModel } from './helpers/in-memory-history-reader';

const MEMORY_YAML = `version: 1
types:
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [draft, active, done]
      waiting: [active]
      side:
        parked: { from: active }
  note:
    path: "docs/notes/{id}.md"
`;

function operation<T>(name: string): CoreFn<unknown, T> {
  const op = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!op) throw new Error(`fixture bug: "${name}" operation not registered on the memory module`);
  return op.fn as CoreFn<unknown, T>;
}

interface Hop {
  readonly id: string;
  readonly path: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
}

const call = <T>(name: string, root: string, id: string | undefined, options?: Record<string, string>) =>
  operation<T>(name)({ root, positional: id, ...(id === undefined ? {} : { positionals: [id] }), options });
const park = (root: string, id: string, reason = 'later') => call<Hop>('memoryPark', root, id, { reason });
const resume = (root: string, id: string | undefined, options?: Record<string, string>) => call<Hop>('memoryResume', root, id, options);

const gitOut = (repo: string, args: string[]): string => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' }).trim();

function doc(id: string, type: string, status: string): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "A ${type}"   # REQUIRED\nstatus: ${status}          # auto-set by wingfoil\n---\n\n## Body\n\nReal content.\n`;
}

describe('CORE_MODULES memory.memoryResume (task-402, dl-224 D4 (a))', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, 'docs/plans/plan-1.md', doc('plan-1', 'plan', 'active'));
    writeFixtureFile(repo, 'docs/plans/plan-2.md', doc('plan-2', 'plan', 'draft'));
    writeFixtureFile(repo, 'docs/notes/note-1.md', doc('note-1', 'note', 'draft'));
    commitAll(repo, 'seed');
  });

  afterEach(() => removeTempDir(repo));

  it('red-first: is registered as a mutating `memory` operation with a required --reason', () => {
    const op = CORE_MODULES.find((module) => module.name === 'memory')?.operations['memoryResume'];
    expect(op?.mutates).toBe(true);
    expect(op?.options?.find((option) => option.name === 'reason')?.required).toBe(true);
  });

  it('red-first: `memory park` on an active plan enters the side state, one commit, a Reason: and no Approver:', async () => {
    const before = gitOut(repo, ['rev-parse', 'HEAD']);
    const result = await park(repo, 'plan-1', 'waiting for the approver');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({ id: 'plan-1', from: 'active', to: 'parked', reason: 'waiting for the approver' });
    expect(gitOut(repo, ['rev-list', '--count', `${before}..HEAD`])).toBe('1');
    expect(gitOut(repo, ['log', '-1', '--format=%B'])).toBe(
      `wf(plan): park plan-1 [active → parked]\n\nReason: waiting for the approver${STAMP_TRAILER}`,
    );
    expect(readFileSync(join(repo, 'docs/plans/plan-1.md'), 'utf-8')).toBe(doc('plan-1', 'plan', 'active').replace('status: active', 'status: parked'));
  });

  it('red-first: `memory resume` leaves the side state back to its `from`: one commit, `[parked → active]`, a Reason:, no Approver:', async () => {
    await park(repo, 'plan-1');
    const before = gitOut(repo, ['rev-parse', 'HEAD']);
    const result = await resume(repo, 'plan-1', { reason: 'the approver answered' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(exitCodeForResult(result)).toBe(0);
    expect(result.value).toEqual({
      id: 'plan-1',
      path: 'docs/plans/plan-1.md',
      from: 'parked',
      to: 'active',
      reason: 'the approver answered',
    });
    expect(gitOut(repo, ['rev-list', '--count', `${before}..HEAD`])).toBe('1');
    expect(gitOut(repo, ['log', '-1', '--format=%B'])).toBe(
      `wf(plan): resume plan-1 [parked → active]\n\nReason: the approver answered${STAMP_TRAILER}`,
    );
    expect(gitOut(repo, ['show', '--name-only', '--format=', 'HEAD'])).toBe('docs/plans/plan-1.md');
    // `status` and nothing else: every other byte survives.
    expect(readFileSync(join(repo, 'docs/plans/plan-1.md'), 'utf-8')).toBe(doc('plan-1', 'plan', 'active'));
    expect(gitOut(repo, ['status', '--porcelain'])).toBe('');
  });

  it('red-first: `resume` with no --reason, or a blank one, is a usage error at exit 2, nothing written', async () => {
    await park(repo, 'plan-1');
    const unchanged = snapshotPersistence(repo);
    for (const options of [undefined, { reason: '' }, { reason: '   ' }]) {
      let code: number;
      try {
        const result = await resume(repo, 'plan-1', options);
        code = result.ok ? 0 : exitCodeForResult(result);
      } catch (error) {
        code = exitCodeForThrow(error).exitCode;
      }
      expect(code).toBe(2);
    }
    assertPersistenceUnchanged(repo, unchanged);
  });

  it.each([
    ['a plan that is `active`', 'plan-1'],
    ['a plan that is `draft`', 'plan-2'],
    ['a type with no side state', 'note-1'],
  ])('red-first: `resume` on %s is refused at exit 1, nothing written', async (_label, id) => {
    const unchanged = snapshotPersistence(repo);
    const result = await resume(repo, id, { reason: 'why' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it.each(['memorySubmit', 'memoryApprove', 'memoryReject'])('red-first: %s from the side state is refused with dl-154\'s message, nothing written', async (name) => {
    await park(repo, 'plan-1');
    const unchanged = snapshotPersistence(repo);
    const result = await call<unknown>(name, repo, 'plan-1', { reason: 'why' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain("illegal transition parked -> (none) for type 'plan'");
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red-first: `memory park` from the side state is refused (a side state has no side state of its own)', async () => {
    await park(repo, 'plan-1');
    const unchanged = snapshotPersistence(repo);
    expect((await park(repo, 'plan-1')).ok).toBe(false);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red-first: `memory deprecate` from the side state stays legal', async () => {
    await park(repo, 'plan-1');
    const result = await call<unknown>('memoryDeprecate', repo, 'plan-1', { reason: 'abandoned' });
    expect(result.ok).toBe(true);
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe('wf(plan): deprecate plan-1 [parked → deprecated]');
  });

  it('red-first: `memory history` reads the commit back as a `resume` with its reason and no approver', async () => {
    await park(repo, 'plan-1', 'not now');
    await resume(repo, 'plan-1', { reason: 'now' });
    const history = await operation<{ entries: { operation: string | null; reason: string | null; from: string | null; to: string | null; approver: string | null }[] }>(
      'memoryHistory',
    )({ root: repo, positional: 'plan-1', positionals: ['plan-1'] });
    expect(history.ok).toBe(true);
    if (!history.ok) return;
    const hops = history.value.entries.filter((entry) => entry.operation === 'park' || entry.operation === 'resume');
    expect(hops.map(({ operation: op, from, to, reason, approver }) => ({ op, from, to, reason, approver }))).toEqual([
      { op: 'park', from: 'active', to: 'parked', reason: 'not now', approver: null },
      { op: 'resume', from: 'parked', to: 'active', reason: 'now', approver: null },
    ]);
  });

  it('red-first: MEMORY_OPERATIONS lists `resume` right after `park`', () => {
    const list = [...MEMORY_OPERATIONS] as string[];
    expect(list.indexOf('resume')).toBe(list.indexOf('park') + 1);
  });
});

describe('the governance check and a side state (task-402, dl-224 D4 (a))', () => {
  const PLAN_YAML = MEMORY_YAML;
  const DOC = 'docs/plans/p-1.md';
  const planDoc = (status: string): string => doc('p-1', 'plan', status);
  const model = (): ReturnType<typeof governedModel> => {
    const m = governedModel({ memoryYaml: PLAN_YAML });
    m.commit({ subject: 'wf(plan): add p-1', files: { [DOC]: planDoc('draft') } });
    m.commit({ subject: 'wf(plan): submit p-1', files: { [DOC]: planDoc('active') } });
    return m;
  };
  const messages = (check: typeof checkState, commit: Parameters<typeof checkState>[0], reader: Parameters<typeof checkState>[1]): string[] =>
    check(commit, reader, { gated: true }).findings.map((entry: { message: string }) => entry.message);

  it('red-first: a park into the side state and its resume are accepted', () => {
    const m = model();
    const parked = m.commit({ subject: 'wf(plan): park p-1 [active → parked]', body: 'Reason: Waiting.', files: { [DOC]: planDoc('parked') } });
    const resumed = m.commit({ subject: 'wf(plan): resume p-1 [parked → active]', body: 'Reason: Answered.', files: { [DOC]: planDoc('active') } });
    for (const check of [checkState, checkVerbEdge, checkBody]) {
      expect(messages(check, parked, m.reader())).toEqual([]);
      expect(messages(check, resumed, m.reader())).toEqual([]);
    }
  });

  it('red-first: a resume along any other hop is flagged', () => {
    const m = model();
    m.commit({ subject: 'wf(plan): park p-1 [active → parked]', body: 'Reason: Waiting.', files: { [DOC]: planDoc('parked') } });
    const wrong = m.commit({ subject: 'wf(plan): resume p-1 [parked → done]', body: 'Reason: Answered.', files: { [DOC]: planDoc('done') } });
    const found = [...messages(checkState, wrong, m.reader()), ...messages(checkVerbEdge, wrong, m.reader())];
    expect(found.length).toBeGreaterThan(0);
  });

  it('red-first: a resume with no Reason: block is flagged', () => {
    const m = model();
    m.commit({ subject: 'wf(plan): park p-1 [active → parked]', body: 'Reason: Waiting.', files: { [DOC]: planDoc('parked') } });
    const bare = m.commit({ subject: 'wf(plan): resume p-1 [parked → active]', files: { [DOC]: planDoc('active') } });
    expect(messages(checkBody, bare, m.reader())).toEqual(["'resume' needs a Reason: block"]);
  });
});
