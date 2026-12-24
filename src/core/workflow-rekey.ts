/**
 * `wingfoil workflow rekey <ref> --from <workflow>.<phase> --to <workflow>.<phase> --reason <text>` (task-295; P4.21,
 * `cp-002`, `dl-187` C5 and rule 7; `spec-017` §4.8, §7.12, §8 `RekeyResult`, §10, §11; `spec-008` §2, §12; design
 * D1–D6, ruled at the design gate, 2026-10-24).
 *
 * Remaps the records of an open instance from a renamed step key: every linkage, phase record and adoption of the
 * instance that names `<from>` (with any `@<scope>` suffix, which is kept) reads, from this commit on, as naming
 * `<to>` (the deduction applies it, `resolveProvenance`, `src/workflow/provenance.ts`). The record is **one commit
 * with no file change**, written by {@link writeProvenanceRecord} (task-294's shared writer):
 *
 * ```
 * workflow: rekey <instance-id> <from> <to>
 *
 * Approver: <name> <<email>> (approver)
 * Reason: <the dl-067 block>
 *
 * WingFoil-Instance: <instance-id>
 * WingFoil-Rekey-From: <from>
 * WingFoil-Rekey-To: <to>
 * WingFoil-Version: <semver> (<sha>)
 * ```
 *
 * **Refusal order** (design D1): the usage refusals (exit 2, before any read: `--from`, `--to`, their shape — D2,
 * two `[a-z][a-z0-9-]*` segments joined by one dot — and `--reason`) → the git identity (REQ-SEC-01) → approver
 * authority (rule 7, REQ-SEC-03; before the instance, so the answer does not depend on the state) → the instance →
 * `<from>` still declared → `<to>` not declared → `<to>` not a step of the instance's workflow or of a workflow it
 * includes, directly or indirectly (review ruling C (a), 2026-10-26) → the same mapping already in the instance's
 * walk with no orphan still naming `<from>`: nothing written, exit 0 (D5, review ruling B (a); before the next check,
 * §7.12) → `<from>` named by no record of the instance after earlier rekeys → a clean index (`dl-106`) → the commit.
 * A mapping already recorded while an orphan still names `<from>` (a linkage merged in after the first rekey, which
 * that rekey does not descend from) writes a new record; the reader counts each commit once.
 *
 * `remapped` (D4) counts the instance's entries the commit remaps: one per element a linkage names, one per record,
 * one per adoption — the instance's orphans whose key, before any `@<scope>`, is `<from>`.
 *
 * **Baseline: `HEAD`, gating** (§11): the registry, the deduction and `dna.yaml` (authority) are read at `HEAD`;
 * nothing is read from the working tree but the index.
 */
import { deduceWorkflowState, resolveInstanceRef, type Baseline, type Deduction, type DeductionSnapshot, type Instance } from '../workflow/deduce';
import { resolveProvenance } from '../workflow/provenance';
import { rekeyedWorkflow } from '../workflow/provenance-rename';
import { unknownWorkflowMessage } from './workflow-list-show';
import { workflowFacts } from '../workflow/schema';

import { requireApproverAuthority } from './approval-authority';
import { requireGitIdentity } from './git-identity';
import { requireTeamMembership } from './team-membership';
import { resolveGatedAgentContext } from './agent-context';
import type { GitIdentity } from './git-identity';
import { moveSubject, moveTrailers, rekeySubject, rekeyTrailers, writeProvenanceRecord } from './provenance-record';
import { missingOperandReason } from './registry';
import { requireReason } from './require-reason';
import { renderIndentedJson } from './console-text';
import { coreErr, coreOk, type CoreResult } from './types';
import { UsageError } from './usage-error';
import { instancePlanIds, readDeductionSnapshotAtHead, W_INSTANCE_CONFIGURATION_UNREADABLE } from './workflow-deduction';
import { W_INSTANCE_WORKFLOW_UNKNOWN } from '../workflow/deduce';
import { buildStep, readNextInputs, stepLines, unresolvedRef, type Step } from './workflow-next';

/** `spec-017` §10: `workflow rekey` without approver authority. */
export const REKEY_UNAUTHORIZED = 'user not authorized to rekey';

/** `spec-008` §12 (design D2): an unscoped `<workflow>.<phase>`, both names in `spec-003`'s name class. */
const STEP_KEY_RE = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

