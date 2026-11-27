/**
 * task-370 (developer, refactor): the edges of the generic console renderer that the red's cases do not reach
 * (`spec-008` §2 "The console rendering", rules 4, 7 and 10), so that every branch of `renderGenericConsole` is
 * exercised: an empty root, a root `undefined` (what `json` prints as nothing is the empty value), and the items of a
 * non-flat array that are an empty object, a nested array or a scalar.
 */
import { renderGenericConsole } from '../../src/cli/output';

const plain = (value: unknown): string => renderGenericConsole(value, { color: false });
const lines = (...all: readonly string[]): string => all.join('\n') + '\n';

describe('task-370 — rule 10 on an empty root', () => {
  it('an empty object, an empty array and undefined print (none)', () => {
    expect(plain({})).toBe('(none)\n');
    expect(plain([])).toBe('(none)\n');
    expect(plain(undefined)).toBe('(none)\n');
  });
});

describe('task-370 — rule 7 on items that are not objects', () => {
  it('a list of key-less objects has no column: each item is a `- (none)` block', () => {
    expect(plain({ l: [{}, {}] })).toBe(lines('l:', '  - (none)', '  - (none)'));
  });

  it('a nested array item and a scalar item beside an object item each print as a block', () => {
    expect(plain({ l: [[1, 2], 'x', { a: { b: 1 } }] })).toBe(lines('l:', '  - 1, 2', '  - x', '  - a:', '      b: 1'));
  });

  it('a multi-line string item hangs its other lines two spaces in', () => {
    expect(plain({ l: [{ a: { b: 1 } }, 'one\ntwo'] })).toBe(lines('l:', '  - a:', '      b: 1', '  - one', '    two'));
  });
});

describe('task-370 — rule 8 on a block that holds an empty line', () => {
  it('keeps the empty line empty under the prefix', () => {
    expect(plain({ issues: ['a\n\nb'] })).toBe(lines('issues:', '  ⚠ - a', '', '      b'));
  });
});
