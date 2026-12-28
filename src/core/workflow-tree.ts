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
 *    newest commit of the plan's history at which the plan is an open instance at the commit's first parent and is
 *    none at the commit: its status is not an open plan's there, or the file was moved (the history is followed by the
 *    plan's id across moves, `findEnd`) and the moved file is not an open instance any more, whatever its status. A
 *    moved plan that is still `active` ends its run at the move only when the move leaves it no open instance: its new
 *    start commit carries no start marker and a marked start precedes it (§3.2); otherwise it stays an open instance. The run is deduced at that first parent,
 *    on the snapshot read there (`readDeductionSnapshotAtCommit`) with `HEAD`'s dirty paths (D5);
 * 3. a **phase plan** (`plan`, `parent` set) — `<ref> is a phase plan of <parent>, not a workflow run`;
 * 4. a **loaded workflow** — `workflow is not open: <ref>`, with the `--preview` hint;
 * 5. anything else — `unknown workflow: <ref>`. Each refusal is `NOT_FOUND`, exit `1`.
 *
 * **The preview** (`--preview`, §7.13's third form): `<ref>` is a workflow name, `--element` is read as `start` reads
 * it, and `start`'s refusals at `HEAD` apply but those of the writer — the git identity, the team membership, the agent
 * context — and of the write side (the write guard and `memory add`'s checks of the plan type's `id_pattern` and
 * template): an initialized project, a loaded and startable workflow, the `plan` type, the
 * element (`resolveStartElement`) and the id (`planTokens`, with no `--set` and no `--title`), both from
 * `./workflow-start-end`. The plan `start` would add is put into the `HEAD` snapshot — a `draft` document at the path
 * the `plan` type's pattern gives, in path order, its start the empty commit at position `-1`, marked (D6) — so it is
 * the active instance with an empty walk; its adoptions are `workflow adopt --plan`'s on that snapshot. Nothing is
 * written. `--element` without `--preview` is a usage error (exit `2`, `spec-008` §12), raised before any read.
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
import { parseYaml, type Diagnostic } from '../validation';
import { expandFieldTokens, resolveElementReference, type ElementReferenceResolution } from '../memory';
import type { MemoryDocumentSummary } from '../memory/query';
import { readRevisionPaths, runGitRead, splitFrontmatter } from '../storage';
import { workflowFacts } from '../workflow/schema';

import { parseElementRef } from './element-ref';
import { requireInitializedProject } from './init';
import { missingLine } from './workflow-adopt';
import { coreErr, coreOk, type CoreResult } from './types';
import { UsageError } from './usage-error';
import { DEFAULT_PHASE, NO_ELEMENT, NO_PLAN_TYPE_MESSAGE, planTokens, resolveStartElement, type GivenElement } from './workflow-start-end';
import { frontmatterStatus, instancePlanIds, parkedRuns, readDeductionSnapshotAtCommit, readDeductionSnapshotAtHead, readPathCommits } from './workflow-deduction';
import { activeWorkflows, approvalDiagnostics, buildStep, knownRefsOf, readNextInputs, unresolvedRef, type Step } from './workflow-next';
import { resolveStateMachine } from '../memory/state-machine';
import { unknownWorkflowMessage } from './workflow-list-show';

/** The usage error of `--element` without `--preview` (`spec-008` §12, `spec-017` §7.13). */
export const ELEMENT_NEEDS_PREVIEW = 'invalid flag combination: --element needs --preview';

/** The hint of `workflow is not open: <ref>` under `tree` (`spec-017` §7.13, §10). */
export function treePreviewHint(ref: string): string {
  return `wingfoil workflow tree ${ref} --preview shows what a start would deduce`;
}

/** One adoption a frontier step needs (`spec-017` §8 `TreeResult.adoptions`): its type and its candidates. */
export interface TreeAdoption {
  readonly step: string;
  readonly type: string;
  readonly candidates: readonly ElementRef[];
  /** Evidence an adoption of the first candidate would leave unmet (task-397); absent when none. */
  readonly missing?: readonly string[];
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
function findEnd(
  root: string,
  path: string,
  id: string,
  dirty: readonly string[],
  sides: ReadonlySet<string>,
  rev = 'HEAD',
): { end: string; parent: string } | null {
  // Whether plan `id` is an open instance as the commit `at` holds it (§3.2): an end is accepted only from such a commit.
  const instanceAt = (at: string): boolean =>
    deduceWorkflowState(readDeductionSnapshotAtCommit(root, at, at, { dirty, tolerateBadFile: true })).instances.some((entry) => entry.instance.id === id);
  const all = readPathCommits(root, path, rev);
  const rows = all.filter((row): row is { commit: string; parent: string } => row.parent !== null);
  if (rows.length === 0) return null;
  // One batched read of the plan at every listed commit and at its first parent (`git cat-file --batch`).
  const contents = readRevisionPaths(
    root,
    rows.flatMap((row) => [
      { rev: row.commit, path },
      { rev: row.parent, path },
    ]),
  );
  const statusOf = (raw: string | null, rev: string): string => frontmatterStatus(raw, `${rev}:${path}`) ?? '';
  const open = (raw: string | null, rev: string): boolean => OPEN_PLAN_STATUSES.includes(statusOf(raw, rev));
  for (const [index, row] of rows.entries()) {
    const after = statusOf(contents[2 * index]!, row.commit);
    // A park into a side state suspends the run, it does not end it (`dl-224` D5 (a), §7.13): the end is a move out of
    // an open or a side state into a state that is neither.
    if (OPEN_PLAN_STATUSES.includes(after) || sides.has(after)) continue;
    if (open(contents[2 * index + 1]!, row.parent) && instanceAt(row.parent)) return { end: row.commit, parent: row.parent };
    if (!sides.has(statusOf(contents[2 * index + 1]!, row.parent))) continue;
    // Closed while parked: the tree is the one the run had when it was last an instance, before the park that suspended it.
    for (let older = index + 1; older < rows.length; older++) {
      const entered = sides.has(statusOf(contents[2 * older]!, rows[older]!.commit));
      if (entered && open(contents[2 * older + 1]!, rows[older]!.parent) && instanceAt(rows[older]!.parent)) {
        return { end: row.commit, parent: rows[older]!.parent };
      }
    }
  }
  // No end at this path: the plan is followed by its `id` (§7.13, `bug-555`, D6 (a)). The oldest commit listed added
  // the file at this path; the plan may have come from a path that commit deleted, and a move that also closed it ends the run.
  const added = all[all.length - 1]!;
  if (added.parent === null) return null;
  const deleted = runGitRead(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--no-renames', '--diff-filter=D', added.commit])
    .stdout.split('\0')
    .filter((entry) => entry !== '')
    .sort();
  const previous = readRevisionPaths(
    root,
    deleted.map((old) => ({ rev: added.parent!, path: old })),
  );
  const addedContent = readRevisionPaths(root, [{ rev: added.commit, path }])[0]!;
  for (const [index, old] of deleted.entries()) {
    if (!isPlanWithId(previous[index]!, id, `${added.parent}:${old}`)) continue;
    // The move is the end when the plan was an open instance before it and is none after it: it closed the plan, or the
    // moved file carries no start marker any more (§3.2, §7.13, `bug-555`).
    if (
      OPEN_PLAN_STATUSES.includes(frontmatterStatus(previous[index]!, `${added.parent}:${old}`) ?? '') &&
      instanceAt(added.parent) &&
      (!open(addedContent, added.commit) || !instanceAt(added.commit))
    ) {
      return { end: added.commit, parent: added.parent };
    }
    return findEnd(root, old, id, dirty, sides, added.parent);
  }
  return null;
}

/** Whether `raw` is the plan document with `id`: type `plan`, that id. */
function isPlanWithId(raw: string | null, id: string, label: string): boolean {
  if (raw === null) return false;
  const { frontmatter } = splitFrontmatter(raw);
  if (frontmatter === null) return false;
  try {
    const data = parseYaml(frontmatter, label) as Record<string, unknown> | null;
    return data?.['type'] === PLAN_TYPE && data['id'] === id;
  } catch {
    return false;
  }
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
  preview = false,
): TreeResult {
  const inputs = run.open ? readNextInputs(root, snapshot, deduction) : null;
  const frontier = inputs === null ? [] : entry.frontier.map((step) => buildStep(step, inputs));
  const adoptions: TreeAdoption[] = run.open
    ? planAdoptions(snapshot, entry.instance.id)
        .steps.filter((step) => !step.recorded)
        .map(({ step, type, candidates, missing }) => ({ step, type, candidates, ...(missing === undefined ? {} : { missing }) }))
    : [];
  return {
    baseline,
    run: { instance: entry.instance, ...run, deducedAt: deduction.baseline.commit },
    preview,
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
  if (request.preview === true) return previewTree(root, request.ref, request.element);
  const { ref } = request;

  const snapshot = readDeductionSnapshotAtHead(root, true);
  const deduction = deduceWorkflowState(snapshot, { tree: true });
  const plan = planDocument(snapshot, ref);
  const open = resolveInstanceRef(deduction, ref);
  if (open !== null) {
    // The instance is deduced at HEAD: its plan's status at HEAD is the instance's own.
    return coreOk(treeResult(root, snapshot, deduction, open, { open: true, planStatus: open.instance.planStatus, startCommit: open.instance.startCommit, endCommit: null }, deduction.baseline));
  }

  // A parked run is no instance and not a closed run (`dl-224` D5 (a)): its `<ref>` is refused with the resume command.
  if (parkedRuns(snapshot).some((run) => run.id === ref)) return unresolvedRef(knownRefsOf(snapshot), ref);
  if (instancePlanIds(snapshot.documents).includes(ref) && plan !== null) {
    const sides = new Set(snapshot.memoryYaml === null || snapshot.memoryYaml.types[PLAN_TYPE] === undefined ? [] : Object.keys(resolveStateMachine(snapshot.memoryYaml, PLAN_TYPE).side ?? {}));
    const ended = findEnd(root, plan.path, ref, snapshot.dirty, sides);
    const before = ended === null ? null : deduceWorkflowState(readDeductionSnapshotAtCommit(root, ended.parent, ended.parent, { dirty: snapshot.dirty, tolerateBadFile: true }), { tree: true });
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

/** `--element` as `workflow start` reads it (`spec-008` §7): `<type>:<id>`, `none`, or absent; a malformed one is a usage error. */
function givenElement(option: string | undefined): GivenElement {
  if (option === undefined) return null;
  if (option === NO_ELEMENT) return NO_ELEMENT;
  const parsed = parseElementRef(option);
  if (!parsed.ok) throw new UsageError(parsed.error.message);
  return parsed.value;
}

/** Code-unit order of two paths, as the snapshot's documents are sorted. */
function byPath(a: MemoryDocumentSummary, b: MemoryDocumentSummary): number {
  // The paths are distinct: the synthetic plan's own path is filtered out of the documents first.
  return a.path < b.path ? -1 : 1;
}

/**
 * `workflow tree <name> --preview [--element <type:id>|none]` (`spec-017` §7.13): the deduction at `HEAD` with the
 * instance `workflow start <name>` would record added as the active instance (D6). Writes nothing.
 */
function previewTree(root: string, name: string, elementOption: string | undefined): CoreResult<TreeResult> {
  const given = givenElement(elementOption);
  const initialized = requireInitializedProject(root);
  if (!initialized.ok) return initialized;

  const snapshot = readDeductionSnapshotAtHead(root, true);
  const workflow = snapshot.workflows.find((candidate) => candidate.name === name);
  if (workflow === undefined) return coreErr({ code: 'NOT_FOUND', message: unknownWorkflowMessage(name), details: { ref: name } });
  if (!workflowFacts(workflow).startable) return coreErr({ code: 'VALIDATION', message: `cannot start a sub workflow directly: ${name}` });
  const memoryYaml = snapshot.memoryYaml;
  const planType = memoryYaml?.types[PLAN_TYPE];
  if (planType === undefined || memoryYaml === null) return coreErr({ code: 'VALIDATION', message: NO_PLAN_TYPE_MESSAGE });

  const resolve = (type: string, reference: string): ElementReferenceResolution => resolveElementReference(snapshot.documents, memoryYaml, reference, { type });
  const current = deduceWorkflowState(snapshot);
  const resolved = resolveStartElement(name, workflow.element, given, current, activeWorkflows(snapshot, current), resolve);
  if (!resolved.ok) return resolved;
  const recorded = resolved.value.bound ?? resolved.value.context;
  // The id `start` would derive, with its `id_pattern` default (§7.1); the write-side checks (`memory add`'s template)
  // are not the preview's.
  const plan = planTokens(root, name, planType.id_pattern ?? '{workflow}-{phase}-plan', planType.path, {}, recorded?.id ?? DEFAULT_PHASE, undefined);
  if (!plan.ok) return plan;
  const { id, title, tokens, phase } = plan.value;

  // The plan `start` would add (§3.1), as a `draft` document at its path, and its start: no commit, before every real
  // start (position -1, so the active instance), marked (D6).
  const path = expandFieldTokens(planType.path, { ...tokens, id });
  const document: MemoryDocumentSummary = {
    path,
    frontmatter: { id, type: PLAN_TYPE, title, status: 'draft', workflow: name, phase, element: recorded?.id ?? '', parent: '' },
    body: '',
  };
  const previewSnapshot: DeductionSnapshot = {
    ...snapshot,
    documents: [...snapshot.documents.filter((entry) => entry.path !== path), document].sort(byPath),
    starts: new Map([...snapshot.starts, [path, { commit: '', position: -1, marker: 'marked' as const }]]),
  };
  const deduction = deduceWorkflowState(previewSnapshot, { tree: true });
  // The plan is open, `parent` empty, its workflow loaded and startable, its start marked: always an instance.
  const entry = resolveInstanceRef(deduction, id)!;
  return coreOk(treeResult(root, previewSnapshot, deduction, entry, { open: true, planStatus: null, startCommit: null, endCommit: null }, deduction.baseline, true));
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
  if (adoption.missing !== undefined) return missingLine(adoption.step, adoption.candidates, adoption.missing);
  if (refs.length === 1) return `step ${adoption.step}: 1 candidate ${refs[0]!}`;
  return `step ${adoption.step}: ${refs.length} candidates ${refs.join(', ')}`;
}

/**
 * `workflow tree`'s `--format console` rendering (`spec-017` §8's `tree` sentence; design item 6, ruling D9): the run's
 * head lines, one line per phase node indented by its depth, the frontier keys and the adoptions. No diagnostic. Pure.
 */
export function renderTreeConsole(result: TreeResult): string {
  const { run } = result;
  // An open or closed run always has its plan's status; only a preview has none.
  const standing = result.preview ? 'preview' : `${run.open ? 'open' : 'closed'}, plan ${String(run.planStatus)}`;
  // An abandoned instance (its bound element archived, §4.11) has no phases: the head line says why, as `status` does.
  const abandoned = run.instance.abandoned ? ', abandoned' : '';
  const element = run.instance.element;
  const lines = [
    `run ${run.instance.id} (${run.instance.workflow}) — ${standing}${abandoned}`,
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
