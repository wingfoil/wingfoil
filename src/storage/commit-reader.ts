/**
 * One commit read once (`task-400`, `bug-297`; `spec-017` §4.8 "Cost"): the commit's tree is listed with **one**
 * `git ls-tree`, and the configuration files a reader needs are fetched with **one** `git cat-file --batch`; every
 * later read of the same commit is answered from that listing and those bytes.
 *
 * A reader serves one commit and holds no state a later commit could change (REQ-SYS-07). A path the tree does not
 * hold as a blob is absent (`null`) without asking git; a blob the first batch did not cover is read in one further
 * batch, so a declared file outside the preloaded folders is still read, and read once.
 */
import { listBlobEntriesAtRev, readPathsAtRev, type BlobEntry } from './commit';
import { E_GIT_READ_FAILED, StorageError } from './errors';

/** What a {@link CommitReader} fetches ahead, in its one batch: exact files, and every blob under each directory. */
export interface CommitReaderPreload {
  /** Root-relative POSIX paths of files, read when the tree holds them. */
  readonly files: readonly string[];
  /** Root-relative POSIX directories (no trailing slash): every blob under each is read. */
  readonly directories: readonly string[];
}

/** One commit's listing and bytes, read once. */
export interface CommitReader {
  /** The full sha the reader serves. */
  readonly sha: string;
  /** Every blob under `prefix` (`''` lists the whole tree), sorted as `listBlobEntriesAtRev` sorts them. */
  entries(prefix: string): BlobEntry[];
  /** The content of `path` at the commit, or `null` when it holds no file there. */
  read(path: string): string | null;
  /** {@link CommitReader.read} for several paths, the ones not yet read fetched in one batch, in input order. */
  readMany(paths: readonly string[]): (string | null)[];
}

/**
 * Open a reader on commit `sha`: list its tree once and read `preload` in one batch.
 *
 * @param sha - The full sha of a commit, as `resolveRevision` returned it.
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when the commit cannot be listed or the batch fails.
 */
export function openCommitReader(root: string, sha: string, preload: CommitReaderPreload): CommitReader {
  const tree = listBlobEntriesAtRev(root, sha, '');
  if (tree === null) throw new StorageError(E_GIT_READ_FAILED, `git ls-tree ${sha} failed in ${root}: the commit could not be listed`);
  const blobs = new Set(tree.map((entry) => entry.path));
  const answers = new Map<string, string | null>();

  const fetch = (paths: readonly string[]): void => {
    const wanted = [...new Set(paths)].filter((path) => !answers.has(path));
    const present = wanted.filter((path) => blobs.has(path));
    for (const path of wanted) if (!blobs.has(path)) answers.set(path, null);
    if (present.length === 0) return;
    readPathsAtRev(root, sha, present).forEach((raw, index) => answers.set(present[index] as string, raw));
  };

  const underPreloaded = (path: string): boolean => preload.directories.some((directory) => path.startsWith(`${directory}/`));
  fetch([...preload.files, ...tree.map((entry) => entry.path).filter(underPreloaded)]);

  return {
    sha,
    entries: (prefix) => {
      if (prefix.length === 0) return [...tree];
      const directory = prefix.endsWith('/') ? prefix : `${prefix}/`;
      return tree.filter((entry) => entry.path === prefix || entry.path.startsWith(directory));
    },
    read: (path) => {
      fetch([path]);
      return answers.get(path) ?? null;
    },
    readMany: (paths) => {
      fetch(paths);
      return paths.map((path) => answers.get(path) ?? null);
    },
  };
}
