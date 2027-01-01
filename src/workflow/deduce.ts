/**
 * Workflow state deduction (task-198, task-203, task-202; `spec-017` §1, §3.1–§3.5, §4.1–§4.11, §5.2
 * re-entry; `adr-007` stateless state derivation, `adr-008` per-type state machines; P4.13, P4.16,
 * P4.11).
 *
 * One **pure** function, {@link deduceWorkflowState}, answers every consumer — `workflow next`,
 * `status`, `list`, the MCP Resources and `agent execute --next` — from one {@link DeductionSnapshot}:
 * the repository as committed at `HEAD`, read once by `src/core`'s snapshot reader
 * (`src/core/workflow-deduction.ts`). Nothing here touches the filesystem, git or the clock, and every
 * collection is iterated in a declared order (`spec-017` §1.3, REQ-SYS-07, REQ-STATE-09), so two runs
 * on one snapshot give the same value, byte for byte once serialized. No `.wingfoil/state/` exists or
 * is read (REQ-SYS-03): state is the frontmatter of the Memory documents, the files `HEAD` holds and
 * the commit history reachable from `HEAD` (each instance's walk, §4.8).
 *
 * What is deduced here:
 * - **Instances** (§3.1–§3.3): an open main is a `plan` element (`draft`/`active`, no `parent`) whose
 *   `workflow` is loaded and startable and that `workflow start` opened — its start commit carries the
 *   start marker ({@link START_TRAILER}), or carries none and follows no marked start (the transitory
 *   pre-marker rule, {@link StartCommit.marker}); most recently started first, the first one active. An
 *   open plan naming a workflow the registry does not load is no instance and is reported
 *   `W_INSTANCE_WORKFLOW_UNKNOWN` (task-345, `dl-217` (a)).
 * - **The bound element** (§3.4; §3.5 the context). A self-creating workflow's element is the element
 *   of its creating phase's type that its creating step created (step linkage, §4.8) with the oldest add
 *   commit; until then it is `null` and its `{id}` tokens are pending, never unresolved. Further linked
 *   elements are listed in `Instance.created` and do not rebind. An archived bound element
 *   (`deprecated`, or `superseded`) abandons the instance (§4.11).
 * - **Evidence** (§4.3): `state`, `produces`, `selection`, `include` and `record` decide a phase;
 *   `awaits` and a checkpoint complete by a record; an implicit-owner `produces` is shown and is not
 *   evidence. `created` (a `memory.add`) is satisfied when, for each type the phase adds, the step
 *   created an element at or after the state the phase leaves it in, with each `{ type, path }` entry
 *   committed for it; a step that created nothing leaves the kind to its other evidence, or to a record. A Memory
 *   document counts as `produces` or `created` evidence only when it is the instance's own (`isOwn`, `bug-488`), and
 *   `selection` reads own documents only for a type an earlier phase of the same workflow adds (§4.3, ruling D4 (a)); a
 *   record completes an `approval:` phase only when its `Approver:` line passes the grammar, role and authority rules
 *   of `workflow finalize` (`approvalProblem`); when no other record completes the step, each refused record is
 *   reported `W_APPROVAL_RECORD_REFUSED`.
 * - **Provenance** (§4.8, P4.21, task-293): adoption and rekey records are resolved first, over every walk at once
 *   (`resolveProvenance`, `./provenance`): rekeys remap the records of a renamed step key, an adoption counts as a
 *   linkage for `created` evidence only, an orphan (a key the registry does not declare) is evidence of nothing,
 *   and an element has one owner; `W_PROVENANCE_ORPHAN` / `W_PROVENANCE_CONFLICT` report the rest.
 * - **Re-entries** (§4.8, §5.2): after a `reject`/`park` that moved the pass's element back, the
 *   `record` and `state` evidence of the phases from the `fallback.step` of the phase whose gate state
 *   was `<from>` onward counts only if newer than the re-entry; those steps report `reentered: true`.
 *   An `iterate_over` does not hand its own cutoff to its iterations: each iterated element has its own
 *   re-entries.
 * - **`iterate_over`** (§4.6): over a Memory type, the `where` splits into the entry filter (`status`)
 *   and the scope filter, and each candidate is eligible, entered, complete or ignored; over a
 *   collection (`dna:<path>`, `bindings:<name>`, `dl-104` D2 (b)) every matching entry is a candidate,
 *   keyed per `spec-003` § "Collections" and interpolated as `{item}` / `{item.<field>}`. Zero counted
 *   candidates make the phase **vacuously** complete, with the note
 *   {@link NO_ITERATION_NOTE}.
 * - **Live queries and optional phases** (§4.7, §4.10): a selection or `iterate_over` phase is also
 *   complete once a later phase of the same pass is complete other than vacuously, its open candidates
 *   reported `late`; an optional phase is then skipped instead. A vacuous completion closes nothing.
 * - **The frontier** (§4.9): phases are sequential; a plain `include` descends into its sub, an
 *   `iterate_over` into the sub once per eligible or entered candidate, in iteration order. An optional
 *   current phase is reported together with the phases up to the next non-optional one.
 *
 * Not here: approvals and routing (§5, task-225), action/check views and directives (§6, the
 * `next`/`status` tasks).
 */
import type { MemoryYaml, StateMachine } from '../memory/schema';
import { memoryLeftOutDiagnostic, type MemoryDocumentSummary } from '../memory/query';
import { isArchivedStatus, resolveStateMachine, validateFrontmatterState } from '../memory/state-machine';
// The module, not the `../storage` barrel, as `src/memory/entry.ts` imports `resolveConfinedMemoryPath`.
import { pathPatternRegExp } from '../storage/memory-path';
import { isIdPiece, isNumericToken, patternToSource, type Diagnostic, type ValidationError } from '../validation';
// The modules, not the `../core` barrel: `src/core` imports this one.
import { creatingPhaseIndex, isImplicitOwnerProduces } from '../core/workflow-diagnostics';
import { boundStartState, isScopeOnly, iterationStartState, selectionEntries, workflowExitStates, type ExitStart, type PhaseExitState } from '../core/workflow-exit-state';

import type { DnaYaml } from '../dna/schema';

import {
  collectionEntryKey,
  collectionKeyIssues,
  memoryAddArguments,
  memoryAddType,
  tokenArguments,
  tokenName,
  typedStateType,
  unquoted,
  type BindingsYaml,
  type CollectionEntry,
  type MemoryAddArgument,
} from './bindings';
import { rekeyedWorkflow } from './provenance-rename';
import { resolveProvenance, W_PROVENANCE_CONFLICT, W_PROVENANCE_ORPHAN, type AdoptionRecord, type RekeyRecord } from './provenance';
import type { MoveRecord } from './provenance-move';
import { workflowFacts, type Phase, type Workflow } from './schema';

/** `W_UNCOMMITTED_INPUTS` (`spec-017` §1.2): a deduction input differs from `HEAD`; the answer is `HEAD`'s. */
export const W_UNCOMMITTED_INPUTS = 'W_UNCOMMITTED_INPUTS';

/**
 * The `W_UNCOMMITTED_INPUTS` diagnostic of one dirty input path (`spec-017` §1.2; one per path, task-198).
 * The deduction builds its own through here, and so does `agent list --past`, which runs no deduction and
 * emits the code itself under the same rule (`spec-016` §5, task-240), so the two cannot word it apart.
 */
export function uncommittedInputDiagnostic(path: string): Diagnostic {
  return {
    code: W_UNCOMMITTED_INPUTS,
    severity: 'warning',
    file: path,
    path: '',
    message: `uncommitted change to a deduction input, not read (the answer is computed from HEAD): ${path}`,
  };
}
/** `W_MEMORY_INVALID_STATE` (`spec-017` §1.4, P4.13 sc. 3): a status its type's machine does not declare. */
export const W_MEMORY_INVALID_STATE = 'W_MEMORY_INVALID_STATE';
/** `W_UNRESOLVED_TOKEN` (`spec-017` §4.1): a token with no value on the element it resolves against. */
export const W_UNRESOLVED_TOKEN = 'W_UNRESOLVED_TOKEN';
/**
 * `W_APPROVAL_RECORD_REFUSED` (`spec-017` §2, §4.8, `bug-559`): a record names a step of an `approval:` phase and would
 * otherwise count for it, but has no `Approver:` line the authority rule accepts, while no other record completes the step.
 */
export const W_APPROVAL_RECORD_REFUSED = 'W_APPROVAL_RECORD_REFUSED';
/** `W_INSTANCE_WORKFLOW_UNKNOWN` (`spec-017` §2): an open plan names a workflow the registry does not load; it is no instance. */
export const W_INSTANCE_WORKFLOW_UNKNOWN = 'W_INSTANCE_WORKFLOW_UNKNOWN';

/**
 * The start marker's trailer key (`spec-017` §3.1, `dl-217` (a), task-345): `workflow start` writes
 * `WingFoil-Start: <workflow>` in the final trailer paragraph of its `wf(plan): add <id>` commit, before
 * `WingFoil-Version:`; `memory add` never writes it. A plan's start commit carrying it with a non-blank value
 * is a **marked start**.
 */
export const START_TRAILER = 'WingFoil-Start';

/** The note of an `iterate_over` phase no candidate was counted for (`spec-017` §4.6, P4.16 sc. 3). */
export const NO_ITERATION_NOTE = 'no elements matched the iterate_over filter';

/** The plan statuses of an open instance (`spec-017` §3.2). */
export const OPEN_PLAN_STATUSES: readonly string[] = ['draft', 'active'];

/** The Memory type that records a workflow instance (`spec-017` §3.1, `dl-019`). */
export const PLAN_TYPE = 'plan';

/**
 * How a plan's start commit stands against the start marker (`spec-017` §3.2, task-345): `marked` — it carries
 * {@link START_TRAILER}; `pre-marker` — it carries none and no marked start is among its ancestors (kept by the
 * transitory pre-marker rule); `after-marker` — it carries none and a marked start is among its ancestors, so the
 * plan is no instance.
 */
export type StartMarker = 'marked' | 'pre-marker' | 'after-marker';

/** Where an instance started: the commit that added its plan file, and its index in `git rev-list --topo-order HEAD`. */
export interface StartCommit {
  readonly commit: string;
  /** `0` is `HEAD`; a larger number is an older start. */
  readonly position: number;
  /** The start's standing against the start marker (§3.2); absent reads as `pre-marker`. */
  readonly marker?: StartMarker;
}

/**
 * A commit's place in the history walk (`spec-017` §4.8): its index in the `git log --topo-order` of
 * the union of the open instances' walks, `0` the commit at `HEAD`. A smaller position is listed first;
 * whether evidence is **newer than a re-entry** is decided by ancestry, not by position (review F1).
 */
export interface WalkPosition {
  readonly commit: string;
  readonly position: number;
}

/** One phase record (`spec-003` § "Evidence"): a commit carrying the `WingFoil-Phase: <w>.<p> completed` trailers. */
export interface PhaseRecord extends WalkPosition {
  /** `<workflow>.<phase>`, without the trailing ` completed`. */
  readonly phase: string;
  readonly instance: string;
  /** `WingFoil-Element`, `<type>:<id>`, or `null`. */
  readonly element: string | null;
  /** `WingFoil-Item`, `<collection>#<key>`, or `null`. */
  readonly item: string | null;
  /**
   * Why the record cannot complete a phase that declares `approval:` (`spec-017` §4.8, `bug-559`): it carries no single
   * `Approver:` line the authority rule accepts. `null` or absent when it does (absent is read as accepted).
   */
  readonly approvalProblem?: string | null;
}

/**
 * One step linkage (`spec-017` §4.8): an add commit, `wf(<type>): add <id>`, whose trailers carry
 * `WingFoil-Instance` and `WingFoil-Step` — the element it adds was **created by** that step. One entry
 * per id the subject names.
 */
export interface StepLink extends WalkPosition {
  readonly instance: string;
  /** The step key, `<workflow>.<phase>[@<scope>]`, as `WingFoil-Step` gives it. */
  readonly step: string;
  readonly type: string;
  readonly id: string;
}

/**
 * One re-entry (`spec-017` §4.8): a `reject` or `park` commit, `wf(<type>): reject|park <ids> [<from> → <to>]`,
 * that moved the element to an earlier position of its type's `sequence`. One entry per id the subject names.
 */
export interface Reentry extends WalkPosition {
  readonly verb: 'reject' | 'park';
  readonly type: string;
  readonly id: string;
  /** The bracket's first state. */
  readonly from: string;
  /** The bracket's last state. */
  readonly to: string;
}

/**
 * A Memory-operation commit naming a re-entered element — a `wf(<type>): <verb> <ids> [… → <to>]` subject, or
 * a bracketless `wf(<type>): add|submit <ids>` (task-281, `bug-300`): the candidates for the commit that put
 * the element in its current status (§4.8, `state` evidence after a re-entry).
 */
export interface TransitionCommit extends WalkPosition {
  readonly type: string;
  readonly id: string;
  /**
   * The status the commit left: its bracket's last state, or — for a bracketless `add` / `submit` — the
   * status the element's file holds at that commit (task-281, `bug-300`).
   */
  readonly to: string;
}

/** What one instance's walk holds (§4.8): the commits reachable from `HEAD` and not from its start commit's parents. */
export interface InstanceHistory {
  /** Its phase records, newest first. */
  readonly records: readonly PhaseRecord[];
  /** Its step linkages, newest first. */
  readonly links: readonly StepLink[];
  /** Its re-entries, newest first. */
  readonly reentries: readonly Reentry[];
  /** Its adoption records (§4.8, P4.21), newest first; absent: none. */
  readonly adoptions?: readonly AdoptionRecord[];
  /** Its rekey records (§4.8, P4.21), newest first; absent: none. */
  readonly rekeys?: readonly RekeyRecord[];
  /** Its move records (§7.12, task-396), newest first; absent: none. */
  readonly moves?: readonly MoveRecord[];
  /** The `<type>:<id>` of every element a `wf(<type>): add` commit of its walk names, linked or not (§4.3 "own", `bug-488`); absent: none. */
  readonly added?: readonly string[];
}

/**
 * Everything the deduction reads, as `HEAD` holds it (`spec-017` §1.1), gathered by the snapshot reader
 * in `src/core`. Pure data: the deduction is a function of this value alone.
 */
