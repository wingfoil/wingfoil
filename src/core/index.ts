/**
 * `core` module — shared domain logic; single behavior behind both the CLI and MCP surfaces
 * (REQ-SYS-05). Exposes one loader per Project pillar (task-004-decoupled-pillars, REQ-SYS-02):
 * `loadMemoryYaml`, `loadDnaYaml`, `loadWorkflowsYaml`, `loadDirectives` — each independently reads
 * and validates only its own pillar's artifact(s), so editing one pillar's config never requires
 * touching another's loader.
 *
 * task-006-dual-interface-shared-core adds the `CoreModule` registry (spec-006-core-domain-api):
 * `CORE_MODULES` below is the single array `src/cli` and `src/mcp` both derive their surfaces
 * from. It is intentionally small today — see the SCOPE note on `CORE_MODULES` — the full
 * memory/dna/directives/workflow domain-operation tables in spec-006 §3 (`memoryAdd`, `dnaSet`,
 * `directiveCreate`, ...) are feature work for task-018..030, not this task.
 */
import { join, relative, sep } from 'path';

import { dump } from 'js-yaml';

import { type Diagnostic, diagnosticWarning, E_INVALID_DNA_YAML_SCHEMA, E_INVALID_FORMAT, formatDiagnostic, generateId, isNewerFormatError, parseYaml, patternTokens, reportWarning, toValidationError, ValidationError } from '../validation';
import { DnaYaml, Paths } from '../dna/schema';
import { applyDnaEditInText } from '../dna/edit';
import { applyDnaMutation, type DnaMutationRequest, type DnaMutationVerb } from '../dna/mutate';
import {
  DNA_ENTRY_OPTION_PREFIX,
  dnaEntryFieldOfOption,
  dnaEntryOptionName,
  dnaEntryOptionNames,
  readDnaPath,
  resolveDnaPath,
} from '../dna/path';
import { DNA_KEY_ALIASES, splitDnaPath } from '../dna/set';
import {
  INVALID_DIRECTIVE_NAME_MESSAGE,
  isValidDirectiveName,
  renderCustomDirective,
} from '../directives/create';
import { parseDirectiveIds, withAssignedDirectives } from '../directives/roles-edit';
import { commitFailureSummary, documentExists, pathPorcelainStatus, readBuildIdentity, readDocument, readPathAtRev, resolveRealPathInRoot, storesAsBlob, StorageError, withoutRoot, writeAndCommit, writeDocument } from '../storage';
// Not re-exported by the `../storage` barrel, imported directly per that module's own convention
// (same as `src/memory/entry.ts`): `memory add` needs the CONFINED target path before it writes, to
// run task-092's absence guard on it.
import { resolveConfinedMemoryPath } from '../storage/memory-path';
import { targetIsSymlink } from '../storage/confinement';
import { E_PATH_ESCAPES_ROOT, E_PATH_OUTSIDE_TYPE_FOLDER, E_TARGET_IS_SYMLINK } from '../storage/errors';
import {
  expandFieldTokens,
  findMemoryDocumentById,
  ambiguousReferenceError,
  firstLineOf,
  formatMemoryCommitMessage,
  loadMemoryDocuments,
  memoryLeftOutDiagnostic,
  memoryUnreadableDiagnostic,
  hasNumericToken,
  isArchivedStatus,
  nextSequenceNumber,
  parseSetOptions,
  parseTags,
  readAuthorDate,
  reconstructMemoryTransitions,
  renderAddDocument,
  resolveElementReference,
  REJECTION_REASON_FIELD,
  renderRejectDocument,
  describeSubmitContent,
  LINE_ENDINGS_ITEM,
  renderSubmitDocument,
  withLineEndingsOf,
  searchMemoryDocuments,
  setFrontmatterField,
  loadMemoryDocumentsAtRev,
  MAX_NAME_BYTES,
  overlongName,
  unknownSetNames,
  validateSearchQuery,
  writeMemoryEntry,
  writtenFields,
} from '../memory';

import {
  type DirectiveInventory,
  DIRECTIVES_DIR_PATH,
  DNA_YAML_PATH,
  type HeadDirectiveInventory,
  loadDirectiveInventory,
  loadDirectiveInventoryAtHead,
  loadDnaYaml,
  loadMemoryYaml,
} from './loaders';
import { coreErrorOf } from './loader-error';
import { compactListResult, workflowListAtHead, workflowShowAtHead, type CompactListResult, type ListResult, type ShowResult } from './workflow-list-show';
import { renderNextConsole, workflowNextAtHead, type NextResult } from './workflow-next';
import {
  renderEndConsole,
  renderStartConsole,
  workflowEnd,
  workflowStart,
  type EndResult,
  type StartResult,
  type WorkflowEndParams,
  type WorkflowStartParams,
} from './workflow-start-end';
import { renderFinalizeConsole, workflowFinalizeAtHead, type FinalizeResult } from './workflow-finalize';
import { renderAdoptConsole, workflowAdoptAtHead, type AdoptPlanResult, type AdoptResult } from './workflow-adopt';
import { renderRekeyConsole, workflowRekeyAtHead, type RekeyResult } from './workflow-rekey';
import { renderStatusConsole, workflowStatusAtHead, type StatusConsoleCall, type StatusResult } from './workflow-status';
import { renderTreeConsole, workflowTreeAtHead, type TreeResult } from './workflow-tree';
import {
  renderCreateConsole,
  renderRemoveConsole,
  workflowCreate,
  workflowRemove,
  type CreateResult,
  type RemoveResult,
  type WorkflowCreateParams,
  type WorkflowRemoveParams,
} from './workflow-create-remove';
import {
  compactDirectiveListing,
  loadDirectiveListing,
  loadDirectiveShow,
  type CompactDirectiveListing,
  type DirectiveListing,
  type DirectiveShowRecord,
} from './directives-list';
import { selectDirectivesById } from './context';
import { checkAssignable, checkUnreferenced, updateRoleAssignments } from './directive-assign';
import type { MemoryYaml } from '../memory/schema';
import { requireGitIdentity } from './git-identity';
import { requireTeamMembership } from './team-membership';
import { resolveOperationAgentContext } from './agent-context';
import { requireInitializedProject } from './init';
import { requireCustomAsset } from './builtin-asset';
import { requireConfinedTarget, requireConfinedWriteTarget, requireStateTarget } from './confinement';
import { APPROVER_ROLE, requireApprovalAuthority } from './approval-authority';
import { optionalReason, requireReason } from './require-reason';
import { beginMemoryTransition, checkMemoryTransition, commitMemoryTransition, commitMemoryTransitionOutcome, requireWipSlot, type PreparedMemoryTransition } from './memory-transition';
import { checkMemorySubmit } from './memory-submit-check';
import { memoryValidateFn } from './memory-validate';
import { prepareSupersede, supersedeReason } from './memory-supersede';
import { scanDocumentForSecrets } from './memory-secret-scan';
import { amendReservedFields, requireAmendableEdit, requireAmendableType, requireReadableScaffold, requireRequiredFieldsKept } from './memory-amend';
import { resolveAddType } from './memory-add-type';
import { addLinkTrailers, resolveAddLink, type AddLink } from './memory-add-link';
import { committedScopeError, requireAbsentTarget, requireUnmodifiedTarget } from './write-guard';
import { AGENT_EXECUTE_LOG_OPTION, agentExecuteFn, renderAgentExecuteStderr } from './agent-execute';
import { agentListFn, renderAgentListConsole } from './agent-list';
import { agentShowFn, renderAgentShowConsole } from './agent-show';
import { memoryShowFn } from './memory-show';
import { memoryTypesFn } from './memory-types';
import { slugForId } from './bounded-slug';
import { UsageError } from './usage-error';
import { buildCapabilitiesDocument, renderCapabilitiesConsole, type CapabilitiesDocument } from './capabilities';
import {
  type CheckFinding,
  governanceCheck,
  renderVerifyConsole,
  unverifiedFindings,
  VERIFY_WHOLE_HISTORY,
  verifyFindingsMessage,
  type GovernanceReport,
} from './governance-check';
import { resolveRevision, RevisionError } from './revision';
import type { CoreFlag, CoreFn, CoreModule, CoreOption } from './registry';
import { raiseVersionOrRefuse } from './config-version-raise';
import { missingOperandReason } from './registry';
import { coreErr, coreFailed, coreOk } from './types';
import type { CoreResult } from './types';

/** This module's `dna.yaml` name (`core`) — the stable identifier surfaces and tests key it by. */
export const MODULE_NAME = 'core' as const;

export {
  // A missing working-tree configuration file, named repository-relative (task-179, `bug-245`).
  ConfigFileMissingError,
  // One that exists but cannot be read, named the same way (task-309, `bug-251`).
  ConfigFileUnreadableError,
  DIRECTIVES_DIR_PATH,
  DNA_YAML_PATH,
  MEMORY_YAML_PATH,
  ROLES_YAML_PATH,
  loadDirectives,
  // The committed-baseline readers `dl-080` (B) makes the rule for any read that gates an operation.
  // task-090 kept `loadDnaYamlAtHead` private while that rule was undecided; it is decided now, and a
  // facility the ruling tells the next implementer to use has to be reachable (task-091, D3).
  loadDirectivesAtHead,
  // The same readers at any commit (task-137, `spec-012` §2 `stateRef`); each `…AtHead` is its
  // `…AtRev` at `'HEAD'`.
  loadDirectivesAtRev,
  loadDnaYaml,
  loadDnaYamlAtHead,
  loadDnaYamlAtRev,
  loadMemoryYaml,
  loadMemoryYamlAtHead,
  loadMemoryYamlAtRev,
  loadRolesYaml,
  loadRolesYamlAtHead,
  loadRolesYamlAtRev,
  loadWorkflowsYaml,
  loadWorkflowsYamlAtRev,
} from './loaders';
export { escapeControls } from './console-text';
export { isWellFormedRevision, resolveRevision, RevisionError } from './revision';
// task-194: the workflow registry with spec-003's core checks, and the exit-state computation
// (spec-017 §4.4) task-198's deduction reuses.
export { loadWorkflowRegistry, loadWorkflowRegistryAtHead, loadWorkflowRegistryAtRev } from './workflow-registry';
// task-204: `workflow list` / `workflow show` at `HEAD` (`spec-017` §7.5–§7.6, §8).
// The functions stay module-internal until a consumer needs them (task-216's `next` may import
// `declaredEvidenceKinds`); the operations are `CORE_MODULES`' `workflowList` / `workflowShow`.
export type { CheckTokenView, ListEntry, ListResult, PhaseView, ShowInputs, ShowResult, TokenView, WorkflowView } from './workflow-list-show';
// task-216: `workflow next` at `HEAD` (`spec-017` §6, §7.3, §8 `Step` / `NextResult`); the operation is
// `CORE_MODULES`' `workflowNext`, and the step builder is what `agent execute --next` (task-235) and `status`
// (task-225) reuse. `workflowNextAtHead` is also what the MCP Resource `wingfoil://workflows/-/next` serves (task-239).
export { buildStep, nextWorkflow, renderNextConsole, selectWorkflowInstance, workflowNextAtHead } from './workflow-next';
// task-226: `workflow finalize` (`spec-017` §7.9, §8 `FinalizeResult`); the operation is `CORE_MODULES`'
// `workflowFinalize`.
export { NO_ACTIVE_WORKFLOW_TO_FINALIZE, phaseRecordTrailers, renderFinalizeConsole, workflowFinalizeAtHead } from './workflow-finalize';
export type { FinalizeRequest, FinalizeResult } from './workflow-finalize';
// task-294: `workflow adopt` (`spec-017` §7.11, §8 `AdoptResult` / `AdoptPlanResult`); the operation is `CORE_MODULES`'
// `workflowAdopt`. The provenance-record writer is shared with `workflow rekey` (task-295, plan ruling W1-3).
export { BULK_ADOPT_UNAUTHORIZED, renderAdoptConsole, workflowAdoptAtHead } from './workflow-adopt';
export type { AdoptPlanResult, AdoptRequest, AdoptResult, Adoption } from './workflow-adopt';
export { adoptionSubject, adoptionTrailers, provenanceMessage, rekeySubject, rekeyTrailers, writeProvenanceRecord } from './provenance-record';
export type { ProvenanceRecord } from './provenance-record';
// task-295: `workflow rekey` (`spec-017` §7.12, §8 `RekeyResult`); the operation is `CORE_MODULES`' `workflowRekey`. It
// writes through the shared provenance-record writer, with `rekeySubject` / `rekeyTrailers` (above).
export { REKEY_UNAUTHORIZED, renderRekeyConsole, workflowRekeyAtHead } from './workflow-rekey';
export type { RekeyRequest, RekeyResult } from './workflow-rekey';
export { planAdoptions } from '../workflow/adopt';
export type { AdoptionPlan, PlannedStep } from '../workflow/adopt';
export type { ActionView, Awaiting, CadenceView, CheckView, Member, NextInputs, NextOptions, NextResult, Step, StepBinding } from './workflow-next';
// task-217: `CORE_MODULES`' `workflowStart` / `workflowEnd` (`spec-017` §7.1–§7.2) and their values.
export { NO_ACTIVE_WORKFLOW_MESSAGE, NO_PLAN_TYPE_MESSAGE, renderEndConsole, renderStartConsole } from './workflow-start-end';
export type { EndResult, StartResult, StartVerbs, WorkflowEndParams, WorkflowStartParams } from './workflow-start-end';
export { KIND_CONFLICT_MESSAGE, NO_DECLARATION_MESSAGE, renderCreateConsole, renderRemoveConsole, workflowExistsMessage, WORKFLOWS_MANIFEST_PATH } from './workflow-create-remove';
export type { CreateResult, RemoveResult, WorkflowCreateParams, WorkflowRemoveParams } from './workflow-create-remove';
// task-225: `workflow status` at `HEAD` (`spec-017` §5.1–§5.4, §7.4, §8 `StatusResult`); approval detection and
// routing live in the step builder above, so `next` reports them too. The operation is `CORE_MODULES`' `workflowStatus`.
export { approvalDiagnostics, routeApproval, W_APPROVAL_ROLE_WITHOUT_AUTHORITY } from './workflow-next';
// task-362: the capabilities query (`spec-019`); the operation is `CORE_MODULES`' `capabilities` ({@link capabilitiesFn}).
export {
  BOOTSTRAP_COMMANDS,
  buildCapabilitiesDocument,
  CAPABILITIES,
  CAPABILITIES_DOCUMENT_FORMAT,
  renderCapabilitiesConsole,
  RESERVED_CAPABILITY_NAMES,
} from './capabilities';
export type { BuildIdentity, CapabilitiesDocument, CapabilityEntry } from './capabilities';
// task-365: `wingfoil verify`, the governance check of committed history (`spec-020`); the operation is `CORE_MODULES`'
// `verify` ({@link verifyFn}).
export {
  buildGovernanceReport,
  checkApprovalAgentTrailer,
  checkApproverLine,
  checkAuthority,
  checkBody,
  checkBracket,
  checkCarriesContent,
  checkState,
  checkStatusOutsideWf,
  checkSubject,
  checkSubjectId,
  checkSupersedesPair,
  checkTrailerParagraph,
  checkVerbEdge,
  checkWorkflowRecordAuthority,
  createGitHistoryReader,
  GOVERNANCE_CHECKS,
  governanceCheck,
  renderVerifyConsole,
  trailerKeysOutsideFinalParagraph,
  unverifiedFindings,
  VERIFY_WHOLE_HISTORY,
  verifyFindingsMessage,
} from './governance-check';
export type {
  BlobRequest,
  CheckContext,
  CheckFinding,
  CheckOutcome,
  ConfigRead,
  FileChange,
  GitHistoryRange,
  GitHistoryReader,
  GovernanceCheckEntry,
  GovernanceCheckFn,
  GovernanceCheckOptions,
  GovernanceFinding,
  GovernanceReport,
  GovernanceRule,
  HistoryCommit,
  HistoryReader,
  RejectCitation,
  StateUncheckedEntry,
  UnverifiedElement,
  UnverifiedEntry,
} from './governance-check';
export { renderStatusConsole, statusWorkflow, workflowStatusAtHead } from './workflow-status';
export type { PendingApproval, StatusConsoleCall, StatusEntry, StatusResult, UngatedCount, UngatedElement } from './workflow-status';
// task-383: `workflow tree` (`spec-017` §7.13, §8 `TreeResult`); the operation is `CORE_MODULES`' `workflowTree`.
export { ELEMENT_NEEDS_PREVIEW, renderTreeConsole, treePreviewHint, workflowTreeAtHead } from './workflow-tree';
export type { TreeAdoption, TreeRequest, TreeResult, TreeRun } from './workflow-tree';
export { W_WORKFLOW_CHECKS_NOT_RUN, workflowCoreDiagnostics } from './workflow-core-checks';
export type { CheckedRegistry, WorkflowCoreInputs } from './workflow-core-checks';
export { iterationStartState, machineStates, workflowExitStates } from './workflow-exit-state';
export type { ExitStart, HeldGate, InstanceState, PhaseExitState, UndeterminedAction } from './workflow-exit-state';
export { deduceWorkflowStateAtHead, readDeductionSnapshotAtCommit, readDeductionSnapshotAtHead } from './workflow-deduction';
export type { SnapshotAtCommitOptions } from './workflow-deduction';
export {
  deduceWorkflowState,
  NO_ITERATION_NOTE,
  resolveInstanceRef,
  W_INSTANCE_WORKFLOW_UNKNOWN,
  W_MEMORY_INVALID_STATE,
  W_UNCOMMITTED_INPUTS,
  W_UNRESOLVED_TOKEN,
} from '../workflow/deduce';
export type {
  Baseline,
  DeducedStep,
  Deduction,
  DeductionSnapshot,
  ElementRef,
  EvidenceKind,
  Instance,
  InstanceDeduction,
  IterationCounts,
  PhaseProgress,
  PhaseRecord,
  ProducesView,
  ScopeRef,
  StartCommit,
  StepAddition,
  TrailEntry,
} from '../workflow/deduce';
// task-293: element provenance in the deduction (P4.21, `spec-017` §2, §4.8) — the record constants `workflow adopt` /
// `workflow rekey` write (task-294, task-295), the two diagnostics and the resolver of ownership and orphans.
export {
  ADOPT_SUBJECT_PREFIX,
  ADOPTED_TRAILER,
  INSTANCE_TRAILER,
  readAdoption,
  readRekey,
  REKEY_FROM_TRAILER,
  REKEY_SUBJECT_PREFIX,
  REKEY_TO_TRAILER,
  resolveProvenance,
  STEP_TRAILER,
  W_PROVENANCE_CONFLICT,
  W_PROVENANCE_ORPHAN,
} from '../workflow/provenance';
export type { AdoptionRecord, ProvenanceClaim, ProvenanceConflict, ProvenanceOrphan, ProvenanceRef, RekeyRecord, ResolvedProvenance } from '../workflow/provenance';

export { malformedElementRefMessage, parseElementRef } from './element-ref';
export type { DirectiveFile, WorkflowsLoadResult } from './loaders';
export {
  assembleExecutionContext,
  CONTEXT_PAYLOAD_FORMAT,
  resolveRoleDirectives,
  selectDirectivesById,
  serializeExecutionContext,
  validateExecutionContext,
  WrittenScalar,
  WrittenTimestamp,
} from './context';
export {
  buildDirectiveListing,
  loadDirectiveListing,
  GLOBAL_ASSIGNMENT,
  UNASSIGNED_ASSIGNMENT,
} from './directives-list';
export type { DirectiveListEntry, DirectiveListing, DirectivePrecedence, DirectiveShowRecord } from './directives-list';
// task-372 (`dl-200` (a), design D2 (a), D1 (a), D5 (a)): the one Memory document lookup `memory show` and the
// `wingfoil://memory/{type}/{id}` Resource share, and the records `memory show` and `memory types` print.
export { loadMemoryDocument } from './memory-show';
export type { LoadedMemoryDocument, MemoryShowRecord } from './memory-show';
export type { MemoryTypeRecord, MemoryTypesListing, MemoryTypeStatesSource, MemoryTypeSummary } from './memory-types';
// task-372 (W1-R5, design AC 3's rows 6–7): the checks `memory submit` and `memory validate` both call, and the report
// `memory validate` prints.
export { checkMemorySubmit } from './memory-submit-check';
export type { MemorySubmitCheck } from './memory-submit-check';
export type { MemoryValidateFinding, MemoryValidateReport } from './memory-validate';
export type {
  AssembledExecutionContext,
  ContextDirective,
  ContextElementDocument,
  ContextRequest,
  DirectiveSelection,
  DnaSelection,
  ExecutionContext,
  ExecutionContextElement,
  RoleDirectiveResolution,
} from './context';
export * from './types';
export * from './registry';
export * from './exit-code';
export * from './git-identity';
export * from './approval-authority';
export * from './agent-context';
export * from './team-membership';
export * from './require-reason';
export * from './builtin-asset';
export * from './confinement';
export * from './usage-error';
export { DRY_RUN_FLAG, runAsDryRun } from './dry-run';
export type { DryRunPlan } from './dry-run';
export {
  initWingfoilStorage,
  initWingfoilProject,
  requireInitializedProject,
  WINGFOIL_ALREADY_INITIALIZED,
  WINGFOIL_NOT_INITIALIZED,
} from './init';
export type { InitStorageValue, InitProjectValue } from './init';
export {
  DEFAULT_CONTEXT_LIMITS,
  filterRelevantMemoryDocuments,
  NO_RELEVANT_MEMORY_NOTE,
  selectRelevantMemoryDocuments,
} from './relevance';
export type {
  ContextLimits,
  RelevanceElementRef,
  RelevantMemoryDocument,
  RelevantMemoryResult,
  WorkingTreeRelevantMemoryResult,
} from './relevance';
// `prepareMemoryTransition` is deliberately not re-exported: outside `./memory-transition` a transition
// starts at `beginMemoryTransition`, which runs the identity pre-flight first (task-132 review).
export { beginMemoryTransition, commitMemoryTransition, verifyCommittedScope } from './memory-transition';
export type { BegunMemoryTransition } from './memory-transition';
export type { PreparedMemoryTransition } from './memory-transition';
export { resolveAddType } from './memory-add-type';
export type { ResolvedAddType } from './memory-add-type';
export {
  CONFIG_WRITE_CONTRACT,
  committedScopeError,
  requireAbsentTarget,
  requireInspectableTarget,
  requireNoDivergentStage,
  requireUnmodifiedTarget,
  requireUnmodifiedTargets,
  undeclaredCommittedPaths,
  verifyCommittedPaths,
} from './write-guard';
export type { WriteTargetContract } from './write-guard';
export { verifyBuiltinTemplates } from './builtin-integrity';
export type { BuiltinIntegrityFailure, BuiltinTemplateKind, BuiltinTemplateSource } from './builtin-integrity';

/** Params shared by every operation registered today — all of them are a bare pillar-config read. */
export interface RootParams {
  readonly root: string;
}

/**
 * Run a synchronous, throwing pillar loader (task-004's `load*` functions) and map its expected
 * failures onto a `CoreResult` (spec-006 §2): a `ValidationError` from the shared two-pass pipeline
 * becomes `VALIDATION`, a missing file (Node's `ENOENT`) becomes `NOT_FOUND`, a configuration file that
 * exists but cannot be read becomes `IO` (task-309, `bug-251`); anything else
 * propagates as a genuine thrown exception (a programmer bug, not a domain failure — spec-006 §2's
 * "no function throws for *expected* domain failures" implies unexpected ones still may). Every
 * read-only query (`dnaShowFn`, `pathsFn`, `workflowListFn`, …) maps its loader's failures through it,
 * so the mapping is written once. (The `wrapReadOnly` adapter it was factored out of had one caller
 * left, `workflowList`, until task-204 gave that operation a flag and was removed with it.)
 */
function loadOrError<R>(loader: () => R): CoreResult<R> {
  try {
    return coreOk(loader());
  } catch (error) {
    const refusal = coreErrorOf(error);
    if (refusal === null) throw error;
    return coreErr(refusal);
  }
}

export { coreErrorOf };

/**
 * The DNA role set — `dna.yaml` `team.roles[].name`, in declaration order — read once, by `wingfoil
 * mcp`'s pre-flight, for the Prompts channel to serve for the server's whole life (`dl-049` (b),
 * spec-004 §3.1 "derived from DNA at server start", spec-014 §1; task-174).
 *
 * A root with no `.wingfoil/` is refused with the shared not-initialized message
 * ({@link requireInitializedProject}, task-143) before anything is read, so the refusal names no path
 * (`bug-035`); an unreadable or invalid `dna.yaml` is refused as every read-only query refuses it.
 */
export function loadDnaRoleSet(root: string): CoreResult<readonly string[]> {
  return loadConfigOrError(root, () => loadDnaYaml(root).team.roles.map(({ name }) => name));
}

/**
 * {@link loadOrError} for a read that needs the project's configuration: a root with no `.wingfoil/` is
 * refused first with the shared not-initialized message ({@link requireInitializedProject}, task-143),
 * which names no path; otherwise the loader runs and its failures map as `loadOrError` maps them — a
 * missing file as `ConfigFileMissingError`'s repository-relative message (task-179, `bug-198`,
 * `bug-245`), an unreadable one as `ConfigFileUnreadableError`'s (task-309, `bug-251`).
 */
function loadConfigOrError<R>(root: string, loader: () => R): CoreResult<R> {
  const initialized = requireInitializedProject(root);
  if (!initialized.ok) return initialized;
  return loadOrError(loader);
}

/**
 * `wingfoil paths [category]` params (task-028-implement-paths-category) — the same generic seam
 * `dnaShowFn` reads: `positional` is the bare CLI positional (`ParamsContext.positional`,
 * `core/registry.ts` — task-026's single source of truth), interpreted here as the resource-path
 * **category**; `list` is the parsed `--list` flag (`ParamsContext.flags.list`, spread into params by
 * `buildParams`). `category`/`--list` are optional: an omitted category returns the whole `paths`
 * node (what the mechanical `wingfoil://paths` Resource serves: a Resource carries only a required
 * positional, so it makes the call with none of the optional parameters, and a Tool takes them —
 * task-364, `spec-006` §3).
 * `--list` is accepted (spec-008/X_cli-cmds.md's "drill-down") but currently a no-op on the returned
 * value: a DNA `paths` category is already a flat `string[]` with nothing coarser to collapse to, and
 * spec-005-cli-command-contract §4's own worked example (`paths sources --format json` ->
 * `{"category":"sources","paths":[...]}`) shows the full list without `--list` either — so there is
 * no approved "collapsed" shape to switch away from. */
export interface PathsParams {
  readonly root: string;
  readonly positional?: string;
  readonly list?: boolean;
}

/** `wingfoil paths <category>` success shape — spec-005-cli-command-contract §4's worked example,
 * verbatim (`{"category":"sources","paths":["src/cli","src/core"]}`). */
export interface PathsShowResult {
  readonly category: string;
  readonly paths: readonly string[];
}

/**
 * The `paths` category argument's description (task-380, `bug-471`, design gate D4 (a)): the categories of the
 * `dna.yaml` `paths:` schema (`Paths.shape`, spec-002), joined `a, b, …, f or g`, so an eighth category reaches
 * `paths --help` without an edit, and the reminder that a category declared there by hand is answered too
 * (task-312), so the list no longer reads as closed.
 */
