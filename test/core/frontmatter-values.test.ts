/**
 * task-394 (`bug-195`; spec-001 `template.frontmatter.values`, spec-010 § Validation rules, spec-008 `memory amend`) —
 * `memory submit`, `memory validate` and `memory amend` refuse a frontmatter value outside the set `memory.yaml`
 * declares for the field. Black-box: the REAL registered `CORE_MODULES` operations run on a throwaway git repository
 * seeded with this repository's `memory.yaml`, whose `task` type gains an optional second field, `tier: [gold, silver]`.
 *
 * - **AC 1 (red-first)**: a value outside the set is refused, naming the field and the allowed values (the message
 *   `value not allowed on <verb>: <field> <value as JSON> (allowed: <v1>, <v2>)`), nothing committed.
 * - **AC 1 (characterization)**: a value inside the set, and an absent or blank optional field, are not refused.
 * - **AC 1 (red-first)**: a malformed `values` key fails the load as `E_INVALID_MEMORY_YAML_SCHEMA` (see
 *   `schema-error-codes.test.ts`).
 *
 * Determinism (REQ-SYS-07): fixed fixtures, no clock or randomness in an assertion.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import type { CoreFn } from '../../src/core/registry';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';

const REPO_ROOT = join(__dirname, '..', '..');
/** A `dna.yaml` whose one member is the git identity the repository commits as (whichever identity the run has). */
const dnaFor = (repo: string): string => {
  const ident = /^(.*) <(.*)> \d+ [+-]\d{4}$/.exec(execFileSync('git', ['-C', repo, 'var', 'GIT_COMMITTER_IDENT'], { encoding: 'utf-8' }).trim());
  if (!ident) throw new Error('fixture bug: no committer identity');
  return APPROVER_DNA(ident[1] as string, ident[2] as string);
};
const APPROVER_DNA = (name: string, email: string): string => `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: ${JSON.stringify(name)}
      email: ${JSON.stringify(email)}
      roles: [ approver, developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

/** This repository's `memory.yaml`, the `task` type's value sets widened with an optional `tier` field. */
function memoryYamlWithTier(): string {
  const text = readFileSync(join(REPO_ROOT, '.wingfoil', 'memory.yaml'), 'utf-8');
  const marker = '          kind: [ feature, fix ]';
  if (!text.includes(marker)) throw new Error('fixture bug: the task type no longer declares kind: [ feature, fix ]');
  return text.replace(marker, `${marker}\n          tier: [ gold, silver ]`);
}

function taskDoc(id: string, status: string, fields: Record<string, string | null>, title = 'A task'): string {
  const extra = Object.entries(fields)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => `${key}: ${value}\n`)
    .join('');
  return `---
id: "${id}"
type: task
title: "${title}"
status: ${status}
release: "v0.4"
${extra}priority: "medium"
tags: []
ref: ""
bug: []
depends_on: []
tmpl_version: 260703
---

## Description

