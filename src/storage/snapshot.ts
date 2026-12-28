/**
 * State snapshot (task-003-git-backed-sot) — the direct implementation of REQ-SYS-01's SARD fit
 * criterion (docs/02_requirements/03_sard/01_architecture.md):
 *
 *   "A fresh git clone of the repository reconstructs 100% of Memory/DNA/Directives/Workflow state
 *   with no external data source; a state dump before and after clone is byte-identical."
 *
 * `computeStateSnapshot` is a function of the files git tracks under `root`, as they are on disk: every
 * tracked file under `.wingfoil/` in full, except the active-run registry `.wingfoil/run/`
 * (DNA/Directives/Workflow config, per spec-011-storage-layout's directory layout), plus every tracked
 * `docs/04_memory/**\/*.md` document's frontmatter only (Memory content — state lives in frontmatter,
 * AGENTS.md §5 / REQ-STATE-01/-02, so the body text isn't part of "state"). Git-ignored and untracked
 * files are not state, so a dump equals the one of a fresh clone (`bug-545`). It holds no module-level
 * cache; it asks git's index of `root`, which in a linked worktree is kept outside it, and needs a git
 * repository (`E_GIT_READ_FAILED` otherwise).
 */
import { existsSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

import { extractFrontmatter } from './frontmatter';
import { runGitRead } from './git-read';
import { ACTIVE_RUNS_DIR } from './layout';

/** One entry of a state snapshot: a root-relative, POSIX-separated path and its recorded content. */
export interface SnapshotEntry {
  /** Path relative to the project root, always POSIX-separated (`/`) regardless of platform. */
  readonly path: string;
  /** Full raw content for `.wingfoil/**` files; frontmatter-only text for Memory `.md` documents. */
  readonly content: string;
}

function toPosixRelative(root: string, absolute: string): string {
  return relative(root, absolute).split(sep).join('/');
}

/**
 * List the files git tracks under `dir` (`git ls-files`, so git-ignored and untracked files are not state),
 * as root-relative POSIX paths, sorted and without duplicates (an unmerged path is listed once per stage).
 * `.wingfoil/run/` is left out even if someone committed it (`bug-545`). Sorting is explicit
 * (REQ-SYS-07: no unordered iteration in a context-building path). Returns `[]` if nothing is tracked there.
 */
function listFilesSorted(root: string, dir: string): string[] {
  const scope = toPosixRelative(root, dir);
  const listed = runGitRead(root, ['ls-files', '-z', '--', scope]).stdout.split('\0').filter((path) => path !== '');
  const tracked = [...new Set(listed)].filter((path) => path !== ACTIVE_RUNS_DIR && !path.startsWith(`${ACTIVE_RUNS_DIR}/`));
  // A tracked file that is missing from disk (deleted, not yet committed) is left out.
  return tracked.filter((path) => existsSync(join(root, path)) && statSync(join(root, path)).isFile()).sort();
}

/**
 * Compute a deterministic snapshot of all git-backed WingFoil state under `root` (a resolved
 * project root — see `./git-root`). No file outside `.wingfoil/` and `docs/04_memory/**\/*.md` is
 * read; no cache is kept between calls.
 */
export function computeStateSnapshot(root: string): SnapshotEntry[] {
  const entries: SnapshotEntry[] = [];

  for (const path of listFilesSorted(root, join(root, '.wingfoil'))) {
    entries.push({ path, content: readFileSync(join(root, path), 'utf-8') });
  }

  for (const path of listFilesSorted(root, join(root, 'docs', '04_memory'))) {
    if (!path.endsWith('.md')) continue;
    const raw = readFileSync(join(root, path), 'utf-8');
    entries.push({ path, content: extractFrontmatter(raw) ?? '' });
  }

  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Deterministic string serialization of a snapshot, for byte-identical comparison (REQ-SYS-01). */
export function serializeSnapshot(entries: readonly SnapshotEntry[]): string {
  return entries.map((entry) => `${entry.path}\n${entry.content}`).join('\n---ENTRY---\n');
}
