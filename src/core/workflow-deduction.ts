/**
 * The `HEAD` snapshot workflow state deduction reads (task-198, task-203; `spec-017` §1.1–§1.3, §3.3,
 * §4.8), and the deduction at `HEAD` every workflow consumer calls.
 *
 * {@link readDeductionSnapshotAtHead} is the one impure step: it resolves `HEAD` once and reads every
 * input at that sha — the workflow registry with its core checks (`loadWorkflowRegistryAtCommit`),
 * `memory.yaml`, `dna.yaml`, every Memory document in sorted path order (tolerant, task-171), the file
 * list, each open plan's start commit and its standing against the start marker (task-345, §3.2: the marked starts
 * are read for every instance plan, in the same `git log`, and the ancestry from the walk) and what each instance's walk holds (phase records, step linkages,
 * re-entries, and the provenance records `workflow: adopt` / `workflow: rekey`, read from the same subjects and
 * trailers by `src/workflow/provenance.ts`, task-293) — plus, to **explain** and never to decide, the working-tree paths among the inputs that
 * differ from `HEAD` (`W_UNCOMMITTED_INPUTS`, §1.2; the `command-baseline` directive). The deduction
 * itself is the pure `deduceWorkflowState` (`src/workflow/deduce.ts`).
 *
 * History is read at the cost §4.8 states (REQ-PERF-03): **one** `git log` over the union of the open
 * instances' walks, bounded by the parents of the starts' octopus merge base (one `git merge-base
 * --octopus`), from which each instance's own walk is cut in memory through the parent links; plus one
 * lookup per element a re-entry in the walk names, and one batched read (`git cat-file --batch`) of those
 * elements' files at the bracketless `add` / `submit` commits that name them (task-281, `bug-300`); and, only when a
 * record in the walk carries an `Approver:` line, one batched read of `dna.yaml` at the first parents of those records,
 * the authority an approval record is checked against (`readApprovalProblems`, `bug-559`).
 *
 * git is read with `runGitRead` (stderr captured, `bug-093`) and the `git log` walk with
 * `walkGitLogFields` (NUL-framed, `bug-050`); every `git log` passes `--no-show-signature` and checks the
 * commit names it parses (`task-268`, `bug-291`), so a `log.showSignature` setting cannot put signature
 * text among the parsed lines; the `git merge-base` that bounds the walk takes no such flag, and its
 * output is checked the same way. No clock, no randomness, nothing cached between calls.
 */
import { posix } from 'path';

import { isRunLogPath, runLogDirPrefix } from '../agent/run-log';
import { resolveDnaPath } from '../dna/path';
import { DnaYaml } from '../dna/schema';
import { parseBracketHops, parseMemoryOperation } from '../memory/audit';
import { walkGitLogFields } from '../memory/git-log';
import { computeMemoryContentRoots, loadMemoryDocumentsAtCommit, type MemoryDocumentSummary } from '../memory/query';
import type { MemoryYaml } from '../memory/schema';
import { resolveStateMachine, sideStateOrigin } from '../memory/state-machine';
import { APPROVER_LINE_RE, openCommitReader, readRevisionPaths, requireCommitName, runGitRead, splitFrontmatter } from '../storage';
import { DiagnosticsError, formatDiagnostic, parseYaml, type Diagnostic } from '../validation';
import {
  deduceWorkflowState,
  OPEN_PLAN_STATUSES,
  PLAN_TYPE,
  START_TRAILER,
  type Deduction,
  type DeductionSnapshot,
  type InstanceConfiguration,
  type InstanceHistory,
  type PhaseRecord,
  type Reentry,
  type StartCommit,
  type StartMarker,
  type StepLink,
  type TransitionCommit,
  type WalkPosition,
} from '../workflow/deduce';
import type { BindingsYaml, CollectionEntry } from '../workflow/bindings';
import { readAdoption, readRekey, type AdoptionRecord, type RekeyRecord } from '../workflow/provenance';
import { readMove, type MoveRecord } from '../workflow/provenance-move';
import { producesPath, workflowFacts, type Workflow } from '../workflow/schema';

import { approverGrammarMessages, authorityMessages, type ConfigRead } from './approval-authority';
import { DIRECTIVES_DIR_PATH, DNA_YAML_PATH, loadDnaYamlAtCommit, loadMemoryYamlAtCommit, MEMORY_YAML_PATH, ROLES_YAML_PATH } from './loaders';
import { atHeadOr, resolveRevision } from './revision';
import { loadWorkflowRegistryAtCommit, type RegistryPillars } from './workflow-registry';

/** The trailer that marks a phase record (`spec-003` § "Evidence"). */
const PHASE_TRAILER = 'WingFoil-Phase';
const RECORD_SUFFIX = ' completed';

/** A non-blank string frontmatter value, or `null`. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The marker that opens one commit of {@link readStarts}'s `git log` (a byte no path or sha holds). */
const COMMIT_MARK = String.fromCharCode(1);
/** What separates a commit's name from its start-marker values on that line, and the values from each other. */
const FIELD_MARK = String.fromCharCode(2);
const VALUE_MARK = String.fromCharCode(3);

/** A plan's start commit as {@link readStarts} reads it, with whether it carries the start marker (§3.1). */
interface ReadStart extends StartCommit {
  readonly marked: boolean;
}

/**
 * The start commit of each plan at `paths` (§3.3): the latest commit reachable from `sha` that **added**
 * the file at its current path (`--no-renames`, so a moved plan starts where it arrived), and whether it
 * carries the start marker — a non-blank {@link START_TRAILER} in its final trailer paragraph (§3.1, task-345).
 * One `git log --topo-order` over all of them: the commits come out in `git rev-list --topo-order` order,
 * so a start's position is the index of its commit among them (`0` the most recent).
 */
