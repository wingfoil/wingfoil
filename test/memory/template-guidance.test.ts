/**
 * task-421 (`dl-126` Q1 (A) with (C), Q2 (a)) — the Memory templates say what each section is for and how long it
 * should be, the running logs end with an `Outcome` a reader can stop at, and the `code-quality` directive carries the
 * comment rule, in this repository and in the built-in template `wingfoil init` installs.
 *
 * Black-box, from the design's fixed forms (task-421 Execution Notes, design): text read from the files, no
 * implementation read.
 *
 * - AC 1 (red-first): in each of the eleven `.wingfoil/memory/templates/*.md`, every `## ` and `### ` heading of the
 *   body is followed, before the next heading, by an HTML comment with a line starting `Purpose:` and a line starting
 *   `Length:` that names a number followed by `words`. Headings inside a fenced code block or an HTML comment do not count.
 * - AC 2 (red-first): in `task.md`, `plan.md`, `bug.md`, `release.md` and `release-line.md`, the last `### ` subsection
 *   of the `## …Execution Notes` section is `### Outcome`, after `### Retrospective` where there is one; its comment
 *   carries the AC 1 lines. A document laid out from the task template with `None` under `### Retrospective` and only a
 *   comment under `### Outcome` still passes the retrospective check (characterization).
 * - AC 4, AC 5 (red-first): the comment rule.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_TEMPLATE, resolveTemplate, templateScaffold } from '../../src/storage/templates';
import { splitFrontmatter } from '../../src/storage/frontmatter';

const ROOT = join(__dirname, '..', '..');
const TEMPLATES_DIR = join(ROOT, '.wingfoil', 'memory', 'templates');

const templates: [string, string][] = readdirSync(TEMPLATES_DIR)
  .filter((name) => name.endsWith('.md'))
  .sort()
  .map((name) => [name, readFileSync(join(TEMPLATES_DIR, name), 'utf-8')]);

interface Heading {
  readonly level: number;
  readonly text: string;
  /** The body lines from this heading up to the next heading (exclusive), heading outside fences and comments only. */
  readonly section: string;
}

/** The `## ` and `### ` headings of a body outside fenced code blocks and HTML comments, each with its text up to the next one. */
function headings(body: string): Heading[] {
  const found: { level: number; text: string; start: number; end: number }[] = [];
  const lines = body.split('\n');
  let fence = false;
  let comment = false;
  const offsets: number[] = [];
  let at = 0;
  for (const line of lines) {
    offsets.push(at);
    at += line.length + 1;
  }
  lines.forEach((line, index) => {
    if (comment) {
      if (line.includes('-->')) comment = false;
      return;
    }
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      return;
    }
    if (fence) return;
    const match = /^(#{2,3}) (.+?)\s*$/.exec(line);
    if (match) {
      found.push({ level: (match[1] as string).length, text: match[2] as string, start: offsets[index] as number, end: body.length });
    }
    const open = line.lastIndexOf('<!--');
    if (open !== -1 && !line.slice(open).includes('-->')) comment = true;
  });
  return found.map((h, i) => ({
    level: h.level,
    text: h.text,
    section: body.slice(h.start, found[i + 1]?.start ?? body.length),
  }));
}

const commentsOf = (section: string): string[] => [...section.matchAll(/<!--([\s\S]*?)-->/g)].map((m) => m[1] as string);

describe('each template section states its purpose and a soft length (task-421 AC 1, dl-126 Q1 (A))', () => {
  it('there are eleven templates', () => {
    expect(templates.length).toBe(11);
  });

  it.each(templates)('%s: every ## and ### heading is followed by a comment with a Purpose: line and a Length: line in words', (_name, content) => {
    const list = headings(splitFrontmatter(content).body);
    expect(list.length).toBeGreaterThan(0);
    const missing: string[] = [];
    for (const heading of list) {
      const comments = commentsOf(heading.section).join('\n');
      const purpose = /^\s*Purpose:\s*\S/m.test(comments);
      const length = /^\s*Length:.*\b\d+\s+words\b/m.test(comments);
      if (!purpose || !length) missing.push(`${'#'.repeat(heading.level)} ${heading.text}${purpose ? '' : ' (no Purpose:)'}${length ? '' : ' (no Length: N words)'}`);
    }
    expect(missing).toEqual([]);
  });
});

