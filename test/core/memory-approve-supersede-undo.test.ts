/**
 * task-393, third reject (2026-12-23), finding (1): `memory approve` of an element whose `supersedes:` names another
 * one commits the approve, then the finalize of the superseded document. When that second commit is undone or refused
 * and the superseded document cannot be written back, the operation must not throw a raw error: it answers with the
 * approve that was committed (its commit), the file that could not be written and why, and what completes the pair,
 * with no absolute path.
 *
 * Black-box: the registered `memoryApprove` on a throwaway repository, with hooks. POSIX-only (a shebang and the
 * executable bit). Deterministic (REQ-SYS-07): fixed fixtures and order.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1
types:
  adr:
    path: "docs/adrs/{id}.md"
    states:
      sequence: [draft, pending, accepted, superseded]
      gates:
        pending: { reject: draft }
      waiting: [accepted]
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
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ approver, developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

const ADR_A = 'docs/adrs/adr-1-old.md';
const ADR_B = 'docs/adrs/adr-2-new.md';
const itOnPosix = process.platform === 'win32' ? it.skip : it;

function adr(id: string, status: string, supersedes: string): string {
  return `---\nid: "${id}"\ntype: adr\ntitle: "${id}"\nstatus: ${status}\nsupersedes: ${supersedes}\ntmpl_version: 260703\n---\n\n## Body\n\nReal content.\n`;
}

const approve = CORE_MODULES.find((module) => module.name === 'memory')?.operations['memoryApprove']?.fn as CoreFn<unknown, unknown>;

function gitOut(repo: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' }).trim();
}

describe('memory approve with supersedes: the superseded file cannot be written back after the second commit is undone (task-393, third review, finding 1)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA);
    writeFixtureFile(repo, ADR_A, adr('adr-1-old', 'accepted', '""'));
    writeFixtureFile(repo, ADR_B, adr('adr-2-new', 'pending', '"adr-1-old"'));
    commitAll(repo, 'seed');
  });
  afterEach(() => removeTempDir(repo));

  function hook(name: string, body: string): void {
    const file = join(repo, '.git', 'hooks', name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`, 'utf-8');
    chmodSync(file, 0o755);
  }

  itOnPosix('answers with the approve commit, the file and what completes the pair, and does not throw nor name an absolute path', async () => {
    // The second commit (the old ADR staged) gains a file from the pre-commit hook: its scope check refuses and it is
    // undone. The post-commit hook then turns the old ADR's path into a directory, so writing it back fails.
    hook('pre-commit', `if git diff --cached --name-only | grep -q adr-1-old; then printf 'x\\n' > stow.txt; git add -- stow.txt; fi`);
    hook('post-commit', `if git log -1 --format=%s | grep -q '^wf(adr): finalize'; then rm -f "${ADR_A}"; mkdir "${ADR_A}"; fi`);

    let result: Awaited<ReturnType<typeof approve>> | undefined;
    let thrown: unknown;
    try {
      result = await approve({ root: repo, positional: 'adr-2-new', options: { reason: 'replaces adr-1' } });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeUndefined();

    const tip = gitOut(repo, ['rev-parse', 'HEAD']);
    expect(gitOut(repo, ['log', '-1', '--format=%s'])).toBe('wf(adr): approve adr-2-new [pending → accepted]');

    expect(result?.ok).toBe(false);
    if (!result || result.ok) return;
    expect(exitCodeForResult(result)).toBe(1);
    const message = result.error.message;
    expect(message).toContain('adr-2-new');
    expect(message).toMatch(/committed/);
    expect(message).toContain(tip.slice(0, 7));
    expect(message).toContain(ADR_A);
    expect(message).toContain('git commit');
    expect(message).not.toContain(repo);
  });
});
