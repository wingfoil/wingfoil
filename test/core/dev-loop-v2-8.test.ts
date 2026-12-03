/**
 * task-385 AC 5 and AC 7 (`dl-248` D6, D12; approver rulings D1–D10 at the design gate, 2026-12-03) — `dev-loop.yaml`
 * 2.8: `red` is run by `tester`; the reject-path paragraph states D12's sync form (the approver's commit is the reject
 * alone, `tester`'s first action writes one sync per linked bug citing the reject's full sha), replacing `dl-061` C.1;
 * the separation paragraph, `review`'s fallback comment and red's sync comment name `tester`. The `testing` directive
 * 1.5: T3 and T4 name `tester`.
 *
 * Read **as `HEAD` holds it** (`loadWorkflowRegistryAtHead`, `workflowShowAtHead`, `git show HEAD:`), like
 * `test/core/dev-loop-v2-7.test.ts`, whose helpers this file follows; `testing.md` is read from the working tree, as
 * `test/core/dev-loop-v1-5.test.ts` reads it. Comments are compared with their whitespace folded; version pins are "≥"
 * plus the newest clause naming the task (`bug-314`), the text before the first `(prev ` of the version comment.
 *
 * - red-first: red's role, the header's D12 phrases and the absence of "emits both commits", the separation paragraph,
 *   the raw lines of review's fallback and red's sync, the versions, `testing.md`'s T4 and its absences;
 * - characterization: review's fallback target, red's mode, the seven phase names and no error diagnostic from
 *   `workflow show` at `HEAD` (before and after the change).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadWorkflowRegistryAtHead } from '../../src/core';
import { workflowShowAtHead } from '../../src/core/workflow-list-show';
import type { Phase } from '../../src/workflow/schema';

const ROOT = join(__dirname, '..', '..');
const DEV_LOOP_FILE = '.wingfoil/workflows/custom/dev-loop.yaml';
const TESTING_FILE = '.wingfoil/directives/custom/testing.md';
const PHASES = ['start', 'design', 'red', 'green', 'refactor', 'review', 'done'];
const SYNC = 'bug.sync_state(for_each: task.bug)';

/** The file as `HEAD` holds it. */
function atHead(path: string): string {
  return execFileSync('git', ['-C', ROOT, 'show', `HEAD:${path}`], { encoding: 'utf-8' });
}

