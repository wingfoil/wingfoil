/**
 * task-382 AC 1 (`bug-111`) and AC 2 (`bug-101`, approver ruling D1 (A) of 2026-12-09) end to end through the REAL
 * compiled `dist/cli.js`, in a REAL `wingfoil init --template Scrum` throwaway project (as
 * `test/cli/config-version-raise.integration.test.ts` does; never this repository's `.wingfoil/`).
 *
 * - AC 1: `dna show` reads every path the write verbs address, with `dl-083`'s quoting (`spec-008` §9, "Reading a
 *   path"; approver ruling D2 (a)): the value at the path, whatever its kind; an absent optional section, a missing
 *   entry or a descent below a value is `error: no DNA key named '<path>'` at exit 1; a path that does not parse is the
 *   write verbs' message at exit 1 (`spec-005` §1); a key the schema does not declare is readable; `tech_stack` stays a
 *   first-segment alias of `stacks`.
 * - AC 2: a quoted segment of digits alone reaches the entry of that name; a bare one is still refused as an index.
 *
 * Expected values and messages are the design's measured runs (task-382 `### design`), never computed with the code
 * under test. Every `it` is red-first; the refusal `it` of AC 1 also holds three refusals that pass today, and fails
 * on the two that do not (the malformed path, the bare index). Deterministic (REQ-SYS-07): fixed fixture, fixed steps.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { runCliEntry, type SpawnedRun } from './helpers/spawn-cli';

const DNA = '.wingfoil/dna.yaml';

const NODE_VERSION = 'stacks.technologies."Node.js".version';
const NODE_ENTRY = 'stacks.technologies."Node.js"';

function wingfoil(cwd: string, ...args: readonly string[]): SpawnedRun {
  return runCliEntry(cwd, args);
}

/** Run a command that must succeed; its stderr is part of the failure message when it does not. */
function ok(cwd: string, ...args: readonly string[]): SpawnedRun {
  const run = wingfoil(cwd, ...args);
  expect({ args, status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ args, status: 0, stderr: '' });
  return run;
}

/** `dna show <path> --format json`: the exit status and, on success, the parsed value (stderr otherwise). */
function showJson(cwd: string, path: string): { path: string; status: number; value: unknown } {
  const run = wingfoil(cwd, 'dna', 'show', path, '--format', 'json');
  return { path, status: run.status, value: run.status === 0 ? (JSON.parse(run.stdout) as unknown) : run.stdout + run.stderr };
}

/** The scaffold plus the design's two writes: `Node.js` added as a runtime, its version set to `22.14+`. */
function seedProject(): string {
  const repo = makeTempGitRepo();
  ok(repo, 'init', '--template', 'Scrum');
  ok(repo, 'dna', 'add', 'stacks.technologies', '--value', 'Node.js', '--entry-category', 'runtime');
  ok(repo, 'dna', 'update', NODE_VERSION, '--value', '22.14+');
  return repo;
}

