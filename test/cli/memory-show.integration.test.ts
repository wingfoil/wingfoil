/**
 * task-372 AC 1 and AC 5 (red-first; `dl-200` (a); `spec-008` §6 and §12's `memory show` row and §2's generic console
 * rendering, as amended at the design gate, `bce2918c6`; design D2 (a) and D5 (a), as ruled at `9871bc8d7`) —
 * `wingfoil memory show <id>` through the REAL compiled CLI.
 *
 * - `--format json`: exit 0, stdout one JSON value that deep-equals `{...metadata, path, text: contents[0].text}` of the
 *   `wingfoil://memory/<type>/<id>` Resource read through `createMcpServer` on the same project, key order included;
 *   stderr one `{"warning": <w>}` line per `warnings[i]` of that read;
 * - `--format console` and the default: `renderGenericConsole(JSON.parse(<json stdout>), { color: false })`, stderr one
 *   `warning: <w>` line per warning (§12: "Console: §2's generic rendering");
 * - an archived (deprecated) element is shown; a short reference prints the full id's record;
 * - an id no document carries: exit 1, stdout empty, `error: document not found: <id>` (`{"error": …}` under json);
 *   a document whose `type` is undeclared: exit 1, the same refusal last on stderr;
 * - no operand: exit 2, the registrar's missing-operand error, worded as a real run of the code build words it for
 *   `directive show` (`node test/cli/fixtures/cli-harness.cjs $(pwd)/dist $(pwd)/test/cli/fixtures/wingfoil-root
 *   directive show` → `error: missing required argument: <name>` and `hint: usage: wingfoil directive show <name>`);
 * - AC 5: `memory show` prints one record and takes no `--full`: `memory show <id> --full` is exit 2, stdout empty,
 *   `error: unknown option '--full'` (the line a real run printed for `directive show sample --full` on the same
 *   harness).
 *
 * BDD: `P1.5-memory-search.feature`, "Show one Memory document as the Resource serves it", one test titled with the
 * scenario's name.
 *
 * Expected red: commander refuses the command, `error: unknown command 'show'`, exit 2.
 */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { initWingfoilProject } from '../../src/core';
import { renderGenericConsole } from '../../src/cli/output';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import {
  ODD_ID,
  OLD_ADR_ID,
  OLD_ADR_PATH,
  PROBE_TASK_ID,
  PROBE_TASK_PATH,
  UNREADABLE_WARNING,
  connectProductionClient,
  memoryReadFixture,
  readResource,
  showRecordOf,
} from '../core/helpers/memory-read-fixture';
import { runCliEntry, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(120_000);

const outcome = (run: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: run.status, stdout: run.stdout, stderr: run.stderr });

const KEYS = ['id', 'type', 'status', 'title', 'path', 'text'];

