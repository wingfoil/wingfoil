/**
 * The reusable git-commit primitive (task-018-implement-git-backed-storage, P1.1, REQ-SYS-01).
 *
 * `writeDocument` (./document) writes bytes only; nothing else in `src/storage` turns a set of
 * writes into a commit, yet every mutating core operation must return a `CoreResult.commit`
 * `{sha, message}` (src/core/types). This is that missing producer: it stages **only** the scoped
 * paths it is handed — never `git add -A`/`git add .`, which would sweep in unrelated working-tree
 * changes (and, in a WingFoil worktree, the `node_modules` symlink) — and produces **exactly one**
 * commit, returning its full sha. Every mutating Wave-3 task (task-019 versioning, task-020 memory
 * add, task-025 dna set, task-029 `wingfoil init`) turns its writes into a single attributable
 * commit through this one helper, so the "one operation = one scoped commit" convention
 * (AGENTS.md §5.1) has a single implementation rather than being re-derived per task.
 *
 * Mirrors the git-primitive style in `src/memory/git-log.ts`: `execFileSync('git', …)` (never a
 * shell), `-C <root>` to target the repository, and `env: process.env` passed **explicitly** — the
 * latter matters under Jest, whose worker env is not the ambient shell's, so relying on the default
 * env silently drops `GIT_*` overrides a test sets (the task-014 env-isolation gotcha).
 */
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'fs';
import { dirname, isAbsolute, join, relative, sep } from 'path';

import { formatVersionTrailer, readBuildStamp } from './build-stamp';
import { isDryRunActive, planDiff, refuseDuringDryRun, stopWithPlan } from './dry-run';
import { E_COMMIT_FAILED, E_GIT_READ_FAILED, E_INVALID_REVISION, StorageError } from './errors';
import { gitFailureDetail, runGitRead, runGitReadBytes } from './git-read';
import type { GitReadOptions } from './git-read';

/** Options for {@link commitPaths} — carries the git-author/env override used by callers (e.g. task-029's wizard). */
export interface CommitOptions {
  /** Additional environment for the git invocations (merged over `process.env`). */
  readonly env?: NodeJS.ProcessEnv;
  /**
   * The commit's author, passed to git as `GIT_AUTHOR_NAME` / `GIT_AUTHOR_EMAIL` in its environment,
   * over `process.env` and over any `GIT_AUTHOR_*` in {@link CommitOptions.env}. Set by a caller that
   * has already checked an identity and must record exactly that one (task-132, `bug-149`); absent,
   * git resolves the author itself. The environment, not `--author "<name> <<email>>"`: git re-parses
   * that string, so a `<` in the name moved the email it recorded (task-132 review, finding 2).
   */
  readonly author?: { readonly name: string; readonly email: string };
  /**
   * The success warnings the operation has collected before it commits (task-210 review, F4). The real
   * run ignores them — the operation reports them itself — while a dry run, which stops at the commit,
   * carries them into its result, so `--dry-run` warns about what the real run would warn about.
   */
  readonly warnings?: readonly string[];
  /**
   * {@link CommitOptions.warnings} as a dry run words them, when a warning reports something done ("was
   * rewritten") that a plan only intends ("would be rewritten"). Absent, a dry run carries `warnings`.
   */
  readonly plannedWarnings?: readonly string[];
  /**
   * Trailer lines (`Key: value`) the commit records in its **final** paragraph, before the
   * `WingFoil-Version:` line ({@link stampedMessage}) — the one paragraph git reads trailers from
   * (`%(trailers)`). `workflow finalize`'s phase-record trailers (`spec-003` § "Evidence", task-226) and
   * `memory add --workflow`'s step linkage (task-227, `spec-017` §4.8) ride here: in a paragraph of their
   * own before the signature, git would not read them. Absent or empty, the message is exactly what it was
   * before.
   */
  readonly trailers?: readonly string[];
  /**
   * The agent attribution of `spec-018` §2.2 (task-334): in an agent's session, the `team.agents` entry and the model
   * the commit's `Co-Authored-By:` and `AI-Model:` trailers name, appended by {@link stampedMessage} after the
   * `WingFoil-Version:` line, in the same final paragraph. Passed explicitly by each writer's caller, never read from
   * the invocation here (design D2): `agent execute`'s run record and `init` pass none (`spec-018` §1.1, §2.1). Absent,
   * the message is byte for byte what it was before (`spec-018` §6 T-10).
   */
  readonly attribution?: CommitAttribution;
}

/**
 * The agent a commit names as its co-author (`spec-018` §2.2–§2.4): the `team.agents` entry's `name` and `email`, the
 * model identifier, and — when the entry is the first one by default (§2.3 rule 4) — the `note` the body opens with.
 */
export interface CommitAttribution {
  readonly name: string;
  readonly email: string;
  readonly model: string;
  /** The prose line `Attributed to the first team.agents entry, <name>: …`, the body's first paragraph (§2.3 rule 4). */
  readonly note?: string;
}

/** The environment git runs with: `process.env`, with {@link CommitOptions.env} merged over it. */
function gitEnv(options: CommitOptions): NodeJS.ProcessEnv {
  return options.env ? { ...process.env, ...options.env } : process.env;
}

function runGit(root: string, args: readonly string[], options: CommitOptions): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf-8', env: gitEnv(options) });
}

/**
 * {@link runGit} for a **probe** — an invocation whose failure is an expected answer rather than an
 * error, or whose stderr is noise the caller must not surface, so git's own diagnostic does not reach
 * the caller's stderr. Without `stdio[2]: 'ignore'`, `execFileSync` inherits fd 2 and
 * `git show HEAD:<untracked>` prints `fatal: path … exists on disk, but not in 'HEAD'` into the
 * user's terminal alongside the message the CLI actually meant to emit.
 *
 * The second case arrived with task-092: `git status --porcelain -- <path>` exits **0** but prints
 * `warning: could not open directory '<dir>/': No such file or directory` when an intermediate
 * directory of the pathspec is absent — the ordinary case for a write guard asking about a file that
 * has not been created yet. A non-zero exit still raises through `execFileSync` exactly as before.
 */
function probeGit(root: string, args: readonly string[], options: CommitOptions): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf-8', env: gitEnv(options), stdio: ['ignore', 'pipe', 'ignore'] });
}

/** git's exit status for `fatal:` — an absent path, an unresolvable revision, no repository. */
const GIT_FATAL = 128;

/** {@link CommitOptions} as the read helper takes them, with the exit statuses that are answers. */
function gitReadOptions(options: CommitOptions, accepted: readonly number[]): GitReadOptions {
  return options.env ? { accepted, env: options.env } : { accepted };
}

/**
 * `message` with the build signature appended as the final trailer paragraph (task-192, `dl-111`): a blank
 * line, then `WingFoil-Version: <semver> (<sha>)` ({@link readBuildStamp}). The caller's
 * {@link CommitOptions.trailers}, when given, open that paragraph (task-226's phase record, task-227's step
 * linkage); {@link CommitOptions.attribution}, when given, closes it with `Co-Authored-By:` and `AI-Model:` after the
 * signature, and puts its `note` first in the body (`spec-018` §2.2, §2.3 rule 4; task-334). Without an attribution
 * the signature is the paragraph's last line, as before.
 *
 * A final paragraph of trailers, never a line merged into the caller's body: git reads trailers from the
 * message's final paragraph only, and so does `parseReasonBlock` (`src/memory/commit-message.ts`),
 * whose `Reason:` block ends where that paragraph begins. Merged into an `Approver:`/`Reason:` body
 * (what `git commit --trailer` would do, since that body is itself trailer-shaped), the signature would
 * turn the whole body into the trailer block and cut a multi-line reason short. The caller's message
 * is trimmed of trailing whitespace first, which `--cleanup=whitespace` would drop anyway.
 */
function stampedMessage(message: string, trailers: readonly string[] = [], attribution?: CommitAttribution): string {
  const agentLines = attribution ? [`Co-Authored-By: ${attribution.name} <${attribution.email}>`, `AI-Model: ${attribution.model}`] : [];
  const paragraph = [...trailers, formatVersionTrailer(readBuildStamp()), ...agentLines].join('\n');
  return `${withNote(message.replace(/\s+$/, ''), attribution?.note)}\n\n${paragraph}`;
}

/**
 * `message` with `note`, when given, as its body's first paragraph: right after the subject, before every other body
 * line (`spec-018` §2.3 rule 4) — so a `Reason:` block, which runs to the trailer paragraph, never takes it in.
 */
function withNote(message: string, note: string | undefined): string {
  if (note === undefined) return message;
  const newline = message.indexOf('\n');
  if (newline === -1) return `${message}\n\n${note}`;
  const body = message.slice(newline + 1).replace(/^\s+/, '');
  return body.length === 0 ? `${message.slice(0, newline)}\n\n${note}` : `${message.slice(0, newline)}\n\n${note}\n\n${body}`;
}

