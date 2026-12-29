/**
 * task-405 (AC 4, AC 5, `dl-194`, `spec-022` §2): `memory submit` and `memory amend` scan the document they commit with
 * the `spec-007` patterns. A blocking finding refuses the operation (`VALIDATION`, exit 1) before anything is written,
 * naming path, line and pattern and never the matched text; a warning finding is reported on the result's warnings and
 * the commit is made; a fenced example and a placeholder are not reported. There is no warn-only mode.
 *
 * Black-box through the registered `CORE_MODULES` operations, on throwaway temp git repos. Every secret-shaped value
 * comes from `../validation/helpers/secret-fixtures` (`security-secrets` S1, `dl-122`).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import type { CoreFn } from '../../src/core/registry';
import { exitCodeForResult } from '../../src/core/exit-code';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { FAKE_API_KEY_ASSIGNMENT } from '../validation/helpers/secret-fixtures';

const MEMORY_YAML = `version: 1
defaults:
  states:
    sequence: [draft, pending, approved]
    gates:
      pending: { reject: draft }
types:
  task:
    path: "docs/memory/{release}/{id}.md"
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
  tech-spec:
    path: "docs/memory/specs/{id}.md"
    amendable: true
    template:
      file: "memory/templates/tech-spec.md"
      frontmatter:
        required: [title, scope]
        not_applicable_allowed: [scope]
    states:
      sequence: [draft, pending, approved, superseded]
      gates:
        pending: { reject: draft }
      waiting: [approved]
`;

const TEST_EMAIL = 'wf-test@example.invalid';
const TEST_NAME = 'WingFoil Test';

const APPROVER_DNA = `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: ${TEST_NAME}
      email: ${TEST_EMAIL}
      roles: [ approver, developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

interface Value {
  readonly id: string;
  readonly path: string;
  readonly from: string;
  readonly to: string;
}

function operationFn(name: string): CoreFn<unknown, Value> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`"${name}" is not registered on the memory module`);
  return operation.fn as CoreFn<unknown, Value>;
}
const submit = (): CoreFn<unknown, Value> => operationFn('memorySubmit');
const amend = (): CoreFn<unknown, Value> => operationFn('memoryAmend');

const gitOut = (repo: string, args: string[]): string => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' }).trim();
const head = (repo: string): string => gitOut(repo, ['rev-parse', 'HEAD']);
const read = (repo: string, path: string): string => readFileSync(join(repo, path), 'utf-8');

function taskDoc(id: string, status: string, body: string): string {
  return `---
id: "${id}"
type: task
title: "A task"
status: ${status}
release: "v0.2"
tmpl_version: 260703
---

## Description

${body}`;
}

function specDoc(id: string, status: string, body: string): string {
  return `---
id: "${id}"
type: tech-spec
title: "A spec"
status: ${status}
scope: "src/x"
tmpl_version: 260703
---

## Specification

${body}`;
}

const TASK_A = 'docs/memory/v0.2/task-101.md';
const TASK_B = 'docs/memory/v0.2/task-102.md';
const SPEC = 'docs/memory/specs/spec-001.md';

/** The 1-based line of `needle` in `text`. */
function lineOf(text: string, needle: string): number {
  const index = text.split('\n').findIndex((line) => line.includes(needle));
  if (index === -1) throw new Error(`fixture bug: ${needle} not in the document`);
  return index + 1;
}

const WARN_LINE = 'auth: fakeFAKEfakeFAKEfakeFAKEfakeFAKE1234';
const CREDENTIAL_VALUE = 'sk_live_fake1234567890abcdef';

