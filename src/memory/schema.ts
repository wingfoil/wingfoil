/**
 * MemoryYaml schema (spec-001-memory-yaml-schema) — the Project Memory type registry (P1.13). This
 * is one of the three independent per-pillar schemas task-004-decoupled-pillars keeps decoupled
 * (REQ-SYS-02): it has no dependency on `dna.yaml`'s or `workflows.yaml`'s schema, and its own
 * validation never inspects any other file.
 *
 * Every object node is `.passthrough()` per spec-009-validation-strategy §2 (unknown fields are
 * preserved and warned about, not fatal) — see `src/core/loaders.ts` for the loader that wires this
 * schema through the shared two-pass pipeline.
 */
import { z } from 'zod';

import { E_INVALID_STATE_GRAPH } from '../validation/errors';
import { formatField, MEMORY_TEMPLATE_FORMAT, MEMORY_YAML_FORMAT } from '../validation/format';
import { idPatternIssues } from '../validation/id';

const RESERVED_STATE = 'deprecated';

/**
 * The type names no `memory.yaml` may declare (`spec-001`, `bug-177`): the `wf({scope})` scopes that
 * record a change to **configuration**, not to a Memory element (`spec-008` §2) — `wf(dna)`,
 * `wf(directive)` and `wf(workflow)`. The audit reader skips those scopes, so a type named after one
 * would have every commit of its own read as configuration (`operation: null`). The audit module's
 * `CONFIGURATION_SCOPES` is this list, so the two cannot drift apart.
 */
export const RESERVED_TYPE_NAMES: readonly string[] = Object.freeze(['directive', 'dna', 'workflow']);

/**
 * The sequence/gates/waiting state-machine encoding (spec-001 "Sub-schema: StateMachine"),
 * replacing the earlier ambiguous `transitions: {state: [target, ...]}` dict-of-arrays format.
 *
 * The semantic rules from spec-001's "Semantic validation (post-parse)" section are embedded here
 * as a `.superRefine()` — spec-009 §1 frames exactly this kind of same-document, cross-field rule
 * ("a phase's `gates` key must reference a step name that is itself a member of that phase's
 * `sequence` array") as expressible via `.superRefine()`, "still inside the Zod schema, logically
 * Pass 2":
 *
 * - Every key in `gates` and every entry in `waiting` MUST be a member of `sequence`.
 * - A `gates.<state>.reject` target need NOT be a member of `sequence` (it may revert into the
 *   chain or name an off-chain decline state reached by no forward edge).
 * - The literal string `"deprecated"` is reserved: it may not appear in `sequence`, as a `gates`
 *   key, as a `gates.<state>.reject` target, in `waiting`, or as a `returns`/`limits` key or `returns`
 *   target — it is an implicit wildcard edge to a reserved state, never declared explicitly.
 * - `returns` (task-180, `dl-110` P1 (a)): `{ <state>: <target> }`, a declared return edge that is not
 *   a rejection, taken by `memory park`. Every key MUST be a member of `sequence`, and its target an
 *   EARLIER state of `sequence`: a park steps back along the chain, never forward or off it.
 * - `limits` (task-180, `dl-110` P3 (a)): `{ <state>: <positive integer> }`, an optional WIP limit,
 *   enforced by the verb that enters the state (`requireWipSlot`, `src/core/memory-transition.ts`),
 *   its holders counted across every ref, except `reject` and `park`, which send an element back
 *   (`dl-156`, task-274).
 *   Every key MUST be a member of `sequence`.
 */