describe('the running logs end with an Outcome a reader can stop at (task-421 AC 2, dl-126 Q1 (A))', () => {
  const carriers = ['task.md', 'plan.md', 'bug.md', 'release.md', 'release-line.md'];
  const byName = new Map(templates);

  it.each(carriers)('%s: the last ### subsection of its Execution Notes is ### Outcome, with Purpose: and Length: lines', (name) => {
    const body = splitFrontmatter(byName.get(name) as string).body;
    const list = headings(body);
    const notes = list.findIndex((h) => h.level === 2 && /Execution Notes/.test(h.text));
    expect(notes).toBeGreaterThanOrEqual(0);
    const after = list.slice(notes + 1);
    const end = after.findIndex((h) => h.level === 2);
    const subsections = (end === -1 ? after : after.slice(0, end)).filter((h) => h.level === 3);
    expect(subsections.length).toBeGreaterThan(0);
    const last = subsections[subsections.length - 1] as Heading;
    expect(last.text).toBe('Outcome');
    const comments = commentsOf(last.section).join('\n');
    expect(comments).toMatch(/^\s*Purpose:\s*\S/m);
    expect(comments).toMatch(/^\s*Length:.*\b\d+\s+words\b/m);
  });

  it.each(carriers.filter((name) => name !== 'release-line.md' && name !== 'release.md'))('%s: where there is a ### Retrospective, Outcome comes after it', (name) => {
    const list = headings(splitFrontmatter(byName.get(name) as string).body).filter((h) => h.level === 3).map((h) => h.text);
    if (list.includes('Retrospective')) expect(list.indexOf('Outcome')).toBeGreaterThan(list.indexOf('Retrospective'));
  });

  it('characterization: a task laid out from the new template, None under Retrospective and only the comment under Outcome, still has its retrospective entry', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { hasRetrospectiveEntry } = require(join(ROOT, 'scripts', 'check-retrospective.cjs')) as { hasRetrospectiveEntry(markdown: string): boolean };
    const template = byName.get('task.md') as string;
    const at = template.indexOf('### Retrospective');
    expect(at).toBeGreaterThan(0);
    const document = `${template.slice(0, at)}### Retrospective\n\nNone\n\n### Outcome\n\n<!-- Purpose: the paragraph a reader can stop at. -->\n`;
    expect(hasRetrospectiveEntry(document)).toBe(true);
  });
});

/** A text with its whitespace collapsed, for phrases the rule may wrap over lines. */
const flat = (text: string): string => text.replace(/\s+/g, ' ');

/** The rule's three parts, as the decision fixes them (`dl-126` Q2 (a)): why and guarantee, history elsewhere, one id per decision and no narrative. */
function expectCommentRule(text: string): void {
  const rule = flat(text);
  expect(rule).toMatch(/comment[^.]*explains? why the code is as it is/i);
  expect(rule).toMatch(/what it guarantees/i);
  expect(rule).toMatch(/history of how it got there[^.]*(belongs|goes|lives|is recorded)[^.]*commit/i);
  expect(rule).toMatch(/one (element )?id per decision/i);
  expect(rule).toMatch(/no narrative/i);
}

describe('the comment rule (task-421 AC 4 and AC 5, dl-126 Q2 (a))', () => {
  it("this repository's custom code-quality directive carries it", () => {
    expectCommentRule(readFileSync(join(ROOT, '.wingfoil', 'directives', 'custom', 'code-quality.md'), 'utf-8'));
  });

  const builtin = templateScaffold(resolveTemplate(DEFAULT_TEMPLATE) as NonNullable<ReturnType<typeof resolveTemplate>>).find(
    (file) => file.path === '.wingfoil/directives/built-in/code-quality.md',
  );

  it('the built-in code-quality directive wingfoil init installs carries it', () => {
    expect(builtin).toBeDefined();
    expectCommentRule((builtin as { content: string }).content);
  });

  it('the built-in rule is generic: it names no dl-, task- or bug- id, and calls the record "the issue or decision record"', () => {
    const text = flat((builtin as { content: string }).content);
    expect(text).not.toMatch(/\b(dl|task|bug)-\d/);
    expect(text).toMatch(/the issue or decision record/i);
  });
});
