/**
 * task-407 AC 7 (`bug-482`; design item 5 and D7 (a); reject of 2026-12-26, point 1) — the MCP Resources over a project
 * with one workflow file declaring neither `startable` nor `includable`:
 *
 * - `wingfoil://workflows/-/next` and `/-/status` answer, each payload carrying the file's diagnostic (as the CLI reads);
 * - `wingfoil://workflows` and `wingfoil://workflows/{name}` keep refusing with today's message, which names the file
 *   (D7 (a): their payload has no `diagnostics`), and read no state they could change.
 *
 * The server is `createMcpServer` over the SDK's in-memory transport, as `workflow-state-resources.test.ts`.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpError } from '@modelcontextprotocol/sdk/types.js';

import { createMcpServer } from '../../src/mcp/server';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const CODE = 'E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE';

const MEMORY_YAML = `version: 1.0
types:
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Morgan
      email: morgan@example.invalid
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;

async function connect(root: string): Promise<Client> {
  const server = createMcpServer({ resolveRoot: () => root, roles: ['developer'] });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'task-407', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

async function text(client: Client, uri: string): Promise<string> {
  const content = (await client.readResource({ uri })).contents[0]!;
  if (!('text' in content)) throw new Error(`${uri}: no text content`);
  return content.text;
}

describe('task-407 AC 7 — the MCP Resources with one workflow file neither startable nor includable', () => {
  let repo: string;
  let client: Client;

  beforeAll(async () => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/main.yaml\n  - workflows/custom/draft.yaml\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/main.yaml', 'name: main\nstartable: true\nphases:\n  - name: do\n    role: developer\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/draft.yaml', 'name: draft\nphases:\n  - name: idle\n');
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    commitAll(repo, 'fixture');
    client = await connect(repo);
  });

  afterAll(async () => {
    await client.close();
    removeTempDir(repo);
  });

  it.each(['wingfoil://workflows/-/next', 'wingfoil://workflows/-/status'])('%s answers with the file\'s diagnostic, severity error', async (uri) => {
    const diagnostics = (JSON.parse(await text(client, uri)) as { diagnostics: { code: string; severity: string }[] }).diagnostics;
    const bad = diagnostics.filter((d) => d.code === CODE);
    expect(bad).toHaveLength(1);
    expect(bad[0]?.severity).toBe('error');
  });

  it.each(['wingfoil://workflows', 'wingfoil://workflows/main'])('characterization: %s refuses with today\'s message, which names the file (D7 (a))', async (uri) => {
    const error = (await client.readResource({ uri }).catch((caught: unknown) => caught)) as McpError;
    expect(error).toBeInstanceOf(McpError);
    expect(error.message).toContain(CODE);
    expect(error.message).toContain('draft.yaml');
  });
});
