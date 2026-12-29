/**
 * `wingfoil memory validate --workflow <ref> --step <key> [--require <fields>]` (task-416, `bug-296`; `dl-090` Q4;
 * design D1 (a), D4 (a); `spec-008` §6 and §12's `memory validate` row, `spec-006` §3): the step form of
 * `memory validate`. It checks that each element a workflow step created carries its type's
 * `template.frontmatter.required` fields, plus the fields of `--require`, and writes nothing.
 *
 * Everything is read at `HEAD` (REQ-SYS-07): the deduction (`spec-017`), the elements' frontmatter, `memory.yaml`.
 * It runs no identity, membership or agent-context step. The check is `requireRequiredFields`, the function
 * `memory submit` calls, so the two cannot disagree about "filled".
 *
 * Exits: `0` no finding (or no element to check); `1` a finding (the report, then the count line), or a project that
 * cannot be read; `2`, with no report, a malformed call, an instance or a step that does not resolve, or a phase with
 * neither a `memory.add` nor a scope element (a broken binding is `2`, never `1`: design D4 (a)).
 */
import { memoryAddType, tokenName } from '../workflow/bindings';
import { deduceWorkflowState, resolveInstanceRef, type ElementRef, type PhaseNode, type RunTree } from '../workflow/deduce';
import type { MemoryDocumentSummary } from '../memory';

import { coreErrorOf } from './loader-error';
import { requireRequiredFields } from './required-fields';
import { coreErr, coreFailed, coreOk, type CoreResult } from './types';
import { UsageError } from './usage-error';
import { instancePlanIds, readDeductionSnapshotAtHead } from './workflow-deduction';
import { unresolvedRef } from './workflow-next';

/** One element the step created, with the findings of its check (empty when it is filled). */
export interface MemoryValidateStepElement {
  readonly type: string;
  readonly id: string;
  readonly path: string;
  readonly findings: readonly { readonly code: string; readonly message: string }[];
}

/** The step form's report (design item 1). */
export interface MemoryValidateStepReport {
  readonly instance: string;
  readonly step: string;
  readonly require: readonly string[];
  readonly elements: readonly MemoryValidateStepElement[];
}

/** What the step form takes: `<ref>`, the full step key and the raw `--require` text, each as given. */
export interface MemoryValidateStepRequest {
  readonly workflow: string | undefined;
  readonly step: string | undefined;
  readonly require: string | undefined;
}

const FIELD = /^[A-Za-z0-9_-]+$/;

/** The fields of `--require`: comma-separated, brackets optional. A blank or malformed list is a usage error. */
export function parseRequireFields(raw: string): string[] {
  const trimmed = raw.trim();
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  const fields = inner.split(',').map((field) => field.trim());
  if (inner.trim().length === 0 || fields.some((field) => !FIELD.test(field))) {
    throw new UsageError(`--require: not a list of field names: '${raw}' (write title,release or [title, release])`);
  }
  return fields;
}

/** Every leaf of a run's tree, in tree order. */
function leaves(tree: RunTree): PhaseNode[] {
  const found: PhaseNode[] = [];
  const visit = (node: PhaseNode): void => {
    if (node.step !== undefined) found.push(node);
    if (node.sub !== undefined) node.sub.phases.forEach(visit);
    node.iterations?.entries.forEach((entry) => entry.tree.phases.forEach(visit));
  };
  tree.phases.forEach(visit);
  return found;
}

