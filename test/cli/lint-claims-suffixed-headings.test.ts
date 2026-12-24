/**
 * task-398 AC 5 (red-first; `bug-563`, `git-conventions` §9) — under `--base`, `scripts/lint-claims.cjs` reads a level-2
 * heading as a notes section when its text is `Execution Notes` or `Triage & Execution Notes`, alone or followed by
 * blanks and then ` — …` or ` (…)`: `## Execution Notes — review pass (…)`, `## Execution Notes (close-out, …)`.
 * Not read, as before: `## Execution Notes archive`, `## Execution Notes—x` (no blank before the dash).
 *
 * Expected red: today only the exact headings open a section, so a claim added under a suffixed one is not warned.
 * The two "not read" cases are characterization (they pass on first run).
 */
import { execFileSync } from 'node:child_process';

import { lintClaims } from '../../scripts/lint-claims.cjs';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const fixtures: string[] = [];
afterAll(() => fixtures.forEach(removeTempDir));

const MEMORY = 'version: 1\ntypes:\n  task:\n    path: "docs/memory/task/{id}.md"\n  bug:\n    path: "docs/memory/bug/{id}.md"\n';
const lines = (...text: string[]): string => `${text.join('\n')}\n`;
const CLAIM = '- New: the flag does not exist.';

/** A repository whose base holds one task per heading with an old item, and whose head adds {@link CLAIM} under it. */
function warnedFiles(headings: readonly string[], type = 'task'): string[] {
  const root = makeTempGitRepo();
  fixtures.push(root);
  const env = { ...process.env, GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'a@example.com' };
  const doc = (heading: string, added: boolean): string => lines('---', `type: ${type}`, '---', '', `## ${heading}`, '', '- Old item.', ...(added ? [CLAIM] : []));
  const path = (index: number): string => `docs/memory/${type}/t-${index}.md`;
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY);
  headings.forEach((heading, index) => writeFixtureFile(root, path(index), doc(heading, false)));
  git(root, ['add', '-A']);
  execFileSync('git', ['commit', '--quiet', '-m', 'seed'], { cwd: root, env });
  const base = git(root, ['rev-parse', 'HEAD']).trim();
  headings.forEach((heading, index) => writeFixtureFile(root, path(index), doc(heading, true)));
  git(root, ['add', '-A']);
  execFileSync('git', ['commit', '--quiet', '-m', 'edit'], { cwd: root, env });
  return lintClaims(root, { base }).warnings.map((warning: { file: string }) => warning.file);
}

describe('task-398 AC 5 — a notes heading with a suffix is read as that notes section under --base (bug-563)', () => {
  it.each([
    'Execution Notes — review pass (task-398, 2026-12-21)',
    'Execution Notes (close-out, 2026-12-21)',
    'Execution Notes — review pass',
    'Execution Notes  (two blanks)',
  ])('red-first: "## %s" opens a notes section', (heading) => {
    expect(warnedFiles([heading])).toEqual(['docs/memory/task/t-0.md']);
  });

  it('red-first: "## Triage & Execution Notes — pass 2" and "(…)" open one in a bug', () => {
    expect(warnedFiles(['Triage & Execution Notes — pass 2', 'Triage & Execution Notes (closed)'], 'bug')).toEqual(['docs/memory/bug/t-0.md', 'docs/memory/bug/t-1.md']);
  });

  it('characterization: the exact headings still open one', () => {
    expect(warnedFiles(['Execution Notes'])).toEqual(['docs/memory/task/t-0.md']);
    expect(warnedFiles(['Triage & Execution Notes'], 'bug')).toEqual(['docs/memory/bug/t-0.md']);
  });

  it.each(['Execution Notes archive', 'Execution Notes—x', 'Execution Notes: x', 'Notes — review pass'])('characterization: "## %s" opens none', (heading) => {
    expect(warnedFiles([heading])).toEqual([]);
  });
});
