/**
 * task-395 AC 1 (red-first, `bug-215`, design ruling D1 (a)) — the `{n}` counter counts only a number a `{n}` could
 * have produced: values up to 9999999. A larger captured value (most often an 8-digit `{date}` from an earlier
 * `id_pattern`, or from another type sharing the folder and the prefix) is dropped. The counter holds at most 9999999:
 * past it the next number is refused (`spec-001` "Counter algorithm", steps 3 and 4).
 *
 * Black-box over the exported pure functions, from the AC and the approved ruling; the existing counter suite
 * (`add-sequence.test.ts`) is the characterization half and stays unchanged.
 *
 * Determinism (REQ-SYS-07): fixed inputs, no wall-clock.
 */
import { highestSequenceNumber, nextSequenceNumber } from '../../src/memory';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const BUG_PATH = 'docs/memory/bugs/{id}.md';
const BUG_ID = 'bug-{n}-{slug}';

describe('highestSequenceNumber — a value no {n} produced is not counted (task-395 AC 1, bug-215, D1 (a))', () => {
  it('an 8-digit date beside bug-004 leaves the highest at 4', () => {
    const paths = ['docs/memory/bugs/bug-20261005-dated.md', 'docs/memory/bugs/bug-004-x.md'];
    expect(highestSequenceNumber(paths, BUG_PATH, BUG_ID)).toBe(4);
  });

  it('a date alone leaves the highest at 0', () => {
    expect(highestSequenceNumber(['docs/memory/bugs/bug-20261005-dated.md'], BUG_PATH, BUG_ID)).toBe(0);
  });

  it('20261032, which is no calendar date, is skipped as well (the rule is on the value)', () => {
    const paths = ['docs/memory/bugs/bug-20261032-odd.md', 'docs/memory/bugs/bug-002-x.md'];
    expect(highestSequenceNumber(paths, BUG_PATH, BUG_ID)).toBe(2);
  });

  it('9999999 is the largest number counted; 10000000 is not', () => {
    expect(highestSequenceNumber(['docs/memory/bugs/bug-9999999-x.md'], BUG_PATH, BUG_ID)).toBe(9999999);
    expect(highestSequenceNumber(['docs/memory/bugs/bug-10000000-x.md'], BUG_PATH, BUG_ID)).toBe(0);
  });

  it('{n:8}: 00000012 counts as 12 and a date does not, whatever the padding', () => {
    const paths = ['docs/memory/bugs/bug-00000012-x.md', 'docs/memory/bugs/bug-20261005-dated.md'];
    expect(highestSequenceNumber(paths, BUG_PATH, 'bug-{n:8}-{slug}')).toBe(12);
  });

  it('is independent of the order the paths come in (REQ-SYS-07)', () => {
    const paths = ['docs/memory/bugs/bug-20261005-dated.md', 'docs/memory/bugs/bug-004-x.md', 'docs/memory/bugs/bug-003-y.md'];
    expect(highestSequenceNumber([...paths].reverse(), BUG_PATH, BUG_ID)).toBe(highestSequenceNumber(paths, BUG_PATH, BUG_ID));
    expect(highestSequenceNumber(paths, BUG_PATH, BUG_ID)).toBe(4);
  });
});

describe('nextSequenceNumber — the counter after a {date} → {n} change, and its ceiling (task-395 AC 1)', () => {
  const dirs: string[] = [];
  const repo = (): string => {
    const dir = makeTempGitRepo();
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    while (dirs.length > 0) removeTempDir(dirs.pop() as string);
  });

  it('with only a dated id committed, the next number is 1, not the date plus one', () => {
    const dir = repo();
    writeFixtureFile(dir, 'docs/memory/bugs/bug-20261005-dated.md', 'x\n');
    commitAll(dir, 'a dated bug');
    expect(nextSequenceNumber(dir, BUG_PATH, BUG_ID)).toBe(1);
  });

  it('a date beside bug-004 gives 5', () => {
    const dir = repo();
    writeFixtureFile(dir, 'docs/memory/bugs/bug-20261005-dated.md', 'x\n');
    writeFixtureFile(dir, 'docs/memory/bugs/bug-004-x.md', 'x\n');
    commitAll(dir, 'a dated bug and bug-004');
    expect(nextSequenceNumber(dir, BUG_PATH, BUG_ID)).toBe(5);
  });

  it('with 9999999 taken the add is refused, naming the counter and its limit', () => {
    const dir = repo();
    writeFixtureFile(dir, 'docs/memory/bugs/bug-9999999-last.md', 'x\n');
    commitAll(dir, 'the last number');
    expect(() => nextSequenceNumber(dir, BUG_PATH, BUG_ID)).toThrow(/no number left for token \{n\}: the counter holds at most 9999999/);
  });
});
