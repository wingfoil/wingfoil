/**
 * task-371 AC 3 (red-first; `dl-200` (a), `dl-215` Action 2; `spec-008` §12's `directive show` row and §2's generic
 * console rendering, as amended at the design gate, `324599e36`; design D4 (a)) — `wingfoil directive show <name>`
 * through the REAL compiled CLI.
 *
 * - `--format json`: exit 0, one JSON value `{path, frontmatter, roles, global, assignment, precedence, body, warnings}`
 *   for the file that applies, stderr empty;
 * - `--format console` and the default: `renderGenericConsole(JSON.parse(<json stdout>), { color: false })`, the
 *   command having no console text of its own (§12: "Console: §2's generic rendering");
 * - an id no file defines: exit 1, stdout empty, stderr `error: unknown directive: <name>` (`{"error": …}` under json);
 * - no operand: exit 2, the registrar's missing-operand error, worded as a real run of the code build words it for
 *   `directive remove` (`node test/cli/fixtures/cli-harness.cjs $(pwd)/dist $(pwd)/test/cli/fixtures/wingfoil-root
 *   directive remove` → `error: missing required argument: <name>` and `hint: usage: wingfoil directive remove <name>`).
 *
 * BDD: `P3.4-directives-list.feature`, "Show one directive", one test titled with the scenario's name.
 *
 * The static fixture's record is written by hand: its `path`, `frontmatter`, `roles`, `global` and `assignment` are the
 * `--format json` entry of a real run (`node test/cli/fixtures/cli-harness.cjs $(pwd)/dist
 * $(pwd)/test/cli/fixtures/wingfoil-root directives list --format json`), `precedence`, `body` and `warnings` come
 * from the amended `spec-008` §12 (D2 (a), D4 (a)); its console block is `renderGenericConsole` of that record.
 *
 * Expected red: commander refuses the command, `error: unknown command 'show'`, exit 2.
 */
import { renderGenericConsole } from '../../src/cli/output';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { CLI_FIXTURE_ROOT, runCliEntry, runCliHarness, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(120_000);

const outcome = (run: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: run.status, stdout: run.stdout, stderr: run.stderr });

/** The static fixture's one directive, as `directive show sample --format json` prints it (one line, one newline). */
const SAMPLE_RECORD = {
  path: 'directives/custom/sample.md',
  frontmatter: { id: 'sample', name: 'Sample', type: 'directive', kind: 'custom', title: 'Sample', tags: ['custom'], ref: [] },
  roles: [],
  global: false,
  assignment: 'unassigned',
  precedence: 'applies',
  body: '\n# Directive — Sample\n',
  warnings: [],
};

describe('task-371 AC 3 — directive show on the static fixture', () => {
  it('--format json: exit 0, the whole record of the file that applies, then body and warnings, stderr empty', () => {
    const run = runCliHarness(CLI_FIXTURE_ROOT, ['directive', 'show', 'sample', '--format', 'json']);
    expect(outcome(run)).toEqual({ status: 0, stdout: `${JSON.stringify(SAMPLE_RECORD)}\n`, stderr: '' });
  });

  it('--format console and the default: the generic rendering of the json record, stderr empty', () => {
    const expected = renderGenericConsole(SAMPLE_RECORD, { color: false });
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directive', 'show', 'sample', '--format', 'console']))).toEqual({ status: 0, stdout: expected, stderr: '' });
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directive', 'show', 'sample']))).toEqual({ status: 0, stdout: expected, stderr: '' });
  });

  it('an id no file defines: exit 1, stdout empty, `error: unknown directive: <name>`', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directive', 'show', 'ghost']))).toEqual({ status: 1, stdout: '', stderr: 'error: unknown directive: ghost\n' });
    const asJson = runCliHarness(CLI_FIXTURE_ROOT, ['directive', 'show', 'ghost', '--format', 'json']);
    expect([asJson.status, asJson.stdout]).toEqual([1, '']);
    expect((JSON.parse(asJson.stderr) as { error: string }).error).toBe('unknown directive: ghost');
  });

  it('no operand: exit 2, the registrar\'s missing-operand error', () => {
    expect(outcome(runCliHarness(CLI_FIXTURE_ROOT, ['directive', 'show']))).toEqual({
      status: 2,
      stdout: '',
      stderr: 'error: missing required argument: <name>\nhint: usage: wingfoil directive show <name>\n',
    });
  });
});