describe('task-382 AC 1 — dna show reads every path the write verbs address (bug-111, D2 (a))', () => {
  let repo: string;

  beforeEach(() => {
    repo = seedProject();
  });

  afterEach(() => removeTempDir(repo));

  it('red-first: a quoted entry path reads the scalar the write verb wrote, and the entry as a mapping', () => {
    expect(showJson(repo, NODE_VERSION)).toEqual({ path: NODE_VERSION, status: 0, value: '22.14+' });
    expect(showJson(repo, NODE_ENTRY)).toEqual({
      path: NODE_ENTRY,
      status: 0,
      value: { name: 'Node.js', category: 'runtime', version: '22.14+' },
    });
  });

  it('red-first: a collection, a section field and a list read as their values; team and the tech_stack alias are unchanged', () => {
    const stacks = showJson(repo, 'stacks');
    const team = showJson(repo, 'team');
    expect([stacks.status, team.status]).toEqual([0, 0]);
    const stacksValue = stacks.value as { technologies: unknown };
    const teamValue = team.value as { roles: Array<{ name: string }> };
    // Guard: the scaffold's role list, as `wingfoil init --template Scrum` writes it.
    expect(teamValue.roles.map((role) => role.name)).toEqual(['developer', 'reviewer', 'qa', 'architect', 'product-owner', 'tech-lead', 'approver']);

    expect([
      showJson(repo, 'stacks.technologies'),
      showJson(repo, 'project.methodology'),
      showJson(repo, 'team.roles'),
      showJson(repo, 'tech_stack'),
    ]).toEqual([
      { path: 'stacks.technologies', status: 0, value: stacksValue.technologies },
      { path: 'project.methodology', status: 0, value: 'Scrum' },
      { path: 'team.roles', status: 0, value: teamValue.roles },
      { path: 'tech_stack', status: 0, value: stacks.value },
    ]);
  });

  it('red-first: refusals at exit 1 — an absent path, a missing entry, a descent below a value, a malformed path, a bare index', () => {
    const refused = (path: string): { path: string; status: number; stderr: string } => {
      const run = wingfoil(repo, 'dna', 'show', path);
      return { path, status: run.status, stderr: run.stderr };
    };

    expect([
      refused('project.license'),
      refused('stacks.technologies.Nope'),
      refused('project.methodology.x'),
      refused('stacks."technologies'),
    ]).toEqual([
      { path: 'project.license', status: 1, stderr: "error: no DNA key named 'project.license'\n" },
      { path: 'stacks.technologies.Nope', status: 1, stderr: "error: no DNA key named 'stacks.technologies.Nope'\n" },
      { path: 'project.methodology.x', status: 1, stderr: "error: no DNA key named 'project.methodology.x'\n" },
      {
        path: 'stacks."technologies',
        status: 1,
        stderr: 'error: invalid key path: \'stacks."technologies\': unterminated quote — a segment that opens with " must close with "\n',
      },
    ]);

    const index = refused('stacks.technologies.0');
    expect({ status: index.status, stderr: index.stderr }).toEqual({
      status: 1,
      stderr: expect.stringContaining('addressed by name, not by index'),
    });
  });

  it('red-first: a key the schema does not declare is readable below its top level', () => {
    writeFileSync(join(repo, DNA), `${readFileSync(join(repo, DNA), 'utf-8')}custom:\n  key: v\n`, 'utf-8');
    git(repo, ['add', DNA]);
    git(repo, ['commit', '--quiet', '-m', 'fixture: an undeclared top-level key']);

    // A `warning:` line on stderr (the unknown field) is expected and not asserted.
    expect(showJson(repo, 'custom.key')).toEqual({ path: 'custom.key', status: 0, value: 'v' });
  });

  it('red-first: the round trip — what dna set and dna update --value write, dna show reads back', () => {
    const writes: Array<[readonly string[], string, string]> = [
      [['dna', 'set', 'project.name', '--value', 'Round Trip'], 'project.name', 'Round Trip'],
      [['dna', 'update', NODE_VERSION, '--value', '24.1'], NODE_VERSION, '24.1'],
      [['dna', 'update', 'stacks.technologies."Node.js".category', '--value', 'platform'], 'stacks.technologies."Node.js".category', 'platform'],
    ];
    const read: unknown[] = [];
    for (const [args, path] of writes) {
      ok(repo, ...args);
      read.push(showJson(repo, path));
    }
    expect(read).toEqual(writes.map(([, path, value]) => ({ path, status: 0, value })));
  });
});

describe('task-382 AC 2 — a quoted all-digit segment names an entry; a bare one is an index (bug-101, D1 (A))', () => {
  let repo: string;

  beforeEach(() => {
    repo = seedProject();
    ok(repo, 'dna', 'add', 'stacks.technologies', '--value', '0', '--entry-category', 'probe');
  });

  afterEach(() => removeTempDir(repo));

  it('red-first: dna update reaches the entry named 0 through a quoted segment, dna show reads it, and the bare spelling is still refused as an index', () => {
    const quoted = wingfoil(repo, 'dna', 'update', 'stacks.technologies."0".category', '--value', 'x');
    expect({ status: quoted.status, stderr: quoted.stderr }).toEqual({ status: 0, stderr: '' });
    expect(showJson(repo, 'stacks.technologies."0".category')).toEqual({ path: 'stacks.technologies."0".category', status: 0, value: 'x' });

    const bare = wingfoil(repo, 'dna', 'update', 'stacks.technologies.0.category', '--value', 'x');
    expect({ status: bare.status, stderr: bare.stderr }).toEqual({
      status: 1,
      stderr: expect.stringContaining("entries of 'stacks.technologies' are addressed by name, not by index"),
    });
  });

  it('red-first: a refusal below the entry named 0 re-quotes it, so its prefix pastes back', () => {
    const run = wingfoil(repo, 'dna', 'update', 'stacks.technologies."0".nope', '--value', 'x');
    expect({ status: run.status, stderr: run.stderr }).toEqual({
      status: 1,
      stderr: expect.stringContaining('\'stacks.technologies."0"\''),
    });
  });
});
