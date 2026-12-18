/**
 * task-389 (tester, red, after the reject of 2026-12-18) — finding 1: the seven console renderers that print a dry-run
 * plan as indented JSON (`renderStartConsole`, `renderEndConsole`, `renderFinalizeConsole`, `renderAdoptConsole`,
 * `renderRekeyConsole`, `renderCreateConsole`, `renderRemoveConsole`) escape the characters `spec-008` §2 rule 2 names
 * that JSON leaves raw, as `renderSuccess` does: the indented JSON of a command that writes, its dry-run plan included,
 * escapes what JSON escapes in JSON's notation and the rest of rule 2's set as `\u` and four hexadecimal digits.
 *
 * Black-box: each renderer is called through the `src/core` barrel with a dry-run plan holding the raw characters.
 */
import {
  renderAdoptConsole,
  renderCreateConsole,
  renderEndConsole,
  renderFinalizeConsole,
  renderRekeyConsole,
  renderRemoveConsole,
  renderStartConsole,
  type CreateResult,
  type EndResult,
  type FinalizeResult,
  type RemoveResult,
  type StartResult,
} from '../../src/core';

/** The characters JSON.stringify leaves raw: [name, character, the escape rule 2 prints]. */
const RAW_IN_JSON: ReadonlyArray<readonly [string, string, string]> = [
  ['DEL', '\u007f', '\\u007f'],
  ['C1 CSI (U+009B)', '\u009b', '\\u009b'],
  ['U+2028', '\u2028', '\\u2028'],
  ['U+2029', '\u2029', '\\u2029'],
  ['RLO (U+202E)', '\u202e', '\\u202e'],
  ['LRI (U+2066)', '\u2066', '\\u2066'],
];

type Render = (plan: never) => string;

const RENDERERS: ReadonlyArray<readonly [string, Render]> = [
  ['renderStartConsole', (plan) => renderStartConsole(plan as unknown as StartResult)],
  ['renderEndConsole', (plan) => renderEndConsole(plan as unknown as EndResult)],
  ['renderFinalizeConsole', (plan) => renderFinalizeConsole(plan as unknown as FinalizeResult)],
  ['renderAdoptConsole', (plan) => renderAdoptConsole(plan as never)],
  ['renderRekeyConsole', (plan) => renderRekeyConsole(plan as never)],
  ['renderCreateConsole', (plan) => renderCreateConsole(plan as unknown as CreateResult)],
  ['renderRemoveConsole', (plan) => renderRemoveConsole(plan as unknown as RemoveResult)],
];

function planWith(char: string): Record<string, unknown> {
  return { dryRun: true, subject: `wf(plan): add x${char}y`, message: `m${char}m`, paths: [`p${char}q`], diff: `d${char}d` };
}

describe.each(RENDERERS)('task-389 — %s escapes the control characters of a dry-run plan (spec-008 §2 rule 2)', (_name, render) => {
  it.each(RAW_IN_JSON)('%s prints as its \\u escape and never raw, in every string of the plan', (_char, char, escape) => {
    const out = (render as (plan: unknown) => string)(planWith(char));
    expect(out).not.toContain(char);
    expect(out).toContain(`x${escape}y`);
    expect(out).toContain(`m${escape}m`);
    expect(out).toContain(`p${escape}q`);
    expect(out).toContain(`d${escape}d`);
  });

  it('keeps the text indented JSON that parses to the plan, ends with one newline, and keeps JSON\'s own notation for C0', () => {
    const plan = { dryRun: true, subject: 's\u007f\t\n\u001bs', message: 'm\u2028', paths: [], diff: '' };
    const out = (render as (plan: unknown) => string)(plan);
    expect(JSON.parse(out)).toEqual(plan);
    expect(out.endsWith('}\n')).toBe(true);
    expect(out).toContain('s\\u007f\\t\\n\\u001bs');
  });

  it('characterization: a plan with no control character prints the same bytes as JSON.stringify(plan, null, 2)', () => {
    const plan = { dryRun: true, subject: 'wf(plan): add tidy-1-plan', message: 'm', paths: ['a/b'], diff: 'x\ny' };
    expect((render as (plan: unknown) => string)(plan)).toBe(`${JSON.stringify(plan, null, 2)}\n`);
  });
});