/** The code of {@link ApprovalTrailerError} (`spec-018` §3.3). */
export const E_AGENT_TRAILER_ON_APPROVAL = 'E_AGENT_TRAILER_ON_APPROVAL';

/**
 * A line that makes a commit an approval commit: `Approver:`, any letter case (`spec-018` §0). One of the pair
 * `spec-020` §4.9 shares (AC-4, task-365): the commit primitive's refusal here, the `--reason` defect of
 * `src/memory/commit-message.ts` and `wingfoil verify`'s `approval-agent-trailer` check
 * (`src/core/governance-check.ts`) read this one object. No `g` flag, so `test` keeps no state; with `m` it serves a
 * whole message and a single line alike.
 */
export const APPROVER_LINE_RE = /^approver:/im;

/**
 * An agent trailer line, any letter case, anywhere in the message (`spec-018` §0) — the other half of the pair
 * {@link APPROVER_LINE_RE} documents, read by the same three readers.
 */
export const AGENT_TRAILER_LINE_RE = /^(co-authored-by|ai-model):/im;

/** Each agent trailer key in its canonical spelling, as the refusal names it. */
const AGENT_TRAILER_KEYS: Readonly<Record<string, string>> = { 'co-authored-by': 'Co-Authored-By', 'ai-model': 'AI-Model' };

/**
 * `E_AGENT_TRAILER_ON_APPROVAL` (`spec-018` §3.3, task-333 design D7): the commit primitive was asked to write an
 * approval commit — its message has an `Approver:` line — that would carry an agent trailer (`Co-Authored-By:` or
 * `AI-Model:`). Thrown before any path is written or staged and before a dry run's plan, so nothing was written; it
 * reaches the CLI as the `error:` line, exit `1`. The backstop behind the agent-context refusal (§3.1): it holds for
 * every writer, whatever brought the trailer.
 */
export class ApprovalTrailerError extends StorageError {
  /** The subject of the refused commit. */
  readonly subject: string;
  /** The agent trailer key found first, canonically spelled (`Co-Authored-By` or `AI-Model`). */
  readonly key: string;

  constructor(subject: string, key: string) {
    super(
      E_AGENT_TRAILER_ON_APPROVAL,
      `the commit '${subject}' records an approval and would carry an agent trailer (${key}:), which an approval never ` +
        'carries (dl-212, git-conventions §7); nothing was written',
    );
    this.name = 'ApprovalTrailerError';
    this.subject = subject;
    this.key = key;
    Object.setPrototypeOf(this, ApprovalTrailerError.prototype);
  }
}

/**
 * Refuse, by throwing {@link ApprovalTrailerError}, a stamped commit message that has an `Approver:` line and an agent
 * trailer line (`spec-018` §3.3). Run first by each writer — {@link commitPaths}, {@link commitEmpty},
 * {@link writeAndCommit} — on the message it would record, its {@link CommitOptions.trailers} and
 * {@link CommitOptions.attribution} included.
 */
function refuseAgentTrailerOnApproval(message: string, options: CommitOptions): void {
  const stamped = stampedMessage(message, options.trailers, options.attribution);
  if (!APPROVER_LINE_RE.test(stamped)) return;
  const found = AGENT_TRAILER_LINE_RE.exec(stamped);
  if (found === null) return;
  const subject = (/^.*/.exec(message) as RegExpExecArray)[0];
  throw new ApprovalTrailerError(subject, AGENT_TRAILER_KEYS[(found[1] as string).toLowerCase()] as string);
}

/**
 * Stage exactly `paths` (root-relative or absolute; each passed verbatim after `--` so a path that
 * looks like a flag is never misread) and create a single commit with `message` that contains **only**
 * those paths, returning the new commit's 40-hex sha. Other changes already staged in the index are
 * neither committed nor unstaged (bug-027) — this also holds for the first commit of an empty
 * repository (`wingfoil init`).
 *
 * **What the commit records is `message` plus the build signature** (task-192, `dl-111`): a final
 * trailer paragraph `WingFoil-Version: <semver> (<sha>)` ({@link stampedMessage}), so every commit
 * WingFoil writes says which build wrote it and a hand-written one carries no such line. The body is
 * normalized by `--cleanup=whitespace`, pinned rather than inherited from `commit.cleanup`
 * (`bug-051`). Callers keep returning their own `message` in `CoreResult.commit`; the signature is
 * this primitive's, not the operation's.
 *
 * Determinism note (REQ-SYS-07): a git commit's sha necessarily incorporates the author/commit
 * timestamp, so two runs produce different shas — that is inherent to *creating* history and is not
 * a context-building read path (the determinism rule targets read/derivation paths, e.g.
 * `computeStateSnapshot`), so it is correct and intended here.
 *
 * A mutating operation commits through {@link writeAndCommit}, which writes, commits and undoes a
 * refused commit in one place; during a dry run this function throws instead of committing (task-210).
 *
 * @throws {@link ApprovalTrailerError} (`E_AGENT_TRAILER_ON_APPROVAL`) first, before `git add`, for an approval
 *   commit that would carry an agent trailer (`spec-018` §3.3).
 * @throws whatever `git` raises (via `execFileSync`) — e.g. nothing staged to commit, or `root` is
 *   not a git repository. Callers that must translate those into a `CoreResult` do so at their layer
 *   (see `src/core/init.ts`); this primitive stays a thin, throwing mechanism by design.
 */
export function commitPaths(
  root: string,
  paths: readonly string[],
  message: string,
  options: CommitOptions = {},
): string {
  refuseAgentTrailerOnApproval(message, options);
  refuseDuringDryRun('commitPaths');
  return commitPathsNow(root, paths, message, options);
}

/**
 * {@link commitPaths} without the dry-run guard — what {@link writeAndCommit} runs once it has decided
 * this is a real run. git's stderr is captured rather than inherited (task-210, `bug-217`): a refusing
 * hook's text reaches the caller inside the error, which {@link writeAndCommit} rewords, instead of
 * being printed raw to the operator's terminal before WingFoil's own message.
 */
function commitPathsNow(root: string, paths: readonly string[], message: string, options: CommitOptions): string {
  quietGit(root, ['add', '--', ...paths], options);
  // `--only -- <paths>` records exactly these paths, whatever else is staged: anything a caller or
  // another tool already staged stays staged and uncommitted (bug-027). A plain `git commit` would
  // commit the whole index under a subject that names only this operation.
  const commitOptions = withAuthor(options);
  // `--cleanup=whitespace` (bug-051): the body's normal form — trailing whitespace stripped, blank-line
  // runs collapsed, a `#` line kept — is the tool's, whatever `commit.cleanup` the operator's or the
  // repository's git config sets. Unpinned, `strip` deleted a reason line opening with `#` and
  // `verbatim` kept what `dl-067` clause 3 declares removed.
  quietGit(root, ['commit', '--only', '--quiet', '--cleanup=whitespace', '-m', stampedMessage(message, options.trailers, options.attribution), '--', ...paths], commitOptions);
  return runGit(root, ['rev-parse', 'HEAD'], options).trim();
}

/** {@link CommitOptions} with the pinned author, when one is given, in git's environment (task-132). */
function withAuthor(options: CommitOptions): CommitOptions {
  return options.author ? { ...options, env: { ...options.env, GIT_AUTHOR_NAME: options.author.name, GIT_AUTHOR_EMAIL: options.author.email } } : options;
}

/**
 * The root-relative paths the index holds a change to, against `HEAD` (`git diff --cached --name-only`),
 * in git's order — what a plain `git commit` would record. Empty when the index matches `HEAD`.
 */
export function stagedPaths(root: string, options: CommitOptions = {}): string[] {
  return runGit(root, ['-c', 'core.quotePath=false', 'diff', '--cached', '--name-only', '-z'], options)
    .split('\0')
    .filter((path) => path.length > 0);
}

/**
 * Make one commit that changes **no file** — `workflow finalize`'s phase record (`spec-017` §7.9, task-226) —
 * with `message`, {@link CommitOptions.trailers} and the build signature in its final paragraph, returning
 * its sha. The commit primitive's third form, beside {@link writeAndCommit}:
 *
 * - **`git commit --only --allow-empty`, no pathspec** — git's documented form for an empty commit that
 *   records nothing the index holds: a change the operator staged is neither committed nor unstaged
 *   (`bug-027`, `dl-106`), even when a caller skipped the dirty-index guard (`requireCleanIndex`,
 *   `src/core/write-guard.ts`) that refuses it first.
 * - **`--cleanup=whitespace`** pinned over `commit.cleanup` (`bug-051`), as for every tool commit.
 * - **Dry run** (`dl-106` W2): inside `captureDryRun` nothing is committed; the plan is the subject, the
 *   full message, no paths and no diff.
 *
 * @throws {@link ApprovalTrailerError} (`E_AGENT_TRAILER_ON_APPROVAL`) first, before a dry run's plan, for an
 *   approval commit that would carry an agent trailer (`spec-018` §3.3).
 * @throws {@link CommitFailure} (`E_COMMIT_FAILED`) when git does not make the commit (a refusing hook);
 *   nothing was written, so there is nothing to put back.
 */
