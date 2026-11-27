/**
 * task-368 AC 3 (P5.2.3, `dl-181`; `spec-004` §4.1, §4.3 as amended, `spec-016` §3.2 step 7, §3.7, §7 as amended;
 * approver rulings D1–D3, D10) — the `agent.execute` Tool of the PRODUCTION server (`createMcpServer`) launches a
 * headless work run only.
 *
 * - red-first, in process (`connectProductionTools` on the fake-adapter repository of
 *   `test/agent/helpers/agent-execute-fixture.ts`): a call whose run resolves `interactive` — stepless with no kind
 *   (the default), `interactive: true`, and the same under `dry-run: true` — is an `isError` result whose text is
 *   `MCP_INTERACTIVE` and whose `structuredContent` is `{ error: MCP_INTERACTIVE, hint: MCP_INTERACTIVE_HINT }`, with
 *   nothing written and no `.wingfoil/run/` entry (D1: the refusal comes at step 7, before anything is spawned);
 *   `agent.execute {}` is the CLI's usage refusal;
 * - red-first, spawned (one case, `node dist/cli.js mcp` over stdio, the fake adapter only): `agent.execute` with
 *   `headless: true` is a success whose text is the `{ "run": <record> }` payload equal to the record committed at
 *   `HEAD` by one new commit `agent: record <run-id>`, `result: 'n/a'`, `exit_status: 0`, the agent's own output not in
 *   it (D3: it goes to the server's stderr);
 * - characterization (D10): no Tool argument selects a verification run — the served schema is
 *   `deriveToolInputSchema(agentExecute)`, the CLI's options, unchanged.
 *
 * Never a real agent CLI: the adapter is the fixture's `fake` (`test/fixtures/agents/fake-agent.cjs`). Red until
 * green: `agent.execute` is not served (`Tool agent.execute not found`), and `MCP_INTERACTIVE` /
 * `MCP_INTERACTIVE_HINT` are not exported (TS2305 under `tsc`, `undefined` under jest). Deterministic: fixed fixture,
 * fixed identity, explicit server environments.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { MCP_INTERACTIVE, MCP_INTERACTIVE_HINT } from '../../src/agent/execute';
import { CORE_MODULES } from '../../src/core';
import { deriveToolInputSchema, deriveVerb, enumerateOperations } from '../../src/core/registry';
import { seed, TASK_ID, TASK_REF } from '../agent/helpers/agent-execute-fixture';
import { CLI_ENTRY } from '../cli/helpers/spawn-cli';
import { git, removeTempDir } from '../storage/helpers/git-fixture';
import { cliEnv, commitsSince, connectProductionTools, gitState } from './helpers/production-tools';

const TIMEOUT_MS = 60_000;

/** The first text content of a Tool result. */
function textOf(result: unknown): string | undefined {
  const content = (result as { content?: ReadonlyArray<{ type: string; text?: string }> }).content;
  return content?.[0]?.text;
}

/** The entries of the active run registry `.wingfoil/run/` (`spec-016` §3.3 step 13), `[]` when it does not exist. */
function runRegistry(root: string): string[] {
  const dir = join(root, '.wingfoil', 'run');
  return existsSync(dir) ? readdirSync(dir) : [];
}

const repos: string[] = [];
afterAll(() => repos.splice(0).forEach(removeTempDir));
function fixture(): string {
  const repo = seed();
  repos.push(repo);
  return repo;
}

