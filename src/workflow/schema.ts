/**
 * `workflows.yaml` manifest (Layer 1) + Workflow DSL (Layer 2) schemas
 * (spec-003-workflows-yaml-schema, P4.1). This is one of the three independent per-pillar schemas
 * task-004-decoupled-pillars keeps decoupled (REQ-SYS-02): neither layer depends on `memory.yaml`'s
 * or `dna.yaml`'s schema. This module holds the **structural** (Zod) shape only, plus the name class
 * and the startable/includable reading the loader's checks share ({@link WORKFLOW_NAME_RE},
 * {@link workflowFacts}). Every check spec-003 § "Diagnostics" runs *in the loader* — names, the
 * startable/includable rules, phase `include` resolution, element compatibility, include cycles,
 * `fallback.step` — needs the other loaded files or emits a named code, so per
 * spec-009-validation-strategy §1 it lives in `src/core/loaders.ts`, not here. The one structural
 * refusal with a named code is an unknown `kind` (`E_WORKFLOW_INVALID_KIND`, BDD P4.1 sc. 3), whose
 * message this schema carries.
 *
 * Every object node is `.passthrough()` per spec-009 §2, except a phase `cadence`, a closed union whose
 * objects are `.strict()` (spec-003 § "Recurring phases": exactly one trigger, no unknown key; task-185).
 */
import { z } from 'zod';

import { formatField, WORKFLOW_FORMAT, WORKFLOWS_YAML_FORMAT } from '../validation/format';
import { idPatternIssues } from '../validation/id';

/**
 * Layer 1 — the main manifest (`.wingfoil/workflows.yaml`). `include` (singular) is the canonical
 * key per spec-003's required rename from the legacy plural `includes:`; a document that still uses
 * `includes:` fails Pass 1 here (missing required `include`) and `includes` itself is preserved only
 * as an unknown, passed-through key. `format` is the manifest's format (`dl-149`, task-251: absent = 1).
 */
export const WorkflowsYaml = z
  .object({
    version: z.number().positive().optional(),
    format: formatField(WORKFLOWS_YAML_FORMAT),
    include: z.array(z.string()).min(1),
  })
  .passthrough();
export type WorkflowsYaml = z.infer<typeof WorkflowsYaml>;

/** Free-form assertion string, e.g. `tests.coverage(min: 80)`, `frontmatter.required: [title]`. */
const Check = z.string();

const WhereValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string(), z.number(), z.boolean()])),
]);

/** A `memory.add(...)` action string (`dl-107` S3 (a)). */
const MEMORY_ADD_ACTION_RE = /^\s*memory\.add\s*\(/;

/** The `id_pattern:` argument of an action, double- or single-quoted. */
const ID_PATTERN_ARG_RE = /\bid_pattern\s*:\s*(?:"([^"]*)"|'([^']*)')/;

/**
 * A phase's `actions` list. Actions stay free-form strings (spec-003), with one checked argument: a
 * `memory.add(...)` action may override its type's `id_pattern` for that one add
 * (`spec-001-memory-yaml-schema` "Per-action override", `dl-107` S3 (a), task-110), and that override
 * is validated like any other pattern — `idPatternIssues` (`src/validation/id.ts`). A dotted token
 * such as `{release.version}` is refused until `dl-090` defines how it resolves. Every other argument,
 * and every other action, is left as it was.
 */
const Actions = z.array(z.string()).superRefine((actions, ctx) => {
  actions.forEach((action, index) => {
    if (!MEMORY_ADD_ACTION_RE.test(action)) return;
    const match = ID_PATTERN_ARG_RE.exec(action);
    if (match === null) return;
    const pattern = match[1] ?? match[2] ?? '';
    for (const issue of idPatternIssues(pattern)) {
      ctx.addIssue({ code: 'custom', path: [index], message: `memory.add id_pattern "${pattern}": ${issue}` });
    }
  });
});

// ---- task-185: executor attributes (`mode`, `distinct_from`) and phase `cadence` -------------------
// spec-003 § "Execution independence" (`dl-134` §4 (c), `dl-135` points 3–4) and § "Recurring phases"
// (`dl-105` R1). The loader rules on the raw declaration (`E_PHASE_DISTINCT_FROM_UNKNOWN`,
// `E_PHASE_DISTINCT_FROM_SELF`, `E_PHASE_MODE_NOT_INDEPENDENT`, `E_PHASE_EXECUTOR_WITHOUT_ROLE`) live in
// `src/core/workflow-diagnostics.ts`; here is only the structural shape.