const PATHS_CATEGORIES = Object.keys(Paths.shape);
const PATHS_CATEGORY_DESCRIPTION =
  `${PATHS_CATEGORIES.slice(0, -1).join(', ')} or ${PATHS_CATEGORIES[PATHS_CATEGORIES.length - 1]}` +
  ' (a category of your own, declared in dna.yaml paths:, is answered too; omit it for the whole map)';

/**
 * `paths` `CoreOperation.fn` (P2.5, spec-002-dna-yaml-schema's `Paths` node) —
 * task-028-implement-paths-category. Loads `.wingfoil/dna.yaml` via the same `loadOrError` +
 * `loadDnaYaml` path `dnaShowFn` uses, then narrows to one category (the bare positional):
 *
 * - category given and mapped (a non-empty array) -> `coreOk({category, paths})` (spec-005 §4 shape).
 * - category given but absent/empty in `paths:` -> `coreErr(NOT_FOUND, "no paths mapped for
 *   category '<category>'")` — the exact BDD `P2.5-paths.feature` "Error - querying an undefined
 *   category" wording (exit `1` via `exit-code.ts`, never a throw, never exit `2` — a read-only
 *   command, spec-005 §1; symmetric with `dnaShowFn`'s own unknown-section `NOT_FOUND`).
 * - category omitted -> `coreOk(<whole paths node>)` (see {@link PathsParams}'s doc comment on why;
 *   symmetric with `dna show` returning the whole DNA when no section is given).
 *
 * `dna.paths` declares the seven named categories and, through its typed catchall
 * (`.catchall(z.array(z.string()))`, spec-002, task-312), a project's own category as a `string[]`, so
 * any category present here is an array. `Array.isArray` still guards the category that is absent —
 * a declared one left out of `paths:`, or a name nothing maps — rather than assuming it.
 */
const pathsFn: CoreFn<unknown, PathsShowResult | Paths> = async (params) => {
  const { root, positional: category } = params as PathsParams;
  const loaded: CoreResult<DnaYaml> = loadConfigOrError(root, () => loadDnaYaml(root));
  if (!loaded.ok) return loaded;
  if (category === undefined) return coreOk(loaded.value.paths);

  const raw = (loaded.value.paths as Record<string, unknown>)[category];
  const entries = Array.isArray(raw) ? (raw as string[]) : undefined;
  if (!entries || entries.length === 0) {
    return coreErr({ code: 'NOT_FOUND', message: `no paths mapped for category '${category}'` });
  }
  return coreOk({ category, paths: entries });
};

/**
 * `dna show [path]` (P2.2-implement-dna-show, task-026; a dotted path since task-382, `bug-111`): resolves
 * `ParamsContext.positional` (`core/registry.ts` — the generic CLI-positional seam) as an optional dotted DNA path,
 * the `<path>` the write verbs take (`spec-008` §9 "Reading a path"). No `positional` -> the whole parsed `DnaYaml`
 * (unchanged behavior, what the mechanical `wingfoil://dna/show` Resource serves, since the positional is optional and
 * a Resource carries only a required one — see `ParamsContext.positional`'s own doc comment).
 *
 * A path is read by `readDnaPath` (`src/dna/path.ts`), the one read the `wingfoil://dna/{section}` Resource makes too:
 * the value at the path, whatever its kind, walked through the document as read. Its first segment `tech_stack` reads
 * `stacks` (spec-002-dna-yaml-schema Consequences), on this command alone: the alias is the shared `DNA_KEY_ALIASES`
 * (`src/dna/set.ts`), passed here and nowhere else. Every refusal is a `CoreResult.error` at exit `1`, never a thrown
 * exception and never exit `2` (a read-only command reports a malformed query at `1`, spec-005-cli-command-contract
 * §1): a path that reaches nothing is `NOT_FOUND` with the P2.2 message `no DNA key named '<path>'`; a path that does
 * not parse, a bare index and an ambiguous entry name are `VALIDATION` with the write verbs' messages.
 */
const dnaShowFn: CoreFn<unknown, unknown> = async (params) => {
  const { root, positional: path } = params as RootParams & { positional?: string };
  const loaded: CoreResult<DnaYaml> = loadConfigOrError(root, () => loadDnaYaml(root));
  if (!loaded.ok || path === undefined) return loaded;

  const read = readDnaPath(loaded.value, path, DNA_KEY_ALIASES);
  if (!read.ok) return coreErr({ code: read.reason === 'absent' ? 'NOT_FOUND' : 'VALIDATION', message: read.message });
  return coreOk(read.value);
};

/**
 * `dna set <path> --value <v>` params (P2.1, task-025-implement-dna-set) — the first mutating
 * operation. `positionals` is the full CLI positional list (`ParamsContext.positionals`,
 * `core/registry.ts`): `positionals[0]` is the dotted path and is the ONLY positional the verb reads.
 *
 * The value moved out of `positionals[1]` into `--value` in `task-093`, per
 * `dl-082-cli-parameter-shape`: a positional carries the identity of the target, an option carries a
 * named attribute of the action. The path is the target; the value was an attribute in positional
 * clothing. See {@link DnaMutationParams} — the four verbs now share one parameter shape.
 */
export interface DnaSetParams {
  readonly root: string;
  readonly positionals?: readonly string[];
  readonly options?: Readonly<Record<string, string>>;
  /** `--force` (task-193): authorize the whole-file rewrite of `dna.yaml` ({@link dnaRewriteConflict}). */
  readonly force?: boolean;
}

/**
 * The refusal of a DNA write the in-place editor cannot express, when `--force` was not given
 * (task-193, approver ruling R20/Q9 of `release-planning-rel-v0.3-plan`: the same rule as
 * `dl-062` for `roles.yaml`, task-169's `rolesRewriteConflict`). `CONFLICT`, exit 1, nothing
 * written. Pinned in `spec-008` §6.
 */
export function dnaRewriteConflict(field: string): string {
  return `dna.yaml cannot be updated in place; edit ${field} by hand, or pass --force to rewrite the whole file`;
}

/**
 * The warning a `--force`d whole-file rewrite of `dna.yaml` carries on its success (task-193), on
 * task-169's success-warning channel (`CoreResult.warnings`). It names what the `js-yaml` `dump` of
 * the parsed document does not keep — the list `ROLES_REWRITE_WARNING` gives for `roles.yaml`,
 * since the two files go through the same `dump`. Pinned in `spec-008` §6.
 */
export const DNA_REWRITE_WARNING =
  'dna.yaml was rewritten as a whole file (--force): comments are not kept, and neither are quoting, flow style, ' +
  'blank lines, line endings or number formatting (1.0 becomes 1)';

/** {@link DNA_REWRITE_WARNING} as a `--dry-run` words it: the rewrite is planned, not done (task-210 review). */
export const DNA_REWRITE_PLANNED_WARNING = DNA_REWRITE_WARNING.replace('dna.yaml was rewritten', 'dna.yaml would be rewritten');

/**
 * The shared body of every DNA mutation (`dna set`, and `dna add|remove|update` since
 * task-093-dna-mutation-surface-add-remove-update) — the mutating-op template `dna set` established
 * (P2.1, task-025), now with one structure-aware traversal underneath all four verbs:
 *
 * 1. **Argument validation** — done by the callers before this body runs (`dnaPathPositional`,
 *    `dnaMutationRequest`, `dnaSetFn`'s `--value` check): a missing required argument, or a dotted
 *    path `splitDnaPath` cannot parse (an empty segment, the BDD's `..language`; an unterminated
 *    quote; a `"` no delimiter can account for), is a usage error: `throw new UsageError(...)` → exit
 *    **2** (mapped by `exitCodeForThrow`), per spec-005-cli-command-contract §1, whatever the git
 *    identity (task-125, `bug-172`). A path that is well-formed but names nothing the schema declares
 *    is a different failure and exits **1** — see step 5.
 * 2. **`requireGitIdentity` pre-flight** (REQ-SEC-01, task-014) — refuse before any read/write when
 *    `user.name`/`user.email` are unset, returning its `CoreResult.error` unchanged (exit 1).
 * 3. **`requireUnmodifiedTarget` pre-flight** (`dl-080`(B) / `bug-078`, task-092) — refuse, before
 *    anything is read or written, while `dna.yaml` carries modifications this operation does not own.
 *    The plain "refuse a dirty target" rule applies here unaltered: all four verbs **edit an existing
 *    file in place**, so `task-092`'s two exceptions are both inapplicable — `requireAbsentTarget` is
 *    for a target that must be new (`memory add`), and `wingfoil init`'s exemption rests on
 *    `detectInitState` refusing an initialized project before a guard could run, whereas these verbs
 *    *require* an initialized project and load `dna.yaml` as their input. Placed before the load, so
 *    no refusal and no written byte can depend on a value the dirty copy contributed — which is also
 *    what makes `loadDnaYaml`'s working-tree read equivalent to `HEAD`'s here.
 * 4. **Load** the current `.wingfoil/dna.yaml` through the same two-pass path `dnaShow` uses (a
 *    missing/invalid file → `NOT_FOUND`/`VALIDATION`, exit 1).
 * 5. **Resolve + apply** through `src/dna`'s `applyDnaMutation`, which resolves the `<path>` against
 *    `DnaYaml` itself and **refuses a path that does not resolve rather than creating it**
 *    (`bug-084-dna-key-alias-writes-unschemad-keys`; `dl-081`'s ratification makes this a precondition
 *    of the surface). A refusal is a logic error (`VALIDATION` → exit 1, `spec-005` §1 as ruled on
 *    `bug-076`), returned not thrown, and nothing is written.
 * 6. **Produce the new bytes.** The PRIMARY path is `src/dna`'s `applyDnaEditInText`: a minimal
 *    in-place textual edit, so every comment survives — including the inline `[SPEC]`/`[AUTHORING]`
 *    field-provenance annotations a whole-file re-serialization deletes
 *    (bug-004-dna-set-strips-yaml-comments, task-063). When no provably-minimal edit exists it returns
 *    `undefined`, and the only other candidate is the whole-file `dump(dna, { lineWidth: -1 })` —
 *    correct, but it keeps no comment. Both are deterministic (REQ-SYS-07). Since task-193 (`bug-019`,
 *    `bug-126`; ruling R20/Q9, as `dl-062`) that rewrite is **refused** (`CONFLICT`, exit 1,
 *    {@link dnaRewriteConflict}) unless `force` authorizes it, and a forced one succeeds with
 *    {@link DNA_REWRITE_WARNING}. The refusal comes after step 7, so a write the schema would refuse
 *    anyway is reported as the `VALIDATION` it is, not as something `--force` could fix. `force`
 *    authorizes the rewrite and does not demand it: an in-place edit is still made in place, unwarned.
 * 7. **Re-validate the written bytes** against `DnaYaml` (spec-002) BEFORE persisting — re-parsing the
 *    serialized form, not the in-memory object, so the check honours YAML's own scalar coercion and
 *    validates the exact bytes about to be written: `--value` is a string, so
 *    `wingfoil dna set version --value 2` serializes `'2'` and fails `z.number()` on read-back — refused
 *    at exit 1, `expected number, received string`, nothing written (measured with that command on a
 *    fresh `init --template scrum` repository, task-184, bug-096). It is also what enforces the
 *    cross-field rules the verbs do not duplicate: a member naming a role absent from `team.roles` fails here (REQ-SYS-08,
 *    `Team.superRefine`), which is why `dl-081` records that referential integrity needs no new check.
 * 7a. **Raise the content revision** (`dl-174` (a), `spec-006` §6 item 7, task-299): bytes that differ
 *    from the file get `version:` + 0.1 through `raiseConfigVersion`, in place or forced, before step 7's
 *    re-validation, so the dry-run plan, the commit and step 9 all see the raised text.
 * 8. **Persist + commit** through the single storage primitives (task-018) — `writeDocument` then
 *    `commitPaths` on the ONE scoped path `.wingfoil/dna.yaml`; the returned sha rides
 *    `CoreResult.commit`. Writing the bytes already on disk is an idempotent no-op: no write, no
 *    empty commit.
 * 9. **`committedScopeError` post-condition** (task-092) — assert the commit carries exactly the
 *    bytes this operation wrote at that one path and nothing else. An alarm rather than a rollback:
 *    with the step-3 guard in place no argument can reach it, but a repository-local `pre-commit`
 *    hook that rewrites and re-stages the file still can.
 */
async function runDnaMutation(
  root: string,
  request: DnaMutationRequest,
  subject: string,
  scalarOnly: boolean,
  force: boolean,
): Promise<CoreResult<{ key: string; value?: string }>> {
  const identity = requireGitIdentity(root);
  if (!identity.ok) return identity;
  const member = requireTeamMembership(root, identity.value);
  if (!member.ok) return member;
  const agent = resolveOperationAgentContext(root);
  if (!agent.ok) return agent;

  // REQ-SEC-06 / bug-121 (task-172): `writeDocument` follows a symlinked `dna.yaml`, so a file that
  // leads outside the project, or is itself a link, is refused before any read or write. First, so a
  // path that leaves the project is reported as leaving it (`requireConfinedTarget`'s ordering rule).
  const confined = requireConfinedWriteTarget(root, DNA_YAML_PATH, 'write');
  if (!confined.ok) return confined;
  const unmodified = requireUnmodifiedTarget(root, DNA_YAML_PATH);
  if (!unmodified.ok) return unmodified;

  const loaded: CoreResult<DnaYaml> = loadConfigOrError(root, () => loadDnaYaml(root));
  if (!loaded.ok) return loaded;

  if (scalarOnly) {
    const resolved = resolveDnaPath(loaded.value as Record<string, unknown>, request.field);
    if (!resolved.ok) return coreErr({ code: 'VALIDATION', message: resolved.message });
    if (resolved.target.kind !== 'scalar') {
      return coreErr({
        code: 'VALIDATION',
        message: `'${request.field}' does not hold a single value: reach it with \`dna add|remove|update ${request.field} --value <v>\` (dl-081)`,
      });
    }
  }

  const applied = applyDnaMutation(loaded.value as Record<string, unknown>, request);
  if (!applied.ok) return coreErr({ code: 'VALIDATION', message: applied.message });

  const dnaPath = join(root, DNA_YAML_PATH);
  const current = readDocument(dnaPath);
  const inPlace = applyDnaEditInText(current, applied.edit, applied.dna);
  const produced = inPlace ?? dump(applied.dna, { lineWidth: -1 });
  // dl-174 (a), spec-006 §6 item 7 (task-299): a write raises dna.yaml's `version:` in its own commit; a write
  // that changes nothing stays no write, so it is not raised either.
  let serialized = produced;
  if (current !== produced) {
    const raised = raiseVersionOrRefuse(produced, DNA_YAML_PATH);
    if (!raised.ok) return raised;
    serialized = raised.value;
  }

  // Labelled repository-relative, as every working-tree loader labels it (task-179, `bug-245`).
  const parsed = DnaYaml.safeParse(parseYaml(serialized, DNA_YAML_PATH));
  if (!parsed.success) {
    const validationError = toValidationError(parsed.error, DNA_YAML_PATH, {}, E_INVALID_DNA_YAML_SCHEMA);
    return coreErr({ code: 'VALIDATION', message: validationError.message, details: { issues: validationError.issues } });
  }

  const outcome = { key: request.field, value: request.value };
  if (current === serialized) return coreOk(outcome);

  const warnings: string[] = [];
  const plannedWarnings: string[] = [];
  if (inPlace === undefined) {
    if (!force) return coreErr({ code: 'CONFLICT', message: dnaRewriteConflict(request.field) });
    warnings.push(DNA_REWRITE_WARNING);
    plannedWarnings.push(DNA_REWRITE_PLANNED_WARNING);
  }

  const sha = writeAndCommit(root, [{ path: DNA_YAML_PATH, content: serialized }], subject, {
    warnings,
    plannedWarnings,
    attribution: agent.value.attribution ?? undefined,
  });
  const leaked = committedScopeError(root, sha, DNA_YAML_PATH, serialized);
  if (leaked) return leaked;
  return coreOk(outcome, { sha, message: subject }, warnings);
}

/**
 * The one-line commit subject a DNA mutation writes: `wf(dna): {verb} {field} [{value}]`, extending
 * `dna set`'s established `wf(dna): set {key}` (task-025) with the payload, because for `add` and
 * `remove` the value IS which entry was touched and a subject without it reads as if the whole
 * collection changed. Deterministic — a pure function of the request (REQ-SYS-07).
 */
function dnaCommitSubject(request: DnaMutationRequest): string {
  return `wf(dna): ${request.verb} ${request.field}${request.value === undefined ? '' : ` ${request.value}`}`;
}

/**
 * The dotted path every DNA verb acts on, read from `positionals[0]` — the ONE place the four verbs
 * agree on where their target comes from (`dl-082-cli-parameter-shape`: a positional carries the
 * identity of the target).
 *
 * Two usage errors, in the order they are checked:
 *
 * 1. **Missing** — nothing to act on: {@link missingOperandReason}'s `missing required argument: <path>`,
 *    the wording every command uses (task-179, `bug-168`). The CLI registrar refuses it first, with the
 *    usage hint; this is the same refusal for a caller that reaches core without the registrar.
 * 2. **Unparseable** — whatever `splitDnaPath` (`src/dna/set.ts`) refuses, reported with **its own**
 *    message rather than a flat one, because the three cases are not the same complaint: an empty
 *    segment (the BDD's `..language`) is malformed, an unterminated quote is a typo in the
 *    delimiters, and a `"` no delimiter can account for means the *name* has no spelling at all
 *    (`dl-083-dotted-entry-names-in-paths`, task-099).
 *
 * A surplus operand — the old `dna set <key> <value>` spelling — is not checked here: since task-179
 * (`bug-180`) the registrar refuses it before the project root is resolved, as for every command, with
 * the `the value travels in --value` migration hint the four verbs declare ({@link DNA_SURPLUS_HINT}).
 *
 * Both are exit `2` (`UsageError` → `exitCodeForThrow`, `spec-005-cli-command-contract` §1).
 */
function dnaPathPositional(positionals: readonly string[] | undefined): string {
  const path = positionals?.[0];
  if (path === undefined) {
    throw new UsageError(missingOperandReason('path'));
  }
  const split = splitDnaPath(path);
  if (!split.ok) {
    throw new UsageError(split.message);
  }
  return path;
}

/**
 * What the surplus-operand refusal of the four DNA path verbs adds (`CorePositional.surplusHint`): the
 * value moved out of a second positional into `--value` (`dl-082`, task-093), so a stale
 * `dna set <key> <value>` is told where it goes.
 */
const DNA_SURPLUS_HINT = 'the value travels in --value';

/**
 * `dna set <path> --value <v>` `CoreOperation.fn` (P2.1) — kept, and still the scalar spelling
 * (`spec-002`, `spec-005` §4). Since task-093 it is **`update` restricted to a single value**: the
 * same resolver, the same write path, one spelling for the scalar case and
 * `dna update <path> --value …` for everything structured (`dl-081` AC9 — `update` does not subsume
 * `set`, and `set` does not grow a second mechanism).
 *
 * Its **second positional became `--value`** in this task (`dl-082-cli-parameter-shape`): the key was
 * the target and stays positional, the value was an attribute wearing a positional's clothes. That is
 * a breaking change to a shipped command, tracked as such — `P2.1-dna-set.feature` still shows the
 * old spelling and is rewritten by `bug-089`, and `CHANGELOG.md` by the `user-docs` phase.
 *
 * A path that names a collection or a list is refused here with the verb that does reach it, rather
 * than with the schema re-validation's `expected array, received string` — which is
 * `bug-083-dna-set-cannot-write-array-valued-fields`'s headline symptom and says nothing about how to
 * write the field.
 */
const dnaSetFn: CoreFn<unknown, { key: string; value?: string }> = async (params) => {
  const { root, positionals, options, force } = params as DnaSetParams;

  const keyPath = dnaPathPositional(positionals);
  const value = options?.value;
  if (value === undefined) {
    throw new UsageError('missing required argument: --value');
  }

  // `wf(dna): set <key>` — the subject `dna set` has always written (task-025), kept verbatim so a
  // reader (and `git log --grep`) sees the command that was run, not the verb it delegates to. The
  // scalar-only restriction, `dl-080`(B)'s dirty-target guard (task-092) and the committed-tree
  // post-condition all live in the shared pipeline now, on the one document it loads.
  return runDnaMutation(root, { verb: 'update', field: keyPath, value }, `wf(dna): set ${keyPath}`, true, force === true);
};

/**
 * `dna add|remove|update` params (task-093). The **path** is `positionals[0]` — it identifies the
 * target, and `dl-082-cli-parameter-shape` is the rule that puts a target in a positional. Everything
 * else rides the value-bearing option seam `memory add --type … --title …` established
 * (`ParamsContext.options`, `core/registry.ts`): `--value` is the payload, and every remaining option
 * is a field of the entry the path names. Identical in shape to {@link DnaSetParams}, which is the
 * point — all four DNA verbs state their parameters the same way, and the same way the other nine
 * `memory`/`paths` commands already did (`dl-082` E2).
 */
export interface DnaMutationParams {
  readonly root: string;
  readonly positionals?: readonly string[];
  readonly options?: Readonly<Record<string, string>>;
  /** `--force` (task-193): authorize the whole-file rewrite of `dna.yaml` ({@link dnaRewriteConflict}). */
  readonly force?: boolean;
}

/** Split a verb's invocation into the positional `<path>`, `--value` and the per-entry `--entry-<field>` values. */
function dnaMutationRequest(
  verb: DnaMutationVerb,
  positionals: readonly string[] | undefined,
  options: Readonly<Record<string, string>> | undefined,
): DnaMutationRequest {
  const field = dnaPathPositional(positionals);
  if (verb === 'add' && options?.value === undefined) throw new UsageError('missing required argument: --value');

  // Every remaining option is an entry field, carried under its `--entry-<field>` name (see
  // `DNA_ENTRY_OPTION_PREFIX`); it is stripped back to the schema's own field name here, which is what
  // `applyDnaMutation` matches against the entry schema. Sorted so the request — and therefore the
  // batch of text edits it produces — is a deterministic function of the invocation (REQ-SYS-07).
  const fields: Record<string, string> = {};
  for (const name of Object.keys(options ?? {}).sort()) {
    if (name === 'value') continue;
    const entryField = dnaEntryFieldOfOption(name);
    // Strict, and deliberately so: the CLI can only send names this operation declares (Commander
    // refuses the rest), so accepting a BARE `version` here would mean the core layer speaks a
    // vocabulary the CLI layer cannot produce — which is how a test at this layer went green while
    // the real command line silently did nothing. The MCP surface, whose Tool arguments are arbitrary
    // JSON, is the caller that can actually reach this, and it gets a named refusal.
    if (entryField === undefined) {
      throw new UsageError(`unknown option: --${name} (entry fields are passed as --${DNA_ENTRY_OPTION_PREFIX}<field>)`);
    }
    fields[entryField] = options![name]!;
  }
  return { verb, field, value: options?.value, fields };
}

/** `dna add` — create an entry, or append to a list (`dl-081` option (E); spec-006 §3, Tool `dna.add`). */
const dnaAddFn: CoreFn<unknown, { key: string; value?: string }> = async (params) => {
  const { root, positionals, options, force } = params as DnaMutationParams;
  const request = dnaMutationRequest('add', positionals, options);
  return runDnaMutation(root, request, dnaCommitSubject(request), false, force === true);
};

/** `dna remove` — drop an entry, a value from a list, or an optional field (Tool `dna.remove`). */
const dnaRemoveFn: CoreFn<unknown, { key: string; value?: string }> = async (params) => {
  const { root, positionals, options, force } = params as DnaMutationParams;
  const request = dnaMutationRequest('remove', positionals, options);
  return runDnaMutation(root, request, dnaCommitSubject(request), false, force === true);
};

/** `dna update` — change a value, a list, or the fields of one entry (Tool `dna.update`). */
const dnaUpdateFn: CoreFn<unknown, { key: string; value?: string }> = async (params) => {
  const { root, positionals, options, force } = params as DnaMutationParams;
  const request = dnaMutationRequest('update', positionals, options);
  return runDnaMutation(root, request, dnaCommitSubject(request), false, force === true);
};

/**
 * The `--entry-<field>` namespace, re-exported from the DNA pillar (`src/dna/path.ts`), which owns it
 * because it owns the derivation: the option set is read off `spec-002`'s entry schemas, and the
 * refusal messages `src/dna/mutate.ts` writes have to spell those options the same way this module
 * registers them. Re-exported rather than moved-and-forgotten so `src/core`'s public surface is
 * unchanged (`spec-006` §1: the pillar is a leaf, and `src/core` is what both adapters import).
 */
export { DNA_ENTRY_OPTION_PREFIX, dnaEntryOptionName, dnaEntryFieldOfOption } from '../dna/path';
// `readDnaPath` (task-382): the one read of a dotted DNA path, re-exported for the `wingfoil://dna/{section}` Resource
// (`src/mcp/dna-resource.ts`), which reaches the pillars through core alone.
export { readDnaPath } from '../dna/path';
export type { DnaPathRead } from '../dna/path';

/**
 * The options the DNA verbs declare beside their positional `<path>`: `--value` on all four, plus —
 * for `add`/`update` — one `--entry-<field>` option per field the collection entry schemas declare,
 * derived from `DnaYaml` rather than hand-listed (`dnaEntryOptionNames`, `src/dna/path.ts`), so a
 * collection added to `spec-002` becomes writable without editing this file.
 *
 * `--value`'s description carries `dl-081`'s one stated convention, because the ratification records
 * it as a convention rather than something the grammar shows: it is the new entry's IDENTITY when the
 * path ends at a collection and the new VALUE when it ends at a leaf (task-093 AC6). `dna set` gets
 * its own, narrower description: it is the scalar verb, so `--value` there has only the second
 * meaning and advertising the first would describe a case the verb refuses.
 */
const DNA_VALUE_OPTION: CoreOption = {
  name: 'value',
  description: "the new entry's identity when <path> ends at a collection; the new value when it ends at a leaf (comma-separated for a list of values)",
};
const DNA_SET_VALUE_OPTION: CoreOption = {
  name: 'value',
  required: true,
  description: 'the new value for <path> (scalar fields only — use dna update for collections and lists)',
};
/**
 * `--force` on the four DNA write verbs (task-193, ruling R20/Q9): the opt-in to the whole-file rewrite
 * the in-place editor would otherwise refuse. A per-command flag, listed in `spec-008` §12.
 */
const DNA_FORCE_FLAG: CoreFlag = {
  name: 'force',
  description: 'rewrite the whole dna.yaml when it cannot be edited in place (comments and formatting are not kept)',
};
const DNA_ENTRY_OPTIONS: readonly CoreOption[] = dnaEntryOptionNames().map((field) => ({
  name: dnaEntryOptionName(field),
  description: `'${field}' of the entry <path> names, where that collection declares it`,
}));

/**
 * `wingfoil memory add` params (P1.3, task-020-implement-memory-add) — the FIRST Memory-document
 * mutation. `options` is the value-bearing-option seam this task establishes
 * (`ParamsContext.options`, `core/registry.ts`), read as `--type`/`--title`/`--tags` and the repeatable
 * `--set <name>=<value>` (task-110, `spec-008-cli-grammar` §10), which arrives as a string array. A
 * `memory.add` Tool call populates it from its arguments, in the same shape (task-364,
 * `toolArgumentsToParams`); a call with no options simply has all of them absent, which the required checks below reject as usage errors.
 */
