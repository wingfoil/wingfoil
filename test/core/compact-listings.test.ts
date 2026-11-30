/**
 * task-371 AC 1 and AC 2 (red-first) — the four listings print one compact record per item by default and the whole
 * record under `--full` (`dl-215` (A), `spec-008` §12's `--full` row as amended at task-371's design gate, `324599e36`;
 * design D1 (a), D2 (a), D3), driven in process through the REGISTERED operations of `CORE_MODULES`, the contract the
 * CLI and the test-only derived Resources both call (`spec-006` §2).
 *
 * - `directives list` `entries[]`: `id`, `title`, `assignment`, `precedence`;
 * - `memory search` `matches[]`: `id`, `status`, `title`, then `unverified` on a match `--verify` marks;
 * - `workflow list` `workflows[]`: `name`, `startable`, `executableNow`;
 * - `agent list` `past[]`: `id`, `role`, `agent`, `exit_status`, `duration_ms`, `tokens`; `waiting[]`: `key`, `role`,
 *   `agents`; `active[]`: `id`, `role`, `agent`, `pid`, `started_ms`.
 *
 * The keys around the records are unchanged. A boolean flag is a key of the operation's input beside `options`, as
 * `all`, `verify`, `past`, `waiting` and `active` are, so `--full` is `full: true`.
 *
 * Fixtures: the AC 4 repository of `test/cli/helpers/format-bytes-fixture.ts` (the expected whole records are the
 * stored `--format json` bytes of `test/cli/fixtures/format-bytes/`, captured from real runs of the code build), and
 * the task-240 `agent list` project of `./helpers/agent-list-fixture` with one live registry entry, as
 * `test/core/agent-list-active.test.ts` builds it.
 *
 * Expected red: today every operation ignores `full` and returns the whole record, so each compact assertion fails on
 * the extra keys; the `full: true` cases on `directives list` fail on the missing `precedence` key.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { CORE_MODULES } from '../../src/core';
import type { CoreFn, CoreModule } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { registerCoreModules } from '../../src/mcp/registrar';
import { FORMAT_BYTES_DIR, formatBytesFixture } from '../cli/helpers/format-bytes-fixture';
import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import type { MarkFixture } from './helpers/history-mark-fixture';
import { commit, element, plan, recorded, run, writeProject } from './helpers/agent-list-fixture';

jest.setTimeout(120_000);

/** A registered operation's fn, by module and operation name. */
function op(moduleName: string, name: string): CoreFn<unknown, unknown> {
  const operation = CORE_MODULES.find((module) => module.name === moduleName)?.operations[name];
  if (operation === undefined) throw new Error(`${moduleName}.${name} is not registered in CORE_MODULES`);
  return operation.fn as CoreFn<unknown, unknown>;
}

/** The success value of a call; a bare value is a success, as `agentList` may return one. */
async function value(moduleName: string, name: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = (await op(moduleName, name)(input)) as unknown;
  const result = (typeof raw === 'object' && raw !== null && 'ok' in raw ? raw : { ok: true, value: raw }) as CoreResult<Record<string, unknown>>;
  if (!result.ok) throw new Error(`${moduleName}.${name} refused: ${result.error.code}: ${result.error.message}`);
  return result.value;
}

/** The stored whole record of one run of the AC 4 repository, as `--format json` printed it before task-371. */
function stored(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FORMAT_BYTES_DIR, `${name}.json.stdout`), 'utf-8')) as Record<string, unknown>;
}

const keysOf = (records: unknown): string[][] => (records as Record<string, unknown>[]).map((record) => Object.keys(record));

