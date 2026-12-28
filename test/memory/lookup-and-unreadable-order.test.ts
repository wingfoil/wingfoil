/**
 * task-393 AC 4 and AC 5.
 *
 * AC 4 (`bug-512`): `loadTypeDocumentCopiesAtRevs` reports an unreadable document once per (blob, path), so the
 * read orders `a,b` and `b,a` both name every unreadable path, in path order, whatever the parse cache holds.
 *
 * AC 5 (`bug-211`): a transition's lookup stops reading at its match: with a `git` wrapper first on `PATH` that
 * records the standard input of `git cat-file`, a transition on an early id requests no object of a document that
 * does not hold the id. A missing id keeps `document not found: <id>` and still names every unreadable document.
 *
 * Black-box; throwaway repositories; deterministic (REQ-SYS-07).
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import { loadMemoryYaml } from '../../src/core/loaders';
import { loadTypeDocumentCopiesAtRevs } from '../../src/memory/query';
import type { Diagnostic } from '../../src/validation';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1
types:
  task:
    path: "docs/memory/{release}/{id}.md"
    template:
      file: "memory/templates/task.md"
      frontmatter:
        required: [title, release]
    states:
      sequence: [draft, pending, approved]
      gates:
        pending: { reject: draft }
`;

const BROKEN = '---\nid: [unclosed\n---\n\nBroken.\n';

function taskDoc(id: string, status: string): string {
  return `---\nid: "${id}"\ntype: task\ntitle: "A task"\nstatus: ${status}\nrelease: "v0.2"\ntmpl_version: 260703\n---\n\n## Description\n\nReal content.\n`;
}

function git(repo: string, args: readonly string[]): string {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' }).trim();
}

describe('loadTypeDocumentCopiesAtRevs reports every unreadable path whatever the read order (task-393 AC 4, bug-512)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, 'docs/memory/r1/x.md', BROKEN);
    commitAll(repo, 'first');
    git(repo, ['tag', 'one']);
    writeFixtureFile(repo, 'docs/memory/r1/x.md', taskDoc('task-1', 'draft'));
    writeFixtureFile(repo, 'docs/memory/r9/y.md', BROKEN);
    commitAll(repo, 'second');
  });
  afterEach(() => removeTempDir(repo));

  /** Same blob at two paths on two refs: r1/x.md on `one`, r1/x.md replaced and r9/y.md added on HEAD. */
  function reported(order: readonly string[]): string[] {
    const files: string[] = [];
    loadTypeDocumentCopiesAtRevs(repo, order, loadMemoryYaml(repo), 'task', {
      onDiagnostic: (diagnostic: Diagnostic) => files.push(diagnostic.file),
    });
    return files;
  }

  it('the orders one,HEAD and HEAD,one name the same paths, in path order, each once', () => {
    const expected = ['docs/memory/r1/x.md', 'docs/memory/r9/y.md'];
    expect(reported(['one', 'HEAD'])).toEqual(expected);
    expect(reported(['HEAD', 'one'])).toEqual(expected);
  });

  it('one blob at two paths on two refs names both paths in either order', () => {
    const r = makeTempGitRepo();
    try {
      writeFixtureFile(r, '.wingfoil/memory.yaml', MEMORY_YAML);
      writeFixtureFile(r, 'docs/memory/r1/x.md', BROKEN);
      commitAll(r, 'a');
      git(r, ['tag', 'a']);
      git(r, ['rm', '-q', '--', 'docs/memory/r1/x.md']);
      writeFixtureFile(r, 'docs/memory/r9/y.md', BROKEN);
      commitAll(r, 'b');
      const names = (order: readonly string[]): string[] => {
        const files: string[] = [];
        loadTypeDocumentCopiesAtRevs(r, order, loadMemoryYaml(r), 'task', { onDiagnostic: (d: Diagnostic) => files.push(d.file) });
        return files;
      };
      expect(names(['a', 'HEAD'])).toEqual(['docs/memory/r1/x.md', 'docs/memory/r9/y.md']);
      expect(names(['HEAD', 'a'])).toEqual(['docs/memory/r1/x.md', 'docs/memory/r9/y.md']);
    } finally {
      removeTempDir(r);
    }
  });
});

