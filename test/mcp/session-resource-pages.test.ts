/**
 * task-369 AC 3 (red-first, `bug-374`; `spec-004` §2.1 "Pages" and §3.4 as amended at `ea2ee4da3`; design item 2,
 * D1 (a), D2 (a)) — a session Resource whose text exceeds 32,768 bytes is served in pages, each ending with a marker
 * line naming the next page; joined back, the pages give the text byte for byte.
 *
 * Run against the PRODUCTION server (`createMcpServer`) over the SDK's in-memory transport and a real `Client`. The
 * fixture is `test/mcp/session-context-resource.test.ts`'s (its helpers copied, not imported) plus two generated
 * directives bound to `developer`, so both the role Resource and the execution context of `task:task-001-active` are
 * larger than `bug-374`'s 436,204 bytes:
 *
 * - `bulk`: about 440,000 bytes of 100-byte ASCII lines (99 characters and an LF);
 * - `accents`: one 40,000-byte line of `é` (two bytes each), longer than a page, for the code-point cut;
 *
 * and a binding of `dangling` (no file), so every read carries one warning (pin h).
 *
 * - (a) the marker lines and the page sizes; (b) the join of the role Resource's pages; (c) the same for the execution
 *   context at `HEAD`, whose markers name the resolved sha; (d) `/1` serves page 1, a page read twice is the same;
 *   (e) a page past the last and (f) a malformed page are refused (`-32602`); (g) every page is valid UTF-8; (h) every
 *   page carries page 1's warnings; (i, characterization) a text of at most 32,768 bytes is served unchanged; (j,
 *   characterization) the Prompts are not paged.
 *
 * Expected red: today the role Resource and the page templates are not registered (the SDK answers `Resource … not
 * found`), and the execution context is served whole, with no marker line.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';

import { assembleExecutionContext } from '../../src/core';
import { createMcpServer } from '../../src/mcp/server';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

/** The page size `spec-004` §2.1 states, written here as its literal. */
const P = 32768;
/** The execution context `bug-374` measured on this repository. */
const BUG_374_BYTES = 436204;
const MAX_PAGES = 200;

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
  reviewer:
    - code-review
global:
  - doc-versioning
`;

const LARGE_ROLES_YAML = ROLES_YAML.replace('    - testing', '    - testing\n    - bulk\n    - accents\n    - dangling');
const DANGLING_WARNING = "directive 'dangling' bound to role 'developer' has no directive file";

const ROLES = ['developer', 'reviewer'] as const;
const ELEMENT_ID = 'task-001-active';
const ELEMENT = `task:${ELEMENT_ID}`;

function directiveMd(id: string, body = `Rule body of ${id}.\n`): string {
  return `---\nid: ${id}\nname: "${id}"\ntype: directive\nkind: custom\ntitle: "${id}"\n---\n\n# ${id}\n\n${body}`;
}

function taskMd(id: string, body: string): string {
  return ['---', `id: ${id}`, 'type: task', 'release: "v0.1"', 'status: backlog', 'tags: [ context ]', '---', '', body, ''].join('\n');
}

/** 4,400 lines of 99 ASCII characters and an LF: 440,000 bytes. */
function bulkBody(): string {
  const lines: string[] = [];
  for (let n = 0; n < 4400; n += 1) {
    const head = `bulk line ${String(n).padStart(5, '0')} `;
    lines.push(`${head}${'x'.repeat(99 - head.length)}\n`);
  }
  return lines.join('');
}

/** One line of 20,000 `é` (U+00E9, two bytes in UTF-8): 40,000 bytes, then an LF. */
function accentsBody(): string {
  return `${'é'.repeat(20000)}\n`;
}