describe('task-372 AC 1 — memory show on the Scrum scaffold, against the Resource', () => {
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

  it('--format json: exit 0, the Resource\'s {...metadata, path, text}, key order included; one {"warning"} line per Resource warning', async () => {
    const resource = await readResource(client, `wingfoil://memory/task/${PROBE_TASK_ID}`);
    const run = runCliEntry(repo, ['memory', 'show', PROBE_TASK_ID, '--format', 'json']);
    expect(run.status).toBe(0);
    const record = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(record).toEqual(showRecordOf(resource, PROBE_TASK_PATH));
    expect(Object.keys(record)).toEqual(KEYS);
    expect(run.stdout).toBe(`${JSON.stringify(record)}\n`);
    expect(resource.warnings).toEqual([UNREADABLE_WARNING]);
    expect(run.stderr).toBe((resource.warnings ?? []).map((warning) => `${JSON.stringify({ warning })}\n`).join(''));
  });

  it('--format console and the default: the generic rendering of the json record; one `warning: <w>` line per Resource warning', async () => {
    const resource = await readResource(client, `wingfoil://memory/task/${PROBE_TASK_ID}`);
    const asJson = runCliEntry(repo, ['memory', 'show', PROBE_TASK_ID, '--format', 'json']);
    expect(asJson.status).toBe(0);
    const expected = {
      status: 0,
      stdout: renderGenericConsole(JSON.parse(asJson.stdout), { color: false }),
      stderr: (resource.warnings ?? []).map((warning) => `warning: ${warning}\n`).join(''),
    };
    expect(outcome(runCliEntry(repo, ['memory', 'show', PROBE_TASK_ID, '--format', 'console']))).toEqual(expected);
    expect(outcome(runCliEntry(repo, ['memory', 'show', PROBE_TASK_ID]))).toEqual(expected);
  });

  it('an archived (deprecated) adr is shown as the Resource serves it, with no warning (the broken file is a task file)', async () => {
    const resource = await readResource(client, `wingfoil://memory/adr/${OLD_ADR_ID}`);
    const run = runCliEntry(repo, ['memory', 'show', OLD_ADR_ID, '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const record = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(record).toEqual(showRecordOf(resource, OLD_ADR_PATH));
    expect(record['status']).toBe('deprecated');
    expect(Object.keys(record)).toEqual(KEYS);
  });

  it('a short reference prints the full id\'s record', () => {
    const byReference = runCliEntry(repo, ['memory', 'show', 'task-1', '--format', 'json']);
    const byId = runCliEntry(repo, ['memory', 'show', PROBE_TASK_ID, '--format', 'json']);
    expect(byReference.status).toBe(0);
    expect(outcome(byReference)).toEqual(outcome(byId));
    expect((JSON.parse(byReference.stdout) as { id: string }).id).toBe(PROBE_TASK_ID);
  });

  it('an id no document carries: exit 1, stdout empty, `error: document not found: <id>`', () => {
    expect(outcome(runCliEntry(repo, ['memory', 'show', 'task-999-x']))).toEqual({ status: 1, stdout: '', stderr: 'error: document not found: task-999-x\n' });
    const asJson = runCliEntry(repo, ['memory', 'show', 'task-999-x', '--format', 'json']);
    expect(outcome(asJson)).toEqual({ status: 1, stdout: '', stderr: `${JSON.stringify({ error: 'document not found: task-999-x' })}\n` });
  });

  it('a document whose type memory.yaml does not declare: exit 1, stdout empty, `error: document not found: <id>` last on stderr', () => {
    const run = runCliEntry(repo, ['memory', 'show', ODD_ID]);
    expect([run.status, run.stdout]).toEqual([1, '']);
    expect(run.stderr.endsWith(`error: document not found: ${ODD_ID}\n`)).toBe(true);
  });

  it('no operand: exit 2, the registrar\'s missing-operand error', () => {
    expect(outcome(runCliEntry(repo, ['memory', 'show']))).toEqual({
      status: 2,
      stdout: '',
      stderr: 'error: missing required argument: <id>\nhint: usage: wingfoil memory show <id>\n',
    });
  });
});

describe('task-372 AC 5 — memory show prints one record and takes no --full', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryReadFixture();
  });
  afterAll(() => removeTempDir(repo));

  it('`memory show <id> --full`: exit 2, stdout empty, `error: unknown option \'--full\'`', () => {
    expect(outcome(runCliEntry(repo, ['memory', 'show', PROBE_TASK_ID, '--full']))).toEqual({ status: 2, stdout: '', stderr: "error: unknown option '--full'\n" });
  });
});

describe('task-372 — P1.5-memory-search.feature', () => {
  const API_DESIGN_ID = 'adr-001-api-design';
  const API_DESIGN_PATH = 'docs/memory/adr/adr-001-api-design.md';
  let repo: string;
  let client: Client;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    const init = initWingfoilProject(repo, 'Scrum');
    if (!init.ok) throw new Error(`fixture bug: wingfoil init failed — ${init.error.message}`);
    writeFixtureFile(repo, API_DESIGN_PATH, ['---', `id: ${API_DESIGN_ID}`, 'type: adr', 'title: "API design"', 'status: approved', 'tags: [ architecture ]', '---', '', '# API design', '', 'Resources are nouns.', ''].join('\n'));
    commitAll(repo, 'seed task-372 P1.5 show scenario');
    client = await connectProductionClient(repo);
  });
  afterAll(async () => {
    await client.close();
    removeTempDir(repo);
  });

  it('Show one Memory document as the Resource serves it', async () => {
    const resource = await readResource(client, `wingfoil://memory/adr/${API_DESIGN_ID}`);
    const run = runCliEntry(repo, ['memory', 'show', API_DESIGN_ID, '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const record = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(Object.keys(record)).toEqual(KEYS);
    expect([record['id'], record['type'], record['status'], record['title']]).toEqual([API_DESIGN_ID, 'adr', 'approved', 'API design']);
    expect(record).toEqual(showRecordOf(resource, API_DESIGN_PATH));
    expect(outcome(runCliEntry(repo, ['memory', 'show', 'adr-999-nothing']))).toEqual({ status: 1, stdout: '', stderr: 'error: document not found: adr-999-nothing\n' });
  });
});
