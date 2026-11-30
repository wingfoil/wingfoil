/**
 * task-369 AC 1 and AC 2 (red-first; `dl-192` (a); `spec-004` §2.1 and §3.4 as amended at `ea2ee4da3`; design items 1
 * and D3, D4) — the listed, element-less session Resource `wingfoil://session/{role}`: the text the `{role}-session`
 * Prompt returns without arguments, byte for byte, as a Resource an agent's model can read.
 *
 * Run against the PRODUCTION server (`createMcpServer`, the server `wingfoil mcp` starts) over the SDK's in-memory
 * transport and a real `Client`, so what is asserted is what an agent receives. The fixture is
 * `test/mcp/session-context-resource.test.ts`'s (its helpers copied, not imported), with a fourth directive file
 * (`determinism`) bound to `developer`, so `developer` has two bound blocks besides the global one.
 *
 * - AC 1 (a) `resources/list` lists one `wingfoil://session/<role>` per role of the start-time set, in its order, named
 *   `<role>-session`, `text/markdown`, with the design's description (role substituted);
 *   (b) `resources/templates/list` declares `wingfoil://session/{role}` and the two page templates beside the
 *   execution context's;
 *   (c) a read answers one entry whose text is the argument-less Prompt's message text, byte for byte;
 *   (d) per request: a directive assigned after connecting appears in the next read;
 *   (e) `warnings` carries the role's directive-resolution warnings (D3), none → no `warnings` key;
 *   (f) a write intent is refused, nothing written;
 *   (g) characterization: `tools/list` is still `ALL_TOOLS`.
 * - AC 2: a role outside the set is refused with `-32602` `no session context for undefined role '<role>'` (D4), on
 *   the base URI and on a page URI; a percent-encoded role reads as the decoded one.
 *
 * Expected red: today the server registers no `wingfoil://session/{role}` template, so nothing is listed and a read
 * answers the SDK's own `Resource wingfoil://session/<role> not found`.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { WRITE_INTENT_META_KEY } from '../../src/mcp/read-only';
import { createMcpServer } from '../../src/mcp/server';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { ALL_TOOLS } from './helpers/production-tools';

const MEMORY_YAML = `
version: 1.1
types:
  task:
    path: "docs/04_memory/{release}/{id}.md"
    id_pattern: "task-{n}-{slug}"
`;

const DNA_YAML = `
version: 1.1
project:
  name: Fixture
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
    - name: reviewer
paths:
  sources: [ src/ ]
`;

const ROLES_YAML = `
version: 1.0
assignments:
  developer:
    - testing
    - determinism
  reviewer:
    - code-review
global:
  - doc-versioning
`;

const ROLES = ['developer', 'reviewer'] as const;
const ELEMENT_ID = 'task-001-active';

const ROLE_TEMPLATE = 'wingfoil://session/{role}';
const ROLE_PAGE_TEMPLATE = 'wingfoil://session/{role}/{page}';
const CONTEXT_TEMPLATE = 'wingfoil://session/{role}/{element}/{state}';
const CONTEXT_PAGE_TEMPLATE = 'wingfoil://session/{role}/{element}/{state}/{page}';

/** Design item 1's description of the template, the role substituted. */
function description(role: string): string {
  return `the '${role}' role's directives, as the '${role}-session' prompt returns them without arguments (read-only); paged when long`;
}

function directiveMd(id: string): string {
  return `---\nid: ${id}\nname: "${id}"\ntype: directive\nkind: custom\ntitle: "${id}"\n---\n\n# ${id}\n\nRule body of ${id}.\n`;
}

function taskMd(id: string, body: string): string {
  return ['---', `id: ${id}`, 'type: task', 'release: "v0.1"', 'status: backlog', 'tags: [ context ]', '---', '', body, ''].join('\n');
}