export interface MemoryAddParams {
  readonly root: string;
  readonly options?: Readonly<Record<string, string | readonly string[]>>;
  /**
   * Frontmatter fields written as given, after the `--set` ones and sorted by name — for a core caller only:
   * `workflow start` records the plan's `element` through it (task-217, `spec-017` §7.1), a field that is no
   * token, and its `workflow` and `phase` when the plan type's patterns hold no token for them (task-345,
   * task-346). The CLI and MCP never populate it, so no command line can.
   */
  readonly fields?: Readonly<Record<string, string>>;
  /**
   * Trailer lines added to the add commit's trailer paragraph, after the step linkage's and before
   * `WingFoil-Version:` — for a core caller only: `workflow start` writes the start marker `WingFoil-Start: <name>`
   * through it (task-345, `spec-017` §3.1). The CLI and MCP never populate it, so `memory add` never writes the marker.
   */
  readonly trailers?: readonly string[];
}

/** A single-valued option of {@link MemoryAddParams.options}: a repeated occurrence keeps the last. */
function singleOption(options: MemoryAddParams['options'], name: string): string | undefined {
  const value = options?.[name];
  return typeof value === 'string' || value === undefined ? value : value[value.length - 1];
}

/**
 * `spec-001` `references` (`bug-229`, `task-395`, D2–D4): each `--set` value for a field the type declares in `references`
 * must equal `field` of a committed, not-`deprecated` document of the referenced type. Names in sorted order, known values
 * sorted and without repeats; the documents are read only when the type declares a rule (`command-baseline`: `HEAD`).
 */
function unknownReferences(
  root: string,
  memoryYaml: MemoryYaml,
  type: string,
  values: Readonly<Record<string, string>>,
): CoreResult<never> | undefined {
  const rules = memoryYaml.types[type]?.references;
  if (rules === undefined) return undefined;
  const names = Object.keys(rules)
    .filter((name) => values[name] !== undefined)
    .sort();
  if (names.length === 0) return undefined;
  const documents = loadMemoryDocumentsAtRev(root, 'HEAD', memoryYaml);
  for (const name of names) {
    const rule = rules[name]!;
    const known = [
      ...new Set(
        documents
          .filter((document) => document.frontmatter['type'] === rule.type && document.frontmatter['status'] !== 'deprecated')
          .map((document) => document.frontmatter[rule.field])
          .filter((value): value is string => typeof value === 'string'),
      ),
    ].sort();
    const given = values[name]!;
    if (!known.includes(given)) {
      return coreErr({
        code: 'VALIDATION',
        message: `--set ${name}: no committed ${rule.type} has ${rule.field} "${given}" (known: ${known.length === 0 ? 'none' : known.join(', ')})`,
      });
    }
  }
  return undefined;
}

/**
 * `memory add` `CoreOperation.fn` (P1.3, `mutates: true` — the first Memory-document mutation and the
 * pattern for all Memory CRUD; spec-006-core-domain-api §3 memory table). Follows `dna set`'s
 * mutating-op template (task-025) exactly, over the Memory store instead of `dna.yaml`:
 *
 * 1. **Argument validation** — a missing `--type`/`--title` is a usage error: `throw new UsageError`
 *    → exit **2** with the exact `missing required argument: --<name>` message
 *    (spec-008-cli-grammar §5, mapped by `exitCodeForThrow`), same classification as `dna set`'s
 *    missing positional. So is every spelling fault of `--set` (`spec-008` §10: no `=`, a name that
 *    is not a field name, a reserved name, a blank value, a name given twice — task-110). It runs
 *    first, so a malformed invocation exits 2 whatever the git identity (task-125, `bug-172`).
 * 2. **`requireGitIdentity` pre-flight** (REQ-SEC-01, task-014) — refuse before any read/write when
 *    the git identity is unset, returning its `CoreResult.error` unchanged (exit 1).
 * 3. **Resolve `--type` against the `memory.yaml` committed at `HEAD`** (spec-001-memory-yaml-schema)
 *    via {@link resolveAddType} — the type registry, the type's `path` and its `template` scaffold
 *    all resolve against the repository as committed, never against the working tree (task-095,
 *    `bug-085`, `dl-080` option (B)). That step takes no parsed `MemoryYaml` and this function holds
 *    none, so no call path can reach the decision with a working-tree registry. An unknown type is a
 *    domain `NOT_FOUND` (exit 1) with the exact P1.3 message
 *    `unknown memory type '<t>' (not defined in memory.yaml)`, returned BEFORE any write.
 *    With `--workflow <ref> [--step <key>]` (task-227, `spec-017` §7.10), the step the element is linked to
 *    is then resolved from the deduction at `HEAD` ({@link resolveAddLink}); a refusal (`NOT_FOUND`,
 *    `CONFLICT`, `VALIDATION`) is returned before the id is allocated, and the add commit carries the
 *    `WingFoil-Instance` / `WingFoil-Step` trailers. `--step` without `--workflow` is a usage error (exit 2).
 * 4. **Generate the id** deterministically from the type's committed `id_pattern` (task-002's
 *    `generateId`, REQ-SYS-07), in `spec-001`'s fixed order (task-110, `dl-107` S2): first every
 *    frontmatter/context token from `--set` (a `--set` name the committed `id_pattern` and `path` do
 *    not contain is refused, exit 1; a token with no value names the option that supplies it), then
 *    the `{slug}` from the title, and — only for a `{n}`-token pattern — a sequence counter matched
 *    against the already-materialized pattern (`src/memory/add.ts`; no wall-clock/random): the
 *    highest number any local branch, remote-tracking ref, `HEAD` or the working tree holds, across
 *    every folder the committed `path` pattern can resolve to, plus one (task-128, `dl-101` §2 (a),
 *    `bug-087`, `bug-162`). That read is wider than `HEAD` on purpose — it can only raise the number —
 *    and is the declared baseline `command-baseline` records for it.
 * 5. **Fill the committed scaffold's bytes** with only the `id`/`status`/`--title`/`--tags`
 *    skeleton (P1.3; spec-010-memory-frontmatter-schema) plus the `--set` fields (a context token only
 *    where the scaffold declares it). `status` is the head of the type's committed machine
 *    (`spec-001`; `bug-214`, task-180), and a WIP limit declared on that state is checked
 *    (`requireWipSlot`, `CONFLICT`, exit 1), its holders counted at `HEAD` and on every local and
 *    remote-tracking branch (`dl-156` Q1 (a), task-274). Then **write + commit** through task-022's
 *    confined `writeMemoryEntry` (REQ-SEC-06 refuse-before-write + one scoped commit
 *    `wf(<type>): add <id>`); the returned sha rides `CoreResult.commit`.
 *
 * A thrown `StorageError` (e.g. a confinement violation, an unresolved path placeholder for a
 * workflow-seeded type) or a `ValidationError` (a malformed `id_pattern`) is a logic error mapped to a
 * `CoreResult.error` (exit 1) so nothing escapes as an uncaught throw — the usage errors above are the
 * only exit-2 path and are thrown before this try.
 */
const memoryAddFn: CoreFn<unknown, { id: string; path: string }> = async (params) => {
  const { root, options, fields: extraFields, trailers: extraTrailers } = params as MemoryAddParams;

  const type = singleOption(options, 'type');
  if (type === undefined) throw new UsageError('missing required argument: --type');
  const title = singleOption(options, 'title');
  if (title === undefined) throw new UsageError('missing required argument: --title');
  const tags = parseTags(singleOption(options, 'tags'));
  const set = parseSetOptions(options?.set);
  if (!set.ok) throw new UsageError(set.message);
  // task-227 (`spec-017` §7.10): `--step` picks a step of the instance `--workflow` names.
  const workflowRef = singleOption(options, 'workflow');
  const stepKey = singleOption(options, 'step');
  if (stepKey !== undefined && workflowRef === undefined) throw new UsageError('missing required argument: --workflow');

  const identity = requireGitIdentity(root);
  if (!identity.ok) return identity;
  const member = requireTeamMembership(root, identity.value);
  if (!member.ok) return member;
  const agent = resolveOperationAgentContext(root);
  if (!agent.ok) return agent;

  // task-095 / `bug-085`: the registry, the `path` and the scaffold all resolve at HEAD, inside a
  // function that accepts no parsed `MemoryYaml` — so this verb cannot decide any of the three from
  // a working-tree copy, in the same way task-091 made that true of the four transition verbs.
  const resolved = resolveAddType(root, type);
  if (!resolved.ok) return resolved;
  const { pathPattern, idPattern, scaffold, initialState, memoryYaml: committedMemoryYaml } = resolved.value;
  // task-395 (`bug-277`, D6): a title whose first word cannot fit the `{slug}` bound is a usage error, before any id.
  const slug = slugForId(idPattern, title);

  const unknown = unknownSetNames(set.values, idPattern, pathPattern);
  if (unknown.length > 0) {
    return coreErr({
      code: 'VALIDATION',
      message: unknown
        .map((name) => `--set ${name}: memory type '${type}' has no token {${name}} in its id_pattern or path`)
        .join('; '),
    });
  }
  const unreferenced = unknownReferences(root, committedMemoryYaml, type, set.values);
  if (unreferenced !== undefined) return unreferenced;

  try {
    // task-227: the step the element is linked to, decided at HEAD before the id is allocated, so every
    // refusal precedes the write (and a dry run refuses the same way). A `spec-003` error at HEAD maps as
    // `workflow next` maps it; a git failure is a `StorageError`, mapped below.
    let link: AddLink | undefined;
    if (workflowRef !== undefined) {
      const resolvedLink = loadOrError(() => resolveAddLink(root, workflowRef, stepKey, type));
      const linked = resolvedLink.ok ? resolvedLink.value : resolvedLink;
      if (!linked.ok) return linked;
      link = linked.value;
    }
    const trailers = [...(link === undefined ? [] : addLinkTrailers(link)), ...(extraTrailers ?? [])];

    // spec-001's order: {date} → {author} → field/context tokens → {slug} → {n}, so the counter sees
    // the materialized prefix. {date} is read ONCE, from the author date git records for this add's
    // commit, and the commit is pinned to it below, as it is to the author {author} slugs (task-163).
    const date = patternTokens(idPattern).includes('date') ? readAuthorDate(root, identity.value) : undefined;
    const materialized = expandFieldTokens(idPattern, set.values, { date, authorName: identity.value.name });
    const sequence = hasNumericToken(materialized)
      ? nextSequenceNumber(root, pathPattern, materialized)
      : 0;
    const id = generateId(materialized, { slug, n: sequence });
    const extra = Object.keys(extraFields ?? {})
      .sort()
      .map((name): [string, string] => [name, extraFields![name]!]);
    const content = renderAddDocument(scaffold, { id, title, tags, fields: [...writtenFields(scaffold, set.values), ...extra], status: initialState });
    const pathValues = { ...set.values, id };
    const subject = `wf(${type}): add ${id}`;
    // What the operation reports is the message it records, the build signature aside (`commitPaths`).
    const message = trailers.length === 0 ? subject : `${subject}\n\n${trailers.join('\n')}`;

    // dl-080 (B) / bug-078, AC3: this verb CREATES, so the rule is absence rather than cleanliness.
    // Since task-128 a `{n}` id is above every number any baseline holds, but a slug-only id
    // (`note-{slug}`) still lands on an occupied path whenever the title repeats, and a `{n}` id can
    // land on a git-ignored file (no baseline the counter reads holds it). The write below
    // is unconditional, which would turn `wf(<type>): add <id>` into a commit that overwrites (or
    // deletes lines from) an existing element. The path is resolved here rather than taken from
    // `writeMemoryEntry`'s return value because the guard must run BEFORE the write; the resolution
    // is pure, so doing it twice is free of side effects and keeps that throwing storage primitive's
    // contract untouched. A confinement escape still throws `StorageError` from this same call.
    const targetPath = relative(root, resolveConfinedMemoryPath(root, pathPattern, pathValues)).split(sep).join('/');
    // REQ-SEC-06 (`task-399`, `bug-279`): an in-root location that is not WingFoil's to write a document in.
    const stateTarget = requireStateTarget(root, targetPath, `memory.yaml types.${type}.path`);
    if (!stateTarget.ok) return stateTarget;
    const overlong = overlongName(targetPath);
    if (overlong !== undefined) {
      return coreErr({
        code: 'VALIDATION',
        message: `the document's path holds a name of ${Buffer.byteLength(overlong, 'utf8')} bytes, over the limit of ${MAX_NAME_BYTES}: "${[...overlong].slice(0, 40).join('')}…" (path '${pathPattern}', id_pattern '${idPattern}')`,
      });
    }
    const absent = requireAbsentTarget(root, targetPath);
    if (!absent.ok) return absent;
    // `add` is the verb that enters the initial state, so a WIP limit declared there holds here too
    // (task-180, `dl-110` P3 (a)), counted at `HEAD` — the commit the type was resolved at — and on
    // every local and remote-tracking branch (`dl-156` Q1 (a), task-274).
    const slot = requireWipSlot(root, 'HEAD', committedMemoryYaml, type, initialState);
    if (!slot.ok) return slot;

    const warnings = slot.value.map(formatDiagnostic);
    const { path, sha } = writeMemoryEntry(root, pathPattern, pathValues, content, subject, {
      author: identity.value,
      warnings,
      trailers,
      attribution: agent.value.attribution ?? undefined,
      // `@`: git reads a bare `<seconds> <offset>` as a timestamp only from 9 digits of seconds up
      // (`0 +0000` is "invalid date format"); `@<seconds> <offset>` is a timestamp at any width.
      ...(date === undefined ? {} : { env: { GIT_AUTHOR_DATE: `@${date}` } }),
    });
    const leaked = committedScopeError(root, sha, targetPath, content);
    if (leaked) return leaked;
    return coreOk({ id, path: relative(root, path) }, { sha, message }, warnings);
  } catch (error) {
    if (error instanceof StorageError) {
      // One rule, one code (task-130, `bug-123`, `spec-005` §3): a confinement refusal is `VALIDATION`
      // here as it is from the transition verbs' guard — the request named a target REQ-SEC-06
      // forbids, or one outside its type's folder (task-281, `bug-325`, approver ruling D1: exit 1).
      // Every other storage failure (a git read, an unresolved path token) stays `IO`.
      const confinement = error.code === E_PATH_ESCAPES_ROOT || error.code === E_PATH_OUTSIDE_TYPE_FOLDER || error.code === E_TARGET_IS_SYMLINK;
      return coreErr({ code: confinement ? 'VALIDATION' : 'IO', message: error.message });
    }
    if (error instanceof ValidationError) {
      // Every `ValidationError` src/ builds carries at least one issue (task-189: each construction
      // site passes a literal issue, is guarded by `issues.length > 0`, or maps a failed Zod parse),
      // so the issues ARE the reason; there is no issue-less fallback to choose.
      return coreErr({ code: 'VALIDATION', message: error.issues.map((issue) => issue.message).join('; ') });
    }
    throw error;
  }
};

/**
 * `wingfoil memory search [keyword]` params (P1.5, task-021-implement-memory-search) — reuses
 * task-026's generic bare `ParamsContext.positional` seam for the free-text keyword (mirroring
 * `dna show`'s `section`/`paths`'s `category`) and task-020's value-bearing `ParamsContext.options`
 * seam for the `--tag`/`--status`/`--type` metadata filters (mirroring `memoryAdd`'s `--type`/
 * `--title`/`--tags`). The mechanical `wingfoil://memory/search` Resource (spec-006 §3) serves the call
 * with none of these optional parameters, since a Resource carries only a required positional
 * (task-364; see `ParamsContext.positional`/`.options`'s own doc comments) — reading it degenerates to the "browse everything, no filter" call {@link memorySearchFn}
 * already treats an omitted keyword as; see this task's Execution Notes for why that is the correct
 * reading of spec-006's already-approved `memorySearch` row, not a workaround.
 */
export interface MemorySearchParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
  /** The parsed `--verify` flag (`task-378`, `spec-020` §4.13): mark each match whose history the checks flag. */
  readonly verify?: boolean;
  /** The parsed `--full` flag (task-371, `dl-215` (A)): each match is the whole {@link MemorySearchResultItem}. */
  readonly full?: boolean;
}

/**
 * One `wingfoil memory search` result entry — the fields a CLI/MCP consumer needs to identify and
 * open the matched document, without re-reading the file (P1.5; spec-010-memory-frontmatter-schema's
 * base fields). Deliberately drops `searchMemoryDocuments`'s internal `metadataMatch`/`bodyMatch`
 * ranking flags: those exist to DRIVE this task's ordering (REQ-SYS-07), not to be part of its public
 * result shape.
 */
export interface MemorySearchResultItem {
  readonly path: string;
  readonly id?: string;
  readonly title?: string;
  readonly type?: string;
  readonly status?: string;
  readonly tags: readonly string[];
  /**
   * Present only under `--verify`, on a match whose history holds a commit the governance checks flag (`task-378`,
   * `bug-496`, `spec-020` §4.13): those commits' shas, oldest first — the entries `memory history` marks.
   */
  readonly unverified?: readonly string[];
}

/**
 * `memory search` success shape: always the resolved `query` + the ranked `matches`, plus a `message`
 * ONLY when `matches` is empty (P1.5 BDD "Error - query with no matches": zero results is still
 * `coreOk` — exit 0, never a `CoreResult.error` — carrying the exact message "no documents matched the
 * query"). A non-empty result carries no `message` field at all (not an empty string), so a
 * `json`/`yaml` consumer can branch on its mere presence.
 */
export interface MemorySearchResult {
  readonly query: string;
  readonly matches: readonly MemorySearchResultItem[];
  readonly message?: string;
}

/**
 * One `memory search` match as the command prints it by default (`dl-215` (A), `spec-008` §12's `--full` row, task-371
 * design D1 (a)): `id`, `status`, `title`, then `unverified` on a match `--verify` marks — one line of `spec-008` §2's
 * console table. `--full` prints the whole {@link MemorySearchResultItem}.
 */
export type CompactMemorySearchResultItem = Pick<MemorySearchResultItem, 'id' | 'status' | 'title' | 'unverified'>;

/** The default `memory search` payload: {@link MemorySearchResult} with each match cut to its compact record. */
export interface CompactMemorySearchResult extends Omit<MemorySearchResult, 'matches'> {
  readonly matches: readonly CompactMemorySearchResultItem[];
}

/** A match cut to its compact record, in `spec-008` §12's key order; `unverified` only where the match carries it. */
function compactMemorySearchMatch(match: MemorySearchResultItem): CompactMemorySearchResultItem {
  return {
    id: match.id,
    status: match.status,
    title: match.title,
    ...(match.unverified === undefined ? {} : { unverified: match.unverified }),
  };
}

const NO_MEMORY_SEARCH_MATCHES_MESSAGE = 'no documents matched the query';

/**
 * The `--full` flag of the four listings (`directives list`, `memory search`, `workflow list`, `agent list`; task-371,
 * `dl-215` (A), `spec-008` §12): one declaration, so the four commands describe it alike.
 */
const LISTING_FULL_FLAG = { name: 'full', description: 'print each record whole instead of its compact fields, in every format' } as const;

/**
 * `memory search` `CoreOperation.fn` (P1.5, `mutates: false` — the FIRST Memory-document READ
 * operation registered in `CORE_MODULES`; spec-006-core-domain-api §3 memory table pins its MCP
 * exposure to the mechanical Resource `wingfoil://memory/search` verbatim, which serves the call with
 * none of its optional parameters (task-364), so no gap
 * exists to fill with a richer Resource template — see this task's Execution Notes). Wraps
 * task-008/023's `src/memory/query.ts` primitives — no scan/ranking/validation logic is
 * reimplemented here:
 *
 * 1. **Empty-query guard** ({@link validateSearchQuery}, task-023/P1.12) runs ONLY when the caller
 *    actually supplied a keyword positional (`positional !== undefined`): an explicit empty or
 *    whitespace-only string (e.g. `wingfoil memory search ""`) throws `ValidationError.semantic`
 *    (exit 2, message "empty search query" — `exitCodeForThrow` maps its `exitCode: 2` straight
 *    through, the same throw-path precedent `dnaSetFn`'s `UsageError` set). An OMITTED keyword
 *    (`wingfoil memory search --tag architecture`, P1.5 BDD Scenario "Filter results by metadata
 *    tag") is a DIFFERENT, legitimate case — a tag-only browse, per `searchMemoryDocuments`'s own doc
 *    comment ("browse by tag alone, no keyword" is not an empty query) — so it never reaches the
 *    guard at all, and resolves to `''` below.
 * 2. **Load `memory.yaml`** via the same `loadOrError` + `loadMemoryYaml` path every other read op uses.
 * 3. **Scan + rank** via {@link searchMemoryDocuments} (task-008: deterministic metadata-before-body
 *    ranking, REQ-SYS-07), narrowed by `--tag` and `--type` through its own `MemorySearchOptions` —
 *    `--type` there, not as a filter of the result, because it also scopes the unreadable-file warnings
 *    to the files that type can hold (task-314, `bug-283`: its `path` pattern produces the path, or a
 *    newer-format document's own `type:` is it). A `--type` `memory.yaml` does not declare, the empty value
 *    included, never reaches the scan: it is a `UsageError` (exit 2) naming the declared types (task-371, `bug-451`).
 * 4. **`--status` narrows the already-ranked result** — a plain array filter, not a second scan pass:
 *    it is a base frontmatter field every Memory document carries (spec-010-memory-frontmatter-schema),
 *    and `searchMemoryDocuments` already projects it onto each match, so no extra file read is needed.
 * 5. **Compact by default** (task-371, `dl-215` (A), `spec-008` §12): each match is cut to its compact record
 *    ({@link CompactMemorySearchResultItem}) unless `--full`, which keeps {@link MemorySearchResultItem}.
 * 6. **Zero matches is `coreOk`, never `coreErr`** (P1.5 BDD "Error - query with no matches" — the
 *    scenario's own title says "Error" but its assertion is exit `0`, so this is deliberately a
 *    successful, empty result carrying the exact message, per spec-005-cli-command-contract §1: a
 *    read-only command can only exit `0`/`1`).
 *
 * **REQ-STATE-06 (task-038; archived set widened by `dl-028-archived-states-excluded-from-context`):**
 * `searchMemoryDocuments` excludes archived documents — `status: deprecated` or `superseded` — by
 * default (the "default … `memory search` results" half of the Fit Criterion). This function passes
 * `includeArchived: true` through to the scan ONLY when the caller's own `--status` narrow names an
 * archived status (`isArchivedStatus`), so that intentional request still resolves; every other query
 * (no `--status`, or a `--status` naming a live state such as `draft`) stays under the default
 * exclusion.
 */
const memorySearchFn: CoreFn<unknown, MemorySearchResult | CompactMemorySearchResult> = async (params) => {
  const { root, positional, options, verify, full } = params as MemorySearchParams;

  if (positional !== undefined) validateSearchQuery(positional);
  const query = positional ?? '';

  const loaded: CoreResult<MemoryYaml> = loadConfigOrError(root, () => loadMemoryYaml(root));
  if (!loaded.ok) return loaded;

  const tag = options?.tag;
  const type = options?.type;
  const status = options?.status;

  // task-371 (`bug-451`, `spec-008` §12, design D5): a type `memory.yaml` does not declare, the empty value included, is
  // a usage error, decided after `memory.yaml` is read and before any document is.
  if (type !== undefined) {
    const declared = Object.keys(loaded.value.types);
    if (!declared.includes(type)) {
      throw new UsageError(`invalid flag value: --type '${type}' is not a type memory.yaml declares (declared: ${declared.join(', ')})`);
    }
  }

  const diagnostics: Diagnostic[] = [];
  const scanned = searchMemoryDocuments(root, loaded.value, query, {
    ...(tag !== undefined ? { tag } : {}),
    ...(type !== undefined ? { type } : {}),
    ...(isArchivedStatus(status) ? { includeArchived: true } : {}),
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  });
  const matches: MemorySearchResultItem[] = scanned
    .filter((match) => status === undefined || match.status === status)
    .map(({ path, id, title, type: docType, status: docStatus, tags }) => ({ path, id, title, type: docType, status: docStatus, tags }));

  // task-378 (`bug-496`, `spec-020` §4.13): under `--verify`, each match's history is walked and marked as `memory
  // history` marks it; a match whose history the checks flag carries the flagged shas, oldest first. A git read that
  // fails throws its `StorageError`, exit `1`, as the scan's own reads do.
  if (verify === true) {
    for (const [index, match] of matches.entries()) {
      const walk = reconstructMemoryTransitions(root, match.path);
      const marks = unverifiedFindings(root, { path: match.path, entries: walk, walk });
      const flagged = [...marks.keys()];
      if (flagged.length > 0) matches[index] = { ...match, unverified: flagged };
    }
  }

  // task-171 (`bug-031`): a file the scan could not read is a warning, never the search's failure.
  const warnings = diagnostics.map(formatDiagnostic);
  // task-371 (`dl-215` (A)): the compact record of each match unless `--full`.
  const printed = full === true ? matches : matches.map(compactMemorySearchMatch);
  return matches.length === 0
    ? coreOk({ query, matches: printed, message: NO_MEMORY_SEARCH_MATCHES_MESSAGE }, undefined, warnings)
    : coreOk({ query, matches: printed }, undefined, warnings);
};

/**
 * `wingfoil memory history <id>` params (P1.10, task-049-memory-history). The document id rides the
 * generic bare `ParamsContext.positional` seam (task-026) — spec-008-cli-grammar §7: a command whose
 * noun already scopes the type takes the **bare `<id>`**, never a `<type>:<id>` element-ref, because
 * ids are globally unique per `memory.yaml`'s `id_pattern`. Optional in the type only because the
 * seam itself is: {@link memoryHistoryFn} rejects an absent id as a usage error (exit 2).
 */
export interface MemoryHistoryParams {
  readonly root: string;
  readonly positional?: string;
}

/**
 * One entry of a document's audit trail as `wingfoil memory history` renders it — exactly the four
 * things `P1.10-memory-history.feature` requires of every entry ("author, ISO-8601 timestamp, state
 * change, and reason"), plus the `sha`/`subject`/`operation` that identify the commit it came from.
 *
 * Every field is derived, never stored: `author`/`timestamp` come from git's own `%an`/`%ae`/`%aI`
 * (ADR-007 / P1.2 — the commit supplies the date, never file content), `from`/`to` from the
 * document's own frontmatter `status:` at each commit, and `approver`/`reason` from the commit body's
 * AGENTS.md §5.1 trailers. `author` and `approver` are rendered in that same trailer notation
 * (`Name <email>`, `Name <email> (role)`) because P1.10 exists to read exactly that convention back.
 *
 * Two independently-nullable fields, and neither is ever filled in by inference:
 *
 * - `approver` is `null` unless the commit carries a well-formed `Approver:` line — so it is null on
 *   `add`/`submit` (subject-only by convention) and on `deprecate` (not an approval gate).
 * - `reason` is `null` unless the commit carries a `Reason:` line, read independently of `Approver:`
 *   (`parseCommitReason`) so a `deprecate` reason is not lost with the missing approver.
 *
 * `from` is `null` only on the element's creation entry (no prior state to name) — which is what
 * "1 entry describing the creation" in the feature's edge scenario looks like. `to` is `null` only
 * when the commit genuinely has no document to read — before the element's creation, or after a
 * deletion. It used to be `null` at every commit older than a rename too, which was
 * `bug-080-read-status-at-reads-the-current-path-at-pre-rename-commits` and is fixed: the walk now
 * carries each commit's own path and `reconstructMemoryTransitions` reads at it.
 */
