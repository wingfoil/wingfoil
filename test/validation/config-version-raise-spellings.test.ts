/**
 * task-400 AC 2 and AC 3 (red-first, `bug-425`; `spec-006` §6 item 7, ruling D1 (a) of the design gate) —
 * `raiseConfigVersion` raises the top-level `version:` YAML reads, whatever its numeric spelling, written as a
 * decimal, in place; it refuses (throws a `ValidationError`, path `version`) a spelling it cannot raise in place;
 * and a `version:` line inside a string is never edited: the real key is the one raised.
 *
 * Black-box: the expected texts are literal. The cases are the design's table of spellings.
 * `test/validation/config-version-raise.test.ts` (task-299) stays as the characterization of the plain spellings.
 */
import { load } from 'js-yaml';

import { raiseConfigVersion, ValidationError } from '../../src/validation';

const versionOf = (text: string): unknown => (load(text) as { version?: unknown }).version;

describe('task-400 AC 2 — every numeric spelling YAML reads is raised, as a decimal (bug-425, D1 (a))', () => {
  it.each([
    ['version: 1e1\n', 'version: 10.1\n'],
    ['version: .5\n', 'version: 0.6\n'],
    ['version: 1.\n', 'version: 1.1\n'],
    ['version: +1.2\n', 'version: 1.3\n'],
    ['version: 0x10\n', 'version: 16.1\n'],
    ['version: -1.2\n', 'version: -1.1\n'],
  ])('raises the spelling %j to %j', (before, after) => {
    expect(raiseConfigVersion(before)).toBe(after);
  });

  it.each([
    ['"version": 1.2\nx: 1\n', '"version": 1.3\nx: 1\n'],
    ["'version': 1.2\nx: 1\n", "'version': 1.3\nx: 1\n"],
    ['version : 1.2\nx: 1\n', 'version : 1.3\nx: 1\n'],
  ])('a quoted or spaced key %j keeps its key and raises the value to %j', (before, after) => {
    expect(raiseConfigVersion(before)).toBe(after);
  });

  it.each([
    ['version:\n  1.2\nx: 1\n', 'version:\n  1.3\nx: 1\n'],
    ['version:\r\n  1.2\r\nx: 1\r\n', 'version:\r\n  1.3\r\nx: 1\r\n'],
    ['version: # c\n  1.2\nx: 1\n', 'version: # c\n  1.3\nx: 1\n'],
  ])('a value on the next line %j is raised and the layout is kept: %j', (before, after) => {
    expect(raiseConfigVersion(before)).toBe(after);
  });

  it('a byte-order mark before the key is kept', () => {
    expect(raiseConfigVersion('\uFEFFversion: 1.2\nx: 1\n')).toBe('\uFEFFversion: 1.3\nx: 1\n');
  });

  it('an alias value is replaced by the raised number; the anchor elsewhere is not touched', () => {
    expect(raiseConfigVersion('x: &v 1.2\nversion: *v\n')).toBe('x: &v 1.2\nversion: 1.3\n');
  });

  it.each([
    ['version: 1e1\n'],
    ['version: .5\n'],
    ['version: 1.\n'],
    ['version: +1.2\n'],
    ['version: 0x10\n'],
    ['"version": 1.2\n'],
    ['version:\n  1.2\n'],
    ['x: &v 1.2\nversion: *v\n'],
  ])('the raise of %j is a version YAML reads as higher, and nothing else changes', (before) => {
    const after = raiseConfigVersion(before);
    expect(Number(versionOf(after))).toBeGreaterThan(Number(versionOf(before)));
    const withoutVersion = (text: string): Record<string, unknown> => {
      const parsed = { ...(load(text) as Record<string, unknown>) };
      delete parsed.version;
      return parsed;
    };
    expect(withoutVersion(after)).toEqual(withoutVersion(before));
  });
});

describe('task-400 AC 2 — a spelling that cannot be raised in place is refused, never left unchanged (bug-425)', () => {
  it.each([
    ['an anchor used elsewhere', 'version: &v 1.2\nother: *v\n'],
    ['an explicit tag', 'version: !!float 1.2\n'],
    ['a flow mapping', '{version: 1.2, a: 1}\n'],
    ['an indented root', '  version: 1.2\n  a: 1\n'],
    ['an explicit key', '? version\n: 1.2\n'],
    ['a merge key', 'base: &b { version: 1.2 }\n<<: *b\n'],
    ['a value 0.1 does not increase', 'version: 1e16\n'],
  ])('%s: throws a ValidationError on path "version"', (_name, text) => {
    let thrown: unknown;
    try {
      raiseConfigVersion(text);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ValidationError);
    expect(JSON.stringify(thrown)).toContain('version');
  });
});

describe('task-400 AC 3 — a version: line inside a string is never edited (bug-425)', () => {
  it.each([
    [
      'a double-quoted string before the key',
      'description: "a long\nversion: 9 text"\nversion: 1.2\n',
      'description: "a long\nversion: 9 text"\nversion: 1.3\n',
    ],
    [
      'a single-quoted string before the key',
      "description: 'a long\nversion: 9 text'\nversion: 1.2\n",
      "description: 'a long\nversion: 9 text'\nversion: 1.3\n",
    ],
    [
      'a double-quoted string after the key',
      'version: 1.2\ndescription: "a long\nversion: 9 text"\n',
      'version: 1.3\ndescription: "a long\nversion: 9 text"\n',
    ],
  ])('%s: only the real key is raised', (_name, before, after) => {
    expect(raiseConfigVersion(before)).toBe(after);
  });
});