/** `workflow rekey`'s payload (`spec-017` §8 `RekeyResult`). */
export interface RekeyResult {
  /** The commit the rekey gated on — `HEAD` before its record. */
  readonly baseline: Baseline;
  readonly instance: Instance;
  readonly from: string;
  readonly to: string;
  /** The entries the record remaps (design D4); `0` when the mapping was already recorded. */
  readonly remapped: number;
  /** The record's sha; `null` when the mapping was already recorded and nothing was written (D5). */
  readonly commit: string | null;
  /** The instance's next step, deduced after the record (at `HEAD` on the no-op); `null` when it has none. */
  readonly next: Step | null;
  /** `true` for a `--move` (`from` and `to` are then empty): the instance reads `HEAD`'s workflows (task-396). */
  readonly move?: true;
}

/** What the caller asked for: `<ref>`, `--from`, `--to`, and the raw options `requireReason` reads `reason` from. */
export interface RekeyRequest {
  readonly ref?: string;
  readonly from?: string;
  readonly to?: string;
  readonly options?: Readonly<Record<string, string>>;
  /** `--move` (task-396): move the instance to `HEAD`'s workflows; takes no `--from` or `--to`. */
  readonly move?: boolean;
}

/** `spec-008` §12 (task-397): a bare workflow name, one `spec-003` name with no `.`. */
const WORKFLOW_NAME_RE = /^[a-z][a-z0-9-]*$/;

/** The value of `--<name>`, present and well formed, or a `UsageError` (`spec-008` §12). */
function stepKeyOption(name: 'from' | 'to', value: string | undefined): string {
  if (value === undefined) throw new UsageError(`missing required argument: --${name}`);
  if (!STEP_KEY_RE.test(value)) throw new UsageError(`invalid flag value: --${name} must be <workflow>.<phase>`);
  return value;
}

/** Whether `--from` and `--to` both name a workflow (the workflow form, task-397, `bug-424`). */
function isWorkflowForm(from: string | undefined, to: string | undefined): boolean {
  return from !== undefined && to !== undefined && WORKFLOW_NAME_RE.test(from) && WORKFLOW_NAME_RE.test(to);
}

/**
 * The workflow form (`spec-017` §7.12, task-397): `--from` and `--to` are workflow names. The refusals run in the
 * order of §7.12; the record is the one of the step form, mapping every `<from>.<phase>` to `<to>.<phase>`.
 */
function rekeyWorkflowName(root: string, ref: string, from: string, to: string, reason: string, author: GitIdentity): CoreResult<RekeyResult> {
  const snapshot = readDeductionSnapshotAtHead(root);
  const deduction = deduceWorkflowState(snapshot);
  const known = { workflows: [], plans: instancePlanIds(snapshot.documents) };

  // `<ref>`: an open instance, or an open plan that is none only because its workflow is not loaded.
  let id: string;
  let path: string;
  let start: string | undefined;
  let named: string;
  const selected = resolveInstanceRef(deduction, ref);
  if (selected !== null) {
    id = selected.instance.id;
    path = snapshot.documents.find(({ frontmatter }) => frontmatter['id'] === id)?.path ?? '';
    start = selected.instance.startCommit;
    named = selected.instance.workflow;
  } else {
    const plan = snapshot.documents.find(({ frontmatter }) => frontmatter['id'] === ref);
    const unknown = plan !== undefined && deduction.diagnostics.some((diagnostic) => diagnostic.code === W_INSTANCE_WORKFLOW_UNKNOWN && diagnostic.file === plan.path);
    if (plan === undefined || !unknown) return unresolvedRef(known, ref);
    id = ref;
    path = plan.path;
    start = snapshot.starts.get(plan.path)?.commit;
    named = rekeyedWorkflow(start === undefined ? [] : (snapshot.history.get(start)?.rekeys ?? []), id, typeof plan.frontmatter['workflow'] === 'string' ? plan.frontmatter['workflow'] : '');
  }
  const startCommit = start ?? '';

  const loaded = (name: string) => snapshot.workflows.find((workflow) => workflow.name === name);
  if (loaded(from) !== undefined) return coreErr({ code: 'CONFLICT', message: `cannot rekey ${from}: it is still declared` });
  const target = loaded(to);
  if (target === undefined) return coreErr({ code: 'NOT_FOUND', message: unknownWorkflowMessage(to) });
  if (from === named) {
    if (!workflowFacts(target).startable) return coreErr({ code: 'CONFLICT', message: `cannot rekey ${from}: ${to} is not startable` });
  } else {
    if (loaded(named) === undefined) return coreErr({ code: 'NOT_FOUND', message: `workflow is not open: ${ref}`, details: { ref } });
    if (!reachableWorkflows(snapshot.workflows, named).has(to)) return coreErr({ code: 'CONFLICT', message: `${to} is not ${named} or a workflow it includes` });
  }

  const remapped = resolveProvenance(snapshot, [{ id, startCommit }]).orphans.filter((orphan) => orphan.instance === id && orphan.key.split('@')[0]!.startsWith(`${from}.`)).length;
  const rekeys = snapshot.history.get(startCommit)?.rekeys ?? [];
  const recorded = rekeys.some((entry) => entry.instance === id && entry.from === from && entry.to === to);
  const result = (after: DeductionSnapshot, commit: string | null, count: number): CoreResult<RekeyResult> => {
    const deduced = deduceWorkflowState(after);
    const instance = resolveInstanceRef(deduced, id);
    if (instance === null) return unresolvedRef(known, ref);
    return coreOk({ baseline: deduction.baseline, instance: instance.instance, from, to, remapped: count, commit, next: nextOf(root, after, deduced, id) });
  };
  if (recorded && remapped === 0) return result(snapshot, null, 0);
  if (from !== named && remapped === 0) return coreErr({ code: 'CONFLICT', message: `no record of ${id} names ${from}` });

  const written = writeProvenanceRecord(root, author, {
    subject: rekeySubject(id, from, to),
    reason,
    approver: author,
    trailers: rekeyTrailers(id, from, to),
    attribution: null,
  });
  if (!written.ok) return written;
  void path;
  return result(readDeductionSnapshotAtHead(root), written.value, remapped);
}