function seed(large: boolean): string {
  const root = makeTempGitRepo();
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(root, '.wingfoil/roles.yaml', large ? LARGE_ROLES_YAML : ROLES_YAML);
  for (const id of ['testing', 'code-review', 'doc-versioning']) {
    writeFixtureFile(root, `.wingfoil/directives/custom/${id}.md`, directiveMd(id));
  }
  if (large) {
    writeFixtureFile(root, '.wingfoil/directives/custom/bulk.md', directiveMd('bulk', bulkBody()));
    writeFixtureFile(root, '.wingfoil/directives/custom/accents.md', directiveMd('accents', accentsBody()));
  }
  writeFixtureFile(root, `docs/04_memory/v0.1/${ELEMENT_ID}.md`, taskMd(ELEMENT_ID, 'Body of the active task.'));
  writeFixtureFile(root, 'docs/04_memory/v0.1/task-002-sibling.md', taskMd('task-002-sibling', 'A sibling sharing the context tag.'));
  commitAll(root, 'seed task-369 session-resource-pages fixture');
  return root;
}

function headSha(root: string): string {
  return git(root, ['rev-parse', 'HEAD']).trim();
}

async function connect(root: string): Promise<Client> {
  const server = createMcpServer({ resolveRoot: () => root, roles: ROLES });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'wingfoil-test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

/** The `{role}-session` Prompt's message text, with or without `element` and `state`. */
async function promptText(client: Client, role: string, args?: { element: string; state: string }): Promise<string> {
  const result = await client.getPrompt(args === undefined ? { name: `${role}-session` } : { name: `${role}-session`, arguments: args });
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

interface Page {
  readonly uri: string;
  readonly text: string;
  /** The page without its last line and the LF before it. */
  readonly piece: string;
  /** The page's last line. */
  readonly marker: string;
  readonly warnings: unknown;
}

function cut(uri: string, text: string, warnings: unknown): Page {
  const lf = text.lastIndexOf('\n');
  if (lf < 0) throw new Error(`page ${uri} has no LF before a marker line`);
  return { uri, text, piece: text.slice(0, lf), marker: text.slice(lf + 1), warnings };
}

const NEXT = /^<!-- wingfoil: page (\d+) of (\d+); the context continues: read the MCP resource "([^"]+)" -->$/;
const LAST = /^<!-- wingfoil: page (\d+) of (\d+); the end of the context -->$/;

/** Read `base`, then every URI a marker names, until the last page. */
async function readAllPages(client: Client, base: string): Promise<Page[]> {
  const pages: Page[] = [];
  let uri: string | undefined = base;
  while (uri !== undefined) {
    if (pages.length >= MAX_PAGES) throw new Error(`more than ${MAX_PAGES} pages from ${base}`);
    const result = await client.readResource({ uri });
    expect(result.contents).toHaveLength(1);
    const page = cut(uri, textOf(result.contents[0]) ?? '', result.warnings);
    pages.push(page);
    const next = NEXT.exec(page.marker);
    uri = next === null ? undefined : next[3];
  }
  return pages;
}

/** Every marker line, pinned exactly: page k of n names `nextUri(k + 1)`, the last says the end. */
function expectMarkers(pages: readonly Page[], nextUri: (k: number) => string): void {
  const n = pages.length;
  expect(n).toBeGreaterThan(1);
  pages.forEach((page, index) => {
    const k = index + 1;
    expect(Buffer.byteLength(page.text, 'utf8')).toBeLessThanOrEqual(P);
    expect(page.marker).toBe(
      k < n
        ? `<!-- wingfoil: page ${k} of ${n}; the context continues: read the MCP resource "${nextUri(k + 1)}" -->`
        : `<!-- wingfoil: page ${n} of ${n}; the end of the context -->`,
    );
    expect(page.text.endsWith(`\n${page.marker}`)).toBe(true);
  });
  expect(pages[n - 1]!.marker).toMatch(LAST);
}

/** Whether `text` is valid UTF-8 as served: it round-trips through a Buffer and holds no U+FFFD. */
function validUtf8(text: string): boolean {
  return Buffer.from(text, 'utf8').toString('utf8') === text && !text.includes('�');
}

