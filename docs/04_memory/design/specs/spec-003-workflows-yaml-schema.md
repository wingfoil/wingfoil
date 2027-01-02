---
id: spec-003-workflows-yaml-schema
type: tech-spec
title: "workflows.yaml manifest + Workflow DSL schema"
status: approved
scope: ".wingfoil/workflows.yaml + .wingfoil/workflows/**/*.yaml"
supersedes: ""
tmpl_version: 260703   # Orignal template version
---

## Context

The Project Workflow pillar (P4.1) is configured by two kinds of YAML file that today have
**no shared, validated definition**:

1. **The main manifest** — `.wingfoil/workflows.yaml`. It carries a content revision `version`, a `format` (`dl-149`) and
   a single ordered list of workflow-file paths to load (P4.1: *"main file `.wingfoil/workflows.yaml`
   includes built-in/custom workflows"*). Every WingFoil command reads it at startup to build the
   workflow registry; a divergent or unvalidated shape breaks `workflow list/start/next/status`
   (P4.2–P4.6) and the `wingfoil://workflows` MCP resource.
2. **The per-workflow definition files** — `.wingfoil/workflows/**/*.yaml` (currently all
   under `custom/`). Each declares a workflow's `kind`, its bound `element`, and its ordered `phases`
   with roles, atomic actions, composition (`include`/`iterate_over`/`where` — P4.16), deliverables
   (`produces`), gates (`checks`, `approval`), and routing (`fallback`). These are loaded and executed
   but never structurally validated, so a typo in a phase field surfaces only as a runtime failure.

Without a single schema, every consumer re-parses these files ad hoc and each new workflow author
guesses field names. The `initial-design` scope for rl-v1 requires validating **both** layers, so
this spec covers the manifest **and** the workflow DSL, grounding every DSL field in the workflow
files that already exist in this repository.

The original version of this spec mandated one config change, renaming the manifest key `includes:`
(plural) to `include:` (singular). The rename is done: `.wingfoil/workflows.yaml:14` reads `include:`
and its comment at `:11` names the singular key canonical.

A third file, the **token-binding file** `.wingfoil/workflows/bindings.yaml` (Layer 3), was added
by the 2026-09-30 revision (`dl-090`): it declares which command each `actions:` and `checks:` token
runs, so that the engine never has to guess what a free-form string means. The same revision makes
every phase declare how its completion is known (`dl-104`), which is what lets `spec-017` deduce
workflow state without a stored status.

## Specification

Three layers are defined. Every file is parsed as YAML (via the shared parse infrastructure) and then
structurally validated: layer 1 for `workflows.yaml`, layer 2 for every file it lists, layer 3 for
`workflows/bindings.yaml` when it exists. Cross-file and cross-phase rules run after all three are
loaded (§ "Diagnostics").

### Layer 1 — `WorkflowsYaml` (the main manifest)

Resolved against `.wingfoil/workflows.yaml` under the project root. Fields:

| Field     | Type                 | Required | Description                                                                                                                            |
|-----------|----------------------|----------|--------------------------------------------------------------------------------------------------------------------------------------|
| `version` | number (positive)    | no       | Content revision (e.g. `1.0`, `dl-047`). Accepted but not required, for forward compatibility.                                        |
| `format`  | integer (positive)   | no       | The manifest's format (`dl-149`); absent = `1`. See § "Format".                                                                     |
| `include` | string[] (min 1)     | yes      | Ordered list of paths to workflow-definition YAML files, each resolved relative to the directory containing `workflows.yaml` (`.wingfoil/`). At least one path is required. |

```yaml
# workflows.yaml — layer-1 shape (canonical key: `include`, singular)
version: 1.0
include:
  - workflows/custom/sw-life-cycle.yaml        # startable (kind: main)
  - workflows/custom/bug-ingest.yaml           # startable (kind: main)
  - workflows/custom/release-line-cycle.yaml   # includable only
  - workflows/custom/dev-loop.yaml             # includable only
```

Zod shape:

```ts
export const WorkflowsYaml = z.object({
  version: z.number().positive().optional(),
  format: formatField(WORKFLOWS_YAML_FORMAT),
  include: z.array(z.string()).min(1),
});
```

**An absent manifest is an empty registry.** A project with no `.wingfoil/workflows.yaml` has no
workflows: loading yields an empty registry with no diagnostic, and the workflow commands report
`no workflows defined` (BDD `P4.6-workflow-list.feature` sc. 4; the command contract is `spec-017`'s).
A manifest that exists must satisfy this layer in full — `include` with at least one path and at
least one startable workflow among the files it loads.

Resolution semantics for each `include` path:

1. Resolve the path against the config root (`.wingfoil/`).
2. Verify the file exists; otherwise → `E_WORKFLOW_FILE_NOT_FOUND` (semantic, post-parse).
3. Parse and validate the referenced file against **Layer 2** (below). At least one loaded workflow
   must be **startable** (Layer 2 `startable: true`, or the `kind: main` alias) for the registry to
   be startable (REQ-STATE-03 allows several open mains); otherwise → `E_NO_MAIN_WORKFLOW`. The code
   keeps the name it had when its condition was "no `kind: main`"; the condition is now the
   `startable` flag (`dl-109` Action 1).

**A manifest `include` is a file path; a phase `include` (Layer 2) is a workflow name.** The two
share a key and a string type but not a value domain (`bug-144`): the manifest names files to load,
a phase names a workflow that one of those files declares. A path written in a phase `include` is
not resolved as a path; it fails the name-resolution check below.

> **Rename `includes` → `include` (done).** The original version of this spec made `include:`
> (singular) canonical — matching the P4.1 prose and the `include:` phase field of Layer 2 — and
> required renaming the manifest key. The rename is done (`.wingfoil/workflows.yaml:14`). The schema
> validates only `include` and treats `includes` as an unknown key.

### Layer 2 — `Workflow` DSL (one per file under `workflows/**/*.yaml`)

Every workflow-definition file validates against the following schema. Top-level fields:

| Field         | Type                    | Required | Description                                                                                                                                    |
|---------------|-------------------------|----------|----------------------------------------------------------------------------------------------------------------------------------------------|
| `name`        | string, `[a-z][a-z0-9-]*` | yes    | Unique workflow identifier; the token passed to `wingfoil workflow start` (startable workflows) or named by a phase's `include:` (includable workflows). The character class keeps `<workflow>.<phase>` splittable at its first `.` (§ "Names") — `E_WORKFLOW_NAME_INVALID`. |
| `startable`   | boolean                 | see below | `true` = the workflow may be started on its own (P4.2; REQ-STATE-03: multiple open startable workflows allowed). `dl-109` K1 (a).            |
| `includable`  | boolean                 | see below | `true` = a phase of another workflow may `include:` it (P4.1, P4.16). `dl-109` K1 (a).                                                      |
| `kind`        | `main` \| `sub`         | see below | **Alias kept readable during v0.3** (`dl-109` K1 (a)): `main` ≡ `startable: true, includable: false`; `sub` ≡ `startable: false, includable: true`. |
| `description` | string                  | no       | Human summary of the workflow's purpose.                                                                                                      |
| `version`     | number (positive)       | no       | The workflow file's content revision (e.g. `1.0`, `dl-047`).                                                                                  |
| `format`      | integer (positive)      | no       | The workflow file's format (`dl-149`); absent = `1`. See § "Format".                                                                        |
| `element`     | string (memory type)    | no       | The Memory element type this workflow operates on. When the workflow is included, it comes from the parent's `iterate_over`, or, for a plain `include`, from the including workflow's own bound element of the same type (`E_WORKFLOW_ELEMENT_MISMATCH` otherwise). When the workflow is started on its own, the start command provides it (`--element <type:id>`, falling back to the active context — `dl-109` K2). A startable workflow that declares no `element` and whose own phases `memory.add` an element is **self-creating**: the element its first such action creates becomes the instance's element. The command contracts are `spec-017`'s (§3.4). Absent for workflows that manage no single element. |
| `phases`      | `Phase[]` (min 1)       | yes      | Ordered list of phases; executed top to bottom (subject to `fallback` routing).                                                              |

**Startable and includable are two facts** (`dl-109`). A workflow declares **either** `kind` **or**
one or both of `startable` / `includable`:

- with `kind` only, the two facts follow the alias above, so every workflow file on disk validates
  unchanged (27 files since `task-230` added `wave.yaml`, after `task-222`'s `release-health.yaml` and `task-212`'s `vision-change.yaml`, each `kind: main` or `kind: sub`:
  `grep -L "^kind: \(main\|sub\)$" .wingfoil/workflows/custom/*.yaml` → nothing);
- with the booleans, at least one of them is `true` (`E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE`);
  an absent boolean reads as `false`;
- declaring `kind` **and** either boolean is `E_WORKFLOW_KIND_CONFLICT` — one fact, one field;
- an unknown `kind` value keeps BDD `P4.1-workflow-config.feature`'s refusal
  (`invalid workflow kind 'hybrid' (allowed: main, sub)`, `E_WORKFLOW_INVALID_KIND`).

Each **`Phase`** object:

| Field           | Type                          | Required | Description                                                                                                                                                              |
|-----------------|-------------------------------|----------|------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `name`          | string, `[a-z][a-z0-9-]*`     | yes      | Phase identifier, unique within the workflow; also the target token for `fallback.step` and for `distinct_from`. The character class is `spec-009`'s ID characters `[a-z0-9-.]` without the `.` and starting with a letter, so a phase name is a legal segment of a run id (`spec-016`) and `<workflow>.<phase>` splits at its first `.` — `E_PHASE_NAME_INVALID`. The name `adhoc` is reserved for a run without a step (`spec-016`: no `--next`, `--workflow` or `--step`) — `E_PHASE_NAME_RESERVED`. |
| `description`   | string                        | no       | What the phase does and why.                                                                                                                                            |
| `role`          | string (a `dna.yaml` role) \| `{ by_field, cases, default? }` | no       | The role executing the phase; its directives auto-load (P3.6). **This is the only path by which a directive reaches a phase**: the directives in force for a phase are exactly those `roles.yaml` binds to its `role`, plus `global` (`dl-066` option 1). A phase carries no directive reference of its own, so the referrer source for P3.3 / REQ-SEC-07 clause (b) is `roles.yaml` alone, workflow phases included by transitivity. Omitted when the phase only `include:`s another workflow (the included phases carry their own roles). A phase whose `actions` hold an `agent.<x>` token under a `role` that no `team.agents` entry with an `adapter` executes is reported (`W_WORKFLOW_AGENT_ROLE_UNEXECUTED`, `dl-202` item 2) — a human-only role (`spec-002` § "Role binding") always. **A role selected by a field** (from `minor-v0.4`, `dl-229`): the object form takes the role from the frontmatter of the element the phase is bound to. `by_field` names the field, `cases` maps its values to roles, and `default`, optional, is the role for any other value and for a field with no value. The deduction resolves it at the commit it reads (`spec-017` §6.2), and each rule on a phase's `role` applies to every role the selection names: the case values in declared order, then `default`. A 0.3.x build refuses the form, so a repository adopts it once its builds read it (`dl-205`). |
| `optional`      | boolean (default `false`)     | no       | If true the phase may be skipped without failing the workflow: in v0.3 when a later phase of the same workflow is complete (`spec-017` §4.10); from v1.0 also when its `checks.pre` are unmet (P4.12). |
| `actions`       | string[]                      | no       | Ordered **atomic** actions (P4.10 / REQ-INT-06), each an action expression (see below). Executed in order.                                                             |
| `include`       | string (a workflow `name`)    | no       | Compose another workflow here (P4.16). Mutually the composition counterpart of `actions`: an `include:` phase delegates its body to the named workflow. The value is a workflow **name**, never a file path (`bug-144`); it must resolve to a loaded workflow (`bug-145`) that is includable (`dl-109` K3) — see § "Diagnostics". |
| `iterate_over`  | string: a memory type, or a collection reference | no | With `include`, run the composed workflow **once per matching element** of this type (P4.16) instead of once; the element is bound as the included workflow's `element`. Or, per `dl-104` D2 (b), once per entry of a collection declared in versioned configuration (§ "Collections"). |
| `where`         | map<string, scalar \| scalar[]> | no     | With `iterate_over`: the filter over the candidates, a live query over current Memory frontmatter (REQ-SYS-03) or over collection entries. Without `iterate_over`: the phase's **selection** (§ "Selections", `dl-016` §1). Each key is a frontmatter field (or entry field); a scalar value matches an equal value, a list value matches membership, and when the frontmatter field is itself a list it matches when the two share at least one element; values are compared as text, and a field the document does not carry reads as `""` (so `release: ["", "{release.version}"]` selects an element with no `release`). Values may interpolate `{<field>}` / `{element.<field>}` / `{<type>.<field>}` from the enclosing scope. Under a Memory `iterate_over`, a `type` key may only repeat the iterated type (`E_PHASE_WHERE_TYPE_MISMATCH`). |
| `scope_only`    | map<string, string \| string[]> | no    | On a phase with a selection: the entries of its `where` that only give the phase's actions their targets and are no evidence, as a type of `where.type` mapped to statuses of `where.status` (§ "Selections", `dl-160`). Absent, every entry is evidence. |
| `produces`      | (string \| `{ type, path }`)[] | no      | Deliverable artifact path patterns the phase creates/updates, used to deduce phase completion by artifact existence. A string entry is owned by the workflow's `element`; `{ type: T, path }` is owned by the elements of type `T` the phase creates (`dl-104` D3; § "Evidence"). Every entry's path must be a path pattern (`E_PHASE_PRODUCES_NOT_A_PATH`). |
| `checks`        | `{ pre?: string[], post?: string[] }` | no | Guard conditions. `pre` must hold before the phase runs; `post` must hold for it to complete. Each entry is a check expression (see below).                              |
| `approval`      | `{ by_role: string }` \| `{ by_person: string }` | no | Marks an approval gate: the phase completes only when the approval is given (P4.14). Exactly one of `by_role` (a `dna.yaml` role) or `by_person` (a `team.members[]` `name` or `email`, P4.14 sc. 2). Routing names who is asked; the authority to approve stays with the `approver` role (P1.7, REQ-SEC-03; agents never self-approve). From `minor-v0.4` a member holding the role `by_role` names may also reject an element the pending approval carries (`dl-221`, `spec-017` §5.1); a routing whose role could then decide nothing is refused (`E_APPROVAL_ROUTING_CANNOT_DECIDE`). |
| `awaits`        | `{ party: string, evidence: string }` | no | The phase waits on an actor outside the project (`dl-104` D4) — `party` names it (e.g. the npm registry, a GitHub environment reviewer), `evidence` is a check token (Layer 3) that observes the outcome. Distinct from `approval:`, which names one of the project's own roles or members. |
| `fallback`      | `{ step: string, set_state?: string }` | no | On rejection/failure, route back to the named phase (`step`) and optionally reset the active element's state to `set_state` before retrying. No other key: the reject path's actions go first in the fallback step's own `actions`.                             |
| `mode`          | `fresh` \| `resume` \| `reference` (default `fresh`) | no | Which non-fresh execution mode the phase **allows** for the agent run that executes it (`dl-135` point 3 and 4; `dl-134` §4 (a)). See § "Execution independence". |
| `distinct_from` | string[] (phase names)        | no       | Phases of the **same workflow** whose runs this phase's run must never share an agent session with, whatever `mode` is set (`dl-134` §4 (b)). See § "Execution independence". |
| `launch`        | `interactive` \| `headless` \| `any` (default `interactive`) | no | The launch kind an agent run of the phase takes by default (`dl-183` Q1 (a), from v0.4): `interactive`, the agent owns a terminal and the user works in its session; `headless`, a work run with no terminal that the agent finishes alone (`spec-016` §3.5); `any`, the phase does not care, so the caller's option or the adapter decides, `interactive` first. `agent execute --headless` / `--interactive` overrides it, with a warning when it contradicts a declared `interactive` or `headless` (`spec-016` §3.2 step 7). An absent `launch` reads as `interactive` but stays absent in the parsed phase, so `workflow show` and `workflow next` report it as declared (`spec-017` §6.3). Separate from `mode` (`adr-012` point 4); an executor attribute like `mode` and `distinct_from` (§ "Diagnostics", `E_PHASE_EXECUTOR_WITHOUT_ROLE`). No value relaxes the two fixed cases: a verification run is always headless (v1.0, P4.12), and a phase whose `role` is human-only (`spec-002` § "Role binding": `approver` always) is never launched. |
| `cadence`       | `once` \| `{ recurring: { cron: string } \| { on: string } }` (default `once`) | no | Whether the phase runs once per pass of its workflow or recurs, and on what trigger (`dl-105`). See § "Recurring phases". |

There is **no `entry:` field** (`dl-104` D5 (b)): the generic workflow commands (`workflow start`,
`workflow next`, P4.2–P4.7; `spec-017`) are the entry point of every phase, and a phase is enterable
when its predecessor's completion is deducible (§ "Evidence").

Zod shape (illustrative):

```ts
const Name = z.string().regex(/^[a-z][a-z0-9-]*$/);
const Check = z.string();
const Cadence = z.union([
  z.literal("once"),
  z.object({
    recurring: z.union([
      z.object({ cron: z.string() }).strict(),   // a five-field cron expression
      z.object({ on: z.string() }).strict(),     // an event name, <memory-type>-<state>
    ]),
  }).strict(),                                   // a closed union: no other key beside `recurring`
]);
const Produces = z.union([z.string(), z.object({ type: z.string(), path: z.string() }).strict()]);
const Phase = z.object({
  name: Name,
  description: z.string().optional(),
  role: z.union([z.string(), z.object({
    by_field: z.string().min(1),
    cases: z.record(z.string()),               // value of the field → role; at least one entry
    default: z.string().optional(),
  }).strict()]).optional(),
  optional: z.boolean().default(false),
  actions: z.array(z.string()).optional(),
  include: z.string().optional(),
  iterate_over: z.string().optional(),
  where: z.record(z.union([
    z.string(), z.number(), z.boolean(),
    z.array(z.union([z.string(), z.number(), z.boolean()])),
  ])).optional(),
  scope_only: z.record(z.union([z.string(), z.array(z.string())])).optional(),
  produces: z.array(Produces).optional(),
  checks: z.object({ pre: z.array(Check).optional(), post: z.array(Check).optional() }).optional(),
  approval: z.union([
    z.object({ by_role: z.string() }).strict(),
    z.object({ by_person: z.string() }).strict(),
  ]).optional(),
  awaits: z.object({ party: z.string().min(1), evidence: Check }).strict().optional(),
  fallback: z.object({ step: z.string(), set_state: z.string().optional() }).strict().optional(),
  mode: z.enum(["fresh", "resume", "reference"]).optional(),   // absent reads as `fresh`; the
                                                               // checks below run on the raw value
  distinct_from: z.array(z.string()).optional(),
  launch: z.enum(["interactive", "headless", "any"]).optional(),   // absent reads as `interactive`;
                                                                   // reported as declared (spec-017 §6.3)
  cadence: Cadence.default("once"),
});
export const Workflow = z.object({
  name: Name,
  kind: z.enum(["main", "sub"]).optional(),
  startable: z.boolean().optional(),
  includable: z.boolean().optional(),
  description: z.string().optional(),
  version: z.number().positive().optional(),
  format: formatField(WORKFLOW_FORMAT),
  element: z.string().optional(),
  phases: z.array(Phase).min(1),
}); // + the kind/startable/includable rules above, as a refinement
```

#### Names

Workflow names and phase names share the class `[a-z][a-z0-9-]*`. Every name on disk matches it (24
workflow names, 87 phase names since `task-199`: the `E_WORKFLOW_NAME_INVALID` / `E_PHASE_NAME_INVALID`
rows of the § "Diagnostics" measurement report none), so no file changes. A phase is addressed across files as
`<workflow>.<phase>`; because neither part contains a `.`, the split is unambiguous. The phase name
`adhoc` is reserved: `spec-016` uses it as the phase segment of a run without a step: no `--next`,
`--workflow` or `--step`.

#### Evidence — how a phase's completion is known (`dl-104` D1 (c), D3)

A phase's completion is deduced only from what it declares (P4.13; the deduction itself is
`spec-017` §4). The evidence a phase can declare:

| Evidence | Declared by | What it observes |
|---|---|---|
| state | a state-changing action on the workflow's element (`memory.submit`, `memory.approve`, `element.set_state`, `<type>.set_state` of the element's own type) | the element's `status` |
| created | a `memory.add(type: T)` followed by state-changing actions on what it added | the elements of type `T` the phase created — linked by their add commit, or, from `patch-v0.3.1`, adopted into the step by a provenance record (`spec-017` §4.8, P4.21) — their `status` and their `{ type: T, path }` `produces` |
| produces | a string `produces` entry, owned by the workflow's `element` (or by no element); an implicit-owner entry (below) is not evidence until rewritten (`spec-017` §4.3) | the path's existence |
| selection | `where` without `iterate_over` (§ "Selections"), unless `scope_only` names all it selects | the selected elements' `status`, `scope_only` entries excluded |
| include | `include:` | the included workflow's completion |
| awaits | `awaits:` | its `evidence` check — evaluated from v1.0 with P4.12 |
| record | nothing — the phase is a **checkpoint** | a commit carrying the phase-record trailers below |

