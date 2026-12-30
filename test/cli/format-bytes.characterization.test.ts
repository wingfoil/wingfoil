/**
 * task-370 AC 4 (characterization; `spec-008` §2 "The console rendering", last paragraph, as amended at `dd9e79a63`:
 * "`--format json` and `--format yaml` print the same bytes as before it") — the stdout, the stderr and the exit status of
 * every read command of the design's list, under `--format json` and `--format yaml`, through the REAL compiled CLI, on
 * the one deterministic repository of `./helpers/format-bytes-fixture` (T-9 plus the static fixture's directives and
 * workflows: fixed-date hand commits, so every sha is the same on every machine).
 *
 * The expected bytes are stored under `test/cli/fixtures/format-bytes/` (`<name>.<format>.stdout`,
 * `<name>.<format>.stderr`, and `status.json`), captured once by qa from real runs of the code build at red's head,
 * before any green: the red notes name the capture. This suite compares; to capture the bytes again after a deliberate
 * change of output, run the one command
 *
 *     WINGFOIL_UPDATE_FORMAT_BYTES=1 npm test -- test/cli/format-bytes.characterization.test.ts
 *
 * then read `git diff` before committing (`task-419`, `bug-595`).
 *
 * Passes on first run: it pins today's bytes, which the green must keep.
 *
 * task-371 AC 2 (red-first; `dl-215` (A), `spec-008` §12's `--full` row): `directives list`, `memory search` (twice) and
 * `workflow list` and `agent list` run with `--full` (`./helpers/format-bytes-fixture`), which prints the stored bytes;
 * the stored `directives-list` bytes gain `precedence: applies` after each `assignment` (design D2 (a), the one change
 * to a stored record). Expected red until the green: `error: unknown option '--full'`, exit 2.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { removeTempDir } from '../storage/helpers/git-fixture';
import { FORMAT_BYTES_DIR, MACHINE_FORMATS, PINNED_ADD_SHA, captureFormatBytes, formatBytesFixture, formatBytesRuns, storedPath } from './helpers/format-bytes-fixture';
import type { MarkFixture } from '../core/helpers/history-mark-fixture';

jest.setTimeout(240_000);

/** `WINGFOIL_UPDATE_FORMAT_BYTES=1` captures the stored bytes instead of comparing them (`task-419`, `bug-595`). */
const UPDATE = process.env.WINGFOIL_UPDATE_FORMAT_BYTES === '1';

/** Read only when comparing, so a missing `status.json` can be captured again. */
const STATUS = UPDATE ? {} : (JSON.parse(readFileSync(join(FORMAT_BYTES_DIR, 'status.json'), 'utf-8')) as Record<string, Record<string, number>>);

(UPDATE ? describe : describe.skip)('task-419 — capture the stored format bytes (WINGFOIL_UPDATE_FORMAT_BYTES=1)', () => {
  it('writes the stored files from the same runs the suite compares', () => {
    expect(captureFormatBytes(FORMAT_BYTES_DIR).length).toBeGreaterThan(0);
  });
});

(UPDATE ? describe.skip : describe)('task-370 AC 4 — --format json and --format yaml print the bytes stored before the renderer', () => {
  let f: MarkFixture;
  let add: string;
  beforeAll(() => {
    ({ f, add } = formatBytesFixture());
  });
  afterAll(() => removeTempDir(f.root));

  it('the fixture is the one the bytes were captured on (its add sha)', () => {
    expect(add).toBe(PINNED_ADD_SHA);
  });

  it('every stored run is a run of the list, and every run of the list is stored', () => {
    expect(Object.keys(STATUS)).toEqual(formatBytesRuns(add).map((run) => run.name));
  });

  const cases = formatBytesRuns('<add>').flatMap((run) => MACHINE_FORMATS.map((format) => [run.name, format] as const));

  it.each(cases)('%s --format %s: stdout, stderr and exit status equal the stored ones', (name, format) => {
    const run = formatBytesRuns(add).find((candidate) => candidate.name === name);
    if (!run) throw new Error(`fixture bug: no run named ${name}`);
    const actual = f.wingfoil([...run.args, '--format', format]);
    expect({ status: actual.status, stdout: actual.stdout, stderr: actual.stderr }).toEqual({
      status: STATUS[name]?.[format],
      stdout: readFileSync(storedPath(name, format, 'stdout'), 'utf-8'),
      stderr: readFileSync(storedPath(name, format, 'stderr'), 'utf-8'),
    });
  });
});