Real content.
`;
}

function operation<T>(name: string): CoreFn<unknown, T> {
  const op = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!op) throw new Error(`"${name}" is not registered on the memory module`);
  return op.fn as CoreFn<unknown, T>;
}
const gitOut = (repo: string, args: string[]): string => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' }).trim();
const pathOf = (id: string): string => `docs/04_memory/v0.4/${id}.md`;

describe('a frontmatter value outside its declared set is refused (task-394 AC 1, bug-195)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', memoryYamlWithTier());
    writeFixtureFile(repo, '.wingfoil/dna.yaml', dnaFor(repo));
  });
  afterEach(() => removeTempDir(repo));

  async function submitRefusal(id: string, doc: string): Promise<string> {
    writeFixtureFile(repo, pathOf(id), doc);
    commitAll(repo, 'seed');
    const before = gitOut(repo, ['rev-parse', 'HEAD']);
    const unchanged = snapshotPersistence(repo);
    const result = await operation('memorySubmit')({ root: repo, positional: id, positionals: [id] });
    expect(result.ok).toBe(false);
    if (result.ok) return '';
    expect(result.error.code).toBe('VALIDATION');
    expect(gitOut(repo, ['rev-parse', 'HEAD'])).toBe(before);
    assertPersistenceUnchanged(repo, unchanged);
    return result.error.message;
  }

  async function submitOk(id: string, doc: string): Promise<void> {
    writeFixtureFile(repo, pathOf(id), doc);
    commitAll(repo, 'seed');
    const result = await operation('memorySubmit')({ root: repo, positional: id, positionals: [id] });
    expect(result.ok ? null : result.error.message).toBeNull();
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe(`wf(task): submit ${id}`);
  }

  it('red: `kind: "bogus"` names the field, the value and the allowed values', async () => {
    expect(await submitRefusal('task-901-bogus', taskDoc('task-901-bogus', 'draft', { kind: '"bogus"' }))).toBe(
      'value not allowed on submit: kind "bogus" (allowed: feature, fix)',
    );
  });

  it('red: the comparison is exact — case matters and nothing is trimmed', async () => {
    expect(await submitRefusal('task-902-case', taskDoc('task-902-case', 'draft', { kind: '"Feature"' }))).toBe(
      'value not allowed on submit: kind "Feature" (allowed: feature, fix)',
    );
  });

  it('red: a number is refused, shown as JSON', async () => {
    expect(await submitRefusal('task-903-number', taskDoc('task-903-number', 'draft', { kind: '7' }))).toBe(
      'value not allowed on submit: kind 7 (allowed: feature, fix)',
    );
  });

  it('red: two bad fields are joined by ", " in declared order', async () => {
    const message = await submitRefusal('task-904-two', taskDoc('task-904-two', 'draft', { tier: '"bronze"', kind: '"bogus"' }));
    expect(message).toBe('value not allowed on submit: kind "bogus" (allowed: feature, fix), tier "bronze" (allowed: gold, silver)');
  });

  it('red: an optional field that is not in `required` is checked when it carries a value', async () => {
    expect(await submitRefusal('task-905-tier', taskDoc('task-905-tier', 'draft', { kind: '"fix"', tier: '"bronze"' }))).toBe(
      'value not allowed on submit: tier "bronze" (allowed: gold, silver)',
    );
  });

  it('red: a missing field and a bad value are reported together, the clauses joined by "; "', async () => {
    const message = await submitRefusal('task-906-both', taskDoc('task-906-both', 'draft', { kind: '"bogus"' }, ''));
    expect(message).toBe('missing required field on submit: title; value not allowed on submit: kind "bogus" (allowed: feature, fix)');
  });

  it('red: `memory validate` reports the same finding and writes nothing', async () => {
    writeFixtureFile(repo, pathOf('task-907-validate'), taskDoc('task-907-validate', 'draft', { kind: '"bogus"' }));
    commitAll(repo, 'seed');
    const unchanged = snapshotPersistence(repo);
    const result = await operation<{ findings: { message: string }[] }>('memoryValidate')({
      root: repo,
      positional: 'task-907-validate',
      positionals: ['task-907-validate'],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.findings.map((finding) => finding.message)).toContain('value not allowed on submit: kind "bogus" (allowed: feature, fix)');
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red: `memory amend` past the initial state refuses a value outside the set, nothing committed', async () => {
    const id = 'task-908-amend';
    writeFixtureFile(repo, pathOf(id), taskDoc(id, 'done', { kind: '"fix"' }));
    commitAll(repo, 'seed');
    const before = gitOut(repo, ['rev-parse', 'HEAD']);
    writeFixtureFile(repo, pathOf(id), taskDoc(id, 'done', { kind: '"bogus"' }));
    const result = await operation('memoryAmend')({ root: repo, positional: id, options: { reason: 'r' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe('value not allowed on amend: kind "bogus" (allowed: feature, fix)');
    expect(gitOut(repo, ['rev-parse', 'HEAD'])).toBe(before);
  });

  it('characterization: a value inside the set submits as today', async () => {
    await submitOk('task-910-ok', taskDoc('task-910-ok', 'draft', { kind: '"fix"', tier: '"gold"' }));
  });

  it('characterization: an absent optional field is not refused', async () => {
    await submitOk('task-911-no-tier', taskDoc('task-911-no-tier', 'draft', { kind: '"feature"' }));
  });

  it('characterization: a blank optional field is not refused', async () => {
    await submitOk('task-912-blank-tier', taskDoc('task-912-blank-tier', 'draft', { kind: '"feature"', tier: '""' }));
  });

  it('characterization: a null optional field is not refused', async () => {
    await submitOk('task-913-null-tier', taskDoc('task-913-null-tier', 'draft', { kind: '"feature"', tier: 'null' }));
  });

  it('characterization: a type with no `values` is not restricted', async () => {
    const id = 'bug-901-free';
    writeFixtureFile(
      repo,
      `docs/04_memory/bugs/${id}.md`,
      `---\nid: "${id}"\ntype: bug\ntitle: "A bug"\nstatus: draft\nseverity: "whatever-goes"\n---\n\nBody.\n`,
    );
    commitAll(repo, 'seed');
    const result = await operation('memorySubmit')({ root: repo, positional: id, positionals: [id] });
    expect(result.ok ? '' : result.error.message).not.toMatch(/value not allowed/);
  });
});

/**
 * task-394 AC 1, the list and not-applicable cases of the design's table: a `release`-shaped type whose `features`
 * field is a list (`lists`) and whose `pillar` may hold `"n/a — <reason>"` (`not_applicable_allowed`), both with a
 * declared value set.
 */
describe('value sets on a list field and on a not-applicable field (task-394 AC 1, bug-195)', () => {
  const YAML = `version: 1