function readStarts(root: string, sha: string, paths: readonly string[]): Map<string, ReadStart> {
  const starts = new Map<string, ReadStart>();
  if (paths.length === 0) return starts;
  const format = `--format=%x01%H%x02%(trailers:key=${START_TRAILER},valueonly,unfold,separator=%x03)`;
  const args = ['-c', 'core.quotePath=false', 'log', '--no-show-signature', '--no-follow', '--topo-order', '--no-renames', '--diff-filter=A', '--name-only', format, sha, '--'];
  const wanted = new Set(paths);
  let commit = '';
  let marked = false;
  let position = -1;
  for (const line of runGitRead(root, [...args, ...paths.map((path) => `:(literal)${path}`)]).stdout.split('\n')) {
    if (line.startsWith(COMMIT_MARK)) {
      const [name, values = ''] = line.slice(1).split(FIELD_MARK);
      commit = requireCommitName(name!, 'git log --diff-filter=A');
      marked = values.split(VALUE_MARK).some((value) => value.trim() !== '');
      position += 1;
    } else if (wanted.has(line) && !starts.has(line)) {
      starts.set(line, { commit, position, marked });
    }
  }
  return starts;
}

/**
 * The standing of an open plan's start against the start marker (`spec-017` §3.2, task-345): `marked` when it
 * carries the marker; otherwise `after-marker` when a marked start is among its ancestors (the plan is no
 * instance), else `pre-marker`.
 *
 * **The pre-marker rule is transitory** (`spec-017` §3.2; the approver's ruling at task-345's design gate). It keeps
 * the instances opened before the start marker existed: an unmarked start no marked start precedes stays an
 * instance, and `workflow status` reports each such instance with `W_INSTANCE_PRE_MARKER`. Its removal condition is
 * that no WingFoil repository holds an open unmarked instance, checked by zero `W_INSTANCE_PRE_MARKER` in
 * `workflow status --format json` of each; its removal — this classification (an unmarked start is then never an
 * instance), the warning, and the `spec-017` §1.3/§2/§3.2/§7.4 text — is tracked by `bug-515`.
 *
 * `follows` answers whether one of the marked starts is an ancestor of a commit, from the history walk already read.
 */
function startMarker(start: ReadStart, markedStarts: readonly string[], follows: (commit: string, ancestors: readonly string[]) => boolean): StartMarker {
  if (start.marked) return 'marked';
  return markedStarts.length > 0 && follows(start.commit, markedStarts) ? 'after-marker' : 'pre-marker';
}

/** The value of each `key: value` line of a trailer block, by key (the last one wins), or `null`. */
function trailerValue(block: string, key: string): string | null {
  let found: string | null = null;
  for (const line of block.split('\n')) {
    const colon = line.indexOf(':');
    if (colon !== -1 && line.slice(0, colon).trim() === key) found = line.slice(colon + 1).trim();
  }
  return found;
}

/** One commit of the history walk: its parents, subject and trailer block, at its walk position. */
interface WalkCommit extends WalkPosition {
  readonly parents: readonly string[];
  readonly subject: string;
  readonly trailers: string;
  /** The author's email and the commit's body, read for the authority of an approval record (`bug-559`). */
  readonly authorEmail: string;
  readonly body: string;
}

/**
 * The walk's lower bound (§4.8, review F3 ruling (a)): `^@` of the octopus merge base of every start
 * commit, or none when the starts share no ancestor (unrelated histories; `git merge-base` exits 1). The
 * base is an ancestor of (or equal to) each start, so whatever its parents reach is reachable from every
 * start's parents: outside every instance's walk. A commit some instance's walk holds is therefore never
 * cut off, as it could be by the oldest start alone in a branching history. `merge-base` prints a commit
 * name and takes no `--no-show-signature` (git refuses the option; `log.showSignature` does not apply to
 * it); its output is refused unless it is a commit name (`requireCommitName`, task-268).
 */
function readWalkBound(root: string, starts: readonly StartCommit[]): string[] {
  const commits = [...new Set(starts.map((entry) => entry.commit))].sort();
  const run = runGitRead(root, ['merge-base', '--octopus', ...commits], { accepted: [0, 1] });
  if (run.status === 1) return [];
  const base = requireCommitName(run.stdout.trim(), 'git merge-base --octopus');
  return ['--not', `${base}^@`];
}

/**
 * The union of the open instances' walks (§4.8): one `git log --topo-order` of the commits reachable
 * from `sha` and not from `bound` (`readWalkBound`), newest first, with each commit's parents, subject
 * trailers, author email and body. Every instance's walk lies inside this one.
 */
function readWalk(root: string, sha: string, bound: readonly string[]): WalkCommit[] {
  const rows = walkGitLogFields(root, ['%H', '%P', '%s', '%(trailers:only,unfold)', '%ae', '%b'], [], ['--topo-order', sha, ...bound]);
  // `walkGitLogFields` returns oldest first; the walk position counts from `HEAD`.
  return rows.reverse().map(([commit, parents, subject, trailers, authorEmail, body], position) => ({
    commit: commit!,
    position,
    parents: parents!.split(' ').filter((parent) => parent !== ''),
    subject: subject!,
    trailers: trailers!,
    authorEmail: authorEmail!,
    body: body!,
  }));
}

/**
 * Why each record of the walk could not complete an `approval:` phase (`spec-017` §4.8, `bug-559`), by commit: the first
 * message of the grammar, role and authority rule `workflow finalize` applies before it writes the `Approver:` line
 * (`spec-020` §4.10), the authority read from the `dna.yaml` of the record's first parent (D1 (a)). A record that passes
 * has no entry. The `dna.yaml` blobs come from one batched read, made only when a record carries the line.
 */
function readApprovalProblems(root: string, walk: readonly WalkCommit[]): Map<string, string> {
  const problems = new Map<string, string>();
  const withLine: { entry: WalkCommit; lines: string[] }[] = [];
  for (const entry of walk) {
    const phase = trailerValue(entry.trailers, PHASE_TRAILER);
    if (phase === null || !phase.endsWith(RECORD_SUFFIX) || trailerValue(entry.trailers, 'WingFoil-Instance') === null) continue;
    const lines = entry.body.split('\n').filter((line) => APPROVER_LINE_RE.test(line));
    if (lines.length === 0) problems.set(entry.commit, 'it has no Approver: line');
    else withLine.push({ entry, lines });
  }
  if (withLine.length === 0) return problems;
  const parents = [...new Set(withLine.flatMap(({ entry }) => (entry.parents[0] === undefined ? [] : [entry.parents[0]])))].sort();
  const contents = readRevisionPaths(root, parents.map((rev) => ({ rev, path: DNA_YAML_PATH })));
  const dnaAt = new Map<string, ConfigRead<DnaYaml> | null>();
  parents.forEach((rev, index) => {
    const raw = contents[index]!;
    if (raw === null) {
      dnaAt.set(rev, null);
      return;
    }
    try {
      const result = DnaYaml.safeParse(parseYaml(raw, `${rev}:${DNA_YAML_PATH}`));
      dnaAt.set(rev, result.success ? { ok: true, value: result.data } : { ok: false, error: result.error.issues[0]!.message });
    } catch (error) {
      dnaAt.set(rev, { ok: false, error: (error instanceof Error ? error.message : String(error)).split('\n')[0]! });
    }
  });
  for (const { entry, lines } of withLine) {
    const parent = entry.parents[0];
    const messages = [...approverGrammarMessages(lines, entry.body), ...authorityMessages(entry, parent === undefined ? null : (dnaAt.get(parent) ?? null))];
    if (messages.length > 0) problems.set(entry.commit, messages[0]!);
  }
  return problems;
}

