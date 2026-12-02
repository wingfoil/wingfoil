/**
 * task-384 AC 2 (`dl-242` Q1 (a), Q3 (i); approver rulings D1–D7 at the design gate, 2026-12-02) — `dev-loop.yaml`
 * 2.7: `start`, `review` and `red` write their records and syncs on the integration branch; `done` is the merge of the
 * approved head, `element.set_state(done)`, `bug.sync_state(for_each: task.bug)` and `git.remove_worktree`;
 * `memory.approve` moves to `review` as the record of its approver gate; `retrospective.present` is read on the line
 * after the merge; the failed-merge fallback starts from `approved`. With D5: `workflows/bindings.yaml` 3.4, whose
 * `git.merge(to: integration_branch, ff: false)` comment names the head the approve names.
 *
 * Read **as `HEAD` holds it** (`loadWorkflowRegistryAtHead`, `workflowShowAtHead`, `git show HEAD:`), like
 * `test/core/dev-loop-v2-6.test.ts`. Comments and descriptions are compared with their whitespace folded; version pins
 * are "≥" plus the newest clause naming the task (`bug-314`). `dev-loop.yaml`'s version comment adds each clause in
 * front, `;`-separated, before the one `(prev 2.3 …` it keeps (as 2.5 and 2.6 did, which
 * `test/core/dev-loop-v2-4.test.ts` and `-v2-6` pin through the text before that `(prev `); `bindings.yaml`'s is a
 * cumulative list whose newest clause comes last.
 *
 * - red-first: the four action lists, the raw comment lines of the record actions, the two descriptions, the header
 *   paragraph, the versions, the `bindings.yaml` comment line (D5);
 * - characterization: the seven phase names in order and no error diagnostic from `workflow show` at `HEAD`; the pinned
 *   build's `workflow show dev-loop --format json` lists the seven phases with no error diagnostic (`dl-205`). Both pass
 *   before and after the change.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { loadWorkflowRegistryAtHead } from '../../src/core';
import { workflowShowAtHead } from '../../src/core/workflow-list-show';
import type { Phase } from '../../src/workflow/schema';
import { spawnCapture } from '../cli/helpers/spawn-cli';

const ROOT = join(__dirname, '..', '..');
const DEV_LOOP_FILE = '.wingfoil/workflows/custom/dev-loop.yaml';
const BINDINGS_FILE = '.wingfoil/workflows/bindings.yaml';
const PINNED_CLI = join('node_modules', 'wingfoil-released', 'dist', 'cli.js');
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

describe('task-384 AC 2 — dev-loop.yaml 2.7: the action lists (dl-242 Q1 (a), Q3 (i))', () => {
  it('red-first: `start` writes the record and the sync first, then cuts the branch and the worktree', () => {
    expect(phase('start').actions).toEqual([
      'element.set_state(in-progress)',
      SYNC,
      'git.create_branch(task: "{task.id}")',
      'git.create_worktree(task: "{task.id}")',
    ]);
  });

  it('red-first: `review` ends with `memory.approve`, the record of its approver gate; its approval and fallback are unchanged', () => {
    const review = phase('review');
    expect(review.actions).toEqual(['tests.bdd.run', 'memory.submit', SYNC, 'memory.approve']);
    expect(review.approval).toEqual({ by_role: 'approver' });
    expect(review.fallback).toEqual({ step: 'red', set_state: 'in-progress' });
  });

  it('red-first: `done` is the merge of the approved head, set_state(done), the sync and the worktree removal; its fallback is unchanged', () => {
    const done = phase('done');
    expect(done.actions).toEqual([
      'git.merge(to: integration_branch, ff: false)',
      'element.set_state(done)',
      SYNC,
      'git.remove_worktree',
    ]);
    expect(done.fallback).toEqual({ step: 'red', set_state: 'in-progress' });
  });

  it("characterization: `red`'s actions are unchanged", () => {
    expect(phase('red').actions).toEqual([SYNC, 'git.merge(from: integration_branch)', 'agent.execute']);
  });
});

describe('task-384 AC 2 — dev-loop.yaml 2.7: the comment of each record action names the line (raw lines at HEAD)', () => {
  it.each([
    ['start', 'element.set_state(in-progress)'],
    ['start', SYNC],
    ['red', SYNC],
    ['review', 'memory.submit'],
    ['review', SYNC],
    ['done', 'element.set_state(done)'],
    ['done', SYNC],
  ])('red-first: %s\'s `%s` line says "on the integration branch" and cites dl-242', (phaseName, action) => {
    const line = phaseLine(phaseName, action);
    expect(line).toContain('on the integration branch');
    expect(line).toContain('dl-242');
  });

  it("red-first: `review`'s `memory.approve` line names the full sha and dl-242", () => {
    const line = phaseLine('review', 'memory.approve');
    expect(line).toContain('full sha');
    expect(line).toContain('dl-242');
  });

  it("red-first: `done`'s merge line cites dl-242 Q1 (a)", () => {
    expect(phaseLine('done', 'git.merge(to: integration_branch, ff: false)')).toContain('dl-242 Q1 (a)');
  });

  it("red-first: `done`'s retrospective.present line says it is read after the merge", () => {
    expect(phaseLine('done', 'retrospective.present')).toContain('after the merge');
  });

  it("red-first: `done`'s fallback line says the edge starts from `approved`, no longer from `done`", () => {
    const line = phaseLine('done', 'fallback:');
    expect(line).toContain('starts from `approved`');
    expect(line).not.toContain('starts from `done`');
  });
});

describe('task-384 AC 2 — dev-loop.yaml 2.7: descriptions, header and version', () => {
  it('red-first: `start`\'s description says on its integration branch (dl-242); `done`\'s says it merges exactly the approved head', () => {
    expect(flat(phase('start').description ?? '')).toContain('on its integration branch (dl-242)');
    expect(flat(phase('done').description ?? '')).toContain('merge exactly the approved head');
  });

  it('red-first: the header says where the records are committed, and the fallback edge is `approved → in-progress` since 2.7', () => {
    const header = headerComment(atHead(DEV_LOOP_FILE));
    expect(header).toContain('Where the records are committed (dl-242');
    expect(header).toContain('never on `task/{task.id}`');
    expect(header).toContain('never changes the task file\'s frontmatter');
    expect(header).toContain('Both are committed on the integration branch (dl-242)');
    expect(header).toContain('`approved → in-progress` since 2.7');
    expect(header).not.toContain('`done → in-progress` since 2.0');
  });

  it('red-first: `version:` is 2.7 or later, its newest clause names task-384 and dl-242, and it keeps the 2.6 clause and `prev 2.3`', () => {
    const { version, head, comment } = versionComment(atHead(DEV_LOOP_FILE));
    expect(version).toBeGreaterThanOrEqual(2007);
    expect(head).toContain('task-384');
    expect(head).toContain('dl-242');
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

  it('characterization: `workflow show dev-loop --format json` on the pinned build lists the seven phases, no error diagnostic', () => {
    const run = spawnCapture(process.execPath, [PINNED_CLI, 'workflow', 'show', 'dev-loop', '--format', 'json'], { cwd: ROOT });
    expect(run.status).toBe(0);
    const shown = JSON.parse(run.stdout) as { workflow: { phases: { name: string }[] }; diagnostics: { severity: string }[] };
    expect(shown.workflow.phases.map((p) => p.name)).toEqual(PHASES);
    expect(shown.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });
});

describe('task-384 D5 — bindings.yaml 3.4: the git.merge comment names the head the approve names', () => {
  it('red-first: the `git.merge(to: integration_branch, ff: false)` comment line names the head the approve names, no longer the task branch', () => {
    const line = atHead(BINDINGS_FILE)
      .split('\n')
      .find((l) => l.trimStart().startsWith('# git.merge(to: integration_branch, ff: false)'));
    expect(line).toBeDefined();
    expect(line).toContain('the head the approve names');
    expect(line).not.toContain('`git merge --no-ff` the task branch');
  });

  it('red-first: `version:` is 3.4 or later, keeps the 3.3 task-366 clause and gains a later 3.4 task-384 clause naming dl-242', () => {
    const line = /^version:\s*"?([0-9.]+)"?\s*#(.*)$/m.exec(atHead(BINDINGS_FILE));
    expect(line).not.toBeNull();
    expect(versionNumber(line![1] ?? '')).toBeGreaterThanOrEqual(3004);
    const comment = line![2] ?? '';
    const previous = comment.indexOf('3.3 task-366');
    const newest = comment.indexOf('3.4 task-384');
    expect(previous).toBeGreaterThanOrEqual(0);
    expect(newest).toBeGreaterThan(previous);
    expect(comment.slice(newest)).toContain('dl-242');
  });
});
