/**
 * task-372 (`dl-200` (a); `spec-008` §12's `memory show` and `memory types` rows, as amended at the design gate,
 * `bce2918c6`) — the project `memory show` and `memory types` are read on, and the reader of the production MCP
 * Resources they mirror. Not a `.test.ts` file.
 *
 * The project is the REAL `wingfoil init` Scrum scaffold ({@link initWingfoilProject}, the function `wingfoil init
 * --template Scrum` runs) with four documents committed on top:
 *
 * - {@link PROBE_TASK_TEXT} and {@link OLD_ADR_TEXT}, byte for byte the files a real run of the code build wrote in a
 *   scratch copy of the same scaffold: `node <worktree>/dist/cli.js init --template Scrum`, then `memory add --type task
 *   --title "Probe task"`, `memory add --type adr --title "Old choice"` and `memory deprecate adr-001-old-choice
 *   --reason "Retire the probe decision."` — the adr is archived (`deprecated`);
 * - {@link BROKEN_TASK_TEXT}, an unparsable task file that sorts before the probe, whose warning
 *   {@link UNREADABLE_WARNING} is the line the `wingfoil://memory/task/task-001-probe-task` Resource returned for it in
 *   that scratch project (read through `createMcpServer` and the SDK's in-memory client);
 * - {@link ODD_TEXT}, a document under the `task` directory whose `type` (`widget`) `memory.yaml` does not declare: the
 *   `wingfoil://memory/widget/widget-001-odd` Resource answered `resource not found: memory/widget/widget-001-odd` there.
 *
 * {@link SCRUM_COMPACT_TYPES} is the scaffold's `.wingfoil/memory.yaml` (the file that real `init` wrote) read as
 * `spec-008` §12's compact `memory types` record, in the file's order.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { initWingfoilProject } from '../../../src/core';
import { createMcpServer } from '../../../src/mcp/server';
import { commitAll, makeTempGitRepo, writeFixtureFile } from '../../storage/helpers/git-fixture';

export const PROBE_TASK_ID = 'task-001-probe-task';
export const PROBE_TASK_PATH = 'docs/memory/task/task-001-probe-task.md';
export const PROBE_TASK_TEXT =
  '---\nid: task-001-probe-task\ntype: task\ntitle: "Probe task"\nstatus: draft\nformat: 1\n---\n\n<!-- task body. `wingfoil memory add` copies this scaffold, setting only `id`, `title` and\n     `status` (and any `--tags` or `--set` value). Fill the required frontmatter fields and replace\n     these placeholder comments yourself; `wingfoil memory submit` then checks the required fields,\n     moves `status` forward and commits the document as you left it, naming in the commit body the\n     content it carries. -->\n';

export const OLD_ADR_ID = 'adr-001-old-choice';
export const OLD_ADR_PATH = 'docs/memory/adr/adr-001-old-choice.md';
export const OLD_ADR_TEXT =
  '---\nid: adr-001-old-choice\ntype: adr\ntitle: "Old choice"\nstatus: deprecated\ncontributor: ""        # optional — who originated this contribution, if not the git author; credited for AI-generated work derived from it\ncredit: ""             # optional — free-text credit note\nreported_by: []        # optional — LIST of the feedback notes this element answers, as provenance only; restate each note in this element, never copy it\nformat: 1\n---\n\n<!-- adr body. `wingfoil memory add` copies this scaffold, setting only `id`, `title` and\n     `status` (and any `--tags` or `--set` value). Fill the required frontmatter fields and replace\n     these placeholder comments yourself; `wingfoil memory submit` then checks the required fields,\n     moves `status` forward and commits the document as you left it, naming in the commit body the\n     content it carries. -->\n\n<!-- Replacing an earlier adr? This starter scaffold has no `supersedes:` field, and the starter\n     `memory.yaml` no `superseded` state, so approving this adr retires nothing. To use the\n     trigger, add `supersedes: ""` to this scaffold (it holds the full id of the replaced element, e.g.\n     "adr-2-git-backed-storage", never a short form) and give the type its own `states:` in\n     `memory.yaml` whose `sequence` ends in a state listed in `gates`, then an approved state\n     listed in `waiting`, then `superseded`: the trigger fires only when `memory approve` lands\n     in that `waiting` state, and approve moves only out of a gate. Otherwise retire the replaced element with `wingfoil memory deprecate`, naming\n     this one in `--reason`. -->\n';

export const BROKEN_TASK_PATH = 'docs/memory/task/aaa-broken.md';
export const BROKEN_TASK_TEXT = '---\nid: [\n---\n';
export const UNREADABLE_WARNING =
  'W_MEMORY_UNREADABLE (docs/memory/task/aaa-broken.md): unreadable frontmatter in docs/memory/task/aaa-broken.md: unexpected end of the stream within a flow collection (2:1)';

export const ODD_ID = 'widget-001-odd';
export const ODD_PATH = 'docs/memory/task/widget-001-odd.md';
export const ODD_TEXT = '---\nid: widget-001-odd\ntype: widget\ntitle: "Odd"\nstatus: draft\n---\n\nOdd.\n';

/** The Scrum scaffold's declared types, in its `memory.yaml`'s order. */
export const SCRUM_TYPES: readonly string[] = ['adr', 'bug', 'decision-log', 'plan', 'release', 'release-line', 'task', 'tech-spec'];

