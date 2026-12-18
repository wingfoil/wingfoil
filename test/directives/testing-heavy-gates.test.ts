/**
 * task-349 AC 5 (`dl-170` Decision 4) — the `testing` directive's clause T5: a heavy gate runs attached and under
 * the machine-wide lock, never detached, and an agent is resumed only after checking that its worktree has no live
 * gate process.
 *
 * Pins are substrings of whitespace-flattened text (task-276); version pins are "≥" plus the version line naming
 * the task (bug-314).
 *
 * - red-first: the T5 clause in the WingFoil-specific section, the section naming `dl-170`, the version 1.4;
 * - characterization: `roles.yaml` binds `testing` to developer, qa and reviewer, the roles that run heavy gates
 *   and resume agents (unchanged by this task).
 *
 * task-386 AC 6 (red-first, documentation; `dl-250` (b)): T5 describes the slot key (the worktree's realpath), the
 * cap variable `WINGFOIL_GATE_SLOTS` and its default, keeping its `task-349` text; `testing` is at 1.6 or later, its
 * version line naming `task-386` and `dl-250` before the first `(prev `, keeping the 1.5 entry; the module comment
 * of `scripts/heavy-gate.cjs` (its text before `'use strict'`) describes the slot key, the variable and its default,
 * the `filtered` flag, the `signal` rule and trace version 2. The `dl-170` amendment is the approver's and is pinned
 * by no test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load as yamlLoad } from 'js-yaml';

const REPO_ROOT = join(__dirname, '..', '..');
const WINGFOIL = join(REPO_ROOT, '.wingfoil');
const TESTING = readFileSync(join(WINGFOIL, 'directives', 'custom', 'testing.md'), 'utf-8');

const flat = (s: string): string => s.replace(/\s+/g, ' ');
const frontmatter = (text: string): string => text.slice(0, text.indexOf('\n---', 4));

function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}`);
  if (start < 0) throw new Error(`no section "## ${heading}"`);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
}

describe('task-349 AC 5 — testing T5: heavy gates run attached and under the lock (dl-170 Decision 4)', () => {
  const specific = (): string => flat(section(TESTING, 'WingFoil-specific clauses'));

  it('red-first: the WingFoil-specific section carries the T5 clause, citing dl-170 Decision 4', () => {
    expect(specific()).toContain('T5 — Heavy gates run attached and under the lock');
    expect(specific()).toContain('`dl-170` Decision 4');
  });

  it('red-first: the section\'s intro names dl-170 beside dl-121 and dl-134', () => {
    const text = specific();
    const intro = text.slice(0, text.indexOf('- **T1'));
    expect(intro).toContain('dl-121');
    expect(intro).toContain('dl-134');
    expect(intro).toContain('dl-170');
  });

  it('red-first: T5 says a heavy gate is never detached and goes through the machine-wide lock', () => {
    const t5 = specific().slice(specific().indexOf('T5 — '));
    expect(t5).toContain('never detached');
    expect(t5).toContain('machine-wide lock');
  });

  it('red-first: T5 says an agent is resumed only after checking that its worktree has no live gate process', () => {
    const t5 = specific().slice(specific().indexOf('T5 — '));
    expect(t5).toContain('resumed only after checking that its worktree has no live gate process');
  });

  it('red-first: testing is at 1.4 or later and its version line names task-349, keeping task-286', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(frontmatter(TESTING));
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(1004);
    expect(version![3]).toContain('task-349');
    expect(version![3]).toContain('task-286');
  });

  it('characterization: roles.yaml binds testing to developer, qa and reviewer', () => {
    const roles = yamlLoad(readFileSync(join(WINGFOIL, 'roles.yaml'), 'utf-8')) as { assignments: Record<string, string[]> };
    for (const role of ['developer', 'qa', 'reviewer']) {
      expect({ role, testing: roles.assignments[role]?.includes('testing') }).toEqual({ role, testing: true });
    }
  });
});

describe('task-386 AC 6 — testing T5 and the heavy-gate script describe the slot key, the cap and its default (dl-250 (b))', () => {
  const specific = (): string => flat(section(TESTING, 'WingFoil-specific clauses'));
  const t5 = (): string => specific().slice(specific().indexOf('T5 — '));

  it('T5 names WINGFOIL_GATE_SLOTS, the lock keyed per worktree by its realpath, the default when unset, and dl-250 (b)', () => {
    const text = t5();
    expect(text).toContain('WINGFOIL_GATE_SLOTS');
    expect(text).toContain('keyed per worktree');
    expect(text).toContain('realpath');
    expect(text).toContain('unset: 1');
    expect(text).toMatch(/`?dl-250`? \(b\)/);
  });

  it('T5 keeps "machine-wide lock" and "never detached"', () => {
    expect(t5()).toContain('machine-wide lock');
    expect(t5()).toContain('never detached');
  });

  it('testing is at 1.6 or later; the version line names task-386 and dl-250 before the first "(prev ", keeping task-385, dl-248 D6, task-349, task-286 and dl-159', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(frontmatter(TESTING));
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(1006);
    const line = version![3]!;
    const head = line.indexOf('(prev ') < 0 ? line : line.slice(0, line.indexOf('(prev '));
    for (const token of ['task-386', 'dl-250', 'task-385', 'dl-248 D6']) expect({ token, inHead: head.includes(token) }).toEqual({ token, inHead: true });
    for (const token of ['task-349', 'task-286', 'dl-159']) expect({ token, inLine: line.includes(token) }).toEqual({ token, inLine: true });
  });

  it('the module comment of scripts/heavy-gate.cjs describes the slot key, the variable, its default, filtered, signal and trace version 2', () => {
    const source = readFileSync(join(REPO_ROOT, 'scripts', 'heavy-gate.cjs'), 'utf-8');
    let end = source.indexOf("'use strict'");
    if (end < 0) end = source.indexOf('"use strict"');
    expect(end).toBeGreaterThan(0);
    const comment = flat(
      source
        .slice(0, end)
        .split('\n')
        .map((line) => line.replace(/^\s*(?:\/\*\*?|\*\/|\*|\/\/+)\s?/, '').replace(/\*\/\s*$/, ''))
        .join('\n'),
    );
    for (const token of ['WINGFOIL_GATE_SLOTS', 'keyed per worktree', 'realpath', 'default 1', 'filtered', 'signal', 'version 2', 'dl-250']) {
      expect({ token, named: comment.includes(token) }).toEqual({ token, named: true });
    }
    expect(comment).not.toContain('The cap is one holder');
  });
});

/**
 * task-387 (`bug-510`, `bug-599`; approver rulings D1 (a), D3 (a)), the documentation half of the latency pass under
 * the lock: T5 names `npm run test:latency`, `testing` is at 1.7 or later naming `task-387`, `bindings.yaml` is at 3.5
 * or later naming `task-387`, and the module comment of `scripts/run-tests.cjs` matches what the workflow declares.
 */