export interface DeductionSnapshot {
  /** The full sha `HEAD` resolved to. */
  readonly commit: string;
  /** The registry's workflows, in manifest `include` order. */
  readonly workflows: readonly Workflow[];
  /** Each workflow's file, repository-relative (`.wingfoil/workflows/custom/x.yaml`), parallel to `workflows`. */
  readonly workflowFiles: readonly string[];
  /** The registry's load-time diagnostics (warnings only: an error refuses the load), in `spec-003`'s order. */
  readonly registryDiagnostics: readonly Diagnostic[];
  /** `memory.yaml` at `HEAD`, or `null` when the commit holds none. */
  readonly memoryYaml: MemoryYaml | null;
  /** Every Memory document at `HEAD`, in sorted path order, the unparsable ones already left out. */
  readonly documents: readonly MemoryDocumentSummary[];
  /** The scan's `W_MEMORY_UNREADABLE` reports for the documents it left out, in path order. */
  readonly scanDiagnostics: readonly Diagnostic[];
  /** Every file path `HEAD` holds, sorted (`produces` evidence). */
  readonly tree: readonly string[];
  /** The start commit of each candidate plan (an open plan with `parent` empty), by its path, with its standing against the start marker. */
  readonly starts: ReadonlyMap<string, StartCommit>;
  /** What each instance's walk holds (§4.8) — records, linkages, re-entries, adoptions, rekeys — by the instance's start commit. */
  readonly history: ReadonlyMap<string, InstanceHistory>;
  /** The transition commits in the walk that name a re-entered element, newest first. */
  readonly transitions: readonly TransitionCommit[];
  /**
   * Every bracketed transition of the union walk, newest first, whatever element it names (task-383, `spec-017`
   * §7.13): the commit of a tree node's `state` evidence when §4.8 names none. Read from the subjects the walk
   * already parses, with no git call. Absent: none read (the tree's `state` commits are then §4.8's only).
   */
  readonly stateTransitions?: readonly TransitionCommit[];
  /** The latest commit in the walk that changed each re-entered element's file, by `<type>:<id>` (one lookup each). */
  readonly lastChanges: ReadonlyMap<string, WalkPosition>;
  /**
   * The parent links of every commit of the walk, by sha (parents outside the walk included). "Newer than a
   * re-entry" means "descends from the re-entry commit", decided through them (§4.8, review F1 ruling (a)).
   */
  readonly parents: ReadonlyMap<string, readonly string[]>;
  /** The deduction inputs that differ from `HEAD` in the working tree, sorted (§1.2). */
  readonly dirty: readonly string[];
  /**
   * The entries of each collection a loaded workflow iterates over (`dna:<path>`, `bindings:<name>`,
   * `spec-003` § "Collections"), in declared order, by reference. A reference with no entry here has
   * no candidates. Absent: no collection is iterated.
   */
  readonly collections?: ReadonlyMap<string, readonly CollectionEntry[]>;
  /**
   * `workflows/bindings.yaml` at the snapshot's commit, as the registry loaded it, or `null` (none). Carried so
   * `workflow next` and `show` resolve bindings from the one registry load (task-216; W3 B3 handover). Absent:
   * not read.
   */
  readonly bindings?: BindingsYaml | null;
  /** `dna.yaml` at the snapshot's commit, or `null` (none): `next`'s role holders and agent roles (task-216). Absent: not read. */
  readonly dnaYaml?: DnaYaml | null;
  /**
   * The workflows an open marked instance is deduced against when they are not `HEAD`'s (`spec-017` §4.8 "The
   * instance's configuration", task-396), by the instance plan's path. An instance with no entry reads the snapshot's own.
   */
  readonly configurations?: ReadonlyMap<string, InstanceConfiguration>;
  /** `W_INSTANCE_CONFIGURATION_UNREADABLE` warnings of the instances whose configuration did not load (§2, task-396), in instance order. */
  readonly configurationDiagnostics?: readonly Diagnostic[];
  /**
   * The status each candidate instance's bound element held at the instance's start commit (`spec-017` §4.4, task-412,
   * `bug-335`), by the instance plan's path. An instance whose element is absent there has no entry. Absent: none read.
   */
  readonly startStatuses?: ReadonlyMap<string, string>;
}

/** The workflows an open instance reads, as its configuration commit holds them (`spec-017` §4.8, task-396). */
export interface InstanceConfiguration {
  /** The full sha of the configuration commit: the instance's newest rekey record, or its start. */
  readonly commit: string;
  readonly workflows: readonly Workflow[];
  readonly workflowFiles: readonly string[];
  readonly bindings: BindingsYaml | null;
  readonly collections: ReadonlyMap<string, readonly CollectionEntry[]>;
}

/** The baseline an answer comes from (`spec-017` §8, `dl-084` (A)). */
export interface Baseline {
  readonly rev: 'HEAD';
  readonly commit: string;
}

/** A Memory element as deduction reports it (`spec-017` §8). */
export interface ElementRef {
  readonly type: string;
  readonly id: string;
  readonly status: string;
}

/** What a step runs on: an element or a collection entry (`spec-017` §8). */
export type ScopeRef = { readonly element: ElementRef } | { readonly item: { readonly collection: string; readonly key: string } };

/** A workflow instance (`spec-017` §3, §8). */
export interface Instance {
  readonly id: string;
  readonly workflow: string;
  /** The bound element (§3.4), or `null`: none declared, not found, or not yet created. */
  readonly element: ElementRef | null;
  /** The context element (§3.5) of a workflow that declares no element, or `null`. */
  readonly context: ElementRef | null;
  /** Every element a step of the instance created (§4.8 linkage), ascending `(type, id)`; the bound one included. */
  readonly created: readonly ElementRef[];
  readonly planStatus: 'draft' | 'active';
  readonly startCommit: string;
  readonly active: boolean;
  /** `true` when the bound element is archived (`deprecated`, `superseded`): the frontier is empty (§4.11). */
  readonly abandoned: boolean;
  /** The configuration commit, only when the instance reads other workflows than `HEAD`'s (§4.8, task-396). */
  readonly configuration?: string;
}

/** One link of a step's trail, from the instance down to the step itself (`spec-017` §4.9). */
export interface TrailEntry {
  readonly workflow: string;
  readonly phase: string;
  readonly scope: ScopeRef | null;
}

/** The evidence kinds of `spec-017` §4.3. */
export type EvidenceKind = 'state' | 'created' | 'produces' | 'selection' | 'include' | 'awaits' | 'record';

/** One `produces` entry of a step, resolved (`spec-017` §8). */
export interface ProducesView {
  readonly pattern: string;
  /** The type that owns it: the workflow's element type, `T` of `{ type: T, path }`, or `null` (no element, or an implicit owner). */
  readonly owner: string | null;
  readonly resolved: readonly string[];
  /** Whether the paths are committed; a Memory document there counts only when it is the instance's own (`existsOwn`, `bug-488`). */
  readonly exists: boolean;
  /** `false` for an implicit-owner entry, which is shown but is not evidence (§4.3), and for a created-owned one. */
  readonly evidence: boolean;
}

/** What an action acts on (`spec-017` §4.2, §8 `ActionView.target`). */
export type ActionTarget = 'bound' | 'selection' | 'created' | 'run' | 'none';

/**
 * One action of a step, as deduction resolves it (`spec-017` §4.1, §4.2): its text with the tokens
 * substituted, the tokens with no value, and the elements it acts on at `HEAD`. Its binding is `next`'s
 * (§6.1, `src/core/workflow-next.ts`).
 */
export interface DeducedAction {
  readonly token: string;
  /** The token with each `{…}` that has a value substituted; a pending or unresolved one is kept as written. */
  readonly text: string;
  /** The `{…}` tokens with no value (each reported `W_UNRESOLVED_TOKEN`), in order. */
  readonly unresolved: readonly string[];
  readonly target: ActionTarget;
  /** The Memory type the action acts on when deduction knows it (`null`: a selection of several types, or none). */
  readonly targetType: string | null;
  /**
   * The elements the action acts on, known at `HEAD`, ascending `(type, id)`: the bound element, the
   * selected ones, the ones the step (or, for a `run` target, an earlier step of the pass) created, or those a
   * `<T>.sync_state(for_each: <type>.<field>)` names. Empty when none is known yet.
   */
  readonly targets: readonly ElementRef[];
  /** The bound element's state just before this action, computed statically (§4.4), or `null`. */
  readonly boundFrom: string | null;
  /**
   * For a `<T>.sync_state(for_each: <S>.<field>)`: the type and the state of the source element `S` at this action,
   * and, per target id, the other elements of `S` (not archived) whose field names it, ascending `(type, id)` — the
   * input of the aggregate rule `workflow next` / `status` apply (a bug moves on once every task naming it has, task-225).
   */
  readonly source?: {
    readonly type: string;
    readonly state: string | null;
    readonly peers: readonly { readonly id: string; readonly sources: readonly ElementRef[] }[];
  };
  /** For a `memory.add`: the arguments it declares, each value resolved in the step's scope (`spec-017` §6.1). */
  readonly addArguments?: readonly MemoryAddArgument[];
}

/** What an element a step created still lacks while it keeps `created` missing (`spec-017` §6.1, §8). */
export interface PendingCreated {
  readonly element: ElementRef;
  /** The state the phase leaves it in (§4.4), `null` when that cannot be determined. */
  readonly reaches: string | null;
  /** The paths of its `{ type, path }` entries not committed. */
  readonly missingPaths: readonly string[];
}

/**
 * One type a step's phase adds (`dl-187` rule 2: a `memory.add(type: T)` action or a `{ type: T, path }` produces
 * entry), with what the step created of it and, when it created none, the elements `workflow adopt` may adopt into
 * it (`spec-017` §7.11 "Candidates", rule 5; task-294 design D2).
 */
export interface StepAddition {
  readonly type: string;
  /** The step's created elements of `type` (§4.8 linkage or adoption), ascending `(type, id)`. */
  readonly created: readonly ElementRef[];
  /**
   * `[]` unless `created` is empty: the elements of `type` at `HEAD`, not archived (§4.11), neither owned nor in a
   * conflict (§4.8), matching the declared rules, ascending `(type, id)`.
   */
  readonly candidates: readonly ElementRef[];
}

/**
 * `W_PHASE_ROLE_UNRESOLVED` (`spec-017` §2, §6.2, `dl-229`): a frontier step whose phase selects its role by a field
 * resolves to no role.
 */
export const W_PHASE_ROLE_UNRESOLVED = 'W_PHASE_ROLE_UNRESOLVED';

/** How a phase's role selection resolved: the field, its value as text (`null` for none) and what chose the role. */
export interface RoleSelectionView {
  readonly field: string;
  readonly value: string | null;
  readonly by: 'case' | 'default' | null;
}

/**
 * The role of a step (`spec-017` §6.2, `dl-229`): a plain role as declared; a selection resolved from the innermost
 * frame's element. `problem` is the end of the warning's message when the selection is unresolved and the warning is
 * due (none while the bound element is still to be created, §3.4).
 */
function resolveRole(
  declared: Phase['role'],
  frame: Frame | undefined,
): { role: string | null; selection: RoleSelectionView | null; problem: string | null } {
  if (declared === undefined) return { role: null, selection: null, problem: null };
  if (typeof declared === 'string') return { role: declared, selection: null, problem: null };
  const field = declared.by_field;
  const unresolved = (value: string | null, problem: string | null): { role: null; selection: RoleSelectionView; problem: string | null } => ({
    role: null,
    selection: { field, value, by: null },
    problem,
  });
  if (frame?.kind === 'element' && frame.pending) return unresolved(null, null);
  if (frame?.kind !== 'element' || frame.element === null) return unresolved(null, ' but has no bound element');
  const value = scalarText(frame.element.frontmatter[field]);
  const named = `of ${frame.element.type}:${frame.element.id}`;
  if (value !== null && Object.prototype.hasOwnProperty.call(declared.cases, value)) {
    return { role: declared.cases[value]!, selection: { field, value, by: 'case' }, problem: null };
  }
  if (declared.default !== undefined) return { role: declared.default, selection: { field, value, by: 'default' }, problem: null };
  return unresolved(
    value,
    value === null
      ? ` ${named}, which has no single value, and declares no default`
      : ` ${named}, whose value '${value}' matches no case, and declares no default`,
  );
}

/** A leaf step on an instance's frontier (`spec-017` §4.9; the part of §8's `Step` deduction decides). */
export interface DeducedStep {
  /** `<workflow>.<phase>`, then `@<type>:<id>` or `@<collection>#<key>` when the step runs on a scope. */
  readonly key: string;
  readonly instance: string;
  readonly trail: readonly TrailEntry[];
  readonly workflow: string;
  readonly phase: string;
  readonly scope: ScopeRef | null;
  /** The step's role: the phase's, or the one its `role` selection picked from the bound element (`dl-229`); `null` for none. */
  readonly role: string | null;
  /** The field, its value and what chose the role; `null` unless the phase's `role` is a selection (`spec-017` §6.2). */
  readonly roleSelection: RoleSelectionView | null;
  readonly optional: boolean;
  readonly produces: readonly ProducesView[];
  /** The elements this step created (§4.8 linkage), ascending `(type, id)`. */
  readonly created: readonly ElementRef[];
  readonly evidence: {
    readonly kinds: readonly EvidenceKind[];
    readonly missing: readonly EvidenceKind[];
    /** `true` when the only evidence missing is a `record` (`workflow finalize`, §7.9). */
    readonly finalizable: boolean;
  };
  /** The created elements that keep `created` missing, ascending `(type, id)`; absent when there is none (`spec-017` §6.1). */
  readonly pendingCreated?: readonly PendingCreated[];
  /**
   * `true` when a re-entry of the element the pass runs on (§4.8) reaches this phase — it lies at or
   * after the `fallback.step` of the phase whose gate the re-entry left — so its `record` and `state`
   * evidence count only if newer than the re-entry (§5.2).
   */
  readonly reentered: boolean;
  /** The first listed such re-entry commit (the newest in a linear history), or `null`. */
  readonly reentryCommit: string | null;
  /**
   * The `fallback` that re-entered the step — the step it names and the `set_state` the phase whose gate the
   * re-entry left declares (§5.2) — or `null` when the step is not re-entered.
   */
  readonly reentryFallback: { readonly step: string; readonly setState: string | null } | null;
  /**
   * The phase's approval (§5.1), or `null` when it declares none: the carried elements that **await** it — the
   * targets of its actions sitting in a gate state the phase holds, ascending `(type, id)` — and whether it holds no
   * gate at all, so that `workflow finalize` records it (`recordNeeded`; the step then has `record` evidence).
   */
  readonly approval: { readonly elements: readonly ElementRef[]; readonly recordNeeded: boolean } | null;
  /** The phase's actions, resolved (§4.1, §4.2), in declared order (task-216). */
  readonly actions: readonly DeducedAction[];
  /**
   * The types the phase adds — `memory.add(type: T)` actions, then `{ type: T, path }` entries, deduplicated, in
   * declared order — each with its created elements and adoption candidates (`spec-017` §7.11, task-294); `[]` when
   * the phase adds nothing. Internal to `workflow adopt`: `workflow next` does not report it.
   */
  readonly additions: readonly StepAddition[];
}