/**
 * The commits of one instance's walk (§4.8): those of the union walk not reachable from `start`'s
 * parents. Reachability is followed through the walk's own parent links: a commit on a path from a
 * parent of `start` down to a commit of the union walk is itself in the union walk, so nothing outside
 * it is needed.
 */
function instanceWalk(walk: readonly WalkCommit[], byCommit: ReadonlyMap<string, WalkCommit>, start: string): Set<string> {
  const excluded = ancestorsInWalk(byCommit, start);
  return new Set(walk.filter((entry) => !excluded.has(entry.commit)).map((entry) => entry.commit));
}

/** The commits of the union walk reachable from `start`'s parents — its ancestors inside the walk — through the walk's parent links. */
function ancestorsInWalk(byCommit: ReadonlyMap<string, WalkCommit>, start: string): Set<string> {
  const ancestors = new Set<string>();
  // Every start lies in the union walk: it descends from (or is) the merge base, so it is not reachable
  // from the base's parents.
  const pending = [...byCommit.get(start)!.parents];
  while (pending.length > 0) {
    const commit = pending.pop()!;
    const entry = byCommit.get(commit);
    if (entry === undefined || ancestors.has(commit)) continue;
    ancestors.add(commit);
    pending.push(...entry.parents);
  }
  return ancestors;
}

/** The ids a `wf(<type>): <verb> <ids> [<bracket>]` subject names, in order. */
function subjectIds(subject: string): string[] {
  const rest = subject.replace(/^wf\([^)]*\):\s*\S+\s*/, '').replace(/\[[^[\]]*\]\s*$/, '');
  return rest
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
}

/** The scope of a `wf(<scope>): …` subject — the Memory type of a Memory operation. */
function subjectType(subject: string): string {
  return /^wf\(([^)]*)\)/.exec(subject)![1]!;
}

/**
 * A Memory operation with no bracket naming an element — `add` or `submit`, which `memory add` and
 * `memory submit` write without one (task-281, `bug-300`): the status it left is read from the element's
 * file at that commit, for a re-entered element only (§4.8).
 */
interface BracketlessCommit extends WalkPosition {
  readonly type: string;
  readonly id: string;
}

/** The verbs whose subject carries no bracket (`spec-008` §2): `add` and `submit`. */
const BRACKETLESS_VERBS: readonly string[] = ['add', 'submit'];

/** What one walk commit says (§4.8): a record, linkages, re-entries, transitions and a provenance record, each possibly empty. */
interface CommitFacts {
  readonly record: PhaseRecord | null;
  /** An adoption record (`workflow: adopt …`, P4.21), or `null`. */
  readonly adoption: AdoptionRecord | null;
  /** A rekey record (`workflow: rekey …`, P4.21), or `null`. */
  readonly rekey: RekeyRecord | null;
  /** A move record (`workflow: rekey <instance>` with `WingFoil-Move`, §7.12, task-396), or `null`. */
  readonly move: MoveRecord | null;
  readonly links: StepLink[];
  readonly reentries: Reentry[];
  readonly transitions: TransitionCommit[];
  readonly bracketless: BracketlessCommit[];
  /** The `<type>:<id>` of each element a `wf(<type>): add` subject names (§4.3 "own"). */
  readonly added: string[];
}

/**
 * Read one walk commit. A re-entry is a `reject` or `park` whose bracket ends at an earlier position of
 * the type's `sequence` than it starts from: a `bug` rejected `open → closed` moves forward, which
 * decides the phase rather than re-entering it (§5.2).
 */
function readFacts(entry: WalkCommit, memoryYaml: MemoryYaml | null): CommitFacts {
  const { commit, position, subject, trailers } = entry;
  const phase = trailerValue(trailers, PHASE_TRAILER);
  const instance = trailerValue(trailers, 'WingFoil-Instance');
  const record: PhaseRecord | null =
    phase !== null && phase.endsWith(RECORD_SUFFIX) && instance !== null
      ? {
          commit,
          position,
          phase: phase.slice(0, -RECORD_SUFFIX.length).trim(),
          instance,
          element: trailerValue(trailers, 'WingFoil-Element'),
          item: trailerValue(trailers, 'WingFoil-Item'),
          approvalProblem: null,
        }
      : null;
  const facts: CommitFacts = {
    record,
    adoption: readAdoption({ commit, position }, subject, trailers),
    rekey: readRekey({ commit, position }, subject, trailers),
    move: readMove({ commit, position }, subject, trailers),
    links: [],
    reentries: [],
    transitions: [],
    bracketless: [],
    added: [],
  };
  const operation = parseMemoryOperation(subject);
  if (operation === null) return facts;
  const type = subjectType(subject);
  const ids = subjectIds(subject);
  if (operation === 'add') facts.added.push(...ids.map((id) => `${type}:${id}`));
  const step = trailerValue(trailers, 'WingFoil-Step');
  if (operation === 'add' && instance !== null && step !== null) {
    for (const id of ids) facts.links.push({ commit, position, instance, step, type, id });
  }
  const hops = parseBracketHops(subject);
  if (hops === null) {
    if (BRACKETLESS_VERBS.includes(operation)) for (const id of ids) facts.bracketless.push({ commit, position, type, id });
    return facts;
  }
  const from = hops[0]!.from;
  const to = hops[hops.length - 1]!.to;
  for (const id of ids) facts.transitions.push({ commit, position, type, id, to });
  if ((operation === 'reject' || operation === 'park') && memoryYaml !== null && Object.prototype.hasOwnProperty.call(memoryYaml.types, type)) {
    const sequence = resolveStateMachine(memoryYaml, type).sequence;
    const target = sequence.indexOf(to);
    if (target !== -1 && target < sequence.indexOf(from)) {
      for (const id of ids) facts.reentries.push({ commit, position, verb: operation, type, id, from, to });
    }
  }
  return facts;
}