describe('task-387 — the latency pass under the lock is documented (bug-510)', () => {
  const specific = (): string => flat(section(TESTING, 'WingFoil-specific clauses'));
  const t5 = (): string => specific().slice(specific().indexOf('T5 — '));

  it('red-first: T5 names `npm run test:latency` as a heavy gate under the lock', () => {
    expect(t5()).toContain('test:latency');
  });

  it('red-first: testing is at 1.7 or later; the version line names task-387 before the first "(prev ", keeping task-386', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(frontmatter(TESTING));
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(1007);
    const line = version![3]!;
    const head = line.indexOf('(prev ') < 0 ? line : line.slice(0, line.indexOf('(prev '));
    expect(head).toContain('task-387');
    expect(line).toContain('task-386');
  });

  it('red-first: bindings.yaml is at 3.5 or later, its version comment naming task-387, and it cites bug-510', () => {
    const bindings = readFileSync(join(WINGFOIL, 'workflows', 'bindings.yaml'), 'utf-8');
    const line = /^version:.*$/m.exec(bindings);
    expect(line).not.toBeNull();
    expect(Number(/^version:\s*"?([0-9.]+)/.exec(line![0])![1])).toBeGreaterThanOrEqual(3.5);
    expect(line![0]).toContain('task-387');
    expect(bindings).toContain('bug-510');
  });

  it('red-first (documentation): the module comment of scripts/run-tests.cjs names wave-checks and latency.passing, not "the dev-loop gate"', () => {
    const source = readFileSync(join(REPO_ROOT, 'scripts', 'run-tests.cjs'), 'utf-8');
    const end = source.indexOf("'use strict'");
    expect(end).toBeGreaterThan(0);
    const comment = flat(
      source
        .slice(0, end)
        .split('\n')
        .map((line) => line.replace(/^\s*(?:\/\*\*?|\*\/|\*|\/\/+)\s?/, '').replace(/\*\/\s*$/, ''))
        .join('\n'),
    );
    expect(comment).toContain('wave-checks');
    expect(comment).toContain('latency.passing');
    expect(comment).not.toContain('the dev-loop gate');
  });
});