function seed(): string {
  const root = makeTempGitRepo();
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(root, '.wingfoil/roles.yaml', ROLES_YAML);
  for (const id of ['testing', 'determinism', 'code-review', 'doc-versioning']) {
    writeFixtureFile(root, `.wingfoil/directives/custom/${id}.md`, directiveMd(id));
  }
  writeFixtureFile(root, `docs/04_memory/v0.1/${ELEMENT_ID}.md`, taskMd(ELEMENT_ID, 'Body of the active task.'));
  writeFixtureFile(root, 'docs/04_memory/v0.1/task-002-sibling.md', taskMd('task-002-sibling', 'A sibling sharing the context tag.'));
  commitAll(root, 'seed task-369 session-role-resource fixture');
  return root;
}

async function connect(root: string): Promise<Client> {
  const server = createMcpServer({ resolveRoot: () => root, roles: ROLES });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'wingfoil-test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

/** The argument-less Prompt's message text: the reference the role Resource must equal. */
async function promptText(client: Client, role: string): Promise<string> {
  const result = await client.getPrompt({ name: `${role}-session` });
  const content = result.messages[0]!.content;
  if (content.type !== 'text') throw new Error('fixture: the Prompt answered no text');
  return content.text;
}

/** The `text` of a `resources/read` contents entry, `undefined` for a blob or no entry. */
function textOf(entry: { uri: string; text?: string } | { uri: string; blob: string } | undefined): string | undefined {
  return entry !== undefined && 'text' in entry ? entry.text : undefined;
}

/** The rejection of `promise` as an `McpError`, failing the test when it resolves. */
async function refusal(promise: Promise<unknown>): Promise<McpError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof McpError) return error;
    throw error;
  }
  throw new Error('expected the resource read to be refused');
}

/** How many times `needle` occurs in `text`. */
function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe('task-369 AC 1 — wingfoil://session/{role} is listed, once per role (dl-192 (a), spec-004 §2.1)', () => {
  let root: string;
  beforeAll(() => {
    root = seed();
  });
  afterAll(() => removeTempDir(root));

  it('(a) resources/list holds wingfoil://session/developer then wingfoil://session/reviewer, named <role>-session, text/markdown, with the description', async () => {
    const client = await connect(root);
    const { resources } = await client.listResources();
    const session = resources
      .filter((resource) => resource.uri.startsWith('wingfoil://session/'))
      .map((resource) => ({ uri: resource.uri, name: resource.name, mimeType: resource.mimeType, description: resource.description }));
    expect(session).toEqual(
      ROLES.map((role) => ({ uri: `wingfoil://session/${role}`, name: `${role}-session`, mimeType: 'text/markdown', description: description(role) })),
    );
  });

  it('(b) resources/templates/list declares wingfoil://session/{role} and both page templates beside wingfoil://session/{role}/{element}/{state}', async () => {
    const client = await connect(root);
    const { resourceTemplates } = await client.listResourceTemplates();
    const session = resourceTemplates.map((template) => template.uriTemplate).filter((uri) => uri.startsWith('wingfoil://session/'));
    expect([...session].sort()).toEqual([ROLE_TEMPLATE, ROLE_PAGE_TEMPLATE, CONTEXT_TEMPLATE, CONTEXT_PAGE_TEMPLATE].sort());
  });

  it('(g, characterization) tools/list is still ALL_TOOLS: a Resource adds no Tool (REQ-SEC-05, task-368)', async () => {
    const client = await connect(root);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([...ALL_TOOLS]);
  });
});