/** How an `iterate_over` phase's candidates stand (`spec-017` §4.6, §4.7, §8). */
export interface IterationCounts {
  readonly eligible: number;
  readonly entered: number;
  readonly complete: number;
  /** The candidates still open when a later phase closed the live query (§4.7). */
  readonly late: number;
  /** {@link NO_ITERATION_NOTE} when no candidate was counted (P4.16 sc. 3). */
  readonly note?: string;
}

/** One top-level phase of an instance (`spec-017` §7.4, §8). */
export interface PhaseProgress {
  readonly phase: string;
  /** `skipped`: an optional phase a later non-vacuous completion passed over (§4.10). */
  readonly state: 'complete' | 'current' | 'pending' | 'skipped';
  /** `true` on a phase complete only vacuously (§4.7): a live query that found nothing. */
  readonly vacuous?: boolean;
  /** The candidates of an `iterate_over` phase, once it is complete or current. */
  readonly iterations?: IterationCounts;
}

/**
 * The evidence of an evaluated leaf in a run's tree (`spec-017` §7.13, §8 `PhaseEvidence`; task-383, `bug-485`).
 */
export interface PhaseEvidence {
  readonly kinds: readonly EvidenceKind[];
  readonly missing: readonly EvidenceKind[];
  /**
   * For `state` evidence on an element: the element and the commit that put it in its status — §4.8's for a re-entered
   * element, otherwise the newest bracketed transition of the instance's walk leaving it in that status, else `null`
   * (D3 (b)). `null` without `state` evidence, or with no element in scope.
   */
  readonly state: { readonly element: ElementRef; readonly commit: string | null } | null;
  /** The elements the step created (§4.8 linkage or adoption), ascending `(type, id)`. */
  readonly created: readonly ElementRef[];
  /**
   * Every `produces` entry, implicit-owner and typed ones included, resolved. `exists` is whether the paths are committed;
   * a Memory document there counts only when it is the instance's own (`existsOwn`, `bug-488`).
   */
  readonly produces: readonly { readonly pattern: string; readonly resolved: readonly string[]; readonly exists: boolean }[];
  /** The record commit (§7.9) that counts for the step, or `null`. */
  readonly record: string | null;
}

/** One candidate of an `iterate_over` phase in a run's tree: complete, entered or eligible (§4.6). */
export interface IterationEntry {
  readonly scope: ScopeRef;
  readonly state: 'complete' | 'entered' | 'eligible';
  readonly tree: RunTree;
}

/**
 * One phase of a run's tree (`spec-017` §7.13, §8 `PhaseNode`). A `pending` or `skipped` phase carries only its name and
 * state; an evaluated one (complete or current) carries, as a leaf, its step key and evidence, as a plain `include`
 * its sub's tree, as an `iterate_over` its counts and one entry per counted candidate.
 */
export interface PhaseNode {
  readonly phase: string;
  readonly state: 'complete' | 'current' | 'pending' | 'skipped';
  readonly vacuous?: boolean;
  readonly step?: string;
  readonly evidence?: PhaseEvidence;
  readonly sub?: RunTree;
  readonly iterations?: { readonly counts: IterationCounts; readonly entries: readonly IterationEntry[] };
}

/** A workflow's run on one scope, as a tree (`spec-017` §8 `RunTree`). */
export interface RunTree {
  readonly workflow: string;
  readonly scope: ScopeRef | null;
  readonly phases: readonly PhaseNode[];
}

/** What {@link deduceWorkflowState} adds on request (D4: nothing by default, so every other reader keeps its bytes). */
export interface DeduceOptions {
  /** Attach {@link InstanceDeduction.tree} to every instance (`workflow tree`, task-383). */
  readonly tree?: boolean;
}

/** One open instance, deduced. */
export interface InstanceDeduction {
  readonly instance: Instance;
  /** `true` when every phase is complete (an empty frontier of a known workflow). */
  readonly complete: boolean;
  readonly phases: readonly PhaseProgress[];
  readonly frontier: readonly DeducedStep[];
  /** The elements a live query matches after a later phase closed it (§4.7), ascending `(type, id)`. */
  readonly late: readonly ElementRef[];
  /** The instance's run as a tree (`spec-017` §7.13), only under {@link DeduceOptions.tree}. */
  readonly tree?: RunTree;
}

/**
 * An element sitting at a gate (`spec-017` §5.1, §8 `UngatedElement`, from `minor-v0.4`, `bug-487`), and the open
 * instance that **holds** it, if one does: one of its frontmatter fields is named after the type of an element `S` that
 * scopes an entry of the trail of a frontier step of that instance, with a value equal to `S`'s id or to `S`'s own
 * `version` field — or the element is itself such an `S`, held whatever its fields. `heldBy` records the first holder in
 * instance, frontier and trail order (see `holderOf`): the element itself, unless an earlier holder in that order holds
 * it by a field (for example, a nested iteration element whose own field names its parent is held by that ancestor).
 * Absent when no open instance holds it.
 */
export interface GatedElement extends ElementRef {
  readonly heldBy?: { readonly instance: string; readonly element: ElementRef };
}

/** The whole answer at one commit. */
export interface Deduction {
  readonly baseline: Baseline;
  /** The active instance's id, or `null` when none is open. */
  readonly active: string | null;
  /** The open instances, most recently started first (§3.3). */
  readonly instances: readonly InstanceDeduction[];
  /** The registry's diagnostics, then this deduction's, in `spec-017` §1.3's order. */
  readonly diagnostics: readonly Diagnostic[];
  /**
   * Every Memory element at `HEAD` sitting in a `gates` state of its type that is not also a `waiting` state (an approver
   * acts on it), ascending `(type, id)` (§5.1, ungated elements), a held one with its {@link GatedElement.heldBy}.
   */
  readonly gated: readonly GatedElement[];
  /**
   * The open instances kept only by the transitory pre-marker rule (`spec-017` §3.2, task-345): their start commit
   * carries no start marker. In instance order, each with its plan's repository-relative path; `workflow status`
   * reports them as `W_INSTANCE_PRE_MARKER`. Absent: none.
   */
  readonly preMarker?: readonly { readonly instance: string; readonly file: string }[];
}

// --- Elements --------------------------------------------------------------------------------------

/** A Memory element deduction may use: its frontmatter read, its status legal for its type. */
interface Element {
  readonly type: string;
  readonly id: string;
  readonly status: string;
  readonly path: string;
  readonly frontmatter: Readonly<Record<string, unknown>>;
}

