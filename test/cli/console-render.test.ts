/**
 * task-370 AC 1 and AC 2 (red-first; `dl-043` (a); `spec-008` §2 "The console rendering", its ten rules, and the
 * `--no-color` row, as amended at the design gate, `dd9e79a63`; design rulings D3, D4, D5, D6 at `53c38de37`) — the one
 * generic console renderer, in process, on hand-built values.
 *
 * - AC 1: rules 1 to 7 and 10 through `renderGenericConsole(value, { color: false })`, one case per rule; then the
 *   design's three worked examples, whose payloads are the `--format json` stdout of real runs on
 *   `test/cli/fixtures/wingfoil-root/` (`node test/cli/fixtures/cli-harness.cjs $(pwd)/dist
 *   $(pwd)/test/cli/fixtures/wingfoil-root <paths | dna show | directives list> --format json`, at red's head).
 * - AC 2: rule 8 (the `⚠ ` prefix under each of the five finding keys, the table header two spaces in its place),
 *   rule 9 (the three colours, nothing else escaped, and the same bytes without the escapes when colour is off), and
 *   `consoleColorEnabled`'s truth table (`--no-color`, `NO_COLOR`, the terminal test).
 *
 * The glyphs are written as escapes: `✓` (`✓`), `✗` (`✗`), `⚠` (`⚠`), the code points `spec-008` §2
 * prints. Expected red: `renderGenericConsole` and `consoleColorEnabled` are not exported by `src/cli/output.ts`
 * (`tsc` TS2305; jest, under `isolatedModules`, `TypeError: … is not a function`).
 */
import { consoleColorEnabled, renderGenericConsole } from '../../src/cli/output';

const CHECK = '✓';
const CROSS = '✗';
const WARN = '⚠';
const ESC = '\u001b';

const plain = (value: unknown): string => renderGenericConsole(value, { color: false });
const lines = (...all: readonly string[]): string => all.join('\n') + '\n';

describe('task-370 AC 1 — rule 1: keys in the payload\'s own order, nothing left out', () => {
  it('prints the keys of an unsorted object in their own order', () => {
    expect(plain({ zeta: 1, alpha: 2, mid: 3 })).toBe(lines('zeta: 1', 'alpha: 2', 'mid: 3'));
  });
});

describe('task-370 AC 1 — rule 2: scalars', () => {
  it('a string as is, a number as json prints it, null as (none), the empty string as ""', () => {
    expect(plain({ s: 'text', f: 1.1, n: -3, big: 1e21, z: null, e: '' })).toBe(
      lines('s: text', 'f: 1.1', 'n: -3', 'big: 1e+21', 'z: (none)', 'e: ""'),
    );
  });
});

describe('task-370 AC 1 — rule 3: booleans are prefixes', () => {
  it('a true key prints as `✓ <key>`, a false one as `✗ <key>`', () => {
    expect(plain({ ready: true, blocked: false })).toBe(lines(`${CHECK} ready`, `${CROSS} blocked`));
  });
});

describe('task-370 AC 1 — rule 4: objects', () => {
  it('a nested object prints as `<key>:` with its content two more spaces in', () => {
    expect(plain({ a: { b: { c: 1 }, d: 'x' } })).toBe(lines('a:', '  b:', '    c: 1', '  d: x'));
  });

  it('an empty object and an empty array print as `<key>: (none)`', () => {
    expect(plain({ o: {}, l: [] })).toBe(lines('o: (none)', 'l: (none)'));
  });

  it('a string holding a line break prints under `<key>:`, one line per line, an empty line left empty', () => {
    expect(plain({ text: 'one\n\nthree', after: 1 })).toBe(lines('text:', '  one', '', '  three', 'after: 1'));
  });
});

describe('task-370 AC 1 — rule 5: a list of scalars on its key\'s line', () => {
  it('joins the items with `, `, each rendered as rules 2 and 3 render it', () => {
    expect(plain({ tags: ['a', 'b', 'c'] })).toBe(lines('tags: a, b, c'));
    expect(plain({ mixed: ['x', 2, true, false, null, ''] })).toBe(lines(`mixed: x, 2, ${CHECK}, ${CROSS}, (none), ""`));
  });
});

