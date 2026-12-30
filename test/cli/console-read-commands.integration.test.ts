/**
 * task-370 AC 1, AC 2, AC 3, AC 5 and the boundary of the design gate's ruling D1 (b) — the console of every read
 * command, through the REAL compiled CLI (`dl-043` (a); `spec-008` §2's `--format` and `--no-color` rows and the Notes
 * bullet "The console rendering", as amended at the design gate, `dd9e79a63`; rulings at `53c38de37`).
 *
 * BDD: `P5.1.4-cli-ux.feature`, "Console - a read command's payload prints through the generic renderer" and
 * "Console - no colour when stdout is not a terminal, nor under --no-color or NO_COLOR", one test each, titled with the
 * scenario's name.
 *
 * - AC 1 / AC 3: the seven read commands whose spec defines no console text (`paths`, `dna show`, `directives list`,
 *   `workflow list`, `workflow show`, `memory search`, `memory history`; `memory search --verify` beside them) print,
 *   under `--format console` and under the default format, `renderGenericConsole(JSON.parse(<--format json stdout>),
 *   { color: false })` (the `verify` / `capabilities` pattern), on the AC 4 repository
 *   (`./helpers/format-bytes-fixture`); and, on the static `test/cli/fixtures/wingfoil-root/`, the design's literal
 *   worked examples, derived from the `--format json` stdout of real runs (`node test/cli/fixtures/cli-harness.cjs
 *   $(pwd)/dist $(pwd)/test/cli/fixtures/wingfoil-root <cmd> --format json`). This suite replaces
 *   `console-format-fallback.integration.test.ts`, which pinned the indented JSON on the same four commands.
 * - AC 2: a pipe is not a terminal, so the default, `--no-color` and `NO_COLOR=1` print the same bytes with no escape
 *   sequence; stderr is unchanged: `paths` on a copy of the static fixture whose `dna.yaml` holds an unknown key prints
 *   the line `warning: .wingfoil/dna.yaml: unknown field(s) ignored: bogus`, with no glyph — the line a real run printed
 *   (`node test/cli/fixtures/cli-harness.cjs $(pwd)/dist <copy> paths`, at red's head).
 * - AC 5 (characterization): the registry — every operation with its own `renderConsole` is one `spec-008` §2's
 *   `--format` row names, and none is the generic renderer; the `mutates: false` operations without one are the seven.
 * - D1 (b) boundary (characterization): `memory add`, its `--dry-run` (on `verbFixture()`, whose `task` type has the
 *   `id_pattern` and template an add needs, which the AC 4 repository's `memory.yaml` lacks), and `init --template
 *   kanban` still print the payload indented by two spaces under the default format, with no escape under any colour
 *   switch.
 *
 * Unasserted here (T1): colour ON through the CLI — every spawned child writes to a pipe, so no run here has a
 * terminal; the colour rule is pinned in process by `console-render.test.ts` (rule 9, `consoleColorEnabled`).
 *
 * Expected red: `renderGenericConsole` is not exported by `src/cli/output.ts` (`tsc` TS2305; jest, under
 * `isolatedModules`, `TypeError: … is not a function`), and the literal cases fail on today's indented JSON.
 */