export interface MemoryHistoryEntryView {
  readonly sha: string;
  /** `Name <email>` — git's own author identity for this commit (`%an`/`%ae`). */
  readonly author: string;
  /** ISO-8601 author date (`%aI`, UTC always as `+00:00`), sourced from git, never from the document. */
  readonly timestamp: string;
  /** The AGENTS.md §5.1 verb this commit's subject declares, or `null` if the subject is not in that shape. */
  readonly operation: string | null;
  /** The state before this commit; `null` on the creation entry. */
  readonly from: string | null;
  /** The state this commit put the document in, read from its frontmatter at that commit. */
  readonly to: string | null;
  /** `Name <email> (role)` from the commit's `Approver:` line, or `null` when it carries none. */
  readonly approver: string | null;
  /** The commit's `Reason:` line, or `null` when it carries none. */
  readonly reason: string | null;
  /**
   * The items the commit's `Carries content:` line declares, unescaped (`spec-008` §2, `task-378`, `bug-287`): what a
   * submit brought besides its state move, as recorded — `null` on a pure transition, on every other verb and on a
   * submit written before the line existed. Always present, like `approver` and `reason`.
   */
  readonly carries: readonly string[] | null;
  readonly subject: string;
  /**
   * The WingFoil build that wrote the commit, `<semver> (<sha>)`, from its `WingFoil-Version:` trailer
   * (task-192, `dl-111` Action 3) — `null` when the commit carries none: written by hand, or by a
   * build older than the trailer. Always present, like `approver` and `reason` (approver ruling D5,
   * 2026-10-05).
   */
  readonly wingfoil: string | null;
  /**
   * Present only when the governance checks of `wingfoil verify` flag this commit for the element (`task-378`,
   * `bug-496`, `spec-020` §4.13): each finding's category, check and message, in §3's order. An entry with no such key
   * is one every check verified.
   */
  readonly unverified?: readonly { readonly rule: string; readonly check: string; readonly message: string }[];
  /**
   * Present only when this commit's revision cannot be read (task-171, `bug-188`): why, as the first
   * line of the parse error, or `E_INVALID_FORMAT: <message>` when the revision is written in a newer
   * element format (task-313, `bug-262`). `to` is then `null`, and so is the next entry's `from`.
   */
  readonly unreadable?: string;
}

/** `memory history` success shape: the resolved document (`id` + root-relative `path`) and its full
 * audit trail, oldest first ("the output lists N entries in chronological order"). */
export interface MemoryHistoryResult {
  readonly id: string;
  readonly path: string;
  readonly entries: readonly MemoryHistoryEntryView[];
}

/**
 * `memory history` `CoreOperation.fn` (P1.10, `mutates: false`; spec-006-core-domain-api §3 memory
 * table). Composes two existing primitives and reimplements neither — the git walk, the commit-body
 * parse and the per-commit frontmatter read all belong to `src/memory`:
 *
 * 1. **Argument validation** — an absent (or blank) `<id>` is a usage error: `throw new UsageError`
 *    → exit **2** (spec-008-cli-grammar §4/§5, mapped by `exitCodeForThrow`), the same classification
 *    `dna set`'s missing positional gets. Blank is folded in with absent deliberately: `memory
 *    history ""` supplies a positional that names no document, so reporting it as "not found" would
 *    dress a malformed invocation up as a domain outcome (and print an id-less message).
 * 2. **Load `memory.yaml`** through the same `loadOrError` + `loadMemoryYaml` path every read op uses
 *    — it declares the type `path` patterns that bound the id scan (spec-011: no full-repo walk).
 * 3. **Resolve the id to a document** with task-009's {@link findMemoryDocumentById} — an EXACT
 *    frontmatter-`id` match over the deterministically-sorted document set, never a substring (that
 *    is `memory search`'s job). No match is a domain `NOT_FOUND` (exit 1) with the exact P1.10 message
 *    `document not found: <id>`, returned rather than thrown. A document written in a `format` newer
 *    than this build reads is refused, `VALIDATION` (exit 1) with the `dl-149` `E_INVALID_FORMAT` text
 *    (task-257, `bug-241`); one the lookup passes on its way is a warning. Archived documents are deliberately NOT
 *    excluded: REQ-STATE-06 scopes its exclusion to default *search* results, and explicitly
 *    guarantees an archived element remains "present on disk and in git history" — which is precisely
 *    what this command reads.
 * 4. **Reconstruct + project the trail** with task-015's `reconstructMemoryTransitions` (`git log
 *    --follow` oldest-first + a `git show` per commit for that commit's frontmatter `status`, plus the
 *    `Approver:`/`Reason:` body parse). This function only renames those fields into
 *    {@link MemoryHistoryEntryView}'s user-facing shape; it derives no state, parses no body, and
 *    reads no clock of its own (REQ-SYS-07 — the whole result is a pure function of the repository).
 *
 * A document that exists on disk but has never been committed yields `entries: []` — correctly, not
 * as an error: per ADR-007 git history IS the audit trail, so an uncommitted document has none yet.
 * A git read that fails — a tree git cannot read, an answer past the read buffer — is a `CoreError`
 * `IO` (exit `1`) carrying git's message, never an empty trail (task-142, `bug-072`).
 */
const memoryHistoryFn: CoreFn<unknown, MemoryHistoryResult> = async (params) => {
  const { root, positional: reference } = params as MemoryHistoryParams;
  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  let id = reference;

  const loaded: CoreResult<MemoryYaml> = loadConfigOrError(root, () => loadMemoryYaml(root));
  if (!loaded.ok) return loaded;

  const diagnostics: Diagnostic[] = [];
  let found: ReturnType<typeof findMemoryDocumentById>;
  try {
    found = findMemoryDocumentById(root, loaded.value, id, { onDiagnostic: (diagnostic) => diagnostics.push(diagnostic) });
    if (!found) {
      // Not a full id: a short reference (task-332, `spec-008` §7), over the same working-tree documents. From here
      // the answer carries the element's full id, never the reference.
      const scanned: Diagnostic[] = [];
      const documents = loadMemoryDocuments(root, loaded.value, { onDiagnostic: (diagnostic) => scanned.push(diagnostic) });
      for (const diagnostic of scanned) {
        if (!diagnostics.some((known) => known.file === diagnostic.file)) diagnostics.push(diagnostic);
      }
      const resolution = resolveElementReference(documents, loaded.value, reference);
      if (resolution.kind === 'ambiguous') return coreErr(ambiguousReferenceError(reference, resolution.candidates));
      if (resolution.kind === 'found') {
        found = resolution.document;
        id = String(found.frontmatter.id);
      }
    }
  } catch (error) {
    // The `dl-149` refusal of the element the lookup names (task-257, `bug-241`): a document written in
    // a newer format is not read by today's rules. Any other failure (an unreadable directory) is not
    // that refusal and propagates as it did (review F2).
    if (!isNewerFormatError(error)) throw error;
    return coreErr({
      code: 'VALIDATION',
      message: `cannot read the history of ${id}: its document is written in a newer format: ${error.message}`,
      details: { issues: error.issues },
    });
  }
  if (!found) {
    return coreErr({ code: 'NOT_FOUND', message: `document not found: ${reference}` });
  }

  let transitions: ReturnType<typeof reconstructMemoryTransitions>;
  // task-378 (`bug-496`, `spec-020` §4.13): the checks of `wingfoil verify` over the commits the walk lists, the walk
  // reused — read in the same guard, so a git read that fails is `IO` either way.
  let marks: ReadonlyMap<string, readonly CheckFinding[]>;
  try {
    transitions = reconstructMemoryTransitions(root, found.path);
    marks = unverifiedFindings(root, { path: found.path, entries: transitions, walk: transitions });
  } catch (error) {
    // A git read that failed is `IO`, never an empty trail (task-142, `bug-072`): the walk throws
    // rather than answering "no history" for a history it could not read. Since task-171 the tolerant
    // reconstruction throws nothing else (a revision that does not parse is an entry, `bug-188`), so
    // what reaches here is a `StorageError`.
    return coreErr({ code: 'IO', message: (error as StorageError).message });
  }
  const entries: MemoryHistoryEntryView[] = transitions.map((transition) => ({
    sha: transition.sha,
    author: `${transition.authorName} <${transition.authorEmail}>`,
    timestamp: transition.date,
    operation: transition.operation,
    from: transition.fromState,
    to: transition.toState,
    approver: transition.approval
      ? `${transition.approval.approverName} <${transition.approval.approverEmail}> (${transition.approval.approverRole})`
      : null,
    reason: transition.reason,
    carries: transition.carries,
    subject: transition.subject,
    wingfoil: transition.wingfoil,
    ...(marks.has(transition.sha) ? { unverified: (marks.get(transition.sha) as readonly CheckFinding[]).map(({ rule, check, message }) => ({ rule, check, message })) } : {}),
    ...(transition.unreadable !== undefined ? { unreadable: transition.unreadable } : {}),
  }));

  // task-171: the documents the lookup could not read (`bug-031`), then each revision of this one whose
  // frontmatter does not parse (`bug-188`), named with its commit.
  for (const transition of transitions) {
    if (transition.unreadable !== undefined) {
      // task-371 (`bug-264`, D6 (a)): a revision whose frontmatter does not parse keeps the parse lead; one written in a
      // newer format, which was read and refused, is left out.
      const reason = `${firstLineOf(transition.unreadable)} (at ${transition.sha})`;
      const newer = transition.unreadable.startsWith(`${E_INVALID_FORMAT}: `);
      diagnostics.push(newer ? memoryLeftOutDiagnostic(found.path, reason) : memoryUnreadableDiagnostic(found.path, reason));
    }
  }
  return coreOk({ id, path: found.path, entries }, undefined, diagnostics.map(formatDiagnostic));
};

/**
 * `wingfoil memory submit <id>` params (P1.6, task-045-memory-submit). The document id rides the bare
 * `ParamsContext.positional` seam, per spec-008-cli-grammar §7 (a command whose noun scopes the type
 * takes the bare `<id>`). Optional only because the seam is; an absent id is a usage error.
 */
export interface MemorySubmitParams {
  readonly root: string;
  readonly positional?: string;
}

/** `memory submit` success shape: the document and the transition it went through. */
export interface MemorySubmitResult {
  readonly id: string;
  /** Root-relative path of the submitted document. */
  readonly path: string;
  readonly from: string;
  readonly to: string;
}

/**
 * `memory submit` `CoreOperation.fn` (P1.6, `mutates: true`; spec-006-core-domain-api §3). Submit is
 * "the content is written — move it forward": it commits the document as the author left it, with
 * `status` advanced. Order, every refusal before the single write:
 *
 * 1. **`<id>`** absent or blank → `UsageError` (exit 2), as `memory history` — before the identity
 *    check, so the exit code does not depend on the machine (task-125, `bug-172`).
 * 2. **`requireGitIdentity`** (REQ-SEC-01) — exit 1. Steps 2 and 3 are {@link beginMemoryTransition},
 *    the preamble every transition verb shares (task-132, `bug-142`; `spec-006` §7).
 * 3. **{@link prepareMemoryTransition}** — it resolves the `memory.yaml` and the document committed at
 *    `HEAD` itself (task-091, `dl-080` (B); task-247, `bug-187`); no committed machine, an unreadable one, not found, unknown type,
 *    invalid state, or an illegal transition, each a `CoreResult.error` (exit 1); an illegal one
 *    carries the pinned `illegal transition <from> -> <to> for type '<type>'` (`dl-032`, P1.6 sc.2).
 * 5. **{@link checkMemorySubmit}** — the one function `memory validate` calls too (task-372, W1-R5): the required
 *    fields (spec-010 validation rules) — `title` and every `template.frontmatter.required` field must be non-empty,
 *    else `VALIDATION` `missing required field on submit: <fields>` (exit 1); a field the type lists in
 *    `template.frontmatter.not_applicable_allowed` may hold `"n/a — <reason>"`, a not-applicable value anywhere else,
 *    or one with no reason, is `VALIDATION` `not-applicable value on submit: …` naming the field (`dl-124`,
 *    task-168) — then the rendering and its pre-write checks, `commitMemoryTransition`'s checks 1 to 3 — then, last, the
 *    secret scan of the rendered document (task-405, `dl-194`, `spec-022` §2): a blocking finding is `VALIDATION`
 *    (exit 1), a warning finding rides the success warnings.
 * 6. **Edit + commit** — `status` set to the target and `rejection_reason` removed (spec-010 field-write
 *    ownership; every other byte kept), then one commit scoped to that file, subject
 *    `wf(<type>): submit <id>` with no bracket (spec-004 §4.3, `dl-054`) and, when the author's edits
 *    ride along, one body line `Carries content: …` naming them (`describeSubmitContent`; task-209,
 *    `dl-106` W1 (a), `spec-008` §2); a pure transition has no body. The rendered document is
 *    re-parsed first (`commitMemoryTransition`'s post-condition: `status` is the target, no
 *    `rejection_reason`, nothing else changed); a failure is `VALIDATION` (exit 1) with nothing written. No `--reason`: spec-008 §2
 *    requires it only on the approval gates (`dl-027`).
 */
const memorySubmitFn: CoreFn<unknown, MemorySubmitResult> = async (params) => {
  const { root, positional: reference } = params as MemorySubmitParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }

  const prepared = beginMemoryTransition(root, reference, 'submit', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value; // the element's full id, whatever reference the verb was given (task-332)
  const { type, path, from, to } = prepared.value;

  // Rows 6–7 of `memory submit`'s checks — the required fields, the rendering and its pre-write checks — are the one
  // function `memory validate` calls too (task-372, W1-R5): a change to them reaches both commands.
  const checked = checkMemorySubmit(root, prepared.value);
  if (!checked.ok) return checked;
  const { rendered } = checked.value;
  // The secret scan's warnings (task-405, `dl-194`) ride the success warnings, once.
  const warnings = [...prepared.value.warnings, ...checked.value.warnings];

  // The subject stays plain (`dl-054`, ruling R20); the body declares the content the commit carries beyond the state
  // move ({@link submitCarries}). A pure transition gets no body line.
  const carries = submitCarries(root, prepared.value, rendered);
  const message = formatMemoryCommitMessage({ type, op: 'submit', ids: [id], carries });
  // `carries-content`: submit is the ONE verb entitled to bring the author's body and required fields
  // into its commit (spec-010's field-write ownership row), so it is not guarded against a modified
  // working tree and its commit need not differ from HEAD~1 by `status` alone (task-088, bug-076 AC4).
  const committed = commitMemoryTransition(root, prepared.value, rendered, message, { [REJECTION_REASON_FIELD]: undefined }, 'carries-content', warnings);
  if (!committed.ok) return committed;
  return coreOk({ id, path, from, to }, { sha: committed.value, message }, warnings);
};

/**
 * The `Carries content:` items of a submit commit (task-209, `dl-106` W1 (a), `spec-008` §2): the author's edits the
 * rendering carries beyond the state move, measured against the document committed at the sha the transition was
 * decided at (`describeSubmitContent`). It words the commit body and refuses nothing.
 *
 * `describeSubmitContent` compares line-ending-normalized text; whether the line endings change the blob is git's
 * answer, after its own filters (`core.autocrlf`, `.gitattributes`; review F1). It is asked whatever else changed
 * (re-review 1): against the rendered committed copy when nothing else did, otherwise against this rendering written
 * in the committed document's line endings.
 */
function submitCarries(root: string, prepared: PreparedMemoryTransition, rendered: string): string[] {
  const { path, content, to } = prepared;
  const committedContent = readPathAtRev(root, prepared.sha, path);
  const described = describeSubmitContent(committedContent, content, to);
  let lineEndingsChanged = false;
  if (committedContent !== null) {
    const baseline =
      described.length === 0 ? renderSubmitDocument(committedContent, to) : withLineEndingsOf(rendered, committedContent);
    lineEndingsChanged = !storesAsBlob(root, path, rendered, baseline);
  }
  return lineEndingsChanged ? [...described, LINE_ENDINGS_ITEM] : described;
}

/**
 * `wingfoil memory approve <id> --reason <text>` params (P1.7, task-046-memory-approve). The document
 * id rides the bare `ParamsContext.positional` seam (spec-008-cli-grammar §7) and `--reason` the
 * value-bearing `options` seam (`./registry.ts`), the same one `memory add` reads `--type`/`--title`
 * from. Both are optional only because the seams are; {@link memoryApproveFn} refuses either absent.
 */
export interface MemoryApproveParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
}

/** One document's transition, as `memory approve` reports the one its `supersedes:` trigger fired. */
export interface MemorySupersededResult {
  readonly id: string;
  /** Root-relative path of the superseded document. */
  readonly path: string;
  readonly from: string;
  /** Always `superseded`. */
  readonly to: string;
}

/** `memory approve` success shape: the document and the transition it went through. */
export interface MemoryApproveResult {
  readonly id: string;
  /** Root-relative path of the approved document. */
  readonly path: string;
  readonly from: string;
  readonly to: string;
  /**
   * Present only when the approval fired the `supersedes:` trigger (task-162): the element the
   * approved one's `supersedes:` names, moved into `superseded` by a second, `finalize` commit.
   */
  readonly superseded?: MemorySupersededResult;
}

/**
 * `memory approve` `CoreOperation.fn` (P1.7, `mutates: true`; spec-006-core-domain-api §3). Approve is
 * the approval gate: it advances `status` across a `gates` edge and records **who** approved, **when**
 * and **why** — identity and reason in the commit body, the ISO-8601 timestamp supplied by git itself
 * (P1.2/P1.10), never written into the message. Order, every refusal before the single write, so
 * "the state is unchanged" (P1.7 sc.2/sc.3) holds by construction:
 *
 * 1. **`<id>`** absent or blank → `UsageError` (exit 2), as `memory submit`/`memory history`.
 * 2. **`requireReason`** (REQ-SEC-04, task-041) → `UsageError` `missing required argument: --reason`
 *    (exit 2, P1.7 sc.2). Placed before any file is read, so an omitted reason touches nothing. Both
 *    usage checks precede the identity check (task-125, `bug-172`).
 * 3. **`requireGitIdentity`** (REQ-SEC-01) — exit 1. Steps 3 and 4 are {@link beginMemoryTransition}
 *    (task-132, `bug-142`; `spec-006` §7), which reads the identity ONCE: step 6 authorizes it, the
 *    `Approver:` line names it, and the commit is authored as it (`--author`), so the three can never
 *    name different principals (`bug-149`).
 * 4. **{@link prepareMemoryTransition}** — it resolves the `memory.yaml` and the document committed at
 *    `HEAD` itself (task-091, `dl-080` (B); task-247, `bug-187`); no committed machine, an unreadable one, not found, unknown type,
 *    invalid state, or an illegal transition, each a `CoreResult.error` (exit 1); an illegal one
 *    carries the pinned `illegal transition <from> -> <to> for type '<type>'` (`dl-032`), whose `<to>`
 *    is `(none)`: `approve` reaches nothing from `<from>` (task-181, `bug-165`).
 * 6. **`requireApprovalAuthority`** (REQ-SEC-03, task-040) — exit 1 with
 *    `user not authorized to approve type '<type>'` (P1.7 sc.3). It runs after step 5 because its
 *    message interpolates the document's type, which is only knowable once the document is located,
 *    and `findMemoryDocumentByIdAtRev` at `HEAD` is a full scan of the registered content roots —
 *    resolving the type twice would double the cost of every approve. Nothing is weakened by the order: the authority
 *    *decision* depends on nothing step 5 computes (adr-006 fixes one uniform `approver` role, keyed
 *    on the git identity), and step 5 writes nothing. It reads the roles from the **committed**
 *    `.wingfoil/dna.yaml` and resolves that file itself (task-090, `bug-079`) — which is why no
 *    `loadDnaYaml` call precedes it here: an uncommitted grant must not be able to reach this
 *    decision, and the way to guarantee that is to leave the caller nothing to pass.
 * 7. **Edit + commit** — `status` set to the target and **nothing else** (spec-010 field-write
 *    ownership: approve changes only `status`; approver and reason live in the commit message). One
 *    commit scoped to that file, subject `wf(<type>): approve <id> [<from> → <to>]` with the mandatory
 *    `Approver:` / `Reason:` body (AGENTS.md §5.1; `dl-054` confines the bracket to the
 *    approver-gated verbs, which is why `memory submit` has none). `commitMemoryTransition` re-parses
 *    the rendered frontmatter first and refuses (exit 1, nothing written) unless `status` is the
 *    target and no other field's value moved — which is exactly spec-010's "only `status`" rule, so
 *    no extra `expected` entry is needed here.
 * 8. **The `supersedes:` trigger** (task-162, `dl-065` Q1.1; {@link prepareSupersede}). When the target
 *    is the `waiting` state whose forward edge leads to `superseded` (`adr` `accepted`, `tech-spec`
 *    `approved`) and the document's committed `supersedes:` names an element, that element is
 *    resolved at the same `HEAD` sha, and refused (exit `1`) when it is missing, of another type, not
 *    in that state, or not writable as a status change. This runs after step 6 and before step 7's
 *    write, and both documents pass `checkMemoryTransition` before either is written, so a refusal
 *    leaves the repository as it was. The approve commit comes first; then a second commit, scoped
 *    to the superseded document, `wf(<type>): finalize <A> [<state> → superseded]`, with a `Reason:`
 *    citing the approve sha and no `Approver:` line (`spec-008` §2). The result reports both; its
 *    `commit` is the approve's.
 */
const memoryApproveFn: CoreFn<unknown, MemoryApproveResult> = async (params) => {
  const { root, positional: reference, options } = params as MemoryApproveParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  const reason = requireReason(options, { approval: true });

  const prepared = beginMemoryTransition(root, reference, 'approve', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value; // the element's full id, whatever reference the verb was given (task-332)
  const { type, path, content, from, to } = prepared.value;

  const agent = prepared.value.agent;
  const authorized = requireApprovalAuthority(root, type, prepared.value.identity, agent, 'memory approve');
  if (!authorized.ok) return authorized;

  const supersede = prepareSupersede(root, prepared.value);
  if (!supersede.ok) return supersede;
  const superseded = supersede.value;

  const { name, email } = prepared.value.identity;
  const message = formatMemoryCommitMessage({
    type,
    op: 'approve',
    ids: [id],
    transition: { from, to },
    approver: { name, email, role: APPROVER_ROLE },
    reason,
  });
  const rendered = setFrontmatterField(content, 'status', to);
  let renderedSuperseded = '';
  if (superseded !== null) {
    // Both documents are checked before either is written, so a refusal of the second leaves the
    // first unwritten too (task-162). The approved one is checked again by its own commit below.
    renderedSuperseded = setFrontmatterField(superseded.content, 'status', superseded.to);
    const checkedApproved = checkMemoryTransition(root, prepared.value, rendered);
    if (!checkedApproved.ok) return checkedApproved;
    const checkedSuperseded = checkMemoryTransition(root, superseded, renderedSuperseded);
    if (!checkedSuperseded.ok) {
      return coreErr({
        ...checkedSuperseded.error,
        message: `cannot approve ${id}: its supersedes: field names ${superseded.id}, which cannot be superseded: ${checkedSuperseded.error.message}`,
      });
    }
  }
  // Both lookups read the same HEAD sha in path order; a file unreadable to both is named once. Known
  // before the first commit, so a dry run, which stops there, reports them too (task-210 review, F4).
  const warnings = superseded === null ? prepared.value.warnings : [...new Set([...prepared.value.warnings, ...superseded.warnings])];
  const committed = commitMemoryTransition(root, prepared.value, rendered, message, {}, 'declared-fields-only', warnings);
  if (!committed.ok) return committed;
  if (superseded === null) return coreOk({ id, path, from, to }, { sha: committed.value, message }, warnings);

  const finalizeMessage = formatMemoryCommitMessage({
    type,
    op: 'finalize',
    ids: [superseded.id],
    transition: { from: superseded.from, to: superseded.to },
    reason: supersedeReason(id, committed.value),
  });
  let finalized: CoreResult<string>;
  let wasUndone = false;
  let undoDetail: string | undefined;
  let writeProblem: string | undefined;
  const writeBack = (): void => {
    try {
      writeDocument(join(root, superseded.path), renderedSuperseded);
      writeProblem = undefined;
    } catch (error) {
      writeProblem = withoutRoot(root, error instanceof Error ? error.message : String(error)).replace(/^Error: /, '');
    }
  };
  try {
    const outcome = commitMemoryTransitionOutcome(root, superseded, renderedSuperseded, finalizeMessage);
    finalized = outcome.result;
    wasUndone = outcome.undone;
    undoDetail = outcome.detail;
  } catch (error) {
    // A refused commit is worded from its parts, without the primitive's "the working tree and the index
    // are as they were": the next statement makes the working tree differ on purpose (task-210 review,
    // F5). Any other error keeps `String`'s `name: message`.
    finalized = coreErr({ code: 'IO', message: commitFailureSummary(error) });
    // The commit primitive put the file back when git refused the commit (task-210, `bug-217`); the
    // recovery below commits the file as it stands, so write the finalized status into it again — the
    // one write here meant to outlive a failed commit, because the approve has already happened.
    writeBack();
  }
  if (!finalized.ok) {
    // Reachable only when git itself fails between the two commits (a hook, a full disk): every
    // refusal was checked above. The approve stays — rewriting a commit behind the user's back is
    // worse (dl-035) — so say exactly what is left to do.
    // A second commit the scope check undid (task-393, `bug-494`) restored the file: write the finalized status again,
    // and leave out the clause saying the working tree is as it was, which is no longer true.
    if (wasUndone) writeBack();
    const reason = (wasUndone && undoDetail !== undefined ? undoDetail : finalized.error.message).trim();
    // A guarded write: when the file cannot be written, say so, with the cause relative to the root (task-393, third review).
    const state =
      writeProblem === undefined
        ? `Its status is written in the working tree (${superseded.path}). `
        : `Its status could not be written in the working tree (${superseded.path}: ${writeProblem}); set \`status: ${superseded.to}\` in that file first. `;
    return coreErr({
      ...finalized.error,
      message:
        `${id} was approved in ${committed.value}, but the commit moving ${superseded.id} to ${superseded.to} failed: ` +
        `${reason}. ${writeProblem === undefined ? '' : `The approve stays committed in ${committed.value}. `}${state}` +
        `Complete the pair by committing that file alone, from the repository root:\n\n` +
        // `--cleanup=whitespace`, as `commitPaths` passes it (bug-051, task-192 review): under the
        // operator's `commit.cleanup=strip` a reason line opening with `#` would otherwise be lost.
        `git commit --only --cleanup=whitespace -F - -- ${superseded.path} <<'EOF'\n${finalizeMessage}\nEOF`,
    });
  }
  return coreOk(
    {
      id,
      path,
      from,
      to,
      superseded: { id: superseded.id, path: superseded.path, from: superseded.from, to: superseded.to },
    },
    { sha: committed.value, message },
    warnings,
  );
};

/**
 * `wingfoil memory reject <id> --reason <text>` params (P1.8, task-047-memory-reject). The id rides
 * the bare `ParamsContext.positional` seam (spec-008-cli-grammar §7 names
 * `memory reject <id> --reason ...` explicitly); the reason rides task-020's value-bearing
 * `ParamsContext.options` seam, exactly as `memory add`'s `--type`/`--title` do. Both are optional
 * here only because the seams are — {@link memoryRejectFn} refuses either absence as a usage error
 * (exit `2`).
 */
export interface MemoryRejectParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
}

