/**
 * task-372 AC 3 and AC 5's `memory validate --full` (red-first; `dl-200` (a), W1-R5; `spec-008` §1, §5's fourth case,
 * §6 and §12's `memory validate` row, as amended at the design gate, `bce2918c6`; `spec-005` §1 and §3.2, `70bbf2237`;
 * design D3 (a), D4 (a) and D5 (a), as ruled at `9871bc8d7`) — `wingfoil memory validate <document>` through the REAL
 * compiled CLI.
 *
 * - a clean draft task: exit 0, stdout the report `{target, id, path, type, from, to, findings: []}` (one JSON line under
 *   `--format json`), stderr empty;
 * - a document `memory submit` refuses (a blank working-tree `title`, a task already `pending`, an id no document
 *   carries, an uncommitted document, a type whose WIP limit is reached): exit 1, stdout the report with one finding
 *   `{code, message}`, `message` equal to the `error` of `memory submit <x> --format json` run on an identical copy of the
 *   project (made before either runs) and `code` equal to the `CoreError` code the registered `memory.memorySubmit`
 *   returns on a second copy; stderr the error document `{"error": "memory submit would refuse <id>: <message>"}`
 *   (console: `error: memory submit would refuse <id>: <message>` first); stdout under console is §2's generic
 *   rendering of the json report;
 * - writes nothing: `git status --porcelain`, `HEAD`, the index (`git ls-files -s`) and every ref are unchanged;
 * - the path form gives the id form's report with `target` the path; the path refusals print no report: exit 1, stdout
 *   empty, one `error:` line (`spec-008` §6's words where §6 states them);
 * - no operand: exit 2, the registrar's missing-operand error, worded as a real run of the code build words it for
 *   `memory history` (`node <worktree>/dist/cli.js memory history` → `error: missing required argument: <id>` and
 *   `hint: usage: wingfoil memory history <id>`);
 * - `memory validate --dry-run` and (AC 5) `memory validate --full`: exit 2, the parser's unknown option, worded as a
 *   real run words it for `memory history <id> --dry-run` / `--full` (`error: unknown option '--dry-run'`);
 * - no git identity configured: a clean document still validates clean, where `memory submit --dry-run` refuses with
 *   `error: git identity not configured (user.name/user.email)` (the line a real run printed on the scratch copy with
 *   its identity unset).
 *
 * `memory submit` runs in the test's environment with the agent markers scrubbed (`../agent-markers.cjs`), as the
 * existing submit suites run it; it is ungated, and the scrub keeps the runner's own session out of its output.
 *
 * BDD: `P1.6-memory-submit.feature`, "Validate reports what submit would refuse and writes nothing", one test titled
 * with the scenario's name.
 *
 * Expected red: commander refuses the command, `error: unknown command 'validate'`, exit 2.
 */
import { execFileSync } from 'node:child_process';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { withoutAgentMarkers } from '../agent-markers.cjs';
import { renderGenericConsole } from '../../src/cli/output';
import { CORE_MODULES, initWingfoilProject } from '../../src/core';
import type { CoreResult } from '../../src/core/types';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import {
  BLANK_TITLE_ID,
  BLANK_TITLE_PATH,
  CLEAN_ID,
  CLEAN_PATH,
  CLEAN_TEXT,
  REFUSED_CASES,
  SUBMIT_REFUSALS,
  copyProject,
  gitState,
  memoryValidateFixture,
} from '../core/helpers/memory-validate-fixture';
import { CLI_ENTRY, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(240_000);

/** The child environment: the test's own, the agent markers scrubbed, plus `extra`. */
const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...(withoutAgentMarkers(process.env) as NodeJS.ProcessEnv), ...extra });

const wingfoil = (cwd: string, args: readonly string[], childEnv: NodeJS.ProcessEnv = env()): SpawnedRun => spawnCapture('node', [CLI_ENTRY, ...args], { cwd, env: childEnv });

const outcome = (run: SpawnedRun): { status: number; stdout: string; stderr: string } => ({ status: run.status, stdout: run.stdout, stderr: run.stderr });

const REPORT_KEYS = ['target', 'id', 'path', 'type', 'from', 'to', 'findings'];

