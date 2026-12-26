/**
 * Test-only helper (task-432, `bug-608`): a `git` that writes a UTC author date in the form a test asks for.
 *
 * git writes the UTC offset of `%aI` as `+00:00` or as `Z` depending on its version, and a machine has one git
 * installed. {@link makeUtcFormGit} makes a temporary directory holding an executable `git`; put first on `PATH`
 * ({@link UtcFormGit.path}), it stands for a git of either kind:
 *
 * - a call none of whose arguments holds `%aI` is handed to the real git with `exec`, untouched;
 * - a call that asks for `%aI` runs the real git with the same arguments, stdin and stderr, and its stdout is copied
 *   byte for byte, except that a UTC date-time filling a whole NUL- or newline-delimited field gets the asked form.
 *   A date with another offset, or one inside a longer text such as a commit subject, is copied as it is. The exit
 *   status, or the signal, is the real git's.
 *
 * Each `%aI` call is recorded, so a suite can check that the code under test did read its dates through this `git`.
 * Not a `.test.ts` file.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import { fixtureDirPrefix, fixtureGitEnv, git, removeTempDir } from './git-fixture';

/** The two forms git gives a UTC offset in `%aI`. */
export type UtcForm = 'Z' | '+00:00';

/** A temporary directory whose `git` writes UTC author dates in one form. */
export interface UtcFormGit {
  /** This process's `PATH` with the directory first. */
  readonly path: string;
  /** The UTC dates handed to the caller so far, as written, one list per `%aI` call. */
  reads(): readonly (readonly string[])[];
  /** Remove the directory. */
  remove(): void;
}

/** The program behind a `%aI` call: `<real git> <form> <log file> <git arguments…>`. */
const REWRITER = String.raw`'use strict';
const { spawnSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const [realGit, form, log, ...args] = process.argv.slice(2);
const run = spawnSync(realGit, args, { stdio: ['inherit', 'pipe', 'inherit'], maxBuffer: Infinity });
if (run.error) throw run.error;
const dates = [];
const utcField = /(^|[\0\n])(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:Z|\+00:00)(?=[\0\n]|$)/g;
// latin1 maps every byte to one character and back, so the bytes outside a match do not change.
const out = run.stdout.toString('latin1').replace(utcField, (_match, before, dateTime) => {
  dates.push(dateTime + form);
  return before + dateTime + form;
});
appendFileSync(log, JSON.stringify(dates) + '\n');
process.stdout.write(Buffer.from(out, 'latin1'));
if (run.signal) process.kill(process.pid, run.signal);
else process.exitCode = run.status;
`;

/** Make a `git` that writes UTC author dates as `form`; the caller removes it. */
export function makeUtcFormGit(form: UtcForm): UtcFormGit {
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf-8' }).trim();
  const dir = mkdtempSync(fixtureDirPrefix());
  const rewriter = join(dir, 'rewriter.cjs');
  const log = join(dir, 'reads.log');
  const command = join(dir, 'git');
  writeFileSync(rewriter, REWRITER, 'utf-8');
  writeFileSync(
    command,
    `#!/bin/sh\ncase "$*" in\n*%aI*) exec '${process.execPath}' '${rewriter}' '${realGit}' '${form}' '${log}' "$@" ;;\n*) exec '${realGit}' "$@" ;;\nesac\n`,
    'utf-8',
  );
  chmodSync(command, 0o755);
  return {
    path: `${dir}${delimiter}${process.env.PATH ?? ''}`,
    reads: () =>
      existsSync(log)
        ? readFileSync(log, 'utf-8')
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line) as string[])
        : [],
    remove: () => removeTempDir(dir),
  };
}

/** Stage and commit everything in the fixture repository, with `date` as both the author and the committer date. */
export function commitAllAt(root: string, message: string, date: string): void {
  git(root, ['add', '-A']);
  execFileSync('git', ['commit', '--quiet', '-m', message], {
    cwd: root,
    encoding: 'utf-8',
    env: fixtureGitEnv({ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }),
  });
}
