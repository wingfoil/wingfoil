/**
 * task-371 AC 1 and AC 2 (red-first) — through the REAL compiled CLI, the four listings print one compact record per
 * item by default, in `console`, `json` and `yaml`, and the whole record under `--full` (`dl-215` (A); `spec-008` §12's
 * `--full` row and §2 "The console rendering" rule 6, as amended at task-371's design gate, `324599e36`; design D1 (a),
 * D2 (a), D3).
 *
 * BDD: `P5.1.4-cli-ux.feature`, "Listings print one compact record per item; --full prints the whole record"
 * (task-371's red), one test titled with the scenario's name, on the static `test/cli/fixtures/wingfoil-root/`.
 *
 * The repository is the AC 4 one of `./helpers/format-bytes-fixture` (fixed-date hand commits, so every sha is the same on
 * every machine). The expected compact records are the D1 projection of the whole records stored under
 * `test/cli/fixtures/format-bytes/` (captured from real runs of the code build); the stored `--format json` bytes are
 * `JSON.stringify` of their parse plus a newline, so the compact bytes are the same serialization of the projection.
 * stderr and the exit status are the stored ones: the warnings are the same with or without `--full`.
 *
 * - `json`: stdout is the projection's bytes; `yaml`: stdout parses to the projection;
 * - `console` (and the default format): stdout is `renderGenericConsole(<projection>, { color: false })` for
 *   `directives list`, `memory search` and `workflow list` (a table, rule 6), and `--full --format console` is
 *   `renderGenericConsole(<whole record>)`; `agent list`'s console text is the same with or without `--full` (D3);
 * - `agent list` `--format json` on this repository: its three sections are empty, so the compact and the whole payload
 *   are the same bytes (the populated sections are `test/core/compact-listings.test.ts`'s).
 *
 * Expected red: today the default prints the whole record (the projection assertions fail on the extra keys) and
 * `--full` is an unknown option (exit `2`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load as yamlLoad } from 'js-yaml';

import { renderGenericConsole } from '../../src/cli/output';
import { removeTempDir } from '../storage/helpers/git-fixture';
import type { MarkFixture } from '../core/helpers/history-mark-fixture';
import { FORMAT_BYTES_DIR, formatBytesFixture, storedPath } from './helpers/format-bytes-fixture';
import { CLI_FIXTURE_ROOT, runCliHarness, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(240_000);

const STATUS = JSON.parse(readFileSync(join(FORMAT_BYTES_DIR, 'status.json'), 'utf-8')) as Record<string, Record<string, number>>;

type Rec = Record<string, unknown>;

/** The keys of `record`, in `keys`' order, those present only. */
function pick(record: Rec, keys: readonly string[]): Rec {
  const out: Rec = {};
  for (const key of keys) if (key in record) out[key] = record[key];
  return out;
}

/** `spec-008` §12's compact projection of one listing's whole payload (design D1 (a)). */
const PROJECTIONS: Record<string, (whole: Rec) => Rec> = {
  'directives-list': (whole) => ({
    ...whole,
    entries: (whole['entries'] as Rec[]).map((entry) => ({
      id: (entry['frontmatter'] as Rec)['id'],
      title: (entry['frontmatter'] as Rec)['title'],
      assignment: entry['assignment'],
      precedence: entry['precedence'],
    })),
  }),
  'memory-search': (whole) => ({ ...whole, matches: (whole['matches'] as Rec[]).map((match) => pick(match, ['id', 'status', 'title', 'unverified'])) }),
  'memory-search-verify': (whole) => ({ ...whole, matches: (whole['matches'] as Rec[]).map((match) => pick(match, ['id', 'status', 'title', 'unverified'])) }),
  'workflow-list': (whole) => ({ ...whole, workflows: (whole['workflows'] as Rec[]).map((entry) => pick(entry, ['name', 'startable', 'executableNow'])) }),
};

/** The four generic-rendered listing runs: the stored files' stem and the command, `--full` and `--format` left out. */
const LISTINGS: readonly (readonly [string, readonly string[]])[] = [
  ['directives-list', ['directives', 'list']],
  ['memory-search', ['memory', 'search']],
  ['memory-search-verify', ['memory', 'search', '--verify']],
  ['workflow-list', ['workflow', 'list']],
];