/** Collapse every run of whitespace to one space. */
function flat(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** `major.minor` of a version value as one comparable number. */
function versionNumber(raw: string): number {
  const match = /^"?(\d+)\.(\d+)"?/.exec(raw);
  if (!match) throw new Error(`not a version: ${raw}`);
  return Number(match[1]) * 1000 + Number(match[2]);
}

/** A `version:` line's value and comment, the comment split at its first `(prev `. */
function versionComment(text: string): { version: number; head: string; comment: string } {
  const line = /^version:\s*"?([0-9.]+)"?[^#\n]*#(.*)$/m.exec(text);
  if (line === null) throw new Error('no commented version: line');
  const comment = line[2]!;
  const cut = comment.indexOf('(prev ');
  return { version: versionNumber(line[1]!), head: cut < 0 ? comment : comment.slice(0, cut), comment };
}

/** The leading comment block of a YAML file (before `name:`), `#` markers dropped, folded to one line. */
function headerComment(text: string): string {
  const end = text.search(/^name:/m);
  const block = text.slice(0, end < 0 ? undefined : end);
  return flat(block.replace(/^#\s?/gm, ''));
}

function phase(name: string): Phase {
  const workflow = loadWorkflowRegistryAtHead(ROOT).workflows.find((w) => w.name === 'dev-loop');
  if (workflow === undefined) throw new Error('dev-loop is not in the registry at HEAD');
  const found = workflow.phases.find((p) => p.name === name);
  if (found === undefined) throw new Error(`dev-loop has no phase '${name}' at HEAD`);
  return found;
}

/**
 * The raw line of dev-loop.yaml at HEAD, inside phase `phaseName`, that contains `needle` (the first such line), or ''
 * when no line does, so a missing declaration fails the assertion that reads it rather than the helper.
 */
function phaseLine(phaseName: string, needle: string): string {
  const text = atHead(DEV_LOOP_FILE);
  const start = text.indexOf(`  - name: ${phaseName}\n`);
  if (start < 0) throw new Error(`no phase ${phaseName} in dev-loop.yaml at HEAD`);
  const next = text.indexOf('\n  - name: ', start + 1);
  const block = text.slice(start, next === -1 ? undefined : next);
  return block.split('\n').find((l) => l.includes(needle)) ?? '';
}

describe('task-385 AC 5 — dev-loop.yaml 2.8: red is run by tester (dl-248 D6)', () => {
  it('red-first: `red` is run by tester, in a fresh session (mode absent)', () => {
    expect(phase('red').role).toBe('tester');
    expect(phase('red').mode).toBeUndefined();
  });

  it("red-first: the separation paragraph says `red` is `tester`'s, no longer `qa`'s", () => {
    const header = headerComment(atHead(DEV_LOOP_FILE));
    expect(header).toContain("`red` is `tester`'s");
    expect(header).not.toContain("`red` is `qa`'s");
  });

  it("red-first: `review`'s fallback is unchanged and its comment line names tester", () => {
    expect(phase('review').fallback).toEqual({ step: 'red', set_state: 'in-progress' });
    expect(phaseLine('review', 'fallback:')).toContain('tester');
  });

  it("red-first: red's sync line still says on the integration branch and dl-242, and cites dl-248 D12", () => {
    const line = phaseLine('red', SYNC);
    expect(line).toContain('on the integration branch');
    expect(line).toContain('dl-242');
    expect(line).toContain('dl-248 D12');
  });
});

describe("task-385 AC 5 — dev-loop.yaml 2.8: the reject path states D12's sync form, replacing dl-061 C.1", () => {
  const header = (): string => headerComment(atHead(DEV_LOOP_FILE));

  it('red-first: the paragraph opens naming C.1 as replaced by dl-248 D12', () => {
    expect(header()).toContain('The reject path (dl-061, ratified A.1, B.1; C.1 replaced by dl-248 D12).');
  });

  it("red-first: the approver's commit is the reject alone, run from their own terminal; an agent never runs it", () => {
    const text = header();
    expect(text).toContain("The approver's commit is the reject alone: the approver runs `memory.reject` from their own terminal; an agent never runs it");
    expect(text).toContain('the verb refuses an agent\'s session (spec-018 §3)');
  });

  it("red-first: `tester`'s first action writes one sync per linked bug, in D12's one fixed form", () => {
    const text = header();
    expect(text).toContain(
      "Back in `red`, `tester`'s first action writes one sync per bug in the task's `bug:` list, in one fixed form (dl-248 D12, replacing dl-061 C.1)",
    );
    expect(text).toContain('the subject `wf(bug): sync <bug-id> [in-review → in-progress]`');
    expect(text).toContain(
      "the body `Follows the reject <full 40-character sha of the reject> of <task-id>; red's first action (dl-061 A.1, B.1).`",
    );
    expect(text).toContain('no `Approver:` line');
    expect(text).toContain(
      "the agent's trailer pair `Co-Authored-By:` / `AI-Model:` (git-conventions §7), which the agent writes, as no command writes a `sync`",
    );
  });

  it('red-first: both stay committed on the integration branch; the paragraph no longer says one actor emits both commits', () => {
    const text = header();
    expect(text).toContain('Both are committed on the integration branch (dl-242)');
    expect(text).not.toMatch(/emits both commits/);
  });
});

describe('task-385 AC 5 — dev-loop.yaml 2.8: version and the unchanged shape', () => {
  it('red-first: `version:` is 2.8 or later, its newest clause names task-385 and dl-248, and it keeps the 2.7, 2.6 clauses and `prev 2.3`', () => {
    const { version, head, comment } = versionComment(atHead(DEV_LOOP_FILE));
    expect(version).toBeGreaterThanOrEqual(2008);
    expect(head).toContain('task-385');
    expect(head).toContain('dl-248');
    expect(comment).toContain('2.7 task-384');
    expect(comment).toContain('2.6 task-367');
    expect(comment).toContain('prev 2.3');
  });

  it('characterization: the phase names and their order are unchanged, and workflow show at HEAD reports no error', () => {
    const workflow = loadWorkflowRegistryAtHead(ROOT).workflows.find((w) => w.name === 'dev-loop');
    expect(workflow?.phases.map((p) => p.name)).toEqual(PHASES);
    const shown = workflowShowAtHead(ROOT, 'dev-loop');
    if (!shown.ok) throw new Error(`workflow show dev-loop failed: ${shown.error.message}`);
    expect(shown.value.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });
});

describe('task-385 AC 7 — the testing directive 1.5: T3 and T4 name tester (dl-248 D6)', () => {
  const testing = (): string => readFileSync(join(ROOT, TESTING_FILE), 'utf-8');

  it("red-first: T4 says `tester` fixes a wrong test; no \"`red` is `qa`'s\" and no \"where `qa` fixes it\" left", () => {
    const text = flat(testing());
    expect(text).toContain('where `tester` fixes it');
    expect(text).not.toContain("`red` is `qa`'s");
    expect(text).not.toContain('where `qa` fixes it');
  });

  it('red-first: `version:` is "1.5" or later, its newest clause names task-385 and dl-248 D6, and the line keeps task-349 and task-286', () => {
    const text = testing();
    const { version, head, comment } = versionComment(text.slice(0, text.indexOf('\n---', 4)));
    expect(version).toBeGreaterThanOrEqual(1005);
    expect(head).toContain('task-385');
    expect(head).toContain('dl-248 D6');
    expect(comment).toContain('task-349');
    expect(comment).toContain('task-286');
  });
});