/** The workflows reachable from `name` through phase `include:`s, `name` included (review ruling C (a)). */
function reachableWorkflows(workflows: DeductionSnapshot['workflows'], name: string): Set<string> {
  const reached = new Set<string>();
  const pending = [name];
  while (pending.length > 0) {
    const next = pending.pop()!;
    const workflow = workflows.find((entry) => entry.name === next);
    if (reached.has(next) || workflow === undefined) continue;
    reached.add(next);
    for (const phase of workflow.phases) if (phase.include !== undefined) pending.push(phase.include);
  }
  return reached;
}

/** The instance's next step in `deduction`, as `workflow next` reports it, or `null`. */
function nextOf(root: string, snapshot: DeductionSnapshot, deduction: Deduction, instance: string): Step | null {
  const step = deduction.instances.find((entry) => entry.instance.id === instance)?.frontier[0];
  return step === undefined ? null : buildStep(step, readNextInputs(root, snapshot, deduction));
}

/**
 * `workflow rekey <ref> --move` (`spec-017` §7.12, task-396, design D3): the instance reads `HEAD`'s workflows from the
 * record on. Refused when `HEAD` does not load its workflow as startable; nothing written (`commit: null`) when it
 * already reads `HEAD`'s workflows and their configuration loaded.
 */
function moveInstance(root: string, snapshot: DeductionSnapshot, deduction: Deduction, instance: Instance, author: GitIdentity, reason: string): CoreResult<RekeyResult> {
  const head = snapshot.workflows.find((workflow) => workflow.name === instance.workflow);
  if (head === undefined || !workflowFacts(head).startable) {
    return coreErr({ code: 'CONFLICT', message: `cannot move ${instance.id}: HEAD does not load workflow '${instance.workflow}' as startable` });
  }
  const plan = snapshot.documents.find(({ frontmatter }) => frontmatter['id'] === instance.id);
  const unreadable = (snapshot.configurationDiagnostics ?? []).some(
    (diagnostic) => diagnostic.code === W_INSTANCE_CONFIGURATION_UNREADABLE && plan !== undefined && diagnostic.file === plan.path,
  );
  if (instance.configuration === undefined && !unreadable) {
    return coreOk({ baseline: deduction.baseline, instance, from: '', to: '', remapped: 0, commit: null, next: nextOf(root, snapshot, deduction, instance.id), move: true });
  }
  const written = writeProvenanceRecord(root, author, {
    subject: moveSubject(instance.id),
    reason,
    approver: author,
    trailers: moveTrailers(instance.id, instance.workflow),
    attribution: null,
  });
  if (!written.ok) return written;
  const after = readDeductionSnapshotAtHead(root);
  const next = nextOf(root, after, deduceWorkflowState(after), instance.id);
  return coreOk({ baseline: deduction.baseline, instance, from: '', to: '', remapped: 0, commit: written.value, next, move: true });
}

/**
 * `workflow rekey` at `HEAD` (`spec-017` §7.12). See the module comment for the record and the refusal order.
 *
 * @throws `UsageError` (exit 2) for a missing or malformed `--from` / `--to`, a missing `<ref>`, or a missing or
 *   unrecordable `--reason`.
 * @throws `DiagnosticsError` (`VALIDATION`) when the registry at `HEAD` has a `spec-003` error; `StorageError` when
 *   git cannot answer; `CommitFailure` when git refuses the commit.
 */
