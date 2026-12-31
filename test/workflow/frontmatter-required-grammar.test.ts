/**
 * task-416 AC 2 (red-first; `bug-296`; design D2 (a), approved at 7e2ce3aa; `spec-003` § "Check expressions", amended).
 *
 * The workflows state the frontmatter gate in the one argument form `spec-003` has, `key: value`:
 * `frontmatter.required(fields: [title, release, kind])`. The prose clause `except <field> for [...]` leaves the
 * workflows, its ids being `memory.yaml`'s `release.template.frontmatter.exempt`. `tokenName` still gives
 * `frontmatter.required`, and each list but `commit-backlog`'s `[backlog_committed]` equals the type's
 * `template.frontmatter.required` less `title` (the command reads `title` itself).
 *
 * Expected red: every line still reads `frontmatter.required: [...]`.
 */
import { join } from 'node:path';

import { loadMemoryYaml, loadWorkflowsYaml } from '../../src/core/loaders';
import { tokenName } from '../../src/workflow/bindings';

const repoRoot = join(__dirname, '..', '..');
const FORM = /^frontmatter\.required\(fields: \[([a-z0-9_-]+(?:, [a-z0-9_-]+)*)\]\)$/;

interface Found {
  readonly where: string;
  readonly check: string;
  readonly type?: string;
}

function typeOf(actions: readonly string[], produces: readonly unknown[] | undefined): string | undefined {
  for (const action of actions) {
    const match = /^memory\.add\(type: ([a-z-]+)/.exec(action);
    if (match) return match[1];
  }
  for (const entry of produces ?? []) {
    if (entry && typeof entry === 'object' && typeof (entry as { type?: unknown }).type === 'string') return (entry as { type: string }).type;
  }
  return undefined;
}

function frontmatterChecks(): Found[] {
  const out: Found[] = [];
  for (const workflow of loadWorkflowsYaml(repoRoot).workflows) {
    for (const phase of workflow.phases) {
      for (const check of [...(phase.checks?.pre ?? []), ...(phase.checks?.post ?? [])]) {
        if (check.startsWith('frontmatter.required')) {
          out.push({ where: `${workflow.name}.${phase.name}`, check, type: typeOf(phase.actions ?? [], phase.produces as readonly unknown[] | undefined) });
        }
      }
    }
  }
  return out;
}

describe('task-416 AC 2 — frontmatter.required takes a named `fields` argument (bug-296, D2 (a))', () => {
  const found = frontmatterChecks();

  it('the workflows still declare the check (the scan is not empty)', () => {
    expect(found.length).toBeGreaterThanOrEqual(17);
  });

  it('every line is `frontmatter.required(fields: [a, b])`; none keeps the colon form or an `except` clause', () => {
    expect(found.filter((f) => !FORM.test(f.check)).map((f) => `${f.where}: ${f.check}`)).toEqual([]);
    expect(found.filter((f) => /\bexcept\b/.test(f.check))).toEqual([]);
  });

  it('tokenName gives `frontmatter.required` for the new form', () => {
    expect(tokenName('frontmatter.required(fields: [title, release, kind])')).toBe('frontmatter.required');
  });

  it("each list equals its subject type's template.frontmatter.required, less title (commit-backlog's [backlog_committed] aside)", () => {
    const types = loadMemoryYaml(repoRoot).types;
    const mismatches: string[] = [];
    for (const f of found) {
      const fields = FORM.exec(f.check)?.[1]?.split(', ');
      if (!fields || fields.join() === 'backlog_committed' || !f.type) continue;
      const required = (types[f.type]?.template?.frontmatter?.required ?? []).filter((field) => field !== 'title');
      const listed = fields.filter((field) => field !== 'title');
      if ([...listed].sort().join() !== [...required].sort().join()) mismatches.push(`${f.where} (${f.type}): [${listed.join(', ')}] vs [${required.join(', ')}]`);
    }
    expect(mismatches).toEqual([]);
  });

  it("memory.yaml's release template declares the exemption the `except` clause carried", () => {
    const exempt = (loadMemoryYaml(repoRoot).types['release']?.template?.frontmatter as Record<string, unknown> | undefined)?.['exempt'] as Record<string, string[]> | undefined;
    expect(Object.keys(exempt ?? {})).toEqual(['kind']);
    expect([...(exempt?.['kind'] ?? [])].sort()).toEqual(['minor-v0.1', 'minor-v0.2', 'minor-v0.3', 'minor-v0.4', 'minor-v1.0']);
  });
});
