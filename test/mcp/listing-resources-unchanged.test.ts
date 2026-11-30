/**
 * task-371 AC 7 (characterization; design "AC 7 — the Resources, one by one", approved at the design gate) — the
 * production MCP Resources that mirror a listing keep their payload when the CLI listings turn compact (`dl-215` (A)):
 *
 * - `wingfoil://memory/{type}` mirrors `memory search --type`: it stays — one `{ id, title, status, tags }` object
 *   per document of the type (`spec-004` §2.1), and an undeclared type is refused with "resource not found"
 *   (`bug-451`'s reference behaviour);
 * - `wingfoil://workflows` mirrors `workflow list`: it stays — one `{ name, kind, description }` object per loaded
 *   workflow, sorted by name, from the working tree (`spec-017` §9, `dl-040`).
 *
 * No production Resource mirrors `directives list` or `agent list`, and neither of the two takes a `full`
 * parameter: their URI and template carry no such variable. The server is `createMcpServer`, the one `wingfoil mcp`
 * starts, over the SDK's in-memory transport. This suite passes on first run: it pins today's behaviour.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createMcpServer } from '../../src/mcp/server';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const DNA_YAML = `
version: 1.1
project:
  name: "Fixture Project"
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Test User
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;

const MEMORY_YAML = `
version: 1.1
types:
  task:
    path: "docs/04_memory/{release}/{id}.md"
  adr:
    path: "docs/04_memory/design/adrs/{id}.md"
`;

const WORKFLOWS_YAML = `
version: 1
include:
  - workflows/custom/sw-life-cycle.yaml
  - workflows/custom/dev-loop.yaml
`;

const SW_LIFE_CYCLE_YAML = `
name: sw-life-cycle
kind: main
description: "the end-to-end lifecycle"
phases:
  - name: inception
`;

const DEV_LOOP_YAML = `
name: dev-loop
kind: sub
description: "TDD loop"
phases:
  - name: red
`;

function doc(id: string, type: string, status: string, title: string, tags: string): string {
  return ['---', `id: ${id}`, `type: ${type}`, `title: "${title}"`, `status: ${status}`, `tags: ${tags}`, 'release: "v0.1"', '---', '', `Body of ${id}.`, ''].join('\n');
}

function seed(): string {
  const root = makeTempGitRepo();
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/workflows.yaml', WORKFLOWS_YAML);
  writeFixtureFile(root, '.wingfoil/workflows/custom/sw-life-cycle.yaml', SW_LIFE_CYCLE_YAML);
  writeFixtureFile(root, '.wingfoil/workflows/custom/dev-loop.yaml', DEV_LOOP_YAML);
  writeFixtureFile(root, 'docs/04_memory/v0.1/task-002-bar.md', doc('task-002-bar', 'task', 'backlog', 'Bar', '[ t, u ]'));
  writeFixtureFile(root, 'docs/04_memory/v0.1/task-001-foo.md', doc('task-001-foo', 'task', 'in-progress', 'Foo', '[ t ]'));
  writeFixtureFile(root, 'docs/04_memory/design/adrs/adr-001-foo.md', doc('adr-001-foo', 'adr', 'accepted', 'Adr Foo', '[]'));
  commitAll(root, 'seed task-371 AC 7 listing-resources fixture');
  return root;
}

function textOf(result: { contents: ReadonlyArray<unknown> }): string {
  const content = result.contents[0] as { text?: string };
  if (typeof content.text !== 'string') throw new Error('fixture bug: the Resource returned no text content');
  return content.text;
}

describe('task-371 AC 7 — the production Resources that mirror a listing keep their payload (characterization)', () => {
  let root: string;
  let client: Client;

  beforeAll(async () => {
    root = seed();
    const server = createMcpServer({ resolveRoot: () => root, roles: ['developer'], name: 'wingfoil', version: '9.9.9-test' });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'wingfoil-test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });
  afterAll(async () => {
    await client.close();
    removeTempDir(root);
  });

  it('(characterization) wingfoil://memory/{type} lists { id, title, status, tags } per document of the type, sorted by id', async () => {
    const tasks = JSON.parse(textOf(await client.readResource({ uri: 'wingfoil://memory/task' }))) as unknown[];
    expect(tasks).toEqual([
      { id: 'task-001-foo', title: 'Foo', status: 'in-progress', tags: ['t'] },
      { id: 'task-002-bar', title: 'Bar', status: 'backlog', tags: ['t', 'u'] },
    ]);
    for (const entry of tasks) expect(Object.keys(entry as object)).toEqual(['id', 'title', 'status', 'tags']);
    const adrs = JSON.parse(textOf(await client.readResource({ uri: 'wingfoil://memory/adr' }))) as unknown[];
    expect(adrs).toEqual([{ id: 'adr-001-foo', title: 'Adr Foo', status: 'accepted', tags: [] }]);
  });

  it('(characterization) wingfoil://memory/{type} refuses an undeclared type with "resource not found"', async () => {
    await expect(client.readResource({ uri: 'wingfoil://memory/no-such-type' })).rejects.toThrow('resource not found: memory/no-such-type');
  });

  it('(characterization) wingfoil://workflows lists { name, kind, description } per loaded workflow, sorted by name', async () => {
    const workflows = JSON.parse(textOf(await client.readResource({ uri: 'wingfoil://workflows' }))) as unknown[];
    expect(workflows).toEqual([
      { name: 'dev-loop', kind: 'sub', description: 'TDD loop' },
      { name: 'sw-life-cycle', kind: 'main', description: 'the end-to-end lifecycle' },
    ]);
    for (const entry of workflows) expect(Object.keys(entry as object)).toEqual(['name', 'kind', 'description']);
  });

  it('(characterization) neither takes a full parameter: the memory template has the one variable {type}, the workflows URI none', async () => {
    const templates = (await client.listResourceTemplates()).resourceTemplates.map((template) => template.uriTemplate);
    expect(templates).toContain('wingfoil://memory/{type}');
    // No query expansion (`{?…}`, `{&…}`) on the listing template; `wingfoil://memory/{type}/{id}` is the document fetch.
    expect(templates.filter((template) => template.startsWith('wingfoil://memory/{type}{'))).toEqual([]);
    const uris = (await client.listResources()).resources.map((resource) => resource.uri);
    expect(uris).toContain('wingfoil://workflows');
    expect([...templates, ...uris].filter((uri) => /full/i.test(uri))).toEqual([]);
  });
});
