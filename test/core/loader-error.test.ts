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
import * as loaders from '../../src/core/loaders';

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

/**
 * task-400, the reject 2026-12-26 (point 1; the reject 807afb721 asked that `coreErrorOf` stay the one mapping of a
 * loader's failures) — the two file-system failures of the loaders, the unreadable file (`IO`) and the missing one
 * (`NOT_FOUND`), are mapped to a `CoreError` by `coreErrorOf` and by no other file of `src`. A mapping is an
 * `instanceof` test of either error whose branch builds a `CoreError` code (`IO`, `NOT_FOUND`); a test that reads the
 * absent file as no data (`return undefined`, `return null`) is not one and stays out of the case.
 */
const FILE_ERROR_MAPPING = /instanceof\s+ConfigFile(?:Unreadable|Missing)Error\s*\)[^\n]*\n?[^\n]*code:\s*['"](?:IO|NOT_FOUND)['"]/;

describe('task-400 — the file-system failures of the loaders are mapped by coreErrorOf alone', () => {
  it('coreErrorOf maps an unreadable configuration file to IO with its message', () => {
    const error = new loaders.ConfigFileUnreadableError('.wingfoil/dna.yaml', 'EACCES');
    expect(leaf.coreErrorOf(error)).toEqual({ code: 'IO', message: error.message });
  });

  it('coreErrorOf maps a missing configuration file to NOT_FOUND with its message', () => {
    const error = new loaders.ConfigFileMissingError('.wingfoil/dna.yaml');
    expect(leaf.coreErrorOf(error)).toEqual({ code: 'NOT_FOUND', message: error.message });
  });

  it('no file of src but core/loader-error.ts maps either error to a CoreError', () => {
    const holders = sources(SRC)
      .filter((file) => FILE_ERROR_MAPPING.test(readFileSync(file, 'utf-8')))
      .map((file) => relative(SRC, file));
    expect(holders).toEqual([LEAF]);
  });
});
