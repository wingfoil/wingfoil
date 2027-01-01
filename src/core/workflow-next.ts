/**
 * `wingfoil workflow next [<ref>] [--assigned-to <who>]` (task-216; `spec-017` §6.1–§6.4, §7.3, §8 `Step` /
 * `NextResult`, §10, §11; BDD P4.4; REQ-PERF-03).
 *
 * **Baseline: `HEAD`, gating** (`spec-017` §1.1 item 1). The answer comes from one snapshot of the repository
 * as committed at `HEAD` — `readDeductionSnapshotAtHead`, which also carries `bindings.yaml` and `dna.yaml` —
 * and the deduction computed on it (`deduceWorkflowState`), the one `workflow list` / `show` / `status` and
 * `agent execute --next` answer from. `roles.yaml` and the directive files are read at the snapshot's commit.
 * The working tree only explains (`W_UNCOMMITTED_INPUTS`, §1.2).
 *
 * **What a step reports** (§6): its position (key, trail, scope — the deduction's), its role, the members who
 * hold it and whether an agent executes as it (§6.2, §6.3), the role's directive ids and titles (never their
 * content: `spec-012` §7 is `agent execute`'s; a phase names directives only through its role, `dl-066`
 * option 1), each action with its interpolated text and its binding (§6.1) — a `wingfoil` argv with the step's
 * operands filled, an `agent` argv `wingfoil agent execute --workflow <instance> --step <key>` (ruling R16), a
 * `manual` Memory action's expected commit subject by `spec-003`'s verb rule — the checks with their binding
 * and `evaluated: false`, the evidence, `awaits`, fallback and re-entry, the executor attributes and the
 * cadence (`lastRun: "not-recorded"`, §6.4). Nothing is executed.
 *
 * **Approvals** (§5.1–§5.3, task-225): a step whose phase declares `approval:` awaits it while a carried element
 * sits in a gate the phase holds, or — when the phase holds no gate — once only its `workflow finalize` record is
 * missing. It is routed to the `dna.yaml` members `by_role` / `by_person` names, and a routed member without the
 * `approver` role is flagged `W_APPROVAL_ROLE_WITHOUT_AUTHORITY`; nothing is recorded. The console prints a "human
 * needed" line for it (§5.3). `workflow status` (`./workflow-status.ts`) builds its steps here too.
 */
import type { RolesYaml } from '../directives/schema';
import type { DnaYaml } from '../dna/schema';
import type { MemoryYaml, StateMachine } from '../memory/schema';
import { hasTransitionEdge, resolveStateMachine, type TransitionOp } from '../memory/state-machine';
import type { Diagnostic } from '../validation';
import { reportWarning } from '../validation/warning';
import {
  builtinCommand,
  memoryAddOperandParts,
  memoryAddPatternTokens,
  memoryAddType,
  resolveToken,
  tokenArguments,
  tokenName,
  unquoted,
  type BindingsYaml,
  type BuiltinOperands,
  type MemoryAddOperandPart,
  type TokenBinding,
} from '../workflow/bindings';
import {
  deduceWorkflowState,
  resolveInstanceRef,
  type Baseline,
  type DeducedAction,
  type DeducedStep,
  type Deduction,
  type DeductionSnapshot,
  type ElementRef,
  type EvidenceKind,
  type Instance,
  type InstanceDeduction,
  type PendingCreated,
  type ProducesView,
  type RoleSelectionView,
  type ScopeRef,
  type TrailEntry,
} from '../workflow/deduce';
import type { LaunchKind, Phase, PhaseMode, Workflow } from '../workflow/schema';

import { APPROVER_ROLE } from './approval-authority';
import { resolveRoleDirectives } from './context';
import { readGitIdentity } from './git-identity';
import { loadDirectivesAtCommit, loadRolesYamlAtCommit, type DirectiveFile } from './loaders';
import { coreErr, coreOk, type CoreResult } from './types';
import { unknownWorkflowMessage } from './workflow-list-show';
import { instancePlanIds, parkedRuns, readDeductionSnapshotAtHead, type ParkedRun } from './workflow-deduction';

/** `NextResult.message` when no instance is open (`spec-017` §7.3). */
export const NO_OPEN_WORKFLOWS = 'no open workflows';

/** `NextResult.message` when the selected instance's frontier is empty and it is complete (BDD P4.4 sc. 3). */
export const noNextStepMessage = (workflow: string): string => `no next step: workflow '${workflow}' is complete`;

/** `W_APPROVAL_ROLE_WITHOUT_AUTHORITY` (`spec-017` §2, §5.1): an approval is routed to a member without the `approver` role. */
export const W_APPROVAL_ROLE_WITHOUT_AUTHORITY = 'W_APPROVAL_ROLE_WITHOUT_AUTHORITY';

/** The `dna.yaml` path every member reference of a routing warning is reported against (repository-relative). */
const DNA_FILE = '.wingfoil/dna.yaml';

/** `routingError` when no member holds the approval's role (`spec-017` §5.1, BDD P4.14 sc. 3). */
export const noApproverMessage = (role: string): string => `no approver found for role '${role}' in dna.yaml`;

/** The `<who>` of `--assigned-to` that stands for the git identity (`spec-017` §7.3, BDD P4.4 sc. 2). */
export const ASSIGNED_TO_ME = 'me';

/** A `team.members[]` entry as `next` reports it (`spec-017` §8); `email` is `''` when the entry has none. */
export interface Member {
  readonly name: string;
  readonly email: string;
}

/** An action's binding as a step reports it (`spec-017` §6.1, §8 `ActionView.binding`). */
export interface StepBinding {
  readonly kind: TokenBinding['kind'];
  /** The command to run, the step's operands filled: a `wingfoil`, `agent` or project `run` binding; the first of `commands`. */
  readonly argv?: readonly string[];
  /** One command per element the verb acts on (`spec-008` §1), present only when there are two or more (`spec-017` §6.1). */
  readonly commands?: readonly (readonly string[])[];
  /**
   * A `manual` Memory action's expected commit subject(s), by `spec-003`'s verb rule. One subject per line
   * when the targets need different brackets or types (one commit each).
   */
  readonly expectedCommit?: string;
}

/** One action of a step (`spec-017` §8 `ActionView`). */
export interface ActionView {
  readonly token: string;
  readonly text: string;
  readonly unresolved: readonly string[];
  readonly target: DeducedAction['target'];
  readonly binding: StepBinding;
  /** A `memory.add` already made: the elements of its type the step created; its binding then offers no command (`spec-017` §6.1). */
  readonly done?: readonly ElementRef[];
  /** The targets with no edge for the verb, each with the reason; absent when there is none (`spec-017` §6.1). */
  readonly notOffered?: readonly { readonly element: ElementRef; readonly reason: string }[];
}