export function commitEmpty(root: string, message: string, options: CommitOptions = {}): string {
  refuseAgentTrailerOnApproval(message, options);
  const stamped = stampedMessage(message, options.trailers, options.attribution);
  if (isDryRunActive()) {
    stopWithPlan({ dryRun: true, subject: (/^.*/.exec(message) as RegExpExecArray)[0], message: stamped, paths: [], diff: '' }, options.plannedWarnings ?? options.warnings);
  }
  try {
    quietGit(root, ['commit', '--only', '--allow-empty', '--quiet', '--cleanup=whitespace', '-m', stamped], withAuthor(options));
  } catch (error) {
    throw new CommitFailure(root, [], gitExplanation(error), undefined);
  }
  return runGit(root, ['rev-parse', 'HEAD'], options).trim();
}

/** {@link runGit} with stderr captured into the thrown error instead of inherited by the terminal. */
function quietGit(root: string, args: readonly string[], options: CommitOptions): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf-8', env: gitEnv(options), stdio: ['ignore', 'pipe', 'pipe'] });
}

// --- The one write-and-commit primitive (task-210, dl-106 W2, bug-217) -------------------------

/**
 * One path a write changes: its new `content`, or `null` to delete it. `path` is root-relative or
 * absolute, as {@link commitPaths} accepts it.
 */
export interface PathChange {
  readonly path: string;
  readonly content: string | null;
}

/** A path as {@link writeAndCommit} handles it: both spellings, and its state before the write. */
interface PlannedChange {
  readonly absolute: string;
  readonly relative: string;
  readonly content: string | null;
}

/** `path` relative to `root`, with `/` separators — the spelling git and the plan use. */
function repoRelative(root: string, path: string): string {
  return (isAbsolute(path) ? relative(root, path) : path).split(sep).join('/');
}

/**
 * Write `changes` and commit exactly those paths as one commit with `message`, returning its sha — the
 * single primitive every mutating operation writes through (task-210), so that two behaviours are
 * implemented once for all of them:
 *
 * - **Dry run** (`dl-106` W2, `spec-008` §2 `--dry-run`). Inside `captureDryRun` (`./dry-run`), nothing
 *   is written: the commit the call would make — subject, full message with the `WingFoil-Version:`
 *   trailer, sorted root-relative paths, and the diff from `HEAD` to the blobs it would record
 *   (`planDiff`) — is recorded with {@link CommitOptions.warnings}, and the operation stops here. Every
 *   guard and refusal the operation runs before its write has already run, so a dry run of a refused
 *   operation is refused the same way.
 * - **A failed commit leaves nothing behind** (`bug-217`). When writing a file or git's `add`/`commit`
 *   fails (a refusing hook, a full disk, an unparseable author date, a held `index.lock`), the working
 *   tree is put back first — a created file is deleted, then every directory the write created, deepest
 *   first across all paths; an overwritten or deleted file gets its bytes back — and then, when it
 *   differs from what it was, the index entry of every path, whatever the operator had staged there. So
 *   a retry of `memory add` gets the same id and nothing rides into the operator's next commit. A git
 *   failure is then reported as {@link CommitFailure} (`E_COMMIT_FAILED`), naming the paths repository-
 *   relative and quoting git's explanation with the project root removed — and, if the index could not
 *   be put back, saying so. A filesystem failure is rethrown as it was raised (the index is untouched by
 *   then).
 *
 * - **No agent trailer on an approval** (`spec-018` §3.3, task-333). Before the dry run's plan and before any
 *   write, a message with an `Approver:` line and a `Co-Authored-By:` or `AI-Model:` line throws
 *   {@link ApprovalTrailerError}: nothing is written or staged.
 *
 * Callers run their confinement and dirty-target guards before calling: this primitive writes where it
 * is told.
 */
export function writeAndCommit(root: string, changes: readonly PathChange[], message: string, options: CommitOptions = {}): string {
  return writeAndCommitChecked(root, changes, message, options).sha;
}

/**
 * What {@link writeAndCommitChecked} reports: the commit, the problems its post-commit scope check found (none:
 * the commit stands), and — when there were problems — whether the commit was undone and, if not, why.
 */
export interface CheckedCommit {
  readonly sha: string;
  readonly problems: readonly string[];
  readonly undone: boolean;
  /** Why the commit could not be undone; `undefined` when it was, or when there was nothing to undo. */
  readonly notUndoneReason?: string;
  /** Why the written paths' index entries could not be put back after the undo; `undefined` when they were, or when nothing was undone. */
  readonly indexProblem?: string;
  /** The other paths the commit changed, whose index entries could not be reset after the undo, and git's explanation (root-relative). */
  readonly resetProblem?: { readonly paths: readonly string[]; readonly reason: string };
  /** The written files that could not be put back after the undo, each with the reason (root-relative); every one was tried. */
  readonly restoreProblems?: readonly { readonly path: string; readonly reason: string }[];
}

/**
 * {@link writeAndCommit} with a post-condition on the commit it made (`task-393`, `bug-494`): `check` is given the
 * new commit's sha and returns the problems it finds in what the commit contains (a `pre-commit` hook's edit, a
 * file it added). With problems the commit is **undone** when it is still the branch tip and its parent is the
 * `HEAD` recorded before the write — `git update-ref HEAD <before> <new>`, whose third argument makes git refuse
 * if the ref moved — and the written paths' bytes and index entries are put back, and the other paths the commit
 * changed leave the index (their files stay in the working tree). Otherwise nothing is touched and
 * {@link CheckedCommit.notUndoneReason} says why. The undone commit stays in the reflog.
 *
 * Once the `update-ref` has succeeded the commit **is** undone, whatever follows: the reset of the other paths, the
 * restore of each written file and the restore of the index entries are each tried even when an earlier one failed,
 * and each failure is a typed field ({@link CheckedCommit.resetProblem}, {@link CheckedCommit.restoreProblems},
 * {@link CheckedCommit.indexProblem}), worded relative to the root. `notUndoneReason` is for a failure before the
 * `update-ref` or of the `update-ref` itself.
 */