import { appendFileSync, cpSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

import { withoutAgentMarkers } from '../agent-markers.cjs';
import { renderGenericConsole } from '../../src/cli/output';
import { CORE_MODULES } from '../../src/core';
import { deriveVerb, enumerateOperations } from '../../src/core/registry';
import { fixtureDirPrefix, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { verbFixture, type MarkFixture } from '../core/helpers/history-mark-fixture';
import { formatBytesFixture } from './helpers/format-bytes-fixture';
import { CLI_ENTRY, CLI_FIXTURE_ROOT, CLI_HARNESS, DIST_DIR, runCliEntry, runCliHarness, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(180_000);

const ESC = '\u001b';

/** The three things a run is judged on. */
const outcome = (run: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: run.status, stdout: run.stdout, stderr: run.stderr });

/** The child environment: the test's own, the agent markers scrubbed, plus `extra`. */
const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => {
  const base = withoutAgentMarkers(process.env) as NodeJS.ProcessEnv;
  delete base['NO_COLOR'];
  return { ...base, ...extra };
};

/** The seven generic-rendered read commands (and `memory search --verify`), on the AC 4 repository; task-371 adds `directive show`. */
const GENERIC_READS: readonly (readonly string[])[] = [
  ['paths'],
  ['dna', 'show'],
  ['directives', 'list'],
  ['workflow', 'list'],
  ['workflow', 'show', 'main'],
  ['memory', 'search'],
  ['memory', 'search', '--verify'],
  ['memory', 'history', 't-1'],
  // task-371 (`dl-200` (a), design D4): `directive show`, a read with no console text, is the eighth.
  ['directive', 'show', 'sample'],
  // task-372 (`dl-200` (a), design D2 (a), D5 (a)): `memory show` and `memory types`, reads with no console text, are the
  // ninth and tenth.
  ['memory', 'show', 't-1'],
  ['memory', 'types'],
];

describe('task-370 AC 1 / AC 3 — each generic-rendered read command prints renderGenericConsole of its json payload', () => {
  let f: MarkFixture;
  beforeAll(() => {
    f = formatBytesFixture().f;
  });
  afterAll(() => removeTempDir(f.root));

  const run = (args: readonly string[], extra: Record<string, string> = {}): SpawnedRun =>
    spawnCapture('node', [CLI_ENTRY, ...args], { cwd: f.root, env: env(extra) });

  it.each(GENERIC_READS.map((args) => [args.join(' '), args]))('`%s`: --format console and the default print the generic rendering, stderr empty as the real run\'s', (_label, args) => {
    const asJson = run([...args, '--format', 'json']);
    // `workflow list` and `workflow show` carry each payload diagnostic as a warning on stderr (bug-589): the other reads none.
    const diagnostics = (JSON.parse(asJson.stdout) as { diagnostics?: unknown[] }).diagnostics ?? [];
    const warnings = (run: SpawnedRun, prefix: string): number => run.stderr.split('\n').filter((l) => l.startsWith(prefix)).length;
    const isWorkflowRead = args[0] === 'workflow';
    const stderrOf = (r: SpawnedRun, prefix: string): string => (isWorkflowRead ? (warnings(r, prefix) === diagnostics.length ? 'warnings' : r.stderr) : r.stderr);
    expect(outcome(asJson)).toEqual({ status: 0, stdout: asJson.stdout, stderr: isWorkflowRead ? asJson.stderr : '' });
    expect(stderrOf(asJson, '{"warning"')).toBe(isWorkflowRead ? 'warnings' : '');
    const expected = renderGenericConsole(JSON.parse(asJson.stdout), { color: false });
    const asConsole = run([...args, '--format', 'console']);
    const asDefault = run(args);
    expect({ status: asConsole.status, stdout: asConsole.stdout, stderr: stderrOf(asConsole, 'warning: ') }).toEqual({ status: 0, stdout: expected, stderr: isWorkflowRead ? 'warnings' : '' });
    expect({ status: asDefault.status, stdout: asDefault.stdout, stderr: stderrOf(asDefault, 'warning: ') }).toEqual({ status: 0, stdout: expected, stderr: isWorkflowRead ? 'warnings' : '' });
  });

  it.each(GENERIC_READS.map((args) => [args.join(' '), args]))('task-370 AC 2 — `%s`: the default, --no-color and NO_COLOR=1 print the same bytes, no escape sequence', (_label, args) => {
    // task-371: the json run's exit first, so a command that does not exist yet fails on an assertion, not on JSON.parse.
    const asJson = run([...args, '--format', 'json']);
    expect(asJson.status).toBe(0);
    const expected = renderGenericConsole(JSON.parse(asJson.stdout), { color: false });
    const byDefault = run(args);
    const noColorFlag = run([...args, '--no-color']);
    const noColorEnv = run(args, { NO_COLOR: '1' });
    expect(byDefault.stdout).toBe(expected);
    expect(byDefault.stdout).not.toContain(ESC);
    expect(noColorFlag.stdout).toBe(expected);
    expect(noColorEnv.stdout).toBe(expected);
  });
});

describe('task-370 AC 1 — the design\'s worked examples on the static fixture, literally', () => {
  const lines = (...all: readonly string[]): string => all.join('\n') + '\n';

  it('`paths` prints `sources: src/`', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['paths']))).toEqual({ status: 0, stdout: 'sources: src/\n', stderr: '' });
  });

  it('`dna show` prints the tables of its modules, technologies, members and roles', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['dna', 'show']))).toEqual({
      status: 0,
      stdout: lines(
        'version: 1.1',
        'modules:',
        '  name  path',
        '  core  src/core',
        'stacks:',
        '  technologies:',
        '    name        category',
        '    TypeScript  language',
        'team:',
        '  members:',
        '    name       roles',
        '    Test User  developer',
        '  roles:',
        '    name',
        '    developer',
        'paths:',
        '  sources: src/',
      ),
      stderr: '',
    });
  });

  // task-371 (dl-215 (A), spec-008 §12's --full row): the block form is the whole record's, `--full`'s from minor-v0.4,
  // with the `precedence` key the row adds after `assignment` (design D2 (a)); the compact table is pinned by
  // `compact-listings.integration.test.ts`.
  it('`directives list --full` prints its entry as a block, `global: false` as `✗ global`', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directives', 'list', '--full']))).toEqual({
      status: 0,
      stdout: lines(
        'entries:',
        '  - path: directives/custom/sample.md',
        '    frontmatter:',
        '      id: sample',
        '      name: Sample',
        '      type: directive',
        '      kind: custom',
        '      title: Sample',
        '      tags: custom',
        '      ref: (none)',
        '    roles: (none)',
        '    ✗ global',
        '    assignment: unassigned',
        '    precedence: applies',
        'warnings: (none)',
      ),
      stderr: '',
    });
  });

  it.each([['paths'], ['dna show'], ['directives list'], ['workflow list']])('`%s` with no --format prints what --format console prints', (command) => {
    const args = command.split(' ');
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, args))).toEqual(outcome(runCliHarness(CLI_FIXTURE_ROOT, [...args, '--format', 'console'])));
  });
});