/** The `CoreError` code the registered `memory.memorySubmit` returns for `id` on `root`. */
async function submitCode(root: string, id: string): Promise<string> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations['memorySubmit'];
  if (!operation) throw new Error('fixture bug: "memorySubmit" operation not registered on the memory module');
  const result = (await operation.fn({ root, positional: id, positionals: [id] })) as CoreResult<unknown>;
  if (result.ok) throw new Error(`fixture bug: memory submit ${id} did not refuse`);
  return result.error.code;
}

/** The `error` of the last stderr line, an error document under `--format json`. */
function errorOf(stderr: string): string {
  const lines = stderr.split('\n').filter((line) => line !== '');
  return (JSON.parse(lines.at(-1) ?? '{}') as { error?: string }).error ?? '';
}

describe('task-372 AC 3 — memory validate on the Scrum scaffold, against memory submit', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
  });
  afterAll(() => removeTempDir(repo));

  it('a clean draft task: exit 0, the report with no finding, stderr empty; console is the generic rendering', () => {
    const run = wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--format', 'json']);
    expect([run.status, run.stderr]).toEqual([0, '']);
    const report = JSON.parse(run.stdout) as Record<string, unknown>;
    expect(report).toEqual({ target: CLEAN_ID, id: CLEAN_ID, path: CLEAN_PATH, type: 'task', from: 'draft', to: 'pending', findings: [] });
    expect(Object.keys(report)).toEqual(REPORT_KEYS);
    expect(run.stdout).toBe(`${JSON.stringify(report)}\n`);
    const expected = { status: 0, stdout: renderGenericConsole(report, { color: false }), stderr: '' };
    expect(outcome(wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--format', 'console']))).toEqual(expected);
    expect(outcome(wingfoil(repo, ['memory', 'validate', CLEAN_ID]))).toEqual(expected);
  });

  it.each(REFUSED_CASES.map((c) => [c.id, c]))('`%s`: exit 1, the report with memory submit\'s refusal on an identical copy, then the error line', async (_id, c) => {
    // Both copies are made before either verb runs.
    const copy = copyProject(repo);
    const second = copyProject(repo);
    try {
      const run = wingfoil(repo, ['memory', 'validate', c.id, '--format', 'json']);
      const submitted = wingfoil(copy, ['memory', 'submit', c.id, '--format', 'json']);
      expect(submitted.status).toBe(1);
      const refusal = errorOf(submitted.stderr);
      expect(refusal).toBe(SUBMIT_REFUSALS[c.id]);
      const code = await submitCode(second, c.id);

      expect(run.status).toBe(1);
      const report = JSON.parse(run.stdout) as { findings?: unknown } & Record<string, unknown>;
      expect(report['findings']).toEqual([{ code, message: refusal }]);
      expect(run.stdout).toBe(`${JSON.stringify(report)}\n`);
      if (c.located) {
        const located: Record<string, string> = { target: c.id, id: c.id, path: c.path ?? '', type: c.type ?? '', from: c.from ?? '' };
        if (c.to !== undefined) located['to'] = c.to;
        expect(report).toMatchObject(located);
      } else {
        expect(Object.keys(report)).toEqual(['target', 'findings']);
        expect(report['target']).toBe(c.id);
      }
      expect(errorOf(run.stderr)).toBe(`memory submit would refuse ${c.id}: ${refusal}`);

      const asConsole = wingfoil(repo, ['memory', 'validate', c.id]);
      expect(asConsole.status).toBe(1);
      expect(asConsole.stdout).toBe(renderGenericConsole(report, { color: false }));
      expect(asConsole.stderr.split('\n')[0]).toBe(`error: memory submit would refuse ${c.id}: ${refusal}`);
    } finally {
      removeTempDir(copy);
      removeTempDir(second);
    }
  });

  it('writes nothing: status, HEAD, the index and every ref are unchanged after every case, in every format', () => {
    const before = gitState(repo);
    const unchanged = snapshotPersistence(repo, [BLANK_TITLE_PATH, CLEAN_PATH]);
    for (const target of [CLEAN_ID, ...REFUSED_CASES.map((c) => c.id), CLEAN_PATH, BLANK_TITLE_PATH]) {
      // Each run is a verdict (exit 0 or 1), so the check is not met by a command that never ran.
      expect([target, [0, 1].includes(wingfoil(repo, ['memory', 'validate', target, '--format', 'json']).status)]).toEqual([target, true]);
      expect([target, [0, 1].includes(wingfoil(repo, ['memory', 'validate', target]).status)]).toEqual([target, true]);
    }
    expect(gitState(repo)).toEqual(before);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('the path form: the id form\'s report with `target` the path, the same exit and error line', () => {
    const cleanById = wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--format', 'json']);
    const cleanByPath = wingfoil(repo, ['memory', 'validate', CLEAN_PATH, '--format', 'json']);
    expect([cleanByPath.status, cleanByPath.stderr]).toEqual([0, '']);
    expect(JSON.parse(cleanByPath.stdout)).toEqual({ ...(JSON.parse(cleanById.stdout) as object), target: CLEAN_PATH });

    const blankById = wingfoil(repo, ['memory', 'validate', BLANK_TITLE_ID, '--format', 'json']);
    const blankByPath = wingfoil(repo, ['memory', 'validate', BLANK_TITLE_PATH, '--format', 'json']);
    expect(blankByPath.status).toBe(1);
    expect(JSON.parse(blankByPath.stdout)).toEqual({ ...(JSON.parse(blankById.stdout) as object), target: BLANK_TITLE_PATH });
    expect(errorOf(blankByPath.stderr)).toBe(`memory submit would refuse ${BLANK_TITLE_ID}: ${SUBMIT_REFUSALS[BLANK_TITLE_ID]}`);
  });

  it('no operand: exit 2, the registrar\'s missing-operand error', () => {
    expect(outcome(wingfoil(repo, ['memory', 'validate']))).toEqual({
      status: 2,
      stdout: '',
      stderr: 'error: missing required argument: <document>\nhint: usage: wingfoil memory validate <document>\n',
    });
  });

  it('`memory validate <id> --dry-run`: exit 2, unknown option — validate is a read, not a mutating verb', () => {
    expect(outcome(wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--dry-run']))).toEqual({ status: 2, stdout: '', stderr: "error: unknown option '--dry-run'\n" });
    expect(outcome(wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--dry-run', '--format', 'json']))).toEqual({
      status: 2,
      stdout: '',
      stderr: `${JSON.stringify({ error: "unknown option '--dry-run'" })}\n`,
    });
  });
});

describe('task-372 AC 3 — the refusals of a path operand print no report', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
    symlinkSync('task-001-probe-task.md', join(repo, 'docs/memory/task/task-005-link.md'));
    writeFileSync(join(repo, 'docs/memory/task/copy.md'), CLEAN_TEXT, 'utf-8');
  });
  afterAll(() => removeTempDir(repo));

  /** Exit 1, stdout empty, one `error:` line, nothing written; returns the reason. */
  function refused(target: string): string {
    const before = gitState(repo);
    const unchanged = snapshotPersistence(repo);
    const run = wingfoil(repo, ['memory', 'validate', target]);
    expect([run.status, run.stdout]).toEqual([1, '']);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(lines.filter((line) => line.startsWith('error: '))).toHaveLength(1);
    expect(gitState(repo)).toEqual(before);
    assertPersistenceUnchanged(repo, unchanged);
    return (lines.find((line) => line.startsWith('error: ')) ?? '').slice('error: '.length);
  }

  it('`../outside.md`: the confinement guard\'s refusal, naming the boundary', () => {
    expect(refused('../outside.md')).toContain('outside the project root');
  });

  it('a path that is a symbolic link: refused, naming the symbolic link', () => {
    const reason = refused('docs/memory/task/task-005-link.md');
    expect(reason).toContain('docs/memory/task/task-005-link.md');
    expect(reason).toContain('symbolic link');
  });

  it('`README.md`: `not a Memory document path: README.md (…)`', () => {
    expect(refused('README.md')).toBe('not a Memory document path: README.md (no type memory.yaml declares has a path pattern that produces it)');
  });

  it('a missing `docs/memory/task/nope.md`: `no such file: …`', () => {
    expect(refused('docs/memory/task/nope.md')).toBe('no such file: docs/memory/task/nope.md');
  });

  it('a copy of a task file at another path: `… declares id \'<id>\', which HEAD resolves to <path>`', () => {
    expect(refused('docs/memory/task/copy.md')).toBe(`docs/memory/task/copy.md declares id '${CLEAN_ID}', which HEAD resolves to ${CLEAN_PATH}`);
  });
});

describe('task-372 AC 3 — memory validate works with no git identity configured', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
    execFileSync('git', ['-C', repo, 'config', '--unset', 'user.name']);
    execFileSync('git', ['-C', repo, 'config', '--unset', 'user.email']);
  });
  afterAll(() => removeTempDir(repo));

  it('a clean document validates clean (exit 0), where memory submit refuses for the missing identity', () => {
    const base = env();
    for (const key of Object.keys(base)) if (/^GIT_(AUTHOR|COMMITTER)_/.test(key)) delete base[key];
    const control = wingfoil(repo, ['memory', 'submit', CLEAN_ID, '--dry-run'], base);
    expect(outcome(control)).toEqual({ status: 1, stdout: '', stderr: 'error: git identity not configured (user.name/user.email)\n' });
    const run = wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--format', 'json'], base);
    expect([run.status, run.stderr]).toEqual([0, '']);
    expect(JSON.parse(run.stdout)).toEqual({ target: CLEAN_ID, id: CLEAN_ID, path: CLEAN_PATH, type: 'task', from: 'draft', to: 'pending', findings: [] });
  });
});