/**
 * The execution modes a phase may allow (spec-003 § "Execution independence"). One value per phase
 * (spec-003 open question 5); an absent `mode` reads as `fresh` but stays absent in the parsed phase,
 * so the loader's checks see the raw declaration (open question 4).
 */
export const PHASE_MODES = ['fresh', 'resume', 'reference'] as const;
/** One of {@link PHASE_MODES}. */
export type PhaseMode = (typeof PHASE_MODES)[number];

/**
 * The launch kinds a phase may declare (spec-003 Layer 2 `launch`, `dl-183` Q1 (a), task-335): the kind
 * `agent execute` launches the phase's agent with when no `--headless` / `--interactive` is given. An absent
 * `launch` reads as `interactive` but stays absent in the parsed phase, as `mode` does; `any` lets the adapter's
 * declared kinds decide, `interactive` first (`spec-016` §3.2 step 7).
 */
export const LAUNCH_KINDS = ['interactive', 'headless', 'any'] as const;
/** One of {@link LAUNCH_KINDS}. */
export type LaunchKind = (typeof LAUNCH_KINDS)[number];

/**
 * Roles whose phases judge independently, so `fresh` is mandatory there (`dl-135` point 3); `tester`, which runs
 * `dev-loop`'s `red` black-box, joins `reviewer` and `qa` (`dl-248` D6).
 */
export const INDEPENDENT_ROLES: readonly string[] = ['reviewer', 'qa', 'tester'];

/**
 * One five-field cron expression, the string a GitHub Actions `on: schedule` trigger takes
 * (spec-003 § "Recurring phases"): five fields of digits, names, `*`, `,`, `-` and `/`, separated by
 * spaces or tabs (a line break or other whitespace is refused: the expression is one line). The
 * field values themselves are not range-checked.
 */
export const CRON_EXPRESSION_RE = /^[0-9A-Za-z*,/-]+([ \t]+[0-9A-Za-z*,/-]+){4}$/;

/**
 * The shape of a cadence event, `<memory-type>-<state>` (spec-003 open question 3): lower-case
 * segments joined by single hyphens, at least two of them. Both the type and the state may contain
 * hyphens (`release-line-in-progress`), so where the type ends is decided against `memory.yaml` by
 * the core check of task-194, not here.
 */
export const CADENCE_EVENT_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/;

/** `{ recurring: { cron } | { on } }`: exactly one trigger, no other key at either level. */
const RecurringCadence = z
  .object({
    recurring: z
      .object({
        cron: z
          .string()
          .regex(CRON_EXPRESSION_RE, { message: 'cron must be a five-field cron expression (e.g. "0 6 * * 1")' })
          .optional(),
        on: z
          .string()
          .regex(CADENCE_EVENT_RE, { message: 'on must be an event named <memory-type>-<state> (e.g. release-released)' })
          .optional(),
      })
      .strict()
      .superRefine((trigger, ctx) => {
        if ((trigger.cron === undefined) === (trigger.on === undefined)) {
          ctx.addIssue({ code: 'custom', message: 'recurring cadence takes exactly one trigger: cron or on' });
        }
      }),
  })
  .strict();

/** The refusal of a `cadence` that matches neither shape, as spec-003 § "Recurring phases" words it. */
export const CADENCE_SHAPE_MESSAGE = 'cadence must be once or { recurring: { cron } | { on } } with no other key';

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The message of a `cadence` that matches neither shape: {@link CADENCE_SHAPE_MESSAGE}, naming the
 * first unknown key in declared order — beside `recurring` first, then inside it — when there is one.
 */
export function cadenceShapeMessage(input: unknown): string {
  if (!isMap(input)) return CADENCE_SHAPE_MESSAGE;
  const outer = Object.keys(input).find((key) => key !== 'recurring');
  if (outer !== undefined) return `${CADENCE_SHAPE_MESSAGE} (unknown key '${outer}')`;
  const recurring = input['recurring'];
  const inner = isMap(recurring) ? Object.keys(recurring).find((key) => key !== 'cron' && key !== 'on') : undefined;
  return inner === undefined ? CADENCE_SHAPE_MESSAGE : `${CADENCE_SHAPE_MESSAGE} (unknown key 'recurring.${inner}')`;
}