const wholeOf = (name: string): Rec => JSON.parse(readFileSync(storedPath(name, 'json', 'stdout'), 'utf-8')) as Rec;
const compactOf = (name: string): Rec => PROJECTIONS[name]!(wholeOf(name));
const outcome = (run: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: run.status, stdout: run.stdout, stderr: run.stderr });

describe('task-371 AC 1 — the compact default, in json, yaml and console (compiled CLI)', () => {
  let f: MarkFixture;
  beforeAll(() => {
    ({ f } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it.each(LISTINGS)('%s --format json: one compact record per item, the stored stderr and exit status', (name, args) => {
    expect(outcome(f.wingfoil([...args, '--format', 'json']))).toEqual({
      status: STATUS[name]?.['json'],
      stdout: `${JSON.stringify(compactOf(name))}\n`,
      stderr: readFileSync(storedPath(name, 'json', 'stderr'), 'utf-8'),
    });
  });

  it.each(LISTINGS)('%s --format yaml: the same compact records', (name, args) => {
    const run = f.wingfoil([...args, '--format', 'yaml']);
    expect([run.status, run.stderr]).toEqual([STATUS[name]?.['yaml'], readFileSync(storedPath(name, 'yaml', 'stderr'), 'utf-8')]);
    expect(yamlLoad(run.stdout)).toEqual(compactOf(name));
  });

  it.each(LISTINGS)('%s --format console and the default: the generic rendering of the compact records, a table', (name, args) => {
    const expected = renderGenericConsole(compactOf(name), { color: false });
    const consoleRun = f.wingfoil([...args, '--format', 'console']);
    expect([consoleRun.status, consoleRun.stdout]).toEqual([0, expected]);
    expect(f.wingfoil(args).stdout).toBe(expected);
  });

  it('agent list --format json: the wrapper keys and the (empty) sections, the stored stderr', () => {
    expect(outcome(f.wingfoil(['agent', 'list', '--format', 'json']))).toEqual({
      status: 0,
      stdout: readFileSync(storedPath('agent-list', 'json', 'stdout'), 'utf-8'),
      stderr: readFileSync(storedPath('agent-list', 'json', 'stderr'), 'utf-8'),
    });
  });
});

describe('task-371 AC 2 — --full prints the whole record (compiled CLI)', () => {
  let f: MarkFixture;
  beforeAll(() => {
    ({ f } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it.each(LISTINGS)('%s --full --format console: the generic rendering of the whole record', (name, args) => {
    const run = f.wingfoil([...args, '--full', '--format', 'console']);
    expect([run.status, run.stdout]).toEqual([0, renderGenericConsole(wholeOf(name), { color: false })]);
  });

  it('agent list: the console text is the same with or without --full (spec-016 §5, design D3)', () => {
    const plain = f.wingfoil(['agent', 'list']);
    const full = f.wingfoil(['agent', 'list', '--full']);
    expect(outcome(full)).toEqual(outcome(plain));
    expect(plain.status).toBe(0);
  });
});

describe('task-371 — P5.1.4-cli-ux.feature, one test per scenario', () => {
  it('Listings print one compact record per item; --full prints the whole record', () => {
    const compact = runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list', '--format', 'json']);
    expect(compact.status).toBe(0);
    const entries = (JSON.parse(compact.stdout) as { entries: Rec[] }).entries;
    expect(entries.map((entry) => Object.keys(entry))).toEqual([['id', 'title', 'assignment', 'precedence']]);
    expect(entries).toEqual([{ id: 'sample', title: 'Sample', assignment: 'unassigned', precedence: 'applies' }]);

    const table = runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list']);
    expect(table.status).toBe(0);
    expect(table.stdout).toBe(renderGenericConsole(JSON.parse(compact.stdout), { color: false }));
    // rule 6's table, as `renderGenericConsole` prints this record (the red notes name the producing run).
    expect(table.stdout).toBe(['entries:', '  id      title   assignment  precedence', '  sample  Sample  unassigned  applies', 'warnings: (none)', ''].join('\n'));

    const whole = runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list', '--full', '--format', 'json']);
    expect(whole.status).toBe(0);
    const wholeEntries = (JSON.parse(whole.stdout) as { entries: Rec[] }).entries;
    expect(wholeEntries.map((entry) => [entry['path'], (entry['frontmatter'] as Rec)['id']])).toEqual([['directives/custom/sample.md', 'sample']]);
  });
});
