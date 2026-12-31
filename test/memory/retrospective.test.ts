/**
 * task-416 (`bug-532`; design D6 (a)) — the rule of the `### Retrospective` entry is written twice: in
 * `src/memory/retrospective.ts`, which `workflow end` applies, and in `scripts/check-retrospective.cjs`, which must run
 * without a build and which the governance check's `plan-retrospective` and `retrospective.present` use. This is the one
 * table of cases that holds the two copies together: each row runs through both `hasRetrospectiveEntry` functions, and the
 * expected answer is written in the row.
 *
 * The rule (`spec-017` §7.2): an entry is a line outside HTML comments, "None" included, under the last
 * `### Retrospective` of a `## …Execution Notes` section.
 *
 * Characterization: the two copies agree when read side by side, so every row passes on its first run. A row that one
 * copy fails is a difference between the copies, to be reported, not forced.
 * Deterministic: fixed strings, no clock, no files.
 */
import { hasRetrospectiveEntry as inSource } from '../../src/memory/retrospective';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const inScript = (require('../../scripts/check-retrospective.cjs') as { hasRetrospectiveEntry(markdown: string): boolean }).hasRetrospectiveEntry;

const COMMENT = '<!-- Notes for the release retrospective: one line per item. "None" is a valid entry. -->';
const NOTES = '## Execution Notes\n\n- design: done.\n\n';
const FRONTMATTER = '---\nid: plan-1\ntype: plan\nstatus: active\n---\n\n';

const withHeading = (body: string): string => `${NOTES}### Retrospective\n\n${body}`;

interface Row {
  readonly name: string;
  readonly markdown: string;
  readonly entry: boolean;
}

const ROWS: readonly Row[] = [
  { name: "the template's comment alone", markdown: withHeading(`${COMMENT}\n`), entry: false },
  { name: 'a line of prose', markdown: withHeading('- design: the check ran on the wrong build.\n'), entry: true },
  { name: 'None, as a list item', markdown: withHeading('- None.\n'), entry: true },
  { name: 'None, bare', markdown: withHeading('None\n'), entry: true },
  { name: 'a line of prose after the template comment', markdown: withHeading(`${COMMENT}\n\n- red: a note.\n`), entry: true },
  { name: 'a line of prose before the template comment', markdown: withHeading(`- red: a note.\n\n${COMMENT}\n`), entry: true },
  { name: 'an empty subsection', markdown: withHeading(''), entry: false },
  { name: 'a subsection of blank lines only', markdown: withHeading('\n\n   \n'), entry: false },
  { name: 'an empty subsection followed by another heading with text', markdown: withHeading('\n### Notes\n\n- text.\n'), entry: false },
  { name: 'no heading', markdown: NOTES, entry: false },
  { name: 'no heading, a line that only mentions the word', markdown: `${NOTES}- the Retrospective is written later.\n`, entry: false },
  { name: 'the heading outside an Execution Notes section', markdown: '## Description\n\n### Retrospective\n\n- None.\n\n## Execution Notes\n\n- design: done.\n', entry: false },
  { name: 'the heading before any section', markdown: '### Retrospective\n\n- None.\n', entry: false },
  { name: 'two headings, the last one empty', markdown: `${NOTES}### Retrospective\n\n- None.\n\n### Retrospective\n\n${COMMENT}\n`, entry: false },
  { name: 'two headings, the last one with an entry', markdown: `${NOTES}### Retrospective\n\n${COMMENT}\n\n### Retrospective\n\n- None.\n`, entry: true },
  { name: 'the heading inside a fenced block', markdown: `${NOTES}\`\`\`\n### Retrospective\n\n- None.\n\`\`\`\n`, entry: false },
  { name: 'an unclosed comment holding the line', markdown: withHeading('<!-- never closed\n- None.\n'), entry: false },
  { name: 'a comment closed on the line of text', markdown: withHeading('<!-- a note --> - None.\n'), entry: true },
  { name: 'a multi-line comment alone', markdown: withHeading('<!-- first line\nsecond line -->\n'), entry: false },
  { name: 'Windows line endings, an entry', markdown: withHeading('- None.\n').replace(/\n/g, '\r\n'), entry: true },
  { name: 'Windows line endings, the comment alone', markdown: withHeading(`${COMMENT}\n`).replace(/\n/g, '\r\n'), entry: false },
  { name: 'Windows line endings, a multi-line comment alone', markdown: withHeading('<!-- first\nsecond -->\n').replace(/\n/g, '\r\n'), entry: false },
  { name: 'with frontmatter, an entry', markdown: `${FRONTMATTER}${withHeading('- None.\n')}`, entry: true },
  { name: 'with frontmatter, the comment alone', markdown: `${FRONTMATTER}${withHeading(`${COMMENT}\n`)}`, entry: false },
  { name: 'without frontmatter, an entry', markdown: withHeading('- None.\n'), entry: true },
  { name: 'frontmatter only', markdown: FRONTMATTER, entry: false },
  { name: 'an empty document', markdown: '', entry: false },
];

describe('task-416 D6 (a) — one table of cases for the rule of the Retrospective entry, run through both copies', () => {
  it.each(ROWS.map((row) => [row.name, row] as const))('src/memory/retrospective.ts: %s', (_name, row) => {
    expect(inSource(row.markdown)).toBe(row.entry);
  });

  it.each(ROWS.map((row) => [row.name, row] as const))('scripts/check-retrospective.cjs: %s', (_name, row) => {
    expect(inScript(row.markdown)).toBe(row.entry);
  });

  it('the two copies give the same answer on every row', () => {
    expect(ROWS.map((row) => inSource(row.markdown))).toEqual(ROWS.map((row) => inScript(row.markdown)));
  });
});