/** Code-unit order (`Array.prototype.sort`'s default), as a comparator. */
function compareText(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

/** A frontmatter value as a non-blank string, or `null`. */
function scalarText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function hasType(memoryYaml: MemoryYaml | null, type: string): memoryYaml is MemoryYaml {
  return memoryYaml !== null && Object.prototype.hasOwnProperty.call(memoryYaml.types, type);
}

/**
 * The elements of the snapshot, and the `W_MEMORY_*` reports of the documents left out (§1.4): no
 * frontmatter, no `type`, a type `memory.yaml` does not declare, no `id`, no `status` —
 * `W_MEMORY_UNREADABLE`; a status the type's machine does not declare — `W_MEMORY_INVALID_STATE`,
 * decided by `validateFrontmatterState`, the rule every Memory verb applies (P4.11).
 */
function readElements(snapshot: DeductionSnapshot): { elements: Element[]; diagnostics: Diagnostic[] } {
  const elements: Element[] = [];
  const diagnostics: Diagnostic[] = [...snapshot.scanDiagnostics];
  const { memoryYaml } = snapshot;
  const typePaths = Object.values(memoryYaml?.types ?? {}).map((entry) => pathPatternRegExp(entry.path));
  for (const document of snapshot.documents) {
    const { path, frontmatter } = document;
    const unreadable = (reason: string): void => {
      diagnostics.push(memoryLeftOutDiagnostic(path, reason));
    };
    if (Object.keys(frontmatter).length === 0) {
      // A file on no type's path is not a Memory document at all — the `X_*` plans `dl-019` grandfathers at
      // the top of `docs/05_plans/` — and is left out silently; one on a type's path is a document §1.4 reports.
      if (typePaths.some((pattern) => pattern.test(path))) unreadable('no frontmatter');
      continue;
    }
    const type = scalarText(frontmatter['type']);
    if (type === null) {
      unreadable("no 'type' field");
      continue;
    }
    if (!hasType(memoryYaml, type)) {
      unreadable(`type '${type}' is not declared in memory.yaml`);
      continue;
    }
    const id = scalarText(frontmatter['id']);
    if (id === null) {
      unreadable("no 'id' field");
      continue;
    }
    const status = scalarText(frontmatter['status']);
    if (status === null) {
      unreadable("no 'status' field");
      continue;
    }
    try {
      validateFrontmatterState(resolveStateMachine(memoryYaml, type), type, status, path);
    } catch (error) {
      const issue = (error as ValidationError).issues[0]!;
      diagnostics.push({ code: W_MEMORY_INVALID_STATE, severity: 'warning', file: path, path: 'status', message: `${issue.message} in ${path}` });
      continue;
    }
    elements.push({ type, id, status, path, frontmatter });
  }
  // By path; a stable sort keeps one file's reports in the order they were made.
  diagnostics.sort((a, b) => compareText(a.file, b.file));
  return { elements, diagnostics };
}

/** `<type>:<id>` of an element scope, `<collection>#<key>` of a collection-entry scope (`spec-017` §4.8, §4.9). */
function scopeKey(scope: ScopeRef): string {
  if ('item' in scope) return `${scope.item.collection}#${scope.item.key}`;
  return `${scope.element.type}:${scope.element.id}`;
}

function refOf(element: Element): ElementRef {
  return { type: element.type, id: element.id, status: element.status };
}

/** Ascending `(type, id)` (`spec-017` §1.3, "elements a step created or awaits"). */
function compareRefs(a: ElementRef, b: ElementRef): number {
  return compareText(a.type, b.type) || compareText(a.id, b.id);
}

// --- Scope and tokens (§4.1) -------------------------------------------------------------------------

/** One enclosing scope: the element a workflow runs on. */
interface ElementFrame {
  readonly kind: 'element';
  readonly type: string;
  /** `null` when the element is not found, or (with `pending`) not yet created. */
  readonly element: Element | null;
  /** A self-creating workflow before its element exists: its tokens are pending, not unresolved (§3.4). */
  readonly pending: boolean;
  /**
   * A self-creating workflow's element, bound by its creating step's linkage (§3.4). Before it existed
   * the instance's steps had no scope, so a linkage written then names the unscoped key.
   */
  readonly selfBound?: boolean;
}

/** One enclosing scope: the collection entry an `iterate_over` over a collection runs on (§4.6). */
interface ItemFrame {
  readonly kind: 'item';
  /**
   * The collection's label in the step's scope: the `iterate_over` reference (`dna:<path>`,
   * `bindings:<name>`), or, for `element:<field>`, `<type>:<id>/<field>` — the element the list was read
   * from, so that two elements' entries with the same key never share a record (task-230).
   */
  readonly collection: string;
  readonly key: string;
  readonly entry: CollectionEntry;
}

type Frame = ElementFrame | ItemFrame;

/** The scope a step runs on: its innermost frame's element or collection entry (§4.9). */
function scopeOf(frames: readonly Frame[]): ScopeRef | null {
  const frame = frames[frames.length - 1];
  if (frame === undefined) return null;
  if (frame.kind === 'item') return { item: { collection: frame.collection, key: frame.key } };
  return frame.element === null ? null : { element: refOf(frame.element) };
}

/** A pattern after token substitution. */
interface Resolved {
  /** The text with every token replaced, or `null` when a token has no value (or is pending). */
  readonly value: string | null;
  /** Each token with no value, and why. */
  readonly unresolved: readonly { readonly token: string; readonly reason: string }[];
  readonly pending: boolean;
}

const TOKEN_RE = /\{([^{}]+)\}/g;

/**
 * A collection reference (`dna:<path>`, `bindings:<name>`, `element:<field>`) rather than a Memory type
 * (`spec-003` § "Collections"; `element:` since task-230).
 */
const COLLECTION_REF_RE = /^(dna|bindings|element):/;

/** A list read from a frontmatter field of the innermost bound element (`spec-017` §4.6, task-230). */
const ELEMENT_COLLECTION = 'element:';

/**
 * The entries of an `element:<field>` collection (`spec-017` §4.6): the list in `<field>` of the innermost
 * bound element, labelled `<type>:<id>/<field>`; an explicit `[]` has no entries. No bound element, an absent
 * field, a value that is not a list, or an entry key problem (`collectionKeyIssues`, the rule `bindings.yaml` collections
 * are loaded under) leaves the entries undecided, with the reason.
 */
function elementCollection(reference: string, frames: readonly Frame[]): { label: string; entries: readonly CollectionEntry[] } | { reason: string } {
  const field = reference.slice(ELEMENT_COLLECTION.length);
  const frame = [...frames].reverse().find((candidate): candidate is ElementFrame => candidate.kind === 'element');
  if (frame === undefined) return { reason: `collection '${reference}' has no element in scope` };
  if (frame.element === null) return { reason: `collection '${reference}' has no ${frame.type} element bound` };
  const ref = `${frame.element.type}:${frame.element.id}`;
  const raw = frame.element.frontmatter[field];
  // An absent field is undecided, not empty (task-230 review F1): a release planned before its waves were declared
  // must not read as a finished implementation. An explicit `[]` is a declared empty list (vacuous, §4.6).
  if (raw === undefined || raw === null) return { reason: `collection '${reference}' of ${ref} has no field '${field}'` };
  if (!Array.isArray(raw)) return { reason: `collection '${reference}' of ${ref} is not a list` };
  const entries = raw as CollectionEntry[];
  const issue = collectionKeyIssues(entries)[0];
  if (issue !== undefined) return { reason: `collection '${reference}' of ${ref} entry ${issue.index}: ${issue.message}` };
  return { label: `${ref}/${field}`, entries };
}

/** `{item}` / `{item.<field>}` against the innermost collection entry (§4.1, `spec-003` § "Collections"). */
function itemValue(inner: string, frames: readonly Frame[]): { value: string } | { reason: string } {
  const frame = [...frames].reverse().find((candidate): candidate is ItemFrame => candidate.kind === 'item');
  if (frame === undefined) return { reason: 'no collection entry in scope' };
  if (inner === 'item') return { value: frame.key };
  const field = inner.slice('item.'.length);
  const raw = typeof frame.entry === 'object' && frame.entry !== null ? scalarText(frame.entry[field]) : null;
  return raw === null ? { reason: `${frame.collection}#${frame.key} has no value for '${field}'` } : { value: raw };
}

/**
 * Substitute the `{…}` tokens of `text` against `frames` (innermost last), as whole values, never
 * evaluated (`dl-090` Q3 (a)): `{<type>.<field>}` against the nearest element of `<type>`; `{id}`,
 * `{<field>}` and `{element.<field>}` against the innermost element; `{item}` and `{item.<field>}`
 * against the innermost collection entry.
 */
function resolveTokens(text: string, frames: readonly Frame[]): Resolved {
  const unresolved: { token: string; reason: string }[] = [];
  let pending = false;
  const elementFrames = frames.filter((frame): frame is ElementFrame => frame.kind === 'element');
  const value = text.replace(TOKEN_RE, (token, inner: string) => {
    let frame: ElementFrame | undefined;
    let field: string;
    const dot = inner.indexOf('.');
    if (inner === 'item' || inner.startsWith('item.')) {
      const item = itemValue(inner, frames);
      if ('value' in item) return item.value;
      unresolved.push({ token, reason: item.reason });
      return token;
    }
    if (dot === -1) {
      frame = elementFrames[elementFrames.length - 1];
      field = inner;
    } else {
      const head = inner.slice(0, dot);
      field = inner.slice(dot + 1);
      frame = head === 'element' ? elementFrames[elementFrames.length - 1] : [...elementFrames].reverse().find((candidate) => candidate.type === head);
    }
    if (frame === undefined) {
      unresolved.push({ token, reason: 'no element in scope' });
      return token;
    }
    if (frame.element === null) {
      if (frame.pending) pending = true;
      else unresolved.push({ token, reason: `no ${frame.type} element is bound` });
      return token;
    }
    const raw = field === 'id' ? frame.element.id : scalarText(frame.element.frontmatter[field]);
    if (raw === null) {
      unresolved.push({ token, reason: `${frame.element.type}:${frame.element.id} has no value for '${field}'` });
      return token;
    }
    return raw;
  });
  return { value: unresolved.length === 0 && !pending ? value : null, unresolved, pending };
}

// --- Evidence (§4.3) ---------------------------------------------------------------------------------

/** The untyped verbs that, before any `memory.add` and outside a selection, move the bound element (`spec-003` § "Evidence"). */
const STATE_VERBS: readonly string[] = ['memory.submit', 'memory.approve', 'element.set_state'];
/** The untyped tokens that act on the created elements, the selection or the bound element (`spec-017` §4.2). */
const UNTYPED_TARGET_VERBS: readonly string[] = ['memory.submit', 'memory.approve', 'memory.reject', 'memory.deprecate', 'element.set_state', 'element.set_release'];

/** A frontmatter value as a list of strings (absent: none). */
function asStrings(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}
const TYPED_SET_STATE_RE = /^([a-z][a-z0-9-]*)\.set_state$/;

/** Whether `phase` declares `state` evidence on an element of `boundType` (`spec-003` § "Evidence", `spec-017` §4.2). */
export function declaresState(phase: Phase, boundType: string | null): boolean {
  if (boundType === null) return false;
  const selection = phase.where !== undefined && phase.iterate_over === undefined;
  let added = false;
  for (const action of phase.actions ?? []) {
    const name = tokenName(action);
    if (name === 'memory.add') {
      added = true;
      continue;
    }
    if (STATE_VERBS.includes(name) && !added && !selection) return true;
    if (TYPED_SET_STATE_RE.exec(name)?.[1] === boundType) return true;
  }
  return false;
}

/** Whether `status` is at or after `exit` in `machine`'s `sequence` (§4.3 `state`, §4.4). */
function atOrAfter(machine: StateMachine, status: string, exit: string): boolean {
  const at = machine.sequence.indexOf(status);
  const target = machine.sequence.indexOf(exit);
  if (at === -1 || target === -1) return status === exit;
  return at >= target;
}

/** `spec-003`'s `where` match rule: equal, member, or (for a list field) a shared element. Absent reads as `""`. */
function matches(field: unknown, wanted: readonly string[]): boolean {
  const have = field === undefined || field === null ? [''] : Array.isArray(field) ? field.map(String) : [String(field)];
  return have.some((value) => wanted.includes(value));
}

/**
 * A declared value as a command prints it (`spec-017` §6.1, `dl-090` Q3 (a)): its tokens substituted, or `null` when
 * one has no value or a value outside `spec-009`'s ID characters, which only a placeholder can stand for.
 */
function printableValue(raw: string, frames: readonly Frame[]): string | null {
  const values = [...raw.matchAll(TOKEN_RE)].map(([whole]) => resolveTokens(whole, frames).value);
  if (values.some((value) => value === null || !isIdPiece(value))) return null;
  return raw.replace(TOKEN_RE, (whole) => resolveTokens(whole, frames).value!);
}

/** The arguments `workflow adopt` never matches on: the type itself, and the title (`dl-187` rule 5). */
const UNMATCHED_ARGUMENTS: readonly string[] = ['type', 'title'];

/**
 * The declared rules of one `memory.add(type: T, …)` action (task-294 design D2): each scalar argument but `type`
 * and `title`, unquoted, with its tokens resolved in `frames`, as `[field, value]`. A list argument, and one whose
 * tokens do not all resolve, is no rule.
 */
function declaredRules(token: string, frames: readonly Frame[]): [string, string][] {
  return tokenArguments(token).flatMap(([field, raw]): [string, string][] => {
    if (UNMATCHED_ARGUMENTS.includes(field) || raw.startsWith('[')) return [];
    const value = resolveTokens(unquoted(raw), frames).value;
    return value === null ? [] : [[field, value]];
  });
}

// --- The walk ----------------------------------------------------------------------------------------

/** What one evaluation of a workflow on a scope yields. */
interface WorkflowResult {
  readonly complete: boolean;
  /** `true` when some phase is complete other than vacuously (§4.6 "entered", §4.7). */
  readonly progressed: boolean;
  readonly phases: PhaseProgress[];
  readonly frontier: DeducedStep[];
  /** The `W_UNRESOLVED_TOKEN`s and `W_APPROVAL_RECORD_REFUSED`s of the frontier steps, in frontier order. */
  readonly diagnostics: Diagnostic[];
  /** The late elements (§4.7) of the phases that ran, unsorted. */
  readonly late: ElementRef[];
  /** The run as a tree, only when the deducer builds trees (task-383). */
  readonly tree?: RunTree;
}

/** The history of an instance with nothing in its walk. */
const EMPTY_HISTORY: InstanceHistory = { records: [], links: [], reentries: [] };

/** `<type>:<id>` of an element. */
function keyOf(element: { readonly type: string; readonly id: string }): string {
  return `${element.type}:${element.id}`;
}

/** Ascending `(type, id)` (`spec-017` §1.3, "elements a step created"). */
function byTypeThenId(a: Element, b: Element): number {
  return compareText(a.type, b.type) || compareText(a.id, b.id);
}

/** The newest of the re-entries that reach a step (the smallest walk position), for display; `null` for none. */
function newest<T extends WalkPosition>(reentries: readonly T[]): T | null {
  return reentries.reduce<T | null>((best, entry) => (best === null || entry.position < best.position ? entry : best), null);
}

/**
 * The carried elements that await a phase's approval (`spec-017` §5.1): the targets of its actions — the bound
 * element, the selection, the created and the run elements; a `sync_state` is never a carrier (§4.2) — that sit
 * in a gate state the phase holds, each once, ascending `(type, id)`.
 */
function awaitingElements(actions: readonly DeducedAction[], exit: PhaseExitState): ElementRef[] {
  const found = new Map<string, ElementRef>();
  for (const action of actions) {
    if (action.target === 'none' || tokenName(action.token).endsWith('.sync_state')) continue;
    for (const target of action.targets) {
      if (exit.held.some((held) => held.type === target.type && held.gate === target.status)) found.set(keyOf(target), target);
    }
  }
  return [...found.values()].sort(compareRefs);
}

/**
 * A re-entry that reaches a phase (§4.8), with the `fallback` of the phase whose gate it left: the step the
 * pass re-enters at and the `set_state` that phase declares, which the re-entered step reports (§5.2).
 */
interface ReachingReentry extends WalkPosition {
  readonly fallback: { readonly step: string; readonly setState: string | null };
}

/** One phase, evaluated on its own, before the sequence rules of §4.7, §4.9 and §4.10 apply. */
interface PhaseEval {
  readonly complete: boolean;
  /** Complete only because a live query found nothing (§4.7). */
  readonly vacuous: boolean;
  /** A selection or an `iterate_over` phase: a live query §4.7 may close. */
  readonly liveQuery: boolean;
  readonly frontier: DeducedStep[];
  readonly diagnostics: Diagnostic[];
  readonly iterations?: IterationCounts;
  /** The late elements its subs report while it is complete or current. */
  readonly late: ElementRef[];
  /** When a later phase closes it (§4.7): the elements reported `late`, and how many candidates that is. */
  readonly closed: { readonly late: ElementRef[]; readonly count: number };
  /** The tree content of the phase, only when the deducer builds trees (task-383). */
  readonly node?: NodeContent;
}

/** What an evaluated phase adds to its {@link PhaseNode}: a leaf's step and evidence, an include's sub, an iteration's entries. */
interface NodeContent {
  readonly step?: string;
  readonly evidence?: PhaseEvidence;
  readonly sub?: RunTree;
  readonly entries?: readonly IterationEntry[];
}

/** The read-only context of one deduction. */
class Deducer {
  private readonly byName = new Map<string, Workflow>();
  private readonly fileOf = new Map<string, string>();
  private readonly collections: ReadonlyMap<string, readonly CollectionEntry[]> | undefined;
  private readonly tree: ReadonlySet<string>;
  private readonly elements: readonly Element[];
  /** The walk's child links (the inverse of `snapshot.parents`), built on first use. */
  private children: Map<string, string[]> | null = null;
  /** The strict descendants in the walk of each re-entry commit asked about. */
  private readonly descendantsOf = new Map<string, ReadonlySet<string>>();
  /** The commits of the union walk outside each instance's walk (its start's ancestors), by start commit (task-383). */
  private readonly outsideOf = new Map<string, ReadonlySet<string>>();

  constructor(
    private readonly snapshot: DeductionSnapshot,
    elements: readonly Element[],
    /** Each walk as deduction reads it, provenance resolved (§4.8): records remapped, linkages and adoptions owned. */
    private readonly histories: ReadonlyMap<string, InstanceHistory>,
    /** The elements, by `<type>:<id>`, that have an owner or are in a conflict (§4.8): never adoption candidates. */
    private readonly owned: ReadonlySet<string>,
    /** The elements, by `<type>:<id>`, in a `W_PROVENANCE_CONFLICT` (§4.3): nobody's own. */
    private readonly conflicted: ReadonlySet<string>,
    /** Build each run's tree beside its progress (`workflow tree`, task-383, D4). */
    private readonly trees: boolean,
    /** The workflows this deducer reads: `HEAD`'s, or an instance's configuration (task-396). */
    config: { readonly workflows: readonly Workflow[]; readonly workflowFiles: readonly string[]; readonly collections?: ReadonlyMap<string, readonly CollectionEntry[]> } = snapshot,
  ) {
    this.collections = config.collections;
    // Names are unique: the registry refuses a duplicate at load time (`spec-003`), so no entry is overwritten.
    config.workflows.forEach((workflow, i) => {
      this.byName.set(workflow.name, workflow);
      this.fileOf.set(workflow.name, config.workflowFiles[i]!);
    });
    this.tree = new Set(snapshot.tree);
    this.elements = elements;
  }

  workflow(name: string): Workflow | undefined {
    return this.byName.get(name);
  }

  /** The first element of `type` with `id`, in path order. */
  find(type: string, id: string): Element | null {
    return this.elements.find((element) => element.type === type && element.id === id) ?? null;
  }

  /** The first element of any type with `id`, in path order. */
  findAny(id: string): Element | null {
    return this.elements.find((element) => element.id === id) ?? null;
  }

  /**
   * Whether the Memory document `key` (`<type>:<id>`) is the instance's own (§4.3, `bug-488`): the bound element or the
   * element of an enclosing iteration, one a counted linkage or adoption of the instance names, or one a `wf(<type>): add`
   * commit of its walk names that no linkage or adoption gives to another instance. A document in a
   * provenance conflict (`W_PROVENANCE_CONFLICT`) is nobody's, unless a frame or a counted linkage of the instance
   * itself names it.
   */
  private isOwn(key: string, instanceId: string, startCommit: string, frames: readonly Frame[]): boolean {
    if (frames.some((frame) => frame.kind === 'element' && frame.element !== null && keyOf(frame.element) === key)) return true;
    const history = this.history(startCommit);
    if (history.links.some((link) => link.instance === instanceId && `${link.type}:${link.id}` === key)) return true;
    if (this.conflicted.has(key) || !(history.added ?? []).includes(key)) return false;
    for (const other of this.histories.values()) {
      if (other.links.some((link) => link.instance !== instanceId && `${link.type}:${link.id}` === key)) return false;
    }
    return true;
  }

  /**
   * Whether the path or directory `path` is committed, for the instance (§4.3 `produces`, `bug-488`): of the files it
   * matches, a Memory document counts only when it is the instance's own, any other file by existence.
   */
  private existsOwn(path: string, instanceId: string, startCommit: string, frames: readonly Frame[]): boolean {
    if (!this.exists(path)) return false;
    const files = path.endsWith('/') ? this.snapshot.tree.filter((file) => file.startsWith(path)) : [path];
    const documents = new Map(this.snapshot.documents.map((document) => [document.path, document]));
    return files.some((file) => {
      const document = documents.get(file);
      if (document === undefined) return true;
      const type = scalarText(document.frontmatter['type']);
      const id = scalarText(document.frontmatter['id']);
      return type === null || id === null || this.isOwn(`${type}:${id}`, instanceId, startCommit, frames);
    });
  }

  private exists(path: string): boolean {
    if (!path.endsWith('/')) return this.tree.has(path);
    return this.snapshot.tree.some((file) => file.startsWith(path));
  }

  /**
   * The first state of `type`. Called only to bind an instance, i.e. for a plan element, which exists only
   * when `memory.yaml` does; and a workflow's `element` type is one `memory.yaml` declares, or the registry
   * refuses it (`E_WORKFLOW_ELEMENT_TYPE_UNKNOWN`).
   */
  private firstState(type: string): string {
    return resolveStateMachine(this.snapshot.memoryYaml!, type).sequence[0]!;
  }

  /** What the walk of the instance started at `startCommit` holds (§4.8). */
  private history(startCommit: string): InstanceHistory {
    return this.histories.get(startCommit) ?? EMPTY_HISTORY;
  }

  /**
   * The elements an instance's steps created (§4.8 linkage and adoption): the owning claims of its walk — an add
   * commit's `WingFoil-Step`, or an adoption — whose instance is the instance and whose step key is one of `steps`
   * (every step when `null`), each element once, ascending `(type, id)`. An element `HEAD` does not hold is left out.
   */
  createdBy(instanceId: string, startCommit: string, steps: readonly string[] | null): Element[] {
    const found = new Map<string, Element>();
    for (const link of this.history(startCommit).links) {
      if (link.instance !== instanceId || (steps !== null && !steps.includes(link.step))) continue;
      const element = this.find(link.type, link.id);
      if (element !== null) found.set(keyOf(element), element);
    }
    return [...found.values()].sort(byTypeThenId);
  }

  /**
   * The commit that put `element` in its current status (§4.8, `state` after a re-entry): the latest
   * transition commit naming it that left that status — its bracket's `<to>`, or the file's status at a
   * bracketless `add` / `submit` (task-281, `bug-300`) — else the latest commit in the walk that changed its
   * file; `null` (older than anything in the walk) when neither.
   */
  private stateCommit(element: Element): string | null {
    const named = this.snapshot.transitions.find((entry) => entry.type === element.type && entry.id === element.id && entry.to === element.status);
    return named?.commit ?? this.snapshot.lastChanges.get(keyOf(element))?.commit ?? null;
  }

  /**
   * The commit of a tree node's `state` evidence (`spec-017` §7.13, D3 (b)): §4.8's {@link Deducer.stateCommit} when it
   * names one; otherwise the newest bracketed transition of the instance's walk that names `element` and leaves it in
   * its status ({@link DeductionSnapshot.stateTransitions}); else `null`.
   */
  private treeStateCommit(startCommit: string, element: Element): string | null {
    const named = this.stateCommit(element);
    if (named !== null) return named;
    // A start the walk does not hold (a preview's empty start, or no history read) has an empty walk.
    if (!this.snapshot.parents.has(startCommit)) return null;
    const outside = this.outside(startCommit);
    const found = (this.snapshot.stateTransitions ?? []).find(
      (entry) => entry.type === element.type && entry.id === element.id && entry.to === element.status && !outside.has(entry.commit),
    );
    return found?.commit ?? null;
  }

  /** The commits of the union walk reachable from `start`'s parents: outside the instance's walk (§4.8). */
  private outside(start: string): ReadonlySet<string> {
    const known = this.outsideOf.get(start);
    if (known !== undefined) return known;
    const found = new Set<string>();
    // `start` is in the walk: the caller checked it.
    const pending = [...this.snapshot.parents.get(start)!];
    while (pending.length > 0) {
      const commit = pending.pop()!;
      const parents = this.snapshot.parents.get(commit);
      if (parents === undefined || found.has(commit)) continue;
      found.add(commit);
      pending.push(...parents);
    }
    this.outsideOf.set(start, found);
    return found;
  }

  /** The strict descendants of `commit` within the walk, through its parent links (§4.8, review F1). */
  private descendants(commit: string): ReadonlySet<string> {
    const known = this.descendantsOf.get(commit);
    if (known !== undefined) return known;
    if (this.children === null) {
      this.children = new Map();
      for (const [child, parents] of this.snapshot.parents) {
        for (const parent of parents) this.children.set(parent, [...(this.children.get(parent) ?? []), child]);
      }
    }
    const found = new Set<string>();
    const pending = [...(this.children.get(commit) ?? [])];
    while (pending.length > 0) {
      const next = pending.pop()!;
      if (found.has(next)) continue;
      found.add(next);
      pending.push(...(this.children.get(next) ?? []));
    }
    this.descendantsOf.set(commit, found);
    return found;
  }

  /** Whether `commit` is newer than every re-entry in `reentries`: a strict descendant of each (§4.8). */
  private newerThan(commit: string | null, reentries: readonly WalkPosition[]): boolean {
    return reentries.every((reentry) => commit !== null && this.descendants(reentry.commit).has(commit));
  }

  /**
   * The re-entry cutoff of each phase of a pass of `workflow` on `element` (§4.8 re-entries, §5.2): for
   * every re-entry of the element in the instance's walk, the phase whose gate state was its `<from>` —
   * the first phase that holds that gate (§5.1) and declares a `fallback` — names a `fallback.step`; from
   * that phase onward the `record` and `state` evidence counts only if newer than the re-entry — a
   * descendant of its commit. A phase reached by several re-entries keeps them all, and its evidence must
   * descend from each; `inherited` is what reaches the including phase. A
   * re-entry from a state no phase holds as a gate with a fallback reaches no phase: the element's state
   * alone tells the deduction where the pass stands.
   */
  private cutoffs(
    startCommit: string,
    workflow: Workflow,
    exits: readonly PhaseExitState[],
    element: Element | null,
    inherited: readonly ReachingReentry[],
  ): ReachingReentry[][] {
    const out: ReachingReentry[][] = workflow.phases.map(() => [...inherited]);
    if (element === null) return out;
    for (const reentry of this.history(startCommit).reentries) {
      if (reentry.type !== element.type || reentry.id !== element.id) continue;
      const gate = workflow.phases.findIndex(
        (phase, p) => phase.fallback !== undefined && exits[p]!.held.some((held) => held.type === reentry.type && held.gate === reentry.from),
      );
      if (gate === -1) continue;
      // A `fallback.step` naming no phase is refused at load time (`E_PHASE_FALLBACK_STEP_UNKNOWN`, spec-003).
      const fallback = workflow.phases[gate]!.fallback!;
      const from = workflow.phases.findIndex((phase) => phase.name === fallback.step);
      // Each reaching re-entry names the fallback that took it, which the re-entered step reports (§5.2).
      const reaching: ReachingReentry = { ...reentry, fallback: { step: fallback.step, setState: fallback.set_state ?? null } };
      for (let q = from; q < out.length; q += 1) out[q]!.push(reaching);
    }
    return out;
  }

  /**
   * Run a workflow on `frames`, from `start` (§4.4), under `trail`; `inherited` are the re-entries reaching
   * the including phase (§4.8). In declared order, a phase is complete
   * when its evidence is; a live query (§4.7) is also complete, and an optional phase (§4.10) skipped,
   * when a later phase is complete other than vacuously; the first other phase is current and gives the
   * frontier. A phase is evaluated only when one of these rules needs it, at most once.
   */
  run(
    instanceId: string,
    startCommit: string,
    workflow: Workflow,
    frames: readonly Frame[],
    start: ExitStart,
    trail: readonly TrailEntry[],
    inherited: readonly ReachingReentry[] = [],
  ): WorkflowResult {
    // `memory.yaml` is present: a workflow runs only for an open plan, an element of a declared type.
    const exits = workflowExitStates(workflow, this.snapshot.memoryYaml!, start, this.byName);
    const last = frames[frames.length - 1];
    // A collection entry has no re-entries: only an element scope cuts evidence (§4.8).
    const cutoffs = this.cutoffs(startCommit, workflow, exits, last?.kind === 'element' ? last.element : null, inherited);
    const scope = scopeOf(frames);
    const evals: PhaseEval[] = [];
    const evaluated = (p: number): PhaseEval =>
      (evals[p] ??= this.evaluate(
        instanceId,
        startCommit,
        workflow,
        p,
        frames,
        exits[p]!,
        [...trail, { workflow: workflow.name, phase: workflow.phases[p]!.name, scope }],
        scope,
        cutoffs[p]!,
      ));
    const closedFrom = (p: number): boolean => {
      for (let q = p + 1; q < workflow.phases.length; q += 1) {
        const later = evaluated(q);
        if (later.complete && !later.vacuous) return true;
      }
      return false;
    };

    const phases: PhaseProgress[] = [];
    // The tree (task-383): one node per phase, built from its progress entry and, when evaluated, its content.
    const nodes: PhaseNode[] = [];
    const push = (entry: PhaseProgress, evaluation?: PhaseEval): void => {
      phases.push(entry);
      if (this.trees) nodes.push(nodeOf(entry, evaluation));
    };
    let frontier: DeducedStep[] = [];
    let diagnostics: Diagnostic[] = [];
    const late: ElementRef[] = [];
    let current = false;
    let progressed = false;

    workflow.phases.forEach((phase, p) => {
      if (current) {
        push({ phase: phase.name, state: 'pending' });
        return;
      }
      const evaluation = evaluated(p);
      if (evaluation.complete) {
        push(progress(phase.name, 'complete', evaluation.vacuous, evaluation.iterations), evaluation);
        late.push(...evaluation.late);
        progressed ||= !evaluation.vacuous;
        return;
      }
      if (evaluation.liveQuery && closedFrom(p)) {
        const { iterations } = evaluation;
        const closed = iterations === undefined ? undefined : { eligible: 0, entered: 0, complete: iterations.complete, late: evaluation.closed.count };
        push(progress(phase.name, 'complete', false, closed), evaluation);
        late.push(...evaluation.closed.late);
        progressed = true;
        return;
      }
      if (phase.optional && closedFrom(p)) {
        push({ phase: phase.name, state: 'skipped' });
        return;
      }
      current = true;
      push(progress(phase.name, 'current', false, evaluation.iterations), evaluation);
      late.push(...evaluation.late);
      frontier = [...evaluation.frontier];
      diagnostics = [...evaluation.diagnostics];
      // An optional current phase is reported together with the phases up to the next non-optional one (§4.10).
      for (let q = p + 1; phase.optional && q < workflow.phases.length; q += 1) {
        const later = evaluated(q);
        if (later.complete) continue;
        frontier.push(...later.frontier);
        diagnostics.push(...later.diagnostics);
        if (!workflow.phases[q]!.optional) break;
      }
    });
    return { complete: !current, progressed, phases, frontier, diagnostics, late, ...(this.trees ? { tree: { workflow: workflow.name, scope, phases: nodes } } : {}) };
  }

  /** Evaluate phase `p` on its own: a plain `include`, an `iterate_over` or a leaf step. */
  private evaluate(
    instanceId: string,
    startCommit: string,
    workflow: Workflow,
    p: number,
    frames: readonly Frame[],
    exit: PhaseExitState,
    trail: readonly TrailEntry[],
    scope: ScopeRef | null,
    reentries: readonly ReachingReentry[],
  ): PhaseEval {
    const phase = workflow.phases[p]!;
    // The include resolves: the registry refuses one naming no loaded workflow (`spec-003` loader rows).
    if (phase.include !== undefined && phase.iterate_over !== undefined) {
      return this.iterate(instanceId, startCommit, workflow, p, frames, exit, trail, scope, reentries);
    }
    // A plain `include` (§4.5): the sub runs on the same element, from the state this phase starts in.
    if (phase.include !== undefined) {
      const sub = this.byName.get(phase.include)!;
      const result = this.run(instanceId, startCommit, sub, frames, { boundType: sub.element ?? exit.boundType, state: exit.entry, instance: false }, trail, reentries);
      return {
        complete: result.complete,
        vacuous: result.complete && !result.progressed,
        liveQuery: false,
        frontier: result.frontier,
        diagnostics: result.diagnostics,
        late: result.late,
        closed: { late: [], count: 0 },
        ...(result.tree === undefined ? {} : { node: { sub: result.tree } }),
      };
    }
    const leaf = this.leaf(instanceId, startCommit, workflow, p, frames, exit, trail, scope, reentries);
    const { kinds, missing } = leaf.step.evidence;
    // A phase with `approval:` also needs no carried element to await it (§4.3, §5.1).
    const complete = missing.length === 0 && (leaf.step.approval?.elements.length ?? 0) === 0;
    const selection = kinds.includes('selection');
    return {
      complete,
      // A selection that matches nothing, with no other evidence than an empty `created` (§4.7).
      vacuous: complete && selection && leaf.step.created.length === 0 && kinds.every((kind) => kind === 'selection' || kind === 'created'),
      // A selection is a live query even when `scope_only` names every entry (`spec-017` §4.7).
      liveQuery: selection || (workflow.phases[p]!.where !== undefined && workflow.phases[p]!.iterate_over === undefined),
      frontier: [leaf.step],
      diagnostics: leaf.diagnostics,
      late: [],
      closed: { late: leaf.selected, count: leaf.selected.length },
      ...(leaf.node === undefined ? {} : { node: leaf.node }),
    };
  }

  /** The `where` values of `phase`, resolved against `frames`, by key in byte order; `null` when a token has no value. */
  private wanted(phase: Phase, p: number, frames: readonly Frame[], report: (path: string, resolved: Resolved) => void): [string, string[]][] | null {
    const wanted: [string, string[]][] = [];
    let decidable = true;
    for (const key of Object.keys(phase.where ?? {}).sort()) {
      const raw = phase.where![key]!;
      const values = (Array.isArray(raw) ? raw : [raw]).map((value) => {
        if (typeof value !== 'string') return String(value);
        const resolved = resolveTokens(value, frames);
        report(`phases[${p}].where.${key}`, resolved);
        if (resolved.value === null) decidable = false;
        return resolved.value ?? value;
      });
      wanted.push([key, values]);
    }
    return decidable ? wanted : null;
  }

  /** The `W_UNRESOLVED_TOKEN` reporter of one step of `workflow`. */
  private reporter(workflow: Workflow, stepName: string, diagnostics: Diagnostic[]): (path: string, resolved: Resolved) => void {
    const file = this.fileOf.get(workflow.name)!;
    return (path, resolved) => {
      for (const { token, reason } of resolved.unresolved) {
        diagnostics.push({ code: W_UNRESOLVED_TOKEN, severity: 'warning', file, path, message: `token '${token}' of ${stepName} has no value: ${reason}` });
      }
    };
  }

  /**
   * Comparator of the iteration order over `type` (`spec-017` §1.3): ascending by the `{n}` token of the
   * type's `id_pattern` when it has one — an id that does not match the pattern after every one that
   * does — else byte-wise ascending `id`.
   */
  private iterationOrder(type: string): (a: Element, b: Element) => number {
    const pattern = this.snapshot.memoryYaml!.types[type]!.id_pattern;
    const numeric = pattern !== undefined && [...pattern.matchAll(TOKEN_RE)].some((match) => isNumericToken(match[1]!));
    const byId = (a: Element, b: Element): number => compareText(a.id, b.id);
    if (!numeric) return byId;
    const re = new RegExp(`^${patternToSource(pattern, { captureNumeric: true })}$`);
    const n = (element: Element): number => {
      const match = re.exec(element.id);
      return match === null ? Number.POSITIVE_INFINITY : Number(match[1]);
    };
    return (a, b) => {
      const [x, y] = [n(a), n(b)];
      return x === y ? byId(a, b) : x < y ? -1 : 1;
    };
  }

  /**
   * An `iterate_over` phase (§4.6): the sub once per candidate, in iteration order. Over a Memory type the
   * `status` key of `where` is the entry filter and the other keys the scope filter; archived elements are
   * never candidates (§4.11). Over a collection every entry matching `where` is a candidate. A candidate is
   * complete when the sub is, entered when one of its phases is complete other than vacuously, eligible
   * when it matches the entry filter, otherwise ignored. A `where` token with no value leaves the phase a
   * single unexpanded step, reported with the token.
   */
  private iterate(
    instanceId: string,
    startCommit: string,
    workflow: Workflow,
    p: number,
    frames: readonly Frame[],
    exit: PhaseExitState,
    trail: readonly TrailEntry[],
    scope: ScopeRef | null,
    reentries: readonly ReachingReentry[],
  ): PhaseEval {
    const phase = workflow.phases[p]!;
    const over = phase.iterate_over!;
    const sub = this.byName.get(phase.include!)!;
    const whereDiagnostics: Diagnostic[] = [];
    const wanted = this.wanted(phase, p, frames, this.reporter(workflow, `${workflow.name}.${phase.name}`, whereDiagnostics));
    if (wanted === null) {
      const leaf = this.leaf(instanceId, startCommit, workflow, p, frames, exit, trail, scope, reentries);
      return { complete: false, vacuous: false, liveQuery: true, frontier: [leaf.step], diagnostics: [...whereDiagnostics, ...leaf.diagnostics], late: [], closed: { late: [], count: 0 }, node: leaf.node };
    }

    // Each candidate: the frame it adds, the state its sub starts from, whether it passes the entry filter.
    const candidates: { frame: Frame; start: ExitStart; entry: boolean; ref: ElementRef | null }[] = [];
    let label = over;
    let entries: readonly CollectionEntry[] = this.collections?.get(over) ?? [];
    if (over.startsWith(ELEMENT_COLLECTION)) {
      const read = elementCollection(over, frames);
      if ('reason' in read) {
        // Undecided, like a `where` token with no value: one unexpanded step, reported.
        whereDiagnostics.push({ code: W_UNRESOLVED_TOKEN, severity: 'warning', file: this.fileOf.get(workflow.name)!, path: `phases[${p}].iterate_over`, message: read.reason });
        const leaf = this.leaf(instanceId, startCommit, workflow, p, frames, exit, trail, scope, reentries);
        return { complete: false, vacuous: false, liveQuery: true, frontier: [leaf.step], diagnostics: [...whereDiagnostics, ...leaf.diagnostics], late: [], closed: { late: [], count: 0 }, node: leaf.node };
      }
      label = read.label;
      entries = read.entries;
    }
    if (COLLECTION_REF_RE.test(over)) {
      for (const item of entries) {
        // Every key exists: the registry refuses a collection with a key problem (`E_BINDING_COLLECTION_KEY`,
        // `E_WORKFLOW_COLLECTION_UNRESOLVED`).
        const key = collectionEntryKey(item)!;
        const fields = typeof item === 'object' && item !== null ? item : {};
        if (!wanted.every(([field, values]) => matches(fields[field], values))) continue;
        candidates.push({ frame: { kind: 'item', collection: label, key, entry: item }, start: { boundType: null, state: null, instance: false }, entry: true, ref: null });
      }
    } else {
      const status = wanted.find(([key]) => key === 'status')?.[1];
      const scopeFilter = wanted.filter(([key]) => key !== 'status');
      const start: ExitStart = { boundType: sub.element ?? over, state: iterationStartState(this.snapshot.memoryYaml!, over, phase.where), instance: false };
      this.elements
        .filter((element) => element.type === over && !isArchivedStatus(element.status) && scopeFilter.every(([key, values]) => matches(element.frontmatter[key], values)))
        .sort(this.iterationOrder(over))
        .forEach((element) => {
          candidates.push({
            frame: { kind: 'element', type: over, element, pending: false },
            start,
            entry: status === undefined || status.includes(element.status),
            ref: refOf(element),
          });
        });
    }

    const counts = { eligible: 0, entered: 0, complete: 0 };
    const frontier: DeducedStep[] = [];
    const diagnostics: Diagnostic[] = [];
    const late: ElementRef[] = [];
    const completeLate: ElementRef[] = [];
    const open: ElementRef[] = [];
    const entryNodes: IterationEntry[] = [];
    let openCount = 0;
    for (const candidate of candidates) {
      // No cutoff is handed to an iteration: each iterated element has its own re-entries, which its sub's
      // run finds (§4.8; approver ruling 2026-10-09).
      const result = this.run(instanceId, startCommit, sub, [...frames, candidate.frame], candidate.start, trail);
      // A counted candidate's entry in the tree (task-383): its scope — a candidate frame always names one — and state.
      const entryNode = (state: IterationEntry['state']): void => {
        if (result.tree !== undefined) entryNodes.push({ scope: result.tree.scope!, state, tree: result.tree });
      };
      if (result.complete) {
        counts.complete += 1;
        completeLate.push(...result.late);
        entryNode('complete');
        continue;
      }
      if (result.progressed) counts.entered += 1;
      else if (candidate.entry) counts.eligible += 1;
      else continue;
      entryNode(result.progressed ? 'entered' : 'eligible');
      openCount += 1;
      if (candidate.ref !== null) open.push(candidate.ref);
      frontier.push(...result.frontier);
      diagnostics.push(...result.diagnostics);
      late.push(...result.late);
    }
    const counted = counts.eligible + counts.entered + counts.complete;
    return {
      complete: openCount === 0,
      vacuous: counted === 0,
      liveQuery: true,
      frontier,
      diagnostics,
      iterations: { ...counts, late: 0, ...(counted === 0 ? { note: NO_ITERATION_NOTE } : {}) },
      late: [...completeLate, ...late],
      closed: { late: [...completeLate, ...open], count: openCount },
      ...(this.trees ? { node: { entries: entryNodes } } : {}),
    };
  }

  /** Evaluate one phase as a leaf step: its evidence, its `produces`, its unresolved tokens, what its selection matches. */
  private leaf(
    instanceId: string,
    startCommit: string,
    workflow: Workflow,
    p: number,
    frames: readonly Frame[],
    exit: PhaseExitState,
    trail: readonly TrailEntry[],
    scope: ScopeRef | null,
    reentries: readonly ReachingReentry[],
  ): { step: DeducedStep; diagnostics: Diagnostic[]; selected: ElementRef[]; node?: NodeContent } {
    const phase = workflow.phases[p]!;
    const stepName = `${workflow.name}.${phase.name}`;
    const key = scope === null ? stepName : `${stepName}@${scopeKey(scope)}`;
    const diagnostics: Diagnostic[] = [];
    const report = this.reporter(workflow, stepName, diagnostics);
    const last = frames[frames.length - 1];
    const frame = last?.kind === 'element' ? last : undefined;
    const kinds: EvidenceKind[] = [];
    const missing: EvidenceKind[] = [];
    let selected: ElementRef[] = [];

    // An `iterate_over` phase whose `where` cannot be resolved stays one unexpanded step (§4.6).
    if (phase.iterate_over !== undefined) {
      kinds.push('include');
      missing.push('include');
    }

    // state — the bound element at or after the phase's exit state (§4.4), set by a commit newer than every
    // re-entry that reaches this phase (§4.8).
    if (declaresState(phase, exit.boundType)) {
      kinds.push('state');
      const element = frame?.element ?? null;
      const satisfied =
        element !== null &&
        exit.exit !== null &&
        atOrAfter(resolveStateMachine(this.snapshot.memoryYaml!, element.type), element.status, exit.exit) &&
        this.newerThan(this.stateCommit(element), reentries);
      if (!satisfied) missing.push('state');
    }

    // What the step created (§4.8 linkage). A self-bound instance's steps had no scope before its element
    // existed, so a linkage written then names the unscoped key.
    const created = this.createdBy(instanceId, startCommit, frame?.selfBound ? [key, stepName] : [key]);

    // produces — every string entry, resolved, names a committed path (a Memory document there counts only when it is the instance's own); implicit owners are shown only. A
    // `{ type: T, path }` entry resolves against each element of `T` the step created and belongs to `created`.
    const produces: ProducesView[] = [];
    let producesEvidence = false;
    let producesMissing = false;
    let createdPathsMissing = false;
    const missingPaths = new Map<string, string[]>();
    (phase.produces ?? []).forEach((entry, k) => {
      if (typeof entry !== 'string') {
        const owned = created.filter((element) => element.type === entry.type);
        const resolved: string[] = [];
        for (const element of owned) {
          const result = resolveTokens(entry.path, [...frames, { kind: 'element', type: entry.type, element, pending: false }]);
          report(`phases[${p}].produces[${k}].path`, result);
          if (result.value !== null) resolved.push(result.value);
          if (result.value === null || !this.exists(result.value)) missingPaths.set(keyOf(element), [...(missingPaths.get(keyOf(element)) ?? []), result.value ?? entry.path]);
        }
        const exists = owned.length > 0 && resolved.length === owned.length && resolved.every((path) => this.exists(path));
        if (!exists) createdPathsMissing = true;
        produces.push({ pattern: entry.path, owner: entry.type, resolved, exists, evidence: false });
        return;
      }
      const resolved = resolveTokens(entry, frames);
      report(`phases[${p}].produces[${k}]`, resolved);
      const implicit = isImplicitOwnerProduces(workflow, p, entry);
      const exists = resolved.value !== null && this.existsOwn(resolved.value, instanceId, startCommit, frames);
      produces.push({
        pattern: entry,
        owner: implicit ? null : (frame?.type ?? null),
        resolved: resolved.value === null ? [] : [resolved.value],
        exists,
        evidence: !implicit,
      });
      if (implicit) return;
      producesEvidence = true;
      if (!exists) producesMissing = true;
    });

    // created — for each type the phase adds, the step created at least one element, each at or after the
    // state the phase leaves it in (§4.4), with each `{ type, path }` entry committed for it (§4.3). A step
    // that created nothing leaves the kind to its other evidence, or to a record (below).
    if ((phase.actions ?? []).some((action) => tokenName(action) === 'memory.add')) {
      kinds.push('created');
      if (created.length > 0 && (createdPathsMissing || !this.createdReachTargets(exit, created))) missing.push('created');
    }

    if (producesEvidence) {
      kinds.push('produces');
      if (producesMissing) missing.push('produces');
    }

    // selection — no Memory document at HEAD matches the phase's `where` (for a type an earlier phase adds, only the
    // instance's own documents); an archived one never does (§4.11).
    // A scope-only entry (`spec-003` § "Selections", task-412) gives the actions their targets and is no evidence; a
    // selection whose every entry is scope only declares no `selection` kind (`spec-017` §4.3).
    let scopeOnlyMatching = 0;
    let evidenceSelected: ElementRef[] | null = null;
    if (phase.where !== undefined && phase.iterate_over === undefined) {
      const entries = selectionEntries(phase, this.snapshot.memoryYaml!);
      const tokened = [phase.where['type'], phase.where['status']].some((value) => asStrings(value).some((item) => item.includes('{')));
      const everyScopeOnly = !tokened && entries.length > 0 && entries.every((entry) => isScopeOnly(phase, entry.type, entry.status));
      if (!everyScopeOnly) kinds.push('selection');
      const wanted = this.wanted(phase, p, frames, report);
      if (wanted !== null) {
        // A type an earlier phase of this workflow adds is read for the instance's own documents only (§4.3, `bug-488`).
        const adds = new Set(workflow.phases.slice(0, p).flatMap((earlier) => (earlier.actions ?? []).map(memoryAddType).filter((type): type is string => type !== null)));
        selected = this.elements
          .filter(
            (element) =>
              !isArchivedStatus(element.status) &&
              wanted.every(([field, values]) => matches(element.frontmatter[field], values)) &&
              (!adds.has(element.type) || this.isOwn(keyOf(element), instanceId, startCommit, frames)),
          )
          .map(refOf);
      }
      evidenceSelected = selected.filter((ref) => !isScopeOnly(phase, ref.type, ref.status));
      scopeOnlyMatching = selected.length - evidenceSelected.length;
      if (!everyScopeOnly && (wanted === null || evidenceSelected.length > 0)) missing.push('selection');
    }
    // A step that added nothing while a scope-only entry still matches stays open on `created` (`spec-017` §4.3).
    if (kinds.includes('created') && created.length === 0 && scopeOnlyMatching > 0 && !missing.includes('created')) missing.push('created');

    // awaits — evaluated from v1.0 (P4.12); the step completes by a record (§5.4).
    if (phase.awaits !== undefined) kinds.push('awaits');

    // record — a checkpoint, an `awaits` (always, §4.3 `awaits` row, §5.4), a `created` step that created nothing
    // and has no other evidence (§4.3), or an approval whose phase holds no gate: `workflow finalize` records it (§5.1).
    // A checkpoint needs its record whatever its step key owns: a linkage or an adoption naming a step that adds
    // nothing is never `record` evidence (§4.8, `dl-187` rule 4; task-293).
    const approvalRecord = phase.approval !== undefined && exit.held.length === 0;
    const checkpoint = kinds.length === 0;
    const recordNeeded = phase.awaits !== undefined || approvalRecord || checkpoint || (created.length === 0 && !kinds.some((kind) => kind !== 'created'));
    let record: string | null = null;
    if (recordNeeded) {
      kinds.push('record');
      const skipped: PhaseRecord[] = [];
      record = this.hasRecord(instanceId, startCommit, stepName, scope, frame?.selfBound === true, reentries, phase.approval !== undefined ? skipped : null);
      if (record === null) {
        missing.push('record');
        for (const refused of skipped) {
          diagnostics.push({
            code: W_APPROVAL_RECORD_REFUSED,
            severity: 'warning',
            file: this.findAny(instanceId)?.path ?? '',
            path: refused.commit,
            message: `record ${refused.commit} does not complete ${key}, an approval: phase: ${refused.approvalProblem}`,
          });
        }
      }
    }

    // The role: a plain string as declared, or the one a selection picks from the bound element's field (`dl-229`).
    const picked = resolveRole(phase.role, last);
    if (picked.problem !== null && missing.length > 0) {
      diagnostics.push({
        code: W_PHASE_ROLE_UNRESOLVED,
        severity: 'warning',
        file: this.findAny(instanceId)?.path ?? '',
        path: key,
        message: `step ${key} selects its role by field '${picked.selection!.field}'${picked.problem}`,
      });
    }

    const pendingCreated = missing.includes('created') ? this.pendingCreated(exit, created, missingPaths) : [];
    const actions = this.actionsOf(instanceId, startCommit, workflow, p, frames, exit, scope, created, selected, report);
    const additions = this.additionsOf(phase, frames, created);
    const reentry = newest(reentries);
    const stateElement = kinds.includes('state') ? (frame?.element ?? null) : null;
    const node: NodeContent | undefined = this.trees
      ? {
          step: key,
          evidence: {
            kinds: [...kinds],
            missing: [...missing],
            state: stateElement === null ? null : { element: refOf(stateElement), commit: this.treeStateCommit(startCommit, stateElement) },
            created: created.map(refOf),
            produces: produces.map(({ pattern, resolved, exists }) => ({ pattern, resolved, exists })),
            record,
          },
        }
      : undefined;

    return {
      step: {
        key,
        instance: instanceId,
        trail,
        workflow: workflow.name,
        phase: phase.name,
        scope,
        role: picked.role,
        roleSelection: picked.selection,
        optional: phase.optional,
        produces,
        created: created.map(refOf),
        evidence: { kinds, missing, finalizable: missing.length === 1 && missing[0] === 'record' },
        ...(pendingCreated.length === 0 ? {} : { pendingCreated }),
        reentered: reentries.length > 0,
        reentryCommit: reentry?.commit ?? null,
        reentryFallback: reentry?.fallback ?? null,
        approval: phase.approval === undefined ? null : { elements: awaitingElements(actions, exit), recordNeeded: approvalRecord },
        actions,
        additions,
      },
      diagnostics,
      // The late elements (§4.7) leave the scope-only entries out.
      selected: evidenceSelected ?? selected,
      ...(node === undefined ? {} : { node }),
    };
  }

  /**
   * The types `phase` adds, each with the step's created elements of it and, when it created none, its adoption
   * candidates (`spec-017` §7.11 "Candidates", rule 5; task-294 design D2): an element of `T` at `HEAD`, not archived,
   * not in {@link Deducer.owned}, that meets the rules of at least one `memory.add(type: T, …)` action of the phase
   * (every scalar argument but `type` and `title`, literal or with every token resolved in `frames`; a list argument
   * or one whose tokens do not resolve is no rule) and, for each `{ type: T, path }` entry, whose path is the entry's
   * path resolved with it as the `T` frame. Never by title or similarity.
   */
  private additionsOf(phase: Phase, frames: readonly Frame[], created: readonly Element[]): StepAddition[] {
    const adds = (phase.actions ?? []).filter((action) => tokenName(action) === 'memory.add');
    const paths = (phase.produces ?? []).filter((entry): entry is { type: string; path: string } => typeof entry !== 'string');
    const types: string[] = [];
    for (const type of [...adds.map(memoryAddType), ...paths.map((entry) => entry.type)]) if (type !== null && !types.includes(type)) types.push(type);
    return types.map((type) => {
      const own = created.filter((element) => element.type === type).map(refOf);
      if (own.length > 0) return { type, created: own, candidates: [] };
      const ruleSets = adds.filter((action) => memoryAddType(action) === type).map((action) => declaredRules(action, frames));
      const typed = paths.filter((entry) => entry.type === type);
      const candidates = this.elements
        .filter((element) => element.type === type && !isArchivedStatus(element.status) && !this.owned.has(keyOf(element)))
        .filter((element) => ruleSets.length === 0 || ruleSets.some((rules) => rules.every(([field, value]) => matches(element.frontmatter[field], [value]))))
        .filter((element) => typed.every((entry) => resolveTokens(entry.path, [...frames, { kind: 'element', type, element, pending: false }]).value === element.path))
        .map(refOf)
        .sort(compareRefs);
      return { type, created: [], candidates };
    });
  }

  /**
   * The actions of phase `p`, resolved (`spec-017` §4.1, §4.2; task-216): each token's text with its `{…}`
   * substituted against `frames`, the tokens with no value (reported `W_UNRESOLVED_TOKEN` at
   * `phases[p].actions[k]`), and what it acts on — the targets of §4.2's table, read at `HEAD`. A `{T.<field>}`
   * whose `T` the phase's selection selects and no enclosing scope binds resolves per selected element when
   * the action runs (§4.1), so it is kept as written and is not unresolved.
   */
  private actionsOf(
    instanceId: string,
    startCommit: string,
    workflow: Workflow,
    p: number,
    frames: readonly Frame[],
    exit: PhaseExitState,
    scope: ScopeRef | null,
    created: readonly Element[],
    selected: readonly ElementRef[],
    report: (path: string, resolved: Resolved) => void,
  ): DeducedAction[] {
    const phase = workflow.phases[p]!;
    const selectedTypes = phase.where !== undefined && phase.iterate_over === undefined ? asStrings(phase.where['type']) : [];
    const last = frames[frames.length - 1];
    const bound = last?.kind === 'element' ? last.element : null;
    const sorted = (elements: readonly ElementRef[]): ElementRef[] => [...elements].sort(compareRefs);
    let addedType: string | null = null;
    return (phase.actions ?? []).map((token, a): DeducedAction => {
      const resolved = resolveTokens(token, frames);
      const unresolved = resolved.unresolved.filter(
        ({ token: name, reason }) => !(reason === 'no element in scope' && selectedTypes.includes(name.slice(1, -1).split('.')[0]!)),
      );
      report(`phases[${p}].actions[${a}]`, { ...resolved, unresolved });
      // Each token with a value substituted; a pending or unresolved one (no value) kept as written.
      const text = token.replace(TOKEN_RE, (whole) => resolveTokens(whole, frames).value ?? whole);
      // The bound element's state before this action: the static state (§4.4) once an earlier action of the phase
      // moved it; until then its status at `HEAD`, since the static start of an instance is its type's first state.
      // `actionStates` holds one entry per action (`workflow-exit-state.ts`).
      const statics = exit.actionStates;
      const boundFrom = bound !== null && statics[a] === statics[0] ? bound.status : (statics[a] as string | null);
      const base = { token, text, unresolved: unresolved.map((entry) => entry.token), boundFrom };
      const target = this.actionTarget(instanceId, startCommit, workflow, p, frames, exit, scope, created, selected, token, boundFrom, addedType);
      if (tokenName(token) === 'memory.add') addedType = memoryAddType(token);
      const addArguments = tokenName(token) === 'memory.add' ? { addArguments: memoryAddArguments(token, (raw) => printableValue(raw, frames)) } : {};
      return { ...base, ...target, ...addArguments, targets: sorted(target.targets) };
    });
  }

  /**
   * What one action of phase `p` acts on (`spec-017` §4.2's table): `created` after (or at) a `memory.add` of
   * the phase, else the phase's selection, else the bound element, for the untyped verbs; for `<T>.set_state`
   * the bound element of `T`, else the elements of `T` an earlier step of the pass created (`run`), else the
   * selection of `T`; for `<T>.sync_state(for_each: <S>.<field>)` the elements of `T` that field of the
   * nearest `S` names; otherwise nothing.
   */
  private actionTarget(
    instanceId: string,
    startCommit: string,
    workflow: Workflow,
    p: number,
    frames: readonly Frame[],
    exit: PhaseExitState,
    scope: ScopeRef | null,
    created: readonly Element[],
    selected: readonly ElementRef[],
    token: string,
    boundFrom: string | null,
    addedType: string | null,
  ): Pick<DeducedAction, 'target' | 'targetType' | 'targets' | 'source'> {
    const phase = workflow.phases[p]!;
    const name = tokenName(token);
    const last = frames[frames.length - 1];
    const frame = last?.kind === 'element' ? last : undefined;
    const boundRefs = frame?.element ? [refOf(frame.element)] : [];
    const ofType = (elements: readonly Element[], type: string | null): ElementRef[] => elements.filter((element) => element.type === type).map(refOf);
    const none = { target: 'none' as const, targetType: null, targets: [] };
    if (name === 'memory.add') {
      const type = memoryAddType(token);
      return { target: 'created', targetType: type, targets: ofType(created, type) };
    }
    if (UNTYPED_TARGET_VERBS.includes(name)) {
      if (addedType !== null) return { target: 'created', targetType: addedType, targets: ofType(created, addedType) };
      if (phase.where !== undefined && phase.iterate_over === undefined) return { target: 'selection', targetType: null, targets: selected };
      return frame === undefined ? none : { target: 'bound', targetType: frame.type, targets: boundRefs };
    }
    const typed = typedStateType(token);
    if (typed === null) return none;
    if (name.endsWith('.set_state')) {
      if (frame?.type === typed) return { target: 'bound', targetType: typed, targets: boundRefs };
      if (exit.run.some((element) => element.type === typed)) {
        // The elements of `T` an earlier step of the same pass created (§4.2): the earlier phases' keys on this scope.
        const suffix = scope === null ? '' : `@${scopeKey(scope)}`;
        const earlier = workflow.phases.slice(0, p).flatMap(({ name: earlierName }) => {
          const stepName = `${workflow.name}.${earlierName}`;
          return frame?.selfBound ? [stepName + suffix, stepName] : [stepName + suffix];
        });
        return { target: 'run', targetType: typed, targets: ofType(this.createdBy(instanceId, startCommit, earlier), typed) };
      }
      const selection = phase.where !== undefined && phase.iterate_over === undefined && asStrings(phase.where['type']).includes(typed);
      return { target: selection ? 'selection' : 'none', targetType: typed, targets: selection ? selected.filter((element) => element.type === typed) : [] };
    }
    // `<T>.sync_state(for_each: <S>.<field>)`: the elements of `T` the field of the nearest `S` names (§4.2).
    const named = /for_each\s*:\s*["']?([a-z][a-z0-9-]*)\.([A-Za-z0-9_-]+)/.exec(token);
    if (named === null) return { target: 'run', targetType: typed, targets: [] };
    const sourceType = named[1]!;
    const sourceFrame = [...frames].reverse().find((candidate): candidate is ElementFrame => candidate.kind === 'element' && candidate.type === sourceType);
    const source = sourceFrame?.element ?? null;
    const ids = asStrings(source?.frontmatter[named[2]!]);
    const targets = ids.map((id) => this.find(typed, id)).filter((element): element is Element => element !== null);
    const state = sourceFrame === frame ? boundFrom : (source?.status ?? null);
    const peers = targets.map((target) => ({
      id: target.id,
      sources: this.elements
        .filter((other) => other.type === sourceType && other.id !== source?.id && !isArchivedStatus(other.status) && asStrings(other.frontmatter[named[2]!]).includes(target.id))
        .map(refOf)
        .sort(compareRefs),
    }));
    return { target: 'run', targetType: typed, targets: targets.map(refOf), source: { type: sourceType, state, peers } };
  }

  /**
   * The created elements short of the state the phase leaves them in or of a committed `{ type, path }` entry
   * (`spec-017` §6.1), by the rule of {@link Deducer.createdReachTargets}: an undetermined state is never reached.
   */
  private pendingCreated(exit: PhaseExitState, created: readonly Element[], missingPaths: ReadonlyMap<string, readonly string[]>): PendingCreated[] {
    return created.flatMap((element): PendingCreated[] => {
      const added = exit.created.find((entry) => entry.type === element.type);
      const reaches = added?.state ?? null;
      const short = added !== undefined && (reaches === null || !atOrAfter(resolveStateMachine(this.snapshot.memoryYaml!, element.type), element.status, reaches));
      const paths = missingPaths.get(keyOf(element)) ?? [];
      return short || paths.length > 0 ? [{ element: refOf(element), reaches, missingPaths: paths }] : [];
    });
  }

  /**
   * Whether, for each type the phase adds (`exit.created`, its first `memory.add` of that type), the step
   * created an element of it and each such element is at or after the state the phase leaves it in (§4.3,
   * §4.4). An undetermined target state is never reached.
   */
  private createdReachTargets(exit: PhaseExitState, created: readonly Element[]): boolean {
    const targets = new Map<string, string | null>();
    for (const added of exit.created) if (!targets.has(added.type)) targets.set(added.type, added.state);
    for (const [type, target] of targets) {
      const owned = created.filter((element) => element.type === type);
      if (owned.length === 0 || target === null) return false;
      const machine = resolveStateMachine(this.snapshot.memoryYaml!, type);
      if (!owned.every((element) => atOrAfter(machine, element.status, target))) return false;
    }
    return true;
  }

  /**
   * The record of step `stepName` on `scope` the instance's walk holds (§4.8 records) — its `WingFoil-Element` or
   * `WingFoil-Item` — newer than every re-entry that reaches the step (a descendant of each): the newest such record's
   * commit, or `null` when there is none. A self-bound scope also accepts a record with no element, written before the
   * element existed. With `refused` given (the step's phase declares `approval:`), a record whose `approvalProblem` is a
   * message does not count and is pushed to `refused`; one with no `approvalProblem` counts.
   */
  private hasRecord(
    instanceId: string,
    startCommit: string,
    stepName: string,
    scope: ScopeRef | null,
    selfBound: boolean,
    reentries: readonly WalkPosition[],
    refused: PhaseRecord[] | null = null,
  ): string | null {
    const element = scope !== null && 'element' in scope ? scopeKey(scope) : null;
    const item = scope !== null && 'item' in scope ? scopeKey(scope) : null;
    // On a phase that declares `approval:` (`refused` given) a record counts only with an `Approver:` line the
    // authority rule accepts (`spec-017` §4.8, `bug-559`); the ones skipped are returned for the warning.
    const found = this.history(startCommit).records.find((record) => {
      if (
        record.phase !== stepName ||
        record.instance !== instanceId ||
        !(record.element === element || (selfBound && record.element === null)) ||
        record.item !== item ||
        !this.newerThan(record.commit, reentries)
      ) {
        return false;
      }
      if (refused !== null && record.approvalProblem !== undefined && record.approvalProblem !== null) {
        refused.push(record);
        return false;
      }
      return true;
    });
    return found?.commit ?? null;
  }

  /** The frames an instance of `workflow` starts with, its bound element and its context (§3.4, §3.5). */
  bind(workflow: Workflow, plan: Element, startCommit: string): { frames: Frame[]; start: ExitStart; element: Element | null; context: ElementRef | null } {
    const id = scalarText(plan.frontmatter['element']);
    if (workflow.element !== undefined) {
      const element = id === null ? null : this.find(workflow.element, id);
      // `spec-017` §4.4 (`bug-335`): the type's first state, the element's status at the start commit, or the earliest
      // state from which every phase is determined — the first that determines them all.
      const atStart = this.snapshot.startStatuses?.get(plan.path) ?? (startCommit === '' ? (element?.status ?? null) : null); // a preview reads HEAD
      const state = boundStartState(workflow, this.snapshot.memoryYaml!, workflow.element, atStart, this.byName) ?? this.firstState(workflow.element);
      return {
        frames: [{ kind: 'element', type: workflow.element, element, pending: false }],
        start: { boundType: workflow.element, state, instance: true },
        element,
        context: null,
      };
    }
    const contextElement = id === null ? null : this.findAny(id);
    const context = contextElement === null ? null : refOf(contextElement);
    const creating = creatingPhaseIndex(workflow);
    // The creating phase is the one holding the first `memory.add`, so it has actions; a `memory.add` with
    // no `type:` names no type, and the instance then has no frame.
    const type = creating === -1 ? null : (workflow.phases[creating]!.actions!.map(memoryAddType).find((t): t is string => t !== null) ?? null);
    const start: ExitStart = { boundType: null, state: null, instance: true };
    if (type === null) return { frames: [], start, element: null, context };
    // Self-creating (§3.4): bound to the element of `type` its creating step created with the oldest add
    // commit (ties by ascending id); until then unbound, its tokens pending.
    const step = `${workflow.name}.${workflow.phases[creating]!.name}`;
    const bound =
      this.history(startCommit)
        .links.filter((link) => link.instance === plan.id && link.step === step && link.type === type)
        .sort((a, b) => b.position - a.position || compareText(a.id, b.id))
        .map((link) => this.find(link.type, link.id))
        .find((element): element is Element => element !== null) ?? null;
    if (bound === null) return { frames: [{ kind: 'element', type, element: null, pending: true }], start, element: null, context };
    return { frames: [{ kind: 'element', type, element: bound, pending: false, selfBound: true }], start, element: bound, context };
  }
}

/**
 * A phase's tree node (`spec-017` §8 `PhaseNode`, task-383): its progress entry's name, state and `vacuous`, then, for
 * an evaluated phase, its content — a leaf's step and evidence, an include's sub, an iteration's counts (those the
 * progress entry reports) and entries. A pending or skipped phase carries nothing more.
 */
function nodeOf(entry: PhaseProgress, evaluation: PhaseEval | undefined): PhaseNode {
  const base: PhaseNode = { phase: entry.phase, state: entry.state, ...(entry.vacuous === true ? { vacuous: true } : {}) };
  const content = evaluation?.node;
  if (content === undefined) return base;
  if (content.entries !== undefined) {
    // An evaluated `iterate_over` reports its counts (`progress` is given them for every such phase).
    return { ...base, iterations: { counts: entry.iterations!, entries: content.entries } };
  }
  if (content.sub !== undefined) return { ...base, sub: content.sub };
  return { ...base, step: content.step!, evidence: content.evidence! };
}

/** A phase's progress entry, with `vacuous` and `iterations` only where they apply. */
function progress(phase: string, state: PhaseProgress['state'], vacuous: boolean, iterations: IterationCounts | undefined): PhaseProgress {
  return { phase, state, ...(vacuous ? { vacuous: true } : {}), ...(iterations !== undefined ? { iterations } : {}) };
}

// --- The deduction -----------------------------------------------------------------------------------

/**
 * Deduce every open workflow instance at the snapshot's commit (`spec-017` §3–§4): its bound element,
 * its top-level phase progress and its frontier, plus the ordered diagnostics of §1.3 — the registry's,
 * then `W_UNCOMMITTED_INPUTS`, then `W_MEMORY_*` by path, then `W_INSTANCE_WORKFLOW_UNKNOWN` in the
 * start order of the open plans it names (ties by id), then the step-attached `W_UNRESOLVED_TOKEN` and
 * `W_APPROVAL_RECORD_REFUSED` in frontier order. An instance is an open plan (`parent` empty) whose workflow is loaded and startable and
 * whose start is not `after-marker` (§3.2, task-345). Never throws on a Memory document it cannot use: it
 * leaves the document out and reports it (§1.4). Under `options.tree` each instance also carries its run as a tree
 * ({@link InstanceDeduction.tree}, `spec-017` §7.13, task-383), built in the same evaluation; without it the answer is
 * the same value, byte for byte, it always was (D4).
 */
export function deduceWorkflowState(snapshot: DeductionSnapshot, options: DeduceOptions = {}): Deduction {
  const { elements, diagnostics: memoryDiagnostics } = readElements(snapshot);
  const plans = elements.filter((element) => element.type === PLAN_TYPE);

  const openPlans = plans
    .filter((plan) => OPEN_PLAN_STATUSES.includes(plan.status) && scalarText(plan.frontmatter['parent']) === null)
    .map((plan) => {
      const start = snapshot.starts.get(plan.path);
      // task-397 (bug-424): the plan's workflow after the workflow-form rekeys of its walk; the document is not edited.
      const workflowName = rekeyedWorkflow(start === undefined ? [] : (snapshot.history.get(start.commit)?.rekeys ?? []), plan.id, scalarText(plan.frontmatter['workflow']) ?? '');
      // task-396: an instance reads its configuration's workflows, or `HEAD`'s when that configuration does not declare its workflow.
      const configured = snapshot.configurations?.get(plan.path);
      const own = configured?.workflows.find((candidate) => candidate.name === workflowName);
      const configuration = own === undefined ? undefined : configured;
      const workflow = own ?? snapshot.workflows.find((candidate) => candidate.name === workflowName);
      return { plan, workflowName, workflow, configuration, start, position: start?.position ?? Number.MAX_SAFE_INTEGER };
    })
    .sort((a, b) => a.position - b.position || compareText(a.plan.id, b.plan.id));
  // §2, D3 (a): every open plan naming a workflow the registry does not load, marked or not, is reported; none is an instance.
  const unknownDiagnostics: Diagnostic[] = openPlans
    .filter(({ workflow }) => workflow === undefined)
    .map(({ plan, workflowName }) => ({
      code: W_INSTANCE_WORKFLOW_UNKNOWN,
      severity: 'warning',
      file: plan.path,
      path: 'workflow',
      message: `open plan ${plan.id} names workflow '${workflowName}', which the registry does not load`,
    }));
  const open = openPlans.flatMap(({ plan, workflowName, workflow, configuration, start }) =>
    workflow !== undefined && workflowFacts(workflow).startable && start?.marker !== 'after-marker' ? [{ plan, workflowName, workflow, configuration, start }] : [],
  );
  const configurationOf = new Map(open.flatMap(({ plan, configuration }) => (configuration === undefined ? [] : [[plan.id, configuration.workflows] as const])));

  // Provenance (§4.8, P4.21): rekeys, orphans and one owner per element, over every walk at once.
  const provenance = resolveProvenance(
    snapshot,
    open.flatMap(({ plan, start }) => (start === undefined ? [] : [{ id: plan.id, startCommit: start.commit }])),
    configurationOf,
  );
  const owned = new Set([...provenance.owners.keys(), ...provenance.conflicts.map((conflict) => keyOf(conflict.element))]);
  const trees = options.tree === true;
  const conflicted = new Set(provenance.conflicts.map((conflict) => keyOf(conflict.element)));
  const headDeducer = new Deducer(snapshot, elements, provenance.history, owned, conflicted, trees);
  const deducers = new Map<string, Deducer>();
  const deducerOf = (configuration: InstanceConfiguration | undefined): Deducer => {
    if (configuration === undefined) return headDeducer;
    if (!deducers.has(configuration.commit)) deducers.set(configuration.commit, new Deducer(snapshot, elements, provenance.history, owned, conflicted, trees, configuration));
    return deducers.get(configuration.commit)!;
  };
  const provenanceDiagnostics = provenanceDiagnosticsOf(provenance, open, plans);

  const stepDiagnostics: Diagnostic[] = [];
  const instances = open.map(({ plan, workflowName, workflow, configuration, start }, index): InstanceDeduction => {
    const startCommit = start?.commit ?? '';
    const deducer = deducerOf(configuration);
    const base = {
      ...(configuration === undefined ? {} : { configuration: configuration.commit }),
      id: plan.id,
      workflow: workflowName,
      created: deducer.createdBy(plan.id, startCommit, null).map(refOf),
      planStatus: plan.status as 'draft' | 'active',
      startCommit,
      active: index === 0,
      abandoned: false,
    };
    const bound = deducer.bind(workflow, plan, startCommit);
    const element = bound.element === null ? null : refOf(bound.element);
    // An archived bound element abandons the instance: nothing is deduced for it (§4.11).
    if (bound.element !== null && isArchivedStatus(bound.element.status)) {
      const abandoned = { instance: { ...base, element, context: bound.context, abandoned: true }, complete: false, phases: [], frontier: [], late: [] };
      // The bound element is set here: only a bound element abandons an instance.
      return trees ? { ...abandoned, tree: { workflow: workflowName, scope: { element: element! }, phases: [] } } : abandoned;
    }
    const result = deducer.run(plan.id, startCommit, workflow, bound.frames, bound.start, []);
    stepDiagnostics.push(...result.diagnostics);
    const late = new Map(result.late.map((ref) => [`${ref.type}:${ref.id}`, ref] as const));
    return {
      instance: { ...base, element, context: bound.context },
      complete: result.complete,
      phases: result.phases,
      frontier: result.frontier,
      late: [...late.values()].sort(compareRefs),
      ...(result.tree === undefined ? {} : { tree: result.tree }),
    };
  });

  const uncommitted: Diagnostic[] = snapshot.dirty.map(uncommittedInputDiagnostic);
  // The transitory pre-marker rule made visible (§3.2, bug-515): the instances whose start carries no marker.
  const preMarker = open.filter(({ start }) => start?.marker !== 'marked').map(({ plan }) => ({ instance: plan.id, file: plan.path }));

  // The elements waiting at a gate (§5.1): `status` lists those no pending approval carries. Every element's type is
  // declared in `memory.yaml` (`readElements` leaves the others out), so the machine resolves. A gate that is also a
  // `waiting` state is left out: its forward edge is verb-less, so no approver acts on it — a workflow action advances
  // it (dl-123; `memory approve` refuses it).
  const holders = scopeHolders(instances, elements);
  const gated = elements
    .filter((element) => {
      const machine = resolveStateMachine(snapshot.memoryYaml!, element.type);
      return Object.prototype.hasOwnProperty.call(machine.gates ?? {}, element.status) && !(machine.waiting ?? []).includes(element.status);
    })
    .map((element): GatedElement => {
      const heldBy = holderOf(element, holders);
      return heldBy === null ? refOf(element) : { ...refOf(element), heldBy };
    })
    .sort(compareRefs);

  return {
    baseline: { rev: 'HEAD', commit: snapshot.commit },
    active: instances[0]?.instance.id ?? null,
    instances,
    diagnostics: [...snapshot.registryDiagnostics, ...uncommitted, ...memoryDiagnostics, ...unknownDiagnostics, ...(snapshot.configurationDiagnostics ?? []), ...provenanceDiagnostics, ...stepDiagnostics],
    gated,
    ...(preMarker.length === 0 ? {} : { preMarker }),
  };
}

/** An element scoping a frontier step of an open instance, as {@link holderOf} matches it. */
interface ScopeHolder {
  readonly instance: string;
  readonly element: ElementRef;
  /** The scoping element's own `version` field, or `null` when it has none. */
  readonly version: string | null;
}

/**
 * Every element scoping an entry of the trail of a frontier step of an open instance (`spec-017` §5.1, `bug-487`), in
 * instance order (§3.3), then frontier order, then trail order — duplicates kept, the first one wins in
 * {@link holderOf}. A collection entry scopes no element and holds nothing.
 */
function scopeHolders(instances: readonly InstanceDeduction[], elements: readonly Element[]): ScopeHolder[] {
  const byKey = new Map(elements.map((element) => [keyOf(element), element] as const));
  return instances.flatMap((entry) =>
    entry.frontier.flatMap((step) =>
      step.trail.flatMap((link): ScopeHolder[] => {
        if (link.scope === null || !('element' in link.scope)) return [];
        const { type, id, status } = link.scope.element;
        const version = byKey.get(keyOf({ type, id }))?.frontmatter['version'];
        return [{ instance: entry.instance.id, element: { type, id, status }, version: scalarText(version) }];
      }),
    ),
  );
}

/**
 * The first holder of `element` (`spec-017` §5.1): one whose element IS `element` (it scopes a frontier step itself,
 * held whatever its fields), or whose element's type names a frontmatter field of `element` whose value is that
 * element's id or its `version`; `null` when none does. Both tests run per holder, so the holders' order decides.
 */
function holderOf(element: Element, holders: readonly ScopeHolder[]): GatedElement['heldBy'] | null {
  const self = keyOf(element);
  for (const holder of holders) {
    if (keyOf(holder.element) === self) return { instance: holder.instance, element: holder.element };
    const value = scalarText(element.frontmatter[holder.element.type]);
    if (value !== null && (value === holder.element.id || value === holder.version)) return { instance: holder.instance, element: holder.element };
  }
  return null;
}

/**
 * The provenance diagnostics (`spec-017` §2, §4.8; design D3 (a), D4): one `W_PROVENANCE_ORPHAN` per orphan of an
 * open instance — every instance's workflow is loaded; a plan naming an unknown one is no instance and is reported
 * by `W_INSTANCE_WORKFLOW_UNKNOWN` (task-345) — then one `W_PROVENANCE_CONFLICT` per conflict, in the orders
 * {@link resolveProvenance} gives. `file` is the instance's plan (for a conflict, the first claim's instance; empty
 * when no plan of that id is at `HEAD`).
 */
function provenanceDiagnosticsOf(provenance: ReturnType<typeof resolveProvenance>, open: readonly { readonly plan: Element }[], plans: readonly Element[]): Diagnostic[] {
  const planPath = (id: string): string => (open.find(({ plan }) => plan.id === id)?.plan ?? plans.find((plan) => plan.id === id))?.path ?? '';
  const reported = new Set(open.map(({ plan }) => plan.id));
  const orphans = provenance.orphans
    .filter((orphan) => reported.has(orphan.instance))
    .map(
      (orphan): Diagnostic => ({
        code: W_PROVENANCE_ORPHAN,
        severity: 'warning',
        file: planPath(orphan.instance),
        path: orphan.commit,
        message:
          `${orphan.kind} ${orphan.commit} of ${orphan.instance} names ${orphan.key}, which the registry does not declare: it is evidence of nothing` +
          (orphan.element === null ? '' : ` and owns nothing (${orphan.element.type}:${orphan.element.id})`),
      }),
    );
  const conflicts = provenance.conflicts.map(
    (conflict): Diagnostic => ({
      code: W_PROVENANCE_CONFLICT,
      severity: 'warning',
      file: planPath(conflict.claims[0]!.instance),
      path: `${conflict.element.type}:${conflict.element.id}`,
      message: `${conflict.element.type}:${conflict.element.id} is claimed on unrelated branches by ${conflict.claims
        .map((claim) => `${claim.instance} ${claim.step} (${claim.commit})`)
        .join(', ')}: it counts as created by neither`,
    }),
  );
  return [...orphans, ...conflicts];
}

/**
 * The open instance `ref` names (`spec-017` §3.3): a workflow name selects its most recently started
 * open instance, an instance id that instance; no `ref` selects the active instance. `null` when none.
 */
export function resolveInstanceRef(deduction: Deduction, ref?: string): InstanceDeduction | null {
  if (ref === undefined) return deduction.instances[0] ?? null;
  return deduction.instances.find((entry) => entry.instance.workflow === ref) ?? deduction.instances.find((entry) => entry.instance.id === ref) ?? null;
}