/**
 * The latest commit of the walk that changed the file at `path` — one `git log -1` bounded like the
 * walk — or `null` when no commit of the walk did.
 */
function readLastChange(root: string, sha: string, bound: readonly string[], path: string, byCommit: ReadonlyMap<string, WalkCommit>): WalkPosition | null {
  const out = runGitRead(root, ['log', '--no-show-signature', '--no-follow', '--topo-order', '-1', '--format=%H', sha, ...bound, '--', `:(literal)${path}`]).stdout.trim();
  if (out === '') return null;
  const entry = byCommit.get(requireCommitName(out, 'git log -1'));
  return entry === undefined ? null : { commit: entry.commit, position: entry.position };
}

/** What the history walk yields for the snapshot (§4.8). */
interface HistoryRead {
  readonly history: Map<string, InstanceHistory>;
  readonly transitions: TransitionCommit[];
  /** Every bracketed transition of the walk, newest first (task-383, `spec-017` §7.13): no git call beyond the walk. */
  readonly stateTransitions: TransitionCommit[];
  readonly lastChanges: Map<string, WalkPosition>;
  readonly parents: Map<string, readonly string[]>;
  /**
   * Whether one of `ancestors` is an ancestor of the start `commit` (task-345, §3.2), from the walk alone: a commit
   * reachable from `sha` that the walk does not hold is reachable from the bound's parents, so it is an ancestor
   * of every start; one the walk holds is an ancestor of `commit` when the walk's parent links reach it from there.
   */
  readonly follows: (commit: string, ancestors: readonly string[]) => boolean;
}

/**
 * Read the history every open instance's deduction needs (§4.8): one walk for the union of the instances'
 * walks, each instance's records, linkages and re-entries cut from it, the transition commits naming a
 * re-entered element (a bracketless `add` / `submit` through the status its file holds there, one batched
 * read), every bracketed transition of the walk (a tree node's `state` commit, task-383), the walk's parent links,
 * and one lookup per re-entered element (its file's latest change in the walk). With no start, nothing is read.
 */
function readHistory(
  root: string,
  sha: string,
  starts: readonly StartCommit[],
  memoryYaml: MemoryYaml | null,
  documents: readonly MemoryDocumentSummary[],
): HistoryRead {
  if (starts.length === 0) return { history: new Map(), transitions: [], stateTransitions: [], lastChanges: new Map(), parents: new Map(), follows: () => false };
  const bound = readWalkBound(root, starts);
  const walk = readWalk(root, sha, bound);
  const byCommit = new Map(walk.map((entry) => [entry.commit, entry]));
  const follows = (commit: string, ancestors: readonly string[]): boolean => {
    if (ancestors.some((ancestor) => !byCommit.has(ancestor))) return true;
    const reached = ancestorsInWalk(byCommit, commit);
    return ancestors.some((ancestor) => reached.has(ancestor));
  };
  const read: HistoryRead = { history: new Map(), transitions: [], stateTransitions: [], lastChanges: new Map(), parents: new Map(), follows };
  for (const entry of walk) read.parents.set(entry.commit, entry.parents);
  const problems = readApprovalProblems(root, walk);
  const facts = walk.map((entry) => {
    const fact = readFacts(entry, memoryYaml);
    return fact.record === null ? fact : { ...fact, record: { ...fact.record, approvalProblem: problems.get(entry.commit) ?? null } };
  });
  // In walk order (newest first), from the subjects already parsed (task-383, D3 (b)).
  read.stateTransitions.push(...facts.flatMap((fact) => fact.transitions));

  const reentered = new Set<string>();
  for (const start of [...new Set(starts.map((entry) => entry.commit))].sort()) {
    const members = instanceWalk(walk, byCommit, start);
    const inWalk = facts.filter((_, index) => members.has(walk[index]!.commit));
    const history: InstanceHistory = {
      records: inWalk.flatMap((fact) => (fact.record === null ? [] : [fact.record])),
      links: inWalk.flatMap((fact) => fact.links),
      reentries: inWalk.flatMap((fact) => fact.reentries),
      adoptions: inWalk.flatMap((fact) => (fact.adoption === null ? [] : [fact.adoption])),
      rekeys: inWalk.flatMap((fact) => (fact.rekey === null ? [] : [fact.rekey])),
      moves: inWalk.flatMap((fact) => (fact.move === null ? [] : [fact.move])),
      added: inWalk.flatMap((fact) => fact.added),
    };
    for (const reentry of history.reentries) reentered.add(`${reentry.type}:${reentry.id}`);
    read.history.set(start, history);
  }
  if (reentered.size === 0) return read;

  const pathOf = new Map<string, string>();
  for (const key of [...reentered].sort()) {
    const document = documents.find(({ frontmatter }) => `${text(frontmatter['type'])}:${text(frontmatter['id'])}` === key);
    if (document !== undefined) pathOf.set(key, document.path);
  }
  const statuses = readBracketlessStatuses(root, facts.flatMap((fact) => fact.bracketless), pathOf);
  // In walk order (newest first): a bracketed transition as its bracket says, a bracketless `add` / `submit`
  // as the file it names holds at that commit (task-281, `bug-300`).
  for (const fact of facts) {
    read.transitions.push(...fact.transitions.filter((entry) => reentered.has(`${entry.type}:${entry.id}`)));
    for (const entry of fact.bracketless) {
      const to = statuses.get(`${entry.commit} ${entry.type}:${entry.id}`);
      if (to !== undefined) read.transitions.push({ commit: entry.commit, position: entry.position, type: entry.type, id: entry.id, to });
    }
  }
  for (const key of [...reentered].sort()) {
    const document = documents.find(({ frontmatter }) => `${text(frontmatter['type'])}:${text(frontmatter['id'])}` === key);
    if (document === undefined) continue;
    const last = readLastChange(root, sha, bound, document.path, byCommit);
    if (last !== null) read.lastChanges.set(key, last);
  }
  return read;
}

