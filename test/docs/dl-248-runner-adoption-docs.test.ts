/**
 * task-385 AC 12 (`dl-248` D2, D6, D12; `dl-025`; approver rulings D1–D10 at the design gate, 2026-12-03) —
 * `align-agent-docs`: `AGENTS.md`, `.wingfoil/README.md` and `.wingfoil/WORKFLOW.md` say what the script runner's
 * adoption changed: the common files, the configuration and the notices file in the documentation map, the two adapters
 * under `.wingfoil/agents/custom/`, the `tester` role, `red` run by `tester`, and a task reject with linked bugs as the
 * reject alone, `tester`'s first action writing the syncs (`dl-248` D12).
 *
 * Documentation suite (red-first): quoted phrases of the design's AC table and of its "Other text green writes", matched
 * over whitespace-folded text; each absence check sits in the same `it` as its positive. The flat-text helpers are those
 * of `test/docs/dl-242-records-on-the-line-docs.test.ts`, whose §5.1 pin ("both on the task's integration branch") this
 * suite repeats beside the D12 phrases. `AGENTS.md` §7's row is `test/docs/agents-md.test.ts`'s, read from `roles.yaml`.
 * Reads this repository's working tree.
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

/** The first line of `text` that starts (after indentation) with `prefix`, or '' when none does. */
function lineStarting(text: string, prefix: string): string {
  return text.split('\n').find((line) => line.trimStart().startsWith(prefix)) ?? '';
}

describe('task-385 AC 12 — AGENTS.md (dl-248 D2, D6, D12)', () => {
  const agents = (): string => read('AGENTS.md');

  it('§2: the documentation map names the common files, the configuration and the notices file', () => {
    const map = section(agents(), '2. Documentation map');
    for (const path of ['`scripts/runner/`', '`config/runner.yaml`', '`docs/notices.md`']) expect(map).toContain(path);
  });

  it('§3: the `.wingfoil/agents/` row names the two adapters under custom/', () => {
    const row = lineStarting(section(agents(), '3. WingFoil self-configuration'), '| `.wingfoil/agents/`');
    expect(row).toContain('custom/claude-opus.yaml');
    expect(row).toContain('custom/claude-sonnet.yaml');
  });

  it('§4: the roles line names tester', () => {
    expect(lineStarting(section(agents(), '4. Project DNA'), '- **Roles:**')).toContain('tester');
  });

  it("§5.1: a task reject with linked bugs is the reject alone; `tester`'s first action writes the syncs citing the reject's full sha (dl-248 D12)", () => {
    const rule = flat(item(agents(), '**A task reject with linked bugs.**'));
    expect(rule).toContain('is the reject alone');
    expect(rule).toContain("`tester`'s first action");
    expect(rule).toContain('the full sha of the reject');
    expect(rule).toContain('`dl-248` D12');
    expect(rule).toContain("both on the task's integration branch (`dl-242`)");
  });

  it('§6: the dev-loop bullet says `red` is run by tester', () => {
    expect(flat(item(agents(), '- `dev-loop`: `start` → `design`'))).toContain('`red` (**`tester`**');
  });
});

describe('task-385 AC 12 — .wingfoil/README.md (dl-248 D6)', () => {
  it("the workflow tree says red is tester's, no longer qa's", () => {
    const text = flat(read('.wingfoil/README.md'));
    expect(text).toContain("red is tester's");
    expect(text).not.toContain("red is qa's");
  });
});

describe('task-385 AC 12 — .wingfoil/WORKFLOW.md (dl-248 D6, D12)', () => {
  const text = (): string => read('.wingfoil/WORKFLOW.md');

  it("the separation paragraph says `red` is `tester`'s", () => {
    expect(flat(text())).toContain("`red` is `tester`'s");
    expect(flat(text())).not.toContain("`red` is `qa`'s");
  });

  it('the RED node shows red under tester', () => {
    expect(lineStarting(text(), 'RED["')).toContain('**red** *(tester)*');
  });

  it('the Roles Summary has a `tester` row, and the `qa` row no longer holds the dev-loop red phase', () => {
    const roles = section(text(), 'Roles Summary');
    expect(lineStarting(roles, '| `tester` |')).not.toBe('');
    const qa = lineStarting(roles, '| `qa` |');
    expect(qa).not.toBe('');
    expect(qa).not.toContain('the dev-loop `red` phase');
  });

  it('the reject sentence: `tester` writes the sync there; no longer "whoever performs the reject emits it"', () => {
    expect(flat(text())).toContain('`tester` writes it there');
    expect(flat(text())).not.toContain('whoever performs the reject emits it');
  });
});
