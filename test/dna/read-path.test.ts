/**
 * task-382 — developer unit tests of the helpers green added (not acceptance tests: those are the tester's red files).
 *
 * - `readDnaPath` (`src/dna/path.ts`): the one read `dna show <path>` and `wingfoil://dna/{section}` make, walked
 *   through the document as read (`spec-008` §9 "Reading a path"). Every refusal kind, the alias, the schema's
 *   collection / list-of-values decision and the undeclared-array fallback, in-process so coverage sees them.
 * - `parseDnaPath` (`src/dna/set.ts`): `splitDnaPath`'s parser with the quoted flags.
 * - `dnaShow` through the real `CORE_MODULES` operation: the refusal codes (`NOT_FOUND` / `VALIDATION`, both exit 1).
 * - `applyDnaEditInText`'s `set-scalar` of a list over a flow list (`bug-544`), in-process.
 *
 * Deterministic (REQ-SYS-07): fixed literals, no wall-clock, no randomness.
 */
import { z } from 'zod';

import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import { applyDnaEditInText } from '../../src/dna/edit';
import { readDnaPath } from '../../src/dna/path';
import { parseDnaPath, quoteDnaSegment, splitDnaPath, DNA_KEY_ALIASES } from '../../src/dna/set';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const DOC = {
  version: 1,
  project: { name: 'P', methodology: 'Scrum' },
  stacks: {
    technologies: [
      { name: 'Node.js', category: 'runtime', version: '22.14+' },
      { name: '0', category: 'probe' },
    ],
  },
  paths: { sources: ['src/'] },
  custom: { list: ['a', 'b'], entries: [{ name: 'x', v: 1 }], empty: [], twice: [{ name: 'd' }, { name: 'd' }] },
};

describe('parseDnaPath — splitDnaPath with the quoted flags (task-382)', () => {
  it('characterization: flags each quoted segment, and splitDnaPath keeps its own result shape', () => {
    expect(parseDnaPath('stacks.technologies."0".category')).toEqual({
      ok: true,
      segments: ['stacks', 'technologies', '0', 'category'],
      quoted: [false, false, true, false],
    });
    expect(splitDnaPath('stacks.technologies."0".category')).toEqual({ ok: true, segments: ['stacks', 'technologies', '0', 'category'] });
    expect(parseDnaPath('a..b')).toEqual({ ok: false, message: "invalid key path: 'a..b'" });
  });

  it('characterization: quoteDnaSegment quotes a name of digits alone, and it re-parses to that quoted name', () => {
    expect(quoteDnaSegment('0')).toBe('"0"');
    expect(quoteDnaSegment('a0')).toBe('a0');
    expect(parseDnaPath(quoteDnaSegment('42'))).toEqual({ ok: true, segments: ['42'], quoted: [true] });
  });
});