/** Whether a map `cadence` holds a key outside `{ recurring: { cron, on } }`, at either level. */
function hasUnknownCadenceKey(input: unknown): boolean {
  return isMap(input) && cadenceShapeMessage(input) !== CADENCE_SHAPE_MESSAGE;
}

/**
 * A phase's cadence (`dl-105` R1): `once` (the default) or recurring on one trigger. A value that
 * matches neither branch is refused at the `cadence` path with {@link cadenceShapeMessage}; a bad
 * `cron` / `on` value or a trigger count other than one keeps its own, deeper path and message.
 * An unknown key is refused before the union (task-304, bug-415): from zod 4.6 a union whose only
 * object branch fails on an unknown key reports that branch's issue, at its own path, instead of the
 * union's error, so the shape message would depend on the zod release the lock resolves.
 */
export const Cadence = z
  .unknown()
  .superRefine((input, ctx) => {
    if (hasUnknownCadenceKey(input)) ctx.addIssue({ code: 'custom', message: cadenceShapeMessage(input) });
  })
  .pipe(z.union([z.literal('once'), RecurringCadence], { error: (issue) => cadenceShapeMessage(issue.input) }));
/** Parsed shape of the {@link Cadence} schema. */
export type Cadence = z.infer<typeof Cadence>;
// ---- end task-185 -----------------------------------------------------------------------------------

// --- task-175: phase evidence (dl-104 D3, D4; spec-003 § "Evidence") ---

/** The message of a `produces` entry that matches neither shape (task-407, `bug-441`). */
export const PRODUCES_SHAPE_MESSAGE = 'a produces entry must be a path or { type, path } with no other key';
/** The message of an `approval` that matches neither shape (task-407, bug-441). */
export const APPROVAL_SHAPE_MESSAGE = 'approval must be either { by_role } or { by_person } with no other key';
const AWAITS_KEYS_MESSAGE = 'awaits takes only party and evidence';
const FALLBACK_KEYS_MESSAGE = 'fallback takes only step and set_state';

/** `message` with ` (unknown key '<key>')` appended when `input` is a map holding a key outside `allowed`. */
function withUnknownKey(message: string, input: unknown, allowed: readonly string[]): string {
  const unknown = isMap(input) ? Object.keys(input).find((key) => !allowed.includes(key)) : undefined;
  return unknown === undefined ? message : `${message} (unknown key '${unknown}')`;
}

/**
 * A pre-check refusing a map that holds a key outside `allowed`, with WingFoil's own message (task-407, bug-441),
 * before the shape union or strict object runs: from zod 4.6 a union may report a branch's own issue, so the text
 * would depend on the zod release the lock resolves. `suffix` follows the message when given.
 */
function refuseUnknownKey(allowed: readonly string[], message: string, suffix = ''): z.ZodType<unknown> {
  return z.unknown().superRefine((input, ctx) => {
    if (isMap(input) && Object.keys(input).some((key) => !allowed.includes(key))) {
      ctx.addIssue({ code: 'custom', message: `${withUnknownKey(message, input, allowed)}${suffix}` });
    }
  });
}

/**
 * One `produces` entry (`dl-104` D3): a path pattern owned by the workflow's `element` (a string), or
 * `{ type: T, path }`, owned by the elements of type `T` the phase creates. Whether each path is a
 * path pattern, and whether the phase creates `T`, are loader checks (`E_PHASE_PRODUCES_NOT_A_PATH`,
 * `E_PHASE_PRODUCES_OWNER_NOT_CREATED`), so the rest of the file is still checked. Any other key is refused with
 * WingFoil's own message (task-407, `bug-441`).
 */
export const Produces = refuseUnknownKey(['type', 'path'], PRODUCES_SHAPE_MESSAGE).pipe(
  z.union([z.string(), z.object({ type: z.string(), path: z.string() }).strict()], { error: () => PRODUCES_SHAPE_MESSAGE }),
);
/** Parsed shape of one {@link Produces} entry. */
export type Produces = z.infer<typeof Produces>;