export function writeAndCommitChecked(
  root: string,
  changes: readonly PathChange[],
  message: string,
  options: CommitOptions = {},
  check?: (sha: string) => readonly string[],
): CheckedCommit {
  refuseAgentTrailerOnApproval(message, options);
  const planned: PlannedChange[] = changes.map((change) => ({
    absolute: isAbsolute(change.path) ? change.path : join(root, change.path),
    relative: repoRelative(root, change.path),
    content: change.content,
  }));
  if (isDryRunActive()) {
    const sorted = [...planned].sort((a, b) => Number(a.relative > b.relative) - Number(a.relative < b.relative));
    stopWithPlan(
      {
        dryRun: true,
        subject: (/^.*/.exec(message) as RegExpExecArray)[0],
        message: stampedMessage(message, options.trailers, options.attribution),
        paths: sorted.map((change) => change.relative),
        diff: sorted.map((change) => planDiff(root, change.relative, change.content, gitEnv(options))).join(''),
      },
      options.plannedWarnings ?? options.warnings,
    );
  }

  const relativePaths = planned.map((change) => change.relative);
  const indexBefore = indexEntries(root, relativePaths, options);
  const bytesBefore = planned.map((change) => (existsSync(change.absolute) ? readFileSync(change.absolute) : null));
  // Read before anything is written, so that a failure here leaves nothing changed (task-393, third review).
  const headBefore = check === undefined ? null : resolveCommitAtRev(root, 'HEAD', options);
  const createdDirectories: { readonly file: string; readonly created: string }[] = [];
  // Every path is tried even when an earlier one fails; what could not be put back is returned, root-relative paths.
  const restoreWorkingTree = (): { readonly path: string; readonly reason: string }[] => {
    const problems: { path: string; reason: string }[] = [];
    planned.forEach((change, index) => {
      const bytes = bytesBefore[index] ?? null;
      try {
        if (bytes !== null) writeFileSync(change.absolute, bytes);
        else if (existsSync(change.absolute)) unlinkSync(change.absolute);
      } catch (error) {
        problems.push({ path: change.relative, reason: (error as Error).message });
      }
    });
    removeCreatedDirectories(createdDirectories);
    return problems;
  };

  try {
    for (const change of planned) {
      if (change.content === null) {
        unlinkSync(change.absolute);
      } else {
        const created = mkdirSync(dirname(change.absolute), { recursive: true });
        if (created !== undefined) createdDirectories.push({ file: change.absolute, created });
        writeFileSync(change.absolute, change.content, 'utf-8');
      }
    }
  } catch (error) {
    const notRestored = restoreWorkingTree();
    if (notRestored.length === 0) throw error;
    // Name every file the restore could not put back, root-relative (task-393, third review, finding 2).
    const left = notRestored.map((problem) => `${problem.path}: ${withoutRoot(root, problem.reason)}`).join('; ');
    throw new Error(`${withoutRoot(root, error instanceof Error ? error.message : String(error))} — the working tree could not be put back (${left}): check it with git status`, { cause: error });
  }
  let sha: string;
  try {
    sha = commitPathsNow(root, changes.map((change) => change.path), message, options);
  } catch (error) {
    const notRestored = restoreWorkingTree();
    const indexProblem = restoreIndexIfChanged(root, relativePaths, indexBefore, options);
    const files = notRestored.map((problem) => `${problem.path} could not be put back (${withoutRoot(root, problem.reason)})`);
    throw new CommitFailure(
      root,
      relativePaths,
      gitExplanation(error),
      indexProblem === undefined ? undefined : withoutRoot(root, indexProblem),
      files.length === 0 ? undefined : files.join('; '),
    );
  }
  let problems: readonly string[] = [];
  if (check !== undefined) {
    try {
      problems = check(sha);
    } catch (error) {
      // The commit exists and nothing undid it (task-393, third review, finding 3).
      throw new Error(`the commit ${sha} was made and is still on the branch; its scope check failed: ${withoutRoot(root, error instanceof Error ? error.message : String(error))}`, { cause: error });
    }
  }
  if (problems.length === 0) return { sha, problems, undone: false };

  const refused = (reason: string): CheckedCommit => ({ sha, problems, undone: false, notUndoneReason: withoutRoot(root, reason) });
  if (headBefore === null) return refused('there was no commit before it');
  // Up to and including the update-ref the commit is still there: a failure is "could not be undone".
  let others: string[];
  try {
    if (resolveCommitAtRev(root, 'HEAD', options) !== sha) return refused('the branch has moved since');
    if (resolveCommitAtRev(root, `${sha}^`, options) !== headBefore) return refused('its parent is not the commit the branch was at');
    others = changedPathsBetween(root, headBefore, sha, options).filter((path) => !relativePaths.includes(path));
    quietGit(root, ['update-ref', '-m', `wingfoil: undo ${sha}, it carried more than its scope`, 'HEAD', headBefore, sha], options);
  } catch (error) {
    return refused(gitExplanation(error));
  }
  // The branch is back: the commit is undone, whatever the restores below do. Each is tried, and each failure is
  // reported as a field, worded relative to the root.
  let resetProblem: { readonly paths: readonly string[]; readonly reason: string } | undefined;
  if (others.length > 0) {
    try {
      quietGit(root, ['reset', '-q', headBefore, '--', ...others], options);
    } catch (error) {
      resetProblem = { paths: others, reason: withoutRoot(root, gitExplanation(error)) };
    }
  }
  const restoreProblems = restoreWorkingTree().map((problem) => ({ path: problem.path, reason: withoutRoot(root, problem.reason) }));
  const indexProblem = restoreIndexIfChanged(root, relativePaths, indexBefore, options);
  return {
    sha,
    problems,
    undone: true,
    ...(resetProblem === undefined ? {} : { resetProblem }),
    ...(restoreProblems.length === 0 ? {} : { restoreProblems }),
    ...(indexProblem === undefined ? {} : { indexProblem: withoutRoot(root, indexProblem) }),
  };
}

/**
 * `E_COMMIT_FAILED` (task-210, `bug-217`): git did not make the commit of a write, and
 * {@link writeAndCommit} has put the working tree back. Carries its parts so a caller that must word
 * the failure differently (approve's supersede recovery) does not parse the message.
 */
export class CommitFailure extends StorageError {
  /** The repository-relative paths the commit would have contained. */
  readonly paths: readonly string[];
  /** git's explanation, on one line, with the project root removed. */
  readonly gitDetail: string;
  /** Why the index entries could not be put back, when they could not; `undefined` when they were. */
  readonly indexProblem: string | undefined;
  /** Which written files could not be put back, and why, when some could not; `undefined` when they all were. */
  readonly fileProblem: string | undefined;

  constructor(root: string, paths: readonly string[], raw: string, indexProblem: string | undefined, fileProblem?: string) {
    const gitDetail = withoutRoot(root, raw);
    const left: string[] = [];
    if (fileProblem !== undefined) left.push(`the working tree could not be put back (${fileProblem})`);
    if (indexProblem !== undefined) left.push(`the index entries of ${paths.join(', ')} could not be put back (${indexProblem})`);
    const outcome =
      left.length === 0
        ? 'nothing was committed, and the working tree and the index are as they were'
        : `nothing was committed${fileProblem === undefined ? ' and the working tree is as it was' : ''}, but ${left.join(' and ')}: check them with git status`;
    super(E_COMMIT_FAILED, `git did not commit ${committedWhat(paths)}: ${gitDetail} — ${outcome}`);
    this.name = 'CommitFailure';
    this.paths = paths;
    this.gitDetail = gitDetail;
    this.indexProblem = indexProblem;
    this.fileProblem = fileProblem;
    Object.setPrototypeOf(this, CommitFailure.prototype);
  }
}

/**
 * The reason a caller quotes for a failed write it reports in its own words (approve's supersede
 * recovery, task-210 review F5): for a {@link CommitFailure}, `E_COMMIT_FAILED: git did not commit
 * <paths>: <explanation>` — without the clause saying the working tree is as it was, which such a caller
 * is about to make untrue — plus the index problem, if any; for anything else, `String(error)`.
 */
export function commitFailureSummary(error: unknown): string {
  if (!(error instanceof CommitFailure)) return String(error);
  const index = error.indexProblem === undefined ? '' : ` (the index entries could not be put back: ${error.indexProblem})`;
  return `${E_COMMIT_FAILED}: git did not commit ${committedWhat(error.paths)}: ${error.gitDetail}${index}`;
}

/** What a failed commit would have recorded: its paths, or `an empty commit` for {@link commitEmpty}'s. */
function committedWhat(paths: readonly string[]): string {
  return paths.length === 0 ? 'an empty commit' : paths.join(', ');
}

/** `git ls-files -s -z` of `paths`: the `mode oid stage\tpath` records the index holds for them. */
function indexEntries(root: string, paths: readonly string[], options: CommitOptions): string[] {
  return runGit(root, ['ls-files', '-s', '-z', '--', ...paths], options)
    .split('\0')
    .filter((record) => record.length > 0);
}

/**
 * Put the index entries of `paths` back to `entries` when they differ from them now — drop what was not
 * there, reinstate what was. Best effort: a failure (a held `index.lock`) is returned as git's
 * explanation rather than thrown, so the caller still reports the commit failure in its own words.
 */
