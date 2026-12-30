/**
 * Per-pillar loaders (task-004-decoupled-pillars, REQ-SYS-02). `core` exposes exactly one loader
 * per pillar — `loadMemoryYaml`, `loadDnaYaml`, `loadWorkflowsYaml`, `loadDirectives` — each reading
 * only its own artifact(s) under `.wingfoil/` (spec-011-storage-layout) through the shared two-pass
 * validation pipeline (spec-009-validation-strategy): `storage.readDocument` for bytes,
 * `validation.parseYaml` for the pre-Zod YAML parse, `validation.runValidation` for the Zod
 * structural pass. No loader imports another pillar's schema module, and no loader reads another
 * pillar's file(s) — that is what keeps adding a new Memory `type` (say) from ever requiring a
 * change to `dna.yaml` or `workflows.yaml`, and is the structural guarantee the cross-pillar load
 * test in `test/core/pillar-isolation.test.ts` exercises.
 */
import { existsSync, lstatSync, readdirSync, realpathSync, statSync, type Stats } from 'fs';
import { join, posix } from 'path';

import { DirectiveFrontmatter, RolesYaml } from '../directives/schema';
import { checkDirectiveVersion } from '../directives/version';
import { DnaYaml } from '../dna/schema';
import { MemoryYaml } from '../memory/schema';
import { type CommitReader, extractFrontmatter, readDocument, readPathAtRev, readPathsAtRev } from '../storage';
import {
  Diagnostic,
  DiagnosticsError,
  E_INVALID_DNA_YAML_SCHEMA,
  E_INVALID_MEMORY_YAML_SCHEMA,
  E_INVALID_WORKFLOWS_YAML_SCHEMA,
  E_VALIDATION,
  E_YAML_PARSE_ERROR,
  emitUnknownFieldWarning,
  HasShape,
  parseYaml,
  runValidation,
  ValidationError,
} from '../validation';
import {
  BINDINGS_YAML_FORMAT,
  DIRECTIVE_FORMAT,
  DNA_YAML_FORMAT,
  MEMORY_YAML_FORMAT,
  newerFormatIssue,
  refuseNewerFormat,
  ROLES_YAML_FORMAT,
  WORKFLOW_FORMAT,
  WORKFLOWS_YAML_FORMAT,
} from '../validation/format';
import { Workflow, WorkflowsYaml } from '../workflow/schema';

import { atHeadOr, listBlobEntriesAtCommit, resolveRevision } from './revision';
import { BINDINGS_FILE, BindingsYaml } from '../workflow/bindings';
import {
  BindingsContext,
  bindingsFileDiagnostics,
  indexWorkflowFiles,
  LoadedWorkflowFile,
  NO_BINDINGS_FILE,
  noStartableDiagnostic,
  unusedBindingDiagnostics,
  workflowFileDiagnostics,
} from './workflow-diagnostics';

/**
 * The resolved `Stats` of `full`, or why it cannot be resolved (task-143, `bug-125`). `statSync`
 * follows a symbolic link, so a dangling one throws `ENOENT` — the raw error that used to escape every
 * directive read. `lstatSync` sees the entry itself first, so a broken link is told apart from any
 * other failure and named as one. The reasons are phrased like `requireInspectableTarget`'s
 * (`./write-guard.ts`), the write-side guard over the same kind of entry.
 */
function resolveEntry(full: string): Stats | { readonly reason: string } {
  try {
    return statSync(full);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    let isLink = false;
    try {
      isLink = lstatSync(full).isSymbolicLink();
    } catch {
      // `lstat` fails too — a directory listed without search permission, or an entry that vanished
      // after `readdirSync`: report what `stat` said.
    }
    if (isLink && (code === 'ENOENT' || code === 'ENOTDIR')) {
      return { reason: 'it is a symbolic link whose target does not exist' };
    }
    return { reason: `it cannot be read (${String(code)})` };
  }
}

/** The `code` of a filesystem error, as a skip reason's suffix. */
function cannotBeRead(error: unknown): string {
  return `it cannot be read (${String((error as NodeJS.ErrnoException).code)})`;
}

/** One entry of a {@link listMarkdownFilesSorted} walk: a `.md` file to read, or an entry it skipped. */
type WalkEntry =
  | { readonly relative: string; readonly kind: 'file' }
  | { readonly relative: string; readonly kind: 'skipped'; readonly reason: string };

/**
 * Recursively list every `.md` file under `dir`, as paths relative to `dir`, in lexicographic
 * traversal order (REQ-SYS-07: no unordered iteration in a context-building path — directory-entry
 * order from `readdirSync` is not guaranteed stable, so traversal always sorts explicitly, mirroring
 * `src/storage/snapshot.ts`'s `listFilesSorted`). Returns no entries if `dir` doesn't exist.
 *
 * An entry that cannot be resolved — a dangling symbolic link above all, a subdirectory that cannot be
 * listed, or a directory link back to one of its own ancestors — is **skipped**, and comes back as a
 * `skipped` entry with its reason, in the same traversal order (task-143, `bug-125`). Whatever the
 * link's name, it is reported: a dangling link has no type, so one named without `.md` may have been
 * a directory of directives. `dir` itself, when it is a dangling link, is one skipped entry with
 * `relative: ''`.
 *
 * Symlinked directories are followed, but never into a directory already on the walk's stack (by
 * `realpath`): without that, a link to an ancestor is walked until the OS refuses (ELOOP after some
 * forty levels), and every directive above it is listed that many times (task-143 review).
 *
 * `dir` itself is the pillar: when it cannot be listed, `rootError` carries the reason and the caller
 * refuses the read.
 */
function listMarkdownFilesSorted(dir: string): { readonly entries: WalkEntry[]; readonly rootError?: string } {
  const entries: WalkEntry[] = [];
  if (!existsSync(dir)) {
    // `existsSync` follows a link: a dangling `dir` is reported, a genuinely absent one is not.
    // `lstat` itself fails on a path through a non-directory (`.wingfoil` a file): absent, as before.
    let isLink: boolean;
    try {
      isLink = lstatSync(dir).isSymbolicLink();
    } catch {
      isLink = false;
    }
    if (isLink) entries.push({ relative: '', kind: 'skipped', reason: 'it is a symbolic link whose target does not exist' });
    return { entries };
  }
  if (!statSync(dir).isDirectory()) return { entries };
  let rootNames: string[];
  try {
    rootNames = readdirSync(dir);
  } catch (error) {
    return { entries, rootError: cannotBeRead(error) };
  }
  const walk = (current: string, prefix: string, names: string[], ancestors: ReadonlySet<string>): void => {
    for (const entry of [...names].sort()) {
      const full = join(current, entry);
      const relative = prefix ? `${prefix}/${entry}` : entry;
      const resolved = resolveEntry(full);
      if (!('isDirectory' in resolved)) {
        entries.push({ relative, kind: 'skipped', reason: resolved.reason });
      } else if (resolved.isDirectory()) {
        let real: string;
        let children: string[];
        try {
          real = realpathSync(full);
          children = readdirSync(full);
        } catch (error) {
          entries.push({ relative, kind: 'skipped', reason: cannotBeRead(error) });
          continue;
        }
        if (ancestors.has(real)) {
          entries.push({ relative, kind: 'skipped', reason: 'it is a symbolic link to an ancestor directory' });
          continue;
        }
        walk(full, relative, children, new Set([...ancestors, real]));
      } else if (entry.endsWith('.md')) {
        entries.push({ relative, kind: 'file' });
      }
    }
  };
  walk(dir, '', rootNames, new Set([realpathSync(dir)]));
  return { entries };
}

