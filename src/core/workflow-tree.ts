/**
 * `wingfoil workflow tree <ref> [--preview [--element <type:id>]]` (task-383, `bug-485`; `spec-017` §7.13, §8
 * `TreeResult` / `RunTree` / `PhaseNode`, §9, §10; P4.5, P5.1.4). Reads one workflow run as a tree and writes nothing.
 *
 * **Baseline: `HEAD`, declared** (§1.1), as `workflow status`. `<ref>` is resolved in §7.13's order on the `HEAD`
 * snapshot:
 * 1. an **open instance** (§3.3: a workflow name or an open instance id) — the instance's deduction at `HEAD`, with its
 *    tree (`deduceWorkflowState(…, { tree: true })`, D4), its frontier built as `workflow status` builds it and the
 *    adoptions that frontier needs (`planAdoptions`, `workflow adopt --plan`'s proposals);
 * 2. an **instance plan** (`plan`, `parent` empty) that is no open instance — the **closed run**: its end commit is the
 *    newest commit of the plan file's history (`git log -- <path>` at `HEAD`) at which the plan's status is not an open
 *    plan's while at its first parent it is; the run is deduced at that first parent, on the snapshot read there
 *    (`readDeductionSnapshotAtCommit`) with `HEAD`'s dirty paths (D5), where the plan must be an open instance;
 * 3. a **phase plan** (`plan`, `parent` set) — `<ref> is a phase plan of <parent>, not a workflow run`;
 * 4. a **loaded workflow** — `workflow is not open: <ref>`, with the `--preview` hint;
 * 5. anything else — `unknown workflow: <ref>`. Each refusal is `NOT_FOUND`, exit `1`.
 *
 * **The preview** (`--preview`, §7.13's third form) is not built in this step of the task: it is refused as such.
 * `--element` without `--preview` is a usage error (exit `2`, `spec-008` §12), raised before any read.
 *
 * **Stdout carries only the answer** (`dl-176` (a)): the payload's `diagnostics` — the deduction's, then the approval
 * diagnostics of the frontier; no `W_INSTANCE_PRE_MARKER`, which `spec-017` §2 gives to `workflow status` only — are
 * handed to the CLI as success warnings by the operation's fn (`src/core/index.ts`).
 */
import { planAdoptions } from '../workflow/adopt';
import {
  deduceWorkflowState,
  OPEN_PLAN_STATUSES,
  PLAN_TYPE,
  resolveInstanceRef,
  type Baseline,
  type Deduction,
  type DeductionSnapshot,
  type ElementRef,
  type Instance,
  type InstanceDeduction,
  type IterationCounts,
  type PhaseNode,
  type RunTree,
  type ScopeRef,
} from '../workflow/deduce';
import type { Diagnostic } from '../validation';
import { readRevisionPaths } from '../storage';

import { coreErr, coreOk, type CoreResult } from './types';
import { UsageError } from './usage-error';
import { frontmatterStatus, instancePlanIds, readDeductionSnapshotAtCommit, readDeductionSnapshotAtHead, readPathCommits } from './workflow-deduction';
import { approvalDiagnostics, buildStep, readNextInputs, type Step } from './workflow-next';
import { unknownWorkflowMessage } from './workflow-list-show';

/** The usage error of `--element` without `--preview` (`spec-008` §12, `spec-017` §7.13). */
export const ELEMENT_NEEDS_PREVIEW = 'invalid flag combination: --element needs --preview';

/** The refusal of `--preview` while the preview is not built (task-383's split green: the preview is its last step). */
export const PREVIEW_NOT_BUILT = 'workflow tree --preview is not available in this build yet';

/** The hint of `workflow is not open: <ref>` under `tree` (`spec-017` §7.13, §10). */
export function treePreviewHint(ref: string): string {
  return `wingfoil workflow tree ${ref} --preview shows what a start would deduce`;
}

/** One adoption a frontier step needs (`spec-017` §8 `TreeResult.adoptions`): its type and its candidates. */
export interface TreeAdoption {
  readonly step: string;
  readonly type: string;
  readonly candidates: readonly ElementRef[];
}

/** The run `tree` read (`spec-017` §8 `TreeResult.run`). */
export interface TreeRun {
  readonly instance: Instance;
  readonly open: boolean;
  /** The plan's status at `HEAD`; `null` for a preview. */
  readonly planStatus: string | null;
  /** The run's start commit; `null` for a preview. */
  readonly startCommit: string | null;
  /** The end commit of a closed run; `null` for an open run and a preview. */
  readonly endCommit: string | null;
  /** The commit the tree was deduced at: `HEAD`, or a closed run's end commit's first parent. */
  readonly deducedAt: string;
}

