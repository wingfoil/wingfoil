/**
 * task-371 AC 1 and AC 2, in process (red-first; `dl-215` (A); `spec-008` §12's `--full` row as amended at the design
 * gate, `324599e36`; `spec-016` §5 as amended at `48e7135a4`; design D1 (a), D2 (a), D3) — the REGISTERED operations
 * `directives.directivesList`, `memory.memorySearch`, `workflow.workflowList` and `agent.agentList`, called as the CLI
 * adapter calls them (`{ root, options, <flag>: true }`, a flag at the top level of the params):
 *
 * - without `full`, each item is the compact record, exactly these keys in this order — `directives list` `entries[]`:
 *   `id`, `title`, `assignment`, `precedence`; `memory search` `matches[]`: `id`, `status`, `title`, then `unverified`
 *   on a match `--verify` marks; `workflow list` `workflows[]`: `name`, `startable`, `executableNow`; `agent list`
 *   `past[]`: `id`, `role`, `agent`, `exit_status`, `duration_ms`, `tokens`; `waiting[]`: `key`, `role`, `agents`;
 *   `active[]`: `id`, `role`, `agent`, `pid`, `started_ms` — each value the whole record's;
 * - the keys around the records are the same with or without `full`;
 * - with `full`, each item is the whole record: on the AC 4 repository (`test/cli/helpers/format-bytes-fixture`) the
 *   value equals the `--format json` bytes stored under `test/cli/fixtures/format-bytes/` (captured before the
 *   renderer, `directives-list`'s with `precedence: applies` added, design D2 (a));
 * - `agent list`'s console text is the same for the compact and the whole value (D3: it prints only the compact fields);
 * - the test-only derived Resource `wingfoil://directives/list` (`registerCoreModules`) answers the compact record too,
 *   with no `full` parameter.
 *
 * Expected red: the operations ignore `full` and return the whole record today, so every compact key list fails (jest:
 * the whole record's keys where the compact ones are expected), and `directives list` has no `precedence`.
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
import { formatBytesFixture, storedPath } from '../cli/helpers/format-bytes-fixture';
import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { commit, element, plan, recorded, render, run, writeProject } from './helpers/agent-list-fixture';
import type { MarkFixture } from './helpers/history-mark-fixture';

jest.setTimeout(180_000);

type Json = Record<string, unknown>;

/** A registered operation's fn, called as the CLI adapter calls it; a bare value is a success. */
async function call(module: string, operation: string, params: Json): Promise<Json> {
  const op = CORE_MODULES.find((entry) => entry.name === module)?.operations[operation];
  if (!op) throw new Error(`fixture bug: "${module}.${operation}" is not registered`);
  const raw = (await (op.fn as CoreFn<unknown, unknown>)(params)) as unknown;
  const result = (typeof raw === 'object' && raw !== null && 'ok' in raw ? raw : { ok: true, value: raw }) as CoreResult<Json>;
  if (!result.ok) throw new Error(`${module}.${operation} refused: ${result.error.code}: ${result.error.message}`);
  return result.value;
}

/** The stored `--format json` stdout of one AC 4 run, parsed. */
const stored = (name: string): Json => JSON.parse(readFileSync(storedPath(name, 'json', 'stdout'), 'utf-8')) as Json;

/** The keys of `value` whose value is defined: what its `--format json` bytes carry. */
const definedKeys = (value: Json): string[] => Object.keys(value).filter((key) => value[key] !== undefined);

/** The keys of each item of `list`. */
const keysOf = (list: unknown): string[][] => (list as Json[]).map((item) => Object.keys(item));

/** `item` cut to `keys`, in their order, keeping only the keys it has: the compact record of a whole one. */
function pick(item: Json, keys: readonly string[]): Json {
  const out: Json = {};
  for (const key of keys) if (key in item) out[key] = item[key];
  return out;
}

const DIRECTIVE_KEYS = ['id', 'title', 'assignment', 'precedence'] as const;
const MATCH_KEYS = ['id', 'status', 'title', 'unverified'] as const;
const WORKFLOW_KEYS = ['name', 'startable', 'executableNow'] as const;
const PAST_KEYS = ['id', 'role', 'agent', 'exit_status', 'duration_ms', 'tokens'] as const;
const WAITING_KEYS = ['key', 'role', 'agents'] as const;
const ACTIVE_KEYS = ['id', 'role', 'agent', 'pid', 'started_ms'] as const;