/**
 * A configuration file the read needs is not in the working tree (task-179, `bug-245`): a `.wingfoil/`
 * exists — the absent case is `requireInitializedProject`'s — but this pillar's file does not. The
 * message names the file repository-relative and what to do, never the host's absolute path, so the
 * output is the same on every machine and safe to paste into an issue. It keeps Node's `code: 'ENOENT'`,
 * so every caller that maps a missing file (`coreErrorOf` → `NOT_FOUND`, exit `1`) still does.
 */
export class ConfigFileMissingError extends Error {
  /** Node's code for a missing file, kept so existing `ENOENT` mappings still apply. */
  readonly code = 'ENOENT';

  /** @param relativePath - the missing file, relative to the repository root (`.wingfoil/dna.yaml`). */
  constructor(readonly relativePath: string) {
    super(
      `${relativePath} is missing: restore it from git, or re-create it ('wingfoil init' scaffolds a complete .wingfoil/ in a project that has none)`,
    );
    this.name = 'ConfigFileMissingError';
  }
}

/**
 * A configuration file the read needs exists but cannot be read (task-309, `bug-251`): a directory where
 * the file should be, a mode that denies the read, a symbolic-link loop. Like
 * {@link ConfigFileMissingError} the message names the file repository-relative and the cause, never the
 * host's absolute path nor Node's raw text, and the original errno is kept as `code`. `coreErrorOf` maps
 * it to the `IO` refusal (exit `1`): the storage failed, the project's configuration did not.
 *
 * - `EACCES` / `EPERM`: `<rel> cannot be read: permission denied`;
 * - `EISDIR`: `<rel> is a directory, not a file`;
 * - any other errno: `<rel> cannot be read (<code>)`.
 */
export class ConfigFileUnreadableError extends Error {
  /**
   * @param relativePath - the unreadable file, relative to the repository root (`.wingfoil/dna.yaml`).
   * @param code - Node's errno for the failed read (`EACCES`, `EISDIR`, …), kept as it was.
   */
  constructor(
    readonly relativePath: string,
    readonly code: string,
  ) {
    super(unreadableMessage(relativePath, code));
    this.name = 'ConfigFileUnreadableError';
  }
}

/** {@link ConfigFileUnreadableError}'s message for `code` (the design gate's D4, task-309). */
function unreadableMessage(relativePath: string, code: string): string {
  if (code === 'EACCES' || code === 'EPERM') return `${relativePath} cannot be read: permission denied`;
  if (code === 'EISDIR') return `${relativePath} is a directory, not a file`;
  return `${relativePath} cannot be read (${code})`;
}

/**
 * The WingFoil error a failed read of the configuration file `relativePath` becomes: `ENOENT` is a
 * {@link ConfigFileMissingError}, any other errno a {@link ConfigFileUnreadableError}. An error without a
 * string `code` (not a file-system failure: a programmer error) is returned as it was, for the caller to
 * re-throw unchanged.
 */
function configReadError(error: unknown, relativePath: string): unknown {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (typeof code !== 'string') return error;
  if (code === 'ENOENT') return new ConfigFileMissingError(relativePath);
  return new ConfigFileUnreadableError(relativePath, code);
}

/**
 * Read a working-tree configuration file named repository-relative (`.wingfoil/dna.yaml`): a missing one
 * is a {@link ConfigFileMissingError}, one that exists but cannot be read a {@link ConfigFileUnreadableError}
 * (task-309, `bug-251`), and a failure that is not a file-system one propagates unchanged. The relative
 * path is also the label every parse and validation issue carries (task-179, `bug-245`), as the
 * `HEAD:`-labelled readers already do.
 */
export function readConfigFile(root: string, relativePath: string): string {
  try {
    return readDocument(join(root, relativePath));
  } catch (error) {
    throw configReadError(error, relativePath);
  }
}

/** Load and validate `.wingfoil/memory.yaml` in isolation (spec-001-memory-yaml-schema). */
export function loadMemoryYaml(root: string): MemoryYaml {
  return parseMemoryYaml(readConfigFile(root, MEMORY_YAML_PATH), MEMORY_YAML_PATH);
}

/**
 * Root-relative POSIX path of `memory.yaml` — the form git wants for a revision read
 * (`<rev>:<path>`), as opposed to the platform `join` every on-disk read uses. Counterpart of
 * {@link DNA_YAML_PATH} (task-091).
 */
export const MEMORY_YAML_PATH = '.wingfoil/memory.yaml' as const;

/**
 * The Memory pillar's two-pass parse, over bytes that may come from anywhere — the working-tree file
 * ({@link loadMemoryYaml}) or a git revision ({@link loadMemoryYamlAtHead}). `filePath` is a label
 * only: it rides every issue this raises, so an error names the baseline it came from
 * (`HEAD:.wingfoil/memory.yaml`, not just a path on disk). A `format` newer than this build reads is
 * refused before the structural pass (`dl-149`, task-251).
 */
function parseMemoryYaml(raw: string, filePath: string): MemoryYaml {
  const data = parseYaml(raw, filePath);
  refuseNewerFormat(data, MEMORY_YAML_FORMAT, filePath);
  return runValidation(MemoryYaml, data, filePath, { schemaCode: E_INVALID_MEMORY_YAML_SCHEMA });
}

/**
 * Load and validate `.wingfoil/memory.yaml` **as the repository has committed it** — the version at
 * `HEAD` — returning `null` when no commit of the repository contains that path (an untracked
 * `memory.yaml`, or a repository with no commits at all). Same schema and same error shapes as
 * {@link loadMemoryYaml}; only the source of the bytes differs.
 *
 * This is the baseline every Memory **state transition** resolves against
 * (`prepareMemoryTransition`, `./memory-transition.ts`), per
 * `dl-080-which-baseline-each-command-reads` option (B) — *a read that gates an operation resolves
 * against the repository as committed at `HEAD`* — closing
 * `bug-081-memory-yaml-read-from-worktree-fabricates-states`: an uncommitted edit to a type's
 * `sequence` used to decide what transition a verb performed and what `status` it committed, through
 * `memory submit`, which needs no authority at all, and left the element in a status the committed
 * machine rejects, movable by no verb at all.
 *
 * `HEAD` rather than the commit being produced: a transition commit changes only the element path
 * (`verifyCommittedScope`, task-088), so `memory.yaml` at `HEAD` and at the new commit are
 * byte-identical, and `HEAD` is the one available before that commit exists.
 */
export function loadMemoryYamlAtHead(root: string): MemoryYaml | null {
  return atHeadOr(root, () => loadMemoryYamlAtRev(root, 'HEAD'), null);
}

/**
 * Load and validate `.wingfoil/memory.yaml` **as commit `rev` holds it** (task-137, `spec-012` §2
 * `stateRef`) — the general form of {@link loadMemoryYamlAtHead}, which is this at `'HEAD'`. `null`
 * when that commit does not hold the file; a later commit and the working tree are never read.
 *
 * @param rev - A revision naming one commit, resolved once (`resolveRevision`, `./revision.ts`).
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `rev` as given by default. A caller
 *   that resolved `HEAD` itself and passes the sha passes `'HEAD'` (task-354, `bug-317`).
 * @throws `RevisionError` when `rev` is malformed or names no commit — never an empty answer.
 */
export function loadMemoryYamlAtRev(root: string, rev: string, label: string = rev): MemoryYaml | null {
  return memoryYamlAt(root, resolveRevision(root, rev), label);
}

/**
 * {@link loadMemoryYamlAtRev} for a `sha` already resolved to a commit (`resolveRevision`, `./revision.ts`),
 * read without resolving it again: a reader that reads several pillars at one commit resolves it once
 * (task-283, `bug-309`: the workflow deduction's snapshot).
 *
 * @param sha - The full sha of a commit, as `resolveRevision` returned it; parse errors name it.
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `sha` by default. A caller that
 *   resolved `HEAD` to that sha passes `'HEAD'` (task-354, `bug-317`).
 */
