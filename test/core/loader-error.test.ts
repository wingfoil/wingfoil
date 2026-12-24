/**
 * task-404 AC 7 (`bug-575`; design gate ruling D4 (a)) — one function maps the loader's failures to a `CoreError`: it
 * lives in the leaf module `src/core/loader-error.ts`, `src/core` exports the same function, and no other file of `src`
 * holds the two forms of the mapping (`message: error.message, details: { issues: error.issues }` and its `diagnostics`
 * form). Structural and black-box: the module's export and a search of the sources, no implementation read.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import * as core from '../../src/core';
import * as leaf from '../../src/core/loader-error';

const SRC = join(__dirname, '..', '..', 'src');
const LEAF = join('core', 'loader-error.ts');

const ISSUES_FORM = /message:\s*error\.message,\s*details:\s*\{\s*issues:\s*error\.issues\s*\}/;
const DIAGNOSTICS_FORM = /message:\s*error\.message,\s*details:\s*\{\s*diagnostics:\s*error\.diagnostics/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []))
    .sort();
}

describe('task-404 AC 7 — one mapping of the loader’s failures to a CoreError (bug-575)', () => {
  it('src/core/loader-error.ts exports coreErrorOf, and src/core exports the same function', () => {
    expect(typeof leaf.coreErrorOf).toBe('function');
    expect(core.coreErrorOf).toBe(leaf.coreErrorOf);
  });

  it('only that file holds the issues form of the mapping', () => {
    const holders = sources(SRC)
      .filter((file) => ISSUES_FORM.test(readFileSync(file, 'utf-8')))
      .map((file) => relative(SRC, file));
    expect(holders).toEqual([LEAF]);
  });

  it('only that file holds the diagnostics form of the mapping', () => {
    const holders = sources(SRC)
      .filter((file) => DIAGNOSTICS_FORM.test(readFileSync(file, 'utf-8')))
      .map((file) => relative(SRC, file));
    expect(holders).toEqual([LEAF]);
  });
});
