/**
 * task-372 AC 2 and AC 5 (red-first; `dl-200` (a), `dl-215` (A); `spec-008` §6, §11 and §12's `memory types` row as
 * amended at the design gate, `bce2918c6`; `spec-006` §3's Memory table, `7dbf0e014`; design D1 (a) and D5 (a), as
 * ruled at `9871bc8d7`) — `memory types [<type>]`, in process.
 *
 * The REGISTERED `memory.memoryTypes` operation (`mutates: false`, one optional positional `type`, the flag `full`):
 *
 * - without `<type>`: `{ types: [...] }`, one record per type `memory.yaml` declares, in its order — the values the
 *   `wingfoil://memory/{type}` Resources accept —, compact (`type`, `path`, `id_pattern`, `null` when the type declares
 *   none), whole under `full`;
 * - with `<type>`: that type's whole record alone, `full` changing nothing — `type`; `path`; `id_pattern`, `name`,
 *   `description`, `tags`, `template` as declared, each omitted when not; `amendable` (`false` when absent); `states`,
 *   the machine that applies, and `states_from` (`type`, `defaults` or `built-in`);
 * - an undeclared `<type>`, the empty value included: a `UsageError`,
 *   `invalid argument: <type> '<t>' is not a type memory.yaml declares (declared: <types>)`, exit 2.
 *
 * The expected records are the Scrum scaffold's `memory.yaml` (the file a real `node <worktree>/dist/cli.js init
 * --template Scrum` wrote, `./helpers/memory-read-fixture`) read as the amended row states; the type set is checked
 * against the Resources of `createMcpServer` on the same project.
 *
 * Expected red: `memoryTypes` is an operation, not an export, so `tsc` is clean; at runtime no `memoryTypes` is
 * registered on the `memory` module (the lookup returns `undefined`).
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { buildCliCommands } from '../../src/cli/registrar';
import { CORE_MODULES } from '../../src/core';
import { exitCodeForThrow } from '../../src/core/exit-code';
import type { CoreModule, CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { UsageError } from '../../src/core/usage-error';
import { removeTempDir } from '../storage/helpers/git-fixture';
import {
  BUILT_IN_STATES,
  SCRUM_COMPACT_TYPES,
  SCRUM_PLAN_RECORD,
  SCRUM_RELEASE_LINE_RECORD,
  SCRUM_TASK_RECORD,
  SCRUM_TYPES,
  builtInMachineFixture,
  connectProductionClient,
  memoryReadFixture,
  scrumTypeRefusal,
  typeResourceResolves,
  wholeRecordKeys,
} from './helpers/memory-read-fixture';

jest.setTimeout(60_000);

/** The registered operation, or `undefined` when it is not registered (today). */
function lookup(): CoreOperation | undefined {
  return CORE_MODULES.find((module) => module.name === 'memory')?.operations['memoryTypes'];
}

async function types(root: string, params: Record<string, unknown> = {}): Promise<CoreResult<unknown>> {
  const operation = lookup();
  // The red's first assertion: the operation is registered (today it is not, `Received: undefined`).
  expect(operation).toBeDefined();
  if (!operation) throw new Error('no `memoryTypes` operation registered in the `memory` module');
  return (await operation.fn({ root, ...params })) as CoreResult<unknown>;
}

async function typesValue(root: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const result = await types(root, params);
  if (!result.ok) throw new Error(`expected coreOk, got ${result.error.code}: ${result.error.message}`);
  return result.value as Record<string, unknown>;
}