export function loadMemoryYamlAtCommit(root: string, sha: string, label: string = sha, reader?: CommitReader): MemoryYaml | null {
  return memoryYamlAt(root, sha, label, reader);
}

function memoryYamlAt(root: string, sha: string, label: string, reader?: CommitReader): MemoryYaml | null {
  const raw = reader === undefined ? readPathAtRev(root, sha, MEMORY_YAML_PATH) : reader.read(MEMORY_YAML_PATH);
  if (raw === null) return null;
  return parseMemoryYaml(raw, `${label}:${MEMORY_YAML_PATH}`);
}

/**
 * `js-yaml`'s `YAMLException#message` always embeds the failure position as `(<line>:<column>)`
 * (1-indexed) right after the reason text, ahead of the multi-line context snippet — verified across
 * the common `load()` failure shapes (bad indentation, unclosed flow collection, block-mapping/key
 * errors, tab-indentation), with a defensive `null` fallback for any that omit it.
 * `parseYaml` (spec-009-validation-strategy §1) preserves this
 * raw message verbatim in the single issue of the `E_YAML_PARSE_ERROR` `ValidationError` it throws.
 * Returns `null` if the position marker isn't found (defensive — no known js-yaml failure omits it).
 */
function extractYamlErrorLine(message: string): number | null {
  const match = /\((\d+):\d+\)/.exec(message);
  return match ? Number(match[1]) : null;
}

/**
 * Load and validate `.wingfoil/dna.yaml` in isolation (spec-002-dna-yaml-schema). On top of the
 * shared two-pass pipeline every pillar loader uses, this re-wraps a YAML-syntax failure into P2.4's
 * own fit criterion (BDD `P2.4-project-dna-config.feature` "Error - malformed YAML in the DNA file"):
 * `invalid DNA: YAML parse error at line <n>`, rather than surfacing the generic `E_YAML_PARSE_ERROR`
 * message every other pillar loader still uses as-is. DNA-scoped only — this does not change
 * `parseYaml`/`ValidationError`'s shared behavior for `memory.yaml`/`workflows.yaml`/directives.
 */
export function loadDnaYaml(root: string): DnaYaml {
  return parseDnaYaml(readConfigFile(root, DNA_YAML_PATH), DNA_YAML_PATH);
}

/**
 * Root-relative POSIX path of `dna.yaml` — the form git wants for a revision read
 * (`<rev>:<path>`), as opposed to the platform `join` every on-disk read uses (task-090).
 */
export const DNA_YAML_PATH = '.wingfoil/dna.yaml' as const;

/**
 * The DNA pillar's two-pass parse, over bytes that may come from anywhere — the working-tree file
 * ({@link loadDnaYaml}) or a git revision ({@link loadDnaYamlAtHead}). `filePath` is a label only: it
 * rides every issue this raises, so an error names the baseline it came from
 * (`HEAD:.wingfoil/dna.yaml`, not just a path on disk).
 */
export function parseDnaYaml(raw: string, filePath: string): DnaYaml {
  let data: unknown;
  try {
    data = parseYaml(raw, filePath);
  } catch (err) {
    if (err instanceof ValidationError && err.issues[0]?.code === E_YAML_PARSE_ERROR) {
      const line = extractYamlErrorLine(err.issues[0].message);
      const message = line !== null ? `invalid DNA: YAML parse error at line ${line}` : 'invalid DNA: YAML parse error';
      throw new ValidationError([{ ...err.issues[0], message }], err.exitCode);
    }
    throw err;
  }
  // A file from a newer WingFoil is refused for its format alone (`dl-149`, task-251).
  refuseNewerFormat(data, DNA_YAML_FORMAT, filePath);
  return runValidation(DnaYaml, data, filePath, { schemaCode: E_INVALID_DNA_YAML_SCHEMA });
}

/**
 * Load and validate `.wingfoil/dna.yaml` **as the repository has committed it** — the version at
 * `HEAD` — returning `null` when no commit of the repository contains that path (an untracked
 * `dna.yaml`, or a repository with no commits at all). Same schema and same error shapes as
 * {@link loadDnaYaml}; only the source of the bytes differs.
 *
 * Its caller is `requireApprovalAuthority` (`./approval-authority.ts`, task-090 / `bug-079`) —
 * joined by `checkAssignable` (`./directive-assign.ts`, task-091 / `bug-082`), which validates
 * `directive assign`'s `--role` against the same committed catalogue: approval authority is a property of the
 * repository, not of a working tree, so the roles it reads must be roles someone committed.
 * `adr-006-git-identity-role-based-authz`'s own Positive consequence — a fresh clone "reproduces the
 * full audit trail with zero extra infrastructure" — is what fixes the baseline: a clone carries
 * committed state and nothing else, so an `Approver:` line resting on an uncommitted grant is
 * evidence no clone can re-derive.
 *
 * `HEAD` rather than the produced commit: an approval commit changes only the element path
 * (`verifyCommittedScope`, task-088), so `dna.yaml` at `HEAD` and at the commit being produced are
 * byte-identical — the two shapes `bug-079`'s Expected Behavior offers cannot diverge, and `HEAD` is
 * the one available before the commit exists.
 *
 * Deliberately NOT how the working-tree loaders behave — but no longer an exception argued for one
 * read: `dl-080-which-baseline-each-command-reads` is `ready`, ratified as option (B), and **a read
 * that gates an operation resolves at `HEAD`** is now the rule this and {@link loadMemoryYamlAtHead}
 * implement. A read that gates nothing — `dna show`, `paths`, `directives list`, the MCP Resources —
 * still reports the working tree, which is what those exist to do. (`bug-078` is (B)'s write half:
 * a write refuses while its target carries modifications it does not own.)
 */
export function loadDnaYamlAtHead(root: string): DnaYaml | null {
  return atHeadOr(root, () => loadDnaYamlAtRev(root, 'HEAD'), null);
}

/**
 * Load and validate `.wingfoil/dna.yaml` **as commit `rev` holds it** (task-137, `spec-012` §2
 * `stateRef`) — the general form of {@link loadDnaYamlAtHead}, which is this at `'HEAD'`. `null` when
 * that commit does not hold the file; a later commit and the working tree are never read.
 *
 * @param rev - A revision naming one commit, resolved once (`resolveRevision`, `./revision.ts`).
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `rev` as given by default. A caller
 *   that resolved `HEAD` itself and passes the sha passes `'HEAD'` (task-354, `bug-317`).
 * @throws `RevisionError` when `rev` is malformed or names no commit — never an empty answer.
 */
export function loadDnaYamlAtRev(root: string, rev: string, label: string = rev): DnaYaml | null {
  return dnaYamlAt(root, resolveRevision(root, rev), label);
}

/**
 * {@link loadDnaYamlAtRev} for a `sha` already resolved to a commit, read without resolving it again
 * (task-283, `bug-309`).
 *
 * @param sha - The full sha of a commit, as `resolveRevision` returned it; parse errors name it.
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `sha` by default. A caller that
 *   resolved `HEAD` to that sha passes `'HEAD'` (task-354, `bug-317`).
 */
export function loadDnaYamlAtCommit(root: string, sha: string, label: string = sha, reader?: CommitReader): DnaYaml | null {
  return dnaYamlAt(root, sha, label, reader);
}