describe('task-370 AC 1 — rule 6: a list of flat records is a table', () => {
  it('header in first-seen key order, columns padded to the widest cell and two spaces apart, the last unpadded', () => {
    const value = {
      items: [
        { name: 'core', path: 'src/core' },
        { name: 'validation', path: 'src/validation', tags: ['a', 'b'] },
        { name: 'x', tags: [], ok: true },
      ],
    };
    expect(plain(value)).toBe(
      lines(
        'items:',
        '  name        path            tags    ok',
        '  core        src/core',
        '  validation  src/validation  a, b',
        `  x                           (none)  ${CHECK}`,
      ),
    );
  });

  it('a null cell is (none), an empty-string cell "", a false cell ✗', () => {
    expect(plain({ rows: [{ a: null, b: '', c: false }] })).toBe(lines('rows:', '  a       b   c', `  (none)  ""  ${CROSS}`));
  });

  it('pads by code points, not UTF-16 units', () => {
    expect(plain({ rows: [{ id: '\u{1D4B3}', n: 1 }, { id: 'long', n: 2 }] })).toBe(lines('rows:', '  id    n', '  \u{1D4B3}     1', '  long  2'));
  });
});

describe('task-370 AC 1 — rule 7: any other array prints one `- ` block per item', () => {
  it('an item holding an object is a block, its first line after `- `, the others after two spaces', () => {
    expect(plain({ entries: [{ path: 'a.md', meta: { id: 'a' } }, { path: 'b.md', meta: { id: 'b' } }] })).toBe(
      lines('entries:', '  - path: a.md', '    meta:', '      id: a', '  - path: b.md', '    meta:', '      id: b'),
    );
  });

  it('a record holding a line break is not flat: it prints as a block', () => {
    expect(plain({ items: [{ a: 1, b: 'x\ny' }] })).toBe(lines('items:', '  - a: 1', '    b:', '      x', '      y'));
  });
});

describe('task-370 AC 1 — rule 10: the root, the final newline, no trailing whitespace', () => {
  it('a root list of scalars, a root table and a root list of blocks print at the left margin', () => {
    expect(plain(['a', 'b'])).toBe(lines('a, b'));
    expect(plain([{ a: 1, b: 2 }])).toBe(lines('a  b', '1  2'));
    expect(plain([{ a: { b: 1 } }])).toBe(lines('- a:', '    b: 1'));
  });

  it('a root scalar prints alone, as rule 2 renders it', () => {
    expect(plain('hello')).toBe('hello\n');
    expect(plain(42)).toBe('42\n');
    expect(plain(null)).toBe('(none)\n');
  });

  it('ends with exactly one newline, and no line ends with a space or a tab', () => {
    const out = plain({ a: 'x  ', b: 'l1 \nl2\t', rows: [{ k: 'v', last: 'w ' }] });
    expect(out).toBe(lines('a: x', 'b:', '  l1', '  l2', 'rows:', '  k  last', '  v  w'));
    expect(out.endsWith('\n') && !out.endsWith('\n\n')).toBe(true);
    expect(out.split('\n').filter((line) => /[ \t]$/.test(line))).toEqual([]);
  });
});

describe('task-370 AC 1 — the design\'s worked examples, on payloads copied from real `--format json` runs', () => {
  it('paths', () => {
    expect(plain({ sources: ['src/'] })).toBe('sources: src/\n');
  });

  it('dna show', () => {
    const json =
      '{"version":1.1,"modules":[{"name":"core","path":"src/core"}],"stacks":{"technologies":[{"name":"TypeScript","category":"language"}]},"team":{"members":[{"name":"Test User","roles":["developer"]}],"roles":[{"name":"developer"}]},"paths":{"sources":["src/"]}}';
    expect(plain(JSON.parse(json))).toBe(
      lines(
        'version: 1.1',
        'modules:',
        '  name  path',
        '  core  src/core',
        'stacks:',
        '  technologies:',
        '    name        category',
        '    TypeScript  language',
        'team:',
        '  members:',
        '    name       roles',
        '    Test User  developer',
        '  roles:',
        '    name',
        '    developer',
        'paths:',
        '  sources: src/',
      ),
    );
  });

  it('directives list', () => {
    const json =
      '{"entries":[{"path":"directives/custom/sample.md","frontmatter":{"id":"sample","name":"Sample","type":"directive","kind":"custom","title":"Sample","tags":["custom"],"ref":[]},"roles":[],"global":false,"assignment":"unassigned"}],"warnings":[]}';
    expect(plain(JSON.parse(json))).toBe(
      lines(
        'entries:',
        '  - path: directives/custom/sample.md',
        '    frontmatter:',
        '      id: sample',
        '      name: Sample',
        '      type: directive',
        '      kind: custom',
        '      title: Sample',
        '      tags: custom',
        '      ref: (none)',
        '    roles: (none)',
        `    ${CROSS} global`,
        '    assignment: unassigned',
        'warnings: (none)',
      ),
    );
  });
});