describe('task-371 AC 1 — the compact records of directives list, memory search and workflow list (in process)', () => {
  let f: MarkFixture;
  let tidy: string;
  beforeAll(() => {
    ({ f, tidy } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it('directives list: each entry is {id, title, assignment, precedence}; warnings unchanged', async () => {
    const listing = await value('directives', 'directivesList', { root: f.root });
    expect(Object.keys(listing)).toEqual(['entries', 'warnings']);
    expect(listing['entries']).toEqual([{ id: 'sample', title: 'Sample', assignment: 'unassigned', precedence: 'applies' }]);
    expect(keysOf(listing['entries'])).toEqual([['id', 'title', 'assignment', 'precedence']]);
    expect(listing['warnings']).toEqual([]);
  });

  it('memory search: each match is {id, status, title}; query unchanged', async () => {
    const search = await value('memory', 'memorySearch', { root: f.root, options: {} });
    expect(Object.keys(search)).toEqual(['query', 'matches']);
    expect(search['query']).toBe('');
    expect(search['matches']).toEqual([{ id: 't-1', status: 'backlog', title: 'Task t-1' }]);
    expect(keysOf(search['matches'])).toEqual([['id', 'status', 'title']]);
  });

  it('memory search --verify: a marked match is {id, status, title, unverified}', async () => {
    const search = await value('memory', 'memorySearch', { root: f.root, options: {}, verify: true });
    expect(search['matches']).toEqual([{ id: 't-1', status: 'backlog', title: 'Task t-1', unverified: [tidy] }]);
    expect(keysOf(search['matches'])).toEqual([['id', 'status', 'title', 'unverified']]);
  });

  it('memory search with no match keeps its message', async () => {
    const search = await value('memory', 'memorySearch', { root: f.root, positional: 'nonexistentkeyword' });
    expect(search).toEqual({ query: 'nonexistentkeyword', matches: [], message: 'no documents matched the query' });
  });

  it('workflow list: each workflow is {name, startable, executableNow}; baseline and diagnostics unchanged', async () => {
    const listing = await value('workflow', 'workflowList', { root: f.root });
    const whole = stored('workflow-list');
    expect(Object.keys(listing)).toEqual(['baseline', 'workflows', 'diagnostics']);
    expect(listing['baseline']).toEqual(whole['baseline']);
    expect(listing['diagnostics']).toEqual(whole['diagnostics']);
    expect(listing['workflows']).toEqual([{ name: 'main', startable: true, executableNow: true }]);
  });

  it('workflow list --all: the compact record too', async () => {
    const listing = await value('workflow', 'workflowList', { root: f.root, all: true });
    expect(keysOf(listing['workflows']).every((keys) => keys.join(',') === 'name,startable,executableNow')).toBe(true);
  });
});

describe('task-371 AC 2 — full: true returns the whole record (in process)', () => {
  let f: MarkFixture;
  beforeAll(() => {
    ({ f } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it("directives list: today's record plus precedence after assignment (design D2 (a))", async () => {
    const listing = await value('directives', 'directivesList', { root: f.root, full: true });
    expect(listing).toEqual(stored('directives-list'));
    expect(keysOf(listing['entries'])).toEqual([['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence']]);
  });

  it("memory search: today's record", async () => {
    expect(await value('memory', 'memorySearch', { root: f.root, options: {}, full: true })).toEqual(stored('memory-search'));
  });

  it("memory search --verify: today's record", async () => {
    expect(await value('memory', 'memorySearch', { root: f.root, options: {}, verify: true, full: true })).toEqual(stored('memory-search-verify'));
  });

  it("workflow list: today's record", async () => {
    expect(await value('workflow', 'workflowList', { root: f.root, full: true })).toEqual(stored('workflow-list'));
  });
});

/** `test/core/agent-list-active.test.ts`'s registry entry, its `pid` the Jest worker's own (alive). */
const STARTED_MS = 1794817800000;
const GITIGNORE = "# wingfoil agent execute's registry of running agents: local to this checkout, never committed.\n/run/\n";
const ACTIVE = {
  id: 'task-b/red/1',
  pid: process.pid,
  workflow: 'dev-loop',
  phase: 'red',
  element: 'task:task-b',
  role: 'developer',
  agent: 'Zed',
  session: 'not-reported',
  started_ms: STARTED_MS,
};

/** The task-240 project with one past run, the planning instance pl-1 open (one waiting step) and one live entry. */
function agentProject(): string {
  const repo = makeTempGitRepo();
  writeProject(repo);
  commit(repo, { '.wingfoil/.gitignore': GITIGNORE, 'docs/releases/minor-2.md': element('release', 'minor-2', 'planning') }, 'seed elements');
  commit(repo, { 'docs/plans/pl-1.md': plan('pl-1', 'planning', 'minor-2') }, 'wf(plan): add pl-1');
  recorded(repo, run('task-a', 'green', 1));
  const path = join(repo, '.wingfoil', 'run', `${ACTIVE.id}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(ACTIVE)}\n`);
  return repo;
}

describe('task-371 AC 1 and AC 2 — agent list: the fields its console line prints, the whole record under full (design D3)', () => {
  let repo: string;
  beforeAll(() => {
    repo = agentProject();
  });
  afterAll(() => removeTempDir(repo));

  it('no flag: past {id, role, agent, exit_status, duration_ms, tokens}, waiting {key, role, agents}, active {id, role, agent, pid, started_ms}', async () => {
    const record = run('task-a', 'green', 1);
    const listing = await value('agent', 'agentList', { root: repo, options: {} });
    expect(Object.keys(listing)).toEqual(['baseline', 'past', 'waiting', 'active', 'diagnostics']);
    expect(listing['past']).toEqual([
      { id: record.id, role: record.role, agent: record.agent, exit_status: record.exit_status, duration_ms: record.duration_ms, tokens: record.tokens },
    ]);
    expect(keysOf(listing['past'])).toEqual([['id', 'role', 'agent', 'exit_status', 'duration_ms', 'tokens']]);
    expect(listing['waiting']).toEqual([{ key: 'planning.commit-backlog@release:minor-2', role: 'developer', agents: ['Zed', 'Amy'] }]);
    expect(keysOf(listing['waiting'])).toEqual([['key', 'role', 'agents']]);
    expect(listing['active']).toEqual([{ id: 'task-b/red/1', role: 'developer', agent: 'Zed', pid: process.pid, started_ms: STARTED_MS }]);
    expect(keysOf(listing['active'])).toEqual([['id', 'role', 'agent', 'pid', 'started_ms']]);
  });

  it('full: true — the 19-key run record, the 8-key waiting step and the 9-key registry entry', async () => {
    const listing = await value('agent', 'agentList', { root: repo, options: {}, full: true });
    expect(listing['past']).toEqual([run('task-a', 'green', 1)]);
    expect(keysOf(listing['waiting'])).toEqual([['instance', 'key', 'workflow', 'phase', 'element', 'role', 'allowedModes', 'agents']]);
    expect(listing['active']).toEqual([ACTIVE]);
  });

  it('the console text is the same with or without full (spec-016 §5)', async () => {
    const operation = CORE_MODULES.find((module) => module.name === 'agent')?.operations['agentList'];
    const render = operation!.renderConsole!;
    const compact = await value('agent', 'agentList', { root: repo, options: {} });
    const whole = await value('agent', 'agentList', { root: repo, options: {}, full: true });
    expect(render(compact)).toBe(render(whole));
    expect(compact).not.toEqual(whole);
  });
});

describe('task-371 AC 1 — the test-only derived Resource wingfoil://directives/list answers the compact record (design AC 7)', () => {
  let f: MarkFixture;
  beforeAll(() => {
    ({ f } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it('its JSON text holds the compact entry', async () => {
    const server = new McpServer({ name: 'compact-listings-test', version: '0.0.0' });
    registerCoreModules(server, CORE_MODULES as CoreModule[], { resolveRoot: () => f.root, buildParams: () => ({ root: f.root }) });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'compact-listings-test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.readResource({ uri: 'wingfoil://directives/list' });
    const text = (result.contents[0] as { text: string }).text;
    expect(JSON.parse(text)).toEqual({ entries: [{ id: 'sample', title: 'Sample', assignment: 'unassigned', precedence: 'applies' }], warnings: [] });
    await client.close();
  });
});