describe('task-370 AC 2 — stderr is outside the rendering: a warning stays `warning: <text>`, with no glyph', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(fixtureDirPrefix());
    cpSync(CLI_FIXTURE_ROOT, root, { recursive: true });
    appendFileSync(join(root, '.wingfoil', 'dna.yaml'), 'bogus: 1\n');
  });
  afterAll(() => removeTempDir(root));

  it.each([[[] as string[]], [['--format', 'console']], [['--no-color']]])('`paths %j`: the warning line on stderr, the generic rendering on stdout', (extra) => {
    expect(outcome(runCliHarness(root, ['paths', ...extra]))).toEqual({
      status: 0,
      stdout: 'sources: src/\n',
      stderr: 'warning: .wingfoil/dna.yaml: unknown field(s) kept but not used: bogus\n',
    });
  });

  it('`paths --format json`: the warning is one {"warning"} document, the payload compact, as before', () => {
    expect(outcome(runCliHarness(root, ['paths', '--format', 'json']))).toEqual({
      status: 0,
      stdout: '{"sources":["src/"]}\n',
      stderr: '{"warning":".wingfoil/dna.yaml: unknown field(s) kept but not used: bogus"}\n',
    });
  });
});

describe('task-370 — P5.1.4-cli-ux.feature, one test per scenario', () => {
  it("Console - a read command's payload prints through the generic renderer", () => {
    const run = runCliHarness(CLI_FIXTURE_ROOT, ['paths']);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('sources: src/\n');
    expect(run.stdout).not.toContain('{');
  });

  it('Console - no colour when stdout is not a terminal, nor under --no-color or NO_COLOR', () => {
    const harness = (args: readonly string[], extra: Record<string, string> = {}): SpawnedRun =>
      spawnCapture('node', [CLI_HARNESS, DIST_DIR, CLI_FIXTURE_ROOT, ...args], { env: env(extra) });
    // task-371 (dl-215 (A)): the `global` boolean is a field of the whole record, so the scenario runs `--full`.
    const piped = harness(['directives', 'list', '--full']);
    expect(piped.status).toBe(0);
    expect(piped.stdout).toContain('✗ global');
    expect(piped.stdout).not.toContain(ESC);
    expect(harness(['directives', 'list', '--full', '--no-color']).stdout).toBe(piped.stdout);
    expect(harness(['directives', 'list', '--full'], { NO_COLOR: '1' }).stdout).toBe(piped.stdout);
  });
});