describe('task-370 AC 2 — rule 8: each item under a finding key starts with `⚠ `', () => {
  const FINDING_KEYS = ['diagnostics', 'issues', 'unreadable', 'unverified', 'warnings'] as const;

  it.each(FINDING_KEYS.map((key) => [key]))('a scalar under `%s` prints on a line of its own, after `⚠ `', (key) => {
    expect(plain({ [key]: ['one', 'two'] })).toBe(lines(`${key}:`, `  ${WARN} one`, `  ${WARN} two`));
  });

  it.each(FINDING_KEYS.map((key) => [key]))('a table row under `%s` starts with `⚠ `, its header two spaces in the prefix\'s place', (key) => {
    expect(plain({ [key]: [{ code: 'W_X', message: 'm' }, { code: 'W_LONGER', message: 'n' }] })).toBe(
      lines(`${key}:`, '    code      message', `  ${WARN} W_X       m`, `  ${WARN} W_LONGER  n`),
    );
  });

  // The block form: `spec-008` §2 rule 8 puts `⚠ ` before the block's first line; whether rule 7's `- ` stays between
  // them, and how the block's other lines are indented, the rule does not say (an ambiguity reported at red), so only
  // the first line is pinned here, and both readings of it are accepted.
  it.each(FINDING_KEYS.map((key) => [key]))('a block under `%s` starts with `⚠ `', (key) => {
    const out = plain({ [key]: [{ path: 'a.md', detail: { line: 3 } }] }).split('\n');
    expect(out[0]).toBe(`${key}:`);
    expect(out[1]).toMatch(new RegExp(`^  ${WARN} (- )?path: a\\.md$`));
  });

  it('a key outside the closed list gets no prefix, and an empty finding list is (none)', () => {
    expect(plain({ notes: ['one'], warnings: [] })).toBe(lines('notes: one', 'warnings: (none)'));
  });
});

describe('task-370 AC 2 — rule 9: colour on the three glyphs only', () => {
  const VALUE = { ok: true, bad: false, warnings: ['w'], rows: [{ a: true, b: 'x' }] };

  it('with colour on, ✓ is green, ✗ red and ⚠ yellow, each followed by SGR 0', () => {
    expect(renderGenericConsole(VALUE, { color: true })).toBe(
      lines(
        `${ESC}[32m${CHECK}${ESC}[0m ok`,
        `${ESC}[31m${CROSS}${ESC}[0m bad`,
        'warnings:',
        `  ${ESC}[33m${WARN}${ESC}[0m w`,
        'rows:',
        '  a  b',
        `  ${ESC}[32m${CHECK}${ESC}[0m  x`,
      ),
    );
  });

  it('with colour off, the same bytes with every escape sequence removed', () => {
    const coloured = renderGenericConsole(VALUE, { color: true });
    // eslint-disable-next-line no-control-regex
    expect(plain(VALUE)).toBe(coloured.replace(/\u001b\[[0-9;]*m/g, ''));
    expect(plain(VALUE)).not.toContain(ESC);
  });

  it('nothing but a glyph is coloured: two escapes per glyph', () => {
    const coloured = renderGenericConsole(VALUE, { color: true });
    const glyphs = [...coloured].filter((c) => c === CHECK || c === CROSS || c === WARN).length;
    expect(glyphs).toBe(4);
    expect(coloured.split(ESC).length - 1).toBe(2 * glyphs);
  });
});

describe('task-370 AC 2 — consoleColorEnabled: --no-color, NO_COLOR and the terminal test (spec-008 §2, §3)', () => {
  it.each([
    ['--no-color passed', { color: false, env: {}, isTTY: true }, false],
    ['NO_COLOR non-empty', { color: true, env: { NO_COLOR: '1' }, isTTY: true }, false],
    ['stdout not a terminal', { color: true, env: {}, isTTY: false }, false],
    ['stdout of unknown kind', { color: true, env: {}, isTTY: undefined }, false],
    ['NO_COLOR empty, on a terminal', { color: true, env: { NO_COLOR: '' }, isTTY: true }, true],
    ['nothing turns it off, on a terminal', { color: true, env: {}, isTTY: true }, true],
    ['--no-color and NO_COLOR, on a terminal', { color: false, env: { NO_COLOR: '1' }, isTTY: true }, false],
  ] as const)('%s → %s', (_label, input, expected) => {
    expect(consoleColorEnabled(input)).toBe(expected);
  });
});