describe('task-369 AC 3 — a session Resource above 32,768 bytes is served in pages (bug-374, spec-004 §2.1)', () => {
  let root: string;
  let client: Client;
  let sha: string;
  const ROLE_URI = 'wingfoil://session/developer';
  const CONTEXT_URI = `wingfoil://session/developer/${ELEMENT}/HEAD`;

  beforeAll(async () => {
    root = seed(true);
    sha = headSha(root);
    client = await connect(root);
  }, 60000);
  afterAll(() => removeTempDir(root));

  it('the fixture: both texts are larger than bug-374’s 436,204 bytes', async () => {
    expect(Buffer.byteLength(await promptText(client, 'developer'), 'utf8')).toBeGreaterThan(BUG_374_BYTES);
    expect(Buffer.byteLength(await promptText(client, 'developer', { element: ELEMENT, state: 'HEAD' }), 'utf8')).toBeGreaterThan(BUG_374_BYTES);
  }, 60000);

  it('(a) the role Resource: every page at most 32,768 bytes; page k names wingfoil://session/developer/k+1, the last says the end', async () => {
    const pages = await readAllPages(client, ROLE_URI);
    expectMarkers(pages, (k) => `wingfoil://session/developer/${k}`);
  }, 60000);

  it('(b) the role Resource: the pages, each without its marker line and the LF before it, join into the argument-less Prompt text', async () => {
    const pages = await readAllPages(client, ROLE_URI);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.map((page) => page.piece).join('')).toBe(await promptText(client, 'developer'));
  }, 60000);

  it('(c) the execution context at HEAD: the markers name …/task:task-001-active/<sha of HEAD>/k+1; the join equals the Prompt text with element and state', async () => {
    const pages = await readAllPages(client, CONTEXT_URI);
    expectMarkers(pages, (k) => `wingfoil://session/developer/${ELEMENT}/${sha}/${k}`);
    expect(pages.map((page) => page.piece).join('')).toBe(await promptText(client, 'developer', { element: ELEMENT, state: 'HEAD' }));
  }, 60000);

  it('(d) …/1 serves the base URI’s page; reading the same page twice gives the same bytes', async () => {
    const base = textOf((await client.readResource({ uri: ROLE_URI })).contents[0]);
    const first = textOf((await client.readResource({ uri: `${ROLE_URI}/1` })).contents[0]);
    const again = textOf((await client.readResource({ uri: `${ROLE_URI}/1` })).contents[0]);
    expect(base).toBeDefined();
    expect(cut(ROLE_URI, base!, undefined).marker).toMatch(NEXT);
    expect(first).toBe(base);
    expect(again).toBe(first);
    const second = textOf((await client.readResource({ uri: `${ROLE_URI}/2` })).contents[0]);
    expect(textOf((await client.readResource({ uri: `${ROLE_URI}/2` })).contents[0])).toBe(second);
    const contextBase = textOf((await client.readResource({ uri: `wingfoil://session/developer/${ELEMENT}/${sha}` })).contents[0]);
    expect(textOf((await client.readResource({ uri: `wingfoil://session/developer/${ELEMENT}/${sha}/1` })).contents[0])).toBe(contextBase);
  }, 60000);

  it('(e) page n + 1 → -32602 page <n+1> out of range: the session context ends at page <n>', async () => {
    const n = (await readAllPages(client, ROLE_URI)).length;
    const error = await refusal(client.readResource({ uri: `${ROLE_URI}/${n + 1}` }));
    expect(error.code).toBe(ErrorCode.InvalidParams);
    expect(error.message).toBe(`MCP error -32602: page ${n + 1} out of range: the session context ends at page ${n}`);
  }, 60000);

  it('(e) the same past the last page of the execution context', async () => {
    const n = (await readAllPages(client, CONTEXT_URI)).length;
    const error = await refusal(client.readResource({ uri: `wingfoil://session/developer/${ELEMENT}/${sha}/${n + 1}` }));
    expect(error.code).toBe(ErrorCode.InvalidParams);
    expect(error.message).toBe(`MCP error -32602: page ${n + 1} out of range: the session context ends at page ${n}`);
  }, 60000);

  it.each(['0', '01', 'x', '-1'])('(f) page %s → -32602 malformed page <page as JSON>: a page is a positive integer with no leading zero', async (page) => {
    const error = await refusal(client.readResource({ uri: `${ROLE_URI}/${page}` }));
    expect(error.code).toBe(ErrorCode.InvalidParams);
    expect(error.message).toBe(`MCP error -32602: malformed page ${JSON.stringify(page)}: a page is a positive integer with no leading zero`);
  });

  it.each(['0', '01', 'x', '-1'])('(f) the same on an execution context page: %s', async (page) => {
    const error = await refusal(client.readResource({ uri: `wingfoil://session/developer/${ELEMENT}/${sha}/${page}` }));
    expect(error.code).toBe(ErrorCode.InvalidParams);
    expect(error.message).toBe(`MCP error -32602: malformed page ${JSON.stringify(page)}: a page is a positive integer with no leading zero`);
  });

  it('(g) the 40,000-byte line of é: every page is valid UTF-8, and the join equals the Prompt text', async () => {
    const prompt = await promptText(client, 'developer');
    expect(prompt).toContain('é'.repeat(20000));
    const pages = await readAllPages(client, ROLE_URI);
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(validUtf8(page.text)).toBe(true);
    expect(pages.map((page) => page.piece).join('')).toBe(prompt);
  }, 60000);

  it('(h) every page’s warnings equals page 1’s, on the role Resource and on the execution context', async () => {
    for (const base of [ROLE_URI, CONTEXT_URI]) {
      const pages = await readAllPages(client, base);
      expect(pages.length).toBeGreaterThan(1);
      expect(pages[0]!.warnings).toEqual(expect.arrayContaining([DANGLING_WARNING]));
      for (const page of pages) expect(page.warnings).toEqual(pages[0]!.warnings);
    }
  }, 60000);

  it('(j, characterization) the Prompts are not paged: getPrompt returns the whole text, with no marker line', async () => {
    const bare = await promptText(client, 'developer');
    expect(bare).toContain('## Directive: bulk');
    expect(bare).toContain('## Directive: accents');
    expect(bare).not.toContain('<!-- wingfoil: page');
    const withElement = await promptText(client, 'developer', { element: ELEMENT, state: sha });
    const built = assembleExecutionContext(root, { role: 'developer', element: { type: 'task', id: ELEMENT_ID }, stateRef: sha });
    if (!built.ok) throw new Error(`fixture: expected a context, got ${built.error.code}: ${built.error.message}`);
    expect(withElement).toBe(built.value.payload);
    expect(withElement).not.toContain('<!-- wingfoil: page');
  }, 60000);
});

describe('task-369 AC 3 (i, characterization) — a text of at most 32,768 bytes is served unchanged, with no marker line', () => {
  let root: string;
  beforeAll(() => {
    root = seed(false);
  });
  afterAll(() => removeTempDir(root));

  it('the execution context of the seed without the generated directives: one page, the builder payload, no marker', async () => {
    const sha = headSha(root);
    const client = await connect(root);
    const built = assembleExecutionContext(root, { role: 'developer', element: { type: 'task', id: ELEMENT_ID }, stateRef: sha });
    if (!built.ok) throw new Error(`fixture: expected a context, got ${built.error.code}: ${built.error.message}`);
    expect(Buffer.byteLength(built.value.payload, 'utf8')).toBeLessThanOrEqual(P);

    const result = await client.readResource({ uri: `wingfoil://session/developer/${ELEMENT}/${sha}` });

    expect(result.contents).toHaveLength(1);
    expect(textOf(result.contents[0])).toBe(built.value.payload);
    expect(textOf(result.contents[0])).not.toContain('<!-- wingfoil: page');
  });
});