describe('task-370 AC 5 (characterization) — the commands whose spec defines their console text keep their renderConsole', () => {
  const entries = enumerateOperations(CORE_MODULES).map(({ module, operation }) => {
    const verb = deriveVerb(module.name, operation.name);
    return { path: verb ? `${module.name} ${verb}` : module.name, operation };
  });

  it('the operations with their own renderConsole are the ones spec-008 §2\'s --format row names, and none is the generic renderer', () => {
    const own = entries.filter(({ operation }) => operation.renderConsole !== undefined);
    expect(own.map(({ path }) => path).sort()).toEqual(
      [
        'agent list',
        'agent show',
        'capabilities',
        'verify',
        'workflow adopt',
        'workflow create',
        'workflow end',
        'workflow finalize',
        'workflow next',
        'workflow rekey',
        'workflow remove',
        'workflow start',
        'workflow status',
        'workflow tree',
      ].sort(),
    );
    for (const { path, operation } of own) expect({ path, generic: (operation.renderConsole as unknown) === (renderGenericConsole as unknown) }).toEqual({ path, generic: false });
  });

  // task-371 (`dl-200` (a), design D4): `directive show` joins them, the eighth; task-372 (`dl-200` (a)): `memory show`
  // and `memory types`, the ninth and tenth, and `memory validate`, the eleventh (its finding's `error:` line follows the
  // generic rendering, `spec-008` §12).
  it('the read operations with no renderConsole are the eleven the generic renderer prints', () => {
    const generic = entries.filter(({ operation }) => operation.mutates === false && operation.renderConsole === undefined && operation.renderToStderr === undefined);
    expect(generic.map(({ path }) => path).sort()).toEqual(['directive show', 'directives list', 'dna show', 'memory history', 'memory search', 'memory show', 'memory types', 'memory validate', 'paths', 'workflow list', 'workflow show']);
  });
});

describe('task-370 — the D1 (b) boundary (characterization): the commands that write and init keep the indented JSON', () => {
  /** True when `stdout` is one JSON value indented by two spaces and closed by one newline. */
  const indentedJson = (stdout: string): boolean => JSON.stringify(JSON.parse(stdout), null, 2) + '\n' === stdout;

  let f: MarkFixture;
  beforeAll(() => {
    f = verbFixture();
  });
  afterAll(() => removeTempDir(f.root));

  const run = (args: readonly string[], extra: Record<string, string> = {}): SpawnedRun =>
    spawnCapture('node', [CLI_ENTRY, ...args], { cwd: f.root, env: env(extra) });

  it('`memory add --dry-run`: the default, --no-color and NO_COLOR=1 print --format json\'s plan indented, no escape', () => {
    const args = ['memory', 'add', '--type', 'task', '--title', 'Plan me', '--dry-run'];
    const asJson = run([...args, '--format', 'json']);
    expect(asJson.status).toBe(0);
    const expected = JSON.stringify(JSON.parse(asJson.stdout), null, 2) + '\n';
    for (const planned of [run(args), run([...args, '--no-color']), run(args, { NO_COLOR: '1' })]) {
      expect(outcome(planned)).toEqual({ status: 0, stdout: expected, stderr: '' });
      expect(planned.stdout).not.toContain(ESC);
    }
  });

  it('`memory add`: the default, --no-color and NO_COLOR=1 each print the payload indented, no escape', () => {
    const runs = [
      run(['memory', 'add', '--type', 'task', '--title', 'One']),
      run(['memory', 'add', '--type', 'task', '--title', 'Two', '--no-color']),
      run(['memory', 'add', '--type', 'task', '--title', 'Three'], { NO_COLOR: '1' }),
    ];
    for (const added of runs) {
      expect({ status: added.status, stderr: added.stderr, indented: indentedJson(added.stdout) }).toEqual({ status: 0, stderr: '', indented: true });
      expect(added.stdout).not.toContain(ESC);
    }
  });

  it('`init --template kanban`: the default and --no-color print the payload indented, no escape', () => {
    for (const extra of [[], ['--no-color']]) {
      const repo = makeTempGitRepo();
      try {
        const done = runCliEntry(repo, ['init', '--template', 'kanban', ...extra]);
        expect({ status: done.status, stderr: done.stderr, indented: indentedJson(done.stdout) }).toEqual({ status: 0, stderr: '', indented: true });
        expect(done.stdout).not.toContain(ESC);
      } finally {
        removeTempDir(repo);
      }
    }
  });
});