export const StateMachine = z
  .object({
    sequence: z.array(z.string()).min(1),
    gates: z.record(z.string(), z.object({ reject: z.string() }).passthrough()).optional(),
    waiting: z.array(z.string()).optional(),
    returns: z.record(z.string(), z.string()).optional(),
    limits: z.record(z.string(), z.number().int().positive()).optional(),
    // task-402, `dl-224` (a): a side state outside `sequence`, entered from `from` by `memory park`, left by `memory resume`.
    side: z.record(z.string(), z.object({ from: z.string() }).passthrough()).optional(),
  })
  .passthrough()
  .superRefine((value, rawCtx) => {
    // Every rule of this paragraph is a state-graph rule (`task-394` D2): each issue carries the one code.
    const ctx = {
      addIssue: (issue: Parameters<typeof rawCtx.addIssue>[0] & object) =>
        rawCtx.addIssue({ ...issue, params: { errorCode: E_INVALID_STATE_GRAPH } }),
    };
    const sequenceSet = new Set(value.sequence);

    value.sequence.forEach((state, index) => {
      if (state === RESERVED_STATE) {
        ctx.addIssue({
          code: 'custom',
          message: `"${RESERVED_STATE}" is a reserved implicit state and may not appear in \`sequence\``,
          path: ['sequence', index],
        });
      }
    });

    for (const [state, gate] of Object.entries(value.gates ?? {})) {
      if (state === RESERVED_STATE) {
        ctx.addIssue({
          code: 'custom',
          message: `"${RESERVED_STATE}" is a reserved implicit state and may not be declared as a \`gates\` key`,
          path: ['gates', state],
        });
      } else if (!sequenceSet.has(state)) {
        ctx.addIssue({
          code: 'custom',
          message: `\`gates\` key "${state}" must be a member of \`sequence\``,
          path: ['gates', state],
        });
      }
      if (gate.reject === RESERVED_STATE) {
        ctx.addIssue({
          code: 'custom',
          message: `"${RESERVED_STATE}" is a reserved implicit state and may not be a \`gates.<state>.reject\` target`,
          path: ['gates', state, 'reject'],
        });
      }
      // Note: gate.reject need NOT be a member of `sequence` (spec-001) — no membership check here.
    }

    (value.waiting ?? []).forEach((state, index) => {
      if (state === RESERVED_STATE) {
        ctx.addIssue({
          code: 'custom',
          message: `"${RESERVED_STATE}" is a reserved implicit state and may not be declared in \`waiting\``,
          path: ['waiting', index],
        });
      } else if (!sequenceSet.has(state)) {
        ctx.addIssue({
          code: 'custom',
          message: `\`waiting\` entry "${state}" must be a member of \`sequence\``,
          path: ['waiting', index],
        });
      }
    });

    // ---- task-180: `returns` (dl-110 P1 (a)) and `limits` (dl-110 P3 (a)) ----------------------------
    for (const key of ['returns', 'limits'] as const) {
      for (const state of Object.keys(value[key] ?? {})) {
        if (state === RESERVED_STATE) {
          ctx.addIssue({
            code: 'custom',
            message: `"${RESERVED_STATE}" is a reserved implicit state and may not be declared as a \`${key}\` key`,
            path: [key, state],
          });
        } else if (!sequenceSet.has(state)) {
          ctx.addIssue({ code: 'custom', message: `\`${key}\` key "${state}" must be a member of \`sequence\``, path: [key, state] });
        }
      }
    }
    for (const [state, target] of Object.entries(value.returns ?? {})) {
      if (state === RESERVED_STATE || !sequenceSet.has(state)) continue; // reported above
      if (target === RESERVED_STATE) {
        ctx.addIssue({
          code: 'custom',
          message: `"${RESERVED_STATE}" is a reserved implicit state and may not be a \`returns\` target`,
          path: ['returns', state],
        });
      } else if (!value.sequence.slice(0, value.sequence.indexOf(state)).includes(target)) {
        ctx.addIssue({
          code: 'custom',
          message: `\`returns\` target "${target}" of "${state}" must be an earlier state of \`sequence\``,
          path: ['returns', state],
        });
      }
    }

    // ---- task-402: `side` (dl-224 (a), D3 (a)), in sorted key order (REQ-SYS-07) ----------------------
    const gateRejects = new Set(Object.values(value.gates ?? {}).map((gate) => gate.reject));
    const lastState = value.sequence[value.sequence.length - 1];
    const fromsSeen = new Set<string>();
    for (const state of Object.keys(value.side ?? {}).sort()) {
      const from = value.side![state]!.from;
      const at = ['side', state];
      const refuse = (message: string, path: (string | number)[] = at): void =>
        ctx.addIssue({ code: 'custom', message, path });
      if (state === RESERVED_STATE) {
        refuse(`"${RESERVED_STATE}" is a reserved implicit state and may not be declared as a \`side\` key`);
      } else if (sequenceSet.has(state)) {
        refuse(`\`side\` state "${state}" may not be a member of \`sequence\``);
      } else if (gateRejects.has(state)) {
        refuse(`\`side\` state "${state}" may not be a \`gates.<state>.reject\` target: \`memory park\` is the only way in`);
      }
      if (!sequenceSet.has(from)) {
        refuse(`\`side.${state}.from\` "${from}" must be a member of \`sequence\``, [...at, 'from']);
      } else if (from === lastState) {
        refuse(`\`side.${state}.from\` "${from}" may not be the last state of \`sequence\``, [...at, 'from']);
      } else if (Object.prototype.hasOwnProperty.call(value.returns ?? {}, from)) {
        refuse(`\`side.${state}.from\` "${from}" is also a \`returns\` key: \`memory park\` would have two targets`, [...at, 'from']);
      }
      if (fromsSeen.has(from)) {
        refuse(`two \`side\` states share the \`from\` state "${from}"`, [...at, 'from']);
      }
      fromsSeen.add(from);
    }
  });
export type StateMachine = z.infer<typeof StateMachine>;