/**
 * The `status` each bracketless `add` / `submit` of a re-entered element left in that element's file
 * (§4.8, task-281, `bug-300`), by `<commit> <type>:<id>`: one `git cat-file --batch` for all of them, the
 * file read at its path at `HEAD` (`pathOf`). A commit whose tree does not hold that path, or whose
 * frontmatter does not parse or has no `status`, gives no entry — the subject is then not counted.
 */
function readBracketlessStatuses(root: string, entries: readonly BracketlessCommit[], pathOf: ReadonlyMap<string, string>): Map<string, string> {
  const requests = entries.flatMap((entry) => {
    const path = pathOf.get(`${entry.type}:${entry.id}`);
    return path === undefined ? [] : [{ key: `${entry.commit} ${entry.type}:${entry.id}`, rev: entry.commit, path }];
  });
  const statuses = new Map<string, string>();
  if (requests.length === 0) return statuses;
  const contents = readRevisionPaths(root, requests);
  requests.forEach((request, index) => {
    const status = frontmatterStatus(contents[index]!, `${request.rev}:${request.path}`);
    if (status !== null) statuses.set(request.key, status);
  });
  return statuses;
}

/**
 * The frontmatter `status` of a document's bytes, or `null` (absent, no frontmatter, unparsable, no string status). Also
 * `workflow tree`'s read of a plan at the commits of its file (task-383, `spec-017` §7.13).
 */
export function frontmatterStatus(raw: string | null, label: string): string | null {
  if (raw === null) return null;
  const { frontmatter } = splitFrontmatter(raw);
  if (frontmatter === null) return null;
  try {
    const data = parseYaml(frontmatter, label) as Record<string, unknown> | null;
    return text(data?.['status']);
  } catch {
    return null;
  }
}

/** The static directory (or file) a `produces` pattern names before its first token, or `null` for the whole tree. */
function staticPrefix(pattern: string): string | null {
  const brace = pattern.indexOf('{');
  if (brace === -1) return pattern;
  const slash = pattern.lastIndexOf('/', brace);
  return slash <= 0 ? null : pattern.slice(0, slash + 1);
}

/**
 * The working-tree paths among the deduction's inputs that differ from `HEAD` (§1.2): the Memory scan
 * roots, the configuration files §1.1 reads at `HEAD` — `.wingfoil/workflows.yaml` and
 * `.wingfoil/workflows/`, `memory.yaml`, `dna.yaml`, `roles.yaml` and `.wingfoil/directives/` (task-281,
 * `bug-301`, approver ruling D2) — every `produces` pattern's static part and `paths.runs`; modified,
 * staged, deleted or untracked, sorted. `workflows` is `HEAD`'s and every open instance's own configuration's
 * (`spec-017` §1.2, task-396): a file only an older version's `produces` pattern names is that instance's input.
 */
function readDirty(root: string, memoryYaml: MemoryYaml | null, dnaYaml: DnaYaml | null, workflows: readonly Workflow[]): string[] {
  const specs = new Set<string>(['.wingfoil/workflows.yaml', '.wingfoil/workflows/', MEMORY_YAML_PATH, DNA_YAML_PATH, ROLES_YAML_PATH, `${DIRECTIVES_DIR_PATH}/`]);
  for (const dir of memoryYaml === null ? [] : computeMemoryContentRoots(memoryYaml)) specs.add(`${dir}/`);
  for (const workflow of workflows) {
    for (const phase of workflow.phases) {
      for (const entry of phase.produces ?? []) {
        const prefix = staticPrefix(producesPath(entry));
        if (prefix !== null) specs.add(prefix);
      }
    }
  }
  const runLogs = (dnaYaml?.paths?.runs ?? []).flatMap((dir) => readDirtyRunLogs(root, dir));
  return [...new Set([...readDirtyPaths(root, [...specs]), ...runLogs])].sort();
}

/**
 * The run logs of the directory `dir` (`paths.runs`) that differ from `HEAD`: only the `.jsonl` files
 * directly inside it, the files a run-log reader reads (`isRunLogPath`, `spec-016` §4.1). A dirty README
 * there, or a nested file, is no deduction input and no `agent list` input, so it is not reported
 * (task-240 review F5). Sorted.
 *
 * @throws `StorageError` when git cannot answer.
 */
export function readDirtyRunLogs(root: string, dir: string): string[] {
  const prefix = runLogDirPrefix(root, dir);
  return readDirtyPaths(root, [dir]).filter((path) => isRunLogPath(prefix, path));
}

/**
 * The working-tree paths under `specs` (literal pathspecs: files or directories ending in `/`) that differ
 * from `HEAD` — modified, staged, deleted or untracked — sorted, each once (`spec-017` §1.2). The deduction's
 * input check, and `agent list --past`'s for the run log when no deduction runs (`spec-016` §5, task-240).
 *
 * @throws `StorageError` when git cannot answer.
 */
export function readDirtyPaths(root: string, specs: readonly string[]): string[] {
  const pathspecs = [...new Set(specs)].sort().map((spec) => `:(literal)${spec}`);
  const status = runGitRead(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...pathspecs]).stdout;
  const dirty = status
    .split('\0')
    .filter((entry) => entry.length > 3)
    .map((entry) => entry.slice(3));
  return [...new Set(dirty)].sort();
}

/**
 * The entries of every collection a loaded workflow iterates over (`spec-003` § "Collections", `dl-104`
 * D2 (b)), by reference in byte order: `dna:<path>` from `dna.yaml` (the `spec-008` §9 path syntax),
 * `bindings:<name>` from `workflows/bindings.yaml`'s `collections`, both at the snapshot's commit. A
 * `dna:` reference with no `dna.yaml` is left out: it has no candidates.
 */