/** `memory types`' compact record of each Scrum type (`spec-008` §12, design D5 (a)): `type`, `path`, `id_pattern`. */
export const SCRUM_COMPACT_TYPES: readonly { type: string; path: string; id_pattern: string | null }[] = [
  { type: 'adr', path: 'docs/memory/adr/{id}.md', id_pattern: 'adr-{n}-{slug}' },
  { type: 'bug', path: 'docs/memory/bug/{id}.md', id_pattern: 'bug-{n}-{slug}' },
  { type: 'decision-log', path: 'docs/memory/decision-log/{id}.md', id_pattern: 'dl-{n}-{slug}' },
  { type: 'plan', path: 'docs/memory/plan/{scope}/{id}.md', id_pattern: '{workflow}-{phase}-plan' },
  { type: 'release', path: 'docs/memory/release/{id}.md', id_pattern: 'release-{n}' },
  { type: 'release-line', path: 'docs/memory/release-line/{id}.md', id_pattern: 'rl-{n}' },
  { type: 'task', path: 'docs/memory/task/{id}.md', id_pattern: 'task-{n}-{slug}' },
  { type: 'tech-spec', path: 'docs/memory/tech-spec/{id}.md', id_pattern: 'spec-{n}-{slug}' },
];

/** The Scrum scaffold's `defaults.states`, the machine every Scrum type but `plan` takes. */
export const SCRUM_DEFAULT_STATES = { sequence: ['draft', 'pending', 'approved'], gates: { pending: { reject: 'draft' } } };

/**
 * The whole `memory types <type>` record of the Scrum `task` and `plan` types (`spec-008` §12, design D1 (a)), from the
 * scaffold's `memory.yaml`: `task` takes `defaults.states`, `plan` declares its own.
 */
export const SCRUM_TASK_RECORD = {
  type: 'task',
  path: 'docs/memory/task/{id}.md',
  id_pattern: 'task-{n}-{slug}',
  template: { file: 'memory/templates/task.md', frontmatter: { required: ['id', 'type', 'title', 'status'] } },
  amendable: true,
  states: SCRUM_DEFAULT_STATES,
  states_from: 'defaults',
};
export const SCRUM_PLAN_RECORD = {
  type: 'plan',
  path: 'docs/memory/plan/{scope}/{id}.md',
  id_pattern: '{workflow}-{phase}-plan',
  template: { file: 'memory/templates/plan.md', frontmatter: { required: ['id', 'type', 'title', 'status', 'workflow', 'phase'] } },
  amendable: true,
  states: { sequence: ['draft', 'active', 'done'], waiting: ['active'], side: { parked: { from: 'active' } } },
  states_from: 'type',
};
/** `release-line` declares `amendable: false`, the one Scrum type that does. */
export const SCRUM_RELEASE_LINE_RECORD = {
  type: 'release-line',
  path: 'docs/memory/release-line/{id}.md',
  id_pattern: 'rl-{n}',
  template: { file: 'memory/templates/release-line.md', frontmatter: { required: ['id', 'type', 'title', 'status'] } },
  amendable: false,
  states: SCRUM_DEFAULT_STATES,
  states_from: 'defaults',
};

/** The top-level key order of a whole record (`spec-008` §12): the present keys of this list, in this order. */
export const WHOLE_RECORD_KEY_ORDER: readonly string[] = ['type', 'path', 'id_pattern', 'name', 'description', 'tags', 'template', 'amendable', 'states', 'states_from'];

