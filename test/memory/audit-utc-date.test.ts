/**
 * task-432 AC 3 (`bug-608`; REQ-SEC-02, design D1 (a)) — `auditAttribution`'s `date` has the form `memory history`
 * prints: a UTC author date is `+00:00` whichever form git writes, any other offset is unchanged. The `git` first on
 * `PATH` (`test/storage/helpers/utc-form-git.ts`) writes UTC as `Z` or as `+00:00`, whatever git is installed.
 *
 * Expected red: given `Z`, the dates come back as `Z`. The other cases pass on first run (characterization).
 * Not asserted here: that no other code reads `%aI`; the task's design lists the readers.
 */
import { auditAttribution } from '../../src/memory/audit';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { commitAllAt, makeUtcFormGit, type UtcForm } from '../storage/helpers/utc-form-git';

const UTC_DOC = 'docs/memory/task/t-1.md';
const OFFSET_DOC = 'docs/memory/task/t-2.md';
const UTC_DATE_TIMES = ['2026-01-01T08:01:00', '2026-01-01T08:02:00'] as const;
const OTHER_OFFSETS = ['2026-01-01T10:03:00+02:00', '2026-01-01T02:34:00-05:30'] as const;

/** `auditAttribution` over one document, in this process, with a `git` that writes UTC as `form`; and its reads. */
function auditGiven(form: UtcForm, root: string, path: string): { entries: ReturnType<typeof auditAttribution>; reads: readonly (readonly string[])[] } {
  const standIn = makeUtcFormGit(form);
  const saved = process.env.PATH;
  process.env.PATH = standIn.path;
  try {
    return { entries: auditAttribution(root, [path]), reads: standIn.reads() };
  } finally {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
    standIn.remove();
  }
}

describe('task-432 AC 3 — auditAttribution returns a UTC author date in one form on every git (bug-608)', () => {
  let root: string;
  beforeAll(() => {
    root = makeTempGitRepo();
    const commitDoc = (path: string, note: string, date: string): void => {
      writeFixtureFile(root, path, `---\nstatus: draft\n---\n\n${note}\n`);
      commitAllAt(root, `docs: ${note}`, date);
    };
    UTC_DATE_TIMES.forEach((dateTime, index) => commitDoc(UTC_DOC, `utc ${index}`, `${dateTime}+00:00`));
    OTHER_OFFSETS.forEach((date, index) => commitDoc(OFFSET_DOC, `offset ${index}`, date));
  });
  afterAll(() => removeTempDir(root));

  it.each([
    ['red-first', 'Z'],
    ['characterization', '+00:00'],
  ] as const)('task-432 AC 3 (%s): given %s, every UTC date is returned as +00:00', (_class, form) => {
    const { entries, reads } = auditGiven(form, root, UTC_DOC);
    // Which dates git handed over, not the order it listed them in.
    expect([...reads.flat()].sort()).toEqual(UTC_DATE_TIMES.map((dateTime) => dateTime + form));
    expect(entries.map((entry) => entry.date)).toEqual(UTC_DATE_TIMES.map((dateTime) => `${dateTime}+00:00`));
  });

  it.each(['Z', '+00:00'] as const)('task-432 AC 3 (characterization), git writing UTC as %s: a date at another offset is returned unchanged', (form) => {
    const { entries, reads } = auditGiven(form, root, OFFSET_DOC);
    expect(reads.length).toBeGreaterThan(0);
    expect(entries.map((entry) => entry.date)).toEqual([...OTHER_OFFSETS]);
  });
});
