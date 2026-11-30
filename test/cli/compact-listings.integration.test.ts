/**
 * task-371 AC 1 and AC 2, through the REAL compiled CLI (red-first; `dl-215` (A); `spec-008` §12's `--full` row as
 * amended at the design gate, `324599e36`; `spec-016` §5 as amended at `48e7135a4`; design D1 (a), D2 (a), D3):
 *
 * - `directives list`, `memory search` (and `--verify`) and `workflow list`, on the AC 4 repository
 *   (`./helpers/format-bytes-fixture`): under `--format json` and `--format yaml` each record holds exactly D1's keys,
 *   in order, the wrapper keys unchanged; `--format console` (and the default) prints
 *   `renderGenericConsole(JSON.parse(<json stdout>), { color: false })`, a table — a header line and one line per
 *   record; stderr and the exit code are the same as `--full`'s, which are the stored ones;
 * - `directives list` on the static fixture, literally: the table under `entries:`;
 * - `agent list` on the task-240 fixture (`test/core/helpers/agent-list-fixture`): the compact json and yaml keys, and the
 *   same console bytes with or without `--full` (D3: `renderAgentListConsole` prints only the compact fields).
 *
 * BDD: `P5.1.4-cli-ux.feature`, "Listings print one compact record per item; --full prints the whole record", one test
 * titled with the scenario's name.
 *
 * Expected red: the default prints today's whole record (jest: the whole record's keys where the compact ones are
 * expected), and `--full` is refused today: `error: unknown option '--full'`, exit 2.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { load as yamlLoad } from 'js-yaml';

import { renderGenericConsole } from '../../src/cli/output';
import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { commit, element, plan, recorded, run, writeProject } from '../core/helpers/agent-list-fixture';
import type { MarkFixture } from '../core/helpers/history-mark-fixture';
import { formatBytesFixture, storedPath } from './helpers/format-bytes-fixture';
import { CLI_FIXTURE_ROOT, runCliEntry, runCliHarness, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(240_000);

type Json = Record<string, unknown>;

const outcome = (spawned: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: spawned.status, stdout: spawned.stdout, stderr: spawned.stderr });
const keysOf = (list: unknown): string[][] => (list as Json[]).map((item) => Object.keys(item));
const lines = (...all: readonly string[]): string => all.join('\n') + '\n';

/** One listing of the AC 4 repository: its args, the stored run's name, the list key and the compact keys. */
interface Listing {
  readonly args: readonly string[];
  readonly name: string;
  readonly list: string;
  readonly keys: readonly string[];
}

const LISTINGS: readonly Listing[] = [
  { args: ['directives', 'list'], name: 'directives-list', list: 'entries', keys: ['id', 'title', 'assignment', 'precedence'] },
  { args: ['memory', 'search'], name: 'memory-search', list: 'matches', keys: ['id', 'status', 'title'] },
  { args: ['memory', 'search', '--verify'], name: 'memory-search-verify', list: 'matches', keys: ['id', 'status', 'title', 'unverified'] },
  { args: ['workflow', 'list'], name: 'workflow-list', list: 'workflows', keys: ['name', 'startable', 'executableNow'] },
];

const stored = (name: string, format: string, stream: 'stdout' | 'stderr'): string => readFileSync(storedPath(name, format, stream), 'utf-8');

describe('task-371 AC 1 / AC 2 — the listings print compact records by default, the whole record under --full', () => {
  let f: MarkFixture;
  beforeAll(() => {
    f = formatBytesFixture().f;
  });
  afterAll(() => removeTempDir(f.root));

  it.each(LISTINGS.map((listing) => [listing.args.join(' '), listing]))('`%s --format json`: each record holds exactly the compact keys; the wrapper keys and stderr are --full\'s', (_label, listing) => {
    const compact = f.wingfoil([...listing.args, '--format', 'json']);
    expect([compact.status, compact.stderr]).toEqual([0, stored(listing.name, 'json', 'stderr')]);
    const value = JSON.parse(compact.stdout) as Json;
    const whole = JSON.parse(stored(listing.name, 'json', 'stdout')) as Json;
    expect(Object.keys(value)).toEqual(Object.keys(whole));
    expect(keysOf(value[listing.list])).toEqual((whole[listing.list] as Json[]).map(() => [...listing.keys]));
    for (const key of Object.keys(whole).filter((name) => name !== listing.list)) expect(value[key]).toEqual(whole[key]);
  });

  it.each(LISTINGS.map((listing) => [listing.args.join(' '), listing]))('`%s --format yaml`: the same compact value as --format json', (_label, listing) => {
    const asYaml = f.wingfoil([...listing.args, '--format', 'yaml']);
    expect([asYaml.status, asYaml.stderr]).toEqual([0, stored(listing.name, 'yaml', 'stderr')]);
    const value = yamlLoad(asYaml.stdout) as Json;
    expect(keysOf(value[listing.list])).toEqual([[...listing.keys]]);
    expect(value).toEqual(JSON.parse(f.wingfoil([...listing.args, '--format', 'json']).stdout));
  });

  it.each(LISTINGS.map((listing) => [listing.args.join(' '), listing]))('`%s`: --format console and the default print the generic rendering of the compact json, a table; stderr is --full\'s', (_label, listing) => {
    const asJson = f.wingfoil([...listing.args, '--format', 'json']);
    const value = JSON.parse(asJson.stdout) as Json;
    expect(keysOf(value[listing.list])).toEqual([[...listing.keys]]);
    const expected = renderGenericConsole(value, { color: false });
    const asConsole = f.wingfoil([...listing.args, '--format', 'console']);
    expect([asConsole.status, asConsole.stdout]).toEqual([0, expected]);
    expect(f.wingfoil(listing.args).stdout).toBe(expected);
    // stderr is outside the projection: the same lines as --full's under the same format.
    expect(asConsole.stderr).toBe(f.wingfoil([...listing.args, '--full', '--format', 'console']).stderr);
  });

  it.each(LISTINGS.map((listing) => [listing.args.join(' '), listing]))('`%s --full --format json`: the stored whole record, its stderr and exit code', (_label, listing) => {
    expect(outcome(f.wingfoil([...listing.args, '--full', '--format', 'json']))).toEqual({
      status: 0,
      stdout: stored(listing.name, 'json', 'stdout'),
      stderr: stored(listing.name, 'json', 'stderr'),
    });
  });
});