`dl-104` D1 (c): a phase whose completion is a fact in the repository declares it with one of the
first six; a phase whose only outcome is a human saying "go on" (a review checkpoint such as
`retrospective.additional-points`) declares none of them and is a **checkpoint**. A checkpoint's
completion — and the completion of an approval that no Memory transition carries — is a **phase
record**: a commit reachable from `HEAD` whose trailer block carries

```
WingFoil-Phase: <workflow>.<phase> completed
WingFoil-Instance: <instance-id>
WingFoil-Element: <type>:<id>          # when the phase runs on an element
WingFoil-Item: <collection>#<key>      # when the phase runs on a collection entry
```

`WingFoil-Phase` is `dl-104` D1 (b)'s trailer; `WingFoil-Instance`, and `WingFoil-Element` or
`WingFoil-Item`, are added here so that a record is attributable to one workflow instance and one
iteration. In v0.3 the record is written by `wingfoil workflow finalize` (ruling R11,
`release-planning-rel-v0.3-plan`; `spec-017` §7.9), and from v1.0 by the engine that executes
steps (P4.10).

**Ownership of `produces`** (`dl-104` D3). A string entry is owned by the workflow's `element`: its
`{id}` and `{<field>}` tokens resolve against that element. An entry that belongs to an element the
phase creates is written `{ type: T, path: "…/{T.id}.md" }`, and `T` must be a type the phase
`memory.add`s (`E_PHASE_PRODUCES_OWNER_NOT_CREATED`). A string entry with an `{id}` or `{<field>}`
token in a phase that also `memory.add`s is ambiguous — it is exactly the case D3 exists to remove —
and is reported `W_PHASE_PRODUCES_OWNER_IMPLICIT` until the workflow file is rewritten in the D3
form. A self-creating workflow's creating phase (§ Layer 2 `element`) is not ambiguous: the element it
creates *is* the workflow's element.

**A path pattern** is a string of the characters `[A-Za-z0-9._/{}-]` (no whitespace): a
repository-relative file path, a directory path ending in `/`, or either with `{…}` tokens. Any other
string is prose, which no engine can test for existence (`E_PHASE_PRODUCES_NOT_A_PATH`).

#### Selections (`where` without `iterate_over`, `dl-016`)

A phase that declares `where` without `iterate_over` does not iterate: its `where` is a
**selection**, the set of Memory documents at `HEAD` whose frontmatter matches every key (§ Layer 2
`where` row for the match rule). `dl-016` §1 introduced it for release-planning's sweeps
(`release-planning.yaml`, the `where` of `triage-bugs` and of `reconcile-governance`), whose filter is
"`release` empty or the release in planning"; `build-backlog`'s `where` selects the `ready`
decision-logs and `triaged` bugs its tasks derive from, and `end-of-life.deprecate`'s what it
deprecates (both since `task-199`). The
phase's untyped Memory actions (`memory.approve`, …) act on every selected element. Because `type` is
itself a frontmatter field of every Memory document, a selection names the type(s) it selects with a
`type` key; a selection without one would select across every type and is `E_PHASE_SELECTION_UNTYPED`.
An empty `type` list names no type and is the same error.
In the phase's action arguments, each selected type is in scope: `{bug.id}` in `build-backlog`'s
`memory.add(type: task, …, bug: "{bug.id}")` names each selected bug (`spec-017` §4.1). A selection is
complete when no document matches it, the `scope_only` entries below excluded (`spec-017` §4); an archived document (`deprecated`, or `superseded`)
never matches a selection (`spec-017` §4.3, §4.11).

A phase may declare some entries of its selection **scope only** with `scope_only:`, a map from a type of `where.type`
to statuses of `where.status` (`dl-160` (B)):

```yaml
where: { type: [decision-log, bug], status: [ready, triaged], release: ["", "{release.version}"] }
scope_only: { decision-log: [ready] }     # no action here moves a ready decision-log
```

A scope-only entry still gives the phase's actions their targets and tokens, and is no `selection` evidence. The key is
per type and status because the same phase may move one entry and not another. The core check
`W_PHASE_SELECTION_NEVER_EMPTIES` reports each entry that the key does not name and the phase's actions cannot move out
of the filter, or to a status the key names (`spec-017` §4.3).

#### Collections (`iterate_over` over configuration, `dl-104` D2 (b))

`iterate_over` names either a `memory.yaml` type or a **collection reference**:

| Reference | Collection |
|---|---|
| `dna:<path>` | the list at `<path>` in `dna.yaml` (the `spec-008` §9 path syntax), e.g. `dna:modules` |
| `bindings:<name>` | the list declared under `collections.<name>` in `workflows/bindings.yaml` (Layer 3), e.g. the `init` templates `e2e-smoke`'s `fresh-init` prose names |
| `element:<field>` | the list in frontmatter field `<field>` (`[a-z][a-z0-9_-]*`) of the including workflow's bound element, read at the snapshot's commit like every Memory read (REQ-SYS-03), e.g. `release-cycle`'s `iterate_over: element:waves` over the release's `waves:` (`dl-100` §1 (a); `task-230`) |

All three sources are versioned, which keeps REQ-STATE-09's determinism (`dl-104` D2 rationale); a
command's runtime output is not a collection (D2 (c) was not chosen). Each entry is one iteration:

- its **key** is the entry itself for a scalar entry, and the entry's `id` field, else its `name`
  field, for a map entry; keys must be unique and match `spec-009`'s ID characters;
- iterations run in the collection's **declared order**;
- `where` filters entry fields with the same match rule; collections have no `status`, so every
  matching entry is a candidate until the included workflow is complete for it;
- the included workflow declares no `element` (`E_WORKFLOW_ELEMENT_MISMATCH` otherwise), and its
  phases interpolate the entry as `{item}` (the key) or `{item.<field>}`;
- over `element:<field>` the iteration **keeps the enclosing bound element**: the included workflow may
  declare no `element` or the including workflow's own type (any other is `E_WORKFLOW_ELEMENT_MISMATCH`),
  so it can itself `include` a workflow bound to that type, and its tokens resolve against both the entry
  (`{item}`) and the element (`{<type>.<field>}`). The including workflow must declare an `element`
  (`E_WORKFLOW_COLLECTION_UNRESOLVED` otherwise). The entries are Memory content, not configuration, so
  their keys are checked when deduction reads them (`spec-017` §4.6), not at load time.

REQ-STATE-07's fit criterion ("given N elements matching the `where` filter") reads "N elements or
collection entries" under this rule; the SARD amendment is `dl-104` Action 1's and is listed under
Consequences.

#### Execution independence (`mode`, `distinct_from`)

A role names a set of directives, not an executor: one agent entry may hold every role
(`.wingfoil/dna.yaml:127`, `executes_as: [ developer, reviewer, qa, architect ]`). What keeps one
phase from checking its own work is therefore a constraint on the **executor**, declared per phase
(`dl-134` §4, option (c): both fields).

