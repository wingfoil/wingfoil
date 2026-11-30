/**
 * task-372 AC 1 (red-first; `dl-200` (a); `spec-008` §1, §6, §11 and §12's `memory show` row as amended at the design
 * gate, `bce2918c6`; `spec-006` §3's Memory table, `7dbf0e014`; design D2 (a), as ruled at `9871bc8d7`) — `memory show
 * <id>`, in process.
 *
 * The REGISTERED `memory.memoryShow` operation (`mutates: false`, one required positional `id`, no flag and no option)
 * returns what the production `wingfoil://memory/{type}/{id}` Resource serves for the element: the Resource's `metadata`
 * (`id`, `type`, `status`, `title`, same values, same order), then `path` (root-relative), then `text` — byte for byte
 * the Resource's `contents[0].text`. The Resource's `warnings` lines are the result's success warnings. An archived
 * element is shown; a short reference (`spec-008` §7) shows the element its full id names. An id no document carries,
 * or a document whose `type` `memory.yaml` does not declare, is `NOT_FOUND`, `document not found: <id>`, exit 1. An
 * absent or blank `<id>` past the registrar is a `UsageError`, `missing required argument: <id>` (`task-371`'s
 * `CorePositional` contract).
 *
 * The expected record is the Resource read through `createMcpServer` on the same project (the differential), and, for
 * the probe task, also the literal record a real run of that Resource returned on a scratch copy of the fixture
 * (`./helpers/memory-read-fixture`, which names the producing commands).
 *
 * Expected red: `memoryShow` is an operation, not an export, so `tsc` is clean; at runtime no `memoryShow` is
 * registered on the `memory` module (the lookup returns `undefined`).
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { buildCliCommands } from '../../src/cli/registrar';
import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult, exitCodeForThrow } from '../../src/core/exit-code';
import type { CoreModule, CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { UsageError } from '../../src/core/usage-error';
import { removeTempDir } from '../storage/helpers/git-fixture';
import {
  ODD_ID,
  OLD_ADR_ID,
  OLD_ADR_PATH,
  OLD_ADR_TEXT,
  PROBE_TASK_ID,
  PROBE_TASK_PATH,
  PROBE_TASK_TEXT,
  UNREADABLE_WARNING,
  connectProductionClient,
  memoryReadFixture,
  readResource,
  showRecordOf,
} from './helpers/memory-read-fixture';

jest.setTimeout(60_000);

const KEYS = ['id', 'type', 'status', 'title', 'path', 'text'];

/** The registered operation, or `undefined` when it is not registered (today). */
function lookup(): CoreOperation | undefined {
  return CORE_MODULES.find((module) => module.name === 'memory')?.operations['memoryShow'];
}

type ShowResult = CoreResult<unknown> & { warnings?: readonly string[] };

async function show(root: string, positional?: string): Promise<ShowResult> {
  const operation = lookup();
  // The red's first assertion: the operation is registered (today it is not, `Received: undefined`).
  expect(operation).toBeDefined();
  if (!operation) throw new Error('no `memoryShow` operation registered in the `memory` module');
  return (await operation.fn({ root, ...(positional === undefined ? {} : { positional }) })) as ShowResult;
}

async function shown(root: string, id: string): Promise<{ value: Record<string, unknown>; warnings: readonly string[] }> {
  const result = await show(root, id);
  if (!result.ok) throw new Error(`expected coreOk, got ${result.error.code}: ${result.error.message}`);
  return { value: result.value as Record<string, unknown>, warnings: result.warnings ?? [] };
}

describe('task-372 AC 1 — memory.memoryShow is registered as a read on the memory module', () => {
  it('is registered on `memory` and is `mutates: false`', () => {
    expect(lookup()?.mutates).toBe(false);
  });

  it('derives the CLI command `memory show` with one required positional, `id`, and no flag or option', () => {
    const commands = buildCliCommands(CORE_MODULES as CoreModule[], { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const command = commands.find((candidate) => candidate.noun === 'memory' && candidate.verb === 'show');
    expect({
      found: command !== undefined,
      mutates: command?.mutates,
      positional: command?.positional?.name,
      required: command?.positional?.required,
      flags: command?.flags ?? [],
      options: command?.options ?? [],
    }).toEqual({ found: true, mutates: false, positional: 'id', required: true, flags: [], options: [] });
  });
});

describe('task-372 AC 1 — memory show <id> returns what the wingfoil://memory/{type}/{id} Resource serves', () => {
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

  it('the probe task: {...metadata, path, text} of the Resource read, key order included, and its warnings as success warnings', async () => {
    const resource = await readResource(client, `wingfoil://memory/task/${PROBE_TASK_ID}`);
    const { value, warnings } = await shown(repo, PROBE_TASK_ID);
    expect(value).toEqual(showRecordOf(resource, PROBE_TASK_PATH));
    expect(Object.keys(value)).toEqual(KEYS);
    expect(warnings).toEqual(resource.warnings ?? []);
  });

  it('the probe task, literally: the record and the warning a real run of the Resource returned', async () => {
    const { value, warnings } = await shown(repo, PROBE_TASK_ID);
    expect(value).toEqual({ id: PROBE_TASK_ID, type: 'task', status: 'draft', title: 'Probe task', path: PROBE_TASK_PATH, text: PROBE_TASK_TEXT });
    expect(warnings).toEqual([UNREADABLE_WARNING]);
  });

  it('an archived (deprecated) adr is shown, as the Resource serves it; the task file\'s warning is not the adr\'s', async () => {
    const resource = await readResource(client, `wingfoil://memory/adr/${OLD_ADR_ID}`);
    const { value, warnings } = await shown(repo, OLD_ADR_ID);
    expect(value).toEqual(showRecordOf(resource, OLD_ADR_PATH));
    expect(Object.keys(value)).toEqual(KEYS);
    expect(value).toEqual({ id: OLD_ADR_ID, type: 'adr', status: 'deprecated', title: 'Old choice', path: OLD_ADR_PATH, text: OLD_ADR_TEXT });
    expect(warnings).toEqual(resource.warnings ?? []);
    expect(warnings).toEqual([]);
  });

  it('a short reference (`task-1`) shows the element its full id names, the full id in the record', async () => {
    const byReference = await shown(repo, 'task-1');
    const byId = await shown(repo, PROBE_TASK_ID);
    expect(byReference.value['id']).toBe(PROBE_TASK_ID);
    expect(byReference.value).toEqual(byId.value);
  });

  it.each([['task-999-x'], [ODD_ID]])('`%s` (no document carries it, or its type is undeclared): NOT_FOUND, `document not found: <id>`, exit 1', async (id) => {
    const result = await show(repo, id);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect({ code: result.error.code, message: result.error.message }).toEqual({ code: 'NOT_FOUND', message: `document not found: ${id}` });
    expect(exitCodeForResult(result)).toBe(1);
  });

  it.each([[undefined], [''], ['   ']])('no <id> (%p): a UsageError, `missing required argument: <id>`, exit 2', async (positional) => {
    // The registration first, so today's red is the lookup's assertion, not a call on `undefined`.
    expect(lookup()).toBeDefined();
    let thrown: unknown;
    await show(repo, positional).catch((error: unknown) => {
      thrown = error;
    });
    expect(thrown).toBeInstanceOf(UsageError);
    expect((thrown as Error).message).toBe('missing required argument: <id>');
    expect(exitCodeForThrow(thrown).exitCode).toBe(2);
  });
});