describe('task-369 AC 1 — a read answers the argument-less {role}-session Prompt text, byte for byte, per request', () => {
  let root: string;
  beforeEach(() => {
    root = seed();
  });
  afterEach(() => removeTempDir(root));

  it('(c) one text/markdown entry for the requested URI, equal to the Prompt text; # Role: developer, one ## Directive: block per bound and global id', async () => {
    const uri = 'wingfoil://session/developer';
    const client = await connect(root);

    const result = await client.readResource({ uri });

    expect(result.contents).toHaveLength(1);
    expect(result.contents[0]).toEqual({ uri, mimeType: 'text/markdown', text: await promptText(client, 'developer') });
    const text = textOf(result.contents[0]) ?? '';
    expect(text.startsWith('# Role: developer')).toBe(true);
    for (const id of ['testing', 'determinism', 'doc-versioning']) {
      expect(occurrences(text, `## Directive: ${id}\n`)).toBe(1);
    }
    expect(text).not.toContain('## Directive: code-review');
  });

  it('(c) the role decides the directives: wingfoil://session/reviewer carries the reviewer Prompt text', async () => {
    const client = await connect(root);
    const result = await client.readResource({ uri: 'wingfoil://session/reviewer' });
    expect(textOf(result.contents[0])).toBe(await promptText(client, 'reviewer'));
    expect(textOf(result.contents[0])).toContain('## Directive: code-review');
  });

  it('(d) a directive assigned to developer and committed after connecting appears in the next read', async () => {
    const client = await connect(root);
    const before = await client.readResource({ uri: 'wingfoil://session/developer' });
    expect(textOf(before.contents[0])).toContain('## Directive: testing');

    writeFixtureFile(root, '.wingfoil/directives/custom/fresh.md', directiveMd('fresh'));
    writeFixtureFile(root, '.wingfoil/roles.yaml', ROLES_YAML.replace('    - determinism', '    - determinism\n    - fresh'));
    commitAll(root, 'assign fresh to developer');

    const after = await client.readResource({ uri: 'wingfoil://session/developer' });
    expect(textOf(after.contents[0])).toContain('## Directive: fresh');
    expect(textOf(after.contents[0])).toContain('Rule body of fresh.');
    expect(textOf(after.contents[0])).toBe(await promptText(client, 'developer'));
  });

  it('(e) with nothing to report, the read carries no warnings key', async () => {
    const client = await connect(root);
    const result = await client.readResource({ uri: 'wingfoil://session/developer' });
    expect(result.contents).toHaveLength(1);
    expect(result).not.toHaveProperty('warnings');
  });

  it("(e) a bound id with no directive file: warnings is [\"directive 'dangling' bound to role 'developer' has no directive file\"] (D3)", async () => {
    writeFixtureFile(root, '.wingfoil/roles.yaml', ROLES_YAML.replace('    - testing', '    - testing\n    - dangling'));
    commitAll(root, 'bind a directive with no file');
    const client = await connect(root);

    const result = await client.readResource({ uri: 'wingfoil://session/developer' });

    expect(result.warnings).toEqual(["directive 'dangling' bound to role 'developer' has no directive file"]);
    expect(textOf(result.contents[0])).toBe(await promptText(client, 'developer'));
  });

  it('(f) a read carrying a write intent is refused with resources are read-only; the fixture is byte for byte unchanged', async () => {
    const client = await connect(root);
    const snapshot = snapshotPersistence(root, ['.wingfoil/roles.yaml', '.wingfoil/directives/custom/testing.md', `docs/04_memory/v0.1/${ELEMENT_ID}.md`]);
    let message = '(no error thrown — resources/read-with-write-intent unexpectedly succeeded)';
    try {
      await client.request(
        {
          method: 'resources/read',
          params: { uri: 'wingfoil://session/developer', _meta: { [WRITE_INTENT_META_KEY]: { text: 'overwrite attempt' } } },
        } as never,
        z.unknown(),
      );
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('resources are read-only');
    expect(message).not.toContain('not found');
    assertPersistenceUnchanged(root, snapshot, 'task-369 AC 1 (f)');
  });
});

describe('task-369 AC 2 — an unknown role is refused with the session channel’s not-found error (spec-004 §3.4, D4)', () => {
  let root: string;
  let client: Client;
  beforeAll(async () => {
    root = seed();
    client = await connect(root);
  });
  afterAll(() => removeTempDir(root));

  it.each(['wingfoil://session/ghost', 'wingfoil://session/ghost/2'])("%s → -32602 no session context for undefined role 'ghost'", async (uri) => {
    const error = await refusal(client.readResource({ uri }));
    expect(error.code).toBe(ErrorCode.InvalidParams);
    expect(error.message).toBe("MCP error -32602: no session context for undefined role 'ghost'");
  });

  it('a percent-encoded role (wingfoil://session/develop%65r) reads as developer', async () => {
    const result = await client.readResource({ uri: 'wingfoil://session/develop%65r' });
    expect(result.contents).toHaveLength(1);
    expect(textOf(result.contents[0])).toBe(await promptText(client, 'developer'));
  });
});