describe('task-371 AC 1 / AC 2 — directives list, memory search and workflow list, in process, on the AC 4 repository', () => {
  let f: MarkFixture;
  let tidy: string;
  beforeAll(() => {
    ({ f, tidy } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it('directivesList: the compact entry is id, title, assignment, precedence; warnings unchanged', async () => {
    const value = await call('directives', 'directivesList', { root: f.root, options: {} });
    expect(definedKeys(value)).toEqual(['entries', 'warnings']);
    expect(value['entries']).toEqual([{ id: 'sample', title: 'Sample', assignment: 'unassigned', precedence: 'applies' }]);
    expect(keysOf(value['entries'])).toEqual([[...DIRECTIVE_KEYS]]);
    expect(value['warnings']).toEqual([]);
  });

  it('directivesList with full: the whole entry, the stored record with precedence after assignment', async () => {
    expect(await call('directives', 'directivesList', { root: f.root, options: {}, full: true })).toEqual(stored('directives-list'));
  });

  it('memorySearch: the compact match is id, status, title; query unchanged, no message', async () => {
    const value = await call('memory', 'memorySearch', { root: f.root, options: {} });
    expect(definedKeys(value)).toEqual(['query', 'matches']);
    expect(value['query']).toBe('');
    expect(value['matches']).toEqual([{ id: 't-1', status: 'backlog', title: 'Task t-1' }]);
    expect(keysOf(value['matches'])).toEqual([['id', 'status', 'title']]);
  });

  it('memorySearch with verify: unverified follows title on the match it marks', async () => {
    const value = await call('memory', 'memorySearch', { root: f.root, options: {}, verify: true });
    expect(value['matches']).toEqual([{ id: 't-1', status: 'backlog', title: 'Task t-1', unverified: [tidy] }]);
    expect(keysOf(value['matches'])).toEqual([[...MATCH_KEYS]]);
  });

  it('memorySearch with full (and with verify and full): the whole match, the stored record', async () => {
    expect(await call('memory', 'memorySearch', { root: f.root, options: {}, full: true })).toEqual(stored('memory-search'));
    expect(await call('memory', 'memorySearch', { root: f.root, options: {}, verify: true, full: true })).toEqual(stored('memory-search-verify'));
  });

  it('workflowList: the compact workflow is name, startable, executableNow; baseline and diagnostics unchanged', async () => {
    const whole = stored('workflow-list');
    const value = await call('workflow', 'workflowList', { root: f.root });
    expect(definedKeys(value)).toEqual(Object.keys(whole));
    expect(value['workflows']).toEqual([{ name: 'main', startable: true, executableNow: true }]);
    expect(keysOf(value['workflows'])).toEqual([[...WORKFLOW_KEYS]]);
    expect(value['baseline']).toEqual(whole['baseline']);
    expect(value['diagnostics']).toEqual(whole['diagnostics']);
  });

  it('workflowList with full: the whole ListResult, the stored record', async () => {
    expect(await call('workflow', 'workflowList', { root: f.root, full: true })).toEqual(stored('workflow-list'));
  });

  it('the compact record of each listing is the whole record cut to the compact keys (same values, same order)', async () => {
    const directives = stored('directives-list');
    expect((await call('directives', 'directivesList', { root: f.root, options: {} }))['entries']).toEqual(
      (directives['entries'] as Json[]).map((entry) => pick({ ...entry, id: (entry['frontmatter'] as Json)['id'], title: (entry['frontmatter'] as Json)['title'] }, DIRECTIVE_KEYS)),
    );
    expect((await call('memory', 'memorySearch', { root: f.root, options: {}, verify: true }))['matches']).toEqual(
      (stored('memory-search-verify')['matches'] as Json[]).map((match) => pick(match, MATCH_KEYS)),
    );
    expect((await call('workflow', 'workflowList', { root: f.root }))['workflows']).toEqual(
      (stored('workflow-list')['workflows'] as Json[]).map((workflow) => pick(workflow, WORKFLOW_KEYS)),
    );
  });

  it('the test-only derived Resource wingfoil://directives/list answers the compact record (no full parameter)', async () => {
    const server = new McpServer({ name: 'wingfoil-test', version: '0.0.0' });
    // The params the production server builds for a read with no argument: the root only.
    registerCoreModules(server, CORE_MODULES as CoreModule[], { resolveRoot: () => f.root, buildParams: ({ root }) => ({ root }) });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'wingfoil-test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const result = await client.readResource({ uri: 'wingfoil://directives/list' });
      const value = JSON.parse((result.contents[0] as { text: string }).text) as Json;
      expect(value['entries']).toEqual([{ id: 'sample', title: 'Sample', assignment: 'unassigned', precedence: 'applies' }]);
    } finally {
      await client.close();
    }
  });
});

const GITIGNORE = "# wingfoil agent execute's registry of running agents: local to this checkout, never committed.\n/run/\n";
const STARTED_MS = 1794817800000;

/** The task-240 fixture: one committed run, the planning instance pl-1 open (one waiting step), one live entry. */
function agentProject(): string {
  const repo = makeTempGitRepo();
  writeProject(repo);
  commit(repo, { '.wingfoil/.gitignore': GITIGNORE, 'docs/releases/minor-2.md': element('release', 'minor-2', 'planning') }, 'seed elements');
  commit(repo, { 'docs/plans/pl-1.md': plan('pl-1', 'planning', 'minor-2') }, 'wf(plan): add pl-1');
  recorded(repo, run('task-a', 'green', 1));
  const entry = { id: 'task-a/red/1', pid: process.pid, workflow: 'dev-loop', phase: 'red', element: 'task:task-a', role: 'developer', agent: 'Zed', session: 'not-reported', started_ms: STARTED_MS };
  const path = join(repo, '.wingfoil', 'run', `${entry.id}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(entry)}\n`);
  return repo;
}

describe('task-371 AC 1 / AC 2 — agent list, in process (spec-016 §5; design D3)', () => {
  let repo: string;
  beforeAll(() => {
    repo = agentProject();
  });
  afterAll(() => removeTempDir(repo));

  it('the compact past, waiting and active records carry the fields the console line prints; the keys around them unchanged', async () => {
    const compact = await call('agent', 'agentList', { root: repo, options: {} });
    const whole = await call('agent', 'agentList', { root: repo, options: {}, full: true });
    expect(definedKeys(compact)).toEqual(definedKeys(whole));
    expect(definedKeys(compact)).toEqual(['baseline', 'past', 'waiting', 'active', 'diagnostics']);
    expect(keysOf(compact['past'])).toEqual([[...PAST_KEYS]]);
    expect(keysOf(compact['waiting'])).toEqual([[...WAITING_KEYS]]);
    expect(keysOf(compact['active'])).toEqual([[...ACTIVE_KEYS]]);
    expect(compact['past']).toEqual((whole['past'] as Json[]).map((record) => pick(record, PAST_KEYS)));
    expect(compact['waiting']).toEqual((whole['waiting'] as Json[]).map((step) => pick(step, WAITING_KEYS)));
    expect(compact['active']).toEqual((whole['active'] as Json[]).map((item) => pick(item, ACTIVE_KEYS)));
    expect(compact['baseline']).toEqual(whole['baseline']);
    expect(compact['diagnostics']).toEqual(whole['diagnostics']);
  });

  it('with full: the whole spec-016 §5 record (19 keys), the whole waiting step and the whole §7 entry', async () => {
    const whole = await call('agent', 'agentList', { root: repo, options: {}, full: true });
    expect(whole['past']).toEqual([run('task-a', 'green', 1)]);
    expect(keysOf(whole['waiting'])).toEqual([['instance', 'key', 'workflow', 'phase', 'element', 'role', 'allowedModes', 'agents']]);
    expect(keysOf(whole['active'])).toEqual([['id', 'pid', 'workflow', 'phase', 'element', 'role', 'agent', 'session', 'started_ms']]);
  });

  it('the console text is the same for the compact and the whole value (D3)', async () => {
    const compact = await call('agent', 'agentList', { root: repo, options: {} });
    const whole = await call('agent', 'agentList', { root: repo, options: {}, full: true });
    expect(keysOf(compact['past'])).toEqual([[...PAST_KEYS]]);
    expect(render(compact)).toBe(render(whole));
  });
});