/**
 * `template.frontmatter`: `required`, plus two optional subsets of it:
 * - `not_applicable_allowed` — the required fields that may hold `"n/a — <reason>"` instead of data
 *   (`dl-124` Q2 (a), task-168);
 * - `lists` — the required fields whose value is a list, where an explicit `[]` is filled
 *   (`bug-147`, approver ruling 2026-10-02 at task-168's re-review); on any other field a list counts
 *   as missing;
 * - `exempt` — a mapping from a required field to the ids of the documents that do not carry it
 *   (`bug-342`, task-279): the releases added before `dl-092` carry no `kind`. For a listed id the
 *   field is not required; every other field still is, and every other id still needs the field.
 * Each entry (each key, for `exempt`) must be one of `required`, and `title` is never one: spec-010
 * requires a title of every type.
 */
const TemplateFrontmatter = z
  .object({
    required: z.array(z.string()),
    not_applicable_allowed: z.array(z.string()).optional(),
    lists: z.array(z.string()).optional(),
    exempt: z.record(z.string(), z.array(z.string())).optional(),
    // field -> the non-empty list of values it may hold (`bug-195`, `task-394`); required or not.
    values: z.record(z.string(), z.array(z.string()).min(1)).optional(),
  })
  .passthrough()
  .superRefine((value, ctx) => {
    const required = new Set(value.required);
    const entries: [string, string, (string | number)[]][] = [];
    for (const key of ['not_applicable_allowed', 'lists'] as const) {
      (value[key] ?? []).forEach((field, index) => entries.push([key, field, [key, index]]));
    }
    for (const field of Object.keys(value.exempt ?? {})) entries.push(['exempt', field, ['exempt', field]]);
    for (const [key, field, path] of entries) {
      if (field === 'title') {
        ctx.addIssue({ code: 'custom', message: `${key} may not list 'title': spec-010 requires it of every type`, path });
      } else if (!required.has(field)) {
        ctx.addIssue({ code: 'custom', message: `${key} entry '${field}' is not in template.frontmatter.required`, path });
      }
    }
  });

/** `template.frontmatter` (see above) + the scaffold file path a `memory.add --type <t>` copies. */
export const TemplateConfig = z
  .object({
    frontmatter: TemplateFrontmatter,
    file: z.string(),
  })
  .passthrough();
export type TemplateConfig = z.infer<typeof TemplateConfig>;

/** One `types.<name>` entry — path pattern, id pattern, human metadata, template, state machine. */
export const MemoryTypeEntry = z
  .object({
    path: z.string(),
    id_pattern: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    tags: z.array(z.string()).optional(),
    template: TemplateConfig.optional(),
    states: StateMachine.optional(), // absent ⇒ `defaults.states` applies (REQ-STATE-08)
    /**
     * Whether `memory amend` may record a content correction on this type's documents (`dl-108` A3,
     * `spec-001`, task-127). Absent means **not** amendable: amending is opted into per type, so a
     * type whose content is a decision (`adr`) stays correctable only by a new element.
     */
    amendable: z.boolean().optional(),
    /** field -> the element field its value must match, checked by `memory add` (`bug-229`, `task-395`, `spec-001`). */
    references: z.record(z.string(), z.object({ type: z.string(), field: z.string() }).passthrough()).optional(),
  })
  .passthrough()
  /**
   * The load-time checks of a type's patterns (spec-001, task-313). `path` must be one relative path
   * with no `.` or `..` segment (`bug-360`, REQ-SEC-06): an absolute pattern or a dot segment would let
   * `memory add` write outside the folder the pattern names, so the file is refused before any document
   * is created. `id_pattern`, when present, is checked by the same {@link idPatternIssues} rule a
   * workflow action's override is (spec-009 Pass 2, `bug-216`), one issue per problem, in its order.
   */
  .superRefine((value, ctx) => {
    const pathIssue = typePathIssue(value.path);
    if (pathIssue !== null) {
      ctx.addIssue({ code: 'custom', message: `path "${value.path}" ${pathIssue}`, path: ['path'] });
    }
    if (value.id_pattern !== undefined) {
      for (const issue of idPatternIssues(value.id_pattern)) {
        ctx.addIssue({ code: 'custom', message: `id_pattern "${value.id_pattern}": ${issue}`, path: ['id_pattern'] });
      }
    }
  });
export type MemoryTypeEntry = z.infer<typeof MemoryTypeEntry>;

/**
 * Why a type's `path` pattern is refused, or `null` when it is accepted (spec-001, task-313, `bug-360`).
 * Absolute — a leading `/` or `\`, or a drive letter `X:` — is checked first; otherwise a segment (split on
 * `/` and `\`) equal to `.` or `..` is refused. An empty segment is not (it moves no document out of its
 * folder), nor is a segment that merely contains dots (`v0.1`, `{id}.md`, `..x`).
 */
