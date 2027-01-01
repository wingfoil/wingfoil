/**
 * task-421 AC 3 (red-first, `dl-126` Q1 (C), the design gate's ruling of 2027-01-01 point 1) — Q16 counts the words
 * of a Memory document outside its HTML comments. Markdown is not parsed: every `<!--` up to the next `-->`, over one
 * line or several, code included, is a comment and is replaced by a space before the words are counted; a `<!--` with
 * no `-->` after it is text. `comment_line_ratio` does not change.
 *
 * Black-box: each case measures a throwaway repository holding one task document and compares the median of the
 * `task` type with the median of a document whose body is the same text written without the comment, so the count
 * of the frontmatter and of the scaffolding cancels out. No clock, no network, the toolchain half skipped.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { measureRelease } from '../../scripts/release-health/measure.cjs';
import type { MetricEntry, Report } from '../../scripts/release-health/measure.cjs';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const REPO_ROOT = join(__dirname, '..', '..');
jest.setTimeout(60_000);

const MEMORY_YAML = `version: 1
types:
  release:
    path: "docs/memory/release/{id}.md"
    states:
      sequence: [draft, planning, in-development, releasing, released]
  task:
    path: "docs/memory/task/{id}.md"
    states:
      sequence: [draft, pending, backlog, in-progress, in-review, approved, done]
      gates:
        pending: { reject: draft }
        in-review: { reject: in-progress }
`;
const DNA_YAML = `version: 1.1
team:
  members:
    - name: Ada Approver
      email: ada@wingfoil.dev
      roles: [ approver, developer ]
  agents: []
paths:
  sources: [ src/ ]
  tests: [ test/ ]
  health: [ docs/08_health/ ]
`;
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const CONFIG: Readonly<Record<string, string>> = {
  '.wingfoil/memory.yaml': MEMORY_YAML,
  '.wingfoil/dna.yaml': DNA_YAML,
  'docs/08_health/metrics.yaml': readFileSync(join(REPO_ROOT, 'docs', '08_health', 'metrics.yaml'), 'utf-8'),
  'package.json': json({ name: 'wingfoil', version: '0.3.0', dependencies: {} }),
  'package-lock.json': json({ name: 'wingfoil', lockfileVersion: 3, packages: {} }),
  'src/core/a.ts': 'export const a = (): number => 1;\n',
};
const WHO = { name: 'Ada Approver', email: 'ada@wingfoil.dev' };
const at = (n: number): string => `2026-09-${String(n).padStart(2, '0')}T10:00:00+00:00`;

const repos: string[] = [];
afterAll(() => repos.forEach(removeTempDir));

function commit(root: string, subject: string, date: string, files: Readonly<Record<string, string>>): string {
  for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
  git(root, ['add', '-A']);
  execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', subject], {
    cwd: root,
    env: { ...process.env, GIT_AUTHOR_NAME: WHO.name, GIT_AUTHOR_EMAIL: WHO.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: WHO.name, GIT_COMMITTER_EMAIL: WHO.email, GIT_COMMITTER_DATE: date },
  });
  return git(root, ['rev-parse', 'HEAD']).trim();
}

/** The Q16 entry of a report measured on a repository whose only task has this body. */
async function q16(body: string): Promise<MetricEntry> {
  const root = makeTempGitRepo();
  repos.push(root);
  const base = commit(root, 'chore: configure wingfoil', at(1), CONFIG);
  const doc = `---\nid: "task-001"\ntype: task\ntitle: "task-001"\nstatus: in-progress\nrelease: "v0.3"\n---\n\n${body}\n`;
  const release = '---\nid: "minor-v0.3"\ntype: release\ntitle: "v0.3"\nstatus: planning\nversion: "v0.3"\n---\n\nScope.\n';
  const point = commit(root, 'wf(task): add task-001', at(2), { 'docs/memory/task/task-001.md': doc, 'docs/memory/release/minor-v0.3.md': release });
  const report: Report = await measureRelease(root, { release: 'v0.3', at: point, previous: base, offline: true, toolchain: false });
  const found = report.metrics.find((m) => m.id === 'Q16');
  if (!found) throw new Error('no Q16 in the report');
  return found;
}

async function taskMedian(body: string): Promise<number> {
  const value = (await q16(body)).value as { words_median: Record<string, number> };
  return value.words_median['task']!;
}

describe('Q16 counts the words outside HTML comments (task-421 AC 3, the design gate ruling, point 1)', () => {
  it('a comment on one line adds no word: the median is the one of the same text without it', async () => {
    expect(await taskMedian('One two three.\n\n<!-- Purpose: what the section is for. Length: up to 150 words. -->\n\nFour five.')).toBe(
      await taskMedian('One two three.\n\n\n\nFour five.'),
    );
  });

  it('a comment over several lines adds no word', async () => {
    expect(await taskMedian('One two.\n<!-- Running log of what happened\n     while working this task:\n     - design: a\n     - red: b -->\nThree.')).toBe(
      await taskMedian('One two.\n\nThree.'),
    );
  });

  it('a comment is replaced by a space, not by nothing: a<!-- x -->b counts as two words', async () => {
    const joined = await taskMedian('a<!-- x -->b');
    expect(joined).toBe(await taskMedian('a b'));
    expect(joined).toBe((await taskMedian('a')) + 1);
  });

  it('two comments, and one inside a fenced code block, are comments too (Markdown is not parsed)', async () => {
    expect(await taskMedian('Start <!-- one --> middle <!-- two\nlines --> end.\n\n```\ncode <!-- in a fence --> more\n```')).toBe(
      await taskMedian('Start middle end.\n\n```\ncode more\n```'),
    );
  });

  it('a <!-- with no --> after it is text: its words are counted', async () => {
    const open = await taskMedian('a <!-- b c');
    const base = await taskMedian('a');
    expect(open).toBeGreaterThanOrEqual(base + 3);
  });

  it('a comment closed after an unclosed opener is not swallowed: the text before the last closing is text or comment by the first <!-- up to the next -->', async () => {
    // `<!-- x <!-- y -->` is one comment, from the first opener to the first closer; `z` after it is counted.
    expect(await taskMedian('a <!-- x <!-- y --> z')).toBe(await taskMedian('a z'));
  });

  it('comment_line_ratio, the other part of Q16, is the sources comment-line ratio whatever the documents hold', async () => {
    const value = (await q16('One two.\n<!-- a comment -->')).value as { comment_line_ratio: number };
    expect(value.comment_line_ratio).toBe(0);
  });
});