describe('task-371 AC 1 — `directives list` on the static fixture, literally', () => {
  it('the default prints the entries as a table: a header line and one line per entry, under `entries:`', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list']))).toEqual({
      status: 0,
      stdout: lines('entries:', '  id      title   assignment  precedence', '  sample  Sample  unassigned  applies', 'warnings: (none)'),
      stderr: '',
    });
  });

  it('--format json prints the one compact entry', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list', '--format', 'json']))).toEqual({
      status: 0,
      stdout: '{"entries":[{"id":"sample","title":"Sample","assignment":"unassigned","precedence":"applies"}],"warnings":[]}\n',
      stderr: '',
    });
  });
});

const GITIGNORE = "# wingfoil agent execute's registry of running agents: local to this checkout, never committed.\n/run/\n";
const STARTED_MS = 1794817800000;

describe('task-371 AC 1 / AC 2 — agent list (spec-016 §5; design D3)', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
    commit(repo, { '.wingfoil/.gitignore': GITIGNORE, 'docs/releases/minor-2.md': element('release', 'minor-2', 'planning') }, 'seed elements');
    commit(repo, { 'docs/plans/pl-1.md': plan('pl-1', 'planning', 'minor-2') }, 'wf(plan): add pl-1');
    recorded(repo, run('task-a', 'green', 1));
    // The Jest worker's own pid: alive while the spawned CLI reads the registry.
    const entry = { id: 'task-a/red/1', pid: process.pid, workflow: 'dev-loop', phase: 'red', element: 'task:task-a', role: 'developer', agent: 'Zed', session: 'not-reported', started_ms: STARTED_MS };
    const path = join(repo, '.wingfoil', 'run', `${entry.id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(entry)}\n`);
  });
  afterAll(() => removeTempDir(repo));

  it('--format json and --format yaml: past, waiting and active hold the compact keys; --full the whole records', () => {
    for (const format of ['json', 'yaml'] as const) {
      const compact = runCliEntry(repo, ['agent', 'list', '--format', format]);
      expect(compact.status).toBe(0);
      const value = (format === 'json' ? JSON.parse(compact.stdout) : yamlLoad(compact.stdout)) as Json;
      expect(Object.keys(value)).toEqual(['baseline', 'past', 'waiting', 'active', 'diagnostics']);
      expect(keysOf(value['past'])).toEqual([['id', 'role', 'agent', 'exit_status', 'duration_ms', 'tokens']]);
      expect(keysOf(value['waiting'])).toEqual([['key', 'role', 'agents']]);
      expect(keysOf(value['active'])).toEqual([['id', 'role', 'agent', 'pid', 'started_ms']]);
      const full = runCliEntry(repo, ['agent', 'list', '--full', '--format', format]);
      expect(full.status).toBe(0);
      const whole = (format === 'json' ? JSON.parse(full.stdout) : yamlLoad(full.stdout)) as Json;
      expect(whole['past']).toEqual([run('task-a', 'green', 1)]);
      expect(keysOf(whole['waiting'])).toEqual([['instance', 'key', 'workflow', 'phase', 'element', 'role', 'allowedModes', 'agents']]);
      expect(keysOf(whole['active'])).toEqual([['id', 'pid', 'workflow', 'phase', 'element', 'role', 'agent', 'session', 'started_ms']]);
      expect(value['baseline']).toEqual(whole['baseline']);
      expect(value['diagnostics']).toEqual(whole['diagnostics']);
      expect(compact.stderr).toBe(full.stderr);
    }
  });

  it('the console is the same bytes with or without --full', () => {
    const plain = runCliEntry(repo, ['agent', 'list']);
    expect(plain.status).toBe(0);
    expect(outcome(runCliEntry(repo, ['agent', 'list', '--full']))).toEqual(outcome(plain));
  });
});

describe('task-371 — P5.1.4-cli-ux.feature', () => {
  it('Listings print one compact record per item; --full prints the whole record', () => {
    const compact = runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list', '--format', 'json']);
    expect(compact.status).toBe(0);
    const entries = (JSON.parse(compact.stdout) as { entries: Json[] }).entries;
    expect(keysOf(entries)).toEqual([['id', 'title', 'assignment', 'precedence']]);
    const table = runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list']);
    expect(table.status).toBe(0);
    expect(table.stdout.split('\n').slice(0, 3)).toEqual(['entries:', '  id      title   assignment  precedence', '  sample  Sample  unassigned  applies']);
    const full = runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list', '--full', '--format', 'json']);
    expect(full.status).toBe(0);
    const whole = (JSON.parse(full.stdout) as { entries: Json[] }).entries;
    expect(whole[0]).toEqual(expect.objectContaining({ path: 'directives/custom/sample.md', frontmatter: expect.objectContaining({ id: 'sample' }) }));
  });
});