function readCollections(workflows: readonly Workflow[], dnaYaml: DnaYaml | null, bindings: BindingsYaml | null): Map<string, readonly CollectionEntry[]> {
  const references = new Set<string>();
  for (const workflow of workflows) {
    for (const phase of workflow.phases) {
      if (phase.iterate_over !== undefined && /^(dna|bindings):/.test(phase.iterate_over)) references.add(phase.iterate_over);
    }
  }
  const collections = new Map<string, readonly CollectionEntry[]>();
  for (const reference of [...references].sort()) {
    // Every reference resolves to a list here: the registry refuses one that does not
    // (`E_WORKFLOW_COLLECTION_UNRESOLVED`), except a `dna:` reference without `dna.yaml`, which is undecided
    // there and has no candidates here.
    if (reference.startsWith('bindings:')) {
      collections.set(reference, bindings!.collections![reference.slice('bindings:'.length)]!);
    } else if (dnaYaml !== null) {
      collections.set(reference, (resolveDnaPath(dnaYaml, reference.slice('dna:'.length)) as { target: { value: CollectionEntry[] } }).target.value);
    }
  }
  return collections;
}

/** The paths of the workflow files a registry's manifest includes, in manifest order. */
function workflowFilesOf(registry: { readonly manifest: { readonly include?: readonly string[] } | null }): string[] {
  return (registry.manifest?.include ?? []).map((file) => posix.normalize(`.wingfoil/${file}`));
}

/** `W_INSTANCE_CONFIGURATION_UNREADABLE` (`spec-017` §2, task-396): the workflows an open instance started under do not load. */
export const W_INSTANCE_CONFIGURATION_UNREADABLE = 'W_INSTANCE_CONFIGURATION_UNREADABLE';

/** What {@link readConfigurations} yields: each marked instance's own workflows, and the warnings for those that do not load. */
interface ConfigurationsRead {
  readonly configurations: Map<string, InstanceConfiguration>;
  readonly diagnostics: Diagnostic[];
}

/**
 * The workflows each open marked instance is deduced against (`spec-017` §4.8 "The instance's configuration", task-396,
 * `bug-388`): `workflows.yaml`, the files it includes and `bindings.yaml` at the instance's **configuration commit** —
 * the newest `rekey` record of the instance in its walk (the smallest walk position: a descendant is always newer in the
 * `--topo-order`), else its start commit. Everything else is read at `sha`: the registry's core checks run with `sha`'s
 * `memory.yaml`, `dna.yaml` and templates. Each distinct commit is loaded once; an entry whose files equal `HEAD`'s is
 * left out, and one that does not load is left out with `W_INSTANCE_CONFIGURATION_UNREADABLE` (the instance is then
 * deduced against `HEAD`'s). A pre-marker instance has no entry. `tolerateBadFile` is the reads' option (task-407 D6): a
 * file neither startable nor includable at that commit does not make its workflows unreadable; the writes stay strict.
 */
function readConfigurations(
  root: string,
  sha: string,
  head: { readonly workflows: readonly Workflow[]; readonly workflowFiles: readonly string[]; readonly bindings: BindingsYaml | null },
  pillars: RegistryPillars,
  dnaYaml: DnaYaml | null,
  instances: readonly { readonly id: string; readonly path: string; readonly start: ReadStart }[],
  history: ReadonlyMap<string, InstanceHistory>,
  tolerateBadFile = false,
): ConfigurationsRead {
  const configurations = new Map<string, InstanceConfiguration>();
  const diagnostics: Diagnostic[] = [];
  const same = (workflows: readonly Workflow[], workflowFiles: readonly string[], bindings: BindingsYaml | null): boolean =>
    JSON.stringify([workflows, workflowFiles, bindings]) === JSON.stringify([head.workflows, head.workflowFiles, head.bindings]);
  const loaded = new Map<string, InstanceConfiguration | { readonly error: string } | null>();
  const load = (commit: string): InstanceConfiguration | { readonly error: string } | null => {
    if (loaded.has(commit)) return loaded.get(commit)!;
    let result: InstanceConfiguration | { readonly error: string } | null;
    try {
      const registry = loadWorkflowRegistryAtCommit(root, commit, undefined, { ...pillars, templatesCommit: sha }, commit, undefined, tolerateBadFile);
      const workflowFiles = workflowFilesOf(registry);
      result = same(registry.workflows, workflowFiles, registry.bindings)
        ? null
        : { commit, workflows: registry.workflows, workflowFiles, bindings: registry.bindings, collections: readCollections(registry.workflows, dnaYaml, registry.bindings) };
    } catch (error) {
      if (!(error instanceof DiagnosticsError)) throw error;
      const first = error.diagnostics.find((diagnostic) => diagnostic.severity === 'error') ?? error.diagnostics[0];
      result = { error: first === undefined ? error.message : formatDiagnostic(first) };
    }
    loaded.set(commit, result);
    return result;
  };
  for (const { id, path, start } of instances) {
    if (!start.marked || start.commit === sha) continue;
    const own = history.get(start.commit);
    const moved = [...(own?.rekeys ?? []), ...(own?.moves ?? [])].filter((entry) => entry.instance === id).sort((a, b) => a.position - b.position)[0];
    const commit = moved?.commit ?? start.commit;
    if (commit === sha) continue;
    const read = load(commit);
    if (read === null) continue;
    if ('error' in read) {
      diagnostics.push({
        code: W_INSTANCE_CONFIGURATION_UNREADABLE,
        severity: 'warning',
        file: path,
        path: commit,
        message: `the workflows instance ${id} reads, at ${commit}, do not load: ${read.error}; it is deduced against HEAD's`,
      });
    } else {
      configurations.set(path, read);
    }
  }
  return { configurations, diagnostics };
}

/**
 * The status each candidate instance's bound element held at the instance's start commit (`spec-017` §4.4, task-412,
 * `bug-335`), by the instance plan's path: the plan's `element` id found among `documents` (its path at `HEAD`), read
 * at the start commit in one batch. An instance with no `element`, or whose element has no readable status there, has
 * no entry.
 */
