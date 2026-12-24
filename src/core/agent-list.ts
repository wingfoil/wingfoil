/**
 * `wingfoil agent list [--past] [--waiting] [--active] [--element <type>:<id>] [--phase <name>]` (task-240, task-336,
 * `spec-016` §5; P5.3.4): the recorded agent runs, the workflow steps waiting for an agent, and the agents running now.
 *
 * **Two sources, one baseline** (`dl-135` point 1; `spec-016` §5.1, approver ruling R15; `spec-006` §6
 * item 6):
 * - **past** = the run log (task-206's `src/agent/run-log.ts`, read strictly, §4.5) at `HEAD`;
 * - **waiting** = every frontier step of every open instance whose role an agent executes (`Step.agentRole`,
 *   `spec-017` §6.3), in `spec-017` §1.3's frontier order — the steps `workflow status` reports
 *   (`StatusResult.open[].frontier`), built by the same `readNextInputs` + `buildStep` (task-225).
 *
 * When the waiting section is selected, the deduction snapshot is read first and its commit is the one the
 * run logs are read at too, so both sections answer from the one `HEAD` the payload's `baseline` names.
 * The working tree only explains: a run log that differs from `HEAD` is a `W_UNCOMMITTED_INPUTS` diagnostic
 * (`spec-017` §1.2), one per dirty path — the deduction's own when it runs, this module's (through the same
 * builder) when `--past` alone runs none.
 *
 * **The active section** (task-336, `spec-016` §5, §7; `dl-181`): the live entries of the active registry
 * (`src/agent/active-runs.ts`), read from the working tree's git-ignored `.wingfoil/run/` — a process cache with no
 * `HEAD` to read, outside §5.1's exception — stale entries pruned as they are read, in §5's active order. A waiting
 * step with a live entry of the same `workflow`, `phase` and `element` is left out of the waiting section (approver
 * ruling D4 (a)). With none of `--past`, `--waiting` and `--active`, all three sections are shown (D13 (a)).
 */
import { readActiveRuns, type ActiveRunEntry } from '../agent/active-runs';
import { readRunLogsAt, type RunRecord } from '../agent/run-log';
import type { DnaYaml } from '../dna/schema';
import { DiagnosticsError, diagnosticWarning, ValidationError, type Diagnostic } from '../validation';
import { deduceWorkflowState, uncommittedInputDiagnostic, type Baseline } from '../workflow/deduce';
import type { PhaseMode } from '../workflow/schema';
import { parseElementRef } from './element-ref';
import { requireInitializedProject } from './init';
import { DNA_YAML_PATH, loadDnaYamlAtRev } from './loaders';
import type { CoreFn } from './registry';
import { resolveRevision, RevisionError } from './revision';
import { coreErr, coreOk, type CoreResult } from './types';
import { UsageError } from './usage-error';
import { readDeductionSnapshotAtHead, readDirtyRunLogs } from './workflow-deduction';
import { buildStep, readNextInputs } from './workflow-next';

/** The warning of a project whose `dna.yaml` declares no run log (§5: not an error for `list`). */
export const NO_RUN_LOG_WARNING = 'dna.yaml declares no run log (paths.runs)';

/** `agent list` params: the three section flags, and the two filters as value options (`spec-008` §12). */
export interface AgentListParams {
  readonly root: string;
  readonly past?: boolean;
  readonly waiting?: boolean;
  readonly active?: boolean;
  /** The parsed `--full` flag (task-371, `dl-215` (A)): each item is the whole record instead of the compact one. */
  readonly full?: boolean;
  readonly options?: Readonly<Record<string, string | readonly string[] | undefined>>;
}

/** One step waiting for an agent (`spec-016` §5's `waiting[]` item). */
export interface WaitingStep {
  /** The open instance the step belongs to. */
  readonly instance: string;
  /** The step key (`spec-017` §4.9). */
  readonly key: string;
  readonly workflow: string;
  readonly phase: string;
  /**
   * `<type>:<id>`: the step's scope element, else its instance's bound element, else the instance's own `plan`
   * element (`spec-016` §3.2 step 2, task-353); a waiting step always has one, `null` stays for a renderer's input.
   */
  readonly element: string | null;
  readonly role: string;
  readonly allowedModes: readonly PhaseMode[];
  /** The `team.agents[]` names, in DNA order, that execute the role and declare an adapter. */
  readonly agents: readonly string[];
}