describe('task-372 AC 5 — memory validate prints one report and takes no --full', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
  });
  afterAll(() => removeTempDir(repo));

  it('`memory validate <id> --full`: exit 2, stdout empty, `error: unknown option \'--full\'`', () => {
    expect(outcome(wingfoil(repo, ['memory', 'validate', CLEAN_ID, '--full']))).toEqual({ status: 2, stdout: '', stderr: "error: unknown option '--full'\n" });
  });
});

describe('task-372 — P1.6-memory-submit.feature', () => {
  const TASK_ID = 'task-101';
  const TASK_PATH = 'docs/memory/task/task-101.md';
  const REFUSAL = 'missing required field on submit: title';
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    const init = initWingfoilProject(repo, 'Scrum');
    if (!init.ok) throw new Error(`fixture bug: wingfoil init failed — ${init.error.message}`);
    writeFixtureFile(repo, TASK_PATH, ['---', `id: ${TASK_ID}`, 'type: task', 'title: "A task"', 'status: draft', '---', '', 'Real content.', ''].join('\n'));
    commitAll(repo, 'seed task-372 P1.6 validate scenario');
    // The working-tree title is blank: the edit `memory submit` would carry and refuse.
    writeFixtureFile(repo, TASK_PATH, ['---', `id: ${TASK_ID}`, 'type: task', 'title: ""', 'status: draft', '---', '', 'Real content.', ''].join('\n'));
  });
  afterAll(() => removeTempDir(repo));

  it('Validate reports what submit would refuse and writes nothing', () => {
    const copy = copyProject(repo);
    try {
      const before = gitState(repo);
      const unchanged = snapshotPersistence(repo, [TASK_PATH]);
      const run = wingfoil(repo, ['memory', 'validate', TASK_ID, '--format', 'json']);
      expect(run.status).toBe(1);
      const report = JSON.parse(run.stdout) as { findings: { message: string }[] } & Record<string, unknown>;
      expect(report).toMatchObject({ target: TASK_ID, id: TASK_ID, path: TASK_PATH, type: 'task', from: 'draft', to: 'pending' });
      expect(report.findings.map((finding) => finding.message)).toEqual([REFUSAL]);
      expect(errorOf(run.stderr)).toBe(`memory submit would refuse ${TASK_ID}: ${REFUSAL}`);
      expect(gitState(repo)).toEqual(before);
      assertPersistenceUnchanged(repo, unchanged);

      const submitted = wingfoil(copy, ['memory', 'submit', TASK_ID, '--format', 'json']);
      expect([submitted.status, errorOf(submitted.stderr)]).toEqual([1, REFUSAL]);
    } finally {
      removeTempDir(copy);
    }
  });
});