describe('task-368 AC 3 — agent.execute over MCP refuses a run that would be interactive (D1, MCP_INTERACTIVE)', () => {
  it('the two constants are exported, with the texts of the design', () => {
    expect({ MCP_INTERACTIVE, MCP_INTERACTIVE_HINT }).toEqual({
      MCP_INTERACTIVE: 'agent execute over MCP launches a headless work run only: an MCP caller has no terminal',
      MCP_INTERACTIVE_HINT: "give headless: true, or run 'wingfoil agent execute' from a terminal",
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ['stepless, no kind given (the default, interactive)', { element: TASK_REF, role: 'developer' }],
    ['interactive: true', { element: TASK_REF, role: 'developer', interactive: true }],
    ['interactive: true with dry-run: true', { element: TASK_REF, role: 'developer', interactive: true, 'dry-run': true }],
  ])(
    '%s: isError, text MCP_INTERACTIVE, structuredContent {error, hint}, nothing written, no .wingfoil/run/ entry',
    async (_label, args) => {
      const root = fixture();
      const before = gitState(root);
      const client = await connectProductionTools(root, {});

      const result = await client.callTool({ name: 'agent.execute', arguments: args });
      await client.close();

      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(MCP_INTERACTIVE);
      expect(result.structuredContent).toEqual({ error: MCP_INTERACTIVE, hint: MCP_INTERACTIVE_HINT });
      expect(gitState(root)).toEqual(before);
      expect(runRegistry(root)).toEqual([]);
    },
    TIMEOUT_MS,
  );

  it('agent.execute {} is the CLI\'s usage refusal: missing required argument: --next or --element, nothing written', async () => {
    const root = fixture();
    const before = gitState(root);
    const client = await connectProductionTools(root, {});

    const result = await client.callTool({ name: 'agent.execute', arguments: {} });
    await client.close();

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('missing required argument: --next or --element');
    expect(gitState(root)).toEqual(before);
  }, TIMEOUT_MS);
});

describe('task-368 AC 3 — no Tool argument selects a verification run (characterization, D10)', () => {
  it('the served agent.execute inputSchema is deriveToolInputSchema(agentExecute): the CLI\'s options, nothing more', async () => {
    const agentExecute = enumerateOperations(CORE_MODULES).find(
      ({ module, operation }) => operation.mutates && `${module.name}.${deriveVerb(module.name, operation.name)}` === 'agent.execute',
    )?.operation;
    expect(agentExecute).toBeDefined();
    const derived = deriveToolInputSchema(agentExecute as NonNullable<typeof agentExecute>) as { properties?: Record<string, unknown> };
    expect(Object.keys(derived.properties ?? {}).filter((name) => /verif/i.test(name))).toEqual([]);

    const client = await connectProductionTools(fixture(), {});
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.find((tool) => tool.name === 'agent.execute')?.inputSchema).toEqual(derived);
  }, TIMEOUT_MS);
});

describe('task-368 AC 3 — a headless work run through `node dist/cli.js mcp` (spawned, the fake adapter)', () => {
  it('agent.execute {element, role, headless: true}: the { run } payload equal to the record committed at HEAD, one commit, no agent output in the result', async () => {
    const root = fixture();
    const before = gitState(root).head;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_ENTRY, 'mcp'],
      cwd: root,
      env: cliEnv() as Record<string, string>,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'wingfoil-task-368-agent-execute', version: '0.0.0' });
    let result: Awaited<ReturnType<Client['callTool']>>;
    try {
      await client.connect(transport);
      result = await client.callTool(
        { name: 'agent.execute', arguments: { element: TASK_REF, role: 'developer', headless: true } },
        undefined,
        { timeout: TIMEOUT_MS },
      );
    } finally {
      await client.close().catch(() => undefined);
    }

    expect({ isError: result.isError ?? false, text: result.isError === true ? textOf(result) : undefined }).toEqual({ isError: false, text: undefined });
    expect(commitsSince(root, before)).toBe(1);
    const runId = `${TASK_ID}/adhoc/1`;
    expect(git(root, ['log', '-1', '--format=%s']).trim()).toBe(`agent: record ${runId}`);
    const lines = git(root, ['show', `HEAD:docs/runs/${TASK_ID}.jsonl`]).split('\n').filter((line) => line.length > 0);
    const record = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
    expect(record).toMatchObject({ id: runId, element: TASK_REF, result: 'n/a', exit_status: 0, state_ref: before });

    const text = textOf(result) as string;
    expect(JSON.parse(text)).toEqual({ run: record });
    // The fake agent prints its session line, `{"session_id":…,"usage":{…}}`, which the record does not carry: it goes
    // to the server's stderr (D3), never into the result.
    expect(text).not.toContain('"usage"');
    expect(text).not.toContain('session_id');
  }, TIMEOUT_MS);
});