/**
 * `agent list`'s payload (`spec-016` §5): `baseline` and `diagnostics` always, and only the selected source
 * keys, in that order.
 */
export interface AgentListResult {
  readonly baseline: Baseline;
  readonly past?: readonly RunRecord[];
  readonly waiting?: readonly WaitingStep[];
  /** The running launches (§7's entries), from the working tree's registry (task-336). */
  readonly active?: readonly ActiveRunEntry[];
  readonly diagnostics: readonly Diagnostic[];
}

/** A `past[]` item as `agent list` prints it by default (`spec-008` §12's `--full` row, `spec-016` §5; task-371 D1, D3). */
export type CompactRunRecord = Pick<RunRecord, 'id' | 'role' | 'agent' | 'exit_status' | 'duration_ms' | 'tokens'>;

/** A `waiting[]` item as `agent list` prints it by default. */
export type CompactWaitingStep = Pick<WaitingStep, 'key' | 'role' | 'agents'>;

/** An `active[]` item as `agent list` prints it by default. */
export type CompactActiveRunEntry = Pick<ActiveRunEntry, 'id' | 'role' | 'agent' | 'pid' | 'started_ms'>;

/**
 * `agent list`'s default payload (`dl-215` (A), task-371 design D1 (a), D3): {@link AgentListResult} with each item cut to
 * the fields its console line prints, so {@link renderAgentListConsole} prints the same text from either.
 */