describe('readDnaPath — the one document read (task-382, bug-111)', () => {
  it('characterization: reads a nested scalar, the entry named by the quoted all-digit "0", a collection, a section and a top-level scalar', () => {
    expect(readDnaPath(DOC, 'stacks.technologies."Node.js".version')).toEqual({ ok: true, value: '22.14+' });
    expect(readDnaPath(DOC, 'stacks.technologies."0"')).toEqual({ ok: true, value: { name: '0', category: 'probe' } });
    expect(readDnaPath(DOC, 'stacks.technologies')).toEqual({ ok: true, value: DOC.stacks.technologies });
    expect(readDnaPath(DOC, 'project')).toEqual({ ok: true, value: DOC.project });
    expect(readDnaPath(DOC, 'version')).toEqual({ ok: true, value: 1 });
  });

  it('characterization: applies a first-segment alias only when one is passed, and names the path as given', () => {
    expect(readDnaPath(DOC, 'tech_stack.technologies."0".category', DNA_KEY_ALIASES)).toEqual({ ok: true, value: 'probe' });
    expect(readDnaPath(DOC, 'tech_stack')).toEqual({ ok: false, reason: 'absent', message: "no DNA key named 'tech_stack'" });
  });

  it('characterization: refuses: absent key, absent entry, below a value, below a list of values, malformed, bare index', () => {
    const absent = (path: string) => ({ ok: false, reason: 'absent', message: `no DNA key named '${path}'` });
    expect(readDnaPath(DOC, 'project.license')).toEqual(absent('project.license'));
    expect(readDnaPath(DOC, 'stacks.technologies.Nope')).toEqual(absent('stacks.technologies.Nope'));
    expect(readDnaPath(DOC, 'project.methodology.x')).toEqual(absent('project.methodology.x'));
    expect(readDnaPath(DOC, 'paths.sources.0')).toEqual(absent('paths.sources.0'));
    expect(readDnaPath(DOC, 'constructor')).toEqual(absent('constructor'));
    expect(readDnaPath(DOC, 'stacks."technologies')).toEqual({
      ok: false,
      reason: 'malformed',
      message: 'invalid key path: \'stacks."technologies\': unterminated quote — a segment that opens with " must close with "',
    });
    expect(readDnaPath(DOC, 'stacks.technologies.0')).toEqual({
      ok: false,
      reason: 'index',
      message: "unknown DNA field 'stacks.technologies.0': entries of 'stacks.technologies' are addressed by name, not by index",
    });
  });

  it('characterization: decides an undeclared array by its data: mappings are a collection, values are not, an empty one is a collection', () => {
    expect(readDnaPath(DOC, 'custom.entries.x.v')).toEqual({ ok: true, value: 1 });
    expect(readDnaPath(DOC, 'custom.list.a')).toEqual({ ok: false, reason: 'absent', message: "no DNA key named 'custom.list.a'" });
    expect(readDnaPath(DOC, 'custom.empty.0')).toMatchObject({ ok: false, reason: 'index' });
    expect(readDnaPath(DOC, 'custom.twice.d')).toEqual({
      ok: false,
      reason: 'ambiguous',
      message: "'custom.twice' carries 2 entries named 'd' — the name is ambiguous (path 'custom.twice.d')",
    });
  });

  it('characterization: takes the schema it is handed: a declared list of objects is a collection even when empty', () => {
    const schema = z.object({ items: z.array(z.object({ name: z.string() })), tags: z.array(z.string()) });
    expect(readDnaPath({ items: [], tags: [] }, 'items.1', {}, schema)).toMatchObject({ ok: false, reason: 'index' });
    expect(readDnaPath({ items: [], tags: [] }, 'tags.1', {}, schema)).toMatchObject({ ok: false, reason: 'absent' });
  });
});

describe('CORE_MODULES dna.dnaShow — refusal codes (task-382)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(
      repo,
      '.wingfoil/dna.yaml',
      'version: 1\nproject:\n  name: P\nmodules: []\nstacks:\n  technologies: []\nteam:\n  members: []\n  roles: []\npaths: {}\n',
    );
  });

  afterEach(() => removeTempDir(repo));

  function dnaShow(): CoreFn<unknown, unknown> {
    return CORE_MODULES.find((module) => module.name === 'dna')!.operations.dnaShow!.fn;
  }

  it('characterization: a path that reaches nothing is NOT_FOUND, a malformed path and a bare index are VALIDATION, all exit 1', async () => {
    const absent = await dnaShow()({ root: repo, positional: 'project.license' });
    const malformed = await dnaShow()({ root: repo, positional: 'a..b' });
    const index = await dnaShow()({ root: repo, positional: 'stacks.technologies.0' });
    expect([absent, malformed, index].map((result) => (result.ok ? 'ok' : result.error.code))).toEqual(['NOT_FOUND', 'VALIDATION', 'VALIDATION']);
    expect([absent, malformed, index].map(exitCodeForResult)).toEqual([1, 1, 1]);
    expect(await dnaShow()({ root: repo, positional: 'project.name' })).toMatchObject({ ok: true, value: 'P' });
  });
});

describe('applyDnaEditInText set-scalar — a list over a flow list keeps its bracket spacing (bug-544)', () => {
  const run = (line: string, value: unknown): string | undefined => {
    const text = `a:\n  tags: ${line} # note\n`;
    return applyDnaEditInText(text, { kind: 'set-scalar', path: [{ key: 'a' }, { key: 'tags' }], value }, { a: { tags: value } });
  };

  it('characterization: [ a ] and [ ] stay spaced, [a] and [] stay tight, an empty list is []', () => {
    expect([run('[ x ]', ['p', 'q']), run('[ ]', ['p']), run('[x]', ['p', 'q']), run('[]', ['p']), run('[ x ]', [])]).toEqual([
      'a:\n  tags: [ p, q ] # note\n',
      'a:\n  tags: [ p ] # note\n',
      'a:\n  tags: [p, q] # note\n',
      'a:\n  tags: [p] # note\n',
      'a:\n  tags: []    # note\n', // the comment keeps its column (task-312's rule)
    ]);
  });

  it('characterization: a list over a plain scalar is written in js-yaml\'s form', () => {
    expect(run('x', ['p', 'q'])).toBe('a:\n  tags: [p, q] # note\n');
  });
});
