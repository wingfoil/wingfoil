/**
 * task-370 review F2 (security) and F5 (red-first; `spec-008` §2 "The console rendering", rules 2, 4, 6, 9 and 10, and
 * the `--no-color` row, as pending in design addendum 3, 2026-11-28; ruling D-A (A): the bidirectional controls are
 * escaped) — the generic console rendering prints every payload string's control characters as `\u` and four lower-case
 * hexadecimal digits, and a string's final line breaks print no empty line.
 *
 * - Rows 1–29: the red-case table of the task's "design addendum 3", row 8 as its clarification corrects it (a value's
 *   trailing spaces and tabs are not printed, the approver's ruling (ii)); rows 31–41 of the clarification and one mixed
 *   trailing-whitespace case; row 30: rows 1–28 and 31–41 again with `{ color: true }`, the prefix glyphs of rows 12 and
 *   15 wrapped as rule 9 says. Each expected value is checked against the spec text.
 * - End to end: a committed task whose title holds ESC and BEL, through the real compiled CLI's `memory search`.
 *
 * Every control character is written as a JS escape. In an expected value, `\\u001b` is the six printable characters
 * `\u001b`, while `\u001b` is the raw code point.
 */
import { withoutAgentMarkers } from '../agent-markers.cjs';
import { renderGenericConsole } from '../../src/cli/output';
import { removeTempDir } from '../storage/helpers/git-fixture';
import { ME, verbFixture, type MarkFixture } from '../core/helpers/history-mark-fixture';
import { CLI_ENTRY, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

jest.setTimeout(180_000);

const ESC = '\u001b';
const CHECK = '\u2713';
const CROSS = '\u2717';
const WARN = '\u26a0';

const plain = (value: unknown): string => renderGenericConsole(value, { color: false });
const coloured = (value: unknown): string => renderGenericConsole(value, { color: true });

/** Rows 1–28 of the addendum's table: [row, input, expected with colour off]. */
const ROWS: readonly (readonly [string, unknown, string])[] = [
  ['1 SGR in a value', { title: 'a\u001b[31mX' }, 'title: a\\u001b[31mX\n'],
  ['2 OSC with BEL', { t: '\u001b]0;pwn\u0007' }, 't: \\u001b]0;pwn\\u0007\n'],
  ['3 bare BEL', { t: 'ding\u0007' }, 't: ding\\u0007\n'],
  ['4 NUL', { t: 'a\u0000b' }, 't: a\\u0000b\n'],
  ['5 DEL', { t: 'a\u007fb' }, 't: a\\u007fb\n'],
  ['6 C1 CSI', { t: 'a\u009b31mb' }, 't: a\\u009b31mb\n'],
  ['7 tab in a value', { t: 'a\tb' }, 't: a\\u0009b\n'],
  ['8 a trailing tab, removed (clarification)', { t: 'a\t' }, 't: a\n'],
  [
    '9 tab in a table cell, width counted as printed',
    { rows: [{ k: 'a\tb', v: 'x' }, { k: 'c', v: 'y' }] },
    'rows:\n  k         v\n  a\\u0009b  x\n  c         y\n',
  ],
  ['10 a key holding ESC', { 'a\u001bb': 1 }, 'a\\u001bb: 1\n'],
  ['11 a key holding a line break', { 'a\nb': 'x' }, 'a\\u000ab: x\n'],
  ['12 a boolean key', { ok: true, 'n\u0007': false }, `${CHECK} ok\n${CROSS} n\\u0007\n`],
  ['13 a table header holding BEL', { rows: [{ 'h\u0007': 'v' }] }, 'rows:\n  h\\u0007\n  v\n'],
  ['14 a list of scalars', { l: ['a\u0007', 'b'] }, 'l: a\\u0007, b\n'],
  ['15 a finding item', { warnings: ['bad\u001b[2J'] }, `warnings:\n  ${WARN} bad\\u001b[2J\n`],
  ['16 ESC on a later line', { a: 'x\n\u001by' }, 'a:\n  x\n  \\u001by\n'],
  ['17 a lone surrogate', { t: 'a\ud800b' }, 't: a\\ud800b\n'],
  ['18 U+2028 is not a line break', { t: 'a\u2028b' }, 't: a\\u2028b\n'],
  ['19 a bidi override (D-A (A))', { t: 'a\u202eb' }, 't: a\\u202eb\n'],
  ['20 six characters, a backslash, print as is', { t: '\\u001b' }, 't: \\u001b\n'],
  ['21 a trailing line break', { a: 'x\n' }, 'a:\n  x\n'],
  ['22a a trailing CRLF', { a: 'x\r\n' }, 'a:\n  x\n'],
  ['22b two trailing line breaks', { a: 'x\n\n' }, 'a:\n  x\n'],
  ['23 a trailing space before the break', { a: 'x \n' }, 'a:\n  x\n'],
  ['24 only a line break', { a: '\n' }, 'a: ""\n'],
  ['25 the empty string', { a: '' }, 'a: ""\n'],
  ['26 a root string ending in a line break', 'x\n', 'x\n'],
  ['27 a root line break alone', '\n', '""\n'],
  ['28a interior empty line kept', { a: 'x\n\ny' }, 'a:\n  x\n\n  y\n'],
  ['28b interior CR', { a: 'x\ry' }, 'a:\n  x\n  y\n'],
];

/** Rows 31–41 of the clarification of addendum 3: trailing spaces and tabs removed first, then the rest escaped. */
const ROWS_31_41: readonly (readonly [string, unknown, string])[] = [
  ['31 a trailing bell is escaped, not removed', { t: 'a\u0007' }, 't: a\\u0007\n'],
  ['32 a trailing U+2028 is escaped, not removed', { t: 'a\u2028' }, 't: a\\u2028\n'],
  ['33 a trailing NBSP prints as is', { t: 'a\u00a0' }, 't: a\u00a0\n'],
  ['34 a tab before a final bell is escaped', { t: 'a\t\u0007' }, 't: a\\u0009\\u0007\n'],
  ['35 a tab after a bell is removed', { t: 'a\u0007\t' }, 't: a\\u0007\n'],
  [
    '36 a middle cell\'s trailing tab is removed, its column padded as printed',
    { rows: [{ k: 'a\t', v: 'x' }, { k: 'bb', v: 'y' }] },
    'rows:\n  k   v\n  a   x\n  bb  y\n',
  ],
  ['37 list items lose their trailing space and tab', { l: ['a ', 'b\t'] }, 'l: a, b\n'],
  ['38 a final line the removal empties is not printed', { a: 'x\n  ' }, 'a:\n  x\n'],
  ['39 an interior line the removal empties stays empty', { a: 'x\n \ny' }, 'a:\n  x\n\n  y\n'],
  ['40a only spaces print ""', { a: '  ' }, 'a: ""\n'],
  ['40b only a tab, a line break and a space print ""', { a: '\t\n ' }, 'a: ""\n'],
  ['41 a root space prints ""', ' ', '""\n'],
];

/** Mixed trailing spaces and tabs are all removed, not only the last one (rule 10 as clarified). */
const MIXED: readonly (readonly [string, unknown, string])[] = [['mixed trailing spaces and tabs', { t: 'a \t ' }, 't: a\n']];

describe('task-370 F2/F5 — rows 1–28: control characters escaped, no trailing empty line (colour off)', () => {
  it.each(ROWS)('row %s', (_row, input, expected) => {
    expect(plain(input)).toBe(expected);
  });
});

describe('task-370 F2/F5 — rows 31–41 and the mixed case: trailing spaces and tabs removed, then escaped (colour off)', () => {
  it.each([...ROWS_31_41, ...MIXED])('row %s', (_row, input, expected) => {
    expect(plain(input)).toBe(expected);
  });
});

describe('task-370 F2 — row 29: with colour on, the prefixes\' SGR are the only escape sequences', () => {
  it('row 29 colour on: the glyphs coloured, the payload\'s ESC escaped', () => {
    expect(coloured({ ok: true, warnings: ['e\u001b[0m'] })).toBe(
      `${ESC}[32m${CHECK}${ESC}[0m ok\nwarnings:\n  ${ESC}[33m${WARN}${ESC}[0m e\\u001b[0m\n`,
    );
  });
});

/** Rule 9: with colour on, each prefix glyph is wrapped in its SGR and SGR 0; nothing else changes. */
const withColour = (bytes: string): string =>
  bytes
    .split(CHECK).join(`${ESC}[32m${CHECK}${ESC}[0m`)
    .split(CROSS).join(`${ESC}[31m${CROSS}${ESC}[0m`)
    .split(WARN).join(`${ESC}[33m${WARN}${ESC}[0m`);

describe('task-370 F2 — row 30: rows 1–28 and 31–41 with colour on escape the same, only the prefix glyphs change', () => {
  it.each([...ROWS, ...ROWS_31_41])('row %s, colour on', (_row, input, expected) => {
    expect(coloured(input)).toBe(withColour(expected));
  });
});

describe('task-370 F2 — end to end: memory search prints a committed title\'s ESC and BEL escaped', () => {
  const TITLE = 'a\u001b[31mX\u0007';
  const PRINTED = 'a\\u001b[31mX\\u0007';
  let f: MarkFixture;
  beforeAll(() => {
    f = verbFixture();
    f.commit(
      'docs: a task with a hostile title',
      { 'docs/tasks/task-1-hostile.md': '---\nid: task-1-hostile\ntype: task\ntitle: "a\\e[31mX\\a"\nstatus: draft\n---\n\nbody\n' },
      ME,
    );
  });
  afterAll(() => removeTempDir(f.root));

  const run = (args: readonly string[], extra: Record<string, string> = {}): SpawnedRun => {
    const env = withoutAgentMarkers(process.env) as NodeJS.ProcessEnv;
    delete env['NO_COLOR'];
    return spawnCapture('node', [CLI_ENTRY, ...args], { cwd: f.root, env: { ...env, ...extra } });
  };

  it('the printable form is the eighteen characters', () => {
    expect(PRINTED).toHaveLength(18);
  });

  it.each([
    ['--no-color', ['memory', 'search', '--type', 'task', '--no-color'], {}],
    ['NO_COLOR=1', ['memory', 'search', '--type', 'task'], { NO_COLOR: '1' }],
    ['--format console', ['memory', 'search', '--type', 'task', '--format', 'console'], {}],
  ] as const)('%s: exit 0, the title cell escaped, no byte 0x1b or 0x07', (_name, args, extra) => {
    const result = run(args, extra);
    expect(result.status).toBe(0);
    const row = result.stdout.split('\n').find((line) => line.includes('task-1-hostile'));
    expect(row?.split(/ {2,}/).map((cell) => cell.trim())).toContain(PRINTED);
    expect(result.stdout.includes('\u001b')).toBe(false);
    expect(result.stdout.includes('\u0007')).toBe(false);
  });

  it('--format json keeps the raw ESC and BEL, as committed', () => {
    const result = run(['memory', 'search', '--type', 'task', '--format', 'json']);
    expect(result.status).toBe(0);
    const titles: unknown[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node !== null && typeof node === 'object') {
        for (const [key, value] of Object.entries(node)) {
          if (key === 'title') titles.push(value);
          walk(value);
        }
      }
    };
    walk(JSON.parse(result.stdout));
    expect(titles).toEqual([TITLE]);
  });
});