function readStartStatuses(
  root: string,
  documents: readonly { readonly path: string; readonly frontmatter: Readonly<Record<string, unknown>> }[],
  starts: readonly (readonly [string, ReadStart])[],
): Map<string, string> {
  const pathOfId = new Map(documents.map((document) => [text(document.frontmatter['id']), document.path] as const));
  const planByPath = new Map(documents.map((document) => [document.path, document] as const));
  const requests = starts.flatMap(([planPath, start]) => {
    const id = text(planByPath.get(planPath)?.frontmatter['element']);
    const path = id === null || id === '' ? undefined : pathOfId.get(id);
    return path === undefined || !start.marked ? [] : [{ plan: planPath, rev: start.commit, path }];
  });
  const statuses = new Map<string, string>();
  if (requests.length === 0) return statuses;
  const contents = readRevisionPaths(root, requests.map(({ rev, path }) => ({ rev, path })));
  requests.forEach((request, index) => {
    const status = frontmatterStatus(contents[index]!, `${request.rev}:${request.path}`);
    if (status !== null) statuses.set(request.plan, status);
  });
  return statuses;
}

/** `read`, called at most once: later calls answer the first call's value. */
function once<T>(read: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) {
      value = read();
      done = true;
    }
    return value;
  };
}

/** The snapshot of a repository with nothing committed: no instance can be open. */
function emptySnapshot(): DeductionSnapshot {
  return {
    commit: '',
    workflows: [],
    workflowFiles: [],
    registryDiagnostics: [],
    memoryYaml: null,
    documents: [],
    scanDiagnostics: [],
    tree: [],
    starts: new Map(),
    history: new Map(),
    transitions: [],
    stateTransitions: [],
    lastChanges: new Map(),
    parents: new Map(),
    dirty: [],
    collections: new Map(),
    bindings: null,
    dnaYaml: null,
  };
}

/** Whether a document's frontmatter is a plan of the instance kind (§3.1): type `plan`, `parent` empty. */
function isInstancePlan(frontmatter: Readonly<Record<string, unknown>>): boolean {
  return text(frontmatter['type']) === PLAN_TYPE && text(frontmatter['parent']) === null;
}

/**
 * The commits reachable from `rev` (`HEAD` by default) that changed the file at `path`, newest first, each with its first parent (`null`
 * for a root commit): one `git log -- <path>` (task-383, `spec-017` §7.13: a closed run's end commit is among them when the
 * plan was at this path when the run ended; `findEnd` follows earlier paths, calling this again with that path and a `rev`).
 *
 * @throws `StorageError` when git cannot answer.
 */
export function readPathCommits(root: string, path: string, rev = 'HEAD'): { readonly commit: string; readonly parent: string | null }[] {
  return runGitRead(root, ['log', '--no-show-signature', '--no-follow', '--format=%H%x00%P', rev, '--', `:(literal)${path}`])
    .stdout.split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      // `%H%x00%P`: the NUL is always printed, so both fields are present (`%P` empty for a root commit).
      const [commit, parents] = line.split('\0');
      const parent = parents!.split(' ').find((entry) => entry !== '') ?? null;
      return { commit: requireCommitName(commit!, 'git log'), parent: parent === null ? null : requireCommitName(parent, 'git log %P') };
    });
}

/**
 * The ids of the instance plans among `documents` (§3.1: type `plan`, `parent` empty), in any status, in
 * document order — what a `<ref>` may name besides a loaded workflow (§10, task-281, `bug-326`).
 */
export function instancePlanIds(documents: readonly MemoryDocumentSummary[]): string[] {
  return documents.flatMap(({ frontmatter }) => {
    const id = text(frontmatter['id']);
    return isInstancePlan(frontmatter) && id !== null ? [id] : [];
  });
}

/** A run suspended in a side state of the `plan` machine (`dl-224` D5 (a), `spec-017` §3.2). */
export interface ParkedRun {
  readonly id: string;
  readonly workflow: string;
  /** The side state the plan is in. */
  readonly status: string;
}

/**
 * The parked runs at the snapshot's `HEAD` (`spec-017` §3.2, task-402): the instance plans (`parent` empty) whose status
 * is a `side` state of the `plan` machine whose `from` is an open status, for a loaded, startable workflow — a plan that
 * would be an open instance in the side state's `from`. A phase plan (`parent` set) in a side state is none. Sorted by id.
 */