function restoreIndexIfChanged(root: string, paths: readonly string[], entries: readonly string[], options: CommitOptions): string | undefined {
  try {
    if (indexEntries(root, paths, options).join('\0') === entries.join('\0')) return undefined;
    quietGit(root, ['update-index', '--force-remove', '--', ...paths], options);
    if (entries.length > 0) {
      execFileSync('git', ['-C', root, 'update-index', '-z', '--index-info'], {
        input: entries.map((entry) => `${entry}\0`).join(''),
        env: gitEnv(options),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    }
    return undefined;
  } catch (error) {
    return gitExplanation(error);
  }
}

/**
 * Remove every directory a write created — for each file, from its own directory up to and including the
 * first directory `mkdirSync({recursive})` created for it — **deepest first across all files**, so a
 * directory emptied by removing a deeper one is removed in turn. One that is not empty stays: something
 * else now lives there, and it is not this write's to remove.
 */
function removeCreatedDirectories(created: readonly { readonly file: string; readonly created: string }[]): void {
  const directories = new Set<string>();
  for (const entry of created) {
    for (let directory = dirname(entry.file); ; directory = dirname(directory)) {
      directories.add(directory);
      if (directory === entry.created || dirname(directory) === directory) break;
    }
  }
  const depth = (path: string): number => path.split(sep).length;
  for (const directory of [...directories].sort((a, b) => depth(b) - depth(a) || Number(a < b) - Number(a > b))) {
    try {
      rmdirSync(directory);
    } catch {
      // Not empty: it holds something this write did not create.
    }
  }
}

/** git's explanation of a failed run: its stderr when it wrote one, else the error's own message. */
function gitExplanation(error: unknown): string {
  const captured = (error as { stderr?: unknown }).stderr;
  // A commit with nothing to record explains itself on stdout only; the message (`Command failed: git
  // -C <root> …`) is then what there is, and its root is removed by `withoutRoot`.
  return typeof captured === 'string' && captured.trim().length > 0 ? captured : (error as Error).message;
}

/**
 * `text` on one line, with every spelling of the project root removed — `<root>/x` becomes `x`, a bare
 * `<root>` becomes `.` — so no absolute path reaches the operator (the `bug-251` class).
 */
export function withoutRoot(root: string, text: string): string {
  // The longer spelling first, so that one spelling being a prefix of the other leaves no fragment.
  const real = realpathSync(root);
  let detail = text;
  for (const spelling of real.length >= root.length ? [real, root] : [root, real]) {
    detail = detail.split(`${spelling}${sep}`).join('').split(spelling).join('.');
  }
  return detail
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('; ');
}

// --- Read primitives for asserting what a commit CONTAINS (task-088, bug-076) ------------------
//
// `commitPaths` above bounds a commit by *pathspec*; nothing bounded it by *content*, so a path that
// was already modified on disk rode into a commit whose subject declared only a state change. The
// three readers below are what lets a caller assert the diff a commit actually carries, instead of
// re-reading the file on disk and finding — truthfully, and uselessly — that it says what it should.

/**
 * git's canonical empty tree object, the same on every repository (`git hash-object -t tree
 * /dev/null`). Used as the parent of a **root** commit so "what changed between this commit and its
 * parent" is total rather than conditional.
 */
export const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * The content of `path` at revision `rev`, or `null` when git answers with its `fatal:` exit `128`:
 * the path is absent there, or `rev` does not resolve (or `root` is no repository).
 *
 * Read through `runGitRead` (`./git-read`, task-142 review): stderr is captured, never inherited, and
 * the buffer is `GIT_READ_MAX_BUFFER`. Before, a document past Node's 1 MiB default made
 * `execFileSync` throw `ENOBUFS` and a blanket `catch` answered `null` — "absent" for a document that
 * is there, which `memory amend`, the loaders and the write guard turned into a wrong refusal. A
 * failure that is not git's answer — git that cannot be spawned, an answer past the buffer — now
 * throws `StorageError` `E_GIT_READ_FAILED`. Exit `128` stays `null`: git gives it to an absent path
 * and to an unreadable object alike, and this read does not tell them apart.
 *
 * `rev` is any revision git accepts before a `:` — a sha, `HEAD`, or the index stage `:0`, which is
 * how a caller reads what the user has **staged** as opposed to what is in the working tree. The two
 * can disagree, and the difference is load-bearing: `git add` would silently replace a staged version
 * with the working-tree one.
 *
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when git cannot be spawned or its answer exceeds
 *   the read buffer (task-142 review).
 */
export function readPathAtRev(root: string, rev: string, path: string, options: CommitOptions = {}): string | null {
  const run = runGitRead(root, ['show', `${rev}:${path}`], gitReadOptions(options, [0, GIT_FATAL]));
  return run.status === GIT_FATAL ? null : run.stdout;
}

/**
 * Whether `content`, put through the filters git applies when it stores `path` (`core.autocrlf`,
 * `.gitattributes` `eol`/`text`/`filter`), is exactly the blob `rev` holds at `path` — git's own
 * answer to "is this what was committed", rather than a byte comparison with `git show`, which on a
 * machine that normalizes line endings sees an LF blob where the working tree holds CRLF (task-193
 * review). Compares object ids: `git hash-object --path=<path> --stdin` of the bytes against
 * `git rev-parse <rev>:<path>`. `false` when `rev` does not hold `path`.
 *
 * @param root - The repository.
 * @param rev - The revision whose blob is compared (a commit sha).
 * @param path - Root-relative path, which selects the filters as well as the blob.
 * @param content - The text as it was written to the working tree.
 * @param options - {@link CommitOptions} (the environment git runs with).
 */
export function committedBlobMatches(root: string, rev: string, path: string, content: string, options: CommitOptions = {}): boolean {
  const blob = runGitRead(root, ['rev-parse', '--verify', '--quiet', `${rev}:${path}`], gitReadOptions(options, [0, 1, GIT_FATAL]));
  if (blob.status !== 0) return false;
  const hashed = runGitRead(root, ['hash-object', `--path=${path}`, '--stdin'], { ...gitReadOptions(options, [0]), input: content });
  return hashed.stdout.trim() === blob.stdout.trim();
}

/**
 * Whether git would store `content`, written to the working tree at `path`, as exactly the blob
 * `blob` — `content` put through the filters git applies to `path` (`core.autocrlf`, `.gitattributes`),
 * `blob` taken as-is. The counterpart of {@link committedBlobMatches} for a blob that exists only in
 * memory (`memory submit`'s rendering of the committed document, task-209 review F1): it compares
 * `git hash-object --path=<path> --stdin` with `git hash-object --no-filters --stdin`.
 */
export function storesAsBlob(root: string, path: string, content: string, blob: string, options: CommitOptions = {}): boolean {
  const filtered = runGitRead(root, ['hash-object', `--path=${path}`, '--stdin'], { ...gitReadOptions(options, [0]), input: content });
  const raw = runGitRead(root, ['hash-object', '--no-filters', '--stdin'], { ...gitReadOptions(options, [0]), input: blob });
  return filtered.stdout.trim() === raw.stdout.trim();
}

/**
 * The two-character `git status --porcelain` code for `path` (index status, then working-tree
 * status), or the empty string when the path is clean — unmodified in both, and tracked.
 *
 * Deliberately git's own answer rather than a content comparison: git owns what "modified" means
 * here (index refresh, `core.autocrlf`, `.gitattributes` filters), and a caller that re-derived it
 * from bytes would disagree with `git status` on exactly the machines where it matters.
 */
export function pathPorcelainStatus(root: string, path: string, options: CommitOptions = {}): string {
  // `probeGit`, not `runGit`: git writes a `warning: could not open directory …` to stderr — while
  // still exiting 0 and answering correctly — whenever an intermediate directory of the pathspec is
  // absent, which is routine for a guard asking about a file that does not exist yet (task-092).
  const line = probeGit(root, ['status', '--porcelain', '--', path], options).split('\n')[0] ?? '';
  return line.length === 0 ? '' : line.slice(0, 2);
}

/** The commit's parent sha, or {@link EMPTY_TREE_SHA} when it is a root commit. */
export function commitParent(root: string, sha: string, options: CommitOptions = {}): string {
  try {
    return probeGit(root, ['rev-parse', '--verify', '--quiet', `${sha}^`], options).trim();
  } catch {
    return EMPTY_TREE_SHA;
  }
}

/** Root-relative paths whose content differs between revisions `from` and `to`, in git's own order. */
export function changedPathsBetween(root: string, from: string, to: string, options: CommitOptions = {}): string[] {
  return runGit(root, ['diff', '--name-only', from, to], options)
    .split('\n')
    .filter((path) => path.length > 0);
}

// --- Listing a DIRECTORY at a revision (task-096, bug-086) -------------------------------------

/**
 * One `git ls-tree -z` record: `<mode> SP <type> SP <object> TAB <path>`. Matched rather than split
 * so that (a) only **blobs** survive — a gitlink (submodule, mode `160000`) is an entry in the tree
 * but not a file anyone can read back — and (b) the path is taken verbatim from the first TAB
 * onwards, which is the one separator a path cannot contain.
 */
const LS_TREE_BLOB_RECORD = /^\d+ blob [0-9a-f]+\t/;

/**
 * Every **file** that exists at revision `rev` under `prefix`, recursively, as root-relative POSIX
 * paths sorted ascending — the directory counterpart of {@link readPathAtRev}, and the primitive a
 * read whose baseline is a *directory* needs (`task-096`, `bug-086`).
 *
 * `readPathAtRev` answers "what does this one path contain at `<rev>`", which is enough while every
 * committed-baseline read is of a file named in advance (`.wingfoil/dna.yaml`,
 * `.wingfoil/memory.yaml`). It is not enough for `.wingfoil/directives/**`, whose members are
 * discovered rather than named: without this, resolving the directive inventory at `HEAD` was
 * impossible and `task-091` scoped `bug-086` out on exactly that ground. The two compose — list, then
 * read each entry — and `src/core/loaders.ts`'s `loadDirectivesAtHead` is the first caller to do so.
 *
 * **Blobs only.** Whatever this returns must be readable with `readPathAtRev` at the same revision; a
 * gitlink would break that, so it is filtered out rather than reported as a file.
 *
 * **`-z`, not the default output.** Without it git C-quotes a path containing a byte outside printable
 * ASCII (`core.quotePath`, on by default), a control byte, a `"` or a `\`: it wraps the whole name in
 * double quotes and escapes the offending bytes, so `caffè.md` is reported as `"caff\303\250.md"` and
 * a caller then looks for a file whose name it has mis-spelled. A **space is not quoted** — worth
 * naming because it makes `two words.md` a useless test of this property, and only a name git really
 * quotes can hold the flag in place (`test/storage/list-paths-at-rev.test.ts`, "the `-z` pin"). With
 * `-z` the records are NUL-separated and never quoted, whatever the bytes.
 *
 * **`null` is not `[]`.** `[]` means *the revision exists and holds nothing under `prefix`*; `null`
 * means *`rev` does not resolve at all* — an unborn `HEAD` in a repository with no commits, or a name
 * no object carries. A caller that must fail closed when there is no committed baseline has to be able
 * to tell those apart; one that only wants "what is committed there" can write `?? []`.
 *
 * **Sorted explicitly** even though git's own output already is (REQ-SYS-07: no unordered iteration in
 * a context-building path — the working-tree walk in `loadDirectives` sorts for the same reason, and
 * the two must not differ by accident).
 *
 * @param root - Project root (the git repository).
 * @param rev - Any tree-ish git accepts: a sha, `HEAD`, `HEAD~1`, a tag.
 * @param prefix - Root-relative directory to limit the listing to; **omitted or empty lists the whole
 *   tree**, because `git ls-tree -- ''` is an error rather than a match-all. Passed verbatim after
 *   `--`, so a path that looks like a flag is never misread.
 * @returns The paths, or `null` when `rev` does not resolve (git's exit `128`).
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when git cannot be spawned or its answer exceeds
 *   the read buffer (task-142 review).
 */
export function listPathsAtRev(
  root: string,
  rev: string,
  prefix = '',
  options: CommitOptions = {},
): string[] | null {
  return listBlobEntriesAtRev(root, rev, prefix, options)?.map((entry) => entry.path) ?? null;
}

/** One blob {@link listBlobEntriesAtRev} lists: its path, and whether git records it as a symbolic link. */
export interface BlobEntry {
  readonly path: string;
  /** Mode `120000`: the blob holds the link's target text, not a file's content (task-171, `bug-189`). */
  readonly symlink: boolean;
}

/** The mode git records for a symbolic link. */
const LS_TREE_SYMLINK_MODE = '120000';

/**
 * {@link listPathsAtRev} with each blob's kind: the same paths, in the same order, each marked when git
 * records it as a **symbolic link** (mode `120000`). A link is a blob, so `listPathsAtRev` lists it and
 * `readPathAtRev` reads back its target text; a reader that must not take that text for a document
 * (the Memory scan, task-171, `bug-189`) asks here instead. Same `null` and same errors as
 * {@link listPathsAtRev}.
 */
export function listBlobEntriesAtRev(
  root: string,
  rev: string,
  prefix: string,
  options: CommitOptions = {},
): BlobEntry[] | null {
  const pathspec = prefix.length === 0 ? [] : ['--', prefix];
  // `runGitRead` (task-142 review): an unresolvable revision is git's exit `128`, an expected answer
  // here, and its `fatal: Not a valid object name` stays in a captured pipe. A listing past Node's
  // 1 MiB default no longer reads as "this revision does not resolve".
  const run = runGitRead(root, ['ls-tree', '-r', '-z', '--full-tree', rev, ...pathspec], gitReadOptions(options, [0, GIT_FATAL]));
  if (run.status === GIT_FATAL) return null;
  return run.stdout
    .split('\0')
    .filter((record) => LS_TREE_BLOB_RECORD.test(record))
    .map((record) => ({ path: record.slice(record.indexOf('\t') + 1), symlink: record.startsWith(`${LS_TREE_SYMLINK_MODE} `) }))
    // Code-unit order, as `listPathsAtRev`'s plain `.sort()` always gave, without a branch.
    .sort((a, b) => Number(a.path > b.path) - Number(a.path < b.path));
}

// --- Resolving a revision, and reading MANY paths at it (task-137) -----------------------------

/**
 * The full 40-hex sha of the **commit** `rev` names, or `null` when it names none: an unknown name, an
 * unborn `HEAD` in a repository with no commits, a tree or a blob (`git rev-parse --verify --quiet`
 * exits `1` for all of them).
 *
 * The `…AtRev` readers (`src/core/loaders.ts`, `src/memory/query.ts`) resolve their revision through
 * this **once**, then read every byte at the sha, so one read cannot mix two commits when a ref moves
 * while it runs. `^{commit}` peels a tag to its commit and refuses anything that is not one.
 *
 * **A failure is not "no such commit"** (task-137 review): a `root` git cannot read as a repository
 * (exit `128`) or a `git` that cannot be spawned throws {@link StorageError} `E_GIT_READ_FAILED`, so a
 * caller never reports a broken environment as a missing revision.
 *
 * The syntax of `rev` is the caller's to check — the core resolver (`resolveRevision`,
 * `src/core/revision.ts`) refuses a malformed one before it gets here, so that nothing shaped like a
 * flag ever reaches git's argument list.
 *
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when git cannot answer at all.
 */
export function resolveCommitAtRev(root: string, rev: string, options: CommitOptions = {}): string | null {
  const run = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`], {
    encoding: 'utf-8',
    env: options.env ? { ...process.env, ...options.env } : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // `--verify --quiet` exits 1, printing nothing on stdout, for a name that resolves to no commit.
  if (run.status === 1) return null;
  if (run.error !== undefined || run.status !== 0) {
    const detail = run.error !== undefined ? run.error.message : run.stderr.trim();
    throw new StorageError(E_GIT_READ_FAILED, `git rev-parse ${rev} failed in ${root}: ${detail}`);
  }
  // `--verify` prints exactly one object name on success: the sha.
  return run.stdout.trim();
}

/** Large enough for every Memory document of a repository; a larger answer fails loudly, never truncates. */
const BATCH_READ_MAX_BUFFER = 256 * 1024 * 1024;

/** One `git cat-file --batch` header for an object it found: `<oid> SP <type> SP <size>`. */
const CAT_FILE_HEADER = /^[0-9a-f]+ ([a-z]+) (\d+)$/;

/**
 * The content of each of `paths` at revision `rev`, in input order — the bytes as UTF-8, or `null` when
 * the revision does not hold that path as a **file** — read through **one** `git cat-file --batch`
 * process instead of one `git show` per path. For a file or an absent path that is what
 * {@link readPathAtRev} answers; for a directory it is `null`, where `git show` would print the tree's
 * listing, which is no file's content.
 *
 * Why it exists (task-137): `spec-017` §1.1 reads every Memory document at `HEAD` on every workflow
 * read, and `spec-012` builds an agent context from a commit. On this repository's 664 Memory and plan
 * documents one `git show` per file took 5.49 s, the batch 0.39 s (task-137 design notes).
 *
 * **Fails closed.** A batch that cannot run, exits non-zero or answers past
 * {@link BATCH_READ_MAX_BUFFER} throws {@link StorageError} `E_GIT_READ_FAILED`: a failed read must not
 * pass for "every path is absent". `null` is reserved for a path the revision really does not hold.
 *
 * A path holding a newline or a carriage return cannot travel on the line-based batch protocol (git
 * ends the request at the newline and strips a trailing CR); it is read on its own with
 * {@link readPathAtRev}, which gives the same answer. Pass a resolved sha as `rev` when several calls
 * must see one commit.
 *
 * @param root - Project root (the git repository).
 * @param rev - A revision naming one commit — best a sha already resolved (`resolveCommitAtRev`). It
 *   travels inside each request line, so a rev holding a newline, a carriage return, a `:` or a NUL is
 *   refused with {@link StorageError} `E_INVALID_REVISION`: a newline would shift every answer onto
 *   the wrong path, and a `:` would change which path is read.
 * @param paths - Root-relative POSIX paths.
 * @returns One entry per path, in the same order.
 * @throws {@link StorageError} `E_INVALID_REVISION` for such a rev; `E_GIT_READ_FAILED` when the
 *   batch read fails.
 */
export function readPathsAtRev(
  root: string,
  rev: string,
  paths: readonly string[],
  options: CommitOptions = {},
): (string | null)[] {
  if (/[\n\r:\0]/.test(rev)) {
    throw new StorageError(E_INVALID_REVISION, `revision ${JSON.stringify(rev)} cannot be read in a batch: it holds a newline, a carriage return, a ':' or a NUL`);
  }
  const batched = paths.filter((path) => !/[\n\r]/.test(path));
  const answers = new Map<string, string | null>();
  if (batched.length > 0) {
    const run = spawnSync('git', ['-C', root, 'cat-file', '--batch'], {
      input: batched.map((path) => `${rev}:${path}\n`).join(''),
      env: options.env ? { ...process.env, ...options.env } : process.env,
      maxBuffer: BATCH_READ_MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (run.error !== undefined || run.status !== 0) {
      const detail = gitFailureDetail(run, run.stderr == null ? '' : run.stderr.toString('utf-8'));
      throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch at ${rev} failed in ${root}: ${detail}`);
    }
    const out = run.stdout;
    let offset = 0;
    for (const path of batched) {
      const newline = out.indexOf(0x0a, offset);
      if (newline === -1) throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch at ${rev} in ${root}: truncated answer`);
      const header = CAT_FILE_HEADER.exec(out.subarray(offset, newline).toString('utf-8'));
      offset = newline + 1;
      if (header === null) {
        // `<object> missing` (or `ambiguous`): the revision does not hold this path.
        answers.set(path, null);
        continue;
      }
      const size = Number(header[2]);
      // Every found object is followed by its bytes and one LF — a tree included, which is skipped.
      answers.set(path, header[1] === 'blob' ? out.subarray(offset, offset + size).toString('utf-8') : null);
      offset += size + 1;
    }
  }
  return paths.map((path) => (answers.has(path) ? answers.get(path)! : readPathAtRev(root, rev, path, options)));
}

/** One `<rev>:<path>` read of {@link readRevisionPaths}. */
export interface RevisionPath {
  /** A revision naming one commit: a sha, or an expression over one (`<sha>^1`). */
  readonly rev: string;
  /** Root-relative POSIX path. */
  readonly path: string;
}

/**
 * The content of each `<rev>:<path>` request — each at its OWN revision — in input order: the bytes as
 * UTF-8, or `null` when that revision does not hold that path as a file, a revision that names no
 * commit included (the first parent of a root commit, `<sha>^1`). The many-revision counterpart of
 * {@link readPathsAtRev}, with its answers and its refusals, in **one** `git cat-file --batch`.
 *
 * Why it exists (`task-278`, `bug-308`): `reconstructMemoryTransitions` (`src/memory/audit.ts`) reads
 * a document at every commit of its history AND at each commit's first parent; one `git show` per
 * read would double the spawns of the governance check's slowest path, a batch replaces them all.
 *
 * @param root - Project root (the git repository).
 * @param requests - The revisions and paths to read.
 * @param options - {@link CommitOptions} (the environment git runs with).
 * @returns One entry per request, in the same order.
 * @throws {@link StorageError} `E_INVALID_REVISION` for a rev holding a newline, a carriage return, a
 *   `:` or a NUL; `E_GIT_READ_FAILED` when the batch read fails.
 */
export function readRevisionPaths(root: string, requests: readonly RevisionPath[], options: CommitOptions = {}): (string | null)[] {
  for (const { rev } of requests) {
    if (/[\n\r:\0]/.test(rev)) {
      throw new StorageError(E_INVALID_REVISION, `revision ${JSON.stringify(rev)} cannot be read in a batch: it holds a newline, a carriage return, a ':' or a NUL`);
    }
  }
  // A path holding a newline or a carriage return cannot travel on the line-based protocol: read alone.
  const batched = requests.filter(({ path }) => !/[\n\r]/.test(path));
  const objects = catFileBatch(root, batched.map(({ rev, path }) => `${rev}:${path}`), options);
  const answers = new Map<RevisionPath, string | null>();
  batched.forEach((request, index) => {
    const object = objects[index] ?? null;
    answers.set(request, object !== null && object.type === 'blob' ? object.content.toString('utf-8') : null);
  });
  return requests.map((request) => (answers.has(request) ? answers.get(request)! : readPathAtRev(root, request.rev, request.path, options)));
}

// --- Listing a directory at MANY revisions in a constant number of processes (task-142) -------

/** The object-type bits of a tree entry's mode (`S_IFMT`). */
const MODE_TYPE_MASK = 0o170000;
/** Type bits of a subtree. Compared as bits, not as text: a legacy writer's zero-padded `040000` is a directory too (task-142 review). */
const MODE_TREE = 0o040000;
/** Type bits of a gitlink (submodule): an entry of the tree, but not a file anyone can read back. */
const MODE_GITLINK = 0o160000;

/** One parsed answer of `git cat-file --batch`: the object's type and bytes, or `null` for `missing`. */
interface BatchObject {
  readonly type: string;
  readonly oid: string;
  readonly content: Buffer;
}

/** Ask one `git cat-file --batch` for every request, answering in request order. */
function catFileBatch(root: string, requests: readonly string[], options: CommitOptions): (BatchObject | null)[] {
  if (requests.length === 0) return [];
  const out = runGitReadBytes(root, ['cat-file', '--batch'], {
    input: requests.map((request) => `${request}\n`).join(''),
    ...(options.env ? { env: options.env } : {}),
  }).stdout;
  const answers: (BatchObject | null)[] = [];
  let offset = 0;
  for (const request of requests) {
    const newline = out.indexOf(0x0a, offset);
    if (newline === -1) throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch in ${root}: truncated answer for ${request}`);
    const header = /^([0-9a-f]+) ([a-z]+) (\d+)$/.exec(out.subarray(offset, newline).toString('utf-8'));
    offset = newline + 1;
    if (header === null) {
      // `<request> missing` (or `ambiguous`): no object answers that name.
      answers.push(null);
      continue;
    }
    const size = Number(header[3]);
    answers.push({ oid: header[1] as string, type: header[2] as string, content: out.subarray(offset, offset + size) });
    offset += size + 1;
  }
  return answers;
}