function dnaYamlAt(root: string, sha: string, label: string, reader?: CommitReader): DnaYaml | null {
  const raw = reader === undefined ? readPathAtRev(root, sha, DNA_YAML_PATH) : reader.read(DNA_YAML_PATH);
  if (raw === null) return null;
  return parseDnaYaml(raw, `${label}:${DNA_YAML_PATH}`);
}

/** The result of loading the Workflow pillar: the Layer-1 manifest plus every Layer-2 file it includes. */
export interface WorkflowsLoadResult {
  /** `null` when `.wingfoil/workflows.yaml` is absent — an empty registry (spec-003 Layer 1). */
  readonly manifest: WorkflowsYaml | null;
  readonly workflows: readonly Workflow[];
  /**
   * The validated `workflows/bindings.yaml` (spec-003 Layer 3, task-175), or `null` when the project
   * has none — an absent file is no bindings. Read only when the manifest is present.
   */
  readonly bindings: BindingsYaml | null;
  /**
   * The load's `warning` diagnostics, in spec-003's order (task-175: `W_WORKFLOW_UNBOUND_TOKEN`,
   * `W_PHASE_PRODUCES_OWNER_IMPLICIT`, `W_PHASE_ACTION_UNTARGETED`). A load with an error throws a
   * {@link DiagnosticsError} carrying every diagnostic instead, so a returned array holds warnings only.
   */
  readonly diagnostics: readonly Diagnostic[];
}

/** The manifest's path relative to `.wingfoil/` — the `file` of its diagnostics (spec-003). */
const WORKFLOWS_MANIFEST_FILE = 'workflows.yaml';

/** A Zod issue path as spec-003 spells a diagnostic `path`: `phases[3].include`. */
function diagnosticPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const segment of path) {
    if (typeof segment === 'number') out += `[${segment}]`;
    else out += out === '' ? String(segment) : `.${String(segment)}`;
  }
  return out;
}

/**
 * One included file's structural (Zod) pass, as diagnostics (spec-003 § "Diagnostics": structural
 * failures keep spec-009's structural codes, except the named `kind` refusal). An empty list means the
 * file is valid and `workflow` is set.
 */
function parseWorkflowFile(
  data: unknown,
  file: string,
  filePath: string,
): { workflow: Workflow | null; diagnostics: Diagnostic[] } {
  const result = Workflow.safeParse(data);
  if (result.success) {
    // The same once-per-file unknown-field warning `runValidation` fires (spec-009 §2).
    emitUnknownFieldWarning(data as Record<string, unknown>, Workflow as unknown as HasShape, filePath);
    return { workflow: result.data, diagnostics: [] };
  }
  const diagnostics = zodDiagnostics(result.error.issues, file).map((diagnostic) =>
    diagnostic.path === 'kind' ? { ...diagnostic, code: 'E_WORKFLOW_INVALID_KIND' } : diagnostic,
  );
  return { workflow: null, diagnostics };
}

/**
 * Zod issues as diagnostics of `file`: `E_VALIDATION` (spec-009's structural code), or `schemaCode` for the file's
 * own shape failures when the caller passes one (the manifest, `task-394` D5).
 */
function zodDiagnostics(
  issues: readonly { code?: string; path: readonly PropertyKey[]; message: string }[],
  file: string,
  schemaCode?: string,
): Diagnostic[] {
  return issues.map((issue) => ({ code: schemaCode !== undefined && issue.code !== 'custom' ? schemaCode : E_VALIDATION, severity: 'error', file, path: diagnosticPath(issue.path), message: issue.message }));
}

/**
 * Parse `raw` as YAML; a parse failure becomes one `E_YAML_PARSE_ERROR` diagnostic of `file` (the
 * spec-009 code, with the parser's message) instead of a throw, so it takes its place in the array.
 */
function parseYamlOrDiagnostic(
  raw: string,
  filePath: string,
  file: string,
): { data: unknown; diagnostic: null } | { data: null; diagnostic: Diagnostic } {
  try {
    return { data: parseYaml(raw, filePath), diagnostic: null };
  } catch (err) {
    // `parseYaml` throws nothing but `ValidationError.yamlParse`: one issue, the parser's message.
    const { message } = (err as ValidationError).issues[0]!;
    return { data: null, diagnostic: { code: E_YAML_PARSE_ERROR, severity: 'error', file, path: '', message } };
  }
}

/**
 * Load and validate the Workflow pillar in isolation (spec-003-workflows-yaml-schema): Layer 1
 * (`.wingfoil/workflows.yaml`), then every file its `include` list names (Layer 2), resolved
 * relative to `.wingfoil/` per spec-003, then the **loader** rows of spec-003 § "Diagnostics" — the
 * checks that need the loaded files themselves (spec-009 §1 "Cross-file" category), run here rather
 * than in the schema module (`./workflow-diagnostics.ts`, task-136).
 *
 * - An **absent** manifest is an empty registry, with no diagnostic (spec-003 Layer 1).
 * - A manifest that is not YAML, or fails its structural pass, is the whole array: one
 *   `E_YAML_PARSE_ERROR`, or its Zod issues as `E_INVALID_WORKFLOWS_YAML_SCHEMA` (a named rule of the schema keeps
 *   `E_VALIDATION`), on `workflows.yaml`.
 * - Everything else is collected into one ordered `diagnostics` array (REQ-SYS-07): the manifest's
 *   (`E_WORKFLOW_FILE_NOT_FOUND`, `E_NO_MAIN_WORKFLOW`), then each file in `include` order —
 *   a YAML parse failure (`E_YAML_PARSE_ERROR`) or the structural (Zod) issues, then
 *   workflow-level, then phase-level. If it holds an error, the load throws a
 *   {@link DiagnosticsError}: `VALIDATION`, exit `1`, the first error as the reason and the whole array
 *   attached.
 */
export function loadWorkflowsYaml(root: string): WorkflowsLoadResult {
  const configDir = join(root, '.wingfoil');
  return loadWorkflowsFrom({
    // Absent is `null` (an empty registry, or `E_WORKFLOW_FILE_NOT_FOUND`): `ENOENT` (a dangling link
    // included), or `ENOTDIR` (a parent that is a file), as the former `existsSync` pre-check read them.
    // Any other failure — a directory, a denied mode, a symbolic-link loop — is refused as
    // `readConfigFile` refuses it (task-309, `bug-251`, D5 (a)), never mistaken for an absent file.
    read: (file) => {
      try {
        return readDocument(join(configDir, file));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw configReadError(error, `.wingfoil/${file}`);
      }
    },
    // Repository-relative, never the host path (task-179, `bug-245`).
    label: (file) => `.wingfoil/${file}`,
  });
}

/**
 * Load and validate the Workflow pillar **as commit `rev` holds it** (task-137, `spec-017` §1.1: the
 * registry is read at `HEAD`): the manifest and every file it includes, read at that commit. It runs
 * the same body as {@link loadWorkflowsYaml} over the committed bytes, so the result — or the
 * {@link DiagnosticsError} and its ordered `diagnostics` array (task-136) — is the one the working-tree
 * loader gives for the same bytes: every diagnostic, a parse error included, names its `file` relative to
 * `.wingfoil/`, with no revision. The revision label (`<label>:.wingfoil/<file>`) reaches only the unknown-field
 * warnings of the manifest, the workflow files and `bindings.yaml`. A path the commit holds as a directory counts
 * as absent (`E_WORKFLOW_FILE_NOT_FOUND`).
 *
 * @param rev - A revision naming one commit, resolved once (`resolveRevision`, `./revision.ts`).
 * @param overlay - Files that replace the commit's own, keyed by repository-relative path (`.wingfoil/…`);
 *   `null` reads as absent. `workflow create` / `remove` (task-211) load the registry as their commit would
 *   leave it, before writing it. Empty by default: the commit alone.
 * @param label - How the unknown-field warnings name the revision (`<label>:<path>`; the diagnostics carry none);
 *   `rev` as given by default. A caller that resolved `HEAD` itself and passes the sha passes `'HEAD'` (task-354,
 *   `bug-317`).
 * @throws `RevisionError` when `rev` is malformed or names no commit — never an empty registry.
 */
