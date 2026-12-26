/**
 * The `### Retrospective` rule (task-416, `bug-532`; `spec-017` §7.2; design D5 (b), D6 (a)): the one `workflow end`
 * applies to a plan, written here as `scripts/check-retrospective.cjs` and the governance check's `plan-retrospective`
 * write it, because that script must run without a build and cannot read it from `dist/` (D6). `test/memory/retrospective.test.ts`
 * is the table of cases that holds the two together.
 *
 * - The running log is a `## …Execution Notes` section; the last `### Retrospective` under such a section is the one read;
 *   a heading inside a fenced code block is not a heading.
 * - An entry is at least one line of that subsection outside HTML comments that is not blank: `None` is an entry, the
 *   template's comment alone is not.
 */

const HEADING_RE = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;

/** The body of a Markdown document, its frontmatter (a leading `---` block) removed. */
function stripFrontmatter(markdown: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  return match === null ? markdown : markdown.slice(match[0].length);
}

/** Where the last `### Retrospective` of the running log starts and ends, in lines; `null` when there is none. */
function lastRetrospective(lines: readonly string[]): { readonly start: number; readonly end: number } | null {
  let fence: string | null = null;
  let inNotes = false;
  let open: { start: number; end: number } | null = null;
  let last: { start: number; end: number } | null = null;
  for (const [index, line] of lines.entries()) {
    const fenceMatch = FENCE_RE.exec(line);
    if (fence !== null) {
      if (fenceMatch !== null && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (fenceMatch !== null) {
      fence = fenceMatch[1]!;
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading === null) continue;
    const level = heading[1]!.length;
    if (level > 3) continue;
    if (open !== null) {
      open.end = index;
      open = null;
    }
    if (level <= 2) inNotes = level === 2 && /Execution Notes$/.test(heading[2]!);
    if (level === 3 && inNotes && heading[2] === 'Retrospective') {
      open = { start: index + 1, end: lines.length };
      last = open;
    }
  }
  return last;
}

/** Whether `markdown` has a `### Retrospective` under a `## …Execution Notes` section (the heading, entry or not). */
export function hasRetrospectiveHeading(markdown: string): boolean {
  return lastRetrospective(stripFrontmatter(markdown).split(/\r?\n/)) !== null;
}

/** Whether the last `### Retrospective` of `markdown`'s running log holds a line outside HTML comments. Pure. */
export function hasRetrospectiveEntry(markdown: string): boolean {
  const lines = stripFrontmatter(markdown).split(/\r?\n/);
  const last = lastRetrospective(lines);
  if (last === null) return false;
  return lines.slice(last.start, last.end).join('\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '').trim() !== '';
}