/** `memory reject` success shape: the document, the transition it went through, and the reason recorded. */
export interface MemoryRejectResult {
  readonly id: string;
  /** Root-relative path of the rejected document. */
  readonly path: string;
  readonly from: string;
  readonly to: string;
  /** The `--reason` text, exactly as given — the same string written to frontmatter and to the commit body. */
  readonly reason: string;
}

/**
 * `memory reject` `CoreOperation.fn` (P1.8, `mutates: true`; spec-006-core-domain-api §3) — the FIRST
 * approver-gated verb, so the first operation that enforces REQ-SEC-03 (role authority) and REQ-SEC-04
 * (mandatory reason) and the first to emit a commit with a `[from → to]` subject bracket and an
 * `Approver:`/`Reason:` body (`dl-054-submit-commit-subject-bracket`, AGENTS.md §5.1). Order, every
 * refusal before the single write:
 *
 * 1. **`<id>`** absent or blank → `UsageError` (exit `2`), as `memory submit`.
 * 2. **`requireReason`** (REQ-SEC-04, task-041-mandatory-reason-on-verbs) → `UsageError`
 *    `missing required argument: --reason` (exit `2`, P1.8 sc.3). Both usage checks precede the
 *    identity check (task-125, `bug-172`).
 * 3. **`requireGitIdentity`** (REQ-SEC-01) — exit `1`. Steps 3 and 4 are {@link beginMemoryTransition}
 *    (task-132, `bug-142`; `spec-006` §7).
 * 4. **{@link prepareMemoryTransition}** with op `reject`, against the `memory.yaml` and the document
 *    committed at `HEAD` (task-091, `dl-080` (B); task-247, `bug-187`) — no committed machine, an unreadable one, not found,
 *    unknown type, invalid state, or an illegal transition (the document is in no `gates`
 *    state), each a `CoreResult.error` at exit `1` carrying `dl-032`'s pinned contract message. The
 *    target is the type's `gates.<from>.reject` value, taken verbatim (`spec-001`), so it need not be
 *    a `sequence` member.
 * 5. **{@link requireApprovalAuthority}** (REQ-SEC-03) — exit `1` with
 *    `user not authorized to approve type '<type>'`. It runs AFTER step 4 because that message names
 *    the element **type**, which is a fact of the document and is known only once the document has
 *    been located; nothing is written in steps 1-5, so "the state is unchanged" holds either way. The
 *    roles come from the **committed** `.wingfoil/dna.yaml`, which that function resolves itself
 *    (task-090, `bug-079`): `reject` is an approval gate and records the same `Approver:` line, so it
 *    takes the same baseline as `approve`, by construction rather than by remembering to.
 * 6. **Edit + commit** — `status` set to the reject target and `rejection_reason` to the reason
 *    verbatim (spec-010 field-write ownership: reject is the one verb that writes two fields), then
 *    one commit scoped to that file. `commitMemoryTransition`'s post-condition re-parses the rendered
 *    document and refuses (`VALIDATION`, exit `1`, nothing written) unless `status` AND
 *    `rejection_reason` hold their expected values and no other field moved.
 *
 * The `Approver:` identity is the one step 3 resolved — the same value step 5 checked and the commit
 * is authored as (`--author`, task-132, `bug-149`), so the body line can never disagree with the
 * attribution (adr-001/adr-006) — under the `APPROVER_ROLE` the authority was exercised as.
 */
const memoryRejectFn: CoreFn<unknown, MemoryRejectResult> = async (params) => {
  const { root, positional: reference, options } = params as MemoryRejectParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  const reason = requireReason(options, { approval: true });

  const prepared = beginMemoryTransition(root, reference, 'reject', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value; // the element's full id, whatever reference the verb was given (task-332)
  const { type, path, from, to, content } = prepared.value;

  const agent = prepared.value.agent;
  const authorized = requireApprovalAuthority(root, type, prepared.value.identity, agent, 'memory reject');
  if (!authorized.ok) return authorized;

  const { name, email } = prepared.value.identity;
  const message = formatMemoryCommitMessage({
    type,
    op: 'reject',
    ids: [id],
    transition: { from, to },
    approver: { name, email, role: APPROVER_ROLE },
    reason,
  });
  const rendered = renderRejectDocument(content, to, reason);
  const committed = commitMemoryTransition(root, prepared.value, rendered, message, { [REJECTION_REASON_FIELD]: reason });
  if (!committed.ok) return committed;
  return coreOk({ id, path, from, to, reason }, { sha: committed.value, message }, prepared.value.warnings);
};

/**
 * `wingfoil memory deprecate <id> [--reason <text>]` params (P1.9, task-048-memory-deprecate). The id
 * rides the bare `ParamsContext.positional` seam (`spec-008-cli-grammar` §7 names
 * `memory deprecate <id>` explicitly); the reason rides task-020's value-bearing
 * `ParamsContext.options` seam. Unlike `memory reject`'s, this `--reason` is genuinely OPTIONAL —
 * `spec-008` §2 ("optional elsewhere (e.g. `memory deprecate`)") and
 * `dl-027-req-sec-04-deprecate-reason-scope` option (a), which narrowed REQ-SEC-04 to the approval
 * gates — so {@link memoryDeprecateFn} reads it directly and never calls `requireReason`.
 */
export interface MemoryDeprecateParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
}

/** `memory deprecate` success shape: the document, the edge it took, and the reason if one was given. */
export interface MemoryDeprecateResult {
  readonly id: string;
  /** Root-relative path of the deprecated document — still present in the repository (P1.9 sc.1). */
  readonly path: string;
  readonly from: string;
  readonly to: string;
  /** The `--reason` text exactly as given, or `undefined` when the optional flag was omitted. */
  readonly reason?: string;
}

/**
 * `memory deprecate` `CoreFn` (P1.9, `mutates: true`; spec-006-core-domain-api §3) — the retire verb.
 * It rides `spec-001-memory-yaml-schema`'s **implicit wildcard edge**: `deprecated` is "a built-in
 * wildcard edge from *any* state to a reserved `deprecated` state, always legal", never declared in a
 * type's `sequence`/`gates`/`waiting`. The target therefore comes from the engine
 * (`prepareMemoryTransition` → `resolveTypeTransition`, itself resolved from `memory.yaml`), never
 * from a literal here — so this one function retires a `task` sitting in a `waiting` state, an
 * `accepted` `adr`, a terminal `decision-log`, and a type that falls back to `defaults.states`, with
 * no per-type branch. (`adr`/`tech-spec`'s `superseded` is NOT this verb's target: it is a `waiting`
 * edge fired by a later element's `supersedes:` field when that element is approved — see
 * `SUPERSEDED_STATE` in `src/memory/state-machine.ts`, `./memory-supersede.ts` (task-162) and
 * task-048's Execution Notes, decision D1. A `superseded` element can still be deprecated.)
 *
 * Order, every refusal before the single write:
 *
 * 1. **`<id>`** absent or blank → `UsageError` (exit `2`), as `memory submit`/`memory reject`; so is a
 *    `--reason` that is given but blank, carrying a control character other than tab or newline, or
 *    trailer-shaped (`optionalReason`). Both precede the identity check (task-125, `bug-172`).
 * 2. **`requireGitIdentity`** (REQ-SEC-01) — exit `1`. Steps 2 and 3 are {@link beginMemoryTransition}
 *    (task-132, `bug-142`; `spec-006` §7).
 * 3. **{@link prepareMemoryTransition}** with op `deprecate`, against the `memory.yaml` and the
 *    document committed at `HEAD` (task-091, `dl-080` (B); task-247, `bug-187`) — no committed machine, an unreadable one, not found,
 *    unknown type, or a `status` that is not a state of the type, each a
 *    `CoreResult.error` (exit `1`). There is no illegal-transition branch: the wildcard edge is legal
 *    from every state.
 * 4. **Already-deprecated guard** (P1.9 sc.3) — `VALIDATION` `document already deprecated: <id>`
 *    (exit `1`), state unchanged. It lives here rather than in the state machine because the engine
 *    must keep the edge legal from *any* state; the condition is expressed as "the document is
 *    already AT the resolved target", so it never hard-codes a state name.
 * 5. **Edit + commit** — `status` set to the target and **nothing else** (spec-010 field-write
 *    ownership: this verb is `status`-only, so `rejection_reason` and every other field survive
 *    untouched — enforced, not assumed, by `commitMemoryTransition`'s re-parse post-condition, which
 *    refuses the write if any unowned field moved). One commit scoped to that file, subject
 *    `wf(<type>): deprecate <id> [<from> → deprecated]` (`dl-054` / `spec-004` §4.3: the bracket
 *    belongs to `approve`/`reject`/`deprecate`), with a `Reason:` body line **only** when `--reason`
 *    was given.
 *
 * Deliberately absent: no `Approver:` line and no `requireApprovalAuthority` call. `deprecate` is not
 * an approval gate — REQ-SEC-03's Fit Criterion is scoped to an *approve* attempt, and REQ-SEC-04's
 * own Traceability line (as amended by `dl-027`) says so in as many words: "`memory deprecate` is not
 * an approval gate (no `Approver:` line, no authority check)". `memory history` (P1.10) already reads
 * that shape back — it parses `Reason:` independently of `Approver:` for exactly this verb.
 */
const memoryDeprecateFn: CoreFn<unknown, MemoryDeprecateResult> = async (params) => {
  const { root, positional: reference, options } = params as MemoryDeprecateParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  // `--reason` is optional here (`dl-027`), but a reason that IS given must be recordable in the
  // trailer — blank, carrying a control character other than tab or newline, or trailer-shaped is a
  // usage error at exit 2, before anything is read or written (`dl-067` clauses 1 and 4 as amended;
  // `bug-042` F2/F3, whose amendment makes THIS verb the exploitable one).
  const reason = optionalReason(options);

  const prepared = beginMemoryTransition(root, reference, 'deprecate', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value; // the element's full id, whatever reference the verb was given (task-332)
  const { type, path, from, to, content } = prepared.value;
  if (from === to) {
    return coreErr({ code: 'VALIDATION', message: `document already deprecated: ${id}` });
  }

  const message = formatMemoryCommitMessage({ type, op: 'deprecate', ids: [id], transition: { from, to }, reason });
  const rendered = setFrontmatterField(content, 'status', to);
  const committed = commitMemoryTransition(root, prepared.value, rendered, message);
  if (!committed.ok) return committed;
  return coreOk({ id, path, from, to, reason }, { sha: committed.value, message }, prepared.value.warnings);
};

/**
 * `wingfoil memory park <id> --reason <text>` params (task-180, `dl-110` P1 (a)). The id rides the bare
 * `ParamsContext.positional` seam (`spec-008-cli-grammar` §7) and `--reason` the value-bearing
 * `options` seam. Both are optional only because the seams are; {@link memoryParkFn} refuses either
 * absent.
 */
export interface MemoryParkParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
}

/** `memory park` success shape: the document, the return edge it took, and the reason recorded. */
export interface MemoryParkResult {
  readonly id: string;
  /** Root-relative path of the parked document. */
  readonly path: string;
  readonly from: string;
  /** The `returns.<from>` target of the type's machine. */
  readonly to: string;
  /** The `--reason` text, exactly as given. */
  readonly reason: string;
}

/**
 * `memory park` `CoreOperation.fn` (task-180, `mutates: true`; `dl-110` P1 (a)) — return a started
 * element to an earlier state along its type's declared `returns` edge (`spec-001`), e.g. a `task` from
 * `in-progress` back to `backlog`. Returning is not rejecting (`dl-110` Rationale): the commit says the
 * work is not being done now, not that it was wrong, so `memory history` keeps the two apart. Order,
 * every refusal before the single write (`spec-006` §7):
 *
 * 1. **`<id>`** absent or blank, then **`requireReason`** (`dl-067`) → `UsageError` (exit `2`), before
 *    the identity is read (task-125, `bug-172`). The reason is mandatory: a park records why.
 * 2. **{@link beginMemoryTransition}** with op `park` — identity (REQ-SEC-01), then the document and
 *    its edge at `HEAD` (`dl-080`): a state with no `returns` edge is `INVALID_TRANSITION` with the
 *    `dl-032` contract message (exit `1`). A WIP limit declared on the target state does not refuse a
 *    park: a return along a `returns` edge takes no slot check (`dl-156` Q2 (i), task-274).
 * 3. **Edit + commit** — `status` set to the target and nothing else (`spec-010` field-write ownership,
 *    enforced by `commitMemoryTransition`'s post-condition), one commit scoped to that file:
 *    `wf(<type>): park <id> [<from> → <to>]` with a `Reason:` block (`spec-008` §2).
 *
 * Deliberately absent: no `Approver:` line and no authority check. A park is a scheduling decision, not
 * an approval gate; `dl-110` names no approver for it. What parking does to the work around the element
 * under `dev-loop` (the task's worktree, its bugs' `sync_state`) is `dl-110` P2, owned by the workflow,
 * not by this verb.
 */