/** The keys of `record` that {@link WHOLE_RECORD_KEY_ORDER} lists, in that order. */
export function wholeRecordKeys(record: object): string[] {
  return WHOLE_RECORD_KEY_ORDER.filter((key) => key in record);
}

/** `spec-008` §6's refusal of an undeclared `memory types` operand, the Scrum scaffold's declared types named. */
export const scrumTypeRefusal = (type: string): string =>
  `invalid argument: <type> '${type}' is not a type memory.yaml declares (declared: ${SCRUM_TYPES.join(', ')})`;

/**
 * A `memory.yaml` with no `defaults` block and no type `states`: every type takes the engine's built-in machine
 * (REQ-STATE-08). `note` declares only its `path`; `memo` also declares `id_pattern`, `name`, `description`, `tags` and
 * `amendable`.
 */
export const BUILT_IN_MEMORY_YAML = `version: 1
types:
  note:
    path: "notes/{id}.md"
  memo:
    path: "memos/{id}.md"
    id_pattern: "memo-{n}-{slug}"
    name: "Memo"
    description: "A short written note"
    tags: [ writing ]
    amendable: true
`;

/** REQ-STATE-08's built-in machine: the value of the Scrum scaffold's `defaults.states`. */
export const BUILT_IN_STATES = { sequence: ['draft', 'pending', 'approved'], gates: { pending: { reject: 'draft' } } };

/** The Scrum scaffold in a temp repository, with the four documents above committed. */
export function memoryReadFixture(): string {
  const repo = makeTempGitRepo();
  const init = initWingfoilProject(repo, 'Scrum');
  if (!init.ok) throw new Error(`fixture bug: wingfoil init failed — ${init.error.message}`);
  writeFixtureFile(repo, PROBE_TASK_PATH, PROBE_TASK_TEXT);
  writeFixtureFile(repo, OLD_ADR_PATH, OLD_ADR_TEXT);
  writeFixtureFile(repo, BROKEN_TASK_PATH, BROKEN_TASK_TEXT);
  writeFixtureFile(repo, ODD_PATH, ODD_TEXT);
  commitAll(repo, 'seed task-372 memory show / memory types fixture');
  return repo;
}

/** A temp repository whose only configuration is {@link BUILT_IN_MEMORY_YAML}, committed. */
export function builtInMachineFixture(): string {
  const repo = makeTempGitRepo();
  writeFixtureFile(repo, '.wingfoil/memory.yaml', BUILT_IN_MEMORY_YAML);
  commitAll(repo, 'seed task-372 built-in machine fixture');
  return repo;
}

/** What `resources/read` returned for a Memory document: the content, and the extra keys the handler adds. */
export interface MemoryResourceRead {
  readonly contents: readonly { uri: string; mimeType?: string; text?: string }[];
  readonly metadata?: Record<string, unknown>;
  readonly warnings?: readonly string[];
}

/** A client of the production MCP server (`createMcpServer`, the one `wingfoil mcp` starts) on `root`. */
export async function connectProductionClient(root: string): Promise<Client> {
  const server = createMcpServer({ resolveRoot: () => root, roles: ['developer'], name: 'wingfoil', version: '9.9.9-test' });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'wingfoil-task-372-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

/** Read `uri` through `client`. */
export async function readResource(client: Client, uri: string): Promise<MemoryResourceRead> {
  return (await client.readResource({ uri })) as unknown as MemoryResourceRead;
}

/** Whether `wingfoil://memory/<type>` resolves (the Resource serves the type) or is refused. */
export async function typeResourceResolves(client: Client, type: string): Promise<boolean> {
  return client.readResource({ uri: `wingfoil://memory/${type}` }).then(
    () => true,
    () => false,
  );
}

/**
 * `memory show`'s record for a document (`spec-008` §12, design D2 (a)): the Resource's `metadata`, then `path`, then
 * `text`, the Resource's `contents[0].text`.
 */
export function showRecordOf(resource: MemoryResourceRead, path: string): Record<string, unknown> {
  const text = resource.contents[0]?.text;
  if (resource.metadata === undefined || typeof text !== 'string') throw new Error('fixture bug: the Resource returned no metadata or no text');
  return { ...resource.metadata, path, text };
}