types:
  release:
    path: "docs/memory/planning/{id}.md"
    template:
      file: "memory/templates/release.md"
      frontmatter:
        required: [title, pillar, features]
        not_applicable_allowed: [pillar]
        lists: [features]
        values:
          pillar: [alpha, beta]
          features: [f1, f2]
    states:
      sequence: [draft, planning, in-development]
      waiting: [planning]
`;
  const ID = 'patch-v0.9.1';
  const doc = (pillar: string, features: string): string => `---
id: "${ID}"
type: release
title: "A patch"
status: draft
pillar: ${pillar}
features: ${features}
tmpl_version: 260703
---

Body.
`;
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', dnaFor(repo));
  });
  afterEach(() => removeTempDir(repo));

  const submit = async (pillar: string, features: string) => {
    writeFixtureFile(repo, `docs/memory/planning/${ID}.md`, doc(pillar, features));
    commitAll(repo, 'seed');
    return operation('memorySubmit')({ root: repo, positional: ID, positionals: [ID] });
  };

  it('red: a bad entry in a list-valued field is refused, naming the field, the entry and the allowed values', async () => {
    const before = (): string => gitOut(repo, ['rev-parse', 'HEAD']);
    const result = await submit('"alpha"', '["f1", "zzz"]');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(result.error.message).toMatch(/^value not allowed on submit: features /);
    expect(result.error.message).toContain('zzz');
    expect(result.error.message).toContain('(allowed: f1, f2)');
    expect(result.error.message).not.toContain('pillar');
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe('seed');
    expect(before()).toBe(gitOut(repo, ['rev-parse', 'HEAD']));
  });

  it('characterization: an empty list on a list field is accepted', async () => {
    const result = await submit('"alpha"', '[]');
    expect(result.ok ? null : result.error.message).toBeNull();
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe(`wf(release): submit ${ID}`);
  });

  it('characterization: a list whose entries are all in the set is accepted', async () => {
    const result = await submit('"beta"', '["f2", "f1"]');
    expect(result.ok ? null : result.error.message).toBeNull();
  });

  it('characterization: an accepted "n/a — <reason>" value is not checked against the set', async () => {
    const result = await submit('"n/a — a patch has no pillar"', '[]');
    expect(result.ok ? null : result.error.message).toBeNull();
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe(`wf(release): submit ${ID}`);
  });
});