- **`mode`** — which execution modes the phase **allows** for the agent run that executes it
  (`dl-135` point 3). The mode that runs is always `fresh` unless the caller asks for another with
  `--resume` / `--ref` (v0.4) **and** the phase declares that mode (`dl-135` point 4; the command
  contract is `spec-016`'s):
  - `fresh` — a new agent session; the agent receives only Memory, DNA and directives, never an
    earlier phase's conversation. Always allowed; the default when `mode` is absent.
  - `resume` — the agent resumes **its own** earlier session on the same element and role (e.g. a
    developer back in `green` after a reject). Allowed only where the phase declares it, and only
    for an agent whose adapter declares resume support (`spec-016`).
  - `reference` — the new agent receives a **summary** of named earlier runs, never their
    transcript; the summary is the run record's pointer to the task's Execution Notes (`dl-135` Q2 (c)).

  `fresh` is **mandatory** for a phase whose purpose is independent judgement — every phase whose
  `role` is `reviewer`, `qa` or `tester` (`dl-135` point 3; `tester` by `dl-248` D6): declaring `resume` or `reference` there is
  `E_PHASE_MODE_NOT_INDEPENDENT`. The check runs on the raw declaration, before any default is
  applied.
- **`distinct_from`** — the phases (of this workflow) whose runs must not share an agent session
  with this phase's run on the same element. It holds even where `mode: resume` is set: a resume
  that would reuse the session of a named phase is refused. The session is identified by the
  session id the run record carries (`dl-135` point 2, amending `dl-114` Q2 (b)).

Validation (all releases): each `distinct_from` entry names a phase of the **same** workflow
(`E_PHASE_DISTINCT_FROM_UNKNOWN`), and a phase never names itself (`E_PHASE_DISTINCT_FROM_SELF`).

Worked example, the separation `dl-134` ratified (Q1 (a), Q2 (a), §4 (c)), as `dev-loop.yaml` v1.5
declares it since `task-205`, with `red`'s role `tester` since 2.8 (`dl-248` D6; actions and checks left out):

```yaml
  - name: red
    role: tester                               # dl-134 §1, dl-248 D6; fresh is mandatory for tester (dl-135 point 3)
  - name: green
    role: developer
    distinct_from: [red]
  - name: refactor
    role: developer
    mode: resume                               # may resume green's session: both are the developer's
  - name: review
    role: reviewer
    distinct_from: [red, green, refactor]
    approval: { by_role: approver }
    fallback: { step: red, set_state: in-progress }
```

**Release boundaries.** v0.3 validates both fields, shows them (`workflow show`, `workflow next`),
and records each run's session id so that distinctness can be shown after the fact. In v0.3 every
run is `fresh`: `--resume` / `--ref` and the live-run registry are v0.4 (`dl-135` release split, plan
R5), so `resume` and `reference` are accepted by the schema and take effect from v0.4. **Enforcing**
`distinct_from` is a workflow check and lands with P4.12 in v1.0 (`dl-134` Action 6, plan R3/R4); no
v0.3 command refuses a run for sharing a session.

#### Recurring phases (`cadence`)

A phase declares `cadence: once` (the default — every existing phase is unchanged) or
`cadence: { recurring: … }` with exactly one trigger (`dl-105` Decision 1, R1):

- `{ cron: "<expr>" }` — a clock cadence, written as a five-field cron expression, the same string a
  GitHub Actions `on: schedule` trigger takes, so the provisional trigger and the engine share one
  source of timing (e.g. `cadence: { recurring: { cron: "0 6 * * 1" } }`);
- `{ on: "<event>" }` — an event cadence (e.g. `cadence: { recurring: { on: release-released } }`).
  An event is named `<memory-type>-<state>` (open question 3, settled): the element type whose
  transition fires it and the state the transition enters. Structurally an event is lower-case
  segments joined by single hyphens, at least two of them; since a type and a state may both contain
  hyphens (`release-line-in-progress`), the split and the check that the type and the state exist in
  `memory.yaml` are a **core** check (they need `memory.yaml`), so an event that can never fire is a
  validation error there (`E_PHASE_CADENCE_EVENT_UNKNOWN`).

`cadence` is a closed union and is checked structurally (spec-009's structural codes, as for any Zod
failure), each refusal at its own path:

- a value that is neither `once` nor a `{ recurring: … }` map, or a map with an unknown key at either
  level, at `phases[<i>].cadence`, message `cadence must be once or { recurring: { cron } | { on } }
  with no other key`, followed by ` (unknown key '<key>')` or ` (unknown key 'recurring.<key>')` for
  the first unknown key in declared order;
- two triggers or none, at `phases[<i>].cadence.recurring`, message `recurring cadence takes exactly
  one trigger: cron or on`;
- a cron that is not five fields of digits, names, `*`, `,`, `-` and `/` separated by spaces or tabs
  (one line), at `phases[<i>].cadence.recurring.cron`, message `cron must be a five-field cron
  expression (e.g. "0 6 * * 1")`;
- an event that does not have the shape above, at `phases[<i>].cadence.recurring.on`, message `on must
  be an event named <memory-type>-<state> (e.g. release-released)`.

The command a recurring phase runs is a bound token (Layer 3, `dl-105` R4). Its evidence is the
timestamp and outcome of its last run (`dl-105` Decision 2): while the trigger is provisional, the CI
run history; once the engine runs the phase, a run record in the repository (`dl-105` R2 (c)).
"Overdue" needs the current time, so where it is computed at all it is computed only where status is
displayed (`workflow status`, P4.5, as a warning) or where a phase explicitly declares a `checks.pre`
on it — never while an agent's context is assembled (`dl-105` R3 (a); REQ-STATE-09, REQ-SYS-07).

**Release boundaries.** v0.3 validates `cadence` and reports it; it computes no "overdue" and reports
the last run as `not-recorded` (`spec-017` §6.4), because the last run's evidence stays outside the
repository while the trigger is provisional (`dl-105` R2 (c)). The trigger is provisional: a
scheduled GitHub Actions job fires the phase's command (`dl-105` Decision 3; the first one, the
dependency check, is a v0.3 task). No v0.3 command fires a phase on its cadence; the engine taking
over the trigger depends on step execution (P4.10), which is v1.0 (plan R3).

#### Action expressions (`actions[]`)

String tokens naming one atomic operation each. The families observed in the current workflow files
(`grep -rhoE "^\s+- '?[a-z_]+(\.[a-z_]+)+" .wingfoil/workflows/custom/*.yaml`):

- **Memory operations** — `memory.add(type: tech-spec)`, `memory.submit`, `memory.approve` and `memory.reject`
  (approval-gated: the `approver` role, and for a `reject` also the role the gate is routed to, `dl-221`), and
  `memory.deprecate` (approval-gated on a type that declares it, `spec-001`, `dl-220`).