describe('memory submit scans the document it commits (task-405 AC 4, AC 5, dl-194, spec-022 §2)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, TASK_A, taskDoc('task-101', 'draft', 'Real content.\n'));
    writeFixtureFile(repo, TASK_B, taskDoc('task-102', 'draft', 'Real content.\n'));
    commitAll(repo, 'seed');
  });

  afterEach(() => removeTempDir(repo));

  it('AC 4: a blocking finding refuses the submit (exit 1), names path, line and pattern, never the value, and writes nothing', async () => {
    const edited = taskDoc('task-101', 'draft', `Real content.\n\n${FAKE_API_KEY_ASSIGNMENT}\n`);
    writeFileSync(join(repo, TASK_A), edited);
    const before = head(repo);

    const result = await submit()({ root: repo, positional: 'task-101' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toContain(`${TASK_A}:${lineOf(edited, FAKE_API_KEY_ASSIGNMENT)}: secret pattern generic-api-key-assignment (spec-007)`);
    expect(result.error.message).not.toContain(CREDENTIAL_VALUE);
    expect(head(repo)).toBe(before);
    expect(read(repo, TASK_A)).toBe(edited);
    expect(gitOut(repo, ['rev-list', '--count', `${before}..HEAD`])).toBe('0');
  });

  it('AC 4: `memory submit` takes one document per call (dl-082): a blocking finding refuses that call only, and the clean document submits alone', async () => {
    writeFileSync(join(repo, TASK_B), taskDoc('task-102', 'draft', `${FAKE_API_KEY_ASSIGNMENT}\n`));
    const before = head(repo);

    const refused = await submit()({ root: repo, positional: 'task-102' });

    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.code).toBe('VALIDATION');
    expect(refused.error.message).toContain(`${TASK_B}:`);
    expect(refused.error.message).not.toContain(CREDENTIAL_VALUE);
    expect(head(repo)).toBe(before);

    const accepted = await submit()({ root: repo, positional: 'task-101' });
    expect(accepted.ok).toBe(true);
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe('wf(task): submit task-101');
  });

  it('AC 4: the same line inside an `<!-- example -->` fence is exempt, and the submit is made', async () => {
    writeFileSync(join(repo, TASK_A), taskDoc('task-101', 'draft', `<!-- example -->\n\`\`\`\n${FAKE_API_KEY_ASSIGNMENT}\n\`\`\`\n`));
    const result = await submit()({ root: repo, positional: 'task-101' });
    expect(result.ok).toBe(true);
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe('wf(task): submit task-101');
  });

  it('AC 5: a warning finding is reported without the matched text, and the commit is made', async () => {
    const edited = taskDoc('task-101', 'draft', `${WARN_LINE}\n`);
    writeFileSync(join(repo, TASK_A), edited);
    const before = head(repo);

    const result = await submit()({ root: repo, positional: 'task-101' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(exitCodeForResult(result)).toBe(0);
    expect(result.warnings).toEqual([`${TASK_A}:${lineOf(edited, WARN_LINE)}: secret pattern generic-high-entropy-string (spec-007, warn)`]);
    expect(gitOut(repo, ['rev-list', '--count', `${before}..HEAD`])).toBe('1');
    expect(gitOut(repo, ['show', `HEAD:${TASK_A}`])).toContain(WARN_LINE);
  });

  it('a clean document submits with no warning', async () => {
    const result = await submit()({ root: repo, positional: 'task-101' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings ?? []).toEqual([]);
  });
});

describe('memory amend scans the document it commits (task-405 AC 4, AC 5, dl-194, spec-022 §2)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', APPROVER_DNA);
    writeFixtureFile(repo, SPEC, specDoc('spec-001', 'approved', 'Original body.\n'));
    commitAll(repo, 'seed');
  });

  afterEach(() => removeTempDir(repo));

  it('AC 4: a blocking finding in the edit refuses the amend (exit 1), names path, line and pattern, and commits nothing', async () => {
    const edited = specDoc('spec-001', 'approved', `Corrected.\n\n${FAKE_API_KEY_ASSIGNMENT}\n`);
    writeFileSync(join(repo, SPEC), edited);
    const before = head(repo);

    const result = await amend()({ root: repo, positional: 'spec-001', options: { reason: 'r' } });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toContain(`${SPEC}:${lineOf(edited, FAKE_API_KEY_ASSIGNMENT)}: secret pattern generic-api-key-assignment (spec-007)`);
    expect(result.error.message).not.toContain(CREDENTIAL_VALUE);
    expect(head(repo)).toBe(before);
    expect(read(repo, SPEC)).toBe(edited);
  });

  it('AC 5: a warning finding is reported, and the amend is committed', async () => {
    const edited = specDoc('spec-001', 'approved', `${WARN_LINE}\n`);
    writeFileSync(join(repo, SPEC), edited);
    const before = head(repo);

    const result = await amend()({ root: repo, positional: 'spec-001', options: { reason: 'r' } });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([`${SPEC}:${lineOf(edited, WARN_LINE)}: secret pattern generic-high-entropy-string (spec-007, warn)`]);
    expect(gitOut(repo, ['rev-list', '--count', `${before}..HEAD`])).toBe('1');
  });
});