export function loadWorkflowsYamlAtRev(
  root: string,
  rev: string,
  overlay: ReadonlyMap<string, string | null> = new Map(),
  label: string = rev,
): WorkflowsLoadResult {
  return workflowsYamlAt(root, resolveRevision(root, rev), label, overlay);
}

/**
 * {@link loadWorkflowsYamlAtRev} for a `sha` already resolved to a commit, read without resolving it
 * again (task-283, `bug-309`).
 *
 * @param sha - The full sha of a commit, as `resolveRevision` returned it.
 * @param overlay - As {@link loadWorkflowsYamlAtRev}'s.
 * @param label - How the unknown-field warnings name the revision (`<label>:<path>`; the diagnostics carry none);
 *   `sha` by default. A caller that resolved `HEAD` to that sha passes `'HEAD'` (task-354, `bug-317`).
 */
export function loadWorkflowsYamlAtCommit(
  root: string,
  sha: string,
  overlay: ReadonlyMap<string, string | null> = new Map(),
  label: string = sha,
  reader?: CommitReader,
  tolerateBadFile = false,
): WorkflowsLoadResult {
  return workflowsYamlAt(root, sha, label, overlay, reader, tolerateBadFile);
}

function workflowsYamlAt(
  root: string,
  sha: string,
  label: string,
  overlay: ReadonlyMap<string, string | null>,
  reader?: CommitReader,
  tolerateBadFile = false,
): WorkflowsLoadResult {
  const committedPath = (file: string): string => posix.normalize(`.wingfoil/${file}`);
  // The included files and `bindings.yaml`, read in one `cat-file --batch` once the manifest names them
  // (task-216, REQ-PERF-03: one spawn instead of one per workflow file); through a commit reader, already read.
  const fetched = new Map<string, string | null>();
  const fetch = (files: readonly string[]): (string | null)[] => {
    const paths = files.map(committedPath);
    const answers = reader === undefined ? readPathsAtRev(root, sha, paths) : reader.readMany(paths);
    return files.map((file, index) => {
      const path = committedPath(file);
      return overlay.has(path) ? overlay.get(path)! : (answers[index] ?? null);
    });
  };
  return loadWorkflowsFrom({
    read: (file) => {
      if (fetched.has(file)) return fetched.get(file)!;
      const [raw = null] = fetch([file]);
      return raw;
    },
    prefetch: (files) => {
      const answers = fetch(files);
      files.forEach((file, index) => fetched.set(file, answers[index] ?? null));
    },
    label: (file) => `${label}:${committedPath(file)}`,
  }, tolerateBadFile);
}

/** The code of a workflow file declaring neither `startable` nor `includable` (`bug-482`). */
export const NEITHER_STARTABLE_NOR_INCLUDABLE = 'E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE';

/**
 * Whether `diagnostics` stop a load: any error does, except — for a command that only reads (`spec-003` §
 * "Diagnostics", `bug-482`, task-407 D6) — `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE` alone, which then
 * stays in `diagnostics`.
 */
export function blocksLoad(diagnostics: readonly Diagnostic[], tolerateBadFile: boolean): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error' && !(tolerateBadFile && diagnostic.code === NEITHER_STARTABLE_NOR_INCLUDABLE));
}

/**
 * Where the Workflow pillar's bytes come from: the working tree or one commit. `file` is relative to
 * `.wingfoil/` (the manifest's own `include` spelling); `read` answers `null` for a file that is not
 * there, and `label` is the name parse errors and unknown-field warnings carry.
 */
interface WorkflowSource {
  read(file: string): string | null;
  /** Read `files` ahead, in one batch, for the `read` calls that follow (absent: each `read` reads on its own). */
  prefetch?(files: readonly string[]): void;
  label(file: string): string;
}

/**
 * The Workflow pillar's load (spec-003 Layers 1–2 and the loader rows of § "Diagnostics"), over a
 * {@link WorkflowSource} — the one body {@link loadWorkflowsYaml} and {@link loadWorkflowsYamlAtRev}
 * share, so the two baselines cannot drift on what a registry or a diagnostic is.
 */
function loadWorkflowsFrom(source: WorkflowSource, tolerateBadFile = false): WorkflowsLoadResult {
  const manifestRaw = source.read(WORKFLOWS_MANIFEST_FILE);
  if (manifestRaw === null) return { manifest: null, workflows: [], bindings: null, diagnostics: [] };
  const manifestPath = source.label(WORKFLOWS_MANIFEST_FILE);
  // A manifest that cannot be read as YAML, or fails its structural pass, names no file to load: its
  // diagnostics are the whole array.
  const manifestData = parseYamlOrDiagnostic(manifestRaw, manifestPath, WORKFLOWS_MANIFEST_FILE);
  if (manifestData.diagnostic) throw new DiagnosticsError([manifestData.diagnostic]);
  // A manifest from a newer WingFoil is refused for its format alone (`dl-149`, task-251).
  const manifestFormat = newerFormatIssue(manifestData.data, WORKFLOWS_YAML_FORMAT, WORKFLOWS_MANIFEST_FILE);
  if (manifestFormat) throw new DiagnosticsError([{ ...manifestFormat, severity: 'error' }]);
  const manifestResult = WorkflowsYaml.safeParse(manifestData.data);
  if (!manifestResult.success) throw new DiagnosticsError(zodDiagnostics(manifestResult.error.issues, WORKFLOWS_MANIFEST_FILE, E_INVALID_WORKFLOWS_YAML_SCHEMA));
  emitUnknownFieldWarning(manifestData.data as Record<string, unknown>, WorkflowsYaml as unknown as HasShape, manifestPath);
  const manifest = manifestResult.data;
  source.prefetch?.([...manifest.include, BINDINGS_FILE]);

  const manifestDiagnostics: Diagnostic[] = [];
  const files: LoadedWorkflowFile[] = [];
  const structural: Diagnostic[][] = [];
  manifest.include.forEach((includePath, position) => {
    const raw = source.read(includePath);
    if (raw === null) {
      manifestDiagnostics.push({
        code: 'E_WORKFLOW_FILE_NOT_FOUND',
        severity: 'error',
        file: WORKFLOWS_MANIFEST_FILE,
        path: `include[${position}]`,
        message: `included workflow file not found: ${includePath}`,
      });
      return;
    }
    const workflowPath = source.label(includePath);
    const yaml = parseYamlOrDiagnostic(raw, workflowPath, includePath);
    if (yaml.diagnostic) {
      files.push({ file: includePath, workflow: null, rawName: null });
      structural.push([yaml.diagnostic]);
      return;
    }
    const data = yaml.data;
    const rawName = (data as { name?: unknown } | null)?.name;
    // A workflow file from a newer WingFoil: its format is its one structural diagnostic (task-251).
    const newerFormat = newerFormatIssue(data, WORKFLOW_FORMAT, includePath);
    if (newerFormat) {
      files.push({ file: includePath, workflow: null, rawName: typeof rawName === 'string' ? rawName : null });
      structural.push([{ ...newerFormat, severity: 'error' }]);
      return;
    }
    const parsed = parseWorkflowFile(data, includePath, workflowPath);
    files.push({ file: includePath, workflow: parsed.workflow, rawName: typeof rawName === 'string' ? rawName : null });
    structural.push(parsed.diagnostics);
  });

  const index = indexWorkflowFiles(files, manifest.include.length - files.length);
  const noStartable = noStartableDiagnostic(files, index);
  if (noStartable) manifestDiagnostics.push(noStartable);

  // `workflows/bindings.yaml` (Layer 3, task-175) is read before the workflow files are checked, since
  // their tokens resolve through it, but its own diagnostics come last (spec-003 § "Diagnostics" order).
  const layer3 = loadBindingsFrom(source);

  const diagnostics: Diagnostic[] = [...manifestDiagnostics];
  files.forEach((_, i) => {
    diagnostics.push(...structural[i]!, ...workflowFileDiagnostics(files, index, i, layer3.context));
  });
  diagnostics.push(...layer3.diagnostics);
  if (layer3.context.bindings !== null) diagnostics.push(...unusedBindingDiagnostics(files, index, layer3.context.bindings));
  if (blocksLoad(diagnostics, tolerateBadFile)) throw new DiagnosticsError(diagnostics);

  // Every file is structurally valid once no error was reported.
  return { manifest, workflows: files.map((loaded) => loaded.workflow!), bindings: layer3.context.bindings, diagnostics };
}