/** The entries of a raw tree object: `<mode> SP <name> NUL <binary oid>`, repeated. */
function treeEntries(tree: Buffer, oidBytes: number): { mode: string; name: string; oid: string }[] {
  const entries: { mode: string; name: string; oid: string }[] = [];
  let offset = 0;
  while (offset < tree.length) {
    const space = tree.indexOf(0x20, offset);
    const nul = tree.indexOf(0x00, space);
    entries.push({
      mode: tree.subarray(offset, space).toString('utf-8'),
      name: tree.subarray(space + 1, nul).toString('utf-8'),
      oid: tree.subarray(nul + 1, nul + 1 + oidBytes).toString('hex'),
    });
    offset = nul + 1 + oidBytes;
  }
  return entries;
}

/**
 * Every **file** any of `revs` holds under `prefix`, as one sorted, de-duplicated list of
 * root-relative POSIX paths — the union of {@link listPathsAtRev} over `revs`, read in a number of git
 * processes that does not depend on how many revisions there are (`bug-178`, absorbed by `task-142`).
 *
 * `memory add`'s id counter reads every local branch and remote-tracking ref (`dl-101` §2 (a)); one
 * `git ls-tree` per ref made its cost grow with the clone's branch count. Here one
 * `git cat-file --batch` resolves every revision's tree at `prefix`, and each further level of the
 * directory costs one more batch, asking only for the subtrees no earlier answer already held — so the
 * process count is the depth of the directory under `prefix` plus one, and branches that share a
 * subtree (most of them, most of the time) read it once.
 *
 * It answers what {@link listPathsAtRev} answers, unioned — compared case by case in
 * `test/storage/list-paths-at-revs.test.ts` rather than claimed by construction: blobs only (a symbolic
 * link is a blob, a gitlink is not a file), a subtree recognised by its mode's **type bits** so a
 * legacy zero-padded `040000` is still a directory, the path bytes as UTF-8, sorted (REQ-SYS-07). The
 * prefix is taken in canonical spelling — leading `./` segments and trailing `/` are dropped — and a
 * prefix naming a file lists that file unless it ends in `/`. Other non-canonical spellings (`..`,
 * `//` inside) are not normalised, and `ls-tree`'s pathspec matching may answer them differently.
 *
 * @param root - Project root (the git repository).
 * @param revs - Revisions naming commits — best full shas. One that names no commit fails the read.
 * @param prefix - Root-relative directory or file, canonical spelling (see above); empty lists whole trees.
 * @returns The union of the paths, sorted.
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when a revision names no commit or tree, or the
 *   batch read fails; `E_INVALID_REVISION` for a revision that cannot travel on the batch protocol.
 */
