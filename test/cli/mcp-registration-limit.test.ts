/**
 * task-433 (`bug-601`) — how long `scripts/check-mcp-registration.cjs` lets one server session take: 60 s, given as an
 * optional last argument so a test can set a short one, and the jest timeouts of the tests that run the whole check,
 * computed from it.
 *
 * The servers are a fixture script that answers the MCP handshake after a delay, or never, and advertises no channel. No
 * test waits for the real limit, and none depends on the load: a refused session's limit is far below the server's
 * delay, an accepted one's far above it, so a loaded machine only makes the refused server slower.
 *
 * The script is imported as a namespace so that a missing export or argument fails these cases, not the type check of
 * the module.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as script from '../../scripts/check-mcp-registration.cjs';
import type { McpRegistrationCheck, McpServerEntry, McpServerObservation } from '../../scripts/check-mcp-registration.cjs';

interface LimitedScript {
  readonly SERVER_SESSION_LIMIT_MS?: number;
  readonly observeServer: (dir: string, entry: McpServerEntry, limitMs?: number) => Promise<McpServerObservation>;
  readonly checkMcpRegistration: (dir: string, expectedChannels?: readonly string[], limitMs?: number) => Promise<McpRegistrationCheck>;
}
const limited = script as unknown as LimitedScript;

/** Long enough for today's two 20 s sessions to end, so the red fails on the message and not on jest's timeout. */
const CASE_TIMEOUT_MS = 90_000;

/** Answers `initialize` after `FIXTURE_DELAY_MS`, or never when it is unset; ends with its stdin. */
const FIXTURE_SERVER = `
const delay = process.env.FIXTURE_DELAY_MS;
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += String(chunk);
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const request = JSON.parse(line);
    if (request.method !== 'initialize' || delay === undefined) continue;
    const result = { protocolVersion: request.params.protocolVersion, capabilities: {}, serverInfo: { name: 'fixture', version: '9.9.9' } };
    setTimeout(() => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n'), Number(delay));
  }
});
process.stdin.on('end', () => process.exit(0));
`;

const PINNED_BIN = 'node_modules/wingfoil-released/dist/cli.js';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'wf-mcpreg-limit-'));
  for (const file of [PINNED_BIN, 'dist/cli.js']) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), FIXTURE_SERVER);
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { 'wingfoil-released': 'npm:wingfoil@9.9.9' } }));
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { wingfoil: { command: 'node', args: [PINNED_BIN, 'mcp'] } } }));
});

afterAll(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
});

function server(delayMs?: number): McpServerEntry {
  return { command: 'node', args: [PINNED_BIN, 'mcp'], ...(delayMs === undefined ? {} : { env: { FIXTURE_DELAY_MS: String(delayMs) } }) };
}

describe('the limit of one server session is an argument (task-433 AC 1, bug-601)', () => {
  it('refuses a server slower than the limit, naming the limit', async () => {
    await expect(limited.observeServer(dir, server(500), 50)).rejects.toThrow('no answer within 50 ms');
  }, CASE_TIMEOUT_MS);

  it('accepts the same server within a longer limit', async () => {
    await expect(limited.observeServer(dir, server(500), 30_000)).resolves.toEqual({
      version: '9.9.9',
      channels: [],
      lists: {},
      resourceReads: {},
      promptGets: {},
    });
  }, CASE_TIMEOUT_MS);

  it('refuses a server that never answers, naming the limit', async () => {
    await expect(limited.observeServer(dir, server(), 300)).rejects.toThrow('no answer within 300 ms');
  }, CASE_TIMEOUT_MS);

  it('applies the limit to the registered server and to the build under development', async () => {
    const result = await limited.checkMcpRegistration(dir, [], 300);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('the registered server did not answer: no answer within 300 ms');
    expect(result.message).toContain('the build under development (dist/cli.js) did not answer: no answer within 300 ms');
  }, CASE_TIMEOUT_MS);
});

describe('the limit and the jest timeouts agree (task-433 AC 2, bug-601)', () => {
  it('the limit is 60 s', () => {
    expect(limited.SERVER_SESSION_LIMIT_MS).toBe(60_000);
  });

  it('a test that runs the whole check has more than twice the limit', async () => {
    const { MCP_CHECK_TIMEOUT_MS } = await import('./helpers/mcp-check-timeout');
    expect(MCP_CHECK_TIMEOUT_MS).toBeGreaterThan(2 * Number(limited.SERVER_SESSION_LIMIT_MS));
  });

  it.each(['mcp-registration.test.ts', 'mcp-registration-wiring.test.ts'])('%s takes every timeout of its own from the shared one', (file) => {
    const text = readFileSync(join(__dirname, file), 'utf-8');
    expect(text).toContain("import { MCP_CHECK_TIMEOUT_MS } from './helpers/mcp-check-timeout';");
    expect(text).not.toMatch(/_TIMEOUT_MS = /);
    expect(text).not.toMatch(/^ {2}\}, (?!MCP_CHECK_TIMEOUT_MS\);)/m);
  });
});
