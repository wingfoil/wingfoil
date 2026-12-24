/**
 * task-433 (`bug-601`) — how long `scripts/check-mcp-registration.cjs` lets one server session take: 60 s, given as an
 * optional last argument so a test can set a short one, and the jest timeouts of the tests that run the whole check,
 * computed from it.
 *
 * The servers are a fixture script that answers the MCP handshake after a delay, or never; it advertises no channel, or
 * one whose requests it never answers. No test waits for the real limit, and none depends on the load: a refused
 * session's limit is far below the server's delay, an accepted one's far above it, so a loaded machine only makes the
 * refused server slower.
 *
 * The script is imported as a namespace so that a missing export or argument fails these cases, not the type check of
 * the module.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as script from '../../scripts/check-mcp-registration.cjs';
import type { McpRegistrationCheck, McpServerEntry, McpServerObservation } from '../../scripts/check-mcp-registration.cjs';
import { MCP_CHECK_TIMEOUT_MS } from './helpers/mcp-check-timeout';

interface LimitedScript {
  readonly SERVER_SESSION_LIMIT_MS?: number;
  readonly observeServer: (dir: string, entry: McpServerEntry, limitMs?: number) => Promise<McpServerObservation>;
  readonly checkMcpRegistration: (dir: string, expectedChannels?: readonly string[], limitMs?: number) => Promise<McpRegistrationCheck>;
}
const limited = script as unknown as LimitedScript;

/**
 * Far above every limit these cases give. If the limit argument were ignored, a case of one session would fail on the
 * message, or because the slow server was accepted; the case of two sessions would fail on the message with a 20 s limit,
 * on jest's timeout with a 60 s one.
 */
const CASE_TIMEOUT_MS = 90_000;

/**
 * Answers `initialize` after `FIXTURE_DELAY_MS`, or never when it is unset, and no other request; advertises the channel
 * `FIXTURE_CHANNEL` names, or none; ends with its stdin.
 */
const FIXTURE_SERVER = `
const delay = process.env.FIXTURE_DELAY_MS;
const channel = process.env.FIXTURE_CHANNEL;
const capabilities = channel === undefined ? {} : { [channel]: {} };
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += String(chunk);
  const lines = buffer.split('\\n');
  buffer = lines.pop();
  for (const line of lines) {
    const request = JSON.parse(line);
    if (request.method !== 'initialize' || delay === undefined) continue;
    const result = { protocolVersion: request.params.protocolVersion, capabilities, serverInfo: { name: 'fixture', version: '9.9.9' } };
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

  // On a machine so loaded that the handshake alone takes 3 s, this case passes without reaching the list.
  it('refuses a server that answers the handshake and then never lists its channel, naming the limit', async () => {
    const entry = { ...server(), env: { FIXTURE_DELAY_MS: '0', FIXTURE_CHANNEL: 'resources' } };
    await expect(limited.observeServer(dir, entry, 3_000)).rejects.toThrow('no answer within 3000 ms');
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

  // Here a 60 s timer fires after 300 ms, so the case does not wait for the real limit; any other timer keeps its delay.
  // The MCP SDK's own limit for each request is 60 s too, so it is shortened as well: the message is the script's because
  // the script sets its timer before the session's first request, and of two equal timers the first set fires first.
  it('without an argument each session gets 60 s, named by the message', async () => {
    const realSetTimeout = global.setTimeout;
    const spy = jest
      .spyOn(global, 'setTimeout')
      .mockImplementation(((fn: () => void, ms?: number) => realSetTimeout(fn, ms === 60_000 ? 300 : ms)) as typeof setTimeout);
    try {
      await expect(limited.observeServer(dir, server())).rejects.toThrow('no answer within 60000 ms');
      const result = await limited.checkMcpRegistration(dir, []);
      expect(result.message).toContain('the registered server did not answer: no answer within 60000 ms');
      expect(result.message).toContain('the build under development (dist/cli.js) did not answer: no answer within 60000 ms');
    } finally {
      spy.mockRestore();
    }
  }, CASE_TIMEOUT_MS);

  it('a test that runs the whole check has more than twice the limit', () => {
    expect(MCP_CHECK_TIMEOUT_MS).toBeGreaterThan(2 * Number(limited.SERVER_SESSION_LIMIT_MS));
  });

  // Reads the source text: it refuses a timeout other than the shared one, not a case that declares no timeout at all.
  it.each(['mcp-registration.test.ts', 'mcp-registration-wiring.test.ts'])('%s declares no timeout other than the shared one', (file) => {
    const text = readFileSync(join(__dirname, file), 'utf-8');
    expect(text).toContain("import { MCP_CHECK_TIMEOUT_MS } from './helpers/mcp-check-timeout';");
    expect(text).not.toMatch(/_TIMEOUT_MS = |jest\.setTimeout\(/);
    expect(text).not.toMatch(/^[ \t]*\}, (?!MCP_CHECK_TIMEOUT_MS\);)/m);
  });
});