function typePathIssue(pattern: string): string | null {
  if (/^[/\\]/.test(pattern) || /^[A-Za-z]:/.test(pattern)) return 'must be a relative path';
  if (pattern.split(/[/\\]/).some((segment) => segment === '.' || segment === '..')) {
    return "holds a '.' or '..' segment";
  }
  return null;
}

/**
 * `memory.yaml`'s top-level shape. `version` is `z.number().positive()`, NOT `.int()` — the file's
 * `version: 1.0` (and `1.1`) is a YAML float and `.int()` would spuriously reject it (spec-001).
 * `version` is the content revision; `format` is the file's format, an integer (`dl-149`, task-251:
 * absent = 1).
 */
export const MemoryYaml = z
  .object({
    version: z.number().positive(),
    format: formatField(MEMORY_YAML_FORMAT),
    defaults: z.object({ states: StateMachine }).passthrough().optional(),
    types: z.record(z.string(), MemoryTypeEntry),
  })
  .passthrough()
  /**
   * Type-contextualized restatement of spec-001's "Semantic validation (post-parse)" membership rule
   * — the P1.13 acceptance contract (task-024-implement-memory-element-schema): a state referenced by
   * a type's machine (a `gates` key, a `waiting` entry, or a `returns`/`limits` key, task-180) that is
   * NOT one of that type's declared states (`sequence`) is a malformed schema and must be rejected at
   * load time, **before any document of that type can be created or transitioned** (REQ-STATE-01). The `StateMachine` sub-schema's own
   * `.superRefine` already flags the same structural violation, but only this top-level refinement
   * knows the *owning type name*, so P1.13's required wording
   * (`transition target '<state>' not in declared states for type '<type>'`) can only be produced
   * here. `defaults.states` (which has no owning type) is left to the `StateMachine`-level check.
   *
   * `gates.<state>.reject` targets are intentionally NOT checked: spec-001 explicitly allows them to
   * be off-chain ("need **not** be a member of `sequence` ... e.g. `bug`'s `open: { reject: closed }`").
   * The same refinement refuses a type named in {@link RESERVED_TYPE_NAMES} (`spec-001`, `bug-177`).
   * Iteration is over insertion-ordered `Object.entries`/`Object.keys` only — no wall-clock, no
   * randomness, no set ordering (REQ-SYS-07 determinism).
   */
  .superRefine((value, ctx) => {
    for (const typeName of Object.keys(value.types)) {
      if (RESERVED_TYPE_NAMES.includes(typeName)) {
        ctx.addIssue({
          code: 'custom',
          message: `type name '${typeName}' is reserved: wf(${typeName}) commits record configuration, not Memory`,
          path: ['types', typeName],
        });
      }
    }
    for (const [typeName, entry] of Object.entries(value.types)) {
      for (const [field, reference] of Object.entries(entry.references ?? {})) {
        if (!Object.keys(value.types).includes(reference.type)) {
          ctx.addIssue({
            code: 'custom',
            message: `references entry '${field}' names type '${reference.type}', which memory.yaml does not declare`,
            path: ['types', typeName, 'references', field],
          });
        }
      }
      const machine = entry.states;
      if (!machine) continue; // no own machine ⇒ `defaults.states` applies (REQ-STATE-08)
      const sequenceSet = new Set(machine.sequence);

      const flag = (state: string, path: (string | number)[]) => {
        if (state !== RESERVED_STATE && !sequenceSet.has(state)) {
          ctx.addIssue({
            code: 'custom',
            message: `transition target '${state}' not in declared states for type '${typeName}'`,
            path: ['types', typeName, 'states', ...path],
            params: { errorCode: E_INVALID_STATE_GRAPH },
          });
        }
      };

      for (const gateState of Object.keys(machine.gates ?? {})) {
        flag(gateState, ['gates', gateState]);
      }
      (machine.waiting ?? []).forEach((waitState, index) => {
        flag(waitState, ['waiting', index]);
      });
      for (const key of ['returns', 'limits'] as const) {
        for (const state of Object.keys(machine[key] ?? {})) flag(state, [key, state]);
      }
    }
  });
export type MemoryYaml = z.infer<typeof MemoryYaml>;

/**
 * A Memory template's frontmatter (`template.file`, task-251): the one key WingFoil itself reads from
 * it is `format` (`dl-149`: absent = 1). Every other key is the scaffold of the type's documents —
 * `memory add` copies it, `memory submit` enforces `template.frontmatter.required` on the document —
 * so the object passes through and no unknown-field warning is printed for it.
 */
export const MemoryTemplateFrontmatter = z
  .object({
    format: formatField(MEMORY_TEMPLATE_FORMAT),
  })
  .passthrough();
/** Parsed shape of the {@link MemoryTemplateFrontmatter} schema. */
export type MemoryTemplateFrontmatter = z.infer<typeof MemoryTemplateFrontmatter>;