export interface CompactAgentListResult {
  readonly baseline: Baseline;
  readonly past?: readonly CompactRunRecord[];
  readonly waiting?: readonly CompactWaitingStep[];
  readonly active?: readonly CompactActiveRunEntry[];
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * The default `agent list` payload: each item of `result` cut to its compact record, in the key order `spec-008` §12
 * gives (`past[]` `id`, `role`, `agent`, `exit_status`, `duration_ms`, `tokens`; `waiting[]` `key`, `role`, `agents`;
 * `active[]` `id`, `role`, `agent`, `pid`, `started_ms`), each value the whole record's; `baseline`, `diagnostics`, the
 * selected sections and the order of the items unchanged. {@link agentListAtHead} keeps returning the whole record,
 * which `--full` prints.
 */
export function compactAgentList(result: AgentListResult): CompactAgentListResult {
  const { past, waiting, active } = result;
  return {
    baseline: result.baseline,
    ...(past === undefined
      ? {}
      : {
          past: past.map((record) => ({
            id: record.id,
            role: record.role,
            agent: record.agent,
            exit_status: record.exit_status,
            duration_ms: record.duration_ms,
            tokens: record.tokens,
          })),
        }),
    ...(waiting === undefined ? {} : { waiting: waiting.map(({ key, role, agents }) => ({ key, role, agents })) }),
    ...(active === undefined ? {} : { active: active.map(({ id, role, agent, pid, started_ms }) => ({ id, role, agent, pid, started_ms })) }),
    diagnostics: result.diagnostics,
  };
}

/** A single option value: the last occurrence, as Commander gives a non-repeatable option. */
function single(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : value?.[value.length - 1];
}

/** A diagnostic as the console's `warning:` line, re-exported from `src/validation` (task-373 moved it there). */
export { diagnosticWarning };

/** The agents of `dna.yaml`, in declared order, that execute `role` and declare an adapter (§5). */
function agentsFor(dnaYaml: DnaYaml | null, role: string): string[] {
  return (dnaYaml?.team?.agents ?? []).filter((agent) => agent.adapter !== undefined && agent.executes_as.includes(role)).map((agent) => agent.name);
}

/** The run log directory `dna.yaml` declares, or `undefined` for none (absent, empty, or blank). */
function runLogDir(dnaYaml: DnaYaml | null): string | undefined {
  const dir = (dnaYaml?.paths as Record<string, readonly string[] | undefined> | undefined)?.['runs']?.[0];
  return dir === undefined || dir.trim() === '' ? undefined : dir;
}

/** What the request selects, parsed before the project is read. */
interface Selection {
  readonly past: boolean;
  readonly waiting: boolean;
  readonly active: boolean;
  readonly element?: string;
  readonly phase?: string;
}

/** The waiting section from one deduction (§5): agent-role frontier steps, filtered, in frontier order. */
function waitingSteps(
  root: string,
  snapshot: ReturnType<typeof readDeductionSnapshotAtHead>,
  deduction: ReturnType<typeof deduceWorkflowState>,
  selection: Selection,
  running: readonly ActiveRunEntry[],
): WaitingStep[] {
  const inputs = readNextInputs(root, snapshot, deduction);
  const steps: WaitingStep[] = [];
  for (const entry of deduction.instances) {
    for (const deduced of entry.frontier) {
      const step = buildStep(deduced, inputs);
      if (!step.agentRole) continue;
      // `spec-016` §3.2 step 2 (task-235's `stepTargetElement`): the scope element, else the bound element, else the
      // instance's own `plan` element (task-353, `bug-418`), so a step listed here is one `agent execute --next` runs.
      const bound = step.scope !== null && 'element' in step.scope ? step.scope.element : entry.instance.element;
      const target = bound ?? { type: 'plan', id: entry.instance.id };
      const element = `${target.type}:${target.id}`;
      if (selection.element !== undefined && element !== selection.element) continue;
      if (selection.phase !== undefined && step.phase !== selection.phase) continue;
      // D4 (a): a step an agent is running on right now is not waiting (`dl-135` point 1, `spec-016` §5).
      if (running.some((entry) => entry.workflow === step.workflow && entry.phase === step.phase && entry.element === element)) continue;
      const role = step.role!; // an agent role is a role: `agentRole` is false for a step with none
      steps.push({ instance: step.instance, key: step.key, workflow: step.workflow, phase: step.phase, element, role, allowedModes: step.allowedModes, agents: agentsFor(inputs.dnaYaml, role) });
    }
  }
  return steps;
}

/**
 * `agent list` at `HEAD` (`spec-016` §5, §5.1).
 *
 * @returns the payload and its success warnings (each diagnostic, and the missing-run-log warning); a §4.5
 *   violation of a committed run log is `VALIDATION` (exit `1`); `dna.yaml` not committed when the past
 *   section is selected is `NOT_FOUND`, as `agent show`.
 * @throws `DiagnosticsError` / `ValidationError` from the deduction (mapped by {@link agentListFn}).
 */
export function agentListAtHead(root: string, selection: Selection): CoreResult<AgentListResult> {
  let commit: string;
  let dnaYaml: DnaYaml | null;
  let waiting: WaitingStep[] | undefined;
  const diagnostics: Diagnostic[] = [];

  // The registry (§7), read once from the working tree: the active section, and what the waiting section leaves out.
  let running: ActiveRunEntry[] = [];
  if (selection.active || selection.waiting) {
    const read = readActiveRuns(root);
    if (!read.ok) return read;
    running = read.value;
  }

  if (selection.waiting) {
    const snapshot = readDeductionSnapshotAtHead(root, true);
    if (snapshot.commit === '') resolveRevision(root, 'HEAD'); // no commit: the RevisionError agent show gives
    const deduction = deduceWorkflowState(snapshot);
    commit = snapshot.commit;
    dnaYaml = snapshot.dnaYaml ?? null;
    waiting = waitingSteps(root, snapshot, deduction, selection, running);
    diagnostics.push(...deduction.diagnostics);
  } else {
    commit = resolveRevision(root, 'HEAD');
    dnaYaml = loadDnaYamlAtRev(root, commit, 'HEAD');
  }

  let past: RunRecord[] | undefined;
  const warnings: string[] = [];
  if (selection.past) {
    if (dnaYaml === null) {
      return coreErr({ code: 'NOT_FOUND', message: `${DNA_YAML_PATH} is not committed at HEAD, which agent list reads: commit it first` });
    }
    const dir = runLogDir(dnaYaml);
    if (dir === undefined) {
      past = [];
      warnings.push(NO_RUN_LOG_WARNING);
    } else {
      const records = readRunLogsAt(root, commit, dir, (diagnostic) => diagnostics.push(diagnostic));
      if (!records.ok) return records;
      past = records.value.filter(
        (record) => (selection.element === undefined || record.element === selection.element) && (selection.phase === undefined || record.phase === selection.phase),
      );
      // §5: with no deduction, `agent list` emits the deduction's code itself, once per dirty path.
      if (!selection.waiting) diagnostics.push(...readDirtyRunLogs(root, dir).map(uncommittedInputDiagnostic));
    }
  }

  return coreOk(
    {
      baseline: { rev: 'HEAD', commit },
      ...(past === undefined ? {} : { past }),
      ...(waiting === undefined ? {} : { waiting }),
      ...(selection.active
        ? {
            active: running.filter(
              (entry) => (selection.element === undefined || entry.element === selection.element) && (selection.phase === undefined || entry.phase === selection.phase),
            ),
          }
        : {}),
      diagnostics,
    },
    undefined,
    [...warnings, ...diagnostics.map(diagnosticWarning)],
  );
}

/**
 * `agent list` `CoreOperation.fn` (`mutates: false`; `spec-006` §3, `spec-016` §8).
 *
 * 1. The selection: `--past`, `--waiting`, `--active`; none of them, or all three, select every section (task-336,
 *    D13 (a)). A malformed `--element`
 *    (`spec-008` §7) is a usage error (exit `2`), refused before the project is read.
 * 2. {@link agentListAtHead}; a `spec-003` error in the registry at `HEAD` is `VALIDATION` with every
 *    diagnostic in `details`, an invalid committed file `VALIDATION` with its issues, as `workflow status`.
 */
export const agentListFn: CoreFn<unknown, AgentListResult | CompactAgentListResult> = async (params) => {
  const { root, past, waiting, active, full, options } = params as AgentListParams;
  const elementOption = single(options?.element);
  const phase = single(options?.phase);
  if (elementOption !== undefined) {
    const parsed = parseElementRef(elementOption);
    if (!parsed.ok) throw new UsageError(parsed.error.message);
  }
  const every = past !== true && waiting !== true && active !== true;
  const selection: Selection = {
    past: every || past === true,
    waiting: every || waiting === true,
    active: every || active === true,
    ...(elementOption === undefined ? {} : { element: elementOption }),
    ...(phase === undefined ? {} : { phase }),
  };

  const initialized = requireInitializedProject(root);
  if (!initialized.ok) return initialized;

  try {
    const listed = agentListAtHead(root, selection);
    // task-371 (`dl-215` (A)): the compact record unless `--full`; the warnings ride the result unchanged.
    return listed.ok && full !== true ? { ...listed, value: compactAgentList(listed.value) } : listed;
  } catch (error) {
    if (error instanceof RevisionError) return coreErr(error.toCoreError());
    if (error instanceof DiagnosticsError) return coreErr({ code: 'VALIDATION', message: error.message, details: { diagnostics: error.diagnostics } });
    if (error instanceof ValidationError) return coreErr({ code: 'VALIDATION', message: error.message, details: { issues: error.issues } });
    throw error;
  }
};

// --- console --------------------------------------------------------------------------------------

/** `<duration>`: seconds with one decimal, as `agent execute`'s run summary prints it (`0.5s`). */
function duration(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** `<tokens>`: `in/out`, or `not-reported` when the agent reported neither (§5). */
function tokens(record: CompactRunRecord): string {
  const { input, output } = record.tokens;
  return input === 'not-reported' && output === 'not-reported' ? 'not-reported' : `${input}/${output}`;
}

/**
 * `agent list`'s `--format console` (`spec-016` §5): one section per selected source, in the order past, waiting,
 * active — a heading with the count, then one line per item, or `no past runs` / `no waiting steps` / `no active runs`
 * for an empty one. An active line is `<id>  <role>  <agent>  <pid>  <started>`, `<started>` the entry's `started_ms` as
 * an ISO 8601 UTC instant with milliseconds. Diagnostics are not here: they print on stderr as `warning:` lines (the
 * success warnings).
 */
export function renderAgentListConsole(value: unknown): string {
  // The compact record is what the lines print (task-371 D3); the whole record carries those fields too.
  const { past, waiting, active } = value as CompactAgentListResult;
  const lines: string[] = [];
  if (past !== undefined) {
    if (past.length === 0) lines.push('no past runs');
    else lines.push(`past runs: ${past.length}`, ...past.map((record) => [record.id, record.role, record.agent, String(record.exit_status), duration(record.duration_ms), tokens(record)].join('  ')));
  }
  if (waiting !== undefined) {
    if (waiting.length === 0) lines.push('no waiting steps');
    else lines.push(`waiting steps: ${waiting.length}`, ...waiting.map((step) => [step.key, step.role, step.agents.length === 0 ? 'none' : step.agents.join(', ')].join('  ')));
  }
  if (active !== undefined) {
    if (active.length === 0) lines.push('no active runs');
    else lines.push(`active runs: ${active.length}`, ...active.map((entry) => [entry.id, entry.role, entry.agent, String(entry.pid), new Date(entry.started_ms).toISOString()].join('  ')));
  }
  return `${lines.join('\n')}\n`;
}
