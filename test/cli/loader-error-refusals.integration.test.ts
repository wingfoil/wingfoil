/**
 * task-404 AC 7 (`bug-575`; design gate ruling D4 (a), 2026-12-20) — characterization: where a configuration file the
 * loaders read is missing from `HEAD` or unreadable (invalid YAML), the commands that read it through the loader refuse
 * with an `error:` line and exit `1`, never with an uncaught throw (no stack trace, no exit `70`), and write nothing.
 * D4 (a) moves seven copies of the loader-error mapping to one function, which may turn a thrown error into a
 * `NOT_FOUND` or `IO` refusal; this suite pins only the part that must hold either way: the refusal is a one-line
 * `error:`, the exit code is `1`, no host path or stack frame leaks, and `HEAD` is unchanged.
 *
 * Commands covered: `directive assign` (an unreadable `roles.yaml`), `agent execute` (a missing and an unreadable
 * `dna.yaml`, stepless dry run), `memory types` (an unreadable `memory.yaml`) and `agent list` (an unreadable
 * `dna.yaml`), each on a repository scaffolded by the CLI's own `init --template scrum`
 * and committed. Passes on first run (characterization); deterministic: fixed files, no clock.
 */
import { realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

const UNREADABLE = 'key: [unclosed\n';

describe('task-404 AC 7 — a missing or unreadable configuration file is refused, not thrown (D4 (a))', () => {
  const repos: string[] = [];
  afterAll(() => repos.forEach(removeTempDir));

  /** A scaffolded repository after `edit` ran on it, committed. */
  function scaffolded(edit: (repo: string) => void): string {
    const repo = makeTempGitRepo();
    repos.push(repo);
    const init = runCliEntry(repo, ['init', '--template', 'scrum']);
    if (init.status !== 0) throw new Error(`fixture bug: wingfoil init failed — ${init.stderr}`);
    edit(repo);
    commitAll(repo, 'fixture: the edited configuration');
    return repo;
  }

  const removeFile = (path: string) => (repo: string) => {
    rmSync(join(repo, path));
  };
  // Not covered: a missing roles.yaml (`directive assign` succeeds on it today) and `memory validate` / `agent show`
  // (their exit 2 is a usage refusal of the arguments, not a loader refusal).
  const corrupt = (path: string) => (repo: string) => writeFixtureFile(repo, path, UNREADABLE);

  const CASES: ReadonlyArray<readonly [string, (repo: string) => void, readonly string[]]> = [
    ['directive assign, roles.yaml unreadable', corrupt('.wingfoil/roles.yaml'), ['directive', 'assign', '--directive', 'determinism', '--role', 'qa']],
    ['agent execute, dna.yaml missing', removeFile('.wingfoil/dna.yaml'), ['agent', 'execute', '--element', 'task:task-001-x', '--role', 'developer', '--dry-run']],
    ['agent execute, dna.yaml unreadable', corrupt('.wingfoil/dna.yaml'), ['agent', 'execute', '--element', 'task:task-001-x', '--role', 'developer', '--dry-run']],
    ['memory types, memory.yaml unreadable', corrupt('.wingfoil/memory.yaml'), ['memory', 'types']],
    ['agent list, dna.yaml unreadable', corrupt('.wingfoil/dna.yaml'), ['agent', 'list']],
  ];

  it.each(CASES)('%s: exit 1, one `error:` line first, no stack frame, no host path, HEAD unchanged', (_name, edit, args) => {
    const repo = scaffolded(edit);
    const before = git(repo, ['rev-parse', 'HEAD']).trim();

    const run = runCliEntry(repo, args);

    expect(run.status).toBe(1);
    expect(run.stderr.split('\n')[0]).toMatch(/^error: \S/);
    expect(run.stderr).not.toMatch(/^\s+at .*\(.*:\d+:\d+\)/m);
    expect(run.stderr).not.toContain(repo);
    expect(run.stderr).not.toContain(realpathSync(repo));
    expect(git(repo, ['rev-parse', 'HEAD']).trim()).toBe(before);
  }, 60_000);
});
