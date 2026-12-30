/**
 * task-419 AC 1 (red-first; `bug-595`) — `captureFormatBytes(dir)` of `./helpers/format-bytes-fixture` writes the stored
 * bytes of `test/cli/format-bytes.characterization.test.ts` from the same runs that suite compares, so a deliberate change
 * of output can be captured again by a command instead of by rebuilding an uncommitted capture file.
 *
 * Black-box, from the design's section 1 (the approved design of `task-419`): `captureFormatBytes(dir: string): string[]`
 * builds the fixture, runs every run in both machine formats, and only then writes `<name>.<format>.stdout`,
 * `<name>.<format>.stderr` and `status.json` (two-space JSON, a final newline) into `dir`; it deletes any other file in
 * `dir`, removes the fixture, and returns the written names, sorted.
 *
 * Every case works in a temporary directory: the stored files under `test/cli/fixtures/format-bytes/` are only read, so
 * the format-bytes suite's own reading of the switch (`WINGFOIL_UPDATE_FORMAT_BYTES=1`) stays unasserted here (`testing`
 * T1; green and review run the header's command and show that `git status --short` is empty). Expected red until the
 * green: `captureFormatBytes` is not exported by the helper.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FORMAT_BYTES_DIR, captureFormatBytes } from './helpers/format-bytes-fixture';

jest.setTimeout(240_000);

const stored = (): string[] => readdirSync(FORMAT_BYTES_DIR).sort();

describe('task-419 AC 1 — captureFormatBytes writes the stored bytes from the runs the suite compares', () => {
  const dirs: string[] = [];
  const temp = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'format-bytes-capture-'));
    dirs.push(dir);
    return dir;
  };
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('on an empty directory, writes the 53 stored files, byte for byte, and returns their names sorted', () => {
    const dir = temp();
    const written = captureFormatBytes(dir);

    expect(stored()).toHaveLength(53);
    expect(written).toEqual(stored());
    expect(readdirSync(dir).sort()).toEqual(stored());
    for (const name of stored()) {
      expect({ name, bytes: readFileSync(join(dir, name), 'utf-8') }).toEqual({ name, bytes: readFileSync(join(FORMAT_BYTES_DIR, name), 'utf-8') });
    }
  });

  it('on a directory holding a changed file and an extra file, rewrites the first and deletes the second', () => {
    const dir = temp();
    const changed = 'memory-search.json.stdout';
    writeFileSync(join(dir, changed), 'not the stored bytes\n');
    writeFileSync(join(dir, 'left-over.json.stdout'), 'a file no run writes\n');

    const written = captureFormatBytes(dir);

    expect(written).toEqual(stored());
    expect(existsSync(join(dir, 'left-over.json.stdout'))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(stored());
    expect(readFileSync(join(dir, changed), 'utf-8')).toBe(readFileSync(join(FORMAT_BYTES_DIR, changed), 'utf-8'));
  });
});