/** `workflow tree`'s answer (`spec-017` §8 `TreeResult`), keys in that order. */
export interface TreeResult {
  readonly baseline: Baseline;
  readonly run: TreeRun;
  readonly preview: boolean;
  readonly tree: RunTree;
  readonly frontier: readonly Step[];
  readonly adoptions: readonly TreeAdoption[];
  readonly diagnostics: readonly Diagnostic[];
}

/** What `workflow tree` is asked (the CLI's positional, `--preview` and `--element`). */
export interface TreeRequest {
  readonly ref: string;
  readonly preview?: boolean;
  readonly element?: string;
}

/** The end commit of a closed run and its first parent (§7.13), or `null` when the plan never closed an open run. */
function findEnd(root: string, path: string): { end: string; parent: string } | null {
  const rows = readPathCommits(root, path).filter((row): row is { commit: string; parent: string } => row.parent !== null);
  if (rows.length === 0) return null;
  // One batched read of the plan at every listed commit and at its first parent (`git cat-file --batch`).
  const contents = readRevisionPaths(
    root,
    rows.flatMap((row) => [
      { rev: row.commit, path },
      { rev: row.parent, path },
    ]),
  );
  const open = (raw: string | null, rev: string): boolean => OPEN_PLAN_STATUSES.includes(frontmatterStatus(raw, `${rev}:${path}`) ?? '');
  for (const [index, row] of rows.entries()) {
    if (!open(contents[2 * index]!, row.commit) && open(contents[2 * index + 1]!, row.parent)) return { end: row.commit, parent: row.parent };
  }
  return null;
}

/** The instance-plan and phase-plan documents of `snapshot` with id `ref`. */
function planDocument(snapshot: DeductionSnapshot, ref: string): { readonly path: string; readonly status: string | null; readonly parent: string | null } | null {
  for (const { path, frontmatter } of snapshot.documents) {
    if (frontmatter['type'] !== PLAN_TYPE || frontmatter['id'] !== ref) continue;
    const parent = typeof frontmatter['parent'] === 'string' && frontmatter['parent'].trim() !== '' ? frontmatter['parent'] : null;
    return { path, status: typeof frontmatter['status'] === 'string' ? frontmatter['status'] : null, parent };
  }
  return null;
}

/** The tree answer for one deduced instance: its frontier and adoptions only when the run is open at `HEAD`. */
function treeResult(
  root: string,
  snapshot: DeductionSnapshot,
  deduction: Deduction,
  entry: InstanceDeduction,
  run: Omit<TreeRun, 'instance' | 'deducedAt'>,
  baseline: Baseline,
): TreeResult {
  const inputs = run.open ? readNextInputs(root, snapshot, deduction) : null;
  const frontier = inputs === null ? [] : entry.frontier.map((step) => buildStep(step, inputs));
  const adoptions: TreeAdoption[] = run.open
    ? planAdoptions(snapshot, entry.instance.id)
        .steps.filter((step) => !step.recorded)
        .map(({ step, type, candidates }) => ({ step, type, candidates }))
    : [];
  return {
    baseline,
    run: { instance: entry.instance, ...run, deducedAt: deduction.baseline.commit },
    preview: false,
    // Every instance carries its tree under `{ tree: true }`.
    tree: entry.tree!,
    frontier,
    adoptions,
    diagnostics: [...deduction.diagnostics, ...approvalDiagnostics(frontier, inputs?.dnaYaml ?? null)],
  };
}

/**
 * `workflow tree <ref>` at `HEAD` (`spec-017` §7.13): the open instance, or the closed run, `ref` names, as a tree.
 *
 * @throws `UsageError` for `--element` without `--preview`; `DiagnosticsError` (`VALIDATION`) when the registry at a
 *   commit read has a `spec-003` error; `StorageError` when git cannot answer.
 */
export function workflowTreeAtHead(root: string, request: TreeRequest): CoreResult<TreeResult> {
  if (request.element !== undefined && request.preview !== true) throw new UsageError(ELEMENT_NEEDS_PREVIEW);
  if (request.preview === true) return coreErr({ code: 'VALIDATION', message: PREVIEW_NOT_BUILT, details: { ref: request.ref } });
  const { ref } = request;

  const snapshot = readDeductionSnapshotAtHead(root);
  const deduction = deduceWorkflowState(snapshot, { tree: true });
  const plan = planDocument(snapshot, ref);
  const open = resolveInstanceRef(deduction, ref);
  if (open !== null) {
    const status = planDocument(snapshot, open.instance.id)?.status ?? open.instance.planStatus;
    return coreOk(treeResult(root, snapshot, deduction, open, { open: true, planStatus: status, startCommit: open.instance.startCommit, endCommit: null }, deduction.baseline));
  }

  if (instancePlanIds(snapshot.documents).includes(ref) && plan !== null) {
    const ended = findEnd(root, plan.path);
    const before = ended === null ? null : deduceWorkflowState(readDeductionSnapshotAtCommit(root, ended.parent, ended.parent, { dirty: snapshot.dirty }), { tree: true });
    const entry = before?.instances.find((candidate) => candidate.instance.id === ref) ?? null;
    if (ended === null || before === null || entry === null) return coreErr({ code: 'NOT_FOUND', message: `workflow run never opened: ${ref}`, details: { ref } });
    return coreOk(
      treeResult(root, snapshot, before, entry, { open: false, planStatus: plan.status, startCommit: entry.instance.startCommit, endCommit: ended.end }, deduction.baseline),
    );
  }

  if (plan !== null && plan.parent !== null) {
    return coreErr({ code: 'NOT_FOUND', message: `${ref} is a phase plan of ${plan.parent}, not a workflow run`, details: { ref } });
  }
  if (snapshot.workflows.some((workflow) => workflow.name === ref)) {
    return coreErr({ code: 'NOT_FOUND', message: `workflow is not open: ${ref}`, details: { ref }, hint: treePreviewHint(ref) });
  }
  return coreErr({ code: 'NOT_FOUND', message: unknownWorkflowMessage(ref), details: { ref } });
}