/**
 * `awaits` (`dl-104` D4): the phase waits on an actor outside the project — `party` names it,
 * `evidence` is a check token (Layer 3) that observes the outcome. Evaluated from v1.0 (P4.12).
 */
const Awaits = refuseUnknownKey(['party', 'evidence'], AWAITS_KEYS_MESSAGE).pipe(
  z.object({ party: z.string().min(1), evidence: Check }).strict(),
);

/** `approval`: exactly one of `by_role` / `by_person`, no other key, with WingFoil's own message (task-407, bug-441). */
const Approval = refuseUnknownKey(['by_role', 'by_person'], APPROVAL_SHAPE_MESSAGE).pipe(
  z.union([z.object({ by_role: z.string() }).strict(), z.object({ by_person: z.string() }).strict()], { error: () => APPROVAL_SHAPE_MESSAGE }),
);

/** `fallback`: `step` and `set_state` only; the reject path's actions go in the fallback step (task-407, bug-305). */
const Fallback = refuseUnknownKey(
  ['step', 'set_state'],
  FALLBACK_KEYS_MESSAGE,
  ": the reject path's actions go first in the fallback step's own actions",
).pipe(z.object({ step: z.string(), set_state: z.string().optional() }).strict());

/**
 * A path pattern (spec-003 § "Evidence"): the characters `[A-Za-z0-9._/{}-]`, no whitespace — a
 * repository-relative file or directory path, either with `{…}` tokens. Anything else is prose.
 */
export const PATH_PATTERN_RE = /^[A-Za-z0-9._/{}-]+$/;

/** The path of one `produces` entry, whichever form it takes. */
export function producesPath(entry: Produces): string {
  return typeof entry === 'string' ? entry : entry.path;
}

// --- end task-175 ---

/** The message of a `role` that matches neither shape (task-418, `dl-229`). */
export const ROLE_SHAPE_MESSAGE = 'role must be a role name or { by_field, cases, default } with no other key';
const ROLE_CASES_MESSAGE = 'role.cases must map at least one value to a role';

/**
 * A phase's `role` selected by a field of the element (`dl-229`, spec-003 Layer 2): `by_field` names the frontmatter
 * field, `cases` maps each value to a role, `default` is the role for any other value. An unknown key is refused
 * before the union with WingFoil's own message (task-407).
 */
const RoleSelection = z
  .object({
    by_field: z.string().min(1),
    cases: z.record(z.string(), z.string()).refine((cases) => Object.keys(cases).length > 0, { message: ROLE_CASES_MESSAGE }),
    default: z.string().optional(),
  })
  .strict();
/** Parsed shape of a {@link RoleSelection}. */
export type RoleSelection = z.infer<typeof RoleSelection>;

/** A phase's `role`: a role name, or a {@link RoleSelection}; the unknown-key refusal comes before the union (task-407). */
const PhaseRole = refuseUnknownKey(['by_field', 'cases', 'default'], ROLE_SHAPE_MESSAGE).pipe(
  z.union([z.string(), RoleSelection], { error: () => ROLE_SHAPE_MESSAGE }),
);

/** Every role a phase's `role` names, with its path below `role` (`''` for a string): case values in declared order, then `default`. */
export function roleEntries(role: Phase['role']): { readonly path: string; readonly role: string }[] {
  if (role === undefined) return [];
  if (typeof role === 'string') return [{ path: '', role }];
  const entries = Object.entries(role.cases).map(([value, name]) => ({ path: `.cases.${value}`, role: name }));
  return role.default === undefined ? entries : [...entries, { path: '.default', role: role.default }];
}

/**
 * One `phases[]` entry of a Layer-2 workflow definition (spec-003) — a named step with its optional
 * `role`, `actions`, `include`, `iterate_over`/`where`, `produces`, `awaits` (task-175), `checks`,
 * `approval`, `fallback`, the executor attributes `mode` / `distinct_from` and the `cadence`
 * (task-185), and the `launch` kind (task-335). `.passthrough()` per spec-009 §2, except the closed `cadence` union.
 */