export function listPathsAtRevs(
  root: string,
  revs: readonly string[],
  prefix = '',
  options: CommitOptions = {},
): string[] {
  for (const rev of revs) {
    if (/[\n\r:\0]/.test(rev)) {
      throw new StorageError(E_INVALID_REVISION, `revision ${JSON.stringify(rev)} cannot be read in a batch: it holds a newline, a carriage return, a ':' or a NUL`);
    }
  }
  // Canonical spelling: `git ls-tree --full-tree -- ./docs/` reads `docs/`, and so must the batch.
  const directory = prefix.replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '');
  if (/[\n\r]/.test(directory)) {
    // Not expressible on the line-based batch protocol: read revision by revision instead.
    const paths = new Set<string>();
    for (const rev of revs) {
      const listed = listPathsAtRev(root, rev, prefix, options);
      if (listed === null) throw new StorageError(E_GIT_READ_FAILED, `git ls-tree ${rev} failed in ${root}: the tree could not be listed`);
      for (const path of listed) paths.add(path);
    }
    return [...paths].sort();
  }

  // Round one: each revision's root tree (which proves it names a commit or a tree) and, under a
  // prefix, its tree at that prefix — absent when the revision has no such directory.
  const requests = revs.flatMap((rev) => (directory.length === 0 ? [`${rev}^{tree}`] : [`${rev}^{tree}`, `${rev}:${directory}`]));
  const answers = catFileBatch(root, requests, options);
  const paths = new Set<string>();
  const cache = new Map<string, Buffer>();
  let frontier: { oid: string; dir: string }[] = [];
  let oidBytes = 20;
  for (let index = 0; index < requests.length; index += 1) {
    const answer = answers[index] ?? null;
    const request = requests[index] as string;
    if (request.endsWith('^{tree}')) {
      if (answer === null || answer.type !== 'tree') {
        throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch in ${root}: ${request.slice(0, -'^{tree}'.length)} names no commit whose tree can be listed`);
      }
      oidBytes = answer.oid.length / 2;
      if (directory.length > 0) continue;
    } else if (answer !== null && answer.type === 'blob' && !prefix.endsWith('/')) {
      // A prefix naming a file lists that file, as `ls-tree -- <file>` does; with a trailing `/` it
      // names a directory, and a file there lists nothing.
      paths.add(directory);
      continue;
    } else if (answer === null || answer.type !== 'tree') {
      continue;
    }
    const tree = answer as BatchObject;
    cache.set(tree.oid, tree.content);
    frontier.push({ oid: tree.oid, dir: directory });
  }

  // Each later round reads one level deeper, fetching only the subtrees not already read.
  const seen = new Set<string>();
  while (frontier.length > 0) {
    const unread = [...new Set(frontier.map((node) => node.oid).filter((oid) => !cache.has(oid)))].sort();
    catFileBatch(root, unread, options).forEach((answer, index) => {
      if (answer === null) throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch in ${root}: tree ${unread[index]} is missing`);
      cache.set(answer.oid, answer.content);
    });
    const next: { oid: string; dir: string }[] = [];
    for (const node of frontier) {
      const key = `${node.oid}\0${node.dir}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const entry of treeEntries(cache.get(node.oid) as Buffer, oidBytes)) {
        const path = node.dir.length === 0 ? entry.name : `${node.dir}/${entry.name}`;
        const type = Number.parseInt(entry.mode, 8) & MODE_TYPE_MASK;
        if (type === MODE_TREE) next.push({ oid: entry.oid, dir: path });
        else if (type !== MODE_GITLINK) paths.add(path);
      }
    }
    frontier = next;
  }
  return [...paths].sort();
}

// --- Blobs of a directory at MANY revisions, and blobs by oid (task-274) -----------------------

/** A blob a revision holds under a directory: its path, its object name, and whether it is a link. */
export interface BlobAtRev extends BlobEntry {
  /** The blob's object name: equal oids are equal bytes, so a reader parses each distinct one once. */
  readonly oid: string;
}

/**
 * The blobs each of `revs` holds under `directory`, one sorted list per revision, in input order —
 * {@link listPathsAtRevs}' batched walk (task-142, `bug-178`), keeping per revision what it holds and
 * each blob's oid. The walk asks one `git cat-file --batch` per directory level for the trees no earlier
 * answer held, so revisions that share a subtree read it once, and the process count is the directory's
 * depth plus one whatever the number of revisions (task-274, the WIP-limit count across refs).
 *
 * A revision without `directory` holds nothing there. Gitlinks are skipped; a symbolic link is listed,
 * marked. `directory` is root-relative, without a trailing `/`; empty means the whole tree.
 *
 * @throws {@link StorageError} `E_INVALID_REVISION` for a revision that cannot travel on the batch
 *   protocol; `E_GIT_READ_FAILED` when a revision names no commit or tree, or the batch read fails.
 */
export function listBlobsAtRevs(
  root: string,
  revs: readonly string[],
  directory: string,
  options: CommitOptions = {},
): BlobAtRev[][] {
  for (const rev of revs) {
    if (/[\n\r:\0]/.test(rev)) {
      throw new StorageError(E_INVALID_REVISION, `revision ${JSON.stringify(rev)} cannot be read in a batch: it holds a newline, a carriage return, a ':' or a NUL`);
    }
  }
  if (/[\n\r]/.test(directory)) {
    throw new StorageError(E_INVALID_REVISION, `directory ${JSON.stringify(directory)} cannot be read in a batch: it holds a newline or a carriage return`);
  }
  const answers = catFileBatch(root, revs.flatMap((rev) => [`${rev}^{tree}`, directory.length === 0 ? `${rev}^{tree}` : `${rev}:${directory}`]), options);
  const trees = new Map<string, Buffer>();
  const roots: (string | null)[] = revs.map((rev, index) => {
    const commit = answers[2 * index] ?? null;
    if (commit === null || commit.type !== 'tree') {
      throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch in ${root}: ${rev} names no commit whose tree can be listed`);
    }
    const at = answers[2 * index + 1] ?? null;
    if (at === null || at.type !== 'tree') return null;
    trees.set(at.oid, at.content);
    return at.oid;
  });
  const oidBytes = (roots.find((oid) => oid !== null) ?? '0'.repeat(40)).length / 2;

  // Read every subtree, one batch per level, each tree once.
  let frontier = [...new Set(roots.filter((oid): oid is string => oid !== null))];
  while (frontier.length > 0) {
    const next = new Set<string>();
    for (const oid of frontier) {
      for (const entry of treeEntries(trees.get(oid) as Buffer, oidBytes)) {
        if ((Number.parseInt(entry.mode, 8) & MODE_TYPE_MASK) === MODE_TREE && !trees.has(entry.oid)) next.add(entry.oid);
      }
    }
    const unread = [...next].sort();
    catFileBatch(root, unread, options).forEach((answer, index) => {
      if (answer === null) throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch in ${root}: tree ${unread[index]} is missing`);
      trees.set(answer.oid, answer.content);
    });
    frontier = unread;
  }

  // Flatten each tree once, relative to itself; a revision's listing is its root tree's, prefixed.
  const flat = new Map<string, { path: string; oid: string; symlink: boolean }[]>();
  const flatten = (oid: string): { path: string; oid: string; symlink: boolean }[] => {
    const known = flat.get(oid);
    if (known !== undefined) return known;
    const out: { path: string; oid: string; symlink: boolean }[] = [];
    for (const entry of treeEntries(trees.get(oid) as Buffer, oidBytes)) {
      const type = Number.parseInt(entry.mode, 8) & MODE_TYPE_MASK;
      if (type === MODE_TREE) {
        for (const inner of flatten(entry.oid)) out.push({ ...inner, path: `${entry.name}/${inner.path}` });
      } else if (type !== MODE_GITLINK) {
        out.push({ path: entry.name, oid: entry.oid, symlink: entry.mode === LS_TREE_SYMLINK_MODE });
      }
    }
    flat.set(oid, out);
    return out;
  };
  return roots.map((oid) =>
    oid === null
      ? []
      : flatten(oid)
          .map((blob) => ({ ...blob, path: directory.length === 0 ? blob.path : `${directory}/${blob.path}` }))
          .sort((a, b) => Number(a.path > b.path) - Number(a.path < b.path)),
  );
}

/**
 * The content of each blob `oids` names, as UTF-8, read through one `git cat-file --batch` (task-274).
 * Duplicates are read once.
 *
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when an oid names no blob or the batch read fails.
 */
export function readBlobs(root: string, oids: readonly string[], options: CommitOptions = {}): Map<string, string> {
  const unique = [...new Set(oids)].sort();
  const contents = new Map<string, string>();
  catFileBatch(root, unique, options).forEach((answer, index) => {
    if (answer === null || answer.type !== 'blob') throw new StorageError(E_GIT_READ_FAILED, `git cat-file --batch in ${root}: blob ${unique[index]} is missing`);
    contents.set(unique[index] as string, answer.content.toString('utf-8'));
  });
  return contents;
}

/**
 * The best common ancestor of `base` with each of `revs` (`git merge-base`), in input order, or `null`
 * for a revision that shares no history with `base` (task-274: a ref's copy of an element counts only
 * when the ref changed it since this commit). One `git merge-base` per revision.
 *
 * @throws {@link StorageError} `E_GIT_READ_FAILED` when git fails for another reason.
 */
export function mergeBasesWith(root: string, base: string, revs: readonly string[], options: CommitOptions = {}): (string | null)[] {
  return revs.map((rev) => {
    const run = runGitRead(root, ['merge-base', base, rev], gitReadOptions(options, [0, 1]));
    return run.status === 1 ? null : run.stdout.trim();
  });
}
