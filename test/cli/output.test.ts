/**
 * Machine-readable output envelope (spec-005-cli-command-contract §2, REQ-INT-05 —
 * task-013-machine-readable-formats). The `--format` infrastructure itself already exists
 * (`src/cli/output.ts`, built in task-006); these are the REQ-INT-05 *fit-criterion* checks: the
 * json/yaml payloads must parse with a standard parser into a single value, and json/yaml/console must
 * all carry the same logical structure. The literal `wingfoil paths` / `wingfoil workflow status`
 * cases in the AC await those commands (task-028+) — the envelope they will inherit is verified here.
 */
import { dump as yamlDump, load as yamlLoad } from 'js-yaml';

import { isValidFormat, renderSuccess } from '../../src/cli/output';

describe('isValidFormat (REQ-INT-05, spec-005 §2)', () => {
  it.each(['console', 'json', 'yaml'])('accepts the supported value %p', (value) => {
    expect(isValidFormat(value)).toBe(true);
  });

  it.each(['xml', 'JSON', 'yml', 'toml', ''])('rejects the unsupported value %p', (value) => {
    expect(isValidFormat(value)).toBe(false);
  });
});

describe('renderSuccess — machine-readable envelope (REQ-INT-05)', () => {
  const VALUE = {
    category: 'sources',
    paths: ['src/cli', 'src/core'],
    nested: { count: 2, flags: [true, false], empty: null },
  };

  it('json output parses via JSON.parse into a single top-level value equal to the input', () => {
    const out = renderSuccess(VALUE, 'json');
    expect(out.endsWith('\n')).toBe(true);
    // A single top-level value on stdout — no banners/progress/colour interleaved (envelope rule).
    expect(out.trimEnd().split('\n')).toHaveLength(1);
    expect(JSON.parse(out)).toEqual(VALUE);
  });

  it('yaml output parses via a standard YAML parser into the same structure as json', () => {
    const yamlOut = renderSuccess(VALUE, 'yaml');
    const jsonOut = renderSuccess(VALUE, 'json');
    expect(yamlLoad(yamlOut)).toEqual(VALUE);
    expect(yamlLoad(yamlOut)).toEqual(JSON.parse(jsonOut));
  });

  // task-370 (characterization; the design gate's ruling D1 (b), `spec-008` §2's `--format` row as amended at
  // `dd9e79a63`): the generic renderer is the registrar's, for the read commands; `renderSuccess`'s console branch is
  // what the commands that write and `init` print, the payload indented by two spaces.
  it('task-370 — console is still the indented JSON the commands that write and init print', () => {
    expect(renderSuccess(VALUE, 'console')).toBe(JSON.stringify(VALUE, null, 2) + '\n');
  });
});

/**
 * task-370 AC 4 (characterization; `spec-008` §2 "The console rendering", last paragraph): `--format json` and
 * `--format yaml` print the same bytes as before the renderer, in process; the spawned form is
 * `test/cli/format-bytes.characterization.test.ts`.
 */
describe('task-370 AC 4 — renderSuccess json and yaml bytes, for values holding every JSON type', () => {
  const VALUES: readonly (readonly [string, unknown])[] = [
    ['an object of every type', { s: 'text', e: '', n: 1.5, neg: -3, big: 1e21, t: true, f: false, z: null, l: [1, 'a', null], o: { deep: { k: [] } }, u: 'caf\u00e9 \u2713' }],
    ['a root array', [{ a: 1 }, 'b', [true]]],
    ['a root string', 'hello'],
    ['a root number', 42],
    ['a root null', null],
    ['an empty object', {}],
    ['a multi-line string', { text: 'one\n\nthree ' }],
  ];

  it.each(VALUES)('%s: json is JSON.stringify plus one newline', (_label, value) => {
    expect(renderSuccess(value, 'json')).toBe(JSON.stringify(value) + '\n');
  });

  it.each(VALUES)('%s: yaml is js-yaml dump', (_label, value) => {
    expect(renderSuccess(value, 'yaml')).toBe(yamlDump(value));
  });
});