export function workflowRekeyAtHead(root: string, request: RekeyRequest): CoreResult<RekeyResult> {
  if (request.move === true && (request.from !== undefined || request.to !== undefined)) throw new UsageError('invalid flag value: --move takes no --from or --to');
  const workflowForm = request.move !== true && isWorkflowForm(request.from, request.to);
  const from = request.move === true ? '' : workflowForm ? request.from! : stepKeyOption('from', request.from);
  const to = request.move === true ? '' : workflowForm ? request.to! : stepKeyOption('to', request.to);
  const reason = requireReason(request.options, { approval: true });
  // A required positional: the CLI registrar refuses its absence first; an in-process caller gets the same refusal.
  const ref = request.ref;
  if (ref === undefined) throw new UsageError(missingOperandReason('ref'));

  const identity = requireGitIdentity(root);
  if (!identity.ok) return identity;
  const member = requireTeamMembership(root, identity.value);
  if (!member.ok) return member;
  const agent = resolveGatedAgentContext();
  const authorized = requireApproverAuthority(root, identity.value, REKEY_UNAUTHORIZED, agent, 'workflow rekey');
  if (!authorized.ok) return authorized;

  if (workflowForm) return rekeyWorkflowName(root, ref, from, to, reason, identity.value);

  const snapshot = readDeductionSnapshotAtHead(root);
  const deduction = deduceWorkflowState(snapshot);
  const selected = resolveInstanceRef(deduction, ref);
  if (selected === null) return unresolvedRef({ workflows: snapshot.workflows, plans: instancePlanIds(snapshot.documents) }, ref);
  const { instance } = selected;
  if (request.move === true) return moveInstance(root, snapshot, deduction, instance, identity.value, reason);

  const declared = new Set<string>();
  for (const workflow of snapshot.workflows) for (const phase of workflow.phases) declared.add(`${workflow.name}.${phase.name}`);
  if (declared.has(from)) return coreErr({ code: 'CONFLICT', message: `cannot rekey ${from}: it is still declared` });
  if (!declared.has(to)) return coreErr({ code: 'CONFLICT', message: `unknown step: ${to}` });
  if (!reachableWorkflows(snapshot.workflows, instance.workflow).has(to.slice(0, to.indexOf('.')))) {
    return coreErr({ code: 'CONFLICT', message: `${to} is not a step of ${instance.workflow} or of a workflow it includes` });
  }

  // `<from>` is not declared (above), so every entry still naming it after earlier rekeys is an orphan.
  const remapped = resolveProvenance(snapshot, [{ id: instance.id, startCommit: instance.startCommit }]).orphans.filter(
    (orphan) => orphan.instance === instance.id && orphan.key.split('@')[0] === from,
  ).length;
  const rekeys = snapshot.history.get(instance.startCommit)?.rekeys ?? [];
  if (remapped === 0 && rekeys.some((entry) => entry.instance === instance.id && entry.from === from && entry.to === to)) {
    return coreOk({ baseline: deduction.baseline, instance, from, to, remapped: 0, commit: null, next: nextOf(root, snapshot, deduction, instance.id) });
  }
  if (remapped === 0) return coreErr({ code: 'CONFLICT', message: `no record of ${instance.id} names ${from}` });

  const written = writeProvenanceRecord(root, identity.value, {
    subject: rekeySubject(instance.id, from, to),
    reason,
    approver: identity.value,
    trailers: rekeyTrailers(instance.id, from, to),
    attribution: null,
  });
  if (!written.ok) return written;

  const after = readDeductionSnapshotAtHead(root);
  const next = nextOf(root, after, deduceWorkflowState(after), instance.id);
  return coreOk({ baseline: deduction.baseline, instance, from, to, remapped, commit: written.value, next });
}

/** Whether a renderer was handed a `--dry-run` plan (`{ dryRun: true, … }`) rather than its result. */
function isDryRunPlan(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { dryRun?: unknown }).dryRun === true;
}

/** `workflow rekey`'s `--format console` rendering (design D6). Pure. */
export function renderRekeyConsole(value: unknown): string {
  // A console dry run hands the renderer the commit plan, not a result: print it as `workflow start` does (ruling A (a)).
  if (isDryRunPlan(value)) return `${renderIndentedJson(value)}\n`;
  const result = value as RekeyResult;
  const lines = [`workflow: ${result.instance.workflow} (${result.instance.id})`];
  if (result.move === true) lines.push(result.commit === null ? "already reads HEAD's workflows, nothing written" : `moved to HEAD's workflows (${result.commit})`);
  else if (result.commit === null) lines.push(`already rekeyed: ${result.from} -> ${result.to}, nothing written`);
  else lines.push(`rekeyed: ${result.from} -> ${result.to}, ${result.remapped} record(s) remapped (${result.commit})`);
  if (result.next === null) lines.push('no next step');
  else lines.push(...stepLines(result.next, 'next step'));
  return `${lines.join('\n')}\n`;
}