/** One check, listed with its binding and never evaluated in v0.3 (`spec-017` §6.1, P4.12 is v1.0). */
export interface CheckView {
  readonly token: string;
  readonly binding: StepBinding;
  readonly evaluated: false;
}

/** What a step waits for (`spec-017` §5.1, §5.4, §8). */
export type Awaiting =
  | {
      readonly kind: 'approval';
      readonly byRole?: string;
      readonly byPerson?: string;
      readonly elements: readonly ElementRef[];
      readonly recordNeeded: boolean;
      readonly routedTo: readonly Member[];
      readonly routingError?: string;
    }
  | { readonly kind: 'party'; readonly party: string; readonly evidence: CheckView };

/** A declared recurring cadence as a step reports it (`spec-017` §6.4): never computed overdue in v0.3. */
export interface CadenceView {
  readonly recurring: unknown;
  readonly lastRun: 'not-recorded';
}

/** A frontier step, as `workflow next` reports it (`spec-017` §8 `Step`). */
export interface Step {
  readonly key: string;
  readonly instance: string;
  readonly trail: readonly TrailEntry[];
  readonly workflow: string;
  readonly phase: string;
  readonly scope: ScopeRef | null;
  readonly role: string | null;
  /** The field, its value and what chose the role, when the phase selects its role by a field of the element (`dl-229`); else `null`. */
  readonly roleSelection?: RoleSelectionView | null;
  /** `true` when `dna.yaml` lists the role in some `team.agents[].executes_as` (§6.3, `dl-135` point 1). */
  readonly agentRole: boolean;
  /** The members who hold the role, ascending `(name, email)` (§5.1 ordering). */
  readonly members: readonly Member[];
  /** The role's directives, role-bound and global, ascending by id (`spec-012` §5); content never inlined. */
  readonly directives: readonly { readonly id: string; readonly title: string }[];
  /** That resolution's warnings (§6.2), or why none was made. */
  readonly directiveWarnings: readonly string[];
  readonly actions: readonly ActionView[];
  readonly checks: { readonly pre: readonly CheckView[]; readonly post: readonly CheckView[] };
  readonly produces: readonly ProducesView[];
  readonly created: readonly ElementRef[];
  readonly evidence: {
    readonly kinds: readonly EvidenceKind[];
    readonly missing: readonly EvidenceKind[];
    readonly finalizable: boolean;
    /** `finalizable`, and no evidence the engine can check stands behind the step: a person decides (`spec-017` §6.1). */
    readonly manualOnly: boolean;
  };
  /** What the created elements lack while they keep `created` missing; absent otherwise (`spec-017` §6.1). */
  readonly pendingCreated?: readonly PendingCreated[];
  readonly optional: boolean;
  readonly awaiting: Awaiting | null;
  readonly fallback: { readonly step: string; readonly setState: string | null } | null;
  readonly reentered: boolean;
  readonly reentryCommit: string | null;
  /** The mode that runs: `fresh` in every v0.3 run (`--resume` / `--ref` are v0.4, §6.3). */
  readonly mode: 'fresh';
  readonly allowedModes: readonly PhaseMode[];
  readonly distinctFrom: readonly string[];
  /** The phase's declared `launch` kind (`spec-003` Layer 2, task-335), or `null` when it declares none (§6.3). */
  readonly launch: LaunchKind | null;
  /** A recurring cadence (§6.4), or `null` for `once`. */
  readonly cadence: CadenceView | null;
}

/** `workflow next`'s payload (`spec-017` §8). */
export interface NextResult {
  readonly baseline: Baseline;
  readonly instance: Instance | null;
  readonly complete: boolean;
  /** The next step — the one `agent execute --next` consumes — or `null`. */
  readonly next: Step | null;
  /** The further ready steps, in frontier order. */
  readonly more: readonly Step[];
  readonly message?: string;
  readonly diagnostics: readonly Diagnostic[];
}

/** What building the steps reads, all at the snapshot's commit. */
export interface NextInputs {
  readonly workflows: readonly Workflow[];
  readonly memoryYaml: MemoryYaml | null;
  readonly dnaYaml: DnaYaml | null;
  readonly bindings: BindingsYaml | null;
  readonly rolesYaml: RolesYaml | null;
  readonly directiveFiles: readonly DirectiveFile[];
  /**
   * The ids of the instance plans at the snapshot's commit, in any status (`spec-017` §3.1, §10): a `<ref>`
   * naming one that is not open is `workflow is not open` (task-281, `bug-326`). Absent: none.
   */
  readonly plans?: readonly string[];
  /** The ids of the parked runs ({@link KnownRefs.parked}). Absent: none. */
  readonly parked?: readonly string[];
  /** The parked runs themselves, sorted by id (`workflow status` lists them). Absent: none. */
  readonly parkedRuns?: readonly ParkedRun[];
  /**
   * The workflows and bindings an open instance reads when they are not the snapshot's, by instance id (`spec-017`
   * §4.8, task-396): {@link buildStep} builds a step of that instance from them. Absent: every instance reads the above.
   */
  readonly configurations?: ReadonlyMap<string, { readonly workflows: readonly Workflow[]; readonly bindings: BindingsYaml | null }>;
}

/** Options of {@link nextWorkflow}. */
export interface NextOptions {
  /** A workflow name or an open instance id (`spec-017` §3.3); absent, the active instance. */
  readonly ref?: string;
  /** `me`, a member name or email, or a role name (§7.3). */
  readonly assignedTo?: string;
  /** The git identity's email, which `me` stands for; `''` when unresolved. */
  readonly identityEmail?: string;
}