describe('task-371 AC 3 — directive show on a shadowed id, on a temp repository', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/built-in/testing.md', ['---', 'id: testing', 'name: "Testing (built-in)"', 'type: directive', 'kind: custom', 'title: "Testing (built-in)"', '---', '', '# Testing (built-in)', ''].join('\n'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/testing.md', ['---', 'id: testing', 'name: "Testing (custom)"', 'type: directive', 'kind: custom', 'title: "Testing (custom)"', '---', '', '# Testing (custom)', '', 'Write the test first.', ''].join('\n'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/no-direct-db-access.md', ['---', 'id: no-direct-db-access', 'name: "No direct DB access"', 'type: directive', 'kind: custom', 'title: "No direct DB access"', '---', '', '# No direct DB access', ''].join('\n'));
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer:\n    - testing\n    - no-direct-db-access\nglobal: []\n');
  });
  afterAll(() => removeTempDir(repo));

  const SHADOW_WARNING = "directive 'testing' defined in directives/built-in/testing.md, directives/custom/testing.md; using directives/custom/testing.md";

  it('json: the custom/ file, `precedence: applies`, its body, and its shadow warning; console = the generic rendering of it', () => {
    const asJson = runCliEntry(repo, ['directive', 'show', 'testing', '--format', 'json']);
    expect([asJson.status, asJson.stderr]).toEqual([0, '']);
    const record = JSON.parse(asJson.stdout) as Record<string, unknown>;
    expect(record).toEqual({
      path: 'directives/custom/testing.md',
      frontmatter: { id: 'testing', name: 'Testing (custom)', type: 'directive', kind: 'custom', title: 'Testing (custom)' },
      roles: ['developer'],
      global: false,
      assignment: 'developer',
      precedence: 'applies',
      body: '\n# Testing (custom)\n\nWrite the test first.\n',
      warnings: [SHADOW_WARNING],
    });
    expect(Object.keys(record)).toEqual(['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence', 'body', 'warnings']);
    expect(outcome(runCliEntry(repo, ['directive', 'show', 'testing']))).toEqual({ status: 0, stdout: renderGenericConsole(record, { color: false }), stderr: '' });
  });
});

describe('task-371 — P3.4-directives-list.feature', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/built-in/testing.md', ['---', 'id: testing', 'name: "Testing (built-in)"', 'type: directive', 'kind: custom', 'title: "Testing (built-in)"', '---', '', '# Testing (built-in)', ''].join('\n'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/testing.md', ['---', 'id: testing', 'name: "Testing (custom)"', 'type: directive', 'kind: custom', 'title: "Testing (custom)"', '---', '', '# Testing (custom)', ''].join('\n'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/no-direct-db-access.md', ['---', 'id: no-direct-db-access', 'name: "No direct DB access"', 'type: directive', 'kind: custom', 'title: "No direct DB access"', '---', '', '# No direct DB access', ''].join('\n'));
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer:\n    - testing\n    - no-direct-db-access\nglobal: []\n');
  });
  afterAll(() => removeTempDir(repo));

  it('Show one directive', () => {
    const run = runCliEntry(repo, ['directive', 'show', 'testing', '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const record = JSON.parse(run.stdout) as { path: string; precedence: string; body: string; warnings: string[] };
    expect([record.path, record.precedence, record.body]).toEqual(['directives/custom/testing.md', 'applies', '\n# Testing (custom)\n']);
    expect(record.warnings).toEqual([
      "directive 'testing' defined in directives/built-in/testing.md, directives/custom/testing.md; using directives/custom/testing.md",
    ]);
    expect(outcome(runCliEntry(repo, ['directive', 'show', 'ghost-directive']))).toEqual({ status: 1, stdout: '', stderr: 'error: unknown directive: ghost-directive\n' });
  });
});