describe('task-372 AC 2 — memory.memoryTypes is registered as a read on the memory module', () => {
  it('is registered on `memory` and is `mutates: false`', () => {
    expect(lookup()?.mutates).toBe(false);
  });

  it('derives the CLI command `memory types` with one optional positional, `type`, and the one flag `full`', () => {
    const commands = buildCliCommands(CORE_MODULES as CoreModule[], { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const command = commands.find((candidate) => candidate.noun === 'memory' && candidate.verb === 'types');
    expect({
      found: command !== undefined,
      mutates: command?.mutates,
      positional: command?.positional?.name,
      required: command?.positional?.required === true,
      flags: (command?.flags ?? []).map((flag) => flag.name),
      options: command?.options ?? [],
    }).toEqual({ found: true, mutates: false, positional: 'type', required: false, flags: ['full'], options: [] });
  });
});

describe('task-372 AC 2 / AC 5 — memory types on the Scrum scaffold', () => {
  let repo: string;
  let client: Client;
  beforeAll(async () => {
    repo = memoryReadFixture();
    client = await connectProductionClient(repo);
  });
  afterAll(async () => {
    await client.close();
    removeTempDir(repo);
  });

  it('AC 2: the listing names the declared types in memory.yaml\'s order, the {type} values the wingfoil://memory/{type} Resources accept', async () => {
    const value = await typesValue(repo);
    expect(Object.keys(value)).toEqual(['types']);
    const listed = (value['types'] as { type: string }[]).map((record) => record.type);
    expect(listed).toEqual(SCRUM_TYPES);
    // Each candidate read once: the listed types resolve, and the values beside them (undeclared) do not.
    const candidates = [...listed, 'nosuch', 'types', 'widget'];
    const resolving: string[] = [];
    for (const candidate of candidates) if (await typeResourceResolves(client, candidate)) resolving.push(candidate);
    expect(resolving).toEqual(listed);
  });

  it('AC 5: without full, each record is compact — exactly `type`, `path`, `id_pattern`, in that order', async () => {
    const records = (await typesValue(repo))['types'] as Record<string, unknown>[];
    expect(records).toEqual(SCRUM_COMPACT_TYPES);
    for (const record of records) expect(Object.keys(record)).toEqual(['type', 'path', 'id_pattern']);
    expect(await typesValue(repo, { full: false })).toEqual({ types: SCRUM_COMPACT_TYPES });
  });

  it('AC 5: with full, each record is whole, the same records `memory types <type>` prints', async () => {
    const records = (await typesValue(repo, { full: true }))['types'] as Record<string, unknown>[];
    expect(records.map((record) => record['type'])).toEqual(SCRUM_TYPES);
    for (const type of SCRUM_TYPES) expect(records.find((record) => record['type'] === type)).toEqual(await typesValue(repo, { positional: type }));
    expect(records.find((record) => record['type'] === 'task')).toEqual(SCRUM_TASK_RECORD);
    for (const record of records) expect(Object.keys(record)).toEqual(wholeRecordKeys(record));
  });

  it('AC 2: `task` — the whole record, `states` the scaffold\'s defaults.states, `states_from: defaults`, `amendable: true`', async () => {
    const value = await typesValue(repo, { positional: 'task' });
    expect(value).toEqual(SCRUM_TASK_RECORD);
    expect(Object.keys(value)).toEqual(['type', 'path', 'id_pattern', 'template', 'amendable', 'states', 'states_from']);
  });

  it('AC 2: `plan` — its own states, `states_from: type`', async () => {
    const value = await typesValue(repo, { positional: 'plan' });
    expect(value).toEqual(SCRUM_PLAN_RECORD);
    expect(Object.keys(value)).toEqual(['type', 'path', 'id_pattern', 'template', 'amendable', 'states', 'states_from']);
  });

  it('AC 2: `release-line` — `amendable: false` as declared', async () => {
    expect(await typesValue(repo, { positional: 'release-line' })).toEqual(SCRUM_RELEASE_LINE_RECORD);
  });

  it('AC 5: `memory types task` with full is the same record', async () => {
    expect(await typesValue(repo, { positional: 'task', full: true })).toEqual(await typesValue(repo, { positional: 'task' }));
  });

  it.each([['nosuch'], ['']])("AC 2: `<type>` '%s' is a UsageError naming the declared types in memory.yaml's order, exit 2", async (type) => {
    // The registration first, so today's red is the lookup's assertion, not a call on `undefined`.
    expect(lookup()).toBeDefined();
    let thrown: unknown;
    const settled = await types(repo, { positional: type }).then(
      () => 'resolved',
      (error: unknown) => {
        thrown = error;
        return 'rejected';
      },
    );
    expect(settled).toBe('rejected');
    expect(thrown).toBeInstanceOf(UsageError);
    expect((thrown as Error).message).toBe(scrumTypeRefusal(type));
    expect(exitCodeForThrow(thrown).exitCode).toBe(2);
  });
});

describe('task-372 AC 2 / AC 5 — memory types on a memory.yaml with no defaults and no type states', () => {
  let repo: string;
  beforeAll(() => {
    repo = builtInMachineFixture();
  });
  afterAll(() => removeTempDir(repo));

  it('AC 5: the compact listing carries `id_pattern: null` for a type that declares none', async () => {
    expect(await typesValue(repo)).toEqual({
      types: [
        { type: 'note', path: 'notes/{id}.md', id_pattern: null },
        { type: 'memo', path: 'memos/{id}.md', id_pattern: 'memo-{n}-{slug}' },
      ],
    });
  });

  it('AC 2: `note` — only what it declares, `amendable: false` when absent, the built-in machine, `states_from: built-in`', async () => {
    const value = await typesValue(repo, { positional: 'note' });
    expect(value).toEqual({ type: 'note', path: 'notes/{id}.md', amendable: false, states: BUILT_IN_STATES, states_from: 'built-in' });
    expect(Object.keys(value)).toEqual(['type', 'path', 'amendable', 'states', 'states_from']);
  });

  it('AC 2: `memo` — its declared id_pattern, name, description and tags, in the row\'s order', async () => {
    const value = await typesValue(repo, { positional: 'memo' });
    expect(value).toEqual({
      type: 'memo',
      path: 'memos/{id}.md',
      id_pattern: 'memo-{n}-{slug}',
      name: 'Memo',
      description: 'A short written note',
      tags: ['writing'],
      amendable: true,
      states: BUILT_IN_STATES,
      states_from: 'built-in',
    });
    expect(Object.keys(value)).toEqual(['type', 'path', 'id_pattern', 'name', 'description', 'tags', 'amendable', 'states', 'states_from']);
  });
});
