/**
 * task-382 AC 4 (`bug-543`; approver ruling D4 (a) of 2026-12-09, `spec-006` §6 item 7): after a `wingfoil` write, the
 * `version:` line of a versioned configuration file says nothing false about the value it carries. A tool write raises
 * the value and keeps the line's trailing comment byte for byte, adding no history entry (the `wf()` commit is the
 * record), so a revision number written in that comment is what the next tool write leaves stale. The history is the
 * file's git log, never the comment.
 *
 * The gate: in each of this repository's four versioned files (`.wingfoil/dna.yaml`, `memory.yaml`, `workflows.yaml`,
 * `roles.yaml`), the first line starting `version:` at column 0 exists, and its trailing comment (from ` #` on) holds
 * no `<digits>.<digits>`. Red-first on all four (each comment keeps a hand history today). The scaffold `wingfoil init`
 * writes holds none either (characterization: its four lines carry no comment). The raise itself keeping the comment is
 * pinned by `test/cli/config-version-raise.integration.test.ts` and `test/validation/config-version-raise.test.ts`.
 *
 * Deterministic (REQ-SYS-07): fixed file list, fixed pattern.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { runCliEntry } from '../cli/helpers/spawn-cli';

const REPO_ROOT = join(__dirname, '..', '..');

const VERSIONED = ['.wingfoil/dna.yaml', '.wingfoil/memory.yaml', '.wingfoil/workflows.yaml', '.wingfoil/roles.yaml'] as const;

/** A revision number: what a history entry names. */
const REVISION = /\d+\.\d+/g;

/** The first `version:` line of `text` at column 0, and the revisions its trailing comment names. */
function versionComment(text: string): { line: string | undefined; revisions: string[] } {
  const line = text.split('\n').find((l) => l.startsWith('version:'));
  if (line === undefined) return { line, revisions: [] };
  const at = line.indexOf(' #');
  const comment = at < 0 ? '' : line.slice(at);
  return { line, revisions: comment.match(REVISION) ?? [] };
}

describe('task-382 AC 4 — a version: comment names no revision (bug-543, D4 (a))', () => {
  it.each(VERSIONED)('red-first: %s has a version: line whose comment names no revision', (path) => {
    const { line, revisions } = versionComment(readFileSync(join(REPO_ROOT, path), 'utf-8'));
    expect(line).toBeDefined();
    expect({ path, revisions }).toEqual({ path, revisions: [] });
  });

  it('characterization: a fresh `wingfoil init --template Scrum` project\'s four version: lines name no revision', () => {
    const repo = makeTempGitRepo();
    try {
      const run = runCliEntry(repo, ['init', '--template', 'Scrum']);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      const found = VERSIONED.map((path) => {
        const { line, revisions } = versionComment(readFileSync(join(repo, path), 'utf-8'));
        return { path, hasLine: line !== undefined, revisions };
      });
      expect(found).toEqual(VERSIONED.map((path) => ({ path, hasLine: true, revisions: [] })));
    } finally {
      removeTempDir(repo);
    }
  });
});
