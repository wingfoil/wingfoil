/**
 * task-208 (`dl-097` §2 (b), warn-only) — `scripts/lint-claims.cjs`, the claim-shape lint over Memory
 * documents: a state-claim phrase with no command in the same paragraph, list item or table row, and an
 * empty-output claim ("printed nothing") with no positive case beside it. It checks the shape of a claim,
 * never its truth (`claim-evidence`; the truth is the reviewer's, `code-review` "Claims are re-run").
 * Warn-only until its false-positive rate is measured over one release: exit 0 with its warnings, 2
 * only when it cannot run.
 *
 * task-377 AC 5 (red-first; `bug-319` item 5, design item 8, D9 (a)): under `--base` the lint reads, in each Memory
 * document the range changed, only the items of the sections opened by a `## Execution Notes` or `## Triage & Execution
 * Notes` heading (their `###` subsections inside; a heading inside a fenced block opens nothing), up to the next heading
 * of level 1 or 2; among them, the items holding an added line are checked (`bug-330`, kept). A changed document with
 * no such section is not read. Files given by name are still read whole (characterization). The usage line says so;
 * its exact words are green's, so the `--base` clause is pinned by what it must name. Expected red: today every item of
 * the changed document is read, so the warnings, `files` and `items` differ.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { lintClaims, lintMarkdown } from '../../scripts/lint-claims.cjs';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { spawnCapture } from './helpers/spawn-cli';

const REPO_ROOT = join(__dirname, '..', '..');
const SCRIPT = join(REPO_ROOT, 'scripts', 'lint-claims.cjs');
const FIXTURES = join(REPO_ROOT, 'test', 'fixtures', 'claim-lint');

const fixtures: string[] = [];
afterAll(() => fixtures.forEach(removeTempDir));

describe('claim lint (dl-097 (b))', () => {
  it('flags a state claim with no command, and an empty-output claim with no positive case, one per item and kind', () => {
    const text = readFileSync(join(FIXTURES, 'flagged.md'), 'utf-8');
    expect(lintMarkdown(text).map((w) => [w.line, w.kind])).toEqual([
      [9, 'state-claim'],
      [10, 'empty-output'],
      [11, 'empty-output'],
      [13, 'state-claim'],
      [18, 'state-claim'],
    ]);
  });

  it('names the phrase it matched', () => {
    const text = readFileSync(join(FIXTURES, 'flagged.md'), 'utf-8');
    expect(lintMarkdown(text)[0]?.message).toMatch(/"unchanged"/);
  });

  it('accepts a claim with its command, an absence with its positive case, and ignores code blocks and comments', () => {
    const text = readFileSync(join(FIXTURES, 'clean.md'), 'utf-8');
    expect(lintMarkdown(text)).toEqual([]);
  });

  it('as a command: exit 0 with GitHub annotations, warn-only', () => {
    const run = spawnCapture('node', [SCRIPT, '--format', 'github', join(FIXTURES, 'flagged.md'), join(FIXTURES, 'clean.md')], { cwd: REPO_ROOT });
    expect(run.status).toBe(0);
    const annotations = run.stdout.split('\n').filter((line) => line.startsWith('::warning '));
    expect(annotations).toHaveLength(5);
    expect(annotations[0]).toMatch(/^::warning file=test\/fixtures\/claim-lint\/flagged\.md,line=9,title=claim-lint::/);
    expect(run.stdout).toMatch(/claim lint: 5 warnings in 1 file \(warn-only\)/);
  });

  it('as a command: the summary tells the files read from the items checked (bug-330, task-317 D3)', () => {
    const run = spawnCapture('node', [SCRIPT, join(FIXTURES, 'flagged.md'), join(FIXTURES, 'clean.md')], { cwd: REPO_ROOT });
    expect(run.status).toBe(0);
    // flagged.md holds 6 items (lines 9, 10, 11, 13, 16, 18), clean.md 4 (lines 9, 10, 12, 13); a file given is read whole.
    expect(run.stdout.trimEnd().split('\n').pop()).toBe(
      'claim lint: 5 warnings in 1 file (warn-only), 2 files read, 10 of 10 items checked',
    );
  });

  it('as a command: exit 2 on a bad option or a missing file', () => {
    expect(spawnCapture('node', [SCRIPT, '--no-such-option'], { cwd: REPO_ROOT }).status).toBe(2);
    expect(spawnCapture('node', [SCRIPT, join(FIXTURES, 'missing.md')], { cwd: REPO_ROOT }).status).toBe(2);
  });

  /** A repository with `files` committed as the base, then `edits` committed on top; returns the root and the base. */
  function range(files: Record<string, string>, edits: Record<string, string>): { root: string; base: string } {
    const root = makeTempGitRepo();
    fixtures.push(root);
    const env = { ...process.env, GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.com' };
    for (const [path, text] of Object.entries(files)) writeFixtureFile(root, path, text);
    git(root, ['add', '-A']);
    execFileSync('git', ['commit', '--quiet', '-m', 'seed'], { cwd: root, env });
    const base = git(root, ['rev-parse', 'HEAD']).trim();
    for (const [path, text] of Object.entries(edits)) writeFixtureFile(root, path, text);
    git(root, ['add', '-A']);
    execFileSync('git', ['commit', '--quiet', '-m', 'edit'], { cwd: root, env });
    return { root, base };
  }

  const MEMORY = 'version: 1\ntypes:\n  task:\n    path: "docs/memory/task/{id}.md"\n  bug:\n    path: "docs/memory/bug/{id}.md"\n';
  const lines = (...text: string[]): string => `${text.join('\n')}\n`;

  it('with --base: lints only the Memory documents the range changed, only their Execution Notes, and only the items with added lines (task-377 AC 5, bug-330)', () => {
    const before = lines('---', 'type: task', '---', '', '## Execution Notes', '', '- Old note: the code is unchanged.');
    const { root, base } = range(
      { '.wingfoil/memory.yaml': MEMORY, 'docs/memory/task/t-1.md': before, 'docs/other.md': '- Outside Memory: unchanged.\n' },
      {
        'docs/memory/task/t-1.md': lines('---', 'type: task', '---', '', '## Execution Notes', '', '- Old note: the code is unchanged.', '- New note: the flag does not exist.'),
        'docs/other.md': '- Outside Memory: unchanged.\n- Still outside: does not exist.\n',
      },
    );
    const report = lintClaims(root, { base });
    expect(report.warnings.map((w) => [w.file, w.line])).toEqual([['docs/memory/task/t-1.md', 8]]);
    // task-317 D3 (bug-330): t-1.md's section holds two items, and only the one holding an added line is checked.
    expect(report).toMatchObject({ files: ['docs/memory/task/t-1.md'], items: { checked: 1, total: 2 } });
    const run = spawnCapture('node', [SCRIPT, '--root', root, '--base', base], { cwd: REPO_ROOT });
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('');
    expect(run.stdout.trimEnd().split('\n').pop()).toBe('claim lint: 1 warning in 1 file (warn-only), 1 file read, 1 of 2 items checked');
  });

  it('task-377 AC 5 — added claims in Description and in Execution Notes (a ### design subsection included), a bug\'s Triage & Execution Notes, a document with no such section, a heading in a fenced block', () => {
    const task = (description: string[], notes: string[], after: string[]): string =>
      lines('---', 'type: task', '---', '', '## Description', '', ...description, '', '## Execution Notes', '', '- Old note: the code is unchanged.', '', '### design (architect)', '', ...notes, '', '## Appendix', '', ...after);
    const bug = (description: string[], triage: string[]): string =>
      lines('---', 'type: bug', '---', '', '## Description', '', ...description, '', '## Triage & Execution Notes', '', ...triage);
    const plain = (items: string[]): string => lines('---', 'type: task', '---', '', '## Description', '', ...items);
    const fenced = (items: string[]): string => lines('---', 'type: task', '---', '', '## Description', '', '```md', '## Execution Notes', '```', '', ...items);
    const { root, base } = range(
      {
        '.wingfoil/memory.yaml': MEMORY,
        'docs/memory/task/t-1.md': task(['- Old description.'], ['- Design note.'], ['- Old appendix.']),
        'docs/memory/bug/b-1.md': bug(['- Old bug text.'], ['- Old triage.']),
        'docs/memory/task/t-2.md': plain(['- Old description.']),
        'docs/memory/task/t-3.md': fenced(['- Old fenced item.']),
      },
      {
        'docs/memory/task/t-1.md': task(
          ['- Old description.', '- New description: the flag does not exist.'],
          ['- Design note.', '- New design note: the flag does not exist.'],
          ['- Old appendix.', '- New appendix: the flag does not exist.'],
        ),
        'docs/memory/bug/b-1.md': bug(['- Old bug text.', '- Seen: the flag does not exist.'], ['- Old triage.', '- Triage: the code is unchanged.']),
        'docs/memory/task/t-2.md': plain(['- Old description.', '- New: the flag does not exist.']),
        'docs/memory/task/t-3.md': fenced(['- Old fenced item.', '- Fenced: the flag does not exist.']),
      },
    );
    const report = lintClaims(root, { base });
    const byPlace = (a: [string, number], b: [string, number]): number => (a[0] === b[0] ? a[1] - b[1] : a[0] < b[0] ? -1 : 1);
    // t-1.md: line 17 is the added item of `### design`; b-1.md: line 13 the added item of its Triage & Execution Notes.
    expect(report.warnings.map((w): [string, number] => [w.file, w.line]).sort(byPlace)).toEqual([
      ['docs/memory/bug/b-1.md', 13],
      ['docs/memory/task/t-1.md', 17],
    ]);
    // t-2.md has no such section and t-3.md only a fenced heading: neither is read. Items: t-1's section 3, b-1's 2.
    expect([...report.files].sort()).toEqual(['docs/memory/bug/b-1.md', 'docs/memory/task/t-1.md']);
    expect(report).toMatchObject({ items: { checked: 2, total: 5 } });
    const run = spawnCapture('node', [SCRIPT, '--root', root, '--base', base], { cwd: REPO_ROOT });
    expect(run.status).toBe(0);
    expect(run.stdout.trimEnd().split('\n').pop()).toBe('claim lint: 2 warnings in 2 files (warn-only), 2 files read, 2 of 5 items checked');
  });

  it('task-377 AC 5 — a range whose only changed Memory document has no Execution Notes section reads no file', () => {
    const { root, base } = range(
      { '.wingfoil/memory.yaml': MEMORY, 'docs/memory/task/t-1.md': '---\ntype: task\n---\n\n- Old note: the code is unchanged.\n' },
      { 'docs/memory/task/t-1.md': '---\ntype: task\n---\n\n- Old note: the code is unchanged.\n- New note: the flag does not exist.\n' },
    );
    const report = lintClaims(root, { base });
    expect(report.warnings).toEqual([]);
    expect(report).toMatchObject({ files: [], items: { checked: 0, total: 0 } });
    const run = spawnCapture('node', [SCRIPT, '--root', root, '--base', base], { cwd: REPO_ROOT });
    expect(run.status).toBe(0);
    expect(run.stdout.trimEnd().split('\n').pop()).toBe('claim lint: 0 warnings in 0 files (warn-only), 0 files read, 0 of 0 items checked');
  });

  describe('with no --base and no file (bug-330, task-317)', () => {
    // task-377 AC 5: the `--base` clause names the Execution Notes sections it now reads; its exact wording is green's,
    // so the line is pinned by its fixed head and tail and by what the clause must name.
    const HEAD = 'claim lint: no --base and no file given, so nothing was read. Usage: node scripts/lint-claims.cjs [--root <dir>] [--base <rev>] [--format text|github] [<file>\u2026]; --base <rev> reads ';
    const TAIL = ', <file>\u2026 reads those files whole.\n';
    const expectUsage = (stderr: string): void => {
      expect(stderr.split('\n')).toHaveLength(2);
      expect(stderr.startsWith(HEAD)).toBe(true);
      expect(stderr.endsWith(TAIL)).toBe(true);
      const clause = stderr.slice(HEAD.length, stderr.length - TAIL.length);
      expect(clause).toContain('<rev>...HEAD');
      expect(clause).toContain('Execution Notes');
      expect(clause).toContain('added line');
    };

    it('prints one usage line on stderr naming what it would read, and keeps exit 0', () => {
      const run = spawnCapture('node', [SCRIPT], { cwd: REPO_ROOT });
      expect(run.status).toBe(0);
      expectUsage(run.stderr);
      expect(run.stdout).toBe('claim lint: 0 warnings in 0 files (warn-only), 0 files read, 0 of 0 items checked\n');
    });

    it('prints the same line with --format github', () => {
      const run = spawnCapture('node', [SCRIPT, '--format', 'github'], { cwd: REPO_ROOT });
      expect(run.status).toBe(0);
      expectUsage(run.stderr);
    });

    it('prints the same line with --root alone', () => {
      const run = spawnCapture('node', [SCRIPT, '--root', REPO_ROOT], { cwd: REPO_ROOT });
      expect(run.status).toBe(0);
      expectUsage(run.stderr);
    });

    it('prints nothing on stderr when a file is given', () => {
      const run = spawnCapture('node', [SCRIPT, join(FIXTURES, 'flagged.md')], { cwd: REPO_ROOT });
      expect(run.status).toBe(0);
      expect(run.stderr).toBe('');
      expect(run.stdout).toMatch(/claim lint: 5 warnings in 1 file \(warn-only\)/);
    });
  });
});