export const Phase = z
  .object({
    name: z.string(),
    description: z.string().optional(),
    role: PhaseRole.optional(),
    optional: z.boolean().default(false),
    actions: Actions.optional(),
    include: z.string().optional(),
    iterate_over: z.string().optional(),
    where: z.record(z.string(), WhereValue).optional(),
    // task-412 (`dl-160` (B), spec-003 § "Selections"): the entries of the selection that only give the actions their targets.
    scope_only: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
    produces: z.array(Produces).optional(), // task-175: string | { type, path } (dl-104 D3)
    awaits: Awaits.optional(), // task-175: dl-104 D4
    checks: z
      .object({ pre: z.array(Check).optional(), post: z.array(Check).optional() })
      .passthrough()
      .optional(),
    // task-194: exactly one of `by_role` / `by_person` (spec-003 Layer 2 `approval`, BDD P4.14 sc. 2); the
    // core checks resolve each against `dna.yaml` (E_PHASE_ROLE_UNKNOWN, E_PHASE_APPROVER_UNKNOWN).
    approval: Approval.optional(),
    fallback: Fallback.optional(),
    // task-185 (spec-003 § "Execution independence", § "Recurring phases"):
    mode: z.enum(PHASE_MODES).optional(),
    distinct_from: z.array(z.string()).optional(),
    // task-335 (spec-003 Layer 2 `launch`, `dl-183` Q1 (a)): no default, so the raw declaration stays visible.
    launch: z.enum(LAUNCH_KINDS).optional(),
    cadence: Cadence.default('once'),
  })
  .passthrough();
/** Parsed shape of the {@link Phase} schema. */
export type Phase = z.infer<typeof Phase>;

/**
 * The name class of workflows and phases (spec-003 § "Names"): `[a-z][a-z0-9-]*`, so
 * `<workflow>.<phase>` splits at its first `.` and a phase name is a legal run-id segment
 * (`spec-016`). Checked by the loader (`E_WORKFLOW_NAME_INVALID`, `E_PHASE_NAME_INVALID`), not by
 * Zod, so a bad name gets its own code and the rest of the file is still checked.
 */
export const WORKFLOW_NAME_RE = /^[a-z][a-z0-9-]*$/;

/** Phase names no workflow may declare: `adhoc` names a run without a step (`spec-016`). */
export const RESERVED_PHASE_NAMES: readonly string[] = ['adhoc'];

/** The message of BDD `P4.1-workflow-config.feature` sc. 3, verbatim (`E_WORKFLOW_INVALID_KIND`). */
export function invalidKindMessage(kind: unknown): string {
  return `invalid workflow kind '${String(kind)}' (allowed: main, sub)`;
}

/**
 * Layer 2 — one workflow-definition file (`.wingfoil/workflows/**\/*.yaml`). `version` is the file's
 * content revision; `format` its format (`dl-149`, task-251: absent = 1).
 */
export const Workflow = z
  .object({
    name: z.string(),
    /** Alias kept readable during v0.3 (`dl-109` K1 (a)): see {@link workflowFacts}. */
    kind: z.enum(['main', 'sub'], { error: (issue) => invalidKindMessage(issue.input) }).optional(),
    startable: z.boolean().optional(),
    includable: z.boolean().optional(),
    description: z.string().optional(),
    version: z.number().positive().optional(),
    format: formatField(WORKFLOW_FORMAT),
    element: z.string().optional(),
    phases: z.array(Phase).min(1),
  })
  .passthrough();
export type Workflow = z.infer<typeof Workflow>;

/** Whether a workflow may be started on its own and whether a phase may `include:` it (`dl-109`). */
export interface WorkflowFacts {
  readonly startable: boolean;
  readonly includable: boolean;
}

/**
 * Read a workflow's two facts (spec-003 Layer 2, `dl-109` K1 (a)): `kind: main` is startable only,
 * `kind: sub` includable only; otherwise each boolean as declared, an absent one reading `false`.
 * A workflow that declares `kind` together with a boolean is refused by the loader
 * (`E_WORKFLOW_KIND_CONFLICT`); here `kind` wins, so the reading stays total.
 */
export function workflowFacts(workflow: Pick<Workflow, 'kind' | 'startable' | 'includable'>): WorkflowFacts {
  if (workflow.kind === 'main') return { startable: true, includable: false };
  if (workflow.kind === 'sub') return { startable: false, includable: true };
  return { startable: workflow.startable === true, includable: workflow.includable === true };
}