const memoryParkFn: CoreFn<unknown, MemoryParkResult> = async (params) => {
  const { root, positional: reference, options } = params as MemoryParkParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  const reason = requireReason(options);

  const prepared = beginMemoryTransition(root, reference, 'park', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value; // the element's full id, whatever reference the verb was given (task-332)
  const { type, path, from, to, content } = prepared.value;

  const message = formatMemoryCommitMessage({ type, op: 'park', ids: [id], transition: { from, to }, reason });
  const rendered = setFrontmatterField(content, 'status', to);
  const committed = commitMemoryTransition(root, prepared.value, rendered, message);
  if (!committed.ok) return committed;
  return coreOk({ id, path, from, to, reason }, { sha: committed.value, message }, prepared.value.warnings);
};

/** `memory resume` success shape: the document, the side state it left and the state it returned to. */
export type MemoryResumeResult = MemoryParkResult;

/**
 * `memory resume` `CoreOperation.fn` (task-402, `mutates: true`; `dl-224` (a), D4 (a)) — leave a side state
 * (`side`, `spec-001`) back to its `from` state, the way `memory park` entered it. The same order as
 * {@link memoryParkFn}: `<id>` then `--reason` (`UsageError`, exit `2`), then {@link beginMemoryTransition}
 * with op `resume` (a state that is no side state is `INVALID_TRANSITION`, exit `1`; the state entered takes
 * the WIP slot check of any forward move), then `status` set to the target and nothing else, one commit
 * `wf(<type>): resume <id> [<from> → <to>]` with a `Reason:` block (`spec-008` §2). No `Approver:` line and
 * no authority check: it has the authority of `park`, so an agent may run it.
 */
const memoryResumeFn: CoreFn<unknown, MemoryResumeResult> = async (params) => {
  const { root, positional: reference, options } = params as MemoryParkParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  const reason = requireReason(options);

  const prepared = beginMemoryTransition(root, reference, 'resume', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value;
  const { type, path, from, to, content } = prepared.value;

  const message = formatMemoryCommitMessage({ type, op: 'resume', ids: [id], transition: { from, to }, reason });
  const rendered = setFrontmatterField(content, 'status', to);
  const committed = commitMemoryTransition(root, prepared.value, rendered, message);
  if (!committed.ok) return committed;
  return coreOk({ id, path, from, to, reason }, { sha: committed.value, message }, prepared.value.warnings);
};

/**
 * `wingfoil memory amend <id> --reason <text>` params (task-127, `dl-108`). The id rides the bare
 * `ParamsContext.positional` seam (`spec-008-cli-grammar` §7) and `--reason` the value-bearing
 * `options` seam, as on `memory approve`. Both are optional only because the seams are;
 * {@link memoryAmendFn} refuses either absent.
 */
export interface MemoryAmendParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
}

/** `memory amend` success shape: the document and its unchanged state, as the `[s → s]` bracket records it. */
export interface MemoryAmendResult {
  readonly id: string;
  /** Root-relative path of the amended document. */
  readonly path: string;
  readonly from: string;
  /** Always equal to `from`: an amendment moves no state. */
  readonly to: string;
}

/**
 * `memory amend` `CoreOperation.fn` (task-127, `mutates: true`; `dl-108` A1 (a), A2 (i), A3). It
 * records the author's uncommitted edit of one document as an amendment: one commit, that file only,
 * `status` untouched, under an approver's name. It is the verb for a correction to an element no
 * transition verb can move (an `approved` tech-spec, a `ready` decision-log). Order, every refusal
 * before the single write:
 *
 * 1. **`<id>`** absent or blank, then **`requireReason`** (`dl-067`) → `UsageError` (exit `2`), before
 *    anything is read. Both precede the identity check (task-125, `bug-172`), as on `approve`.
 * 2. **`requireGitIdentity`** (REQ-SEC-01) — exit `1`. Step 2 and the lookup in step 3 are
 *    {@link beginMemoryTransition} (task-132, `bug-142`; `spec-006` §7); the identity it returns is
 *    the one step 4 authorizes, the `Approver:` line names and the commit is authored as.
 * 3. **{@link prepareMemoryTransition}** with op `amend` — the document located at `HEAD`, its type and
 *    state resolved against the `memory.yaml` committed there (`dl-080` (B); task-247, `bug-187`), its
 *    content taken from the working tree; its target is its own
 *    state, so no illegal-transition refusal exists for this verb. Then
 *    {@link requireConfinedWriteTarget} (REQ-SEC-06): a document outside the project, or one that is
 *    itself a symbolic link, is refused before any question about its content.
 * 4. **{@link requireApprovalAuthority}** (REQ-SEC-03, `dl-108` A2 (i)) — the same check and message
 *    as `approve`, from the committed `dna.yaml`; exit `1`. It runs as soon as the type is known
 *    (step 3), the same place `approve` runs it, so a caller without authority learns nothing about
 *    the edit (task-127 review F6).
 * 5. **{@link requireAmendableType}** — the committed entry must declare `amendable: true`
 *    (`dl-108` A3, `spec-001`); exit `1`.
 *    Then **{@link requireReadableScaffold}**: the type's scaffold committed at `HEAD`, which step 6
 *    reads, must be one `memory add` would read — a newer or malformed `format` is refused with
 *    `memory add`'s message (`dl-149`; task-257, `bug-243`); exit `1`.
 * 6. **{@link requireAmendableEdit}** — the document must be committed at `HEAD`, carry a change, and
 *    leave every field the type's {@link amendReservedFields} lists as committed (`spec-010` §
 *    Field-write ownership: `release` only where the committed scaffold declares it, task-170);
 *    exit `1`, naming the field. Then {@link requireRequiredFieldsKept}: past the initial
 *    state, `title` and the type's required fields must stay non-empty (`spec-010` § Validation
 *    rules); exit `1`, naming the field.
 * 7. **The secret scan** (task-405, `dl-194`, `spec-022` §2) — {@link scanDocumentForSecrets} on the amended document, after
 *    every check above, so each of their refusals wins; a blocking finding is `VALIDATION` (exit `1`), a warning finding
 *    rides the success warnings. `memory amend` keeps its own call: it has no `memory validate` counterpart.
 * 8. **Commit** — {@link commitMemoryTransition} under `carries-content`, the scope `memory submit`
 *    uses: the working-tree bytes are the content of record, so they are written back unchanged and
 *    committed as that one path. `commitPaths` stages only that path, so other modified or staged
 *    files stay where they are (`bug-027`); the post-condition checks that the commit holds only that
 *    path and that `status` is the unchanged state (`bug-076`). Subject
 *    `wf(<type>): amend <id> [<s> → <s>]` with the `Approver:` / `Reason:` body (`spec-008` §2).
 */
const memoryAmendFn: CoreFn<unknown, MemoryAmendResult> = async (params) => {
  const { root, positional: reference, options } = params as MemoryAmendParams;

  if (reference === undefined || reference.trim().length === 0) {
    throw new UsageError(missingOperandReason('id'));
  }
  const reason = requireReason(options, { approval: true });

  const prepared = beginMemoryTransition(root, reference, 'amend', { resolveReference: true });
  if (!prepared.ok) return prepared;
  const { id } = prepared.value; // the element's full id, whatever reference the verb was given (task-332)
  const { memoryYaml, type, path, content, frontmatter, from, to } = prepared.value;

  // Before any question about the edit: is this file the project's to write at all (REQ-SEC-06,
  // `bug-117`/`bug-120`)? The other verbs ask it first inside `commitMemoryTransition`; `amend` asks
  // it here too, because its own checks read the document against `HEAD`, and a symlinked document
  // would otherwise be refused for a field change it never made.
  const confined = requireConfinedWriteTarget(root, path, 'write');
  if (!confined.ok) return confined;
  const agent = prepared.value.agent;
  const authorized = requireApprovalAuthority(root, type, prepared.value.identity, agent, 'memory amend');
  if (!authorized.ok) return authorized;

  const amendable = requireAmendableType(memoryYaml, type);
  if (!amendable.ok) return amendable;
  const scaffold = requireReadableScaffold(root, memoryYaml, type);
  if (!scaffold.ok) return scaffold;
  const edit = requireAmendableEdit(root, id, path, content, amendReservedFields(root, memoryYaml, type));
  if (!edit.ok) return edit;
  const filled = requireRequiredFieldsKept(memoryYaml, type, from, frontmatter);
  if (!filled.ok) return filled;

  // task-405 (`dl-194`, `spec-022` §2): the amended document is scanned before the commit, as `memory submit`'s is.
  const scanned = scanDocumentForSecrets(root, path, content);
  if (!scanned.ok) return scanned;
  const warnings = [...prepared.value.warnings, ...scanned.value];

  const { name, email } = prepared.value.identity;
  const message = formatMemoryCommitMessage({
    type,
    op: 'amend',
    ids: [id],
    transition: { from, to },
    approver: { name, email, role: APPROVER_ROLE },
    reason,
  });
  const committed = commitMemoryTransition(root, prepared.value, content, message, {}, 'carries-content', warnings);
  if (!committed.ok) return committed;
  return coreOk({ id, path, from, to }, { sha: committed.value, message }, warnings);
};

/**
 * `wingfoil directive create --name <name>` params (P3.1, task-050-directive-create). The name rides
 * task-020's value-bearing `ParamsContext.options` seam (`core/registry.ts`), read as `--name` —
 * NOT the bare positional seam: `X_cli-cmds.md` and the P3.1 BDD both spell the invocation
 * `wingfoil directive create --name <NAME>`. `options` is optional only because the seam itself is;
 * {@link directiveCreateFn} rejects an absent `--name` as a usage error (exit 2).
 */
export interface DirectiveCreateParams {
  readonly root: string;
  readonly options?: Readonly<Record<string, string>>;
}

/**
 * `wingfoil directives list [--role <role>]` params (P3.4, task-053-directives-list). Reuses
 * task-020's value-bearing `ParamsContext.options` seam for the optional `--role` filter, exactly as
 * `memorySearch`'s `--tag`/`--status`/`--type` do. The mechanical `wingfoil://directives/list`
 * Resource serves the call with none of its optional parameters (a Resource carries only a required
 * positional, task-364, `spec-006` §3), which degenerates to the unfiltered listing.
 */
export interface DirectivesListParams {
  readonly root: string;
  readonly options?: Readonly<Record<string, string>>;
  /** The parsed `--full` flag (task-371, `dl-215` (A)): each entry is the whole {@link DirectiveListEntry}. */
  readonly full?: boolean;
}

/**
 * `directive create` `CoreOperation.fn` (P3.1, `mutates: true` — the FIRST Directives-pillar mutation
 * and the pillar's first CLI verb; spec-006-core-domain-api §3 directives table). Follows `dna set`'s
 * mutating-op template (task-025) exactly, over the Directives pillar instead of `dna.yaml`:
 *
 * 1. **Argument validation** — both failures are usage errors (`throw new UsageError` → exit **2**,
 *    mapped by `exitCodeForThrow`): an absent `--name` uses spec-008-cli-grammar §4's exact
 *    `missing required argument: --<name>` wording (same as `memoryAdd`), and a non-kebab-case name
 *    uses P3.1's exact `invalid directive name (use kebab-case)` message
 *    ({@link INVALID_DIRECTIVE_NAME_MESSAGE}). Because {@link isValidDirectiveName} runs before any
 *    path is built, a traversal-shaped name (`../x`, `a/b`, `/etc/passwd`) can never reach the write.
 *    It runs before the identity check, so the exit code does not depend on the machine (task-125,
 *    `bug-172`).
 * 2. **`requireGitIdentity` pre-flight** (REQ-SEC-01, task-014) — refuse before any read/write when
 *    the git identity is unset, returning its `CoreResult.error` unchanged (exit 1).
 * 3. **Already-exists check** — a file at `.wingfoil/directives/custom/<name>.md` makes this a domain
 *    `CONFLICT` (the input is well-formed; the target is taken), returned NOT thrown, with P3.1's exact
 *    `directive already exists: <name>` message → exit 1 via `exitCodeForError`. Nothing is written, so
 *    the BDD's "no file is overwritten" holds by construction. The check is scoped to `custom/` only,
 *    per `X_cli-cmds.md`'s "Unique within custom directives" — `built-in/` holds package-shipped
 *    templates a user does not author against (spec-011's built-in/custom split).
 * 4. **Render + persist + commit** — {@link renderCustomDirective} produces the whole document as a
 *    pure function of `name` (REQ-SYS-07: no clock, no randomness, so two runs are byte-identical),
 *    satisfying `DirectiveFrontmatter` (spec-013) so the new file loads through `loadDirectives`
 *    alongside the ten `wingfoil init` scaffolds. Then `writeDocument` + `commitPaths` on the ONE
 *    scoped path — exactly one commit, `wf(directive): create <name>` — and the sha rides
 *    `CoreResult.commit`, the same shape `dnaSet` returns for `wf(dna): set <key>`.
 */
const directiveCreateFn: CoreFn<unknown, { name: string; path: string }> = async (params) => {
  const { root, options } = params as DirectiveCreateParams;

  const name = options?.name;
  if (name === undefined) throw new UsageError('missing required argument: --name');
  if (!isValidDirectiveName(name)) throw new UsageError(INVALID_DIRECTIVE_NAME_MESSAGE);

  const identity = requireGitIdentity(root);
  if (!identity.ok) return identity;
  const member = requireTeamMembership(root, identity.value);
  if (!member.ok) return member;
  const agent = resolveOperationAgentContext(root);
  if (!agent.ok) return agent;

  // One spelling of the location, reused for the existence check, the write and the commit scope, so
  // the three can never drift apart. `join` normalizes the separators, so the POSIX form is also the
  // correct absolute path on Windows; the root-relative form is what `commitPaths` stages.
  const relativePath = `.wingfoil/directives/custom/${name}.md`;
  const absolutePath = join(root, relativePath);
  // REQ-SEC-06 / bug-121 (task-172): a DANGLING link at the path reads as free to `documentExists`
  // (`existsSync` follows it), and `writeDocument` would create the file wherever it points. Refused
  // before the existence check, so a path that leaves the project is reported as leaving it.
  const confined = requireConfinedWriteTarget(root, relativePath, 'write');
  if (!confined.ok) return confined;
  if (documentExists(absolutePath)) {
    return coreErr({ code: 'CONFLICT', message: `directive already exists: ${name}` });
  }
  // dl-080 (B) / bug-078: the existence check above only sees the WORKING TREE, so a file deleted but
  // not committed leaves this path "free" while `HEAD` still carries it — and the create then commits
  // a diff that REMOVES the old content under a subject saying "create". Refuse instead.
  const unmodified = requireUnmodifiedTarget(root, relativePath);
  if (!unmodified.ok) return unmodified;

  const content = renderCustomDirective(name);
  const message = `wf(directive): create ${name}`;
  const sha = writeAndCommit(root, [{ path: relativePath, content }], message, { attribution: agent.value.attribution ?? undefined });
  const leaked = committedScopeError(root, sha, relativePath, content);
  if (leaked) return leaked;
  return coreOk({ name, path: relativePath }, { sha, message });
};

/**
 * `wingfoil directive assign --directive <id>[,<id>...] --role <role>` params (P3.2,
 * task-051-directive-assign; the comma-separated list is P3.7,
 * task-056-role-based-directive-assignment). Both values ride the value-bearing
 * `ParamsContext.options` seam, as `directive create`'s `--name` does — the list travels *inside* the
 * `--directive` value rather than as a repeated flag, because that seam carries one `string` per
 * option name; {@link directiveAssignFn} rejects an absent or id-less one as a usage error (exit 2).
 */
export interface DirectiveAssignParams {
  readonly root: string;
  readonly options?: Readonly<Record<string, string>>;
  /** `--force` (task-169, `dl-062` Q1 option 3): authorize the whole-file rewrite of `roles.yaml`. */
  readonly force?: boolean;
}

/**
 * `directive assign` success shape: the binding requested and the role's resulting assignment list.
 *
 * `directives` is always a **list** — the ids `--directive` named, trimmed, de-duplicated, in
 * argument order — even for a single-id request. It was `directive: string` while only P3.2 existed
 * (task-051); P3.7 (task-056) widened it rather than varying the payload's shape with the number of
 * ids, which would be hostile to `--format json` consumers and to REQ-SYS-07's "output is a pure
 * function of the input". `[AUTHORING]`: no spec pins this payload — spec-006 §3's row names the
 * operation, not its result type.
 */
export interface DirectiveAssignResult {
  readonly directives: readonly string[];
  readonly role: string;
  readonly assignments: readonly string[];
}

/**
 * `directive assign` `CoreOperation.fn` (P3.2 **and P3.7**, `mutates: true`; spec-006 §3 row
 * `directiveAssign`, module `directive` per dl-041). P3.7 (US-4-06, "bind multiple directives to one
 * role") registers **no operation of its own** — spec-006 §3 has three `directive` rows and none for
 * it, and `spec-008` §1 / `X_cli-cmds.md` list no fourth directive verb — so it is this operation
 * with a list-valued `--directive`. Same mutating-op order as {@link directiveCreateFn}:
 *
 * 1. `--directive` then `--role` presence — `UsageError`, spec-008 §4 wording, exit 2. A `--directive`
 *    value that parses to **no ids** (`""`, `"  "`, `","`) counts as absent, the same reading
 *    `parseTags` takes of an empty `--tags` (`[AUTHORING]`, task-056 D3: before P3.7 such a value
 *    reached step 3 and failed with an empty id in the message, `unknown directive: `).
 * 2. `requireGitIdentity` pre-flight (REQ-SEC-01), after the usage checks (task-125, `bug-172`).
 * 3. `checkAssignable` — which resolves **both** of its baselines from the repository as committed at
 *    `HEAD` itself, the role catalogue (task-091, `bug-082`) and the directive inventory (task-096,
 *    `bug-086`), per `dl-080` (B) — returns P3.2's exact
 *    `unknown role '<role>' (not defined in dna.yaml)` / `unknown directive: <id>` as `NOT_FOUND`
 *    (exit 1), role first and then each id in argument order. It validates **every** id before
 *    anything is written, which is P3.7 Sc.3's "no partial assignment is persisted": one unknown id
 *    leaves `roles.yaml` byte-identical and commits nothing. There is no working-tree pre-load to
 *    pass it: an untracked directive file used to be bindable, and the committed `roles.yaml` then
 *    named a directive no clone would have.
 * 4. `updateRoleAssignments` appends the ids (`withAssignedDirectives`: idempotent, order-preserving,
 *    never sorting) through the comment-preserving `roles.yaml` writer and makes ONE commit,
 *    `wf(directive): assign <id1>, <id2> to <role>`, staging only `.wingfoil/roles.yaml`. A request
 *    whose ids are all already bound is a success with no write and no commit (P3.7 Sc.2 "Binding is
 *    idempotent"); a partially overlapping one appends only what is missing. A file the in-place
 *    editor cannot edit is refused (`CONFLICT`, exit 1) unless `--force` authorizes the whole-file
 *    rewrite, whose success then carries a warning the CLI prints on stderr (task-169, `dl-062`).
 */
const directiveAssignFn: CoreFn<unknown, DirectiveAssignResult> = async (params) => {
  const { root, options, force } = params as DirectiveAssignParams;

  const directive = options?.directive;
  if (directive === undefined) throw new UsageError('missing required argument: --directive');
  const directives = parseDirectiveIds(directive);
  if (directives.length === 0) throw new UsageError('missing required argument: --directive');
  const role = options?.role;
  if (role === undefined) throw new UsageError('missing required argument: --role');

  const identity = requireGitIdentity(root);
  if (!identity.ok) return identity;
  const member = requireTeamMembership(root, identity.value);
  if (!member.ok) return member;
  const agent = resolveOperationAgentContext(root);
  if (!agent.ok) return agent;

  const invalid = checkAssignable(root, role, directives);
  if (invalid) return coreErr(invalid);

  const message = `wf(directive): assign ${directives.join(', ')} to ${role}`;
  const updated = updateRoleAssignments(root, role, (current) => withAssignedDirectives(current, directives), message, {
    force: force === true,
    attribution: agent.value.attribution ?? undefined,
  });
  if (!updated.ok) return updated;
  return coreOk({ directives, role, assignments: updated.value.assignments }, updated.commit, updated.warnings);
};

/**
 * `wingfoil directive remove <name>` params (P3.3, task-052-directive-remove). Unlike `directive
 * create`/`directive assign`, the name rides the generic bare `positional` seam (task-026's
 * `ParamsContext.positional`), not `--name`: `X_cli-cmds.md` and the P3.3 BDD both spell the
 * invocation `wingfoil directive remove <NAME>`, and spec-008-cli-grammar §7's bare-`<id>` rule
 * applies — the noun already scopes what the argument is.
 */
export interface DirectiveRemoveParams {
  readonly root: string;
  readonly positional?: string;
}

/** `directive remove` success shape: the name removed and the root-relative path that was deleted. */
export interface DirectiveRemoveResult {
  readonly name: string;
  readonly path: string;
}

/** The working-tree directive inventory, or `undefined` when it cannot be read: a refusal's wording only. */
function workingTreeDirectiveInventory(root: string): DirectiveInventory | undefined {
  try {
    return loadDirectiveInventory(root);
  } catch {
    return undefined;
  }
}

/**
 * Why a directive `directive remove` could not resolve at `HEAD` is nonetheless on the operator's screen
 * (task-311, `bug-108`, `dl-080` (B)): the clause appended to `unknown directive: <name>` when a
 * working-tree file defines `<name>`, or `''` when none does. The first that applies, for the file's
 * root-relative path `P`:
 *
 * - it resolves outside the project root (a symlinked directory on its path) — no commit records it;
 * - it resolves through a symlinked directory inside the root (`bug-124`'s shape) — git records the link,
 *   so no commit records the file beyond it as a directive;
 * - `HEAD` records `P` as a symbolic link, whose target no commit holds;
 * - `P` is itself an uncommitted symbolic link — a commit would record the link, not a directive;
 * - git ignores `P` (`git status` reports nothing for it) — a plain `git add` would not stage it;
 * - otherwise no commit records it: the file's `git status` code, and the step that makes it resolvable.
 *
 * The working tree words the refusal and never decides it (`command-baseline`), so this never throws: a
 * read that fails here leaves the bare message. The shape mirrors `checkAssignable`'s unknown-role
 * sentence (`./directive-assign.ts`): P3.2's `unknown directive: <id>` stays the first sentence.
 */
function explainWorkingTreeDirective(
  root: string,
  name: string,
  workingTree: DirectiveInventory | undefined,
  headSymlinks: readonly string[],
): string {
  if (workingTree === undefined) return '';
  try {
    const match = selectDirectivesById(workingTree.files, new Set([name])).byId.get(name);
    if (match === undefined) return '';
    const path = ['.wingfoil', ...match.path.split(/[\\/]/)].join('/');
    const resolved = resolveRealPathInRoot(root, path);
    if (!resolved.within) {
      return (
        ` — the working tree's '${path}' defines it, but it resolves to '${resolved.real}', outside the project ` +
        'root, and no commit of this repository records it (dl-080)'
      );
    }
    // A symlinked directory on the path, inside the root (`bug-124`'s shape): git records the link, and
    // the file beyond it is not a directive at `HEAD` whatever is committed, so "commit it first" would
    // be false advice.
    if (resolved.real !== resolved.absolute) {
      return (
        ` — the working tree's '${path}' defines it, but it resolves through a symbolic link to '${resolved.real}', ` +
        'which no commit of this repository records as a directive (dl-080)'
      );
    }
    if (headSymlinks.includes(path)) {
      return (
        ` — the working tree's '${path}' defines it, but HEAD records that path as a symbolic link, whose target ` +
        'no commit holds, so the directive cannot be resolved from the committed repository (dl-080)'
      );
    }
    // An uncommitted LEAF link (task-311 review): committing it would not help — `HEAD` would record a link
    // and skip it, as above — so it gets its own sentence, never "commit it first".
    if (targetIsSymlink(resolved.absolute)) {
      return (
        ` — the working tree's '${path}' defines it, but that path is a symbolic link, which a commit records as ` +
        'a link and not as a directive, so the directive cannot be resolved from the committed repository (dl-080)'
      );
    }
    const status = porcelainStatusOrUndefined(root, path);
    // `git status --porcelain` is silent for a path that exists here, differs from what `HEAD` resolves, and
    // is not a link: git ignores it (`.gitignore`, an exclude file). A plain `git add` refuses such a path,
    // so "commit it first" would be false advice too (task-311 review).
    if (status === '') {
      return (
        ` — the working tree's '${path}' defines it, but git ignores that path (git status reports nothing for ` +
        'it), so no commit of this repository records it and a plain git add would not stage it (dl-080)'
      );
    }
    const bracket = status === undefined ? '' : ` [git status '${status}']`;
    return (
      ` — the working tree's '${path}' defines it${bracket}, but no commit of this repository ` +
      `records it, and a directive is resolved from the committed repository (dl-080); commit '${path}' first, ` +
      'then retry'
    );
  } catch {
    return '';
  }
}

/** `path`'s two-letter `git status --porcelain` code (`''` when git reports nothing), or `undefined` when git cannot answer. */
function porcelainStatusOrUndefined(root: string, path: string): string | undefined {
  try {
    return pathPorcelainStatus(root, path);
  } catch {
    return undefined;
  }
}

/**
 * `directive remove` `CoreOperation.fn` (P3.3, `mutates: true`; spec-006 §3 row `directiveRemove`,
 * module `directive` per dl-041 B). The first operation in the system that DELETES a file, and the
 * one that completes **REQ-SEC-07**: `task-042-immutable-builtin-assets` shipped clause (a) as the
 * `requireCustomAsset` primitive, and `dl-030-req-sec-07-referenced-asset-ownership` (`ready`,
 * option (b)) assigns clause (b)'s directive half here. Both are enforced, in this order, and both
 * strictly **before** anything on disk changes:
 *
 * 1. `<name>` presence — a missing or blank positional is a `UsageError` → exit **2**
 *    (`missing required argument: <name>`, the one missing-operand wording, task-179).
 * 2. `requireGitIdentity` pre-flight (REQ-SEC-01), after the usage check (task-125, `bug-172`).
 * 3. **Resolve the name to a committed file**, never to a constructed path, and **at `HEAD`**
 *    (task-311, `bug-108`, `dl-080` (B)): {@link loadDirectiveInventoryAtHead} reads every directive
 *    the repository records and {@link selectDirectivesById} picks the winner for that id under
 *    `dl-037`'s custom-wins precedence (`src/core/context.ts` — the same primitive `directives list`
 *    and context assembly use, so the rule is implemented once). Because the path comes from a file
 *    git has just listed, a traversal-shaped argument can never reach the filesystem — it simply
 *    resolves to nothing. A committed file that does not parse is `VALIDATION`, naming it at `HEAD`,
 *    the shape of `checkAssignable`'s refusal.
 *
 *    No match is a domain `NOT_FOUND` with P3.2's wording, reused: `unknown directive: <name>`, its
 *    `details.issues` the `HEAD` inventory's skip warnings and then the working tree's. The working
 *    tree **words** that refusal and never decides it (`command-baseline`): when a file on disk
 *    defines `<name>`, {@link explainWorkingTreeDirective} appends why it does not count — it
 *    resolves outside the project root, it resolves through a symlinked directory inside the root,
 *    `HEAD` records its path as a symbolic link, the path is itself an uncommitted symbolic link, git
 *    ignores the path, or no commit records it (an untracked or staged file, or a committed one edited
 *    on disk to a new id), with its `git status` code. Until task-311 this read stayed on the working tree, so a directive
 *    committed and then deleted on disk was `unknown directive: <name>` although `HEAD` held it, and
 *    an untracked one reached the write guard; now the first resolves and meets step 7's guard
 *    (`[git status ' D']`), and the second is unknown, with the reason on the same line.
 * 4. **REQ-SEC-07 clause (a)** — `requireCustomAsset('directive', <that file's path>)`. Passing the
 *    RESOLVED path rather than the bare name is what makes P3.3's pinned
 *    `built-in directives cannot be removed` fire instead of the primitive's generic refusal; task-042's
 *    reviewer recorded that name→path gap as this task's hand-off. Since `task-057` a fresh project
 *    really does carry six built-ins, so the scenario is exercised against the real scaffold.
 * 5. **REQ-SEC-06** — {@link requireConfinedTarget}, step 4's filesystem-level companion
 *    (`task-102`, `bug-044`). `requireCustomAsset` judges the path's *shape* and is right to pass
 *    `directives/custom/<name>.md`; only `realpath` knows that a symlinked `custom/` puts that file
 *    outside the project entirely. Before this ran, the verb unlinked the outside file for real and
 *    then failed on `git add` with a raw `Command failed: git …` — a destroyed file, an unmapped
 *    error, and nothing recorded. The check is here, ahead of every mutation, because the order
 *    *is* the property: a refusal issued after the deletion is a report, not a guard.
 * 6. **REQ-SEC-07 clause (b)** — {@link checkUnreferenced} over the `roles.yaml` committed at `HEAD`:
 *    a role (or `global`) that still binds the id refuses the removal, naming the referrer. It
 *    resolves that baseline itself (task-096, `bug-086`, `dl-080` (B)); there is no working-tree
 *    pre-load to pass it, because an **uncommitted** deletion of the reference used to be enough to
 *    destroy a file the committed `roles.yaml` still bound. A `roles.yaml` absent from `HEAD` still
 *    means "no bindings yet" (task-051/053), not a failure. Note the interaction with step 4: a custom
 *    file SHADOWING a built-in is removable, so removing it changes which file wins resolution — that
 *    is dl-037's precedence working as specified, and the built-in is left byte-identical.
 * 7. **Delete + commit** — `removeDocument` then `commitPaths` on the ONE scoped path, producing
 *    exactly one commit `wf(directive): remove <name>`; the sha rides `CoreResult.commit`, the same
 *    shape every other mutating op returns. `commitPaths` stages with `git add -- <path>`, which
 *    records the deletion, and commits with `git commit --only -- <path>` (bug-027), so nothing else
 *    a caller had staged is swept in.
 *
 * `roles.yaml` is never written: P3.3 refuses a still-assigned directive rather than unbinding it, so
 * this operation has no interaction with the comment-preserving `roles.yaml` writer at all.
 */
const directiveRemoveFn: CoreFn<unknown, DirectiveRemoveResult> = async (params) => {
  const { root, positional: name } = params as DirectiveRemoveParams;

  if (name === undefined || name.trim().length === 0) {
    throw new UsageError(missingOperandReason('name'));
  }

  const identity = requireGitIdentity(root);
  if (!identity.ok) return identity;
  const member = requireTeamMembership(root, identity.value);
  if (!member.ok) return member;
  const agent = resolveOperationAgentContext(root);
  if (!agent.ok) return agent;

  let atHead: HeadDirectiveInventory;
  try {
    atHead = loadDirectiveInventoryAtHead(root);
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return coreErr({
      code: 'VALIDATION',
      message:
        `cannot resolve the directive inventory: a file committed under '${DIRECTIVES_DIR_PATH}' (at HEAD) is not ` +
        `readable as a directive: ${error.message}. A directive is resolved from the directives the repository ` +
        'records (dl-080), so the committed files must be valid; fix it and commit the fix, then retry.',
      details: { issues: error.issues },
    });
  }
  const target = selectDirectivesById(atHead.files, new Set([name])).byId.get(name);
  if (target === undefined) {
    // task-143: the entry asked for may be one a loader skipped (a committed link, a dangling link, an
    // unreadable file), so the warnings ride this refusal's `details` — the channel both surfaces render
    // (task-130) — rather than a stderr line from core, which `--format json` cannot carry. The working
    // tree is read here only to WORD the refusal (task-311, `command-baseline`); a failure to read it
    // leaves the bare message.
    const workingTree = workingTreeDirectiveInventory(root);
    const warnings = [...atHead.warnings, ...(workingTree?.warnings ?? [])];
    return coreErr({
      code: 'NOT_FOUND',
      message: `unknown directive: ${name}${explainWorkingTreeDirective(root, name, workingTree, atHead.symlinks)}`,
      ...(warnings.length > 0 ? { details: { issues: warnings.map((detail) => ({ detail })) } } : {}),
    });
  }

  const custom = requireCustomAsset('directive', target.path);
  if (!custom.ok) return custom;

  // `DirectiveFile.path` is built with the PLATFORM separator (`join('directives', …)` in
  // `./loaders.ts`), so re-spell it with `/` for the value we return and the path we stage — git
  // speaks POSIX separators, and the payload must not differ by platform (REQ-SYS-07).
  const relativePath = ['.wingfoil', ...target.path.split(/[\\/]/)].join('/');
  // REQ-SEC-06 / bug-044: `requireCustomAsset` above judged the SHAPE of that path and passed it,
  // correctly — every segment is inside the project. Only the filesystem knows that a symlinked
  // `custom/` puts the file itself outside. This is the companion clause, and it stands here, next
  // to its string-level sibling and ahead of every mutation, because the bug was order: the shipped
  // verb unlinked the outside file and reported afterwards.
  const confined = requireConfinedTarget(root, relativePath, 'remove');
  if (!confined.ok) return confined;

  const referrer = checkUnreferenced(root, name);
  if (referrer) return coreErr(referrer);

  // dl-080 (B) / bug-078: staging a deletion discards the working-tree blob, so an uncommitted edit
  // to the directive being removed does not ride into the commit — it is DESTROYED, reaching no
  // commit anywhere. Different harm, same rule: the target carries modifications this operation does
  // not own, so refuse and let the author decide what to do with them.
  const unmodified = requireUnmodifiedTarget(root, relativePath);
  if (!unmodified.ok) return unmodified;

  const message = `wf(directive): remove ${name}`;
  const sha = writeAndCommit(root, [{ path: relativePath, content: null }], message, { attribution: agent.value.attribution ?? undefined });
  const leaked = committedScopeError(root, sha, relativePath, null);
  if (leaked) return leaked;
  return coreOk({ name, path: relativePath }, { sha, message });
};

/**
 * `directives list` `CoreOperation.fn` (P3.4, `mutates: false` — spec-006 §3 directives table). Wraps
 * `loadDirectiveListing` (`./directives-list.ts`, which carries the annotation rules and the
 * rationale for not deduplicating shadowed ids) in the same `loadOrError` mapping every read-only
 * pillar query uses, so a schema-invalid directive file or `roles.yaml` is a `VALIDATION` domain
 * failure (exit 1), never a throw.
 *
 * This replaces the bare `wrapReadOnly(loadDirectives)` registration task-006 wired in: the payload
 * keeps every field that registration returned (`path`, `frontmatter`, per entry, unchanged) and adds
 * the role annotation P3.4 requires. Since task-055 (dl-042) the value is `{ entries, warnings }`.
 */
const directivesListFn: CoreFn<unknown, DirectiveListing | CompactDirectiveListing> = async (params) => {
  const { root, options, full } = params as DirectivesListParams;
  // task-143 (bug-154): with no `.wingfoil/` the loaders read nothing and the listing came back empty,
  // exit 0 — under `--role`, with a "no directives assigned" warning nothing was read to establish.
  const initialized = requireInitializedProject(root);
  if (!initialized.ok) return initialized;
  // task-371 (`dl-215` (A)): the compact record of each entry unless `--full`; the builder keeps the whole one.
  return loadOrError(() => {
    const listing = loadDirectiveListing(root, options?.role);
    return full === true ? listing : compactDirectiveListing(listing);
  });
};

/** `wingfoil directive show <name>` params (task-371): the directive id rides the bare positional. */
export interface DirectiveShowParams {
  readonly root: string;
  readonly positional?: string;
}

/**
 * `directive show` `CoreOperation.fn` (task-371, `dl-200` (a), `spec-008` §12's `directive show` row, `spec-006` §3;
 * design D4 (a); `mutates: false`, the working tree as `directives list` reads it): {@link loadDirectiveShow}'s record of
 * the one file that applies for the id. An id no file defines is `NOT_FOUND`, `unknown directive: <name>` (exit 1),
 * `directive remove`'s wording; the registrar refuses a missing `<name>` (exit 2) before this runs.
 */
const directiveShowFn: CoreFn<unknown, DirectiveShowRecord> = async (params) => {
  const { root, positional: name } = params as DirectiveShowParams;
  // A caller that bypasses the registrar's required positional is refused as `directive remove` refuses it.
  if (name === undefined || name.trim().length === 0) throw new UsageError(missingOperandReason('name'));
  const initialized = requireInitializedProject(root);
  if (!initialized.ok) return initialized;
  const shown = loadOrError(() => loadDirectiveShow(root, name));
  if (!shown.ok) return shown;
  return shown.value === undefined ? coreErr({ code: 'NOT_FOUND', message: `unknown directive: ${name}` }) : coreOk(shown.value);
};

/** `wingfoil workflow list [--all]` params (task-204): `all` is the parsed `--all` flag. */
export interface WorkflowListParams {
  readonly root: string;
  readonly all?: boolean;
  /** The parsed `--full` flag (task-371, `dl-215` (A)): each workflow is the whole {@link ListEntry}. */
  readonly full?: boolean;
}

/** `workflowList` `CoreOperation.fn` (P4.6, `spec-017` §7.5): {@link workflowListAtHead}, refusals mapped. */
const workflowListFn: CoreFn<unknown, ListResult | CompactListResult> = async (params) => {
  const { root, all, full } = params as WorkflowListParams;
  // task-371 (`dl-215` (A)): the compact record of each workflow unless `--full`; the builder keeps the whole one.
  const result = loadOrError(() => {
    const listed = workflowListAtHead(root, all === true);
    return full === true ? listed : compactListResult(listed);
  });
  return withDiagnosticWarnings(result);
};

/** `wingfoil workflow show <ref>` params (task-204): the `<ref>` rides the bare positional (`spec-008` §1). */
export interface WorkflowShowParams {
  readonly root: string;
  readonly positional?: string;
}

/**
 * `workflowShow` `CoreOperation.fn` (P4.7, `spec-017` §7.6): {@link workflowShowAtHead}, refusals mapped; a
 * missing `<ref>` is the one missing-operand usage error (exit `2`) for a caller that bypasses the registrar.
 */
const workflowShowFn: CoreFn<unknown, ShowResult> = async (params) => {
  const { root, positional } = params as WorkflowShowParams;
  if (positional === undefined) throw new UsageError(missingOperandReason('ref'));
  const result = loadOrError(() => workflowShowAtHead(root, positional));
  return result.ok ? withDiagnosticWarnings(result.value) : result;
};

/**
 * A deduction reader's success with each entry of its payload's `diagnostics` also carried as a success warning, in
 * payload order and with no deduplication, after any warning the result already holds (`dl-176` (a), `spec-008` §2 and
 * §6, `spec-017` §7.3–§7.4; task-373): the registrar writes them on stderr in every format, so stdout carries only the
 * answer. The payload itself is unchanged. A refusal is returned as it is.
 */
function withDiagnosticWarnings<T extends { readonly diagnostics: readonly Diagnostic[] }>(result: CoreResult<T>): CoreResult<T> {
  if (!result.ok) return result;
  return coreOk(result.value, result.commit, [...(result.warnings ?? []), ...result.value.diagnostics.map(diagnosticWarning)]);
}

/** `wingfoil workflow next [<ref>] [--assigned-to <who>]` params (task-216): the `<ref>` rides the bare positional. */
export interface WorkflowNextParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: { readonly 'assigned-to'?: string };
}

/**
 * `workflowNext` `CoreOperation.fn` (P4.4, `spec-017` §7.3): {@link workflowNextAtHead}, refusals mapped — a
 * `spec-003` error at `HEAD` is `VALIDATION` (exit 1), a `<ref>` naming no open instance `NOT_FOUND` (exit 1);
 * every deduced outcome exits 0.
 */
const workflowNextFn: CoreFn<unknown, NextResult> = async (params) => {
  const { root, positional, options } = params as WorkflowNextParams;
  const result = loadOrError(() => workflowNextAtHead(root, positional, options?.['assigned-to'], true));
  return result.ok ? withDiagnosticWarnings(result.value) : result;
};

/** `wingfoil workflow finalize [<ref>] [--step <key>] [--reason <text>]` params (task-226): `<ref>` rides the bare positional. */
export interface WorkflowFinalizeParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
}

/**
 * `workflowFinalize` `CoreOperation.fn` (`spec-017` §7.9, ruling R11): {@link workflowFinalizeAtHead}, its
 * refusals returned (`CONFLICT`, `NOT_FOUND`, `VALIDATION`: exit 1) or thrown as a `UsageError` (an
 * unrecordable or missing `--reason`: exit 2); a `spec-003` error at `HEAD` is `VALIDATION`, exit 1.
 */
const workflowFinalizeFn: CoreFn<unknown, FinalizeResult> = async (params) => {
  const { root, positional, options } = params as WorkflowFinalizeParams;
  const step = options?.['step'];
  const result = loadOrError(() =>
    workflowFinalizeAtHead(root, { ...(positional === undefined ? {} : { ref: positional }), ...(step === undefined ? {} : { step }), ...(options === undefined ? {} : { options }) }),
  );
  return result.ok ? result.value : result;
};

/**
 * `wingfoil workflow adopt <ref> [--step <key>] [--element <type>:<id>] [--plan [--apply]] [--reason <text>]` params
 * (task-294): `<ref>` rides the bare positional; the CLI spreads the flags `plan` / `apply` into the params, an
 * in-process caller may pass them under `flags`.
 */
export interface WorkflowAdoptParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
  readonly plan?: boolean;
  readonly apply?: boolean;
  readonly flags?: { readonly plan?: boolean; readonly apply?: boolean };
}