// --- console --------------------------------------------------------------------------------------

/** `<type>:<id>` of an element scope, `<collection>#<key>` of a collection entry. */
function scopeText(scope: ScopeRef): string {
  return 'item' in scope ? `${scope.item.collection}#${scope.item.key}` : `${scope.element.type}:${scope.element.id}`;
}

/** A node's detail, as `workflow status` prints a phase's (counts, the no-iteration note, `vacuous`), or its missing evidence. */
function nodeDetail(node: PhaseNode): string {
  const counts: IterationCounts | undefined = node.iterations?.counts;
  const parts =
    counts === undefined
      ? []
      : (['eligible', 'entered', 'complete', 'late'] as const).filter((name) => counts[name] > 0).map((name) => `${name} ${counts[name]}`);
  const note = counts?.note !== undefined ? [counts.note] : node.vacuous === true ? ['vacuous'] : [];
  const missing = node.evidence !== undefined && node.evidence.missing.length > 0 ? [`missing: ${node.evidence.missing.join(', ')}`] : [];
  const detail = [...parts, ...note, ...missing];
  return detail.length === 0 ? '' : ` (${detail.join(', ')})`;
}

/** One line per node, two spaces of indent per depth; a complete iteration entry or include on its one line. */
function treeLines(tree: RunTree, depth: number): string[] {
  const indent = '  '.repeat(depth);
  return tree.phases.flatMap((node) => {
    const lines = [`${indent}${node.phase} ${node.state}${nodeDetail(node)}`];
    if (node.sub !== undefined && node.state !== 'complete') lines.push(...treeLines(node.sub, depth + 1));
    for (const entry of node.iterations?.entries ?? []) {
      lines.push(`${indent}  ${scopeText(entry.scope)} ${entry.state}`);
      if (entry.state !== 'complete') lines.push(...treeLines(entry.tree, depth + 2));
    }
    return lines;
  });
}

/** `workflow adopt --plan`'s sentence for one adoption. */
function adoptionLine(adoption: TreeAdoption): string {
  const refs = adoption.candidates.map((ref) => `${ref.type}:${ref.id}`);
  if (refs.length === 0) return `step ${adoption.step}: no candidate of type ${adoption.type}`;
  if (refs.length === 1) return `step ${adoption.step}: 1 candidate ${refs[0]!}`;
  return `step ${adoption.step}: ${refs.length} candidates ${refs.join(', ')}`;
}

/**
 * `workflow tree`'s `--format console` rendering (`spec-017` §8's `tree` sentence; design item 6, ruling D9): the run's
 * head lines, one line per phase node indented by its depth, the frontier keys and the adoptions. No diagnostic. Pure.
 */
export function renderTreeConsole(result: TreeResult): string {
  const { run } = result;
  const standing = result.preview ? 'preview' : `${run.open ? 'open' : 'closed'}, plan ${run.planStatus ?? 'none'}`;
  const element = run.instance.element;
  const lines = [
    `run ${run.instance.id} (${run.instance.workflow}) — ${standing}`,
    `  element: ${element === null ? '(none)' : `${element.type}:${element.id} (${element.status})`}`,
    `  start: ${run.startCommit ?? 'none'}, end: ${run.endCommit ?? 'none'}, deduced at: ${run.deducedAt}`,
    'phases:',
    ...treeLines(result.tree, 1),
  ];
  if (result.frontier.length === 0) lines.push('frontier: none');
  else lines.push('frontier:', ...result.frontier.map((step) => `  - ${step.key}`));
  if (result.adoptions.length === 0) lines.push('adoptions: none');
  else lines.push('adoptions:', ...result.adoptions.map((adoption) => `  - ${adoptionLine(adoption)}`));
  return `${lines.join('\n')}\n`;
}
