/**
 * task-432 AC 1 and AC 2 (`bug-608`; P1.10, design D1 (a)) — `wingfoil memory history` through the REAL compiled CLI,
 * with a `git` first on `PATH` that writes a UTC author date as `Z` or as `+00:00`
 * (`test/storage/helpers/utc-form-git.ts`), so neither form depends on the installed git.
 *
 * - AC 1, red-first: given `Z`, the console, json and yaml outputs show each date as `+00:00` and are the bytes printed
 *   given `+00:00`. Expected red: the dates are printed as `Z`.
 * - AC 1, characterization: given `+00:00`, the dates are printed as `+00:00`; a date with another offset, and a UTC
 *   date written inside a commit subject, are printed as they are.
 * - AC 2: the bytes stored for `test/cli/format-bytes.characterization.test.ts` that hold a date hold given `Z` too
 *   (red until the fix, for the same reason) and given `+00:00` (characterization). Only the stored runs that print a
 *   date are repeated here, and a case checks which those are; that suite compares every run on the installed git.
 */
import { readFileSync } from 'node:fs';

import { withoutAgentMarkers } from '../agent-markers.cjs';
import { MEMORY_YAML, TASK, taskDoc } from '../core/helpers/in-memory-history-reader';
import { MARK_DNA, type MarkFixture } from '../core/helpers/history-mark-fixture';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { commitAllAt, makeUtcFormGit, type UtcForm } from '../storage/helpers/utc-form-git';
import { MACHINE_FORMATS, formatBytesFixture, formatBytesRuns, storedPath } from './helpers/format-bytes-fixture';
import { CLI_ENTRY, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(120_000);

const FORMATS = ['console', 'json', 'yaml'] as const;
const FORMS: readonly UtcForm[] = ['Z', '+00:00'];

/** Every ISO-8601 date-time with an offset in `text`, in the order it appears. */
const datesIn = (text: string): string[] => text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})/g) ?? [];

/** The author dates of the three commits of `t-1` in the format-bytes repository, with `form` as their offset. */
const utcDates = (form: UtcForm): string[] => ['01', '02', '03'].map((minute) => `2026-01-01T08:${minute}:00${form}`);

/** Run the compiled CLI in `root` with a `git` that writes UTC as `form`; also what that `git` handed over. */
function runGiven(form: UtcForm, root: string, args: readonly string[]): { run: SpawnedRun; reads: readonly (readonly string[])[] } {
  const standIn = makeUtcFormGit(form);
  try {
    const env = { ...withoutAgentMarkers(process.env), PATH: standIn.path } as NodeJS.ProcessEnv;
    const run = spawnCapture(process.execPath, [CLI_ENTRY, ...args], { cwd: root, env });
    return { run, reads: standIn.reads() };
  } finally {
    standIn.remove();
  }
}

/** {@link runGiven} on the format-bytes repository: it must have been handed the three dates of `t-1` in `form`. */
function runGivenUtc(form: UtcForm, root: string, args: readonly string[]): SpawnedRun {
  const { run, reads } = runGiven(form, root, args);
  expect(reads.flat()).toEqual(expect.arrayContaining(utcDates(form)));
  return run;
}

describe('task-432 — memory history prints a UTC author date in one form on every git (bug-608)', () => {
  let f: MarkFixture;
  let add: string;
  beforeAll(() => {
    ({ f, add } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  const history = (format: string): string[] => ['memory', 'history', 't-1', '--format', format];

  it.each(FORMATS)('task-432 AC 1 (red-first), --format %s: given Z, it prints +00:00, the same bytes as given +00:00', (format) => {
    const givenZ = runGivenUtc('Z', f.root, history(format));
    expect({ status: givenZ.status, stderr: givenZ.stderr, dates: datesIn(givenZ.stdout) }).toEqual({ status: 0, stderr: '', dates: utcDates('+00:00') });
    expect(givenZ).toEqual(runGivenUtc('+00:00', f.root, history(format)));
  });

  it.each(FORMATS)('task-432 AC 1 (characterization), --format %s: given +00:00, it prints +00:00', (format) => {
    const run = runGivenUtc('+00:00', f.root, history(format));
    expect({ status: run.status, stderr: run.stderr, dates: datesIn(run.stdout) }).toEqual({ status: 0, stderr: '', dates: utcDates('+00:00') });
  });

  it('task-432 AC 2: memory-history-t-1 is the only stored run that prints a date', () => {
    const dated = formatBytesRuns(add).filter((run) =>
      MACHINE_FORMATS.some((format) => (['stdout', 'stderr'] as const).some((stream) => datesIn(readFileSync(storedPath(run.name, format, stream), 'utf-8')).length > 0)),
    );
    expect(dated.map((run) => run.name)).toEqual(['memory-history-t-1']);
  });

  const storedCases = FORMS.flatMap((form) => MACHINE_FORMATS.map((format) => [form, format] as const));

  it.each(storedCases)('task-432 AC 2, given %s: the stored bytes of memory-history-t-1 --format %s hold', (form, format) => {
    const stored = formatBytesRuns(add).find((run) => run.name === 'memory-history-t-1');
    if (!stored) throw new Error('fixture bug: no run named memory-history-t-1');
    expect(runGivenUtc(form, f.root, [...stored.args, '--format', format])).toEqual({
      status: 0,
      stdout: readFileSync(storedPath(stored.name, format, 'stdout'), 'utf-8'),
      stderr: readFileSync(storedPath(stored.name, format, 'stderr'), 'utf-8'),
    });
  });
});

describe('task-432 AC 1 (characterization) — what is not a UTC author date is printed unchanged (bug-608)', () => {
  /** Increasing instants, none in UTC; `+00:30` shares the first half of UTC's offset. */
  const OTHER_OFFSETS = ['2026-01-01T10:01:00+02:00', '2026-01-01T02:32:00-05:30', '2026-01-01T08:33:00+00:30'] as const;
  const DATE_IN_SUBJECT = '2026-01-01T07:00:00Z';
  let root: string;
  beforeAll(() => {
    root = makeTempGitRepo();
    writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(root, '.wingfoil/dna.yaml', MARK_DNA);
    commitAllAt(root, 'chore: configure wingfoil', '2026-01-01T10:00:00+02:00');
    writeFixtureFile(root, TASK('t-1'), taskDoc('draft'));
    commitAllAt(root, 'wf(task): add t-1', OTHER_OFFSETS[0]);
    writeFixtureFile(root, TASK('t-1'), taskDoc('pending'));
    commitAllAt(root, 'wf(task): submit t-1', OTHER_OFFSETS[1]);
    writeFixtureFile(root, TASK('t-1'), taskDoc('pending', 'Reviewed.'));
    commitAllAt(root, `docs: reviewed at ${DATE_IN_SUBJECT}`, OTHER_OFFSETS[2]);
  });
  afterAll(() => removeTempDir(root));

  const cases = FORMS.flatMap((form) => FORMATS.map((format) => [form, format] as const));

  it.each(cases)('task-432 AC 1, git writing UTC as %s, --format %s: dates at other offsets, and a UTC date in a subject, stay as written', (form, format) => {
    const { run, reads } = runGiven(form, root, ['memory', 'history', 't-1', '--format', format]);
    expect(reads.length).toBeGreaterThan(0);
    expect({ status: run.status, stderr: run.stderr, dates: datesIn(run.stdout) }).toEqual({ status: 0, stderr: '', dates: [...OTHER_OFFSETS, DATE_IN_SUBJECT] });
  });
});
