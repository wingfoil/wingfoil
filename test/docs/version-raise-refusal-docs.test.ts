/**
 * task-400 (`bug-425`, the reject of 2026-12-24) — the CLI reference states the refusal of a `version:` that cannot be
 * raised, and the spelling rule (`1e1` becomes `10.1`), ONCE, and each of the seven commands whose write raises the
 * configuration file's `version:` points to it in its own entry: `dna set`, `dna add`, `dna update`, `dna remove`,
 * `directive assign`, `workflow create`, `workflow remove` (`spec-008-cli-grammar` §6, `spec-006-core-domain-api` §6
 * item 7). The file is read as text; deterministic.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(__dirname, '..', '..');
const reference = readFileSync(join(repoRoot, 'docs/cli-reference.md'), 'utf-8');

/** The lines of a Markdown section, from its heading to the next heading of the same or a higher level. */
function section(markdown: string, heading: string): string {
  const lines = markdown.split('\n');
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`no heading ${heading}`);
  const level = /^#+/.exec(heading)?.[0].length ?? 0;
  const end = lines.findIndex((line, index) => index > start && /^#+ /.test(line) && (/^#+/.exec(line)?.[0].length ?? 0) <= level);
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

/** GitHub's anchor of a heading: lower case, punctuation dropped, spaces to hyphens. */
function anchorOf(heading: string): string {
  return heading
    .replace(/^#+\s+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/ /g, '-');
}

const COMMANDS = [
  'dna set',
  'dna add',
  'dna update',
  'dna remove',
  'directive assign',
  'workflow create',
  'workflow remove',
];

const REFUSAL = 'the version cannot be raised as it is written';
const SPELLING_RULE = '`1e1` becomes `10.1`';

/** Every heading of the document, with the text of its own section (down to the next heading of any level). */
function ownSections(markdown: string): { heading: string; text: string }[] {
  const lines = markdown.split('\n');
  const result: { heading: string; text: string }[] = [];
  let inFence = false;
  let current: { heading: string; text: string[] } | undefined;
  for (const line of lines) {
    if (line.startsWith('```')) inFence = !inFence;
    if (!inFence && /^#+ /.test(line)) {
      if (current) result.push({ heading: current.heading, text: current.text.join('\n') });
      current = { heading: line, text: [] };
    } else if (current) {
      current.text.push(line);
    }
  }
  if (current) result.push({ heading: current.heading, text: current.text.join('\n') });
  return result;
}

describe('the refusal of a version that cannot be raised is documented once and pointed to (task-400, bug-425)', () => {
  it('the refusal message and the spelling rule are each written once in the CLI reference', () => {
    const occurrences = (needle: string): number => reference.split(needle).length - 1;
    expect(occurrences(REFUSAL)).toBe(1);
    expect(occurrences(SPELLING_RULE)).toBe(1);
  });

  it('the shared paragraph sits under a heading of its own, not under one of the seven commands', () => {
    const holder = ownSections(reference).find((s) => s.text.includes(REFUSAL));
    expect(holder).toBeDefined();
    expect(holder?.text).toContain(SPELLING_RULE);
    for (const command of COMMANDS) {
      expect(holder?.heading).not.toBe(`### \`wingfoil ${command}\``);
    }
  });

  it.each(COMMANDS)('the entry of `wingfoil %s` names the refusal and links to the shared paragraph', (command) => {
    const holder = ownSections(reference).find((s) => s.text.includes(REFUSAL));
    expect(holder).toBeDefined();
    const anchor = anchorOf(holder?.heading ?? '');
    const entry = section(reference, `### \`wingfoil ${command}\``);
    expect(entry).toMatch(/cannot be raised/);
    expect(entry).toContain(`](#${anchor})`);
  });
});
