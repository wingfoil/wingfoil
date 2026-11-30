/**
 * task-372 AC 2 and AC 5 (red-first; `dl-200` (a), `dl-215` (A); `spec-008` §6 and §12's `memory types` row and §2's
 * generic console rendering, as amended at the design gate, `bce2918c6`; design D1 (a) and D5 (a), as ruled at
 * `9871bc8d7`) — `wingfoil memory types [<type>]` through the REAL compiled CLI.
 *
 * - AC 2: `memory types --format json` prints `{types: [...]}`, one record per type `memory.yaml` declares, in its
 *   order, the type set equal to the `{type}` values for which `wingfoil://memory/{type}` resolves on the production
 *   server (`createMcpServer`, each candidate read once); `memory types task` prints the type's whole record;
 *   `memory types nosuch` and `memory types ''` exit 2, stdout empty, one `error:` line (one `{"error": …}` line under
 *   json), the declared types named in the Scrum scaffold's order;
 * - AC 5: without `--full`, every record has exactly `type`, `path`, `id_pattern`, in order, under json and yaml, and
 *   the console prints §2's table (a `types:` heading, a header line, one line per type), which is
 *   `renderGenericConsole` of the json payload; `--full` prints the whole records; `memory types task --full` prints
 *   the bytes of `memory types task`.
 *
 * The expected records are the Scrum scaffold's `memory.yaml` (a real `node <worktree>/dist/cli.js init --template
 * Scrum`, `../core/helpers/memory-read-fixture`) read as the amended row states.
 *
 * Expected red: commander refuses the command, `error: unknown command 'types'`, exit 2.
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { load as yamlLoad } from 'js-yaml';

import { renderGenericConsole } from '../../src/cli/output';
import { removeTempDir } from '../storage/helpers/git-fixture';
import {
  SCRUM_COMPACT_TYPES,
  SCRUM_TASK_RECORD,
  SCRUM_TYPES,
  connectProductionClient,
  memoryReadFixture,
  scrumTypeRefusal,
  typeResourceResolves,
  wholeRecordKeys,
} from '../core/helpers/memory-read-fixture';
import { runCliEntry, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(120_000);

const outcome = (run: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: run.status, stdout: run.stdout, stderr: run.stderr });

describe('task-372 AC 2 — memory types on the Scrum scaffold', () => {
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

  it('--format json: exit 0, {types: [...]} in memory.yaml\'s order, the types the wingfoil://memory/{type} Resources accept', async () => {
    const run = runCliEntry(repo, ['memory', 'types', '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const value = JSON.parse(run.stdout) as { types: { type: string }[] };
    expect(Object.keys(value)).toEqual(['types']);
    const listed = value.types.map((record) => record.type);
    expect(listed).toEqual(SCRUM_TYPES);
    const candidates = [...listed, 'nosuch', 'types', 'widget'];
    const resolving: string[] = [];
    for (const candidate of candidates) if (await typeResourceResolves(client, candidate)) resolving.push(candidate);
    expect(resolving).toEqual(listed);
  });

  it('`memory types task --format json`: exit 0, the whole record of the type, in the row\'s key order', () => {
    const run = runCliEntry(repo, ['memory', 'types', 'task', '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const record = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(record).toEqual(SCRUM_TASK_RECORD);
    expect(Object.keys(record)).toEqual(['type', 'path', 'id_pattern', 'template', 'amendable', 'states', 'states_from']);
  });

  it.each([['nosuch'], ['']])("`memory types '%s'`: exit 2, stdout empty, one error line naming the declared types", (type) => {
    expect(outcome(runCliEntry(repo, ['memory', 'types', type]))).toEqual({ status: 2, stdout: '', stderr: `error: ${scrumTypeRefusal(type)}\n` });
  });

  it("`memory types nosuch --format json`: exit 2, stdout empty, one {\"error\": …} line", () => {
    expect(outcome(runCliEntry(repo, ['memory', 'types', 'nosuch', '--format', 'json']))).toEqual({
      status: 2,
      stdout: '',
      stderr: `${JSON.stringify({ error: scrumTypeRefusal('nosuch') })}\n`,
    });
  });
});

describe('task-372 AC 5 — memory types, the compact default and --full', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryReadFixture();
  });
  afterAll(() => removeTempDir(repo));

  it('json, no --full: each record is exactly `type`, `path`, `id_pattern`, in order', () => {
    const run = runCliEntry(repo, ['memory', 'types', '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const value = JSON.parse(run.stdout) as { types: Record<string, unknown>[] };
    expect(value).toEqual({ types: SCRUM_COMPACT_TYPES });
    for (const record of value.types) expect(Object.keys(record)).toEqual(['type', 'path', 'id_pattern']);
    expect(run.stdout).toBe(`${JSON.stringify({ types: SCRUM_COMPACT_TYPES })}\n`);
  });

  it('yaml, no --full: the same compact records, the same key order', () => {
    const run = runCliEntry(repo, ['memory', 'types', '--format', 'yaml']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const value = yamlLoad(run.stdout) as { types: Record<string, unknown>[] };
    expect(value).toEqual({ types: SCRUM_COMPACT_TYPES });
    for (const record of value.types) expect(Object.keys(record)).toEqual(['type', 'path', 'id_pattern']);
  });

  it('console and the default, no --full: §2\'s table — a `types:` heading, a header line, one line per type', () => {
    const asJson = runCliEntry(repo, ['memory', 'types', '--format', 'json']);
    expect(asJson.status).toBe(0);
    const expected = renderGenericConsole(JSON.parse(asJson.stdout), { color: false });
    const byConsole = runCliEntry(repo, ['memory', 'types', '--format', 'console']);
    expect(outcome(byConsole)).toEqual({ status: 0, stdout: expected, stderr: '' });
    expect(outcome(runCliEntry(repo, ['memory', 'types']))).toEqual({ status: 0, stdout: expected, stderr: '' });
    const lines = byConsole.stdout.split('\n');
    expect(lines[0]).toBe('types:');
    expect((lines[1] ?? '').trim().split(/\s+/)).toEqual(['type', 'path', 'id_pattern']);
    expect(lines.slice(2, 2 + SCRUM_COMPACT_TYPES.length).map((line) => line.trim().split(/\s+/))).toEqual(
      SCRUM_COMPACT_TYPES.map((record) => [record.type, record.path, record.id_pattern as string]),
    );
    expect(lines.slice(2 + SCRUM_COMPACT_TYPES.length)).toEqual(['']);
  });

  it('--full, json and yaml: the whole records, in memory.yaml\'s order, each the record `memory types <type>` prints', () => {
    const asJson = runCliEntry(repo, ['memory', 'types', '--full', '--format', 'json']);
    expect([asJson.status, asJson.stderr]).toEqual([0, '']);
    const records = (JSON.parse(asJson.stdout) as { types: Record<string, unknown>[] }).types;
    expect(records.map((record) => record['type'])).toEqual(SCRUM_TYPES);
    expect(records.find((record) => record['type'] === 'task')).toEqual(SCRUM_TASK_RECORD);
    for (const record of records) {
      expect(Object.keys(record)).toEqual(wholeRecordKeys(record));
      const single = runCliEntry(repo, ['memory', 'types', record['type'] as string, '--format', 'json']);
      expect(JSON.parse(single.stdout)).toEqual(record);
    }
    const asYaml = runCliEntry(repo, ['memory', 'types', '--full', '--format', 'yaml']);
    expect([asYaml.status, asYaml.stderr]).toEqual([0, '']);
    expect(yamlLoad(asYaml.stdout)).toEqual({ types: records });
  });

  it('`memory types task --full` prints the bytes of `memory types task`, under json and console', () => {
    for (const format of ['json', 'console']) {
      const plain = runCliEntry(repo, ['memory', 'types', 'task', '--format', format]);
      expect(plain.status).toBe(0);
      expect(outcome(runCliEntry(repo, ['memory', 'types', 'task', '--full', '--format', format]))).toEqual(outcome(plain));
    }
  });
});