describe('a transition\'s lookup does not read every committed blob (task-393 AC 5, bug-211)', () => {
  let repo: string;
  let wrapperDir: string;
  let log: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', `version: 1.1\nmodules:\n  - name: core\n    path: src/core\nstacks:\n  technologies:\n    - name: TypeScript\n      category: language\nteam:\n  members:\n    - name: Claude Code\n      email: 352896614+wingfoil-dev@users.noreply.github.com\n      roles: [ approver, developer ]\n    - name: WingFoil Test\n      email: wf-test@example.invalid\n      roles: [ approver, developer ]\n  roles:\n    - name: approver\n    - name: developer\npaths:\n  sources: [ src/ ]\n`);
    writeFixtureFile(repo, 'docs/memory/v0.2/task-001.md', taskDoc('task-001', 'pending'));
    for (let n = 2; n <= 12; n += 1) {
      const id = `task-${String(n).padStart(3, '0')}`;
      writeFixtureFile(repo, `docs/memory/v0.2/${id}.md`, taskDoc(id, 'pending'));
    }
    writeFixtureFile(repo, 'docs/memory/v0.2/zz-broken.md', BROKEN);
    commitAll(repo, 'seed');

    wrapperDir = mkdtempSync(join(tmpdir(), 'wf-gitwrap-'));
    log = join(wrapperDir, 'cat-file-input.log');
    const realGit = execFileSync('which', ['git'], { encoding: 'utf-8' }).trim();
    const wrapper = join(wrapperDir, 'git');
    writeFileSync(
      wrapper,
      `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "cat-file" ]; then tee -a "${log}" | "${realGit}" "$@"; exit $?; fi; done\nexec "${realGit}" "$@"\n`,
      'utf-8',
    );
    chmodSync(wrapper, 0o755);
  });
  afterEach(() => {
    removeTempDir(repo);
    rmSync(wrapperDir, { recursive: true, force: true });
  });

  const itOnPosix = process.platform === 'win32' ? it.skip : it;

  function memoryOp(name: string) {
    const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
    if (!operation) throw new Error(`fixture bug: "${name}" operation not registered`);
    return operation.fn as (input: unknown) => Promise<{ ok: boolean; error?: { message: string }; warnings?: string[] }>;
  }

  async function withWrapper<T>(fn: () => Promise<T>): Promise<T> {
    const saved = process.env.PATH;
    process.env.PATH = `${wrapperDir}:${saved ?? ''}`;
    try {
      return await fn();
    } finally {
      process.env.PATH = saved;
    }
  }

  itOnPosix('a transition on an early id requests no object of a document that does not hold the id', async () => {
    const brokenBlob = git(repo, ['rev-parse', 'HEAD:docs/memory/v0.2/zz-broken.md']);
    const lateBlob = git(repo, ['rev-parse', 'HEAD:docs/memory/v0.2/task-012.md']);
    const result = await withWrapper(() => memoryOp('memoryDeprecate')({ root: repo, positional: 'task-001', options: { reason: 'gone' } }));
    expect(result.ok).toBe(true);
    const requested = existsSync(log) ? readFileSync(log, 'utf-8') : '';
    expect(requested).not.toContain(brokenBlob);
    expect(requested).not.toContain(lateBlob);
  });

  it('characterization: a missing id keeps "document not found: <id>" and still names every unreadable document', async () => {
    const result = await memoryOp('memoryDeprecate')({ root: repo, positional: 'task-999', options: { reason: 'gone' } });
    expect(result.ok).toBe(false);
    expect(result.error?.message.startsWith('document not found: task-999')).toBe(true);
    expect(result.error?.message).toContain('docs/memory/v0.2/zz-broken.md');
  });
});