- **Element state transitions** — `element.set_state(<state>)`, e.g. `element.set_state(active)`
  (release-line: `planning → active`), `element.set_state(in-progress)` (task: `backlog → in-progress`),
  and the typed form `<type>.set_state(<state>)` on the elements of a named type in scope
  (`task.set_state(backlog)`, `release.set_state(in-development)`, `bug.set_state(planned)`,
  the `actions` of `release-planning.yaml`'s `commit-backlog` and `build-backlog`;
  `retrospective.set_state(ready)`, `retrospective.approve`'s, `spec-021`). `superseded` is not reached by any
  workflow action: it is fired by the `supersedes:` engine trigger on the superseding element's
  `approve` (`dl-065` Q1.1), a Memory-engine rule owned by `spec-001` / `spec-010`, not by this schema.
- **Element field stamping** — `element.set_release("{release.version}")`
  (`release-planning.yaml`, `build-backlog`'s last action; `dl-016` §4).
- **Element cross-sync** — `bug.sync_state(for_each: task.bug)`, recomputing a linked element's
  state from the aggregate of its derived tasks.
- **Git operations** (P4.10) — `git.create_branch(task: "{task.id}")` (`dev-loop.yaml`, `start`'s first action),
  `git.merge(to: main, ff: false)`, `git.commit(message: …)`, `git.tag(name: …, on: main)`.
- **Agent operations** — `agent.execute`: since `task-199` the only `agent.*` token on disk, the
  instruction being the phase's `description` (`dl-090` Q6 (b)); every `agent.<x>` stays built in.
- **Test operations** — `tests.bdd.run`.
- **Other project tokens** — `cli.run(command: …)`, `npm.pin_advance(package: …)`,
  `approver.execute(command: …)`, each bound in `workflows/bindings.yaml`.

Arguments use the `key: value` form and may interpolate `{element.field}` / `{<type>.field}` from the
active element or enclosing iteration scope; `{element.<field>}` and the bare `{<field>}` both name a
field of the innermost bound element. When a token reaches a command, interpolation fills
**whole argv elements only**, and each interpolated value must match `spec-009-validation-strategy`'s
ID character class or a pattern the binding declares for that argument (`dl-090` Q3 (a)); no shell is
involved, so a token whose argument embeds a shell separator (`e2e-smoke.yaml`'s `cli.run("…; …")`)
is written as two tokens. `git.create_branch("task/{task.id}")`, as `dev-loop.yaml` wrote it until
`task-199`, was a partial interpolation (a literal prefix around a placeholder), which a binding cannot
express (open question 6); it is now `git.create_branch(task: "{task.id}")`, and the `task/` prefix
is `git-conventions` §1's.

**Every action token resolves through a declared binding** (Layer 3, `dl-090`). The tokens WingFoil
implements itself are **built-in bindings**; a project may not rebind them
(`E_BINDING_BUILTIN_TOKEN`). Each built-in token has a binding kind, the command it names (if any),
and the Memory verb its commit carries:

| Built-in token | Binding kind | Command | Memory verb (`wf({type}): {verb}`) |
|---|---|---|---|
| `memory.add` | `wingfoil` | `wingfoil memory add` | `add` |
| `memory.submit` | `wingfoil` | `wingfoil memory submit` | `submit` |
| `memory.approve` | `wingfoil` | `wingfoil memory approve` | `approve` |
| `memory.reject` | `wingfoil` | `wingfoil memory reject` | `reject` |
| `memory.deprecate` | `wingfoil` | `wingfoil memory deprecate` | `deprecate` |
| `element.set_state(<s>)`, `<type>.set_state(<s>)` | `manual` (no v0.3 command) | — | `approve`, `finalize` or `start`, by the rule under the verb table |
| `<type>.sync_state(…)` | `manual` (no v0.3 command) | — | `sync` |
| `element.set_release(<v>)` | `manual` (no v0.3 command) | — | `assign` — added to `dl-079` (A)'s list by the approver's ruling of 2026-10-01; subject `wf({type}): assign release {version} to {id}, …`, the canonical form of the four practised ones (`git log --format=%s \| grep -E '^wf\([a-z-]+\): assign '`, e.g. `wf(adr): assign release v0.2 to adr-009`; `spec-008` §2) |
| `config.init` | `wingfoil` | `wingfoil init` | none (writes configuration, not Memory) |
| `agent.*` | `agent` | `wingfoil agent execute`, run under the phase's `role` (P5.3.2), the token name selecting the instruction document; the role's session prompt carries the content (`dl-090` Q6: (a) for execution, (b) for content) | none |

A `manual` binding means WingFoil names the step and the commit subject it expects, and a human
performs it (`dl-090` Q2 (c)). All other tokens are bound by the project in `bindings.yaml`.

**The Memory verbs an action emits form a closed, declared list** (`dl-079` (A)). A workflow action
that changes a Memory element produces exactly one `wf({type}): {verb} …` commit, and `{verb}` is one
of the following — no other:

| verb        | emitted by                                                     | `[from → to]` bracket |
|-------------|----------------------------------------------------------------|-----------------------|
| `add`       | `memory.add`                                                   | no                    |
| `submit`    | `memory.submit`                                                | no (`dl-054`)         |
| `approve`   | `memory.approve`; a `set_state` in a phase that declares `approval:` | yes             |
| `reject`    | `memory.reject`, and a `fallback.set_state` routed by a reject  | yes                   |
| `deprecate` | `memory.deprecate`                                             | yes                   |
| `start`     | a `set_state` that opens work on an element (`dev-loop` `start`: task `backlog → in-progress`, its `element.set_state(in-progress)`) | yes |
| `finalize`  | a `set_state` that closes an element (`dev-loop` `done`: task `approved → done`, its `element.set_state(done)`); `workflow end` for a workflow instance's plan, `active → done` (`spec-017` §7.2) | yes |
| `sync`      | `<type>.sync_state` (`bug.sync_state`, `dl-045`); the bracket may chain several states (`[in-review → resolved → closed]`) | yes |
| `amend`     | the `memory amend` verb (`dl-108`); no workflow token emits it  | yes (`[s → s]`)       |
| `decide`    | the `memory decide` verb (`dl-219`); no workflow token emits it | yes (`[s → s]`)       |
| `assign`    | `element.set_release`; writes only `release`, on any type, never `status`; no `Approver:` | no |
| `park`      | the `memory park` verb (`dl-110`); no workflow token emits it   | yes (`[from → to]`, `to` the type's `returns.<from>` or the side state whose `from` it is, `spec-001`; this repository's `task`: `[in-progress → backlog]`) |
| `resume`    | the `memory resume` verb (`dl-224`); no workflow token emits it | yes (`[from → to]`, `from` a side state and `to` its `from`, `spec-001`) |

**Which verb a `set_state` emits.** `approve` when the phase declares `approval:`; otherwise
`finalize` when the target is the last state of the type's `sequence` (`memory.yaml`); otherwise
`start`. This matches the practised history: `commit-backlog`'s `release.set_state(in-development)`
under `approval:` is `wf(release): approve minor-v0.2 [planning → in-development]`, and `dev-loop`'s
`start` / `done` are `start` / `finalize`. Under it, `release-submit`'s `enter-releasing` and
`release-planning`'s `bug.set_state(planned)` emit `start`, and `release-publishing`'s
`mark-released` emits `finalize`; the practised `enter-releasing`, `mark-released`, `plan` and
`schedule` subjects stay in history (below). The rule is ratified together with the `spec-008` §2
grammar amendment.

The bracket column amends `spec-004` §4.3, whose approved text gives the bracket "to the
approver-gated verbs only" (`spec-004` §4.3, "The `[{from} → {to}]` bracket belongs…"): `dl-079` (A)
ratified the bracketed `start`, `finalize` and `sync` of practice, and `amend` / `park` follow them
(Consequences).

The subject-line grammar itself, and the parser `memory history` uses to read it back (P1.10), are
`spec-008-cli-grammar` §2's and are amended with the `dl-067` cluster; this table records only which
action emits which verb. History is not rewritten: the practised verbs outside the list stay in the
record as they are (`dl-035`) — among them `start-fix`, `schedule`, `plan`, `enter-releasing`,
`mark-released` and `deferred` (`git log --format=%s | grep -oE '^wf\([a-z-]+\): [a-z-]+' |
sed 's/.*: //' | sort | uniq -c`).

Commits that are not Memory operations stay outside the `wf({type})` list: the configuration family
`wf(directive): create|…` (`src/core/index.ts:1378`) and `wf(workflow): create|remove`
(`spec-017` §7.7–7.8), the phase record `workflow: finalize …` (`spec-017` §7.9), the provenance records `workflow: adopt …` and
`workflow: rekey …` (`spec-017` §4.8, §7.11–§7.12, from `patch-v0.3.1`) and the run record
`agent: record <run-id>` (`spec-016`). `memory history` reads none of them as a Memory operation.

#### Check expressions (`checks.pre` / `checks.post`)

Assertion strings, evaluated to a boolean gate. Observed forms:

- Test/coverage gates — `tests.exist`, `tests.failing`, `tests.passing`, `tests.coverage(min: 80)`,
  `tests.bdd.passing`, and `tests.unchanged(since: <phase>)` — the tests written in the named phase
  are unmodified (`dl-134` §2, declared on `green`/`refactor` by `dev-loop.yaml` v1.5, evaluated from
  v1.0). It compares only the branch's own non-merge commits since the named phase: a change brought
  in by an inward `Merge branch 'main' into task/…` commit is excluded (until v1.0 the reviewer runs
  `git log --first-parent --no-merges --format=%h <phase-commit>..HEAD -- <its test files>`, empty).
- Frontmatter gates — `frontmatter.required(fields: [title, scope])`: each element the phase created, or the phase's scope
  element when it adds none, has its type's `template.frontmatter.required` fields and the fields listed here. An element exempt
  from a field is named only in its type's `template.frontmatter.exempt` (`spec-001`), never in the check (`bug-296`).
- Element-state gates — `tech-spec.approved`, `"all releases where release-line={release-line.version} are status: released"`.

**Every check resolves through a declared binding, and an unbound check fails closed** (`dl-090` Q2
(c)). A bound check's exit status means (`dl-090` Q4, REQ-INT-04):

| exit | meaning for a **check**                                                                     |
|------|---------------------------------------------------------------------------------------------|
| `0`  | the gate passes                                                                             |
| `1`  | the gate fails and routes to the phase's `fallback`                                         |
| `2`  | binding misconfiguration: the phase is blocked, and the gate does **not** count as failed   |
| any other status, a signal, or a timeout | an error                                        |

For an **action**, any non-zero status marks the step `failed` (REQ-INT-06). A check's binding may
declare a severity, `warn` or `reject` (default `reject`), for staged gates such as
`e2e-smoke.yaml`'s `gate.checks.post` (`dl-023`). **A check can never be bound to `agent execute`**: a
check an agent asserts about its own work is not a gate (`dl-090` Q6). An `awaits.evidence` is a check
and follows the same rules.

#### Worked example (grounded in `release-line-cycle.yaml`)

```yaml
name: release-line-cycle
kind: sub
version: 1.0
element: release-line
phases:
  - name: approve
    role: tech-lead
    actions:
      - memory.approve                       # release-line: planning -> active
    approval: { by_role: approver }
    fallback: { step: approve }
  - name: delivery
    include: release-cycle
    iterate_over: release
    where: { release-line: "{release-line.version}", status: [draft, planning, in-development] }
  - name: plan-next-release-line
    role: product-owner
    actions:
      - element.set_state(done)
      - 'memory.add(type: release-line)'
      - memory.submit
    produces:
      - { type: release-line, path: "docs/04_memory/planning/{release-line.id}.md" }   # D3 form
    checks:
      pre: ["all releases where release-line={release-line.version} are status: released"]
      post: ["frontmatter.required(fields: [title, version])"]
```

(The file on disk also runs `align-agent-docs` before `plan-next-release-line` (`dl-025`) and writes
the last `produces` entry in the D3 form above since `task-199`; until then it was the string
`"docs/04_memory/planning/{id}.md"`, which D3 read as the iterated release-line's own file. Inside a
`{ type: release-line, … }` entry, `{release-line.id}` names the created element.)

And the review gate with state-resetting fallback (grounded in `dev-loop.yaml`):

```yaml
  - name: review
    role: reviewer
    distinct_from: [red, green, refactor]
    actions:
      - tests.bdd.run
      - memory.submit                        # task: in-progress -> in-review
      - 'bug.sync_state(for_each: task.bug)'
      - memory.approve                       # task: in-review -> approved, the record of the approver gate below (dev-loop.yaml 2.7)
    checks:
      pre: ["tests.bdd.passing"]
    approval: { by_role: approver }
    fallback: { step: red, set_state: in-progress }   # reject -> back to `red`, task -> in-progress
```

A `fallback` carries no `actions`, so a step the reject path needs is the first action of the
fallback step: `dev-loop`'s `red` begins with `bug.sync_state(for_each: task.bug)`, which moves each
linked bug `in-review → in-progress` after a reject and is a no-op on a first pass (`dl-061` A.1). The
review gate itself does not merge: `dl-035`'s pre-submit main-sync is `refactor`'s last action, so
`refactor`'s checks measure the merged tree (approver ruling 2026-10-09).

### Layer 3 — `Bindings` (`.wingfoil/workflows/bindings.yaml`)

Optional. Declares the command each project-bound token runs (`dl-090` Q1 (a)): a file of its own,
so a built-in workflow stays immutable (REQ-SEC-07) while each project binds its tokens, and one
binding serves every phase that uses the token. It also declares the named collections
`iterate_over: bindings:<name>` iterates (`dl-104` D2 (b)).

```yaml
# .wingfoil/workflows/bindings.yaml
version: 1.0
checks:
  tests.passing:           { run: [npm, test] }
  tests.coverage:          { run: [npm, run, coverage, --, --min, "{min}"], args: { min: "^[0-9]{1,3}$" } }
  docs.api.build:          { run: [npm, run, "docs:api"] }
  lint.clean:              { run: [npm, run, lint] }
  spec-review.passed:      { manual: true }   # a human confirms it (dl-172 (a)); no command asserts it
actions:
  tests.bdd.run:           { run: [npm, run, "test:bdd"] }
  approver.execute:        { manual: true }   # e.g. the 2FA `npm stage approve` no command can perform (dl-087)
collections:
  init-templates:          [ default, kanban ]   # iterate_over: bindings:init-templates
```

The commands above are illustrative. This repository's file (`task-199`, `dl-090` Action 3) binds
`dev-loop.yaml`'s `refactor.checks.post` — `docs.api.build` and `lint.clean`, which until then were
bound only in a YAML comment on that key (`npm run docs:api`, `npm run lint`) — and every
other token a command or a manual step can carry; the prose checks no command asserts stay unbound
(`W_WORKFLOW_UNBOUND_TOKEN`) until, from `patch-v0.3.1`, those a human confirms on purpose are bound
`manual: true` (`dl-172` (a), `dl-186` Q6). From v0.4 (`task-358`, `bug-469`) it leaves none unbound: a check a
command decides is bound `run` (`dev-loop`'s `retrospective.present` to `scripts/check-retrospective.cjs` with
`{element.path}`), and a check a command could decide but none does yet is bound `manual: true` in a group of its
own, "manual until a command", each entry naming the command owed, until a `run` binding replaces it.

| Field                  | Type                     | Required | Description |
|------------------------|--------------------------|----------|-------------|
| `version`              | number (positive)        | no       | Content revision (`dl-047`). |
| `format`               | integer (positive)       | no       | The file's format (`dl-149`, `dl-153` (A)); absent = `1`. See § "Format". |
| `checks`               | map<token, CheckBinding> | no       | One entry per check token name. |
| `actions`              | map<token, ActionBinding>| no       | One entry per action token name. |
| `collections`          | map<name, (scalar \| map)[]> | no   | Named lists for `iterate_over: bindings:<name>`; entry keys per § "Collections". |
| `CheckBinding.run`     | string[] (min 1)         | one of   | The argument vector; the first element is the program. Never passed to a shell (`dl-090` Q3 (a)). |
| `CheckBinding.manual`  | `true`                   | one of   | From `patch-v0.3.1` (`dl-172` (a)): the check is confirmed by a human, on purpose, not by a command. Exactly one of `run` / `manual`, as for actions. It raises no `W_WORKFLOW_UNBOUND_TOKEN`; `workflow next` reports it `manual`, `evaluated: false` (`spec-017` §6.1); from v1.0 the engine waits for the confirmation instead of failing closed. `severity` and `args` do not apply to it. |
| `CheckBinding.severity`| `warn` \| `reject`       | no       | Default `reject` (`dl-090` Q4). |
| `ActionBinding.run`    | string[] (min 1)         | one of   | As for checks. |
| `ActionBinding.manual` | `true`                   | one of   | The step has no command; the engine waits for a human to confirm it (`dl-090` Q2 (c)). Exactly one of `run` / `manual`. `args` does not apply to it. |
| `*.args`               | map<placeholder, pattern>| no       | A declared pattern per interpolated argument, where `spec-009`'s ID class is too narrow. |

A placeholder — `{<key>}` for a token's `key: value` argument, `{element.field}` or `{<type>.field}`
for the scope, and `{element.path}` or `{<type>.path}` for the repository-relative path of that scope
element's file (from v0.4, `bug-320`) — may stand only as a **whole** element of `run` (`E_BINDING_PARTIAL_INTERPOLATION`
otherwise). The path is the file the deduction read the element from, under its type's `memory.yaml` `path`;
`path` is no frontmatter field, and in a placeholder it always names the file. It belongs to a binding's `run`
only: in a `where` value, a `produces` pattern or an action argument the type's pattern is the path itself.
`{step.instance}` and `{step.key}` (from v0.4, `bug-296`) are the instance id and the full key of the step whose check runs, in a
check binding's `run` only; they win over a Memory type named `step`. `workflow next` fills them. A project binding may not
rebind a built-in token (`E_BINDING_BUILTIN_TOKEN`), and a check binding whose program is `wingfoil agent execute` is refused
(`E_BINDING_AGENT_CHECK`).

**Who may change a binding** (`dl-090` Q5 (c)): only through a task reviewed at `dev-loop`'s
`review` gate, never by an ordinary `docs(self)` commit; built-in bindings shipped with built-in
workflows are immutable (REQ-SEC-07). The check that no binding changed outside a task is `dl-103`'s
enforcement point.

### Format

`version` is a file's content revision (`dl-047`); `format` (`dl-149`) is the format the file is
written in. The manifest, the workflow files and `workflows/bindings.yaml` are three kinds with three
counters, `WORKFLOWS_YAML_FORMAT`, `WORKFLOW_FORMAT` and `BINDINGS_YAML_FORMAT` (all `1`; the third
by `dl-153` (A)), declared once in `src/validation/format.ts`.
The key is optional and an absent one reads as format `1`, so every file written before it loads
unchanged. A value that is not a positive integer is a structural error on `format` (`E_INVALID_WORKFLOWS_YAML_SCHEMA` on
the manifest, `E_VALIDATION` on the other two kinds).
A kind's format is bumped **only** on a backward-incompatible change of that kind: an additive,
optional field (such as `task-185`'s `mode`, `distinct_from` and `cadence`) does not bump it. A file
whose `format` is greater than the highest this build reads is reported **instead of** its structural
pass, as one `E_INVALID_FORMAT` error on that file at path `format`, message
`this file is written in format <N>; this WingFoil reads up to format <M>: upgrade WingFoil`; for the
manifest that one diagnostic is the whole array, for a workflow file it takes the place of the file's
structural diagnostics, and for `workflows/bindings.yaml` it takes the place of the file's structural
pass and leaves its tokens' bindings undecided (as a structurally invalid one does). `wingfoil init`
writes `format: <current>` in the manifest and in every workflow file it scaffolds; it scaffolds no
`workflows/bindings.yaml`.

### Diagnostics (load and validation)

This spec owns every diagnostic the workflow registry emits while it is loaded and validated — one
table, one order, one shape. `spec-017` references these codes and adds only the codes its
deduction raises (`spec-017` §2), in the same shape.

**Shape.** Every diagnostic is `{ code, severity, file, path, message }` — `severity` is `error` or
`warning`, `file` is the configuration file (relative to `.wingfoil/`), `path` locates the field
(e.g. `phases[3].include`). Commands carry them in one array named **`diagnostics`**
(`--format json|yaml`), and print warnings on stderr in console format (`dl-050`). An error makes the
operation fail with `VALIDATION` (exit `1`, `spec-005-cli-command-contract` §1): the first error, in
the order below, is the `reason`, and every diagnostic is in `details` (`dl-055`).
One exception, from `minor-v0.4`: a command that only reads reports `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE` in
`diagnostics` and answers, when it is the only error; a command that writes still fails (`bug-482`; the commands are
`spec-017` §2's).

**Order.** Diagnostics come out in one deterministic order (REQ-SYS-07): `workflows.yaml` first,
then each workflow file in manifest `include` order, then `bindings.yaml`; within a file,
workflow-level before phase-level, phases in declared order; for one field, the rows of the table
below in table order. The *core* rows run in a later stage, on a registry the loader has accepted
(below), so they follow **every** loader diagnostic, in the same order among themselves: file by
file, workflow-level first, phases in declared order and, per phase, the rows in table order. The
same configuration yields the same list, in the same order, on every run.

**Where a cross-file diagnostic is reported.** `E_WORKFLOW_FILE_NOT_FOUND` is reported on
`workflows.yaml` at `include[<i>]`. `E_WORKFLOW_DUPLICATE_NAME` is reported on every file after the
first that declares the name; the first declaration is the one a phase `include` resolves to.
`E_WORKFLOW_INCLUDE_CYCLE` is reported at an `include` of a workflow W when the shortest include
path from its target back to W passes only through W and workflows listed after W in the manifest.
The message names that path. Every set of workflows that include one another in a cycle therefore
gets at least one diagnostic, at the member listed first, on each of its `include`s into the set.
Further cycles inside the set may be reported only after the reported ones are fixed. A file that
is not YAML is one `E_YAML_PARSE_ERROR` at its place in the order, with path `''`. A manifest that is
not YAML, or that fails its structural pass, is the whole array. An error's reason is
`<code> <path> (<file>): <message>`. A loader diagnostic is not decided when its inputs are
missing. While an included file is missing or has no string
`name`, a phase `include` may name that file's workflow, so `E_WORKFLOW_INCLUDE_UNRESOLVED` is not
reported. `E_NO_MAIN_WORKFLOW` is not reported in that case either, nor while a file fails its
structural pass. A structurally invalid file reports only its structural diagnostics, and checks
whose target it is are skipped. The error the user must fix first is therefore the one reported.

**Where each check runs.** *Loader* checks need only the workflow files and `bindings.yaml`, and run
in `loadWorkflowsYaml` (`src/core/loaders.ts`, the checks themselves in
`src/core/workflow-diagnostics.ts`) as caller-supplied semantic checks
(`spec-009-validation-strategy` §1), keeping the loader's pillar isolation (`src/core/loaders.ts:1-10`).
*Core* checks also need `memory.yaml` or `dna.yaml` (none of them reads `roles.yaml`) at `HEAD`, and
run in the workflow operations of `src/core` (`spec-017` §2): `src/core/workflow-core-checks.ts`,
called by `src/core/workflow-registry.ts`, which reads every input at one commit and runs them only
when the loader reported no error. A core check is not decided when its input is missing: without
`dna.yaml` no role, member or `dna:` collection is checked, without `memory.yaml` no type, event,
token, exit state or fallback, and without a type's template no token field. The first two skips are reported:
each missing file adds one `W_WORKFLOW_CHECKS_NOT_RUN` warning, ahead of the core rows, so an empty
`diagnostics` means the checks ran and found nothing (`bug-281`). Structural (Zod)
failures keep `spec-009`'s structural codes (the manifest's is `E_INVALID_WORKFLOWS_YAML_SCHEMA`, every other file's
`E_VALIDATION`), except the named `kind` refusal: a phase `launch` outside `interactive`, `headless` and `any`, like a
`mode` outside its three values, is one structural `E_VALIDATION` error at `phases[<i>].launch` (`dl-183` Q1 (a)).
An unknown key in `fallback`, `produces`, `approval`, `awaits` or an object `role` is one `E_VALIDATION` at that object's path, with
WingFoil's own message, which names the key and the accepted shape, so it does not depend on the zod release. The
five messages:

- `fallback`: `fallback takes only step and set_state (unknown key '<key>'): the reject path's actions go first in the
  fallback step's own actions`;
- `produces[<k>]`: `a produces entry must be a path or { type, path } with no other key`, then ` (unknown key '<key>')`
  when there is one;
- `approval`: `approval must be either { by_role } or { by_person } with no other key`, then the same suffix;
- `awaits`: `awaits takes only party and evidence (unknown key '<key>')`;
- `role`: `role must be a role name or { by_field, cases, default } with no other key`, then the same suffix. The message
  without the suffix is also the one for every other malformed `role`, except an empty `cases`: `role.cases must map at
  least one value to a role`. The first wins when both apply. Both are at `phases[<i>].role`.

| Code | Severity | Runs in | Rule | Source |
|---|---|---|---|---|
| `E_WORKFLOW_FILE_NOT_FOUND` | error | loader | a manifest `include` path resolves to no file | Layer 1 |
| `E_INVALID_FORMAT` | error | loader | the manifest's, a workflow file's or `workflows/bindings.yaml`'s `format` is greater than this build reads; path `format`, message `this file is written in format <N>; this WingFoil reads up to format <M>: upgrade WingFoil`; it replaces that file's structural pass | § "Format"; `dl-149` |
| `E_WORKFLOW_INVALID_KIND` | error | loader | `kind` outside `main`/`sub`; message `invalid workflow kind '<kind>' (allowed: main, sub)` | P4.1 sc. 3 |
| `E_WORKFLOW_NAME_INVALID` | error | loader | a workflow `name` outside `[a-z][a-z0-9-]*` | § "Names" |
| `E_WORKFLOW_DUPLICATE_NAME` | error | loader | two files declare one `name` | registry uniqueness |
| `E_WORKFLOW_KIND_CONFLICT` | error | loader | `kind` declared together with `startable` or `includable` | `dl-109` K1 (a) |
| `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE` | error | loader | both booleans absent or `false`, and no `kind` | `dl-109` K1 (a) |
| `E_NO_MAIN_WORKFLOW` | error | loader | a present manifest loads no startable workflow | Layer 1; `dl-109` Action 1 |
| `E_PHASE_NAME_INVALID` | error | loader | a phase `name` outside `[a-z][a-z0-9-]*` | § "Names"; `spec-016` run ids |
| `E_PHASE_NAME_RESERVED` | error | loader | a phase named `adhoc` | § "Names"; `spec-016` |
| `E_PHASE_DUPLICATE_NAME` | error | loader | a phase name repeats within one workflow | Layer 2 `name` |
| `E_WORKFLOW_INCLUDE_UNRESOLVED` | error | loader | a phase `include` names no loaded workflow (including a value written as a file path). The message reads `include '<value>' names no loaded workflow`, then ` (a phase include is a workflow name, not a file path)` for a path-shaped value, then `: write 'include: <name>'` when a declared workflow is the value's basename (without `.yaml`/`.yml`) or within Levenshtein distance 2 of it (an exact basename first, a tie to code-unit order), then `; see 'Upgrading from 0.2.x' in the WingFoil user guide (docs/user-guide.md in the repository)` for a path-shaped value | `bug-145`, `bug-144` |
| `E_WORKFLOW_NOT_INCLUDABLE` | error | loader | a phase `include` names a workflow that is not includable | `dl-109` K3 |
| `E_WORKFLOW_ELEMENT_MISMATCH` | error | loader | an included workflow declares `element: T` and the including phase neither iterates over `T` nor runs in a workflow bound to `T`; or it declares an element and is iterated over a `dna:` / `bindings:` collection; or it is iterated over an `element:` collection and `T` is not the including workflow's element (message `workflow '<w>' declares element '<T>', but collection '<ref>' is read from workflow '<including>''s element '<E>'`) | Layer 2 `element`; § "Collections" |
| `E_WORKFLOW_INCLUDE_CYCLE` | error | loader | the include graph has a cycle; message `include cycle: <w1> -> … -> <w1>` | P4.16 |
| `E_PHASE_FALLBACK_STEP_UNKNOWN` | error | loader | `fallback.step` names no phase of the same workflow; message `fallback step '<step>' not found in workflow` | P4.15 sc. 3 |
| `E_PHASE_DISTINCT_FROM_UNKNOWN` | error | loader | a `distinct_from` entry names no phase of the same workflow; path `phases[<i>].distinct_from[<k>]`, message `distinct_from phase '<entry>' not found in workflow` | `dl-134` §4 |
| `E_PHASE_DISTINCT_FROM_SELF` | error | loader | a phase names itself in `distinct_from`; path `phases[<i>].distinct_from[<k>]`, message `phase '<name>' names itself in distinct_from` | `dl-134` §4 |
| `E_PHASE_MODE_NOT_INDEPENDENT` | error | loader | a phase whose `role` is `reviewer`, `qa` or `tester` declares `mode` other than `fresh`; path `phases[<i>].mode`, message `phase '<name>' has role '<role>' and must run fresh (mode '<mode>' is not allowed)`; for a role selection, when any role it names is one of the three, with the first such role | `dl-135` point 3 |
| `E_PHASE_EXECUTOR_WITHOUT_ROLE` | error | loader | a phase without `role` (a role selection is one) declares `mode`, `distinct_from` or `launch`, on the raw declaration (an absent `mode` or `launch` is not declared); one per field, in that order, path `phases[<i>].mode` / `phases[<i>].distinct_from` / `phases[<i>].launch`, message `phase '<name>' declares <field> but has no role (it has no executor)` | open question 4, settled; `launch` from v0.4 (`dl-183`) |
| `E_PHASE_PRODUCES_NOT_A_PATH` | error | loader | a `produces` path is not a path pattern | `dl-104` D3 |
| `E_PHASE_PRODUCES_OWNER_NOT_CREATED` | error | loader | a `{ type: T, path }` entry in a phase that does not `memory.add(type: T)` | `dl-104` D3 |
| `E_PHASE_SELECTION_UNTYPED` | error | loader | `where` without `iterate_over` and without a `type` key, or with an empty `type` list (path `phases[<i>].where.type`) | § "Selections"; `dl-016` |
| `E_PHASE_SCOPE_ONLY_UNSELECTED` | error | loader | `scope_only` on a phase with no selection: path `phases[<i>].scope_only`, message `scope_only needs a selection (where without iterate_over)`; or a type not in `where.type`, or a status not in `where.status`: path `phases[<i>].scope_only.<type>`, one per type or status in declared order (an unselected type is reported once, its statuses not checked), message `scope_only names type '<type>', which the selection does not select` or `scope_only names status '<status>', which the selection does not select` | § "Selections"; `dl-160` |
| `E_PHASE_WHERE_TYPE_MISMATCH` | error | loader | under a Memory `iterate_over: T` (a collection `iterate_over` is not checked, and a value carrying a `{…}` token is not decided), a `where.type` value other than `T`: path `phases[<i>].where.type`, or `phases[<i>].where.type[<k>]` in a list, one per value, message `where.type '<value>' is not the iterated type '<T>'`; or an empty `type` list: path `phases[<i>].where.type`, message `where.type is an empty list: it matches no <T>` | `bug-293` |
| `E_BINDING_PARTIAL_INTERPOLATION` | error | loader | a placeholder that is not a whole `run` element | `dl-090` Q3 |
| `E_BINDING_BUILTIN_TOKEN` | error | loader | a project binding for a built-in token | `dl-090` Q5 |
| `E_BINDING_AGENT_CHECK` | error | loader | a check bound to `wingfoil agent execute` | `dl-090` Q6 |
| `E_BINDING_COLLECTION_KEY` | error | loader | a `bindings.yaml` collection entry with no key (a map with neither `id` nor `name`), a key outside the ID characters, or a key an earlier entry of the same collection already uses; path `collections.<name>[<i>]` | § "Collections"; approver ruling 2026-10-05 |
| `E_PHASE_ROLE_UNKNOWN` | error | core | `role` or `approval.by_role` is not a `dna.yaml` `team.roles` name; message `unknown role '<role>' (not defined in dna.yaml)`; a role selection is checked entry by entry, one diagnostic per entry that names an unknown role, path `phases[<i>].role.cases.<value>` or `phases[<i>].role.default` | P3.2, P4.14 |
| `E_APPROVAL_ROUTING_CANNOT_DECIDE` | error | core | `approval.by_role` names a role other than `approver` on a phase that holds no element at a gate (`spec-017` §5.1): its approval can only be a `workflow finalize` record, which needs the `approver` role, so the routed role may not even reject. A phase that only `include:`s a workflow holds none of its own. Judged on the phase's exit state (`spec-017` §4.4) on every include path the phase is checked on: reported once, when on each of them the exit state is determined and no gate is held; a phase with `W_PHASE_EXIT_STATE_UNDETERMINED` on any path is not judged. Path `phases[<i>].approval.by_role`, message `phase '<w>.<p>' routes its approval to role '<R>', which may only reject, but the phase holds no element at a gate: only an approver may record it (dl-221)`. From `minor-v0.4` | `dl-221`; P4.14 |
| `E_PHASE_APPROVER_UNKNOWN` | error | core | `approval.by_person` names no `team.members[]` `name` or `email` | P4.14 sc. 2 |
| `E_WORKFLOW_ELEMENT_TYPE_UNKNOWN` | error | core | `element`, a Memory `iterate_over`, a `memory.add(type: T)`, a `produces` owner type, the `T` of a typed `<T>.set_state(s)` or `<T>.sync_state` action (`element.set_state` / `element.sync_state` name the bound element, not a type), or a value of a selection's `where.type` (§ "Selections"; a value carrying a `{…}` token is not decided) is not a `memory.yaml` type; path `element`, `phases[<i>].iterate_over`, `phases[<i>].where.type` (`phases[<i>].where.type[<k>]` for a list), `phases[<i>].actions[<a>]` or `phases[<i>].produces[<k>].type`, visited in that order within a phase; message `unknown memory type '<T>' (not defined in memory.yaml)` | P1.13; `bug-282` |
| `E_WORKFLOW_COLLECTION_UNRESOLVED` | error | core | a collection `iterate_over` names no list in `dna.yaml` / `bindings.yaml`, or a `dna.yaml` list it names has an entry with no key, two entries sharing a key, or a key outside the ID characters (a `bindings.yaml` collection's keys are `E_BINDING_COLLECTION_KEY`'s); or an `element:<field>` names no field (`collection '<ref>' names no frontmatter field (expected [a-z][a-z0-9_-]*)`) or sits in a workflow that declares no `element` (`collection '<ref>' reads a field of the bound element, but workflow '<w>' declares no element`) | `dl-104` D2 (b); `task-230` |
| `E_PHASE_STATE_IN_COLLECTION` | error | core | a phase of a workflow included, directly or through other plain includes, by a workflow iterated over `element:<field>` has an action that moves its bound element (`spec-017` §4.3 `state`, §4.6); `file` and `path` are that phase's; message `phase '<w>.<p>' moves its bound <type>, but it runs inside the iteration over '<ref>' of '<w2>.<p2>', whose steps run on the entry: its state evidence could never be satisfied` | `bug-347`; `task-390` |
| `E_PHASE_CADENCE_EVENT_UNKNOWN` | error | core | a `cadence: { recurring: { on } }` event splits into no `<memory-type>-<state>` whose type `memory.yaml` registers and whose state an element of that type can enter (a `sequence` state, a reject or return target, or `deprecated`); path `phases[<i>].cadence.recurring.on`, message `cadence event '<on>' names no memory.yaml type and state (<memory-type>-<state>)` | open question 3, settled |
| `W_WORKFLOW_UNBOUND_TOKEN` | warning | loader | an action or check token has neither a built-in nor a `bindings.yaml` binding (a `manual: true` binding is a binding, for checks from `patch-v0.3.1`) | `dl-090` Q2 (c); open question 1, settled |
| `W_BINDING_KEY_UNUSED` | warning | loader | a `checks` or `actions` key of `workflows/bindings.yaml` equals the `tokenName` of no token of its own section in a loaded workflow (the check tokens are `checks.pre`, `checks.post` and `awaits.evidence`; a workflow neither startable nor includable counts as loaded); path `checks.<key>` or `actions.<key>`, after the entry's error rows, message `<check\|action> binding '<key>' names no <check\|action> token of a loaded workflow`. Not decided while an included file is missing, is not YAML or fails its structural pass; a built-in token's key is left to `E_BINDING_BUILTIN_TOKEN`, and `collections` are not checked | `bug-436` |
| `W_PHASE_PRODUCES_OWNER_IMPLICIT` | warning | loader | a string `produces` entry with an `{id}` or `{<field>}` token in a phase that `memory.add`s (not a self-creating workflow's creating phase) | `dl-104` D3 |
| `W_PHASE_ACTION_UNTARGETED` | warning | loader | an untyped Memory action (`memory.submit\|approve\|reject\|deprecate`, `element.*`) with no element to act on: the workflow binds none, no `memory.add` precedes it in the phase, and the phase has no selection | `spec-017` §4.2 |
| `W_PHASE_TOKEN_OUT_OF_SCOPE` | warning | core | a `{<type>.<field>}` token in `where`, `produces` or an action argument whose `<type>` is no enclosing scope's element type on some include path from a startable workflow (in an action argument, nor a type the phase's selection selects, § "Selections"), or whose `<field>` the type's template does not declare (a self-creating workflow's `{id}` before its element exists is not reported) | `spec-017` §4.1 |
| `W_PHASE_EXIT_STATE_UNDETERMINED` | warning | core | the phase's state-changing actions cannot be applied along the element's machine from the state the previous phase leaves (`spec-017` §4.4) | `spec-001` |
| `W_PHASE_SELECTION_NEVER_EMPTIES` | warning | core | an entry of the phase's selection that `scope_only` does not name and the phase's actions cannot move out of the filter, or to a status `scope_only` names (`spec-017` §4.3); path `phases[<i>].where`, one per entry in `where.type` then `where.status` order, message `selection of phase '<w>.<p>' cannot move <type> out of its filter from status '<s>' and does not declare it scope_only` | § "Selections"; `dl-160` |
| `W_PHASE_SELECTION_CAPTURES_VERB` | warning | core | an untyped state action (`memory.submit\|approve\|reject\|deprecate`, `element.set_state`) that acts on the phase's selection, can move no entry of it, and would move the bound element from the state the phase starts it in (`spec-017` §4.3); path `phases[<i>].actions[<a>]`, message `selection of phase '<w>.<p>' captures '<verb>', which acts on none of its entries and would move the bound <type> from '<state>'`, `<verb>` the action as written | `bug-349` |
| `W_PHASE_FALLBACK_STATE_MISMATCH` | warning | core | `fallback.set_state` differs from `memory.yaml`'s reject target for the gate state the phase holds its element in | P4.15; `spec-001` |
| `W_PHASE_FALLBACK_NOT_REENTRANT` | warning | core | `fallback.step` names an earlier phase, but the reject target of the phase's gate lies forward in the `sequence`, so a reject completes the phase instead of re-entering it (`spec-017` §4.8) | P4.15 |
| `W_WORKFLOW_AGENT_ROLE_UNEXECUTED` | warning | core | a phase whose `role` is a `team.roles` name and whose `actions` hold a token the built-in binding runs as `wingfoil agent execute` (an `agent.<x>` token, § "Action expressions"), when no `team.agents` entry that declares an `adapter` lists that role in `executes_as` — so always for a human-only role (`spec-002` § "Role binding"), and for every role when `team.agents` is absent; one per phase, at its first such action, path `phases[<i>].actions[<a>]`, message `phase '<name>' declares <token> under role '<role>', but no team.agents entry with an adapter executes as '<role>'`. For a role selection, one per role it names that meets the condition, a role named twice once. A phase without `role`, or whose `role` is unknown (`E_PHASE_ROLE_UNKNOWN`), is not checked; without `dna.yaml` it is one of the role checks `W_WORKFLOW_CHECKS_NOT_RUN` names | `dl-202` item 2 |
| `W_WORKFLOW_CHECKS_NOT_RUN` | warning | core | `dna.yaml` or `memory.yaml` is absent at the baseline, so the core checks that read it did not run; one per missing file, `dna.yaml` first, before every other core row; `file` the missing file (`dna.yaml` / `memory.yaml`), path empty, message `<file> is absent: the <checks> checks were not run` (`dna.yaml`: role, approver and dna: collection; `memory.yaml`: type, cadence event, token, exit state and fallback). None for a registry with no workflow | `bug-281` |

**Unbound tokens in v0.3 are warnings** (open question 1, settled at this revision). `dl-090` Q2 (c)
makes an unbound check fail closed and requires every action to be bound or `manual`; before any
engine runs a binding, `workflow list` reports each unbound token as `W_WORKFLOW_UNBOUND_TOKEN` in
`diagnostics` and exits `0`. It becomes an error when P4.10/P4.12 ship in v1.0 and the engine would
otherwise fail closed at run time. A check that is manual on purpose is declared `manual: true` (`dl-172` (a)), so
the warning keeps naming only the checks not bound yet. A project may also declare `manual: true` for a check a
command could decide but none does yet, while a person applies it by hand: the loader does not tell the two apart,
so the project's file keeps them in separate groups, and from v1.0 both wait for a confirmation.

**Measured on this repository** at `997e8998` (branch `design/release_planning_v0.3`), applying the
table to the committed files (`git show 997e8998:.wingfoil/<path>`; `npm run -s wingfoil -- workflow
list --format json` with the pinned build 0.2.2 loads the same 23 workflows and 85 phases, exit `0`):
one error, `E_PHASE_PRODUCES_NOT_A_PATH` on `retrospective.explore`
(`.wingfoil/workflows/custom/retrospective.yaml:23`); and 103 warnings — 90
`W_WORKFLOW_UNBOUND_TOKEN` (17 action occurrences over 10 distinct token names, 73 check entries; no
`bindings.yaml` exists), 9 `W_PHASE_PRODUCES_OWNER_IMPLICIT`, 2 `W_PHASE_TOKEN_OUT_OF_SCOPE`
(`release-planning.yaml:118,120`: `{dl.id}` names no Memory type, and no enclosing scope is a `bug` for
`{bug.id}`),
one `W_PHASE_ACTION_UNTARGETED` (`end-of-life.deprecate`) and one `W_PHASE_FALLBACK_NOT_REENTRANT`
(`bug-ingest.triage`). The per-phase list and its consequence for deduction are `spec-017` §12. The
error is removed by the workflow-alignment task (Consequences), which `dl-104` Action 2 requires "in
the same change".

**Re-measured after the alignment** (`task-199`, through `loadWorkflowRegistryAtHead`, pinned by
`test/core/workflow-repository-conformance.test.ts`): 24 workflows, 87 phases, **zero errors** and 61
warnings, every one a `W_WORKFLOW_UNBOUND_TOKEN` on a **check** — the prose checks no command asserts
yet (`frontmatter.required: […]` × 17, `spec-review.passed` × 4, the specification-phase quality
criteria, the release-state queries, …). Every action token resolves: built in, or bound in the first
`workflows/bindings.yaml`, to a command or as `manual`. The nine implicit owners, the two out-of-scope
tokens (`build-backlog`'s third and fifth actions at `4fd77678`), the untargeted action and the non-reentrant
fallback are gone.

### What v0.3 does with these fields

v0.3 ships the workflow commands, state deduction, approval routing, fallback,
`include`/`iterate_over` and the phase record (P4.2–P4.9, P4.13–P4.16; `workflow finalize`, ruling
R11) and `agent execute` (P5.3.1); it does **not** execute steps (P4.10) or evaluate checks (P4.12),
which are v1.0 (plan R3). So in v0.3 the loader validates all three layers, `workflow show` /
`workflow next` display each token with its binding, an `awaits` phase is completed by a phase record
(its `evidence` check is not evaluated), and the v1.0 engine is what runs a binding, reads its exit
status, evaluates `awaits`, and enforces `distinct_from` and `tests.unchanged`. The command contracts
are `spec-017` (workflow commands and state deduction) and `spec-016` (agent execution).

### Open questions carried by this amendment (settle at sign-off)

Settled at this revision: **1** (unbound tokens are warnings in v0.3, in `diagnostics` — § "Diagnostics")
and **2** (which verb a `set_state` emits — the rule under the verb table), both taking the
recommendation the review endorsed. **3**, **4** and **5** were settled by their recommendations when
this spec was approved at gate 5, and are implemented as stated (see the 2026-10-05 revision under
Process Notes).

3. **The event names of `cadence: { recurring: { on } }`.** `dl-105` R1 chose event names but listed
   none as a closed set. *Recommendation:* `<memory-type>-<state>` (e.g. `release-released`), checked
   against `memory.yaml` so an event that can never fire is a validation error.
4. **`mode` / `distinct_from` on a phase that executes nothing.** An `include:` phase has no executor.
   *Recommendation:* declaring either field on a phase without `role` is a validation error
   (`E_PHASE_EXECUTOR_WITHOUT_ROLE`, loader), checked on the raw declaration — the `fresh` default
   must not make an absent `mode` look declared. (The related rule that `fresh` is mandatory on
   `reviewer`/`qa` phases is not open: it is `dl-135` point 3, `E_PHASE_MODE_NOT_INDEPENDENT`.)
5. **More than one non-fresh mode per phase.** `dl-135` gives `mode` one value. *Recommendation:* one
   value in v0.3; revisit when `--resume` / `--ref` ship in v0.4.
6. **Positional token arguments** — *settled by its recommendation and carried out by `task-199`:*
   every token argument on disk is a `key: value` pair, and `git.create_branch(task: "{task.id}")`
   leaves the `task/` prefix to `git-conventions` §1 and its binding `manual` (no argv element may
   wrap a placeholder). The question as asked: Tokens on disk also took unnamed arguments
   (`git.create_branch("task/{task.id}")`, `dev-loop.yaml:35`), which a `{<key>}` placeholder cannot
   name, and that one is also a partial interpolation (a `task/` prefix around a placeholder), which
   `E_BINDING_PARTIAL_INTERPOLATION` forbids in a binding. *Recommendation:* rewrite them to the
   `key: value` form spec-003 already prescribes, and move the `task/` prefix out of the value — into
   the binding (`run: [git, switch, -c, …]` with a declared `args` pattern such as `^task/…$`) or into
   a token argument of its own — in the v0.3 task that aligns `workflows/custom/` with the workflow
   commands, rather than adding `{0}`-style positional placeholders.

## Consequences

- The workflow engine, `wingfoil workflow list/start/next/status/show/finalize` (P4.2–P4.7, ruling
  R11), and the `wingfoil://workflows` MCP resource family all consume these schemas; changing a field
  name here is a breaking change that requires updating every workflow file under `workflows/**` in
  the same change.
- Every existing workflow file must validate against Layer 2 as-is, except where a ratified decision
  makes a file on disk invalid: `dl-104` D3 does so for `retrospective.explore`'s prose `produces`
  (the one error measured above), and `dl-104` Action 2 requires the file to change in the same
  change as the validation. Every other 2026-09-30 field is optional with a default, and `kind` stays
  an alias, so every other file validates unchanged.
- Layer 2 fixes the vocabulary for future authors: phase composition (`include`/`iterate_over`/`where`,
  collections, selections), evidence (`produces` ownership, `awaits`, the phase record), gates
  (`checks`/`approval`), routing (`fallback`), executor independence (`mode`/`distinct_from`) and
  cadence are now named once, not re-invented per file.
- The action/check expressions stay **string families**, not a closed grammar, but no token is
  meaningless any more: each resolves through a built-in or a Layer-3 binding (`dl-090`). Adding a
  family is a documentation change here plus a binding; the **Memory verbs** those actions emit are a
  closed list (`dl-079`), so a new verb is a change to this spec and to `spec-008` §2 together.
- **Changes other documents must receive**, each carried to a task at build-backlog:
  - `dl-079`'s declared list gains `assign` (`element.set_release`), or the token is rebound to a
    listed verb — the `dl-079` task decides which, and `spec-008` §2 follows. *Done:* `assign`
    joins the list (approver ruling 2026-10-01, `task-126`).
  - `spec-004` §4.3: the sentence giving the `[{from} → {to}]` bracket "to the approver-gated verbs
    only" is amended with `dl-079` (A) (bracketed `start`, `finalize`, `sync`, `amend`, `park`).
  - REQ-STATE-07's fit criterion counts collection entries as well as elements (`dl-104` Action 1,
    D2 (b)).
  - *Done (`task-199`):* `.wingfoil/workflows/custom/` is aligned with the commands and with `dl-104`
    Action 2, in one task: `retrospective.explore`'s `produces` becomes a path; the nine implicit-owner `produces`
    entries take the `{ type, path }` form; `end-of-life.deprecate` gains a selection;
    `release-planning.build-backlog`'s `{dl.id}`/`{bug.id}` arguments are rewritten against a
    selection; `git.create_branch` loses its partial interpolation (open question 6); the approval-only
    phases `dl-104` names gain the Memory action they stand for where one exists
    (`retrospective.approve` is `wf(decision-log): approve retro-{version}`; `wf(retrospective)` from `task-406`, `spec-021`); the `dl-079` verbs, the
    `dl-090` tokens and `agent.*` actions bound to `agent execute` are applied throughout.

## Process Notes

Grounded in the actual repo files: `.wingfoil/workflows.yaml` (at the time the manifest key was
`includes:`, plural — the rename target; renamed since, `.wingfoil/workflows.yaml:14`),
`workflows/custom/release-line-cycle.yaml` and `workflows/custom/dev-loop.yaml` (every Layer-2 field —
`include`, `iterate_over`, `where`, `produces`, `checks.pre/post`, `approval.by_role`,
`fallback.step/set_state`, and the `actions`/checks expression families — is drawn from these), plus
P4.1/P4.16 in `docs/01_vision/06_features.md`.

**Revision (2026-09-29) — Layer 1's resolution root, per
`task-111-configuration-moves-to-the-repository-root` (`bug-075`).** Layer 1 said the manifest
resolves "under the project (or `docs/self/`) root"; the `docs/self/` alternative was this
repository's nested dogfooding root, which that task moved to the repository root. Edited in place without a supersede or a state change (the `spec-001` precedent `dl-041` cites); pending the approver's sign-off at that task's review.

**Revision (2026-09-30) — v0.3 workflow-schema amendments, at `release-planning-rel-v0.3-plan`
step 5 (identify-specs), reviewed together with `spec-017` (ruling R14).** Every change below comes
from a decision-log ratified `ready`, from an approver ruling recorded in that plan (R11–R14), or
from a BDD scenario in `minor-v0.3`'s `features:`; no rule of the approved text is removed except
where a listed decision changes it.

- **Phase evidence, the phase record, `produces` ownership, collections, `awaits`, no `entry:`** —
  `dl-104` D1 (c), D2 (b), D3, D4, D5 (b) ("(c) for evidence, (b) for iteration scope, and the
  remaining points adopted as stated", approve `61fbf427`), folded in now by ruling R14. The record
  gains `WingFoil-Instance`, `WingFoil-Element` / `WingFoil-Item` next to D1 (b)'s `WingFoil-Phase`; in v0.3 it is written by
  `workflow finalize` (ruling R11).
- **Selections** (`where` without `iterate_over`) named, with a mandatory `type` key — `dl-016` §1 and
  its Action (5) (the sweeps it added to `release-planning`).
- **`approval: { by_person }`**, exactly one of `by_role` / `by_person` — BDD
  `P4.14-approval-routing.feature` sc. 2 (P4.14 is in `minor-v0.3` `features:`).
- **An absent manifest is an empty registry** — BDD `P4.6-workflow-list.feature` sc. 4.
- **Name classes** for workflows and phases, `adhoc` reserved — needed by `spec-016`'s run ids.
- **`fresh` mandatory for reviewer/qa phases** — `dl-135` point 3; and `mode` restated as the modes a
  phase *allows*, the mode that runs being `fresh` unless requested (`dl-135` point 4).
- **One diagnostics table** with a "runs in" column, one order and one `diagnostics` array, shared
  with `spec-017`; **built-in bindings** listed with binding kind and verb; the `set_state` verb rule
  (open questions 1 and 2 settled).
- **Per-phase `mode`** (`fresh` | `resume` | `reference`, default `fresh`; `resume`/`reference`
  effective from v0.4) — `dl-135` point 3 and Action 4 (Q1 (a), Q2 (c), Q3 (a), approve `7632947b`).
- **Per-phase `distinct_from`**, with its two validation rules (same-workflow names, no
  self-reference); enforcement is P4.12, v1.0 — `dl-134` §4 option (c), Actions 3 and 6
  (approve `e6a27440`).
- **Workflow `startable` / `includable`**, `kind` kept as an alias, Layer 1's "at least one `kind:
  main`" widened to "at least one startable", `include:` of a non-includable workflow refused —
  `dl-109` K1 (a), K2 (a)→(b), K3 (approve `960b6f08`).
- **Phase `include:` resolves by name** and an unresolved one is an error; the manifest/phase
  `include` distinction is stated — `bug-145`, `bug-144`. The table already typed the phase field as
  "a workflow `name`"; what is new is the check and the explicit contrast with Layer 1.
- **Per-phase `cadence`** (`once` | recurring on a cron string or an event), evidence and overdue
  semantics — `dl-105` R1 (a)+(c), R2 (c), R3 (a), R4 (approve `cf764f45`).
- **Layer 3 bindings file**, argv-only interpolation, fail-closed checks, `manual` actions, the check
  exit-code table and severity, the change-control rule, and `agent.*` → `agent execute` never
  satisfying a check — `dl-090` Q1 (a), Q2 (c), Q3 (a), Q4, Q5 (c), Q6 (a)+(b) (approve `201088db`).
  The REQ-SEC requirement for token arguments and the REQ-INT-04 clause for check exit codes
  (`dl-090` Action 2) belong to the SARD, not to this spec.
- **The closed list of Memory verbs an action emits**, including `start`, `finalize`, `sync`, and
  `amend` (`dl-108`) / `park` (`dl-110`) as CLI-only verbs — `dl-079` (A) (approve `3262ad92`). The
  subject grammar stays `spec-008` §2's.
- **`role` is the only path from a directive to a phase** — `dl-066` option 1 (approve `d1ad0a8b`).
  No schema field changes; the `role` row states it.
- **`superseded` is not a workflow action's target** — `dl-065` Q1.1 (approve `b9cc84c4`) chose a
  `supersedes:` engine trigger fired on the superseding element's `approve`; the trigger itself is
  `spec-001` / `spec-010`'s, so this spec records only that no workflow token reaches it.
- **Check family `tests.unchanged(since: <phase>)`** — `dl-134` §2 (Q2 (a)).
- **Editorial:** the `includes` → `include` rename is recorded as done; the `optional` row and the
  cadence release boundary state what v0.3 does; the `git.create_branch` example quotes the file.

Tech-specs carry no `version:` field, so there is nothing to bump; the amendment is recorded by this
dated note (`dl-047-tech-specs-carry-no-version-field`, option 1, approve `8e7e1e44`). Edited in place
without a supersede or a state change; `status` stays `approved`, pending the approver's sign-off at
identify-specs (`dl-022` spec-review gate), where open questions 3–6 above are settled.

Confirming dl-022 pass (2026-09-30): N4 applied.

**Revision (2026-09-30) — `element.set_release` emits `amend`, per ruling R20 (backlog question
Q6), carried out by `task-126-declare-closed-wf-operation-grammar-bracket-set-state`.** The table
left the token on `assign`, a verb outside `dl-079` (A)'s list, and its Consequences sent the choice
to the `dl-079` task. The approver ruled at `release-planning` that the token is rebound to a listed
verb. `task-126` chose `amend`, and `spec-008` §2 gives the reasons. Three cells change: the token's
row, the `amend` row's emitter, and the Consequences item, which is marked done. No schema field
changes. The choice awaits the approver's confirmation at `task-126`'s review. Edited in place without a
supersede or a state change (`dl-047`: no `version:` field).

**Revision (2026-10-01) — `element.set_release` emits `assign`, per the approver's ruling of
2026-10-01 (reversing `release-planning`'s R20/Q6 on this point), carried out by `task-126` at its
review.** This supersedes the 2026-09-30 revision above. `amend` is approver-gated and amendable only
per type (`dl-108`/`task-127`), while `build-backlog` stamps `release` on `adr` elements too, as
`product-owner` and with no approval. `assign` is therefore the eleventh listed verb. It writes only
`release`, on any type, never `status`, with no `Approver:` and no bracket. The `amend` row returns
to `dl-108`'s emitter alone. `assign` leaves the list of undeclared practised verbs. The
Consequences item names the outcome. No schema field changes. Edited in place without a supersede
or a state change (`dl-047`).

**Revision (2026-10-01) — loader diagnostics implemented, carried out by
`task-136-validate-workflows-startable-includable-resolve-phase-include-name`.** Two line
citations into `src/core/loaders.ts` (`:224` for `E_NO_MAIN_WORKFLOW`, `:196-233` for the loader)
stopped resolving when that task rewrote the loader. They now name the files. A paragraph under
§ "Diagnostics", "Where a cross-file diagnostic is reported", states what the table left open:
the file and path of `E_WORKFLOW_FILE_NOT_FOUND`, `E_WORKFLOW_DUPLICATE_NAME` and
`E_WORKFLOW_INCLUDE_CYCLE`, and which diagnostics are not reported when a file is missing or
structurally invalid. It also states that a YAML parse failure joins the array as
`E_YAML_PARSE_ERROR`, and that the reason of an error is `<code> <path> (<file>): <message>`. Every
implementation then produces the same array and the same reason. No code, severity or diagnostic
message changes. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-02) — the frontmatter gate's exemption form, carried out by
`task-148-correct-stale-workflow-comments-workflow-md-diagrams-kind` (`bug-175`).** `memory.yaml`
requires `kind` on every release, and declares the releases added before `dl-092` (`minor-v0.1` …
`minor-v1.0`) immutable and without `kind:`. The approver ruled on 2026-09-30
(`release-planning-rel-v0.3-plan` R20) that those minors are exempt in the check and gain no field.
§ "Check expressions" now lists the form that states it, `frontmatter.required: [<fields>] except
<field> for [<id>, …]`, which `release-planning.yaml` 1.5 uses on `define-scope` and
`initial-design.yaml` 1.1 on `seed-releases`. No schema field
changes: a check is still a free string. Edited in place without a supersede or a state change
(`dl-047`).

**Revision (2026-10-05) — the executor attributes and `cadence` implemented, carried out by
`task-185-accept-validate-executor-attributes-mode-distinct-phase-cadence`.** Open questions 3–5 were
settled by their recommendations at gate 5; this revision writes them where the rest of the spec
reads them. § "Diagnostics" gains the row of open question 4, `E_PHASE_EXECUTOR_WITHOUT_ROLE`
(loader), after `E_PHASE_MODE_NOT_INDEPENDENT`, and the four executor rows name their path and
message, as the `fallback.step` row already did. § "Recurring phases" states the event shape of open
question 3 and that the existence of its type and state is a core check, and that a malformed
`cadence` is a structural failure, with the path and message of each refusal; the illustrative `Cadence` closes its outer object with
`.strict()`. Open question 5 needed no text: `mode` was already one value. No existing code,
severity or message changes. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-05) — collection keys become a loader row; the Layer 3 example and a count
corrected, per `task-175-declare-phase-evidence-produces-ownership-selections-awaits-collections` and
the approver's ruling at its review (D1 (a)).** A key rule that failed `bindings.yaml`'s structural
pass left the whole file undecided, so a duplicate collection key also silenced every
`W_WORKFLOW_UNBOUND_TOKEN`. The key rules of a `bindings.yaml` collection (an entry with no key, a
key outside the ID characters, a repeated key) are therefore a loader row of their own,
`E_BINDING_COLLECTION_KEY`, and `E_WORKFLOW_COLLECTION_UNRESOLVED` keeps the unresolved name and the
key rules of a `dna.yaml` list, which need `dna.yaml` (core). The Layer 3 example bound
`tests.coverage` with `"--min={min}"`, a partial interpolation `E_BINDING_PARTIAL_INTERPOLATION`
refuses; it now passes `--min` and `"{min}"` as two elements. § "Diagnostics" "Measured" counted 13
distinct unbound action tokens; by name they are 10 (`cli.run` and `git.commit` were counted once
per phase). No other code, severity or message changes. Edited in place without a supersede or a
state change (`dl-047`).

**Revision (2026-10-05, `task-251-add-the-format-key-to-the-config-workflow-directive-and-template-schemas-check-it-in-the-loaders-and-write-it-in-the-init-scaffold`)
— the `format` key (`dl-149`).** Layers 1 and 2 gain the optional `format` field in their tables and
Zod listings; a new § "Format" gives its default (absent = 1), its bump rule and the newer-format
refusal, and § "Diagnostics" gains the `E_INVALID_FORMAT` row. The three `version` rows (Layers 1, 2 and 3), which called it
a format version, now call it the content revision (`dl-047`). Every file valid before stays valid.
Edited in place without a supersede or a state change (`dl-047`); pending the approver's sign-off at
`task-251`'s review.

**Revision (2026-10-05, `task-180-add-memory-park-declared-returns-edge-optional-per`) — the `park`
row's bracket.** The verb table gave `park`'s bracket as the literal `[in-progress → backlog]`.
`dl-110` P1 (a) makes the return edge a declared key of any type's machine (`returns`, `spec-001`), so
the bracket is `[from → to]` with `to` the type's `returns.<from>`, as `spec-008` §2 now states it; this
repository's `task` edge is kept as the example. No other row changed. Edited in place without a
supersede or a state change (`dl-047`); pending the approver's `memory amend` at `task-180`'s review.

**Revision (2026-10-06, `task-194-check-workflows-against-memory-yaml-dna-yaml-state`) — the core
checks implemented (`bug-150`).** § "Diagnostics" gains the row open question 3 left unnamed,
`E_PHASE_CADENCE_EVENT_UNKNOWN` (core, error), placed after the other core errors, with its path,
message and the states an event may name; § "Recurring phases" names it. The "Order" paragraph **changes**: it
interleaved the core rows with the loader rows per field, and now puts every core diagnostic after
every loader diagnostic, in spec-003's order among themselves. The ground is `task-194`'s AC 1 ("in
spec-003 order after the loader diagnostics") and the stage the core checks run in: a later one,
only on a load the loader accepted. "Where each check runs" names the two files and drops `roles.yaml`, which no core row reads, and states that a core check is not
decided without its input, as for the loader rows. No other code, severity or message changes.
Edited in place without a supersede or a state change (`dl-047`); pending the approver's
`memory amend` at `task-194`'s review.

**Revision (2026-10-07, `task-264`) — every place a workflow names a Memory type is checked (`bug-282`).** The
`E_WORKFLOW_ELEMENT_TYPE_UNKNOWN` row listed `element`, a Memory `iterate_over`, a `memory.add(type: T)`
and a `produces` owner type; three other places name a Memory type and were in no row, so a misspelt type
there passed every check: the `T` of the typed actions `<T>.set_state(s)` and `<T>.sync_state` (§ "Action
expressions"), and a value of a selection's `where.type` (§ "Selections", where `type` is mandatory). The
row now names them, with `element.*` kept as the bound element rather than a type and a `where.type`
value carrying a `{…}` token left undecided (it names no type until it is interpolated). It also states
the path and message of every form, as the `E_PHASE_CADENCE_EVENT_UNKNOWN` row does, and the order of the fields
within a phase (`iterate_over`, `where.type`, `actions`, `produces`). No new code: a typo in a type is the
same mistake wherever it is written, so it reports the same code, severity and message. A `where` under
`iterate_over` is a filter, not a selection, and stays unchecked. Edited in place without a supersede or a
state change (`dl-047`); pending the approver's `memory amend` at `task-264`'s review.

**Revision (2026-10-07, `task-199-align-wingfoil-workflows-custom-v0-3-schema-commands`) — the workflow
files aligned; `workflows/bindings.yaml` a `dl-149` kind; a selection's types in scope.** Three rule
changes, each with its ground: (1) `workflows/bindings.yaml` carries `format` (`dl-153` (A), ratified):
the Layer 3 table gains the row, § "Format" names the third counter `BINDINGS_YAML_FORMAT` and what a
newer one does, and the `E_INVALID_FORMAT` row covers the file; (2) in an action argument of a phase
that declares a selection, the types it selects are in scope, so `W_PHASE_TOKEN_OUT_OF_SCOPE` does not
report them — the Consequences item asked for `build-backlog`'s `{dl.id}` / `{bug.id}` to be
"rewritten against a selection", and no token could name a selected element before (§ "Selections",
the row, `spec-017` §4.1); (3) open question 6 is settled by its recommendation. Everything else is the
alignment the Consequences item listed, now done: the "Measured" paragraph gains the re-measure, the
worked example's note and the Layer 3 paragraph say what is on disk, the observed action families and
the `task-199` counts (24 workflows, 87 phases) are updated, and the line citations into the edited
workflow files (`release-planning.yaml`, `dev-loop.yaml`) name the phase and key they meant
(`dl-075` (A), fix on touch; the citations anchored to a commit keep their offset). No other code,
severity or message changes. Edited in place without a supersede or a state change (`dl-047`); pending
the approver's `memory amend` at `task-199`'s review.

**Revision (2026-10-07, `task-198-deduce-workflow-instances-phase-evidence-frontier-memory-head`) — the `where`
match rule completed.** The Layer 2 `where` row now says that values are compared as text and that a field a
document does not carry reads as `""`, the reading `dl-016` §1's "`release` empty" filter
(`release-planning.yaml`'s `release: ["", "{release.version}"]`) needs and `spec-017`'s deduction applies;
the shared-element rule for a list-valued field was already stated. No diagnostic changed. Edited in place
without a supersede or a state change (`dl-047`); recorded with `memory amend`.

**Revision (2026-10-07, `task-202-deduce-iterate-over-over-memory-types-collections-live`) — a selection never
matches an archived element.** § "Selections" states the rule `spec-017` §4.3 and §4.11 add: a `deprecated` or
`superseded` document is never selected, as it is never an `iterate_over` candidate. No diagnostic changed.
Edited in place without a supersede or a state change (`dl-047`); pending the approver's `memory amend` at
`task-202`'s review.

**Revision (2026-10-07, `task-204-reshape-workflow-list-add-workflow-show-both-answering`) — a skipped core
check is reported (`bug-281`).** "Where each check runs" said a core check is not decided without its input,
and that held silently: with `dna.yaml` or `memory.yaml` absent, `workflow list` returned no diagnostic and
exit `0` for a registry the same checks would refuse, so an empty `diagnostics` could mean "checked and clean"
or "not checked". The table gains `W_WORKFLOW_CHECKS_NOT_RUN` (core, warning), one per missing file, and the
paragraph says the first two skips are reported. The skip itself does not change, and a missing template still
leaves its token fields undecided without a report. Edited in place without a supersede or a state change
(`dl-047`); pending the approver's `memory amend` at `task-204`'s review.

**Revision (2026-10-09, `task-205-rewrite-dev-loop-yaml-v1-5-red`) — the `dev-loop` examples say what
is on disk, and `tests.unchanged` names the commits it compares.** `dev-loop.yaml` is at v1.5: § "Execution independence"'s worked example no longer says the
separation is "not yet on disk" and names the ratified options (`dl-134` Q1 (a), Q2 (a), §4 (c)); the
review-gate worked example gains the v1.5 `distinct_from` and the `bug.sync_state`, and two sentences:
where a step the reject path needs is declared, since a `fallback` takes no `actions` (`dl-061` A.1:
the first action of the fallback step), and that the review gate does not merge `main`, `dl-035`'s
pre-submit sync being `refactor`'s last action (approver ruling 2026-10-09, option 2). The
`tests.unchanged(since: <phase>)` entry now says it compares only the branch's own non-merge commits
since the phase, so a main-sync merge does not count as an edit of the frozen tests. No field or
diagnostic changes.
Edited in place without a supersede or a state change (`dl-047`); pending the approver's `memory amend`
at `task-205`'s review.

**Revision (2026-10-09, `task-212-add-change-proposal-memory-type-startable-vision-change`) — a further
workflow file.** `dl-132` adds the startable `vision-change` main (`.wingfoil/workflows/custom/vision-change.yaml`,
`kind: main`, self-creating on a `change-proposal`), which includes `user-story-mapping`,
`specification-by-examples` and `volere-requirements` from optional phases, a second includer for each.
The Layer 2 count of files that validate under the `kind` alias is now 26, with `task-222`'s `release-health.yaml` (measured on the tree merged with `main` at `6af698f0`: `ls .wingfoil/workflows/custom/*.yaml | wc -l` → 26, `grep -L` → nothing). No field, rule or diagnostic
changes: a `kind: sub` with no `element` was already includable by any phase (`dl-109`). Edited in place
without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-212`'s
review.

**Revision (2026-10-12, `task-230-add-waves-governance-resweep-growth-threshold-release-process`) — a collection
read from the bound element (`element:<field>`).** Approver ruling D1 (a) of 2026-10-12: `dl-100` §1 (a) declares
the wave as the unit of `implementation`, per `release` element (`dl-159`), and neither `dna:` nor `bindings:`
is per element. § "Collections" gains the third reference `element:<field>` — the list in a frontmatter field of
the including workflow's bound element, versioned and read at the snapshot's commit — and the rule that such an
iteration keeps the enclosing bound element, so the iterated workflow may declare that type and include a sub
bound to it. `E_WORKFLOW_ELEMENT_MISMATCH` and `E_WORKFLOW_COLLECTION_UNRESOLVED` gain the `element:` cases
(`src/core/workflow-diagnostics.ts`, `src/core/workflow-core-checks.ts`; pinned by
`test/core/workflow-element-collection-checks.test.ts`). This repository uses it once:
`release-cycle.implementation` includes the new `wave.yaml` over `element:waves`, so the Layer 2 count of files
that validate under the `kind` alias is 27 (`ls .wingfoil/workflows/custom/*.yaml | wc -l` → 27). The
deduction side is `spec-017` §4.6's revision of the same date. Edited in place without a supersede or a state
change (`dl-047`), pending the approver's `memory amend` at `task-230`'s review.

**Revision (2026-10-21, `release-planning-rel-v0.3.1-plan`, identify-specs) — manual checks and adopted
elements.** For `patch-v0.3.1`: a `CheckBinding` takes `manual: true`, exactly one of `run` / `manual` (Layer 3's
table and example, the unbound-token rule and its diagnostic row; `dl-172` (a)); the `created` evidence counts an
element adopted into the step, and the provenance records join the commits that are not Memory operations
(`spec-017` §4.8, §7.11–§7.12; P4.21, `cp-002`, REQ-STATE-11, `dl-187`). A `wingfoil init` scaffold that gains project bindings (`bug-400`)
would revise § "Format"'s "it scaffolds no `workflows/bindings.yaml`" in its own task. Edited in place without a
supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-10-31, `task-325-name-the-include-and-the-upgrade-path-in-e-workflow-include-unresolved`, `bug-394`) —
the message of `E_WORKFLOW_INCLUDE_UNRESOLVED`.** § "Diagnostics" records the shape of the message the loader prints for an
unresolved phase `include`: the name to write when a declared workflow is near (the shared closest-name matcher, distance
2 as in `spec-008` §1) and, for a value written as a file path, the user guide's upgrade section. The rule is unchanged.
Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-07, `task-335-add-the-headless-work-run-the-launch-phase-key-headless-interactive-timeout-next-on-a-waiting-step`)
— Layer 2's `Phase` table and Zod shape, and § "Diagnostics": the `launch` field.** A phase declares the launch kind
of its agent run, `launch: interactive | headless | any`, default `interactive` (`dl-183` Q1 (a)); the option of
`agent execute` overrides it (`spec-016` §3.2 step 7). An unknown value is a structural `E_VALIDATION` at
`phases[<i>].launch`, as an unknown `mode` is, and `launch` on a phase without a `role` is `E_PHASE_EXECUTOR_WITHOUT_ROLE`,
as `mode` and `distinct_from` are. The field is new to the format but needs no `format` bump: every released build
loads a phase that declares it, reporting the key as an unknown field it ignores (the pinned build 0.3.2, checked at
`task-335`'s design, `dl-205` Q1 (a)). Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend`.

**Revision (2026-11-11, `task-358-bind-this-repository-s-workflow-tokens-give-dl-115-s-plan-half-a-check-and-end-the-stale-ingest-plans`,
`bug-320`, `bug-469`) — Layer 3's placeholders, and `manual: true` for a check no command decides yet.** A binding's
`run` may carry `{element.path}` / `{<type>.path}`, the repository-relative path of the scope element's file, so a
check that reads the element's document can be bound (`retrospective.present`, `dl-115` Q2 (a)). Nothing in v0.4 fills
it: the loader accepts it as a whole `run` element (`isWholeInterpolation`) and `workflow next` / `workflow show` print
it as written (the pinned build 0.3.2 too, checked at `task-358`'s design, `dl-205` Q1 (a)); the v1.0 engine fills it.
And a check a deterministic command could decide, while none exists, may be bound `manual: true` in a group of its own
(approver ruling at the same design gate), so this repository's configuration carries no `W_WORKFLOW_UNBOUND_TOKEN`.
No `format` bump: no released build refuses either form. Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-13, `task-340`)
— Layer 2 Phase table and § "Diagnostics": the agent-role check, per `dl-202` item 2.** The core row
`W_WORKFLOW_AGENT_ROLE_UNEXECUTED` reports a phase that declares an agent action under a role no `team.agents` entry with
an `adapter` executes, naming the phase and the role; the `role` row says so, and the `launch` row's fixed case reads
"human-only" for "`approver`" (`spec-002` § "Role binding", the same revision). It is a warning, like
`W_WORKFLOW_UNBOUND_TOKEN`: `workflow list` exits `0`. Measured at `task-340`'s design on this repository with a prototype
of the row and `approver`, `product-owner`, `tech-lead` marked human-only: two warnings,
`release-publishing.publish` (`phases[3].actions[0]`) and `release-publishing.merge-forward` (`phases[5].actions[1]`),
both `agent.execute` under `tech-lead`, ruled at that design gate. No `format` bump: the row reads no new field.
Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-340`'s
design gate.

**Revision (2026-12-02, `task-384-commit-a-dev-loop-task-s-memory-and-workflow-records-on-its-integration-branch-dl-242`)
— Layer 2's review-gate example, per `dl-242` Q3 (i).** `dev-loop.yaml` 2.7 moves `memory.approve` from `done` to
`review`, as the record of `review`'s `approval: { by_role: approver }` gate, and `done` merges the approved head before
`element.set_state(done)`. The example "grounded in `dev-loop.yaml`" gains that action, so it still says what is on disk.
No field, token, diagnostic or verb rule changes: § "Which verb a `set_state` emits" still gives `done`'s `set_state` the
verb `finalize`, and `review`'s exit state for the task becomes `approved` by §4.4 of `spec-017`, an approve target
already in the task machine. No `format` bump. Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend` at `task-384`'s design gate.

**Revision (2026-12-03, `task-385-adopt-the-script-runner-its-files-the-tester-role-red-by-tester-the-reject-syncs-as-red-s-first-action-dl-248`)
— § "Execution independence" and § "Diagnostics": `tester` is an independent role, per `dl-248` D6.** `fresh` is
mandatory on a phase whose `role` is `tester`, as on a `reviewer` or `qa` phase: `INDEPENDENT_ROLES`
(`src/workflow/schema.ts`) gains `tester`, so `mode: resume` or `mode: reference` on a `tester` phase is
`E_PHASE_MODE_NOT_INDEPENDENT`, with the row's unchanged path and message. The worked example follows `dev-loop.yaml`
2.8, whose `red` is run by `tester`. The open-question note on `reviewer`/`qa` phases and the Consequences bullet keep
the wording they were settled with. No field, token or verb rule changes, and no `format` bump: the role name is a
value the loader already reads. Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend` at `task-385`'s design gate.

**Revision (2026-12-18, `task-390-complete-an-approval-phase-only-from-a-record-with-an-approver-line-and-read-an-instance-s-evidence-only-from-its-own-run`) —
"Diagnostics": `E_PHASE_STATE_IN_COLLECTION` (`bug-347`).** A core check refuses a phase that moves its bound element
when it runs inside an `element:` iteration through plain includes, where its `state` evidence could never be satisfied
(`spec-017` §4.6). No field, token or verb rule changes, and no `format` bump. Edited in place without a supersede or a
state change (`dl-047`), by the approver's `memory amend` at `task-390`'s design gate.

**Revision (2026-12-20, `task-394-enforce-declared-frontmatter-value-sets-and-emit-the-declared-e-invalid-codes`) —
the `values` key and the schema's error codes (`bug-195`, `bug-205`).** Edited in place without a supersede or a state
change (`dl-047`).

**Revision (2026-12-20, `task-407`) —
the loader's and the bindings' misuse reported (`bug-293`, `bug-305`, `bug-441`, `bug-421`, `bug-436`, `bug-482`).**
No `format` bump. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-12-20, `task-416`) —
§ "Check expressions", with its worked example, and Layer 3's placeholders: the frontmatter gate's `fields:` argument
and `{step.instance}` and `{step.key}` (`bug-296`).** Edited in place without a supersede or a state change
(`dl-047`).

**Revision (2026-12-26, `task-402`) —
the verb table gains `resume` (`dl-224`).** No field or token changes, and no `format` bump.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-402`'s
design gate.

**Revision (2026-12-26, `task-406`) —
`retrospective.approve` moves a `retrospective` (`dl-196`, `spec-021`).** Two examples; no field or token changes.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-406`'s
design gate.

**Revision (2026-12-30, `task-412`) —
§ "Selections", Layer 2, its schema, § "Evidence" and § "Diagnostics": the `scope_only` key (`dl-160`, `bug-349`).** One optional
phase key and three diagnostics; an absent key keeps today's meaning, and no `format` bump. Edited in place without a
supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-412`'s design gate.

**Revision (2026-12-30, `task-418`) —
Layer 2, its schema and § "Diagnostics": a phase's `role` selected by a field of its element (`dl-229`).** A plain string
keeps its meaning; no `format` bump (`dl-149`). Edited in place without a supersede or a
state change (`dl-047`), by the approver's `memory amend` at `task-418`'s design gate.

**Revision (2027-01-02, `task-408`, `task-411`) — the verb table gains `decide` (`dl-219`); Layer 2 `approval` and §
"Diagnostics": a routed role may reject, and a routing that cannot decide is refused (`dl-221`).** No field or token
changes, and no `format` bump. Edited in place without a supersede or a state change (`dl-047`), by the approver's
`memory amend` at the tasks' design gates.