/**
 * Layer 3 (spec-003, task-175): `workflows/bindings.yaml` through the same source as the workflow
 * files. Absent → no bindings and no diagnostic. Not YAML → one `E_YAML_PARSE_ERROR`; a newer `format`
 * (`dl-153` (A)) → one `E_INVALID_FORMAT` in place of the structural pass; structurally invalid → its Zod
 * issues as `E_VALIDATION`; in all three cases the tokens' bindings are left undecided.
 * Otherwise the file's loader rows ({@link bindingsFileDiagnostics}).
 */
function loadBindingsFrom(source: WorkflowSource): { context: BindingsContext; diagnostics: Diagnostic[] } {
  const raw = source.read(BINDINGS_FILE);
  if (raw === null) return { context: NO_BINDINGS_FILE, diagnostics: [] };
  const undecided: BindingsContext = { bindings: null, decided: false };
  const yaml = parseYamlOrDiagnostic(raw, source.label(BINDINGS_FILE), BINDINGS_FILE);
  if (yaml.diagnostic) return { context: undecided, diagnostics: [yaml.diagnostic] };
  // A bindings file from a newer WingFoil is refused for its format alone (`dl-153` (A), task-199).
  const newerFormat = newerFormatIssue(yaml.data, BINDINGS_YAML_FORMAT, BINDINGS_FILE);
  if (newerFormat) return { context: undecided, diagnostics: [{ ...newerFormat, severity: 'error' }] };
  const result = BindingsYaml.safeParse(yaml.data ?? {});
  if (!result.success) return { context: undecided, diagnostics: zodDiagnostics(result.error.issues, BINDINGS_FILE) };
  emitUnknownFieldWarning((yaml.data ?? {}) as Record<string, unknown>, BindingsYaml as unknown as HasShape, source.label(BINDINGS_FILE));
  return { context: { bindings: result.data, decided: true }, diagnostics: bindingsFileDiagnostics(result.data) };
}

/** One Directives pillar file: its root-relative path and its validated frontmatter. */
export interface DirectiveFile {
  readonly path: string;
  readonly frontmatter: DirectiveFrontmatter;
}

/**
 * Root-relative POSIX path of the Directives tree — the form git wants for a revision listing, as
 * opposed to the platform `join` every on-disk read uses. Counterpart of {@link DNA_YAML_PATH} /
 * {@link MEMORY_YAML_PATH} for the one pillar whose baseline is a **directory** (task-096).
 */
export const DIRECTIVES_DIR_PATH = '.wingfoil/directives' as const;

/**
 * The top-level keys a directive's frontmatter must carry: each {@link DirectiveFrontmatter} field that
 * rejects an absent value (`id`, `name`, `type`, `kind`, `title` today), read from the schema so the list
 * cannot drift from it.
 */
const REQUIRED_DIRECTIVE_KEYS: ReadonlySet<string> = new Set(
  Object.entries(DirectiveFrontmatter.shape)
    .filter(([, field]) => !field.safeParse(undefined).success)
    .map(([key]) => key),
);

/**
 * Run `validate` (the directive frontmatter's Zod pass) and word each issue about a required key that
 * `data` does not carry as P3.5's message, `invalid directive: missing required field '<key>'` (task-309,
 * `bug-025`; design gate D1 (a), D2 (a)). Code, path, file, issue order and exit code are unchanged; a key
 * that is present with the wrong value (`null`, a number) keeps Zod's own text.
 */
function withMissingFieldMessages<T>(validate: () => T, data: unknown): T {
  try {
    return validate();
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    const present = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : null;
    const absent = (key: string): boolean =>
      present !== null && REQUIRED_DIRECTIVE_KEYS.has(key) && !Object.prototype.hasOwnProperty.call(present, key);
    const issues = error.issues.map((issue) =>
      absent(issue.path) ? { ...issue, message: `invalid directive: missing required field '${issue.path}'` } : issue,
    );
    throw new ValidationError(issues, error.exitCode);
  }
}

/**
 * The Directives pillar's per-file parse, over bytes that may come from anywhere — the working-tree
 * file ({@link loadDirectives}) or a git revision ({@link loadDirectivesAtHead}). `filePath` is a
 * label only: it rides every issue this raises, so an error names the baseline it came from
 * (`HEAD:.wingfoil/directives/custom/x.md`, not just a path on disk). Lifted out so the two loaders
 * cannot drift on what a directive file *is*.
 *
 * @param relativePath - The file's path relative to `.wingfoil/directives/`, POSIX-spelled.
 * @param warn - Receives a `version` warning (task-144, R1). `src/core` prints nothing (task-143): the
 *   working-tree inventory forwards it to its `warnings`; a reader at a revision has no channel and
 *   drops it.
 */
function parseDirectiveFile(
  raw: string,
  filePath: string,
  relativePath: string,
  warn: (warning: string) => void = () => {},
): DirectiveFile {
  const frontmatterText = extractFrontmatter(raw);
  if (frontmatterText === null) {
    throw ValidationError.semantic([
      {
        code: 'E_MISSING_FRONTMATTER',
        path: '',
        file: filePath,
        message: 'directive file has no frontmatter block',
      },
    ]);
  }
  const data = parseYaml(frontmatterText, filePath);
  // A directive from a newer WingFoil is refused for its format alone (`dl-149`, task-251).
  refuseNewerFormat(data, DIRECTIVE_FORMAT, filePath);
  // `version` never fails the pillar (task-144 review, R1): a lossy number or a wrong type is a warning.
  const versionCheck = checkDirectiveVersion(data, frontmatterText);
  if (versionCheck.warning !== null) warn(versionCheck.warning);
  const frontmatter = withMissingFieldMessages(() => runValidation(DirectiveFrontmatter, versionCheck.data, filePath), versionCheck.data);
  // `join`, so `DirectiveFile.path` carries the platform separator on both loaders — `requireCustomAsset`
  // and `selectDirectivesById` see one spelling whichever baseline produced the file.
  return { path: join('directives', ...relativePath.split('/')), frontmatter };
}

/**
 * The working-tree directive inventory with the entries it had to skip (task-143, `bug-125`): every
 * directive file that loaded, and one operator warning per entry under `.wingfoil/directives/**` that
 * could not be resolved (a dangling symbolic link), naming it root-relative — never as an absolute
 * path. One broken entry no longer takes down the pillar's whole read surface.
 */
export interface DirectiveInventory {
  readonly files: DirectiveFile[];
  /** `directive entry '<root-relative path>' skipped: <reason>`, in traversal order; empty when none. */
  readonly warnings: string[];
}