/**
 * `workflowAdopt` `CoreOperation.fn` (`spec-017` §7.11, §10): {@link workflowAdoptAtHead}, its refusals returned
 * (`CONFLICT`, `NOT_FOUND`, `VALIDATION`: exit 1) or thrown as a `UsageError` (exit 2); a `spec-003` error at `HEAD`
 * is `VALIDATION`, exit 1.
 */
const workflowAdoptFn: CoreFn<unknown, AdoptResult | AdoptPlanResult> = async (params) => {
  const { root, positional, options, plan, apply, flags } = params as WorkflowAdoptParams;
  const step = options?.['step'];
  const element = options?.['element'];
  const result = loadOrError(() =>
    workflowAdoptAtHead(root, {
      ...(positional === undefined ? {} : { ref: positional }),
      ...(step === undefined ? {} : { step }),
      ...(element === undefined ? {} : { element }),
      plan: plan === true || flags?.plan === true,
      apply: apply === true || flags?.apply === true,
      ...(options === undefined ? {} : { options }),
    }),
  );
  return result.ok ? result.value : result;
};

/** `wingfoil workflow rekey <ref> --from <key> --to <key> --reason <text>` params (task-295): `<ref>` rides the bare positional. */
export interface WorkflowRekeyParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
  /** `--move` (task-396): the CLI spreads it into the params, an in-process caller may pass it under `flags`. */
  readonly move?: boolean;
  readonly flags?: { readonly move?: boolean };
}

/**
 * `workflowRekey` `CoreOperation.fn` (`spec-017` §7.12, §10): {@link workflowRekeyAtHead}, its refusals returned
 * (`CONFLICT`, `NOT_FOUND`, `VALIDATION`: exit 1) or thrown as a `UsageError` (exit 2); a `spec-003` error at `HEAD`
 * is `VALIDATION`, exit 1.
 */
const workflowRekeyFn: CoreFn<unknown, RekeyResult> = async (params) => {
  const { root, positional, options, move, flags } = params as WorkflowRekeyParams;
  const from = options?.['from'];
  const to = options?.['to'];
  const result = loadOrError(() =>
    workflowRekeyAtHead(root, {
      move: move === true || flags?.move === true,
      ...(positional === undefined ? {} : { ref: positional }),
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      ...(options === undefined ? {} : { options }),
    }),
  );
  return result.ok ? result.value : result;
};

/**
 * `workflowStart` / `workflowEnd` `CoreOperation.fn`s (P4.2, P4.3; `spec-017` §7.1–§7.2; task-217): the two
 * operations of `./workflow-start-end`, with `start` writing through this registry's own `memoryAdd` (its plan is
 * left `draft`, for its author's `memory submit`, task-346). A `spec-003` error at `HEAD` (or a token value outside the id class) is `VALIDATION`,
 * exit 1, as every workflow operation maps it ({@link coreErrorOf}).
 */
async function refusalOf<T>(run: () => Promise<CoreResult<T>>): Promise<CoreResult<T>> {
  try {
    return await run();
  } catch (error) {
    const refusal = coreErrorOf(error);
    if (refusal === null) throw error;
    return coreErr(refusal);
  }
}

const workflowStartFn: CoreFn<unknown, StartResult> = (params) =>
  refusalOf(() => workflowStart(params as WorkflowStartParams, { add: memoryAddFn }));

const workflowEndFn: CoreFn<unknown, EndResult> = (params) => refusalOf(() => workflowEnd(params as WorkflowEndParams));

/**
 * `workflowCreate` / `workflowRemove` `CoreOperation.fn`s (P4.8, P4.9; `spec-017` §7.7–§7.8; task-211): the two
 * operations of `./workflow-create-remove`. A `spec-003` error at `HEAD` is `VALIDATION`, exit 1
 * ({@link coreErrorOf}); the argument errors are thrown `UsageError`s (exit 2).
 */
const workflowCreateFn: CoreFn<unknown, CreateResult> = (params) => refusalOf(() => workflowCreate(params as WorkflowCreateParams));

const workflowRemoveFn: CoreFn<unknown, RemoveResult> = (params) => refusalOf(() => workflowRemove(params as WorkflowRemoveParams));

/** `wingfoil workflow status [<ref>]` params (task-225): the `<ref>` rides the bare positional. */
export interface WorkflowStatusParams {
  readonly root: string;
  readonly positional?: string;
}

/**
 * `workflowStatus` `CoreOperation.fn` (P4.5, `spec-017` §7.4): {@link workflowStatusAtHead}, refusals mapped — a
 * `spec-003` error at `HEAD` is `VALIDATION` (exit 1), a `<ref>` naming no open instance `NOT_FOUND` (exit 1);
 * every deduced outcome exits 0, a routing error included (BDD P4.14 sc. 3).
 */
const workflowStatusFn: CoreFn<unknown, StatusResult> = async (params) => {
  const { root, positional } = params as WorkflowStatusParams;
  const result = loadOrError(() => workflowStatusAtHead(root, positional));
  return result.ok ? withDiagnosticWarnings(result.value) : result;
};

/**
 * `wingfoil workflow tree <ref> [--preview [--element <type:id>]]` params (task-383): `<ref>` rides the bare positional;
 * the CLI spreads the flag `preview` into the params, an in-process caller may pass it under `flags`.
 */
export interface WorkflowTreeParams {
  readonly root: string;
  readonly positional?: string;
  readonly options?: Readonly<Record<string, string>>;
  readonly preview?: boolean;
  readonly flags?: { readonly preview?: boolean };
}

/**
 * `workflowTree` `CoreOperation.fn` (P4.5, `spec-017` §7.13): {@link workflowTreeAtHead}, refusals mapped — a `spec-003`
 * error at a commit read is `VALIDATION` (exit 1), a `<ref>` naming no run `NOT_FOUND` (exit 1); a missing `<ref>` and
 * `--element` without `--preview` are usage errors (exit 2). Its diagnostics are success warnings, as `status`'s.
 */
const workflowTreeFn: CoreFn<unknown, TreeResult> = async (params) => {
  const { root, positional, options, preview, flags } = params as WorkflowTreeParams;
  if (positional === undefined) throw new UsageError(missingOperandReason('ref'));
  const element = options?.['element'];
  const result = loadOrError(() =>
    workflowTreeAtHead(root, { ref: positional, preview: preview === true || flags?.preview === true, ...(element === undefined ? {} : { element }) }),
  );
  return result.ok ? withDiagnosticWarnings(result.value) : result;
};
/**
 * `wingfoil capabilities` (`spec-019` §1, task-362): the capabilities document of this build — `CORE_MODULES`, read
 * at call time, and the build identity `--version` reads. It takes no parameter and reads no project (the operation
 * declares `readsProject: false`), so the CLI command and the `wingfoil://capabilities` Resource
 * (`src/mcp/capabilities-resource.ts`) call this same function with `{}`.
 */
export const capabilitiesFn: CoreFn<unknown, CapabilitiesDocument> = async () =>
  coreOk(buildCapabilitiesDocument(CORE_MODULES, readBuildIdentity()));

/** `wingfoil verify`'s two options (`spec-020` §2.2): each a revision naming one commit, resolved by `resolveRevision`. */
const VERIFY_OPTIONS: readonly CoreOption[] = [
  { name: 'base', valueName: 'rev', description: 'judge only the commits reachable from HEAD and not from <rev> (default: every commit reachable from HEAD)' },
  { name: 'introduced-at', valueName: 'rev', description: 'report the findings on <rev> and its ancestors as history, not failing (default: every finding is gated)' },
];

/** `verifyFn`'s params: the root and the two options under their CLI spelling (`ParamsContext.options`). */
interface VerifyParams {
  readonly root: string;
  readonly options?: Readonly<Record<string, string | readonly string[]>>;
}

/**
 * `wingfoil verify` (task-365, `spec-020` §2, §5.1, §8): judge the commit range against the checks of
 * `./governance-check.ts` and return its report.
 *
 * In order (§2.2): a blank `--base` or `--introduced-at` is the `UsageError` `invalid flag value: --<option> must not
 * be blank` (exit `2`); then `HEAD`, `--base` and `--introduced-at` are resolved, a `RevisionError` returned as the
 * `CoreError` of its code and message with `details: { rev, flag }` (`flag` absent for `HEAD`, design D9 (a)); with
 * neither option, `W_VERIFY_WHOLE_HISTORY` is raised through the warning sink before the range is read (§5.1, D4 (a)).
 * A report with a gated finding is `coreFailed(report, E_VERIFY_FINDINGS…)` (exit `1` after the report, §8.1), any
 * other `coreOk(report)`. It writes nothing and reads committed history only.
 */
export const verifyFn: CoreFn<unknown, GovernanceReport> = async (params) => {
  const { root, options = {} } = params as VerifyParams;
  const optionValue = (name: string): string | undefined => {
    const value = options[name];
    return typeof value === 'string' ? value : undefined;
  };
  const base = optionValue('base');
  const introducedAt = optionValue('introduced-at');
  for (const [name, value] of [
    ['base', base],
    ['introduced-at', introducedAt],
  ] as const) {
    if (value !== undefined && value.trim().length === 0) throw new UsageError(`invalid flag value: --${name} must not be blank`);
  }
  const resolve = (rev: string, flag?: string): CoreResult<string> => {
    try {
      return coreOk(resolveRevision(root, rev));
    } catch (error) {
      if (!(error instanceof RevisionError)) throw error;
      return coreErr({ code: error.code, message: error.message, details: { rev, ...(flag === undefined ? {} : { flag }) } });
    }
  };
  const head = resolve('HEAD');
  if (!head.ok) return head;
  const resolvedBase = base === undefined ? undefined : resolve(base, '--base');
  if (resolvedBase !== undefined && !resolvedBase.ok) return resolvedBase;
  const resolvedIntroducedAt = introducedAt === undefined ? undefined : resolve(introducedAt, '--introduced-at');
  if (resolvedIntroducedAt !== undefined && !resolvedIntroducedAt.ok) return resolvedIntroducedAt;
  if (base === undefined && introducedAt === undefined) reportWarning(VERIFY_WHOLE_HISTORY);
  const report = governanceCheck(root, {
    ...(resolvedBase === undefined ? {} : { base: resolvedBase.value }),
    ...(resolvedIntroducedAt === undefined ? {} : { introducedAt: resolvedIntroducedAt.value }),
  });
  return report.verdict === 'fail' ? coreFailed(report, verifyFindingsMessage(report)) : coreOk(report);
};

/**
 * The production `CoreModule` registry (spec-006 §2, §4). `src/cli`'s command registrar and
 * `src/mcp`'s Tool/Resource registrar both import this exact array — see spec-006 §4.1: "no
 * duplicated or hand-copied operation list in either surface module".
 *
 * SCOPE (task-006-dual-interface-shared-core, see the task's Execution Notes for the full
 * rationale): only the core functions that already legitimately exist are wired in here today —
 * task-004's three read-only per-pillar loaders that have a natural spec-006 §3 counterpart
 * (`dnaShow`, `directivesList`, `workflowList` — all `mutates: false`), plus
 * task-028-implement-paths-category's `paths` (P2.5, `wingfoil paths [category]`) — the first FLAT,
 * no-verb command (`deriveVerb('paths', 'paths') === ''`, spec-008-cli-grammar §1) and the first to
 * declare a `--list` flag (`CoreOperation.flags`, `./registry.ts`); its `category` rides the same
 * generic bare-positional seam `dna show`'s `section` does (task-026's `ParamsContext.positional`),
 * so no per-operation positional metadata is needed here. `loadMemoryYaml`
 * is deliberately NOT registered as a `memory` module operation: it loads the Memory *pillar's own
 * config* (`memory.yaml`'s types/state-machines), a different concept from spec-006 §3's `memory`
 * module (which operates on Memory *documents* — `memoryAdd`, `memorySearch`, ...); registering it
 * under a `memoryXxx` name would misrepresent it as the latter. As of
 * task-025-implement-dna-set the registry has its FIRST mutating operation — `dna.dnaSet`
 * (`mutates: true`, P2.1); `memory.memoryAdd` (P1.3, task-020), `directive.directiveCreate`
 * (P3.1, task-050), `directive.directiveAssign` (P3.2, task-051) and `memory.memorySubmit` (P1.6,
 * task-045) have since joined it, and the remaining spec-006 §3 mutating functions
 * (`memoryApprove`, `directiveRemove`, `workflowStart`, ...) are still later tasks' scope. The
 * REQ-SYS-05 parity test in `test/core/parity.test.ts` runs against this exact array, so it is now a
 * live regression guard: each of those mutating ops must appear as both a CLI command and an MCP
 * Tool, or the diff fails.
 */
