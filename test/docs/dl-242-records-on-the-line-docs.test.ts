/**
 * task-384 AC 3 (`dl-242`; approver rulings D1–D7 at the design gate, 2026-12-02) — `coordinator` §4, `AGENTS.md` §5.1
 * (the task reject with linked bugs) and §6 (the `dev-loop` bullet), `.wingfoil/README.md` and `.wingfoil/WORKFLOW.md`
 * say what `git-conventions` §1 and `dev-loop.yaml` 2.7 say: a `dev-loop` task's Memory and workflow records are
 * committed on its integration branch, never on `task/<task-id>`, and `done` merges the approved head before the
 * finalize.
 *
 * Documentation suite (red-first): quoted phrases of the design's AC block, matched over whitespace-folded text; each
 * absence check sits in the same `it` as its positive; the version pin is "≥" plus the newest clause naming the task and
 * the `(prev …)` it keeps (`bug-314`), so `task-341` stays on the line `test/directives/coordinator.test.ts` pins. Reads
 * this repository's working tree.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf-8');

/** Collapse every run of whitespace to one space. */
function flat(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** The section under the heading line starting `## <heading>`, up to the next `## ` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}`);
  if (start < 0) throw new Error(`no section "## ${heading}"`);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
}

/** The list item that contains `marker`: from its line up to the next item at any indentation, or a blank line. */
function item(text: string, marker: string): string {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`no list item containing "${marker}"`);
  const start = text.lastIndexOf('\n', at) + 1;
  const next = /\n(\s*- |\s*\n)/g;
  next.lastIndex = at;
  const end = next.exec(text);
  return text.slice(start, end ? end.index : undefined);
}

/** `major.minor` of a `version:` value as one comparable number. */
function versionNumber(raw: string): number {
  const match = /^"?(\d+)\.(\d+)"?/.exec(raw);
  if (!match) throw new Error(`not a version: ${raw}`);
  return Number(match[1]) * 1000 + Number(match[2]);
}

describe('task-384 AC 3 — coordinator §4: the mechanical records are made on the integration branch (dl-242)', () => {
  const COORDINATOR = '.wingfoil/directives/custom/coordinator.md';

  it('§4 says each record is made on the line, names the submit commit, and the merge of the approved head before the finalize', () => {
    const four = flat(section(read(COORDINATOR), '4. Until the driver exists'));
    expect(four).toContain(
      "Each is made on the integration branch, in that line's checkout, never on `task/<task-id>` (`git-conventions` §1, `dl-242`)",
    );
    expect(four).toContain('the `wf(task): submit` commit');
    expect(four).toContain('the merge of the approved head, then the `wf(task): finalize` commit `[approved → done]`');
  });

  it('`version:` is "1.1" or later, its newest clause names task-384, and the comment keeps `prev 1.0`', () => {
    const text = read(COORDINATOR);
    const version = /^version: "(\d+\.\d+)"(.*)$/m.exec(text.slice(0, text.indexOf('\n---', 4)));
    expect(version).not.toBeNull();
    expect(versionNumber(version![1] ?? '')).toBeGreaterThanOrEqual(1001);
    const comment = version![2] ?? '';
    const cut = comment.indexOf('(prev ');
    expect(cut < 0 ? comment : comment.slice(0, cut)).toContain('task-384');
    expect(comment).toContain('prev 1.0');
  });
});

describe('task-384 AC 3 — AGENTS.md §5.1 and §6 (dl-242)', () => {
  const agents = (): string => read('AGENTS.md');

  it('§5.1: the task reject with linked bugs commits both on the task\'s integration branch', () => {
    const rule = flat(item(agents(), '**A task reject with linked bugs.**'));
    expect(rule).toContain("both on the task's integration branch (`dl-242`)");
  });

  it('§6: the dev-loop bullet says the records are committed on the integration branch and done merges the approved head before the finalize', () => {
    const rule = flat(item(agents(), '- `dev-loop`: `start` → `design`'));
    expect(rule).toContain(
      'its Memory and workflow records are committed on that integration branch, never on the task branch, and `done` merges the approved head before the finalize (`dl-242`)',
    );
  });
});

describe('task-384 AC 3 — .wingfoil/README.md, the dev-loop tree entry (dl-242)', () => {
  it('the dev-loop entry of the workflow tree names the records on the integration branch', () => {
    const lines = read('.wingfoil/README.md').split('\n');
    const first = lines.findIndex((line) => line.includes('├── dev-loop'));
    expect(first).toBeGreaterThanOrEqual(0);
    const column = lines[first]!.indexOf('├── dev-loop');
    // The entry runs until the next sibling (`├──` or `└──` at the same column) or a line that does not reach it.
    let last = first + 1;
    while (last < lines.length) {
      const line = lines[last]!;
      const mark = line.slice(column, column + 3);
      if (line.length <= column || mark === '├──' || mark === '└──') break;
      last += 1;
    }
    const entry = flat(lines.slice(first, last).map((line) => line.slice(column).replace(/^[│├└─\s]+/, '')).join(' '));
    expect(entry).toContain('records on the integration branch — dl-242');
  });
});

describe('task-384 AC 3 — .wingfoil/WORKFLOW.md, the dev-loop paragraph and diagram (dl-242)', () => {
  const text = (): string => read('.wingfoil/WORKFLOW.md');
  const node = (id: string): string => {
    const line = text()
      .split('\n')
      .find((l) => l.trimStart().startsWith(`${id}["`));
    if (line === undefined) throw new Error(`no ${id}[ node in WORKFLOW.md`);
    return flat(line);
  };

  it('the dev-loop text says every record of the task\'s run is committed on the integration branch', () => {
    expect(flat(text())).toContain(
      "Every Memory and workflow record of the task's run is committed on the integration branch, never on `task/{task.id}` (`dl-242`)",
    );
  });

  it('the DONE node merges the approved head, then moves the task approved → done; no longer on task/{task.id}', () => {
    const done = node('DONE');
    expect(done).toContain('git merge of the approved head into the integration branch');
    expect(done).toContain('then task: approved → done');
    expect(done).not.toContain('on task/{task.id}: task: in-review → approved → done');
  });

  it('the REV node records the memory approve on the integration branch', () => {
    expect(node('REV')).toContain('memory approve on the integration branch');
  });
});