/**
 * The working-tree directive inventory, warnings included: the form a caller with a channel of its
 * own reads. `directives list` puts the warnings in its payload (`dl-042`), so they reach `--format
 * json` readers and MCP clients. `directive remove` decides at `HEAD` ({@link loadDirectiveInventoryAtHead},
 * task-311) and reads this only to word a refusal it has already decided, adding these warnings to its
 * `details`. `src/core`
 * never prints them itself (task-143 review: a stray stderr line breaks spec-005 §3.2's one-object
 * error under `--format json`).
 *
 * A `.md` file that cannot be **read** is skipped like any other unreadable entry: its bytes never
 * reach the parser. A file that is read and then fails to parse or validate stays fatal — that is a
 * broken directive, not a broken entry, and silently dropping a rule an agent must obey is worse than
 * refusing the read. So is a `.wingfoil/directives` that cannot be listed: it is the pillar, and is
 * refused as `E_DIRECTIVES_UNREADABLE`, naming it root-relative.
 */
export function loadDirectiveInventory(root: string): DirectiveInventory {
  const directivesDir = join(root, '.wingfoil', 'directives');
  const { entries, rootError } = listMarkdownFilesSorted(directivesDir);
  if (rootError !== undefined) {
    throw new ValidationError([
      { code: 'E_DIRECTIVES_UNREADABLE', path: '', file: '.wingfoil/directives', message: rootError },
    ]);
  }
  const files: DirectiveFile[] = [];
  const warnings: string[] = [];
  const skip = (relative: string, reason: string): void => {
    const shown = relative === '' ? '.wingfoil/directives' : `.wingfoil/directives/${relative}`;
    warnings.push(`directive entry '${shown}' skipped: ${reason}`);
  };
  for (const entry of entries) {
    if (entry.kind === 'skipped') {
      skip(entry.relative, entry.reason);
      continue;
    }
    const absolute = join(directivesDir, entry.relative);
    let raw: string;
    try {
      raw = readDocument(absolute);
    } catch (error) {
      skip(entry.relative, cannotBeRead(error));
      continue;
    }
    files.push(
      parseDirectiveFile(raw, `.wingfoil/directives/${entry.relative}`, entry.relative, (warning) =>
        warnings.push(`directive '.wingfoil/directives/${entry.relative}': ${warning}`),
      ),
    );
  }
  return { files, warnings };
}

/**
 * Load and validate every Directives file in isolation (task-004-decoupled-pillars), against
 * `spec-013-directive-frontmatter-schema`'s `DirectiveFrontmatter` (`src/directives/schema.ts`). Reads
 * every `.md` file under `.wingfoil/directives/**` (built-in + custom) **in the working tree**,
 * sorted deterministically (REQ-SYS-07: no unordered iteration in a context-building path), extracts
 * its frontmatter (`storage.extractFrontmatter`), and validates it against `DirectiveFrontmatter`.
 *
 * This is the *report* baseline — what the user has now — and it is what context assembly and the
 * MCP role Prompts read. A read that **gates** a mutation reads {@link loadDirectivesAtHead} instead
 * (`dl-080` (B)).
 *
 * The files only: an entry that cannot be resolved or read is skipped (task-143, `bug-125`) and its
 * warning dropped, since `src/core` does not print. A caller that can report the warnings reads
 * {@link loadDirectiveInventory} instead.
 */
export function loadDirectives(root: string): DirectiveFile[] {
  return loadDirectiveInventory(root).files;
}

/**
 * Load and validate every Directives file **as the repository has committed it** — the tree at
 * `HEAD`.
 *
 * This is the inventory a read that gates a mutation resolves against
 * (`checkAssignable`, `./directive-assign.ts`), per `dl-080-which-baseline-each-command-reads` option
 * (B), closing the `assign` half of `bug-086-directive-inventory-read-from-the-worktree`: an
 * untracked directive file used to be bindable, and the committed `roles.yaml` then named a directive
 * present in no commit — a dangling reference by construction, since every other clone gets the
 * binding without the file (REQ-SYS-08's referential integrity, the same way `bug-082` broke it for
 * `--role`). `directive remove` resolves the directive it deletes from the same tree, through
 * {@link loadDirectiveInventoryAtHead}, which also reports the symbolic links this skips (task-311).
 *
 * Unlike every other committed-baseline loader, this one needs a **directory listing at a revision**
 * (`storage.listPathsAtRev`, task-096) rather than one `readPathAtRev`: the pillar's members are
 * discovered, not named in advance. That missing primitive is why `task-091` deferred this half.
 *
 * Same schema and same error shapes as {@link loadDirectives}; only the source of the bytes differs.
 *
 * Returns an **array, never `null`**, unlike its three sibling committed-baseline loaders. They read
 * one named file, where "not committed" and "committed but empty" are different facts a caller may
 * need to tell apart; here the two collapse — a `HEAD` that does not resolve (no commits at all) and
 * a `HEAD` that commits no directive file both mean *the repository records no directive*, and both
 * produce the same refusal from the only gate that consults this (`checkAssignable`: every id is
 * unknown). `listPathsAtRev` keeps the distinction for callers that do need it.
 */
export function loadDirectivesAtHead(root: string): DirectiveFile[] {
  return atHeadOr(root, () => loadDirectivesAtRev(root, 'HEAD'), []);
}

/**
 * Load and validate every Directives file **as commit `rev` holds it** (task-137, `spec-012` §2
 * `stateRef`) — the general form of {@link loadDirectivesAtHead}, which is this at `'HEAD'`: the
 * `.md` files `storage.listBlobEntriesAtRev` lists under `.wingfoil/directives/` at that commit, in its
 * sorted order, all read in one batch with `storage.readPathsAtRev` at the resolved sha (task-283). An empty array when the commit holds no
 * directive file; a later commit and the working tree are never read. An entry the commit records as a
 * **symbolic link** is skipped, never parsed: its blob is the link's target text, not a directive (task-311 D6 (a)).
 *
 * @param rev - A revision naming one commit, resolved once (`resolveRevision`, `./revision.ts`).
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `rev` as given by default. A caller
 *   that resolved `HEAD` itself and passes the sha passes `'HEAD'` (task-354, `bug-317`).
 * @throws `RevisionError` when `rev` is malformed or names no commit — never an empty array.
 */
export function loadDirectivesAtRev(root: string, rev: string, label: string = rev): DirectiveFile[] {
  return directivesAt(root, resolveRevision(root, rev), label);
}

/**
 * {@link loadDirectivesAtRev} for a `sha` already resolved to a commit, read without resolving it again
 * (task-283, `bug-309`: `workflow next`, `status` and `show` read the directives at their snapshot's commit).
 *
 * @param sha - The full sha of a commit, as `resolveRevision` returned it; parse errors name it.
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `sha` by default. A caller that
 *   resolved `HEAD` to that sha passes `'HEAD'` (task-354, `bug-317`).
 */
export function loadDirectivesAtCommit(root: string, sha: string, label: string = sha): DirectiveFile[] {
  return directivesAt(root, sha, label);
}

function directivesAt(root: string, sha: string, label: string): DirectiveFile[] {
  return directiveEntriesAt(root, sha, label).files;
}

/**
 * The directives commit `sha` holds, with the `.md` entries it records as **symbolic links** set apart
 * (task-311, `dl-080` (B)). A link is a blob whose text is its target, not a directive: parsing that text
 * refused every read of the pillar at the commit (`E_MISSING_FRONTMATTER`), so one committed link made
 * every `directive assign` fail (task-311 D6 (a)). It is skipped, never parsed; `symlinks` lists it
 * root-relative, in the listing's sorted order, for a caller with a channel to report it.
 */