export const CORE_MODULES: readonly CoreModule[] = [
  // task-177 (`spec-016` §1): the `agent` module, registered under the name its operations carry
  // (`agentExecute`, `agentList`, `agentShow`, spec-016 §8). `agentShow` is the first (task-220);
  // `agentExecute` follows (task-218 the pre-launch half, task-228 the launch), and `agentList`
  // (task-240) completes the v0.3 set. `src/agent` holds the adapter manifest, the run log and the pipeline.
  {
    name: 'agent',
    description: 'launch an agent on an element, and read recorded agent runs',
    operations: {
      // task-218 (`spec-016` §3): `mutates: true` — its one write is the run record's commit (§4.4,
      // task-228), so it takes `--dry-run`, which prints the launch plan. The production server serves
      // its `agent.execute` Tool since v0.4 (`registerCoreTools`, P5.2.3; a headless work run only,
      // spec-016 §7, §8). Reads `HEAD` (spec-008 §11).
      agentExecute: {
        name: 'agentExecute',
        // `spec-018` §1.1: its record commit names the launched agent in its `run`, so it takes no `--co-author`.
        agentAttribution: false,
        mutates: true,
        description: 'launch an agent CLI through its adapter on one Memory element, with its context assembled and checked first',
        // task-235 (spec-016 §3.1, ruling R16): the step forms. `--workflow` and `--step` imply `--next`.
        flags: [
          { name: 'next', description: "take the workflow, phase, element and role from the active workflow's next step" },
          // task-335 (spec-016 §3.1, dl-183 Q2 (a)): the launch kind, over the phase's `launch`; both together are exit 2.
          { name: 'headless', description: "launch the agent without a terminal, as a work run; overrides the phase's launch" },
          { name: 'interactive', description: "launch the agent in this terminal; overrides the phase's launch" },
        ],
        options: [
          { name: 'workflow', valueName: 'ref', description: 'take the step from this workflow (its most recent open instance) or open instance id; implies --next' },
          { name: 'step', valueName: 'key', description: 'take this step of the frontier, e.g. dev-loop.red@task:task-042-login-form; implies --next' },
          { name: 'element', valueName: 'type:id', description: "the element the agent works on, e.g. task:task-042-login-form, or a short reference (e.g. task:task-42); with a step, it overrides the step's element" },
          { name: 'role', valueName: 'role', description: "the role the agent runs as, a dna.yaml team.roles name (default: the step's role; with no step, developer, with a warning)" },
          { name: 'agent', valueName: 'name', description: 'the team.agents entry to launch (default: the first with an adapter that executes the role)' },
          {
            name: 'timeout',
            valueName: 'duration',
            description: 'stop the agent after this long: <n>s, <n>m or <n>h, at most 24h (SIGTERM, then SIGKILL 10 s later)',
          },
          // task-336 (spec-016 §3.1, dl-182 Q2 (a), Q4 (a)): a copy of a headless run's output; refused on an interactive one.
          {
            name: AGENT_EXECUTE_LOG_OPTION,
            valueName: 'path',
            description: "append a copy of a headless run's output to this file (created mode 0600); the output may hold secrets and is never committed",
          },
        ],
        example: 'wingfoil agent execute --next',
        fn: agentExecuteFn,
        // spec-016 §3.4 (task-228): the agent owns stdout, so the recorded run is reported on stderr.
        renderToStderr: renderAgentExecuteStderr as (value: unknown) => ReturnType<typeof renderAgentExecuteStderr>,
      },
      // task-240 (`spec-016` §5): read-only, and a declared `HEAD` read (§5.1, `spec-006` §6 item 6): the
      // run log and the workflow deduction at one commit. Its console rendering is §5's sections
      // (`renderConsole`); each diagnostic is also a success warning, the console's `warning:` line.
      // task-336 (`spec-016` §5, §5.1, §7): `--active` lists the running launches of the active registry, read from the
      // working tree's git-ignored `.wingfoil/run/` outside that `HEAD` exception; pruning a stale entry writes nothing
      // git tracks, so it stays `mutates: false` (§8). CLI only (spec-016 §7, §8).
      agentList: {
        name: 'agentList',
        mutates: false,
        description: 'list the recorded agent runs, the workflow steps waiting for an agent (both as committed at HEAD) and the agents running now',
        flags: [
          { name: 'past', description: 'list the recorded runs (the run log at HEAD); without --past, --waiting or --active, every section' },
          { name: 'waiting', description: "list the open workflows' ready steps whose role an agent executes and that no agent is running; without --past, --waiting or --active, every section" },
          { name: 'active', description: 'list the agents running now in this checkout (the registry .wingfoil/run/); without --past, --waiting or --active, every section' },
          LISTING_FULL_FLAG,
        ],
        options: [
          { name: 'element', valueName: 'type:id', description: 'keep the runs and steps of this element, e.g. task:task-042-login-form' },
          { name: 'phase', valueName: 'name', description: 'keep the runs and steps of this workflow phase, e.g. red' },
        ],
        example: 'wingfoil agent list --past --element task:task-042-login-form',
        fn: agentListFn,
        renderConsole: renderAgentListConsole,
      },
      // task-220 (`spec-016` §6): read-only, and a declared `HEAD` read (§5.1, `spec-006` §6 item 6).
      // Its console rendering is the `key: value` lines §6 defines, not the indented JSON every other
      // command prints until P5.1.4 (`renderConsole`, spec-008 §2). Not served over MCP before v0.4
      // (spec-016 §7): the production server does not run `registerCoreModules`.
      agentShow: {
        name: 'agentShow',
        mutates: false,
        description: 'print one recorded agent run and the commit that added it',
        positional: { name: 'run-id', required: true, description: 'the run id, <element-id>/<phase>/<n>' },
        example: 'wingfoil agent show task-042-login-form/red/1',
        fn: agentShowFn,
        renderConsole: renderAgentShowConsole,
      },
    },
  },
  {
    name: 'dna',
    description: "read and change dna.yaml, the project's structural map",
    operations: {
      // The DNA mutation surface (task-093, `dl-081-dna-mutation-surface-shape` option (E)): three
      // verbs carrying the collection in their argument rather than in the verb name, so the verb
      // count stays constant as `spec-002`'s schema grows and spec-006 §3's one-Tool-per-function rule
      // costs three Tools (`dna.add`, `dna.remove`, `dna.update`) instead of the dozen a
      // per-collection verb set would need. The path itself is the POSITIONAL `<path>` every command
      // in this CLI uses for its target (`dl-082-cli-parameter-shape`): each verb declares it as its
      // `positional` (task-120, what `--help` names), which is why no option declares it here.
      dnaAdd: {
        name: 'dnaAdd',
        mutates: true,
        description: 'add an entry to a collection, or values to a list',
        positional: { name: 'path', required: true, description: 'the collection (e.g. team.members) or list (e.g. paths.sources) to add to', surplusHint: DNA_SURPLUS_HINT },
        options: [DNA_VALUE_OPTION, ...DNA_ENTRY_OPTIONS],
        example: 'wingfoil dna add team.members --value "Ada Lovelace" --entry-email ada@example.com --entry-roles approver',
        flags: [DNA_FORCE_FLAG],
        fn: dnaAddFn,
      },
      // `remove` declares no entry-field options: it takes what to drop, never what to write.
      dnaRemove: {
        name: 'dnaRemove',
        mutates: true,
        description: 'remove a collection entry, or values from a list',
        positional: { name: 'path', required: true, description: 'the entry to remove (<collection>.<name>), or the list to remove the --value values from', surplusHint: DNA_SURPLUS_HINT },
        options: [DNA_VALUE_OPTION],
        example: 'wingfoil dna remove paths.docs --value README.md',
        flags: [DNA_FORCE_FLAG],
        fn: dnaRemoveFn,
      },
      // The FIRST `mutates: true` operation in production (spec-006 §3 dna table) — by construction an
      // MCP Tool (`dna.set`) + CLI command (`wingfoil dna set`), and the op the REQ-SYS-05 parity test
      // now actually guards (task-025-implement-dna-set). Its second positional became `--value` in
      // task-093 (`dl-082`) — a breaking change to a shipped command, made before `minor-v0.2` ships.
      dnaSet: {
        name: 'dnaSet',
        mutates: true,
        description: 'set one scalar field',
        positional: { name: 'path', required: true, description: 'the dotted path of the scalar field, e.g. project.name (double-quote a segment that contains a dot)', surplusHint: DNA_SURPLUS_HINT },
        options: [DNA_SET_VALUE_OPTION],
        example: 'wingfoil dna set project.name --value "My Project"',
        flags: [DNA_FORCE_FLAG],
        fn: dnaSetFn,
      },
      dnaShow: {
        name: 'dnaShow',
        mutates: false,
        description: 'print dna.yaml, or the value at one dotted path in it; a key the schema does not declare reads back as written',
        positional: { name: 'path', description: 'a dotted path into dna.yaml, as the write verbs take it (double-quote a segment holding a dot or made of digits alone); omit it for the whole file' },
        example: 'wingfoil dna show project',
        fn: dnaShowFn,
      },
      dnaUpdate: {
        name: 'dnaUpdate',
        mutates: true,
        description: 'change fields of an existing collection entry',
        positional: { name: 'path', required: true, description: 'the entry (<collection>.<name>), or one of its fields (<collection>.<name>.<field>) with --value', surplusHint: DNA_SURPLUS_HINT },
        options: [DNA_VALUE_OPTION, ...DNA_ENTRY_OPTIONS],
        example: 'wingfoil dna update modules.api --entry-description "Public HTTP API"',
        flags: [DNA_FORCE_FLAG],
        fn: dnaUpdateFn,
      },
    },
  },
  {
    name: 'memory',
    description: 'create Memory documents, move them through their state machine, and read them back',
    operations: {
      // The FIRST Memory-document mutation (P1.3, spec-006 §3 memory table) — `mutates: true`, so by
      // construction an MCP Tool (`memory.add`) + CLI command (`wingfoil memory add`), and the second
      // op the REQ-SYS-05 parity test now guards (alongside `dna.set`). It declares the value-bearing
      // `--type`/`--title`/`--tags` options (task-020's `CoreOperation.options` seam, reused by
      // task-021). `loadMemoryYaml` (the Memory *pillar config* loader) is deliberately NOT registered
      // here — it is a different concept from this `memory` module, which operates on Memory *documents*.
      memoryAdd: {
        name: 'memoryAdd',
        mutates: true,
        description: "create a document in its type's initial state (the first state of its sequence; draft by default) from the type's template",
        options: [
          { name: 'type', required: true, valueName: 'type', description: 'the Memory type, as the committed memory.yaml declares it' },
          { name: 'title', required: true, valueName: 'title', description: 'the document title; also the source of the {slug} token' },
          { name: 'tags', valueName: 't1,t2', description: 'comma-separated tags, written as the tags list' },
          // task-110, `spec-008-cli-grammar` §10 (`dl-107` S2): the value of an id_pattern/path token,
          // written into the frontmatter field of that name. One declared option — not one derived
          // option per field, whose first member, `--version`, is a global action flag.
          {
            name: 'set',
            repeatable: true,
            valueName: 'name=value',
            description:
              'fill the id_pattern/path token {name} and write the frontmatter field of that name (repeatable)',
          },
          // task-227 (`spec-017` §7.10, ruling R16; `spec-008` §12): link the added element to a workflow step,
          // through the `WingFoil-Instance` / `WingFoil-Step` trailers of the add commit (§4.8).
          {
            name: 'workflow',
            valueName: 'ref',
            description: 'link the document to a step of this open workflow instance (an instance id, or a workflow name)',
          },
          {
            name: 'step',
            valueName: 'key',
            description: 'the frontier step to link to, when several of the instance add this type (needs --workflow)',
          },
        ],
        example: 'wingfoil memory add --type task --title "My first task" --tags demo,quickstart',
        fn: memoryAddFn,
      },
      // P1.10 (task-049-memory-history) — `mutates: false`, so by construction an MCP Resource +
      // CLI command (`wingfoil memory history <id>`). It declares no flags and no value options: the
      // document id rides the generic bare `positional` seam (task-026), per spec-008-cli-grammar §7's
      // bare-`<id>` rule for a command whose noun already scopes the type.
      memoryHistory: {
        name: 'memoryHistory',
        mutates: false,
        description: "print a document's audit trail, reconstructed from git",
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        example: 'wingfoil memory history task-001-my-first-task',
        fn: memoryHistoryFn,
      },
      // The FIRST Memory-document READ operation (P1.5, spec-006 §3 memory table) — `mutates: false`,
      // so by construction an MCP Resource (`wingfoil://memory/search`, the mechanical form
      // spec-006 §3 pins verbatim, with none of its optional parameters) + CLI command (`wingfoil memory search`). Its keyword rides the
      // generic bare `positional` seam (task-026); `--tag`/`--status`/`--type` are OPTIONAL value
      // options (task-020's seam) — none is `required`, since the AC/BDD only mandate the bare keyword
      // form and the `--tag` filter (task-021-implement-memory-search's Execution Notes).
      memorySearch: {
        name: 'memorySearch',
        mutates: false,
        description: 'find documents by keyword and/or metadata',
        positional: { name: 'keyword', description: 'a case-insensitive substring matched against title, id, tags and body (omit it to filter by metadata alone)' },
        options: [
          { name: 'tag', valueName: 'tag', description: 'keep documents carrying this tag' },
          { name: 'status', valueName: 'status', description: 'keep documents in this state' },
          { name: 'type', valueName: 'type', description: 'keep documents of this Memory type' },
        ],
        flags: [
          { name: 'verify', description: 'mark each match whose history holds a commit the governance checks flag (spec-020)' },
          LISTING_FULL_FLAG,
        ],
        example: 'wingfoil memory search --status approved --type task',
        fn: memorySearchFn,
      },
      // task-372 (`dl-200` (a), `spec-008` §12, `spec-006` §3; design D2 (a)): read-only, the working tree. What the
      // `wingfoil://memory/{type}/{id}` Resource serves, through the same `loadMemoryDocument`. One required positional,
      // so the test-only registrar derives the Resource template `wingfoil://memory/show/{id}` (task-364); console: the
      // generic renderer (`spec-008` §2), no text of its own.
      memoryShow: {
        name: 'memoryShow',
        mutates: false,
        description: 'show one document as the wingfoil://memory/{type}/{id} Resource serves it: its metadata, path and whole file',
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        example: 'wingfoil memory show task-001-my-first-task',
        fn: memoryShowFn,
      },
      // task-372 (`dl-200` (a), `dl-215` (A), `spec-008` §12, `spec-006` §3; design D1 (a), D5 (a)): read-only, the
      // working tree's `memory.yaml`. The positional is optional, so the test-only registrar derives the static
      // Resource `wingfoil://memory/types` (task-364); `--full` changes only the listing.
      memoryTypes: {
        name: 'memoryTypes',
        mutates: false,
        description: "list the types memory.yaml declares, or print one type's resolved definition",
        positional: { name: 'type', description: 'a type memory.yaml declares (omit it to list every type)' },
        flags: [LISTING_FULL_FLAG],
        example: 'wingfoil memory types task',
        fn: memoryTypesFn,
      },
      // task-372 (`dl-200` (a), W1-R5, `spec-008` §12, `spec-006` §3; design D3 (a), D4 as amended): a read — no identity,
      // membership or agent-context step, no `--dry-run` — that runs `memory submit`'s checks through
      // `prepareMemoryTransition` and `checkMemorySubmit` and writes nothing. A finding is a completed check's failing
      // verdict (`spec-006` §2's `failed`): the report on stdout, then exit `1`. One required positional, so the
      // test-only registrar derives the Resource template `wingfoil://memory/validate/{document}` (task-364).
      memoryValidate: {
        name: 'memoryValidate',
        mutates: false,
        description: 'run the checks memory submit runs on a document, and report what it would refuse, writing nothing',
        // task-416 (`bug-296`, design D1 (a)): the positional is optional because the step form takes none; the
        // function refuses a call with neither form in the registrar's own words.
        positional: {
          name: 'document',
          description: 'a document id (or a short reference), or the path of a Memory document (it holds a / or ends in .md); omit it for the step form',
        },
        options: [
          { name: 'workflow', valueName: 'ref', description: 'step form: the open workflow instance (an instance id, or a workflow name) whose step is checked' },
          { name: 'step', valueName: 'key', description: 'step form: the full key of the step, as workflow next prints it' },
          { name: 'require', valueName: 'fields', description: "step form: comma-separated fields each created element must carry besides its type's required ones" },
        ],
        example: 'wingfoil memory validate task-001-my-first-task',
        fn: memoryValidateFn,
      },
      // P1.6 (task-045-memory-submit) — `mutates: true`: CLI `wingfoil memory submit <id>` + MCP Tool
      // `memory.submit`. The id rides the bare `positional` seam (spec-008 §7); no flags, no options.
      memorySubmit: {
        name: 'memorySubmit',
        mutates: true,
        description: "move a document one step forward along its type's sequence — for the default machine, draft → pending",
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        example: 'wingfoil memory submit task-001-my-first-task',
        fn: memorySubmitFn,
      },
      // P1.7 (task-046-memory-approve) — `mutates: true`: CLI `wingfoil memory approve <id> --reason
      // <text>` + MCP Tool `memory.approve`. The id rides the bare `positional` seam (spec-008 §7);
      // `--reason` is the one declared value option, `required` per spec-008 §2 / REQ-SEC-04 (the
      // declaration is metadata — `memoryApproveFn` does the enforcing, via `requireReason`).
      memoryApprove: {
        name: 'memoryApprove',
        mutates: true,
        approverGated: {},
        description: 'pass a gate: move a document forward from a gated state (default machine: pending → approved)',
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        options: [{ name: 'reason', required: true, valueName: 'text', description: "why you approve it, recorded as the commit's Reason:; needs the approver role" }],
        example: 'wingfoil memory approve task-001-my-first-task --reason "Scope and acceptance criteria are clear."',
        fn: memoryApproveFn,
      },
      // P1.8 (task-047-memory-reject) — `mutates: true`: CLI `wingfoil memory reject <id> --reason
      // <text>` + MCP Tool `memory.reject`. The FIRST approver-gated operation (REQ-SEC-03) and the
      // first with a `required` value option: `required` is declarative metadata only (Commander
      // registers every declared option the same way), so `memoryRejectFn` enforces it via
      // `requireReason` (REQ-SEC-04, task-041). The id rides the bare `positional` seam (spec-008 §7).
      memoryReject: {
        name: 'memoryReject',
        mutates: true,
        approverGated: {},
        description: "send a gated document back to its gate's reject target (default machine: pending → draft)",
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        options: [{ name: 'reason', required: true, valueName: 'text', description: "what must change before resubmitting, recorded as the commit's Reason: and as rejection_reason; needs the approver role" }],
        example: 'wingfoil memory reject task-001-my-first-task --reason "Add acceptance criteria before resubmitting."',
        fn: memoryRejectFn,
      },
      // P1.9 (task-048-memory-deprecate) — `mutates: true`: CLI `wingfoil memory deprecate <id>
      // [--reason <text>]` + MCP Tool `memory.deprecate`. `--reason` is declared WITHOUT `required`,
      // unlike `memoryReject`'s: `spec-008` §2 and `dl-027-req-sec-04-deprecate-reason-scope`
      // (option (a), already applied to REQ-SEC-04) make it optional on this verb, which is not an
      // approval gate. The id rides the bare `positional` seam (spec-008 §7).
      memoryDeprecate: {
        name: 'memoryDeprecate',
        mutates: true,
        description: 'retire a document, from any state, to deprecated',
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        options: [{ name: 'reason', valueName: 'text', description: "why the document is retired, recorded as the commit's Reason: (not blank when given)" }],
        example: 'wingfoil memory deprecate dl-001-use-postgresql --reason "Superseded by the hosted-DB decision."',
        fn: memoryDeprecateFn,
      },
      // task-180 (`dl-110` P1 (a)) — `mutates: true`: CLI `wingfoil memory park <id> --reason <text>` + MCP
      // Tool `memory.park`.
      // `--reason` is `required` (metadata; `memoryParkFn` enforces it via `requireReason`). The id
      // rides the bare `positional` seam (spec-008 §7).
      memoryPark: {
        name: 'memoryPark',
        mutates: true,
        description: "return a started document to an earlier state along its type's declared returns edge (for a task, in-progress → backlog)",
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        options: [{ name: 'reason', required: true, valueName: 'text', description: "why the work stops for now, recorded as the commit's Reason:" }],
        example: 'wingfoil memory park task-001-my-first-task --reason "Blocked on the schema decision; back to the backlog."',
        fn: memoryParkFn,
      },
      // task-402 (`dl-224` (a)) — `mutates: true`: CLI `wingfoil memory resume <id> --reason <text>` + MCP
      // Tool `memory.resume`. The way back out of a side state; `--reason` is `required` like `park`'s.
      memoryResume: {
        name: 'memoryResume',
        mutates: true,
        description: "leave a side state back to the state it was entered from (for a plan, parked → active)",
        positional: { name: 'id', required: true, description: 'the document id, e.g. task-001-my-first-task, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        options: [{ name: 'reason', required: true, valueName: 'text', description: "why the work starts again, recorded as the commit's Reason:" }],
        example: 'wingfoil memory resume plan-001-my-run --reason "The approver answered; the run goes on."',
        fn: memoryResumeFn,
      },
      // task-127 (`dl-108`) — `mutates: true`: CLI `wingfoil memory amend <id> --reason <text>` + MCP
      // Tool `memory.amend`. Approver-gated like `memoryApprove`, so `--reason` is `required`
      // (metadata; `memoryAmendFn` enforces it via `requireReason`). The id rides the bare
      // `positional` seam (spec-008 §7), which also gives it task-129's surplus-operand refusal.
      memoryAmend: {
        name: 'memoryAmend',
        mutates: true,
        approverGated: {},
        description: 'record an uncommitted correction to a document as an amendment, leaving its state unchanged',
        positional: { name: 'id', required: true, description: 'the document id, e.g. spec-001-storage-layout, or a short reference (e.g. dl-1, or a unique prefix of the id)' },
        options: [
          {
            name: 'reason',
            required: true,
            valueName: 'text',
            description: "why the document is corrected, recorded as the commit's Reason:; needs the approver role",
          },
        ],
        example: 'wingfoil memory amend spec-001-storage-layout --reason "Later measurements corrected the §2 figures."',
        fn: memoryAmendFn,
      },
    },
  },
  {
    name: 'directives',
    description: 'list the directives and the roles they apply to',
    operations: {
      directivesList: {
        name: 'directivesList',
        mutates: false,
        description: 'list directives with the roles each is assigned to',
        options: [{ name: 'role', valueName: 'role', description: 'keep only the directives that apply to this role, globals included' }],
        flags: [LISTING_FULL_FLAG],
        example: 'wingfoil directives list --role developer',
        fn: directivesListFn,
      },
    },
  },
  // task-362 (`spec-019` §1): the flat, self-named `wingfoil capabilities`, the one operation that reads no project
  // (`readsProject: false`): its document is a property of the build. Its console text is its own (§3.5), so
  // `dl-043`'s generic renderer does not apply to it.
  {
    name: 'capabilities',
    operations: {
      capabilities: {
        name: 'capabilities',
        mutates: false,
        readsProject: false,
        description: 'print the file formats this WingFoil reads, its commands and the capabilities it provides',
        example: 'wingfoil capabilities --format json',
        renderConsole: (value) => renderCapabilitiesConsole(value as CapabilitiesDocument),
        fn: capabilitiesFn,
      },
    },
  },
  {
    name: 'paths',
    operations: {
      // Self-named (operation name === module name) — the flat/no-verb `wingfoil paths [category]`
      // form (see `deriveVerb`, `./registry.ts`), not `wingfoil paths paths`. `category` rides the
      // generic bare positional (task-026's seam), declared as `positional` so `--help` names it.
      paths: {
        name: 'paths',
        mutates: false,
        description: 'print the resource paths declared in dna.yaml paths:',
        positional: { name: 'category', description: PATHS_CATEGORY_DESCRIPTION },
        flags: [{ name: 'list', description: 'accepted for the planned drill-down view; it does not change the output yet' }],
        example: 'wingfoil paths sources',
        fn: pathsFn,
      },
    },
  },
  // task-365 (`spec-020` §2.1): the flat, self-named `wingfoil verify`, read-only and CLI only — the production MCP
  // server derives only Tools from `CORE_MODULES` and serves it on no channel (design D5 (a)). Its console text is its
  // own (§7).
  {
    name: 'verify',
    operations: {
      verify: {
        name: 'verify',
        mutates: false,
        description: 'check a commit range against the Memory and approval contracts',
        options: VERIFY_OPTIONS,
        example: 'wingfoil verify --base origin/main',
        // The function itself, not a wrapper, so a caller can tell which renderer the command uses.
        renderConsole: renderVerifyConsole as (value: unknown) => string,
        fn: verifyFn,
      },
    },
  },
  {
    name: 'workflow',
    description: 'start and end workflows, read, create and remove the workflows the project declares, and record the steps nothing else completes (no step is executed yet)',
    operations: {
      // task-204 (`spec-017` §7.5–§7.6, §8): both read `HEAD`, a declared exception (§1.1, ruling R15;
      // `spec-006` §6 item 6), from the snapshot and deduction `workflow next` / `status` answer from. A
      // `spec-003` error at `HEAD` (loader or core check, task-194) is `VALIDATION`, exit 1, with every
      // diagnostic in `details`; warnings ride the payload's `diagnostics`. The MCP Resources
      // `wingfoil://workflows…` are not these operations and keep the working tree (spec-017 §9).
      workflowList: {
        name: 'workflowList',
        mutates: false,
        description: 'list the workflows you can run now, as committed at HEAD',
        flags: [
          { name: 'all', description: 'list every workflow, the includable ones no open workflow has reached as well' },
          LISTING_FULL_FLAG,
        ],
        example: 'wingfoil workflow list --all',
        fn: workflowListFn,
      },
      // task-216 (`spec-017` §7.3): reads `HEAD`, gating (§1.1 item 1): its first step is what `agent execute
      // --next` launches on. Exit 0 for every deduced outcome; 1 for a `spec-003` error or an unknown `<ref>`.
      // Console: the step's key, trail, role, scope, actions with bindings, directive ids and any "human
      // needed" line (§8). The MCP Resource `wingfoil://workflows/-/next` serves the same payload (task-239,
      // `src/mcp/workflow-resource.ts`).
      workflowNext: {
        name: 'workflowNext',
        mutates: false,
        description: 'print the next step of an open workflow: its verb, role, element, directives and bindings, as committed at HEAD',
        positional: { name: 'ref', description: 'a workflow name or an open workflow instance id (default: the active instance)' },
        options: [{ name: 'assigned-to', valueName: 'who', description: "keep the steps whose role 'me', a member name or email, or a role name holds" }],
        example: 'wingfoil workflow next --assigned-to me',
        fn: workflowNextFn,
        renderConsole: renderNextConsole as (value: unknown) => string,
      },
      // task-217 (`spec-017` §7.1–§7.2): both decide at `HEAD` (§1.1 item 1, gating). `start` records the
      // instance as a `plan` element in one commit (`wf(plan): add`), the plan left `draft` for its author's
      // `memory submit` (task-346); `end` closes it
      // with `wf(plan): finalize <id> [active → done]`. The MCP Tools `workflow.start` / `workflow.end` are
      // served by the production server since v0.4 (`registerCoreTools`, P5.2.3).
      workflowStart: {
        name: 'workflowStart',
        mutates: true,
        description: 'start a workflow: record it as a draft plan element and print its first step',
        positional: { name: 'name', required: true, description: 'the startable workflow to start' },
        options: [
          {
            name: 'element',
            valueName: 'type:id',
            description:
              "the element the workflow runs on, when it declares one, or its context element, when it declares none; the id may be a short reference; none records no context (default: the active workflow's element, of that type or, for a workflow that declares none, when the active workflow declares one)",
          },
          { name: 'title', valueName: 'title', description: "the plan's title (default: '<workflow> — <phase>')" },
          {
            name: 'set',
            repeatable: true,
            valueName: 'name=value',
            description: "override a derived plan token: phase=<v> (default: the element's id, else 1) or scope=<v> (default: the workflow name)",
          },
        ],
        example: 'wingfoil workflow start release-cycle --element release:minor-v1',
        fn: workflowStartFn,
        renderConsole: renderStartConsole as (value: unknown) => string,
      },
      workflowEnd: {
        name: 'workflowEnd',
        mutates: true,
        description: 'end a complete workflow: move its plan element to done; the previous open workflow becomes active',
        positional: { name: 'ref', description: 'a workflow name or an open workflow instance id (default: the active instance)' },
        example: 'wingfoil workflow end',
        fn: workflowEndFn,
        renderConsole: renderEndConsole as (value: unknown) => string,
      },
      // task-226 (`spec-017` §7.9, ruling R11): records a checkpoint, an `awaits` or an approval no element
      // carries as one commit with no file change, `workflow: finalize <instance> <key>`, carrying the
      // phase-record trailers. Gates on the deduction and `dna.yaml` at `HEAD` (§11). The MCP Tool
      // `workflow.finalize` is served by the production server since v0.4 (`registerCoreTools`, P5.2.3, §9).
      workflowFinalize: {
        name: 'workflowFinalize',
        mutates: true,
        approverGated: { when: 'on a phase that declares approval:' },
        description: 'record that a step of an open workflow is complete, as an empty commit with the phase-record trailers',
        positional: { name: 'ref', description: 'a workflow name or an open workflow instance id (default: the active instance)' },
        options: [
          { name: 'step', valueName: 'key', description: 'the frontier step to record, by its key (default: the next step)' },
          { name: 'reason', valueName: 'text', description: 'why; required on a phase that declares approval:, recorded with an Approver: line' },
        ],
        example: 'wingfoil workflow finalize --step dev-loop.red@task:task-130',
        fn: workflowFinalizeFn,
        renderConsole: renderFinalizeConsole as (value: unknown) => string,
      },
      // task-294 (`spec-017` §7.11, P4.21, `dl-187`): records which step an existing element counts as created by, as
      // one commit with no file change, `workflow: adopt <instance> <key> <type>:<id>`, carrying the provenance trailers;
      // `--plan` proposes the adoptions and writes nothing, `--plan --apply` writes them and needs the approver. Gates on
      // the deduction and `dna.yaml` at `HEAD` (§11). The MCP Tool `workflow.adopt` is v0.4 (P5.2.3, §9).
      workflowAdopt: {
        name: 'workflowAdopt',
        mutates: true,
        approverGated: { when: 'with plan and apply' },
        description: 'record which step of an open workflow an existing element counts as created by, as an empty commit (--plan proposes every adoption, --plan --apply writes them)',
        positional: { name: 'ref', required: true, description: 'a workflow name or an open workflow instance id' },
        options: [
          { name: 'step', valueName: 'key', description: 'the frontier step the element counts as created by (default: the one frontier step that adds its type)' },
          { name: 'element', valueName: 'type:id', description: "the existing element to adopt; the id may be a short reference (default: the step's one candidate)" },
          { name: 'reason', valueName: 'text', description: 'why; required except with --plan alone, recorded in the commit' },
        ],
        flags: [
          { name: 'plan', description: 'propose the adoptions every step blocked on a creation needs, and write nothing' },
          { name: 'apply', description: 'with --plan: write the proposed adoptions, one commit per step (needs the approver role)' },
        ],
        example: 'wingfoil workflow adopt sw-life-cycle-1-plan --plan',
        fn: workflowAdoptFn,
        renderConsole: renderAdoptConsole,
      },
      // task-295 (`spec-017` §7.12, P4.21, `dl-187` C5): remaps an open instance's records from a renamed step key, as one
      // commit with no file change, `workflow: rekey <instance> <from> <to>`, carrying the rekey trailers; needs the
      // approver. Gates on the registry, the deduction and `dna.yaml` at `HEAD` (§11). The MCP Tool `workflow.rekey` is
      // v0.4 (P5.2.3, §9).
      workflowRekey: {
        name: 'workflowRekey',
        mutates: true,
        approverGated: {},
        description: 'remap the records of an open workflow from a renamed step key to its new one, as an empty commit (approver only)',
        positional: { name: 'ref', required: true, description: 'a workflow name or an open workflow instance id' },
        flags: [{ name: 'move', description: "move the open workflow to the workflows at HEAD instead of remapping a key; takes no --from or --to" }],
        options: [
          { name: 'from', valueName: 'key', description: 'the renamed step key, <workflow>.<phase>, that the registry no longer declares' },
          { name: 'to', valueName: 'key', description: 'the step key it was renamed to, <workflow>.<phase>, declared by the registry' },
          { name: 'reason', valueName: 'text', description: 'why; required, recorded with an Approver: line' },
        ],
        example: 'wingfoil workflow rekey sw-life-cycle-1-plan --from sw-life-cycle.seed-first-release-line --to sw-life-cycle.seed-release-line --reason "phase renamed"',
        fn: workflowRekeyFn,
        renderConsole: renderRekeyConsole,
      },
      // task-225 (`spec-017` §7.4, §5.1–§5.4): reads `HEAD`, declared (§1.1, ruling R15), from the deduction `next`
      // answers from. Every open instance with its phases, frontier and late elements, the pending approvals routed
      // to `dna.yaml` members, and the ungated elements; the console view's "human needed" lines are the v0.3
      // notification channel (§5.3). The MCP Resource `wingfoil://workflows/-/status` serves the same payload
      // (task-239, `src/mcp/workflow-resource.ts`).
      workflowStatus: {
        name: 'workflowStatus',
        mutates: false,
        description: 'print every open workflow, its pending approvals and who they are routed to, and the elements waiting at a gate, as committed at HEAD',
        positional: { name: 'ref', description: 'a workflow name or an open workflow instance id (default: every open instance)' },
        // task-374 (`bug-341`, `spec-017` §7.4): a console-only flag — the renderer reads it (`spec-006` §2's `call`);
        // `json`, `yaml` and the MCP Resource are the same with or without it.
        flags: [{ name: 'full', description: 'list the ungated elements one per line instead of the summary line (console only)' }],
        example: 'wingfoil workflow status',
        fn: workflowStatusFn,
        renderConsole: renderStatusConsole as (value: unknown, call?: StatusConsoleCall) => string,
      },
      // task-383 (`spec-017` §7.13, `bug-485`): reads one run as a tree, writes nothing — an open instance at `HEAD`, a
      // closed run at its end commit's first parent, or (`--preview`) what a start would deduce. Not a Tool and served
      // on no MCP channel until `dl-040` (§9).
      workflowTree: {
        name: 'workflowTree',
        mutates: false,
        description: 'print one workflow run as a tree of its phases and their evidence: an open instance, a closed run, or what a start would deduce',
        positional: { name: 'ref', required: true, description: 'a workflow name or an open instance id, or the id of a closed instance plan (with --preview: a workflow name)' },
        options: [{ name: 'element', valueName: 'type:id|none', description: 'with --preview: the element the start would bind, as workflow start reads it' }],
        flags: [{ name: 'preview', description: 'show what workflow start <ref> would deduce, and write nothing' }],
        example: 'wingfoil workflow tree sw-life-cycle-1-plan',
        fn: workflowTreeFn,
        renderConsole: renderTreeConsole as (value: unknown) => string,
      },
      workflowShow: {
        name: 'workflowShow',
        mutates: false,
        description: 'print one workflow resolved, its included workflows nested under their phases, as committed at HEAD',
        positional: { name: 'ref', required: true, description: 'a workflow name, or the id of a workflow instance plan, open or closed' },
        example: 'wingfoil workflow show release-cycle',
        fn: workflowShowFn,
      },
      // task-211 (`spec-017` §7.7–§7.8, REQ-SEC-07): both decide at `HEAD` (§11) and write one commit with the
      // workflow file and `workflows.yaml` (`wf(workflow): create|remove <name>`), after loading the registry the
      // commit would leave. `create`'s one filesystem read is its target's existence (`dl-086`); `remove` refuses
      // a built-in, a workflow another one includes (`dl-030`; the referrer source is `include:` alone, `dl-066`
      // option 1) and one with an open instance. The MCP Tools `workflow.create` / `workflow.remove` are v0.4.
      workflowCreate: {
        name: 'workflowCreate',
        mutates: true,
        description: 'create a custom workflow file with one phase and include it in workflows.yaml',
        positional: { name: 'name', required: true, description: 'the new workflow, written to .wingfoil/workflows/custom/<name>.yaml' },
        options: [
          { name: 'kind', valueName: 'main|sub', description: 'main: startable; sub: includable (or declare --startable / --includable instead)' },
          { name: 'element', valueName: 'type', description: 'the Memory type the workflow runs on' },
          { name: 'description', valueName: 'text', description: "the workflow's description" },
        ],
        flags: [
          { name: 'startable', description: 'the workflow can be started on its own (instead of --kind)' },
          { name: 'includable', description: "a phase can include the workflow (instead of --kind)" },
        ],
        example: 'wingfoil workflow create arch-review --kind main',
        fn: workflowCreateFn,
        renderConsole: renderCreateConsole as (value: unknown) => string,
      },
      workflowRemove: {
        name: 'workflowRemove',
        mutates: true,
        description: 'delete a custom workflow and its workflows.yaml entry, unless another workflow includes it or an open workflow runs it',
        positional: { name: 'ref', required: true, description: 'a workflow name, or the id of an open workflow instance (built-in workflows cannot be removed)' },
        example: 'wingfoil workflow remove arch-review',
        fn: workflowRemoveFn,
        renderConsole: renderRemoveConsole as (value: unknown) => string,
      },
    },
  },
  // task-050-directive-create (P3.1). A `directive` (SINGULAR) module, DISTINCT from the `directives`
  // module above, because `CoreModule.name` IS the wire-visible `wingfoil <noun>` segment
  // (`buildCliCommands`, `src/cli/registrar.ts`) and the `{module}.{verb}` MCP Tool name
  // (`deriveMcpToolName`, `src/mcp/registrar.ts`) — and the P3 pillar deliberately exposes TWO nouns:
  // `wingfoil directive create|assign|remove` (BDD P3.1/P3.2/P3.3; spec-008-cli-grammar §1 lists the
  // noun as singular `directive`) alongside `wingfoil directives list` (BDD P3.4). spec-006 §3's own
  // directives table pins both spellings on adjacent rows (`wingfoil directive create` + Tool
  // `directive.create`; `wingfoil directives list` + Resource `wingfoil://directives/list`). Filing
  // `directiveCreate` under the plural module would instead derive `wingfoil directives
  // directive-create` (`deriveVerb` kebab-cases the whole name when it does not start with the module
  // name), contradicting all of the above — so a second module is what realizes the approved contract
  // without touching `deriveVerb` or either registrar. Placed last purely to keep this task's diff off
  // the concurrently-edited `directives` block; `enumerateOperations` sorts, so position is inert.
  {
    name: 'directive',
    description: 'create, assign and remove custom directives, and show the one that applies for an id',
    operations: {
      // The FIRST Directives-pillar mutation (P3.1) — `mutates: true`, so by construction an MCP Tool
      // (`directive.create`) + CLI command (`wingfoil directive create`), and the third op the
      // REQ-SYS-05 parity test guards (alongside `dna.set` and `memory.add`). `--name` is declared
      // `required` as metadata; `directiveCreateFn` itself enforces it (throwing a `UsageError` →
      // exit 2), matching `memoryAdd`'s `--type`/`--title` precedent.
      directiveCreate: {
        name: 'directiveCreate',
        mutates: true,
        description: 'create a custom directive from a scaffold',
        options: [{ name: 'name', required: true, valueName: 'name', description: 'the new directive, written to .wingfoil/directives/custom/<name>.md' }],
        example: 'wingfoil directive create --name api-style',
        fn: directiveCreateFn,
      },
      // P3.2 (task-051-directive-assign) — on this SINGULAR module per dl-041 B, so `deriveVerb` yields
      // `assign`: CLI `wingfoil directive assign`, Tool `directive.assign`.
      directiveAssign: {
        name: 'directiveAssign',
        mutates: true,
        description: 'assign one or more directives to a role in roles.yaml',
        options: [
          { name: 'directive', required: true, valueName: 'name[,name...]', description: 'the directive(s) to assign, comma-separated' },
          { name: 'role', required: true, valueName: 'role', description: 'the role to assign them to, as the committed dna.yaml declares it' },
        ],
        // task-169 (`dl-062` Q1 option 3): the opt-in to the whole-file rewrite the in-place editor
        // would otherwise refuse. A per-command flag, documented in spec-008 §12, not §2.
        flags: [{ name: 'force', description: 'rewrite the whole roles.yaml when it cannot be edited in place (comments and formatting are not kept)' }],
        example: 'wingfoil directive assign --directive api-style --role developer',
        fn: directiveAssignFn,
      },
      // P3.3 (task-052-directive-remove) — on this SINGULAR module per dl-041 B, so `deriveVerb`
      // yields `remove`: CLI `wingfoil directive remove <name>`, Tool `directive.remove`. It declares
      // no flags and no value options: the name rides the bare `positional` seam (spec-008 §7), like
      // `memory submit <id>`. Completes REQ-SEC-07 for the directive surface (clause (a) via
      // task-042's `requireCustomAsset`, clause (b) via `checkUnreferenced` — dl-030).
      directiveRemove: {
        name: 'directiveRemove',
        mutates: true,
        description: 'delete a custom directive',
        positional: { name: 'name', required: true, description: 'the custom directive to delete (built-in directives cannot be removed)' },
        example: 'wingfoil directive remove api-style',
        fn: directiveRemoveFn,
      },
      // task-371 (`dl-200` (a), `spec-008` §12, `spec-006` §3; design D4 (a)): read-only, the working tree. One required
      // positional, so the test-only registrar derives the Resource template `wingfoil://directive/show/{name}`
      // (task-364); console: the generic renderer (`spec-008` §2), no text of its own.
      directiveShow: {
        name: 'directiveShow',
        mutates: false,
        description: 'show the directive file that applies for an id, with its body and the warnings that name it',
        positional: { name: 'name', required: true, description: 'the directive id to show' },
        example: 'wingfoil directive show testing',
        fn: directiveShowFn,
      },
    },
  },
];