/** The scope element a step key names (`<workflow>.<phase>@<type>:<id>`), or `null`. */
function scopeOfKey(key: string): { readonly type: string; readonly id: string } | null {
  const match = /@([^:#@]+):(.+)$/.exec(key);
  return match === null ? null : { type: match[1]!, id: match[2]! };
}

/** The phase a step key (`<workflow>.<phase>[@<scope>]`) names; a workflow name holds no dot (spec-003), so the first one divides them. */
function phaseOfKey<P extends { readonly name: string }>(
  workflows: readonly { readonly name: string; readonly phases: readonly P[] }[],
  key: string,
): P | undefined {
  const unscoped = key.includes('@') ? key.slice(0, key.indexOf('@')) : key;
  const dot = unscoped.indexOf('.');
  const workflowName = unscoped.slice(0, dot);
  const phaseName = unscoped.slice(dot + 1);
  return workflows.find((candidate) => candidate.name === workflowName)?.phases.find((candidate) => candidate.name === phaseName);
}

/** `targets` without a repeated `(type, id)`, first occurrence kept. */
function distinct<T extends { readonly type: string; readonly id: string }>(targets: readonly T[]): T[] {
  const seen = new Set<string>();
  return targets.filter((target) => {
    const id = `${target.type}:${target.id}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * The step form, as the `memory validate` operation runs it.
 *
 * @throws `UsageError` (exit 2) for every call the design's exit table gives `2`.
 */
export function memoryValidateStep(root: string, request: MemoryValidateStepRequest): CoreResult<MemoryValidateStepReport> {
  const { workflow: ref, step: key } = request;
  if (ref === undefined || key === undefined) {
    throw new UsageError(`missing required argument: --${ref === undefined ? 'workflow' : 'step'} (--workflow and --step go together)`);
  }
  if (ref.trim().length === 0) throw new UsageError('--workflow: blank');
  if (key.trim().length === 0) throw new UsageError('--step: blank');
  const require = request.require === undefined ? [] : parseRequireFields(request.require);
  try {
    return check(root, ref, key, require);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    const refusal = coreErrorOf(error);
    if (refusal === null) throw error;
    return coreErr(refusal);
  }
}

function check(root: string, ref: string, key: string, require: readonly string[]): CoreResult<MemoryValidateStepReport> {
  const snapshot = readDeductionSnapshotAtHead(root);
  const deduction = deduceWorkflowState(snapshot, { tree: true });
  const selected = resolveInstanceRef(deduction, ref);
  if (selected === null) {
    const refused = unresolvedRef({ workflows: snapshot.workflows, plans: instancePlanIds(snapshot.documents) }, ref);
    throw new UsageError(refused.ok ? `workflow is not open: ${ref}` : refused.error.message);
  }
  const instance = selected.instance.id;
  // A key without its scope names every step of the phase, one per scope (`spec-017` §4.9): their elements are checked together.
  const matched = selected.tree === undefined ? [] : leaves(selected.tree).filter((node) => node.step === key || node.step!.startsWith(`${key}@`));
  if (matched.length === 0) throw new UsageError(`step '${key}' is not a step of ${instance}`);
  const created: readonly ElementRef[] = matched.flatMap((node) => node.evidence?.created ?? []);

  const adds = (phaseOfKey(snapshot.workflows, key)?.actions ?? []).some((action) => tokenName(action) === 'memory.add' && memoryAddType(action) !== null);
  const scopes = matched.flatMap((node) => scopeOfKey(node.step!) ?? []);
  if (!adds && scopes.length === 0) throw new UsageError(`step '${key}' adds no element and has no scope element: nothing to check`);
  const targets = distinct(adds ? created : scopes);

  const memoryYaml = snapshot.memoryYaml;
  if (memoryYaml === null) return coreErr({ code: 'VALIDATION', message: 'HEAD holds no memory.yaml' });
  const elements: MemoryValidateStepElement[] = [];
  for (const target of targets) {
    const document: MemoryDocumentSummary | undefined = snapshot.documents.find(
      (candidate) => candidate.frontmatter['type'] === target.type && candidate.frontmatter['id'] === target.id,
    );
    if (document === undefined) {
      elements.push({ type: target.type, id: target.id, path: '', findings: [{ code: 'NOT_FOUND', message: `${target.type}:${target.id} is not at HEAD` }] });
      continue;
    }
    const title = memoryYaml.types[target.type]?.template?.frontmatter?.required?.includes('title') === true ? [] : ['title'];
    const verdict = requireRequiredFields(memoryYaml, target.type, document.frontmatter, null, [...title, ...require]);
    elements.push({
      type: target.type,
      id: target.id,
      path: document.path,
      findings: verdict.ok ? [] : [{ code: verdict.error.code, message: verdict.error.message }],
    });
  }
  const report: MemoryValidateStepReport = { instance, step: key, require, elements };
  const failing = elements.filter((element) => element.findings.length > 0).length;
  if (failing === 0) return coreOk(report);
  return coreFailed(report, `required fields not filled in ${failing} of ${elements.length} elements of ${key}`);
}