function directiveEntriesAt(
  root: string,
  sha: string,
  label: string,
): { readonly files: DirectiveFile[]; readonly symlinks: string[] } {
  const entries = listBlobEntriesAtCommit(root, sha, DIRECTIVES_DIR_PATH).filter((entry) => entry.path.endsWith('.md'));
  const symlinks = entries.filter((entry) => entry.symlink).map((entry) => entry.path);
  const paths = entries.filter((entry) => !entry.symlink).map((entry) => entry.path);
  // One batched read (`readPathsAtRev`, one `git cat-file --batch`) for every directive, not one `git show`
  // each (task-283, `bug-309`: 13 spawns per `workflow next` on this repository). `task-096`'s suite pins
  // this read by name, through the `../storage` barrel.
  const raws = readPathsAtRev(root, sha, paths);
  const files: DirectiveFile[] = [];
  paths.forEach((path, index) => {
    const raw = raws[index] as string | null;
    // Unreachable by construction — git has just listed this blob at the same sha. Skipping is still
    // the fail-closed answer: a directive nobody can read is a directive that does not exist, so a
    // binding to it is refused rather than committed.
    if (raw === null) return;
    files.push(parseDirectiveFile(raw, `${label}:${path}`, path.slice(DIRECTIVES_DIR_PATH.length + 1)));
  });
  return { files, symlinks };
}

/**
 * The directive inventory **as `HEAD` records it**, with what it had to skip (task-311, `bug-108`,
 * `dl-080` (B)): the committed counterpart of {@link loadDirectiveInventory}, read by the gate that
 * resolves the directive `directive remove` deletes.
 *
 * `files` is {@link loadDirectivesAtHead}'s answer. A `.md` entry `HEAD` records as a symbolic link is
 * skipped — no commit holds the directive it points at — and named twice: in `symlinks` (root-relative,
 * sorted), and in `warnings` as `directive entry '<path>' skipped at HEAD: it is a symbolic link, whose
 * target no commit records`. A repository with no commit yet answers the empty inventory. A committed
 * file that fails to parse or validate stays fatal (`ValidationError`, naming `HEAD:<path>`), as every
 * directive read is.
 */
export interface HeadDirectiveInventory extends DirectiveInventory {
  /** The `.md` paths `HEAD` records as symbolic links, root-relative and sorted; empty when none. */
  readonly symlinks: readonly string[];
}

/** See {@link HeadDirectiveInventory}. */
export function loadDirectiveInventoryAtHead(root: string): HeadDirectiveInventory {
  return atHeadOr(
    root,
    (): HeadDirectiveInventory => {
      const { files, symlinks } = directiveEntriesAt(root, resolveRevision(root, 'HEAD'), 'HEAD');
      const warnings = symlinks.map(
        (path) => `directive entry '${path}' skipped at HEAD: it is a symbolic link, whose target no commit records`,
      );
      return { files, warnings, symlinks };
    },
    { files: [], warnings: [], symlinks: [] },
  );
}

/**
 * Root-relative POSIX path of `roles.yaml` — the form git wants for a revision read (`<rev>:<path>`),
 * as opposed to the platform `join` every on-disk read uses. It lived in `./directive-assign.ts` until
 * task-096 moved it here, beside {@link DNA_YAML_PATH} / {@link MEMORY_YAML_PATH} and beside the
 * committed-baseline reader that uses it; `./directive-assign.ts` now **imports** it like any other
 * caller, and `src/core`'s barrel exports it from here.
 */
export const ROLES_YAML_PATH = '.wingfoil/roles.yaml' as const;

/**
 * Load and validate `.wingfoil/roles.yaml` in isolation (task-037-role-task-scoped-context,
 * REQ-STATE-05's `directive-loader`, P3.2/P3.7 role → directive bindings) — the same shared two-pass
 * pipeline (`readDocument` + `parseYaml` + `runValidation`) every other pillar loader uses, so this
 * pillar's own validation never depends on another pillar's schema (REQ-SYS-02). The working-tree
 * reader: `directives list` and the MCP role Prompts resolve a role's directives from it, while the
 * execution context (`assembleExecutionContext`, `./context.ts`) reads {@link loadRolesYamlAtRev} at its
 * `stateRef`.
 */
export function loadRolesYaml(root: string): RolesYaml {
  const raw = readConfigFile(root, ROLES_YAML_PATH);
  const data = parseYaml(raw, ROLES_YAML_PATH);
  refuseNewerFormat(data, ROLES_YAML_FORMAT, ROLES_YAML_PATH);
  return runValidation(RolesYaml, data, ROLES_YAML_PATH);
}

/**
 * Load and validate `.wingfoil/roles.yaml` **as the repository has committed it** — the version at
 * `HEAD` — returning `null` when no commit contains that path (an untracked `roles.yaml`, a committed
 * deletion of it, or a repository with no commits).
 *
 * This is the baseline REQ-SEC-07 clause (b) is answered from (`checkUnreferenced`,
 * `./directive-assign.ts`), per `dl-080-which-baseline-each-command-reads` option (B), closing the
 * `remove` half of `bug-086-directive-inventory-read-from-the-worktree`: an **uncommitted** deletion
 * of the two `- <id>` lines was enough to delete a directive file the committed `roles.yaml` still
 * bound — on the only verb in the system that destroys an artefact.
 *
 * `null` is not an error and does not fail closed there, unlike `loadDnaYamlAtHead`'s: "is anything
 * still referencing this asset" is a question a missing record *answers*, with "nothing" (which is
 * also how an absent `roles.yaml` has always been read — "no bindings yet", task-051/task-053). A
 * committed `roles.yaml` that does not **validate** is the different case, and that one does refuse.
 */
export function loadRolesYamlAtHead(root: string): RolesYaml | null {
  return atHeadOr(root, () => loadRolesYamlAtRev(root, 'HEAD'), null);
}

/**
 * Load and validate `.wingfoil/roles.yaml` **as commit `rev` holds it** (task-137, `spec-012` §2
 * `stateRef`) — the general form of {@link loadRolesYamlAtHead}, which is this at `'HEAD'`. `null` when
 * that commit does not hold the file; a later commit and the working tree are never read.
 *
 * @param rev - A revision naming one commit, resolved once (`resolveRevision`, `./revision.ts`).
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `rev` as given by default. A caller
 *   that resolved `HEAD` itself and passes the sha passes `'HEAD'` (task-354, `bug-317`).
 * @throws `RevisionError` when `rev` is malformed or names no commit — never an empty answer.
 */
export function loadRolesYamlAtRev(root: string, rev: string, label: string = rev): RolesYaml | null {
  return rolesYamlAt(root, resolveRevision(root, rev), label);
}

/**
 * {@link loadRolesYamlAtRev} for a `sha` already resolved to a commit, read without resolving it again
 * (task-283, `bug-309`).
 *
 * @param sha - The full sha of a commit, as `resolveRevision` returned it; parse errors name it.
 * @param label - How warnings and errors name the revision (`<label>:<path>`); `sha` by default. A caller that
 *   resolved `HEAD` to that sha passes `'HEAD'` (task-354, `bug-317`).
 */
export function loadRolesYamlAtCommit(root: string, sha: string, label: string = sha): RolesYaml | null {
  return rolesYamlAt(root, sha, label);
}

function rolesYamlAt(root: string, sha: string, label: string): RolesYaml | null {
  const raw = readPathAtRev(root, sha, ROLES_YAML_PATH);
  if (raw === null) return null;
  const file = `${label}:${ROLES_YAML_PATH}`;
  const data = parseYaml(raw, file);
  refuseNewerFormat(data, ROLES_YAML_FORMAT, file);
  return runValidation(RolesYaml, data, file);
}