export function parkedRuns(snapshot: Pick<DeductionSnapshot, 'memoryYaml' | 'documents' | 'workflows'>): ParkedRun[] {
  const { memoryYaml } = snapshot;
  if (memoryYaml === null || !Object.prototype.hasOwnProperty.call(memoryYaml.types, PLAN_TYPE)) return [];
  const machine = resolveStateMachine(memoryYaml, PLAN_TYPE);
  const runs: ParkedRun[] = [];
  for (const { frontmatter } of snapshot.documents) {
    if (!isInstancePlan(frontmatter)) continue;
    const id = text(frontmatter['id']);
    const status = text(frontmatter['status']);
    if (id === null || status === null) continue;
    const origin = sideStateOrigin(machine, status);
    if (origin === undefined || !OPEN_PLAN_STATUSES.includes(origin)) continue;
    const workflow = text(frontmatter['workflow']) ?? '';
    const loaded = snapshot.workflows.find((candidate) => candidate.name === workflow);
    if (loaded === undefined || !workflowFacts(loaded).startable) continue;
    runs.push({ id, workflow, status });
  }
  return runs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Read everything workflow state deduction needs, as `HEAD` holds it (`spec-017` §1.1), plus the
 * dirty input paths (§1.2). A repository with no commit gives an empty snapshot.
 *
 * @throws `DiagnosticsError` (`VALIDATION`, exit `1`) when the workflow registry has an error
 *   (`spec-017` §2); `StorageError` `E_GIT_READ_FAILED` when git cannot answer.
 */
export function readDeductionSnapshotAtHead(root: string, tolerateBadFile = false): DeductionSnapshot {
  const sha = atHeadOr(root, () => resolveRevision(root, 'HEAD'), null);
  if (sha === null) return emptySnapshot();
  // The sha is `HEAD`'s, so every read names its files `HEAD:<path>` (task-354, `bug-317`).
  return readDeductionSnapshotAtCommit(root, sha, 'HEAD', { tolerateBadFile });
}

/** What {@link readDeductionSnapshotAtCommit} takes besides the commit. */
export interface SnapshotAtCommitOptions {
  /**
   * The snapshot's dirty input paths, in place of the working-tree read (`spec-017` §1.2, task-383 D5): a closed run
   * deduced at an older commit takes `HEAD`'s, since the working tree is compared with `HEAD` only.
   */
  readonly dirty?: readonly string[];
  /**
   * A command that only reads: a workflow file neither startable nor includable stays in the registry's diagnostics
   * and does not fail the snapshot (`spec-017` §2, `bug-482`, task-407 D6). Off by default: every writer refuses.
   */
  readonly tolerateBadFile?: boolean;
}

/**
 * Read everything workflow state deduction needs as the commit `sha` holds it (`spec-017` §1.1, §7.13; task-383): the
 * body {@link readDeductionSnapshotAtHead} runs at `HEAD`, at any commit. `sha` is a full commit name the caller
 * resolved; `label` names the files every read reports (`HEAD` at `HEAD`, the sha itself at an older commit, the
 * task-354 rule). The dirty paths are the working tree's against the inputs, unless `options.dirty` gives them.
 *
 * @throws as {@link readDeductionSnapshotAtHead}.
 */
export function readDeductionSnapshotAtCommit(root: string, sha: string, label: string, options: SnapshotAtCommitOptions = {}): DeductionSnapshot {
  // The commit is resolved once, by the caller, and every pillar is read at that sha (task-283, `bug-309`): no
  // loader resolves it again, and `memory.yaml` / `dna.yaml` are read and parsed once, for the registry's core
  // checks and for the snapshot alike, in the order the registry reads them.
  // The tree is listed once and the configuration files read in one batch (`task-400`, `bug-297`, `spec-017` §4.8): the
  // manifest, `memory.yaml`, `dna.yaml`, every workflow file and `bindings.yaml`, and the Memory templates. The
  // Memory documents stay a batch of their own, since `memory.yaml` says where they are.
  const reader = openCommitReader(root, sha, {
    files: ['.wingfoil/workflows.yaml', MEMORY_YAML_PATH, DNA_YAML_PATH],
    directories: ['.wingfoil/workflows', '.wingfoil/memory/templates'],
  });
  const memoryYamlOnce = once(() => loadMemoryYamlAtCommit(root, sha, label, reader));
  const dnaYamlOnce = once(() => loadDnaYamlAtCommit(root, sha, label, reader));
  const registry = loadWorkflowRegistryAtCommit(root, sha, undefined, { memoryYaml: memoryYamlOnce, dnaYaml: dnaYamlOnce }, label, reader, options.tolerateBadFile === true);
  const memoryYaml = memoryYamlOnce();
  const dnaYaml = dnaYamlOnce();
  const scanDiagnostics: Diagnostic[] = [];
  // The whole scan keeps archived documents: an archived bound element abandons its instance (§4.11), and
  // the deduction keeps them out of every selection and iteration itself.
  const documents = memoryYaml === null ? [] : loadMemoryDocumentsAtCommit(root, sha, memoryYaml, { onDiagnostic: (diagnostic) => scanDiagnostics.push(diagnostic), reader });

  // The plans that may be open instances (§3.2's status and `parent` rules; the workflow rule is the deduction's).
  // The start lookup reads every instance plan, any status: a marked start counts whatever its plan's status now is.
  const instancePlans = documents.filter(({ frontmatter }) => isInstancePlan(frontmatter));
  const candidates = instancePlans.filter(({ frontmatter }) => OPEN_PLAN_STATUSES.includes(text(frontmatter['status']) ?? '')).map((document) => document.path);
  const read = readStarts(root, sha, instancePlans.map((document) => document.path));
  const candidateStarts = candidates.flatMap((path) => {
    const start = read.get(path);
    return start === undefined ? [] : [[path, start] as const];
  });
  const markedStarts = [...new Set([...read.values()].filter((start) => start.marked).map((start) => start.commit))].sort();
  const { history, transitions, stateTransitions, lastChanges, parents, follows } = readHistory(root, sha, candidateStarts.map(([, start]) => start), memoryYaml, documents);
  const starts = new Map<string, StartCommit>(
    candidateStarts.map(([path, start]) => [path, { commit: start.commit, position: start.position, marker: startMarker(start, markedStarts, follows) }]),
  );

  const idOf = new Map(instancePlans.map((document) => [document.path, text(document.frontmatter['id'])] as const));
  const configured = readConfigurations(
    root,
    sha,
    { workflows: registry.workflows, workflowFiles: workflowFilesOf(registry), bindings: registry.bindings },
    { memoryYaml: memoryYamlOnce, dnaYaml: dnaYamlOnce },
    dnaYaml,
    candidateStarts.flatMap(([path, start]) => {
      const id = idOf.get(path);
      return id === null || id === undefined ? [] : [{ id, path, start }];
    }),
    history,
    options.tolerateBadFile === true,
  );

  return {
    commit: sha,
    startStatuses: readStartStatuses(root, documents, candidateStarts),
    configurations: configured.configurations,
    configurationDiagnostics: configured.diagnostics,
    workflows: registry.workflows,
    workflowFiles: workflowFilesOf(registry),
    registryDiagnostics: registry.diagnostics,
    memoryYaml,
    documents,
    scanDiagnostics,
    tree: reader.entries('').map((entry) => entry.path).sort(),
    starts,
    history,
    transitions,
    stateTransitions,
    lastChanges,
    parents,
    dirty: options.dirty === undefined ? readDirty(root, memoryYaml, dnaYaml, [...registry.workflows, ...[...configured.configurations.values()].flatMap((configuration) => configuration.workflows)]) : [...options.dirty],
    collections: readCollections(registry.workflows, dnaYaml, registry.bindings),
    bindings: registry.bindings,
    dnaYaml,
  };
}

/**
 * Workflow state deduced at `HEAD` (`spec-017` §1–§4): {@link readDeductionSnapshotAtHead}, then the
 * pure `deduceWorkflowState`. The one function `workflow next|status|list`, the MCP Resources and
 * `agent execute --next` answer from.
 *
 * It is the read entry point, so a workflow file neither startable nor includable stays a diagnostic (task-407 D6, Risk 3);
 * a command that writes reads the snapshot itself, strictly.
 *
 * @throws as {@link readDeductionSnapshotAtHead}.
 */
export function deduceWorkflowStateAtHead(root: string): Deduction {
  return deduceWorkflowState(readDeductionSnapshotAtHead(root, true));
}