/** Code-unit order, as a comparator. */
function compareText(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

/** The modes a phase allows (`spec-017` §6.3): `fresh` always, plus the declared non-fresh one. */
function allowedModes(mode: PhaseMode | undefined): PhaseMode[] {
  return mode === undefined || mode === 'fresh' ? ['fresh'] : ['fresh', mode];
}

/** The members of `dna.yaml` holding `role`, ascending `(name, email)` (`spec-017` §1.3, §5.1). */
export function membersHoldingRole(dnaYaml: DnaYaml | null, role: string): Member[] {
  return (dnaYaml?.team?.members ?? [])
    .filter((member) => member.roles.includes(role))
    .map((member) => ({ name: member.name, email: member.email ?? '' }))
    .sort((a, b) => compareText(a.name, b.name) || compareText(a.email, b.email));
}

/** The first argument of `….set_state(s)` / `….set_release(v)`, unquoted, or `null`. */
function firstArgument(text: string): string | null {
  const match = /\(\s*["']?([^"'()]+?)["']?\s*\)\s*$/.exec(text);
  return match ? match[1]!.trim() : null;
}

/** One commit subject a target needs: grouped with the others of the same type, verb and bracket (one commit each group). */
interface SubjectEntry {
  readonly type: string;
  readonly verb: string;
  /** `<from> → <to>`; empty for `assign`, whose subject has no bracket. */
  readonly bracket: string;
  readonly id: string;
}

/**
 * `wf(<type>): <verb> <ids> [<bracket>]` per group of entries with the same type, verb and bracket, ids joined
 * by `, `, one subject per line; `assign release <v>` reads `wf(<type>): assign release <v> to <ids>`
 * (`spec-003` verb table). `undefined` when there is no entry.
 */
function renderSubjects(entries: readonly SubjectEntry[]): string | undefined {
  const groups = new Map<string, SubjectEntry[]>();
  for (const entry of entries) {
    const key = `${entry.type}\u0000${entry.verb}\u0000${entry.bracket}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  if (groups.size === 0) return undefined;
  return [...groups.values()]
    .map((group) => {
      const { type, verb, bracket } = group[0]!;
      const ids = group.map((entry) => entry.id).join(', ');
      return bracket === '' ? `wf(${type}): ${verb} to ${ids}` : `wf(${type}): ${verb} ${ids} [${bracket}]`;
    })
    .join('\n');
}

/**
 * The commit subject(s) a built-in `manual` Memory action is expected to produce (`spec-003` § "Action
 * expressions", the verb table and the rule under it; `spec-017` §6.1), or `undefined` when it produces none.
 * A target not known yet is written `<id>` (and its type `<type>`, its state `<from>`):
 * - `set_state(s)`: `approve` when the phase declares `approval:`, else `finalize` when `s` is the last state
 *   of the type's `sequence`, else `start`; bracket `[<from> → s]`, `<from>` the bound element's state before
 *   the action (§4.4) or each other target's status at `HEAD`;
 * - `<T>.sync_state(for_each: <S>.<field>)`: `sync`, each named element moved to the state of the same name
 *   as the source's, or to its own last state when the source's is its type's last; the bracket chains the
 *   states passed forward. An element already there needs no commit;
 * - `set_release(v)`: `assign release <v> to <ids>`, one subject per type.
 */
function expectedCommit(action: DeducedAction, phase: Phase, memoryYaml: MemoryYaml): string | undefined {
  const name = tokenName(action.token);
  const machineOf = (type: string): StateMachine | null => (Object.prototype.hasOwnProperty.call(memoryYaml.types, type) ? resolveStateMachine(memoryYaml, type) : null);
  const lastOf = (machine: StateMachine): string => machine.sequence[machine.sequence.length - 1]!;
  const targets: readonly ElementRef[] =
    action.targets.length > 0 ? action.targets : [{ type: action.targetType ?? '<type>', id: '<id>', status: action.target === 'bound' && action.boundFrom !== null ? action.boundFrom : '<from>' }];
  const argument = firstArgument(action.text) ?? '';

  if (name === 'element.set_release') return renderSubjects(targets.map((target) => ({ type: target.type, verb: `assign release ${argument}`, bracket: '', id: target.id })));
  if (name.endsWith('.set_state')) {
    return renderSubjects(
      targets.map((target) => {
        const machine = machineOf(target.type);
        const verb = phase.approval !== undefined ? 'approve' : machine !== null && lastOf(machine) === argument ? 'finalize' : 'start';
        const from = action.target === 'bound' && action.boundFrom !== null ? action.boundFrom : target.status;
        return { type: target.type, verb, bracket: `${from} → ${argument}`, id: target.id };
      }),
    );
  }
  // `<T>.sync_state(for_each: <S>.<field>)`; a sync whose source is not known yet expects nothing.
  const source = action.source;
  if (!name.endsWith('.sync_state') || source === undefined || source.state === null) return undefined;
  const sourceMachine = machineOf(source.type);
  const sourceLast = sourceMachine !== null && lastOf(sourceMachine) === source.state;
  // The aggregate rule (task-225, W3 B4 handover): a forward move waits until every other source naming the target
  // has reached the source's state — its last state when the source is in its last (a bug passes `in-review` once
  // every task naming it is `done`). A move back is never held.
  // A state the source's machine does not place (`-1`) holds nothing back.
  const rank = (state: string): number => sourceMachine?.sequence.indexOf(state) ?? -1;
  const required = rank(sourceLast ? lastOf(sourceMachine!) : source.state);
  // The deduction lists the peers of every target it names (`DeducedAction.source.peers`).
  const peersReached = (id: string): boolean => source.peers.find((entry) => entry.id === id)!.sources.every((peer) => rank(peer.status) >= required);
  const entries: SubjectEntry[] = [];
  for (const target of action.targets) {
    const machine = machineOf(target.type)!; // a target was found as a Memory element of its type
    const to = machine.sequence.includes(source.state) ? source.state : sourceLast ? lastOf(machine) : null;
    if (to === null || target.status === to) continue;
    const from = machine.sequence.indexOf(target.status);
    const toIndex = machine.sequence.indexOf(to);
    const forward = from !== -1 && toIndex > from;
    if (forward && !peersReached(target.id)) continue;
    const chain = forward ? machine.sequence.slice(from, toIndex + 1) : [target.status, to];
    entries.push({ type: target.type, verb: 'sync', bracket: chain.join(' → '), id: target.id });
  }
  return renderSubjects(entries);
}

/** Replace each `{name}` element of a project `run` argv with the token's `name:` argument, when it has one. */
function interpolateRun(run: readonly string[], text: string): string[] {
  const args = new Map(tokenArguments(text));
  return run.map((element) => element.replace(/^\{([^{}]+)\}$/, (whole, name: string) => unquoted(args.get(name) ?? whole)));
}

/** The Memory verbs that move one existing element, each with the transition it takes (`spec-017` §6.1). */
const TRANSITION_OPS: Readonly<Record<string, TransitionOp>> = {
  'memory.submit': 'submit',
  'memory.approve': 'approve',
  'memory.reject': 'reject',
  'memory.deprecate': 'deprecate',
};

/**
 * The argv elements that hold a value rather than a placeholder, by position, for the console alone (`spec-017` §6.1): the
 * spelling cannot tell a declared `<draft>` from a placeholder, and the JSON `argv` stays a plain list of strings. Only the
 * code that builds a command knows; a command no builder registered is read by its spelling.
 */
const GIVEN_ELEMENTS = new WeakMap<readonly string[], ReadonlySet<number>>();

/** The parts of the `memory add` operands of `action`, in the order the command prints them. */
function addOperandParts(action: DeducedAction, inputs: NextInputs): MemoryAddOperandPart[] {
  return memoryAddOperandParts(action.addArguments ?? [], memoryAddPatternTokens(inputs.memoryYaml, memoryAddType(action.token)));
}

/** The operands of a built-in command of `step`, with `id` for the element a Memory verb acts on (`spec-017` §6.1). */
function stepOperands(action: DeducedAction, step: DeducedStep, inputs: NextInputs, id: string): BuiltinOperands {
  return { id, instance: step.instance, step: step.key, add: addOperandParts(action, inputs).map((part) => part.text) };
}

/** The whole `wingfoil` command of an action, its given `memory add` operands registered for the console. */
function wingfoilCommand(action: DeducedAction, step: DeducedStep, inputs: NextInputs, prefix: readonly string[]): string[] {
  const argv = builtinCommand(action.token, prefix, stepOperands(action, step, inputs, '<id>'));
  if (tokenName(action.token) === 'memory.add') {
    GIVEN_ELEMENTS.set(argv, new Set(addOperandParts(action, inputs).flatMap((part, index) => (part.given ? [prefix.length + index] : []))));
  }
  return argv;
}

/** A project `run` command: every element is the project's own value, none a placeholder WingFoil prints. */
function runCommand(run: readonly string[], text: string): string[] {
  const argv = interpolateRun(run, text);
  GIVEN_ELEMENTS.set(argv, new Set(argv.keys()));
  return argv;
}

/** The binding of one action with no target to choose among, the step's operands filled (`spec-017` §6.1). */
function actionBinding(action: DeducedAction, step: DeducedStep, phase: Phase, inputs: NextInputs): StepBinding {
  const binding = resolveToken(action.token, 'action', inputs.bindings);
  switch (binding.kind) {
    case 'wingfoil': // a built-in `wingfoil` binding always names its command (`bindings.ts`)
      return { kind: 'wingfoil', argv: wingfoilCommand(action, step, inputs, binding.argv!) };
    case 'agent':
      return { kind: 'agent', argv: builtinCommand(action.token, binding.argv!, stepOperands(action, step, inputs, '<id>')) };
    case 'run':
      return { kind: 'run', argv: runCommand(binding.argv!, action.text) }; // a `run` binding is its argv
    case 'manual': {
      // A step exists only for an open plan, a Memory element: `memory.yaml` is present.
      const commit = binding.source === 'built-in' ? expectedCommit(action, phase, inputs.memoryYaml!) : undefined;
      return commit === undefined ? { kind: 'manual' } : { kind: 'manual', expectedCommit: commit };
    }
    default:
      return { kind: 'unbound' };
  }
}

/**
 * One action of a step (`spec-017` §6.1): a `memory.add` already made offers no command; a Memory verb offers one command
 * per target with an edge for it (`spec-008` §1: one id per call), the other targets reported apart.
 */
function actionView(action: DeducedAction, step: DeducedStep, phase: Phase, inputs: NextInputs): ActionView {
  const base = { token: action.token, text: action.text, unresolved: action.unresolved, target: action.target };
  const name = tokenName(action.token);
  if (name === 'memory.add' && action.targets.length > 0) return { ...base, binding: { kind: 'wingfoil' }, done: action.targets };
  const op = TRANSITION_OPS[name];
  if (op === undefined || action.targets.length === 0) return { ...base, binding: actionBinding(action, step, phase, inputs) };
  // A target was found as a Memory element of its type, so `memory.yaml` is present and registers the type.
  const hasEdge = (target: ElementRef): boolean => hasTransitionEdge(resolveStateMachine(inputs.memoryYaml!, target.type), target.status, op);
  const prefix = resolveToken(action.token, 'action', inputs.bindings).argv!; // a built-in verb names its command
  const commands = action.targets.filter(hasEdge).map((target) => builtinCommand(action.token, prefix, stepOperands(action, step, inputs, target.id)));
  const notOffered = action.targets.filter((target) => !hasEdge(target)).map((element) => ({ element, reason: `no ${op} edge from '${element.status}'` }));
  return {
    ...base,
    binding: { kind: 'wingfoil', ...(commands.length === 0 ? {} : { argv: commands[0]! }), ...(commands.length < 2 ? {} : { commands }) },
    ...(notOffered.length === 0 ? {} : { notOffered }),
  };
}

/**
 * Whether no evidence the engine can check stands behind a finalizable step (`spec-017` §6.1): its kinds hold nothing
 * but `record` and `awaits`, or `created` for a step that created nothing. The binding kinds do not enter it.
 */
function isManualOnly(step: DeducedStep): boolean {
  const checkable = step.evidence.kinds.filter((kind) => kind !== 'record' && kind !== 'awaits' && (kind !== 'created' || step.created.length > 0));
  return step.evidence.finalizable && checkable.length === 0;
}

/**
 * A check's `run`, filled (`spec-017` §6.1, `spec-003` Layer 3): the token's own arguments, then `{step.instance}` and
 * `{step.key}` of the step the check belongs to. Only a check's run takes the two step placeholders, and they win over a
 * Memory type named `step`; `{element.path}` stays as written.
 */
function checkRun(run: readonly string[], token: string, step: DeducedStep): string[] {
  return interpolateRun(run, token).map((element) => (element === '{step.instance}' ? step.instance : element === '{step.key}' ? step.key : element));
}

/** A check token with its binding, never evaluated (`spec-017` §6.1). */
function checkView(token: string, step: DeducedStep, bindings: BindingsYaml | null): CheckView {
  const binding = resolveToken(token, 'check', bindings);
  return { token, binding: binding.kind === 'run' ? { kind: 'run', argv: checkRun(binding.argv!, token, step) } : { kind: binding.kind }, evaluated: false };
}

/** The role's directives (`spec-017` §6.2): ids and titles, ascending by id, and the resolution's warnings. */
function roleDirectives(role: string | null, inputs: NextInputs): Pick<Step, 'directives' | 'directiveWarnings'> {
  if (role === null) return { directives: [], directiveWarnings: [] };
  if (inputs.rolesYaml === null) return { directives: [], directiveWarnings: [`roles.yaml is absent: no directive resolved for role '${role}'`] };
  const resolution = resolveRoleDirectives(inputs.directiveFiles, inputs.rolesYaml, role);
  return {
    directives: resolution.directives
      .map((file) => ({ id: file.frontmatter.id, title: file.frontmatter.title }))
      .sort((a, b) => compareText(a.id, b.id)),
    directiveWarnings: resolution.warnings,
  };
}

/**
 * Who an approval is routed to (`spec-017` §5.1, BDD P4.14, `dl-033`): `by_role: R` → every member holding `R`,
 * ascending `(name, email)`, or `routedTo: []` with `routingError` when none does; `by_person: P` → the member whose
 * name or email is `P` (the registry refuses one naming nobody, `E_PHASE_APPROVER_UNKNOWN`). Reported only.
 */
export function routeApproval(
  approval: NonNullable<Phase['approval']>,
  dnaYaml: DnaYaml | null,
): { byRole: string; routedTo: Member[]; routingError?: string } | { byPerson: string; routedTo: Member[]; routingError?: string } {
  if ('by_role' in approval) {
    const routedTo = membersHoldingRole(dnaYaml, approval.by_role);
    return routedTo.length > 0 ? { byRole: approval.by_role, routedTo } : { byRole: approval.by_role, routedTo, routingError: noApproverMessage(approval.by_role) };
  }
  const person = approval.by_person;
  const member = (dnaYaml?.team?.members ?? []).find((candidate) => candidate.name === person || candidate.email === person);
  return member === undefined
    ? { byPerson: person, routedTo: [], routingError: `no member '${person}' found in dna.yaml` }
    : { byPerson: person, routedTo: [{ name: member.name, email: member.email ?? '' }] };
}

/**
 * `W_APPROVAL_ROLE_WITHOUT_AUTHORITY` for every member a step's approval is routed to who does not hold the
 * `approver` role (`spec-017` §2, §5.1; REQ-SEC-03: routing never changes who may decide), in step order then
 * routing order (§1.3), each against the member's `dna.yaml` entry.
 */
export function approvalDiagnostics(steps: readonly Step[], dnaYaml: DnaYaml | null): Diagnostic[] {
  const members = dnaYaml?.team?.members ?? [];
  const out: Diagnostic[] = [];
  for (const step of steps) {
    if (step.awaiting?.kind !== 'approval') continue;
    for (const routed of step.awaiting.routedTo) {
      const index = members.findIndex((member) => member.name === routed.name && (member.email ?? '') === routed.email);
      if (index === -1 || members[index]!.roles.includes(APPROVER_ROLE)) continue;
      out.push({
        code: W_APPROVAL_ROLE_WITHOUT_AUTHORITY,
        severity: 'warning',
        file: DNA_FILE,
        path: `team.members[${index}].roles`,
        message: `approval of ${step.key} is routed to ${routed.name} <${routed.email}>, who does not hold the '${APPROVER_ROLE}' role: only an approver may decide it`,
      });
    }
  }
  return out;
}

/**
 * Build the reported step from a deduced frontier step (`spec-017` §6, §8 `Step`). Pure: it reads the
 * deduced step and `inputs` only.
 */
export function buildStep(step: DeducedStep, allInputs: NextInputs): Step {
  // task-396: a step is built from the workflows and bindings its own instance is deduced against.
  const own = allInputs.configurations?.get(step.instance);
  const inputs: NextInputs = own === undefined ? allInputs : { ...allInputs, workflows: own.workflows, bindings: own.bindings };
  // The step's workflow and phase are loaded: deduction puts only loaded workflows' phases on a frontier.
  const workflow = inputs.workflows.find((candidate) => candidate.name === step.workflow)!;
  const phase = workflow.phases.find((candidate) => candidate.name === step.phase)!;
  const scope = step.scope;
  const role = step.role;
  const agentRole = role !== null && (inputs.dnaYaml?.team?.agents ?? []).some((agent) => agent.executes_as.includes(role));
  const otherMissing = step.evidence.missing.filter((kind) => kind !== 'awaits' && kind !== 'record');
  const approval = step.approval;
  // §5.1: a carried element awaits, or the phase holds no gate and only its record is missing.
  const approvalPending =
    approval !== null && phase.approval !== undefined && (approval.elements.length > 0 || (approval.recordNeeded && otherMissing.length === 0 && step.evidence.missing.includes('record')));
  const awaiting: Awaiting | null = approvalPending
    ? { kind: 'approval', ...routeApproval(phase.approval!, inputs.dnaYaml), elements: approval.elements, recordNeeded: approval.elements.length === 0 }
    : phase.awaits !== undefined && otherMissing.length === 0
      ? { kind: 'party', party: phase.awaits.party, evidence: checkView(phase.awaits.evidence, step, inputs.bindings) }
      : null;
  return {
    key: step.key,
    instance: step.instance,
    trail: step.trail,
    workflow: step.workflow,
    phase: step.phase,
    scope,
    role,
    roleSelection: step.roleSelection,
    agentRole,
    members: role === null ? [] : membersHoldingRole(inputs.dnaYaml, role),
    ...roleDirectives(role, inputs),
    actions: step.actions.map((action) => actionView(action, step, phase, inputs)),
    checks: {
      pre: (phase.checks?.pre ?? []).map((token) => checkView(token, step, inputs.bindings)),
      post: (phase.checks?.post ?? []).map((token) => checkView(token, step, inputs.bindings)),
    },
    produces: step.produces,
    created: step.created,
    evidence: { ...step.evidence, manualOnly: isManualOnly(step) },
    ...(step.pendingCreated === undefined ? {} : { pendingCreated: step.pendingCreated }),
    optional: step.optional,
    awaiting,
    // A re-entered step reports the fallback that re-entered it (§5.2); any other step its phase's own.
    fallback:
      step.reentered && step.reentryFallback !== null
        ? step.reentryFallback
        : phase.fallback === undefined
          ? null
          : { step: phase.fallback.step, setState: phase.fallback.set_state ?? null },
    reentered: step.reentered,
    reentryCommit: step.reentryCommit,
    mode: 'fresh',
    allowedModes: allowedModes(phase.mode),
    distinctFrom: phase.distinct_from ?? [],
    launch: phase.launch ?? null,
    cadence: phase.cadence === 'once' ? null : { recurring: phase.cadence.recurring, lastRun: 'not-recorded' },
  };
}

/**
 * The roles `who` stands for (`spec-017` §7.3, BDD P4.4 sc. 2): `me` — the members whose email is the git
 * identity's; otherwise the member whose name or email is `who`; otherwise the role named `who`. Emails
 * compare case-insensitively. An empty set keeps no step.
 */
export function assigneeRoles(dnaYaml: DnaYaml | null, who: string, identityEmail: string): Set<string> {
  const members = dnaYaml?.team?.members ?? [];
  const sameEmail = (a: string | undefined, b: string): boolean => a !== undefined && a !== '' && a.toLowerCase() === b.toLowerCase();
  const matched =
    who === ASSIGNED_TO_ME
      ? members.filter((member) => identityEmail !== '' && sameEmail(member.email, identityEmail))
      : members.filter((member) => member.name === who || sameEmail(member.email, who));
  if (matched.length > 0) return new Set(matched.flatMap((member) => member.roles));
  return who === ASSIGNED_TO_ME ? new Set() : new Set([who]);
}

/**
 * Warn when `--assigned-to <who>` names nobody (review fix 5): `me` whose email is no member's, or a `<who>`
 * that is no member's name or email and no `team.roles` role. The filter still runs; it keeps no step.
 */
function warnUnknownAssignee(dnaYaml: DnaYaml | null, who: string, identityEmail: string): void {
  const members = dnaYaml?.team?.members ?? [];
  const sameEmail = (email: string | undefined, other: string): boolean => email !== undefined && email !== '' && email.toLowerCase() === other.toLowerCase();
  if (who === ASSIGNED_TO_ME) {
    if (!members.some((member) => identityEmail !== '' && sameEmail(member.email, identityEmail))) {
      reportWarning(`--assigned-to me: the git identity's email '${identityEmail}' is no team.members[] entry's`);
    }
    return;
  }
  const known = members.some((member) => member.name === who || sameEmail(member.email, who)) || (dnaYaml?.team?.roles ?? []).some((role) => role.name === who);
  if (!known) reportWarning(`--assigned-to '${who}' names no team.members[] entry (name or email) and no team.roles role in dna.yaml`);
}

/** What a `<ref>` may name besides an open instance (`spec-017` §10): a loaded workflow, or an instance plan's id. */
export interface KnownRefs {
  readonly workflows: readonly Workflow[];
  /** The instance plans' ids at `HEAD`, any status (§3.1: type `plan`, `parent` empty). */
  readonly plans?: readonly string[];
  /** The ids of the parked runs (`dl-224` D5 (a), `spec-017` §3.2, §10): a `<ref>` naming one is `workflow is parked`. Absent: none. */
  readonly parked?: readonly string[];
}

/** What a `<ref>` may name at a snapshot: its workflows, its instance plans and its parked runs ({@link KnownRefs}). */
export function knownRefsOf(snapshot: Pick<DeductionSnapshot, 'workflows' | 'documents' | 'memoryYaml'>): KnownRefs {
  return { workflows: snapshot.workflows, plans: instancePlanIds(snapshot.documents), parked: parkedRuns(snapshot).map((run) => run.id) };
}

/** The `NOT_FOUND` of a `<ref>` naming a parked run (`spec-017` §10), with the command that resumes it. */
function parkedRefusal<T>(ref: string): CoreResult<T> {
  return coreErr({
    code: 'NOT_FOUND',
    message: `workflow is parked: ${ref}`,
    hint: `resume it with: wingfoil memory resume ${ref} --reason "<why>"`,
    details: { ref },
  });
}

/**
 * The refusal of a `<ref>` that selects no open instance (`spec-017` §10, task-216 review fix 1, task-281
 * `bug-326`): a parked run is `workflow is parked: <ref>`, with the resume command as the hint (`dl-224` D5 (a));
 * a loaded workflow with no open instance, or an instance plan that is not open, is
 * `workflow is not open: <ref>`; any other `<ref>` — a phase plan's id included (approver ruling D4) — names
 * nothing, `unknown workflow: <ref>`. All `NOT_FOUND`. The one answer of `next`, `status`, `finalize`, `end`,
 * `adopt`, `rekey` and `memory add --workflow`.
 */
export function unresolvedRef<T>(known: KnownRefs, ref: string): CoreResult<T> {
  if ((known.parked ?? []).includes(ref)) return parkedRefusal(ref);
  const named = known.workflows.some((workflow) => workflow.name === ref) || (known.plans ?? []).includes(ref);
  if (named) return coreErr({ code: 'NOT_FOUND', message: `workflow is not open: ${ref}`, details: { ref } });
  return coreErr({ code: 'NOT_FOUND', message: unknownWorkflowMessage(ref), details: { ref } });
}

/**
 * The instance `ref` selects (`spec-017` §3.3): a workflow name — its most recently started open
 * instance — or an open instance id; without `ref`, the active instance (`null` when none is open).
 * A `ref` that names no open instance is `NOT_FOUND` (§10): `workflow is not open: <ref>` for a loaded
 * workflow or an instance plan, `unknown workflow: <ref>` for anything else ({@link unresolvedRef}).
 *
 * The §10 answer needs `snapshot` — a {@link Deduction} carries the open instances only — so it is a mandatory
 * argument (task-345, `bug-465`).
 *
 * @param snapshot the snapshot `deduction` was deduced from (`readDeductionSnapshotAtHead`).
 * @param ref a workflow name or an open instance id; absent, the active instance.
 */
export function selectWorkflowInstance(
  deduction: Deduction,
  snapshot: Pick<DeductionSnapshot, 'workflows' | 'documents' | 'memoryYaml'>,
  ref?: string,
): CoreResult<InstanceDeduction | null> {
  const found = resolveInstanceRef(deduction, ref);
  if (ref === undefined || found !== null) return coreOk(found);
  return unresolvedRef(knownRefsOf(snapshot), ref);
}

/**
 * Why an instance whose frontier is empty has no next step (`spec-017` §7.3): complete, or abandoned (§4.11).
 * Every instance's workflow is loaded (§3.2, task-345), so an incomplete one with no step is abandoned, its bound
 * element set. Shared by `next` and `finalize` (task-226).
 */
export function emptyFrontierMessage(selected: InstanceDeduction): string {
  const { instance, complete } = selected;
  if (complete) return noNextStepMessage(instance.workflow);
  const element = instance.element!;
  return `no next step: workflow '${instance.workflow}' is abandoned: its element ${element.type}:${element.id} is ${element.status}`;
}

/**
 * `workflow next`'s answer from one deduction (`spec-017` §7.3, §10). Pure. Exit `0` in every deduced
 * case — `no open workflows`; `no next step: workflow '<name>' is complete`; a filter that keeps nothing — and
 * `NOT_FOUND` for a `ref` naming no open instance — `workflow is not open: <ref>` or `unknown workflow: <ref>`
 * ({@link unresolvedRef}).
 */
export function nextWorkflow(inputs: NextInputs, deduction: Deduction, options: NextOptions): CoreResult<NextResult> {
  const { ref, assignedTo } = options;
  const base = { baseline: deduction.baseline, diagnostics: deduction.diagnostics };
  const selected = resolveInstanceRef(deduction, ref);
  if (selected === null) {
    if (ref !== undefined) return unresolvedRef(inputs, ref);
    return coreOk({ ...base, instance: null, complete: false, next: null, more: [], message: NO_OPEN_WORKFLOWS });
  }
  const { instance, complete, frontier } = selected;
  if (frontier.length === 0) return coreOk({ ...base, instance, complete, next: null, more: [], message: emptyFrontierMessage(selected) });
  if (assignedTo !== undefined) warnUnknownAssignee(inputs.dnaYaml, assignedTo, options.identityEmail ?? '');
  const roles = assignedTo === undefined ? null : assigneeRoles(inputs.dnaYaml, assignedTo, options.identityEmail ?? '');
  const kept = roles === null ? frontier : frontier.filter((step) => step.role !== null && roles.has(step.role));
  if (kept.length === 0) {
    return coreOk({ ...base, instance, complete, next: null, more: [], message: `no next step of workflow '${instance.workflow}' is assigned to '${assignedTo}'` });
  }
  const steps = kept.map((step) => buildStep(step, inputs));
  const diagnostics = [...deduction.diagnostics, ...approvalDiagnostics(steps, inputs.dnaYaml)];
  return coreOk({ ...base, diagnostics, instance, complete, next: steps[0]!, more: steps.slice(1) });
}

/**
 * What building steps reads besides the deduction (`spec-017` §6), all at the snapshot's commit: the
 * snapshot's workflows, `memory.yaml`, `dna.yaml` and `bindings.yaml`, and — only when some instance has a
 * frontier step to report — `roles.yaml` and the directive files.
 *
 * @throws a `ValidationError` for an invalid `roles.yaml` or directive file at the snapshot's commit.
 */
export function readNextInputs(root: string, snapshot: DeductionSnapshot, deduction: Deduction): NextInputs {
  const hasSteps = deduction.instances.some((entry) => entry.frontier.length > 0);
  const parked = parkedRuns(snapshot);
  return {
    workflows: snapshot.workflows,
    memoryYaml: snapshot.memoryYaml,
    dnaYaml: snapshot.dnaYaml ?? null,
    bindings: snapshot.bindings ?? null,
    // The snapshot's commit is `HEAD`'s (`readDeductionSnapshotAtHead`): its files are named `HEAD:` (task-354).
    rolesYaml: hasSteps ? loadRolesYamlAtCommit(root, snapshot.commit, 'HEAD') : null,
    directiveFiles: hasSteps ? loadDirectivesAtCommit(root, snapshot.commit, 'HEAD') : [],
    plans: instancePlanIds(snapshot.documents),
    parked: parked.map((run) => run.id),
    parkedRuns: parked,
    configurations: instanceConfigurations(snapshot, deduction),
  };
}

/**
 * The workflows `workflow start` looks the active instance's workflow up in (`spec-017` §4.8, task-396): the active
 * instance's own first, then `HEAD`'s, so an instance reading older workflows still names its workflow.
 */
export function activeWorkflows(snapshot: DeductionSnapshot, deduction: Deduction): readonly Workflow[] {
  const active = deduction.instances[0]?.instance;
  const own = active === undefined ? undefined : instanceConfigurations(snapshot, deduction).get(active.id);
  return own === undefined ? snapshot.workflows : [...own.workflows, ...snapshot.workflows];
}

/** The workflows and bindings of each open instance that reads other than `HEAD`'s (`spec-017` §4.8, task-396), by instance id. */
export function instanceConfigurations(snapshot: DeductionSnapshot, deduction: Deduction): Map<string, { readonly workflows: readonly Workflow[]; readonly bindings: BindingsYaml | null }> {
  const byCommit = new Map([...(snapshot.configurations?.values() ?? [])].map((configuration) => [configuration.commit, configuration] as const));
  return new Map(
    deduction.instances.flatMap(({ instance }) => {
      const configuration = instance.configuration === undefined ? undefined : byCommit.get(instance.configuration);
      return configuration === undefined ? [] : [[instance.id, configuration] as const];
    }),
  );
}

/**
 * `workflow next [<ref>] [--assigned-to <who>]` at `HEAD` (`spec-017` §7.3): the deduction snapshot (with
 * `bindings.yaml` and `dna.yaml`), then `roles.yaml` and the directive files at the snapshot's commit — read
 * only when a step is reported — and, for `--assigned-to me`, the git identity.
 *
 * @throws `DiagnosticsError` (`VALIDATION`) when the registry at `HEAD` has a `spec-003` error; a
 *   `ValidationError` for an invalid `roles.yaml` or directive file at `HEAD`; `StorageError` when git
 *   cannot answer.
 */
export function workflowNextAtHead(root: string, ref?: string, assignedTo?: string, tolerateBadFile = false): CoreResult<NextResult> {
  const snapshot = readDeductionSnapshotAtHead(root, tolerateBadFile);
  const deduction = deduceWorkflowState(snapshot);
  const inputs = readNextInputs(root, snapshot, deduction);
  const identityEmail = assignedTo === ASSIGNED_TO_ME ? readGitIdentity(root).email : '';
  return nextWorkflow(inputs, deduction, { ...(ref === undefined ? {} : { ref }), ...(assignedTo === undefined ? {} : { assignedTo }), identityEmail });
}

// --- console --------------------------------------------------------------------------------------

/** One scope as `<type>:<id> (<status>)` or `<collection>#<key>`. */
function describeScope(scope: ScopeRef | null): string {
  if (scope === null) return '(none)';
  if ('item' in scope) return `${scope.item.collection}#${scope.item.key}`;
  return `${scope.element.type}:${scope.element.id} (${scope.element.status})`;
}

/** Members as `Name <email>, …`, or `fallback` when there is none. */
export function describeMembers(members: readonly Member[], fallback: string): string {
  return members.length > 0 ? members.map((member) => `${member.name} <${member.email}>`).join(', ') : fallback;
}

/**
 * The "human needed" line of a pending approval (`spec-017` §5.3, X1.1, X1.2): the action (`approve or reject`, or
 * `finalize` for an approval record), the element ids or, for a record, the step key, and the routed members.
 */
export function approvalLine(awaiting: Extract<Awaiting, { kind: 'approval' }>, stepKey: string): string {
  const action = awaiting.recordNeeded ? 'finalize' : 'approve or reject';
  const what = awaiting.elements.length > 0 ? awaiting.elements.map((element) => element.id).join(', ') : stepKey;
  return `human needed: ${action} ${what} — routed to ${describeMembers(awaiting.routedTo, awaiting.routingError ?? 'nobody')}`;
}

/** The "human needed" line of a step that awaits a decision (`spec-017` §5.3), or `null`. */
export function humanNeededLine(step: Step): string | null {
  const awaiting = step.awaiting;
  if (awaiting === null) return null;
  // `workflow finalize` writes the record (spec-017 §7.9, §5.4; task-226): the whole command for this step.
  if (awaiting.kind === 'party') return `waiting for ${awaiting.party}: ${awaiting.evidence.token} (a phase record completes it: wingfoil workflow finalize ${step.instance} --step ${step.key})`;
  return approvalLine(awaiting, step.key);
}

/** Words a shell reads as syntax, not as a command name, in first position: POSIX's reserved words and bash's extras (`spec-017` §6.1). */
const FIRST_WORD_RESERVED: ReadonlySet<string> = new Set([
  'case', 'do', 'done', 'elif', 'else', 'esac', 'fi', 'for', 'if', 'in', 'then', 'until', 'while', 'function', 'select', 'time', 'coproc',
]);

/** A bare first word a shell would take for an assignment or a reserved word, not for the command name. */
const readAsSyntax = (element: string): boolean => element.includes('=') || FIRST_WORD_RESERVED.has(element);

/**
 * An argv element as a POSIX shell reads it (`spec-017` §6.1): bare only when every character is one a shell leaves alone
 * in any position, quoted otherwise, a placeholder never. An allow list, since a shell rewrites `x=~/notes` and `x{a,b}y`
 * with no error.
 */
function shellWord(element: string, given: boolean, first = false): string {
  if (!given && /^(?:[a-z][a-z0-9_-]*=)?<[a-z][a-z0-9_-]*>$/.test(element)) return element;
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(element) && !(first && readAsSyntax(element))) return element;
  return `'${element.replace(/'/g, `'\\''`)}'`;
}

/** A command as the console prints it. */
const commandLine = (argv: readonly string[]): string => argv.map((element, index) => shellWord(element, GIVEN_ELEMENTS.get(argv)?.has(index) === true, index === 0)).join(' ');

/** The console lines of one action (`spec-017` §6.1): a creation already made, its commands, the targets left out. */
function actionLines(action: ActionView): string[] {
  const { binding } = action;
  if (action.done !== undefined) return [`    - ${action.text} — done: ${action.done.map((element) => element.id).join(', ')}`];
  const several = binding.commands !== undefined;
  const detail = binding.argv !== undefined && !several ? `: ${commandLine(binding.argv)}` : binding.expectedCommit !== undefined ? `: expects ${binding.expectedCommit.split('\n').join(' | ')}` : '';
  return [
    `    - ${action.text} [${binding.kind}${detail}]`,
    ...(binding.commands ?? []).map((command) => `        ${commandLine(command)}`),
    ...(action.notOffered ?? []).map(({ element, reason }) => `        not offered: ${element.id} (${reason})`),
  ];
}

/** What one created element lacks, as the evidence line says it (`spec-017` §6.1). */
function describePendingCreated({ element, reaches, missingPaths }: PendingCreated): string {
  const state = `${element.id} is ${element.status}, the phase leaves it ${reaches ?? 'in a state it cannot determine'}`;
  return missingPaths.length === 0 ? state : `${state}, not committed: ${missingPaths.join(', ')}`;
}

/** The evidence line of a step (`spec-017` §6.1, §8). */
function evidenceLine(step: Step): string {
  const { missing, finalizable, manualOnly } = step.evidence;
  const pending = (step.pendingCreated ?? []).map(describePendingCreated).join('; ');
  const kinds = missing.map((kind) => (kind === 'created' && pending !== '' ? `created (${pending})` : kind)).join(', ');
  return `  evidence missing: ${kinds === '' ? '(none)' : kinds}${finalizable ? ' (finalizable)' : ''}${manualOnly ? ' manual only: no evidence checks this step' : ''}`;
}

/** The console lines of one step (`spec-017` §8: key, trail, role, scope, actions with bindings, directive ids, human needed). */
export function stepLines(step: Step, heading: string): string[] {
  const lines = [`${heading}: ${step.key}`];
  lines.push(`  trail: ${step.trail.map((entry) => `${entry.workflow}.${entry.phase}`).join(' > ')}`);
  lines.push(`  scope: ${describeScope(step.scope)}`);
  const holders = step.members.map((member) => member.name).join(', ');
  const selection = step.roleSelection ?? null;
  const roleText = step.role ?? (selection === null ? '(none)' : `(unresolved: field '${selection.field}')`);
  const chosen =
    selection === null || selection.by === null
      ? ''
      : selection.value === null
        ? `, selected by default: field '${selection.field}' has no value`
        : `, selected by ${selection.field}: ${selection.value}${selection.by === 'default' ? ' (default)' : ''}`;
  lines.push(`  role: ${roleText}${step.agentRole ? ' (an agent role)' : ''}${chosen}${holders === '' ? '' : ` — held by ${holders}`}`);
  lines.push(`  directives: ${step.directives.length === 0 ? '(none)' : step.directives.map((directive) => directive.id).join(', ')}`);
  if (step.actions.length > 0) lines.push('  actions:');
  for (const action of step.actions) lines.push(...actionLines(action));
  lines.push(evidenceLine(step));
  if (step.reentered) lines.push(`  re-entered after ${step.reentryCommit}`);
  const human = humanNeededLine(step);
  if (human !== null) lines.push(`  ${human}`);
  return lines;
}

/**
 * `workflow next`'s `--format console` rendering (`spec-017` §8): the answer only — no diagnostic and no count line; the
 * operation hands each entry of `diagnostics` to the CLI as a stderr warning line (`dl-176` (a), §7.3; task-373). Pure.
 */
export function renderNextConsole(result: NextResult): string {
  const lines: string[] = [];
  if (result.instance !== null) lines.push(`workflow: ${result.instance.workflow} (${result.instance.id})`);
  if (result.message !== undefined) lines.push(result.message);
  if (result.next !== null) lines.push(...stepLines(result.next, 'next step'));
  for (const step of result.more) lines.push(...stepLines(step, 'also ready'));
  return `${lines.join('\n')}\n`;
}
