/**
 * task-393 AC 1 (`bug-503`) — a governed verb refuses an id that two or more files committed at `HEAD`
 * declare, naming every file in path order, before it writes anything (`spec-006` §6 item 1, as revised;
 * the message is the one the task's design pins, `spec-008` §6).
 *
 * Black-box, from the task's acceptance criteria and the design's pinned messages: the registered
 * operations on throwaway repositories. Deterministic (REQ-SYS-07): fixed fixtures, fixed order.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';

const MEMORY_YAML = `version: 1
defaults:
  states:
    sequence: [draft, pending, approved]
    gates:
      pending: { reject: draft }
types:
  task:
    path: "docs/memory/{release}/{id}.md"
    amendable: true
    template:
      file: "memory/templates/task.md"
      frontmatter:
        required: [title, release]
    states:
      sequence: [draft, pending, backlog, in-progress, in-review, approved, done]
      gates:
        pending: { reject: draft }
        in-review: { reject: in-progress }
      waiting: [backlog, approved]
      returns: { in-progress: backlog }
`;

const DNA = `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Claude Code
      email: 352896614+wingfoil-dev@users.noreply.github.com
      roles: [ approver, developer ]
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ approver, developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

function taskDoc(id: string, status: string): string {
  return `---\nid: "${id}"\ntype: task\ntitle: "A task"\nstatus: ${status}\nrelease: "v0.2"\ntmpl_version: 260703\n---\n\n## Description\n\nReal content.\n`;
}

type AnyFn = CoreFn<unknown, unknown>;

function memoryOp(name: string): AnyFn {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${name}" operation not registered on the memory module`);
  return operation.fn as AnyFn;
}

const head = (repo: string): string => execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf-8' }).trim();

const ORIGINAL = 'docs/memory/v0.2/task-1-a.md';
const COPY = 'docs/memory/v0.1/copy.md';

const VERBS: ReadonlyArray<{ verb: string; status: string; options: Record<string, unknown> }> = [
  { verb: 'memorySubmit', status: 'draft', options: {} },
  { verb: 'memoryApprove', status: 'pending', options: { reason: 'ok' } },
  { verb: 'memoryReject', status: 'pending', options: { reason: 'no' } },
  { verb: 'memoryDeprecate', status: 'pending', options: { reason: 'gone' } },
  { verb: 'memoryPark', status: 'in-progress', options: { reason: 'later' } },
  { verb: 'memoryAmend', status: 'approved', options: { reason: 'fix' } },
];

describe('a governed verb refuses an id two committed files declare (task-393 AC 1, bug-503)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA);
  });
  afterEach(() => removeTempDir(repo));

  it.each(VERBS)('$verb refuses, naming both files in path order, and writes nothing', async ({ verb, status, options }) => {
    writeFixtureFile(repo, ORIGINAL, taskDoc('task-1-a', status));
    writeFixtureFile(repo, COPY, taskDoc('task-1-a', status));
    commitAll(repo, 'seed');
    if (verb === 'memoryAmend') {
      writeFileSync(join(repo, ORIGINAL), `${readFileSync(join(repo, ORIGINAL), 'utf-8')}\nAn amendment.\n`, 'utf-8');
    }
    const before = head(repo);
    const unchanged = snapshotPersistence(repo);

    const result = await memoryOp(verb)({ root: repo, positional: 'task-1-a', options });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.code).toBe('CONFLICT');
    expect(result.error.message).toContain(`2 files committed at HEAD declare this id: ${COPY}, ${ORIGINAL}.`);
    expect(result.error.message).toContain('An id names one element: remove the extra file or give it its own id, commit that, then retry.');
    expect(head(repo)).toBe(before);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('the refusal names a copy kept under another file name', async () => {
    writeFixtureFile(repo, ORIGINAL, taskDoc('task-1-a', 'pending'));
    writeFixtureFile(repo, 'docs/notes/anything-else.md', taskDoc('task-1-a', 'pending'));
    commitAll(repo, 'seed');
    const result = await memoryOp('memoryApprove')({ root: repo, positional: 'task-1-a', options: { reason: 'ok' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('docs/memory/v0.2/task-1-a.md');
    expect(result.error.message).toContain('docs/notes/anything-else.md');
  });

  it('by a short reference whose every candidate carries one id, the duplicate refusal replaces "ambiguous reference"', async () => {
    writeFixtureFile(repo, ORIGINAL, taskDoc('task-1-a', 'pending'));
    writeFixtureFile(repo, COPY, taskDoc('task-1-a', 'pending'));
    commitAll(repo, 'seed');
    const result = await memoryOp('memoryApprove')({ root: repo, positional: 'task-1', options: { reason: 'ok' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('CONFLICT');
    expect(result.error.message).toContain('2 files committed at HEAD declare this id');
    expect(result.error.message).not.toContain('ambiguous reference');
  });

  it('characterization: two different ids sharing a short reference still give "ambiguous reference"', async () => {
    writeFixtureFile(repo, ORIGINAL, taskDoc('task-1-a', 'pending'));
    writeFixtureFile(repo, 'docs/memory/v0.2/task-1-b.md', taskDoc('task-1-b', 'pending'));
    commitAll(repo, 'seed');
    const result = await memoryOp('memoryApprove')({ root: repo, positional: 'task-1', options: { reason: 'ok' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toContain('ambiguous reference');
  });

  it('characterization: an untracked copy does not refuse, and the committed file is the one changed', async () => {
    writeFixtureFile(repo, ORIGINAL, taskDoc('task-1-a', 'pending'));
    commitAll(repo, 'seed');
    writeFixtureFile(repo, COPY, taskDoc('task-1-a', 'pending'));
    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-1-a', options: { reason: 'gone' } });
    expect(result.ok).toBe(true);
    const changed = execFileSync('git', ['-C', repo, 'diff', '--name-only', 'HEAD~1', 'HEAD'], { encoding: 'utf-8' }).trim();
    expect(changed).toBe(ORIGINAL);
    expect(readFileSync(join(repo, COPY), 'utf-8')).toContain('status: pending');
  });
});
