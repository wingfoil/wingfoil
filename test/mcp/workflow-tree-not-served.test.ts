/**
 * task-383 AC 4 (characterization; `spec-017` §7.13, §8, §9 as approved at `task-374`'s gate and amended at this
 * task's, ruling D7 of `task-374`'s gate kept by this task's D1) — `workflow tree` is CLI only until `dl-040`: the
 * production MCP server (`createMcpServer`, the SDK's in-memory transport) lists no Resource, no Resource template
 * and no Tool for it, and `spec-017` states the read (§7.13, the §9 row, §8's `TreeResult`).
 *
 * Passes before and after green: the production server hand-registers its Resources and derives Tools only for the
 * `mutates: true` operations, and `workflowTree` is `mutates: false` (as `test/mcp/verify-not-served.test.ts` pins
 * for `verify`). The registry side — `workflow.workflowTree` registered, `wingfoil://workflow/tree/{ref}` derived by
 * the test-only mechanical registrar — is `test/core/production-registry.test.ts` and `test/core/parity.test.ts`;
 * `docs/cli-reference.md`'s entry is pinned by `test/docs/cli-reference.test.ts` once the command ships.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createMcpServer } from '../../src/mcp/server';

const SPECS = join(__dirname, '..', '..', 'docs', '04_memory', 'design', 'specs');
const SPEC_017 = readFileSync(join(SPECS, readdirSync(SPECS).find((file) => file.startsWith('spec-017-'))!), 'utf-8');

describe('task-383 AC 4 — the production MCP server serves workflow tree on no channel (spec-017 §9, not until dl-040)', () => {
  let client: Client;

  beforeAll(async () => {
    const server = createMcpServer({ resolveRoot: () => '/fixture-root', roles: ['developer'], name: 'wingfoil', version: '0.0.0-test' });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'task-383-workflow-tree-not-served', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterAll(async () => {
    await client.close();
  });

  it('no Resource URI contains workflow/tree (and the server does list Resources)', async () => {
    const { resources } = await client.listResources();
    expect(resources.length).toBeGreaterThan(0);
    expect(resources.map((resource) => resource.uri).filter((uri) => uri.includes('workflow/tree'))).toEqual([]);
  });

  it('no Resource template contains workflow/tree', async () => {
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((template) => template.uriTemplate).filter((uri) => uri.includes('workflow/tree'))).toEqual([]);
  });

  it('no Tool is named workflow.tree or workflow.workflowTree (and the server does list Tools)', async () => {
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.map((tool) => tool.name).filter((name) => name === 'workflow.tree' || name === 'workflow.workflowTree')).toEqual([]);
  });
});

describe('task-383 AC 4 — spec-017 states the read', () => {
  it('§7.13 is the `tree` paragraph', () => {
    expect(SPEC_017).toContain('**7.13 `tree`**');
  });

  it('§9\'s table has the workflowTree row: module workflow, mutates false, none served', () => {
    const row = SPEC_017.split('\n').find((line) => line.startsWith('| `workflowTree` | `workflow` | false | '));
    expect(row).toBeDefined();
    expect(row).toContain('none served (below)');
  });

  it('§8 declares interface TreeResult', () => {
    expect(SPEC_017).toContain('interface TreeResult');
  });
});
