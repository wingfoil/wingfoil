---
id: spec-001-memory-yaml-schema
type: tech-spec
title: "memory.yaml schema (MemoryYaml): sequence/gates/waiting state machines"
status: approved
scope: ".wingfoil/memory.yaml"
supersedes: ""
tmpl_version: 260703   # Orignal template version
---

## Context

`memory.yaml` is the **Project Memory type registry** (feature **P1.13**). It declares every Memory
element type — `release-line, release, task, adr, decision-log, tech-spec, bug, plan, service,
change-proposal, retrospective` (the eighth, `plan`, added by `dl-019-plans-as-memory-element`; the ninth, `service`, by
`dl-088-a-memory-type-for-state-that-lives-outside-the-repository`, in `memory.yaml` since 1.6,
`task-124-the-service-memory-type`; the tenth, `change-proposal`, by
`dl-132-vision-change-and-feature-ingest`, in `memory.yaml` since 2.7,
`task-212-add-change-proposal-memory-type-startable-vision-change`; the eleventh, `retrospective`, by `dl-196`, with
`task-406`) — giving each a path
pattern, an id pattern, human metadata, a template scaffold, and a state machine. It is consumed by
every `wingfoil memory *` command (add/submit/approve/reject/deprecate/show/search/history), by the
Workflow pillar (to resolve `element:` type declarations), by the ID-generation engine (reads
`id_pattern` + `path`), and by the state-machine validator that enforces **REQ-STATE-01** (every
transition validated against the type's declared machine).

The file exists today (authoritative under `.wingfoil/memory.yaml`), but it declares each
type's lifecycle with a **`transitions: {state: [target, ...]}` dict-of-arrays**. That shape is
**structurally ambiguous**: when a state lists two legal targets (e.g. the current default machine's
`pending: [ approved, rejected ]`, or the current `task`'s `in-review: [ approved, in-progress ]`),
nothing in the schema says which target is the `approve` outcome and which is the `reject` outcome.
Today that disambiguation is delegated out to Workflow-step declarations, so the same lifecycle cannot
be validated from `memory.yaml` alone — and two agents can read the same graph and drive `reject` to
different states. This spec fixes the ambiguity **inside the schema** by replacing `transitions` with a
`sequence` / `gates` / `waiting` triple. Every type/path/id_pattern below is unchanged from the current
file; **only the state-machine encoding changes.**

## Specification

### Top-level shape

```yaml
version: 1.0            # content revision (dl-047) — a positive NUMBER (float ok), not a string
format: 1              # optional; the file's format (dl-149) — a positive integer, absent = 1
defaults:              # optional; applies to any type without its own `states` block (REQ-STATE-08)
  states: <StateMachine>
types:                 # required; one entry per Memory element type
  <type-name>: <MemoryTypeEntry>
```

TypeScript / Zod (all objects `.passthrough()` — unknown fields preserved, not fatal, so a newer
file stays readable by an older client):

```ts
const MemoryYaml = z.object({
  version:  z.number().positive(),                 // NOT .int() — 1.0 is written as a float
  format:   formatField(MEMORY_YAML_FORMAT),         // optional positive integer ≤ the format this build reads
  defaults: z.object({ states: StateMachine }).optional(),
  types:    z.record(z.string(), MemoryTypeEntry),
}).passthrough();
```

`version` MUST be `z.number().positive()`, **not** `z.number().int()`: the file's `version: 1.0` is a
YAML float and `.int()` would spuriously reject a future `1.1`.
Because it is a number, `version` is compared numerically, and a bump must increase it as a number:
`1.9` is followed by `2.0`, never `1.10`, which YAML reads as `1.1` (`task-168` review).

**`format`** (`dl-149`). `version` is the file's content revision; `format` is the format the file is
written in, a separate key. It is optional, and an absent key reads as format `1`, so every file
written before the key existed loads unchanged. A value that is not a positive integer is a schema
error on `format` (`E_INVALID_MEMORY_YAML_SCHEMA`). The format of a file kind is bumped **only** on a
backward-incompatible change of that kind; an additive, optional field does not bump it. Each kind has
its own counter, declared once in `src/validation/format.ts` (`MEMORY_YAML_FORMAT`, `1`). A file whose
`format` is greater than the highest this build reads is refused by the loader **before** the
structural pass, as the one issue `E_INVALID_FORMAT` on `format`, exit `1` (`spec-005` §1, a
validation failure; `spec-009` §3):
`this file is written in format <N>; this WingFoil reads up to format <M>: upgrade WingFoil`, with the
file named in the issue. A format this build no longer reads would be refused at the same point,
naming the last release that read it; no kind has one yet. `wingfoil init` writes `format: <current>`.

The same key, with its own counter (`MEMORY_TEMPLATE_FORMAT`, `1`), sits in the frontmatter of every
`template.file` scaffold. `memory add` checks it before it copies the scaffold, with the same refusals
(`VALIDATION`, exit `1`, nothing written). `tmpl_version` stays the template's revision. The scaffold is
copied verbatim, so an element added from a template that declares `format` carries the line too.

**An element keeps the `format` of its template** and is read with the same counter,
`MEMORY_TEMPLATE_FORMAT`; an absent key reads as `1`. An element whose `format` is newer than this
build reads is not read by today's rules. Every transition verb and `memory amend` refuse it, whether
`HEAD` records the newer format or only the working-tree content to commit does, and `memory history`
refuses the element it is asked about: `VALIDATION`, exit `1`, the `E_INVALID_FORMAT` issue naming the
file, nothing written. A scan over many
documents (`memory search`, a lookup passing it on its way, the snapshot at a commit) leaves it out and
reports it as `W_MEMORY_UNREADABLE` (`spec-017` §1.4), naming the file and the refusal. Only a newer
format is checked on an element: its frontmatter is otherwise read loosely, as every other field is.
A **past revision** in a newer format is not read either (`task-313`, `bug-262`): `memory history` reports
it as it reports a revision whose frontmatter does not parse — its entry `to: null`, an `unreadable` of
`E_INVALID_FORMAT: <message>`, the next entry's `from: null`, and a `W_MEMORY_UNREADABLE` warning naming
the file and the commit — and a strict reader (the transition-consistency check, the governance check)
refuses it, so the commit is reported as state not checked.
`memory amend` reads the type's committed template with `memory add`'s reader and refuses it with
`memory add`'s message.

**Reserved type names.** No key of `types` may be `directive`, `dna` or `workflow`. Those are the
`wf({scope})` scopes that record a change to configuration, not to a Memory element (`spec-008` §2),
and the audit reader skips their commits; a type that took one would have every commit of its own
read as configuration. The list is `RESERVED_TYPE_NAMES` in `src/memory/schema.ts`, which the audit
reader's `CONFIGURATION_SCOPES` is. A reserved name fails validation with
`type name '<name>' is reserved: wf(<name>) commits record configuration, not Memory`
(BDD P1.13, `bug-177`); the loader reports it as `E_VALIDATION`, exit 1, as it reports every named
rule of this schema outside the state machine.

### Sub-schema: `StateMachine` — the sequence/gates/waiting format (REPLACES `transitions`)

A type's lifecycle is an **ordered chain** plus two optional annotations — never a free-form graph:

```ts
const StateMachine = z.object({
  sequence: z.array(z.string()).min(1),                          // ordered chain of states
  gates:    z.record(z.string(), z.object({ reject: z.string() })).optional(),
  waiting:  z.array(z.string()).optional(),
  returns:  z.record(z.string(), z.string()).optional(),             // task-180, dl-110 P1 (a)
  limits:   z.record(z.string(), z.number().int().positive()).optional(), // task-180, dl-110 P3 (a)
  side:     z.record(z.string(), z.object({ from: z.string() })).optional(), // task-402, dl-224 (a)
}).passthrough();
```

| Field      | Meaning |
|------------|---------|
| `sequence` | The ordered list of states. `sequence[0]` is the state `memory.add` assigns (this replaces the old explicit `initial:` field — the first element *is* the initial state). Each consecutive pair `sequence[i] → sequence[i+1]` is the type's forward edge. |
| `gates`    | `{ <state>: { reject: <target> } }`. Listing a state here means its forward edge is an **approval gate**: the forward move (to the next state in `sequence`) fires only via `wingfoil memory approve`, and `reject` names the explicit target of `wingfoil memory reject`. |
| `waiting`  | States whose forward edge has **no CLI verb at all** — it fires only as a side effect of a Workflow step's `element.set_state(...)` action or an engine trigger (e.g. another element's `supersedes:` field). `submit`/`approve` on a `waiting` state is illegal. |
| `returns`  | `{ <state>: <earlier state> }` (`dl-110` P1 (a)). A declared **return edge** that is not a rejection: `wingfoil memory park` takes it, moving a started element back along the chain (e.g. `task`'s `in-progress: backlog`). The target must be an earlier state of `sequence`. A park says the work is not being done now; a reject says it was wrong, so the two are different edges and different verbs. |
| `side`     | `{ <state>: { from: <sequence state> } }` (`dl-224` (a), from `minor-v0.4`). A **side state**: a state outside `sequence`, entered from its `from` state by `wingfoil memory park` and left back to that same state by `wingfoil memory resume`, both with `--reason`; no other verb enters it, and only `deprecate` also leaves it. A suspension is not a step of the work, so the forward chain does not hold it (e.g. a `plan`'s `parked: { from: active }`). |
| `limits`   | `{ <state>: <positive integer> }` (`dl-110` P3 (a)). An optional **WIP limit**: at most N documents of the type in that state. The verb that enters the state enforces it — `memory add` for `sequence[0]`, `submit`, `approve`, and the `supersedes:` trigger — refusing (exit `1`) before anything is written and naming the documents that hold the state. A transition along a `gates` reject edge (`reject`) or a `returns` edge (`park`) is **exempt**: a reject or returns edge takes no slot check, so it may leave the state above its limit (`dl-156` Q2 (i)). `resume` enters its target like a `submit` and takes the slot check (`task-402`); a side state has no limit of its own. The holders are counted in the commit the transition is decided at (`dl-080`) **and** at the tip of every local branch and remote-tracking ref — the refs the `{n}` counter reads (`dl-101` §2 (a)) — each document of the type once, by its `id`: in the state a ref records when that ref **changed** its `status` since the ref's merge-base with the decided commit (or the element is new on that ref; a ref sharing no history counts every copy), the most advanced of those copies when several refs changed it (later in `sequence`; a state off `sequence` after every `sequence` state, `deprecated` last); otherwise in the state the decided commit records. A ref that is an ancestor of the decided commit, or that left the element's status as the fork had it, counts nothing for it, so the verdict depends on which refs are fetched (`dl-156` Q1 (a); the approver's ruling of 2026-10-11, option (a), at `task-274`'s review). The limit counts per type, also when it is declared in `defaults.states`. |

**Which verb drives each forward edge — fully determined by the schema:**

- state **not** in `gates` and **not** in `waiting` → forward edge fires via `wingfoil memory submit`
  (single legal target: next in `sequence`).
- state in `gates` → forward edge fires via `wingfoil memory approve` (target: next in `sequence`,
  **never written out** — by construction there is exactly one); `reject` target fires via
  `wingfoil memory reject` (**always written explicitly**). When a `gates.<state>.reject` edge fires,
  the document's `rejection_reason` frontmatter field is also set to the `--reason` text (cleared again
  on the next `memory.submit`) — the field itself is defined in `spec-010-memory-frontmatter-schema`
  ("Base fields"); this spec only owns which state the transition lands on.
- state in `waiting` → forward edge has no verb; advanced only by a Workflow action / engine trigger. `workflow end`
  takes it (`finalize`) only when the next state is the last of `sequence`; from any other `waiting` state it refuses
  and writes nothing (`bug-334`).
- a state MAY be **both** in `waiting` and a key in `gates`: its forward edge is verb-less (picked up
  automatically) while it still exposes a manual `reject`/decline path.
- a state in `gates` and **not** in `waiting` — the states `approve` leaves — is a **frozen state**: an element in it
  keeps the body it entered with, and only `memory amend` changes it there (`spec-008` §2, `dl-184`). A state that is in
  both is not one: nothing approves the element there. No key declares it.
- a state that is a key in `returns` also has a backward edge, to `returns.<state>`, taken by
  `wingfoil memory park` (whatever else the state is).
- a state that is the `from` of a side state has an edge into it, taken by `wingfoil memory park`; the side state's one
  edge back, to `from`, is taken by `wingfoil memory resume`. No state is both a `returns` key and a `from`, so `park`
  has one target.

This is why the ambiguity of the old format cannot arise: `approve`'s target is structurally fixed
(next in `sequence`), and `reject`'s target is always spelled out in `gates.<state>.reject`.

**`deprecated` is implicit.** It is a built-in wildcard edge from *any* state to a reserved
`deprecated` state, always legal, invoked via `wingfoil memory deprecate`. It is **never** declared in
`sequence`/`gates`/`waiting`; the literal string `"deprecated"` is reserved and may not appear as a
state name or a `reject` target.

**The `supersedes:` trigger** (`dl-065` Q1.1). A `waiting` state whose next `sequence` entry is
`superseded` (`adr`'s `accepted`, `tech-spec`'s `approved`) is left by one engine trigger. When an
element is approved into that state and its committed `supersedes:` field names another element, the
named element moves along that edge, `<state> → superseded`. The named element must exist at the same
commit, be of the same type and be in that state. Otherwise the approve is refused before anything is
written. The move is a commit of its own, whose subject is `spec-008` §2's (`finalize`); the field is
`spec-010`'s. `superseded → deprecated` stays legal through the wildcard edge above.

**Semantic validation (post-parse):** every key in `gates`, every entry in `waiting` and every key in
`returns` and `limits` MUST be a member of `sequence`; every `returns` target MUST be an earlier state
of `sequence` than its key; every `limits` value is a positive integer. A `side` key MUST NOT be a member of
`sequence` nor a `gates.<state>.reject` target; its `from` MUST be a member of `sequence` other than the last, MUST NOT
be a key of `returns`, and is the `from` of one side state only. A `gates.<state>.reject` target need **not** be a member of `sequence`: it may
revert into the chain (e.g. `pending: { reject: draft }`) or name an off-chain decline state reached by
no forward edge (e.g. `bug`'s `open: { reject: closed }`). The only universal constraint on any state
name anywhere is that none may be `"deprecated"`. Errors: `E_INVALID_MEMORY_YAML_SCHEMA` (a shape failure Zod itself
raises, anywhere in the file), `E_INVALID_STATE_GRAPH` (any rule of this paragraph: a `gates`, `waiting`, `returns` or
`limits` state not in `sequence`, a `returns` target that is not earlier, a `side` rule, or `"deprecated"` declared
explicitly, as a `side` key too).

### Sub-schema: `MemoryTypeEntry`

```ts
const MemoryTypeEntry = z.object({
  path:        z.string(),                       // required — document path pattern, contains {id}
  id_pattern:  z.string().optional(),            // ID template; absence ⇒ --id mandatory on add
  name:        z.string().optional(),
  description: z.string().optional(),
  tags:        z.array(z.string()).optional(),
  template:    TemplateConfig.optional(),
  states:      StateMachine.optional(),          // absent ⇒ defaults.states applies (REQ-STATE-08)
  amendable:   z.boolean().optional(),           // absent ⇒ false: `memory amend` refuses the type (dl-108 A3)
  deprecate:   z.object({ by_role: z.literal('approver') }).strict().optional(),  // absent ⇒ `memory deprecate` needs no role (dl-027); declared ⇒ the approver (dl-220 Q1 (a))
  references:  z.record(z.string(), z.object({ type: z.string(), field: z.string() }).passthrough()).optional(),  // field -> the element field its value must match (bug-229)
}).passthrough();

const TemplateConfig = z.object({
  frontmatter: z.object({
    required:               z.array(z.string()),             // fields enforced on submit (P4.12)
    not_applicable_allowed: z.array(z.string()).optional(),  // required fields that may hold "n/a — <reason>" (dl-124)
    lists:                  z.array(z.string()).optional(),  // required fields whose value is a list; [] is filled there (bug-147)
    exempt:                 z.record(z.string(), z.array(z.string())).optional(),  // required field -> ids of the documents that do not carry it (bug-342)
    values:                 z.record(z.string(), z.array(z.string()).min(1)).optional(),  // field -> the values it may hold (bug-195)
  }),
  file:        z.string(),                                   // scaffold path, relative to config root
}).passthrough();
```

`path` MAY contain named placeholders **besides** `{id}` (e.g. `task`'s `{release}`,
`release`'s `{release-line}`). Those are resolved by the Workflow pillar from the active
`element:` chain **before** the ID engine runs; the ID engine only ever substitutes `{id}` → `*`.
A placeholder may share a path segment with literal text: `release`'s folder is
`rl-{release-line}`, the parent release-line's id (`rl-{version}`), because its `release-line` field
holds that release-line's version (`v1` → `planning/rl-v1/`, `bug-163`).
`path` is **one relative path**, checked at load (`task-313`, `bug-360`, REQ-SEC-06): a pattern that is
absolute (a leading `/` or `\`, or a drive letter `X:`) is refused as `path "<pattern>" must be a relative
path`, and one with a segment (split on `/` and `\`) equal to `.` or `..` as `path "<pattern>" holds a '.'
or '..' segment` — one `E_VALIDATION` issue at `types.<type>.path`, the absolute check first. Such a pattern
could place a document outside its type's folder or the project root, so the file is refused before any
document is created. An empty segment is not refused, nor a segment that only contains dots beside other
text (`v0.1`, `{id}.md`).

A `path` that places a document in a location REQ-SEC-06 declares off-limits (`.git/`,
`.wingfoil/{directives,workflows,agents}/built-in/`, `.wingfoil/run/`) loads, and is refused when a document is
written, `spec-008` §10: only then are the token values and the symbolic links on the way known.

**`amendable` — which types `memory amend` may correct** (`dl-108` A3, `task-127`). `true` lets
`memory amend` record a content correction on the type's documents in any state, with no state
change (`spec-008` §2, `spec-010` § Field-write ownership). Absent or `false`, the verb refuses the
type at exit `1`. Absent means `false` so that amending is a choice made per type. A changed
decision is never an amendment: for an `adr` it is a new element, even where `adr` is amendable.
The key is read from the `memory.yaml` committed at `HEAD`, like the state machine (`dl-080` (B)).
There is no `defaults.amendable`: the choice is never inherited.

**`deprecate` — whether retiring the type's documents needs the approver** (`dl-220` Q1 (a), `task-409`, from
`minor-v0.4`). `deprecate: { by_role: approver }` makes `memory deprecate` on the type's documents run the shared
approver check (`spec-018` §3, the agent-context refusal included), require `--reason` and record an `Approver:` line
(`spec-008` §2); `wingfoil verify` holds such a commit to the approver (`spec-020` §4.4). `approver` is the only value:
any other, another key beside it, or a value that is no map, is one `E_VALIDATION` issue at `types.<type>.deprecate`,
`deprecate.by_role must be 'approver'`. Absent, any team member deprecates and the reason is optional (`dl-027`). The
key is read from the `memory.yaml` committed at `HEAD`, like the state machine (`dl-080` (B)). `defaults`
takes no such key: the choice is never inherited.

**`not_applicable_allowed` — which required fields may say "does not apply"** (`dl-124` Q2 (a),
`task-168`). A field listed here may hold the reserved not-applicable value `"n/a — <reason>"`
instead of data, and `memory submit` (and `memory amend` past the initial state) counts it as filled;
the value and how it is read are `spec-010`'s § Validation rules. Absent means no field accepts it.
Semantic validation: every entry must be a member of `required` (`not_applicable_allowed entry
'<field>' is not in template.frontmatter.required`), and `title` may never be listed, since
`spec-010` requires a title of every type.

**`lists` — which required fields take a list** (`bug-147`, `task-168`, approver ruling 2026-10-02).
On a field listed here a list is the field's value, and an explicit `[]` counts as filled: the author
declared "none". On every other required field a list, or a mapping, counts as missing (`spec-010`
§ Validation rules). Absent means no field takes a list. The same two semantic checks as
`not_applicable_allowed` apply: every entry must be a member of `required` (`lists entry '<field>'
is not in template.frontmatter.required`), and `title` may never be listed. The declaration lives here,
not in the scaffold: a scaffold that must not pass a submit untouched leaves the field empty
(`features:`), and nothing in it has to say the field is a list.

**`exempt` — which documents do not carry a required field** (`bug-342`, `task-279`, approver ruling
2026-10-12 D1 (a)). A mapping from a required field to the ids of the documents of the type that do not
carry it: for a listed id the field is not required, by `memory submit` or by `memory amend` past the
initial state, and a refusal does not name it (`spec-010` § Validation rules). Every other field is still
required of that document, and every other document still needs the field. Absent means no document is
exempt. The same two semantic checks as `not_applicable_allowed` apply to each key: it must be a member of
`required` (`exempt entry '<field>' is not in template.frontmatter.required`), and `title` may never be one
(`exempt may not list 'title': spec-010 requires it of every type`). It is the one declaration of an
exemption: a workflow check that restates it (this repository's `define-scope` and `seed-releases`) is
held equal to it, never read in its place.

**`values` — which values a field may hold** (`bug-195`, `task-394`). A mapping from a frontmatter field, required or
not, to the non-empty list of strings it may hold. `memory submit`, and `memory amend` past the initial state, refuse
any other value, naming the field and the allowed values (`spec-010` § Validation rules). Absent means no field is
restricted.

**`references` — which fields name another element** (`bug-229`, `task-395`). A mapping from a frontmatter field of
the type to `{ type, field }`: the field's value must equal `field` of a document of `type` committed at `HEAD` and
not `deprecated`. `release` declares `release-line: { type: release-line, field: version }`. `memory add` checks it on
every value `--set` gives, before anything is written (`spec-008` §10); `submit` and `amend` do not. `type` must be
declared in the same file: otherwise one `E_VALIDATION` issue at `types.<type>.references.<field>`, `references entry
'<field>' names type '<type>', which memory.yaml does not declare`. Absent means no field is checked. The top-level
`relations:` of `dl-225` (`ready`, release v1.0) will absorb `references:`.

### `id_pattern` placeholder notation

An `id_pattern` is a string template: literal characters (which must respect the ID charset
`[a-z0-9\-.]`) plus placeholders expanded by the ID-generation engine.

| Placeholder | Expansion | Source |
|-------------|-----------|--------|
| `{n}`       | Next available integer, zero-padded to a **minimum** of 3 digits (`12` → `012`; overflow uses natural width). `{nn}`, `{nnn}`, … are the same counter, padded to a minimum of 3 digits or of the token's width, whichever is larger. The counter holds at most 9999999 | counter algorithm (below) |
| `{n:N}`     | Next available integer, zero-padded to a **minimum** of N digits, `N >= 1` (`{n:3}` → `001`, `{n:1}` → `1`, no padding; overflow past N digits uses natural width) | counter algorithm (below) |
| `{slug}`    | Normalized kebab-case slug from `--slug` or `--title`. A `.` between two alphanumerics is **kept** (`v0.2` → `v0.2`); every other run of characters outside `[a-z0-9]` collapses to `-`. The slugifier and the id validator share this one character rule (`dl-107` S1 (a)). At most 40 characters: a longer slug keeps its leading whole `-`-separated words that fit, and the whole title stays in `title`. A title whose first word is longer is refused (`spec-008` §10). The bound applies to new ids only; an existing id never changes (`dl-189`) | user input |
| `{version}` | The release-line / release version string (e.g. `v1`, `v0.1`, `v0.2.2`) — used by `release-line` (`rl-{version}`) and `release` (`{kind}-{version}`) | a frontmatter field (below) |
| `{kind}`    | The release kind, `minor` or `patch` — used by `release` (`{kind}-{version}` → `minor-v0.3`, `patch-v0.2.2`; `dl-092` Q1 (A), implemented as `{kind}-{version}` in `92908e8c`; the optional `patch-of` field names the released minor a patch belongs to) | a frontmatter field (below) |
| `{<field>}` | Any other token names a **frontmatter field of the same name**, given to `memory add` on the command line — through an option `spec-008-cli-grammar` defines, in the amendment `dl-107` Action 2 requires (`--set`; `--field` fills only a field that is no token, `dl-197`) — or pinned by the workflow action. `memory add` also writes the value into that field, so the id and the field cannot disagree (`dl-107` S2 (a)) | a frontmatter field |
| `{workflow}`, `{phase}`, `{scope}` | Execution **context** of the workflow that runs the add. The workflow engine fills them; from the CLI they must be given explicitly, as any other `{<field>}` (`dl-107` S2 (c)). Where the type also has a frontmatter field of that name (`plan` requires `workflow` and `phase`), there is one value, not two: the context value is written into the field, as S2 (a) does for any token | workflow engine / user input |
| `{date}`    | The UTC date `YYYYMMDD` of the add commit's author date: `GIT_AUTHOR_DATE` when it is set, otherwise the system clock. Read once per add, and the add commit is recorded with that same author date, so the id and its commit cannot disagree | git author date |
| `{author}`  | The git author name the add commit records (`GIT_AUTHOR_NAME`, then `author.name`, then `user.name`), normalized by the `{slug}` row's character rule, without its length bound. A name with no `[a-z0-9]` character is an error that names the token | git identity |

Expansion order is fixed — `{date}` → `{author}` → every frontmatter and context token (`{kind}`,
`{version}`, `{<field>}`, `{workflow}`, …) → `{slug}` → `{n}` — so the `{n}` counter regexp always
sees a fully-materialized prefix. A token with no value is an error that names the token; it never
expands to an empty string.

**Per-action override (`dl-107` S3 (a)).** A workflow action may give one add its own pattern, e.g.
`memory.add(type: decision-log, id_pattern: "retro-{release.version}")`, for an id its type's pattern
cannot express. The override is declared in the workflow file, where it is used, and is validated
like any other `id_pattern`. (The example was the retrospective's own case, until `spec-021` gave it a type whose
pattern is `retro-{version}`.) A type's own `id_pattern` is checked at load by the same rule
(`idPatternIssues`, `spec-009` Pass 2; `task-313`, `bug-216`): literal characters outside the ID charset,
a malformed token (`{n:0}`), a dotted token and an empty pattern are each one `E_VALIDATION` issue at
`types.<type>.id_pattern`, `id_pattern "<pattern>": <issue>`, so a pattern no add could expand never
loads. A dotted token such as `{release.version}` reads a field of an element
in the workflow's `element:` chain; that resolution is `dl-090`'s, which `dl-107` names as S3's
prerequisite, and until it lands only undotted tokens are defined. There is no free-form `--id`.

**Counter algorithm (no central ID registry — the repository is the source of truth, consistent with
"state deduced from Memory", REQ-STATE-01/REQ-STATE-02; revised by `dl-101` §2 (a), see the
*Revision (2026-09-30)* note below):**

1. Build a pattern from the type's `path` by replacing `{id}` with the materialized `id_pattern` and
   **every other `path` placeholder with a wildcard** (one or more path segments, beginning and ending
   wherever the placeholder does, so `rl-{release-line}` matches `rl-` followed by the rest of a
   segment, and possibly further segments), whatever value the
   add itself gives it — so a `task`'s counter spans every `docs/04_memory/{release}/` folder, not
   only the release being added to (`bug-162`).
2. Collect the candidate paths from **every baseline a number can be taken on**: the tree of each
   local branch (`refs/heads/*`), of each remote-tracking ref (`refs/remotes/*`) and of `HEAD`, plus
   the working tree as git sees it (the index and the untracked, non-ignored files). No network is
   used: what the remotes hold is what was last fetched (`git fetch` stays the operator's step,
   `dl-101` §1.1).
3. Keep the paths the pattern matches, and from each capture the numeric group at the `{n}`-family
   token's position (`{n}`, `{nn}`, `{nnn}` or `{n:N}`). For example,
   `docs/04_memory/{release}/{id}.md` with `task-{n}-{slug}` gives
   `^docs/04_memory/<any>/task-(\d+)-<slug>\.md$`. A captured value above 9999999 is dropped: no `{n}`
   produced it. It is most often an 8-digit `{date}` from an earlier `id_pattern`, or from another type that
   shares the folder and the prefix (`bug-215`).
4. `next_n = max(captured) + 1`, defaulting to `1` when nothing matches. The **highest** number, not
   a count, so a gap left by a removed element never reissues a number (`bug-087`); and a maximum is
   independent of the order the refs and paths are enumerated in (REQ-SYS-07). When the next number would
   pass 9999999 the add is refused.
5. A git read that fails is an error of the add, never an empty answer: a counter that silently saw
   nothing would reissue `1`.

### Worked examples — every current type in the new format

The `defaults` machine and the types below reproduce **exactly** the legal transition set of
`memory.yaml` (1.7: the `dl-123` `triaged`/`planned` reject edges landed with `task-114`, the
`service` type with `task-124`, the `amendable` keys with `task-127`); only the encoding changes (except the deliberate default-machine collapse called
out in Consequences). The first seven were written with this spec; `plan`, `service`, the `release`
id pattern and the two `bug` decline edges were added later (see the *Revision (2026-09-29)* note
below), and `change-proposal` with `memory.yaml` 2.7 (*Revision (2026-10-09)*);
`retrospective` is defined by `spec-021` and comes with `task-406`.

```yaml
# DEFAULT machine — was: draft→pending, pending→{approved,rejected}, rejected→draft
defaults:
  states:
    sequence: [ draft, pending, approved ]
    gates:
      pending: { reject: draft }        # reject sends straight back to draft (see Consequences)

types:
  release-line:
    path: "docs/04_memory/planning/{id}.md"
    id_pattern: "rl-{version}"
    amendable: false
    states:
      sequence: [ draft, planning, active, done ]
      gates:
        planning: { reject: draft }     # approve: planning→active · reject: →draft
      waiting: [ active ]               # active→done: fires when every release under it is `released`

  release:
    path: "docs/04_memory/planning/rl-{release-line}/{id}.md"   # folder = the release-line's id; the field holds its version (bug-163)
    id_pattern: "{kind}-{version}"      # dl-092: minor-v0.3, patch-v0.2.2 (ids added earlier are immutable)
    amendable: true                     # dated notes and corrected facts, e.g. `## Scope changes` (approver ruling 2026-10-12, task-230)
    states:
      sequence: [ draft, planning, in-development, releasing, released ]
      gates:
        planning: { reject: draft }     # approve: planning→in-development, the approval of release-planning's commit-backlog (bug-506)
      # draft→planning: memory.submit; in-development and releasing are workflow-phase transitions (no CLI verb)
      waiting: [ in-development, releasing ]

  task:
    path: "docs/04_memory/{release}/{id}.md"
    id_pattern: "task-{n}-{slug}"
    amendable: true
    states:
      sequence: [ draft, pending, backlog, in-progress, in-review, approved, done ]
      gates:
        pending:   { reject: draft }        # approve: pending→backlog · reject: →draft
        in-review: { reject: in-progress }  # approve: in-review→approved · reject: →in-progress
      waiting: [ backlog, approved ]        # backlog→in-progress (dev-loop starts);
                                            # approved→done (dev-loop finalizes)
      returns: { in-progress: backlog }     # memory park: a started task goes back to the backlog (dl-110)

  adr:
    path: "docs/04_memory/design/adrs/{id}.md"
    id_pattern: "adr-{n}-{slug}"
    amendable: true    # dated correction notes only; a changed decision is a new ADR (dl-108 A3, task-158)
    states:
      sequence: [ draft, pending, accepted, superseded ]
      gates:
        pending: { reject: draft }      # approve: pending→accepted · reject: →draft
      waiting: [ accepted ]             # accepted→superseded: triggered by a later ADR's `supersedes:`

  decision-log:
    path: "docs/04_memory/design/dls/{id}.md"
    id_pattern: "dl-{n}-{slug}"
    amendable: true
    states:
      sequence: [ draft, in-discussion, ready ]
      gates:
        in-discussion: { reject: draft }  # approve: in-discussion→ready · reject: →draft
      waiting: [ ]                         # `ready` is terminal (record-with-approval, mirrors adr/tech-spec).
                                          # in-develop/done removed per dl-017 (task→DL back-reference never implemented)

  retrospective:                             # dl-196, spec-021
    path: "docs/04_memory/design/dls/{id}.md"  # the decision-log folder: a document's type is its frontmatter's
    id_pattern: "retro-{version}"
    amendable: true
    states:                                  # the decision-log machine
      sequence: [ draft, in-discussion, ready ]
      gates:
        in-discussion: { reject: draft }     # approve: in-discussion→ready · reject: →draft
      waiting: [ ]

  tech-spec:
    path: "docs/04_memory/design/specs/{id}.md"
    id_pattern: "spec-{n}-{slug}"
    amendable: true
    states:
      sequence: [ draft, pending, approved, superseded ]
      gates:
        pending: { reject: draft }      # approve: pending→approved · reject: →draft
      waiting: [ approved ]             # approved→superseded: triggered by a later spec's `supersedes:`

  bug:
    path: "docs/04_memory/bugs/{id}.md"
    id_pattern: "bug-{n}-{slug}"
    amendable: true
    states:
      sequence: [ draft, open, triaged, planned, in-progress, in-review, resolved, closed ]
      gates:
        open:      { reject: closed }        # approve: open→triaged · reject: →closed (wontfix/dup)
        triaged:   { reject: closed }        # dl-123 (A): wontfix after triage · forward edge stays verb-less (waiting)
        planned:   { reject: closed }        # dl-123 (A): wontfix before the fix starts · forward edge stays verb-less (waiting)
        in-review: { reject: in-progress }   # approve: in-review→resolved · reject: reopen →in-progress
        resolved:  { reject: in-progress }   # approve: resolved→closed · reject: reopen →in-progress
      waiting: [ triaged, planned ]          # triaged→planned (release-planning schedules it);
                                             # planned→in-progress (dev-loop starts the fix)
      returns: { in-progress: planned }      # dev-loop's park sync: the fix task is parked (dl-110 P2)

  plan:                                      # dl-019
    path: "docs/05_plans/{scope}/{id}.md"
    id_pattern: "{workflow}-{phase}-plan"
    amendable: true
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]                    # active→done: fires once the phase's produces:/checks hold

  service:                                   # dl-088
    path: "docs/04_memory/services/{id}.md"
    id_pattern: "svc-{n}-{slug}"
    amendable: true
    states:
      sequence: [ draft, pending, active ]
      gates:
        pending: { reject: draft }           # approve: pending→active (the approver ran `verify`) · reject: →draft
      waiting: [ ]                           # `active` is terminal; retirement is memory.deprecate

  change-proposal:                           # dl-132
    path: "docs/04_memory/change-proposals/{id}.md"
    id_pattern: "cp-{n}-{slug}"
    amendable: true
    states:
      sequence: [ draft, in-analysis, accepted, scheduled ]
      gates:
        in-analysis: { reject: draft }       # approve: in-analysis→accepted (vision-change's impact analysis) · reject: →draft
      waiting: [ accepted ]                  # accepted→scheduled: vision-change's schedule step, which stamps `release`
```

`triaged` and `planned` are the first states in any machine that are **both** in `waiting` and keys
in `gates` — the case the *Which verb drives each forward edge* rules above already allow: the
forward edge stays verb-less, and `reject` is a manual decline to `closed`, behind the same
authority check as every other gate. The ruling lives in the `Reason:` block and in
`rejection_reason`, as for `open → closed`.

Every one of these preserves the file's legal-transition set. Verification for the two
multi-target cases the old graph left ambiguous: old `task in-review: [ approved, in-progress ]` →
`approve`=approved, `reject`=in-progress; old `bug in-review: [ resolved, in-progress ]` →
`approve`=resolved, `reject`=in-progress; old `bug resolved: [ closed, in-progress ]` →
`approve`=closed, `reject`=in-progress; old `bug open: [ triaged, closed ]` → `approve`=triaged,
`reject`=closed. All now unambiguous by construction.

## Consequences

- **DELIBERATE BEHAVIOR CHANGE — the default machine loses its `rejected` state.** The current default
  is a five-value machine `draft → pending → approved/rejected → deprecated` in which `rejected` is a
  **real, frontmatter-visible status** with its own re-open edge (`rejected → draft`). Migrating it to
  `sequence: [draft, pending, approved]` + `gates: { pending: { reject: draft } }` collapses that:
  `memory.reject` from `pending` now writes `status: draft` **directly**, and **no document ever
  records `status: rejected` again.** This is a genuine change to what appears on disk, not a cosmetic
  rename — REQ-STATE-08's wording (`draft → pending → approved/rejected → deprecated`) describes the
  *old* behavior and must be reconciled. The rejection is **not** lost: its reason lives in the `wf(...): reject ...` git commit
  body (approver identity + reason, per P1.7), just no longer as a status value.
- **`adr` and `tech-spec` drop their `rejected` state the same way.** They currently expose an explicit
  `rejected → draft` re-open loop; the new `gates.pending.reject: draft` preserves the re-open (you land
  back on `draft`, ready to resubmit) while removing the intermediate visible `rejected` status —
  identical trade-off to the default machine.
- **`initial:` is retired.** The old machines carried an explicit `initial:` field; the new format
  derives it as `sequence[0]`, so `memory.add`'s starting state is read from the chain head.
- **State can be validated from `memory.yaml` alone.** `approve`/`reject`/`submit` targets are now
  fully determined by the schema, so the validator no longer needs Workflow-step context to know which
  edge a verb takes. Workflow `fallback.set_state` values must be *consistent with* (not independently
  choose) the type's `gates.<state>.reject`.
- **Consumers that must change with this spec:** the state-machine validator (parses
  `sequence`/`gates`/`waiting` instead of `transitions`), the ID engine (unchanged — still reads
  `path` + `id_pattern`), and `memory.yaml` itself (rewritten to this encoding). Any doc citing the
  old `transitions` shape (REQ-STATE-08, the P1.8 BDD) is downstream of this spec.
- **`decision-log`'s worked example follows `dl-012-decision-log-state-machine` as reduced by
  `dl-017-decision-log-remove-delivery-states`.** `dl-012` gave the DL its own machine; `dl-017`
  (approved) removed the `in-develop`/`done` delivery states — the task→DL back-reference they
  presupposed was never implemented — leaving `draft → in-discussion → ready (→ deprecated)`, a
  record-with-approval lifecycle mirroring `adr`/`tech-spec`. The block above reflects the reduced machine.

## Process Notes

Grounded in the current `.wingfoil/memory.yaml` (source of every path, id_pattern, and legal
transition here), `docs/02_requirements/03_sard/03_state-context.md` (REQ-STATE-01/-02/-08), and P1.13.

**Revision (2026-09-29) — the `release` id pattern, the `{kind}` and frontmatter tokens, the slug's
dots, the per-action override, two `bug` decline edges, and the `plan` and `service` types.** Written
in v0.2.2 `release-planning/identify-specs` (`release-planning-rel-v0.2.2-plan` step 5), ahead of the
tasks and configuration changes that implement it:

- **`release`: `id_pattern: "{kind}-{version}"`**, the `{kind}` token and the optional `patch-of`
  field (`dl-092` Q1 (A), approve commit `864d8bdf`). `dl-092` proposed a `patch-{version}` form;
  the `kind` field that lets one pattern serve both is the implementation the approver chose on
  2026-09-29, and `memory.yaml` already carries it (`92908e8c`). The five `minor-*` ids predate it
  and are immutable.
- **Token sources** (`dl-107`, ratified S1 (a), S2 (a)+(c), S3 (a)). The `{version}` row previously
  read "supplied by the workflow or `--version`". No such option existed (`wingfoil memory add --help`
  on `wingfoil@0.2.1` lists `--type`, `--title`, `--tags`), so any token other than `{n}` and `{slug}`
  failed with `missing value for token`. The table now names where each token's value comes from,
  and `{slug}` keeps version dots. Until the `dl-107` task lands, the code still behaves as that
  decision-log's reproduction shows.
- **`bug`: `triaged` and `planned` gain `reject: closed`** (`dl-123` (A)(i), approve commit
  `34fb30c9`). This is a configuration change to `memory.yaml`, and no engine change is needed,
  because the schema already allowed a state to be both `waiting` and gated. Landed in
  `memory.yaml` 1.5 by `task-114-bug-decline-edges-from-triaged-and-planned`.
- **`plan`** (`dl-019`) was missing from the worked examples. Since `dl-019` the Context listed eight
  types while this block showed seven. **`service`** (`dl-088`, route (a) out of flow, state machine
  (a)) is added with it. Its frontmatter fields belong to its template, not to this spec.

Edited in place — no supersede, no state change, and no `version:` bump, because tech-specs carry no
`version:` field (`dl-047`) — per the precedent `spec-015`'s revisions set.

**Revision (2026-09-29, `task-124-the-service-memory-type`) — `service` lands in `memory.yaml`.** The
approver replaced `dl-088`'s route (a), out of flow, with a task in the v0.2.2 dev-loop
(`dev-loop-rel-v0.2.2-plan` §2), so the bullet above that says "route (a) out of flow" describes the
plan of 2026-09-29, not how it landed. `memory.yaml` 1.5 → 1.6 declares `service` exactly as the
worked example above, with `template.file: "memory/templates/service.md"` — relative to the
configuration root, per `TemplateConfig`'s `file` comment and `bug-156` — and not the
`.wingfoil/memory/templates/service.md` spelling `dl-088` quotes. The worked-examples caveat that the
file "has no `service` type" until then, and the matching "`dl-088` caveat" in the verification
paragraph, are removed; the Context's type list now says where `service` is declared. No schema,
field or edge changes. Edited in place, as the revision above; **pending the approver's sign-off at
`task-124`'s review.**

**Revision (2026-09-30, `task-128-allocate-element-ids-highest-number-ref-across-folder`) — the
counter scans every ref and every folder.** `dl-101` (`ready`, direction (a)) replaces "the
filesystem is the source of truth" in the counter algorithm: the number is the highest taken on any
local branch, remote-tracking ref, `HEAD` or the working tree, plus one. Step 1 no longer treats the
other `path` placeholders as literal values: they are wildcards, which is the fix for `bug-162` (a
`task`'s counter restarted at `1` in every `{release}` folder). The code had also never followed the
old step 5: it counted the matching files rather than taking their maximum (`bug-087`). This baseline
reads more than `HEAD`, so it is declared in the `command-baseline` directive (`dl-080`, `dl-101`
Action 3). Remote reservation (`dl-101` §2 (b)) is not part of it. Step 3 names only the `{n}`-family
tokens the code accepts (`{n}`, `{nn}`, `{nnn}`). `{n:N}` stays in the placeholder table, but
`idPatternIssues('task-{n:3}-{slug}')` reports it as a malformed token, a gap that predates this
revision. Edited in place, as the revisions
above, with no `version:` bump (`dl-047`); **pending the approver's sign-off at `task-128`'s review.**

**Revision (2026-10-01, `task-127-add-memory-amend-id-reason-approver-gated-verb`) — the per-type
`amendable` key.** `dl-108` (`ready`) adds `memory amend`, and its A3 leaves the choice of which
types may be amended to the approver, per type, in `memory.yaml`; its Action 2 asks this spec for the
key. `MemoryTypeEntry` gains `amendable: z.boolean().optional()`, absent meaning `false`, described in
the paragraph after the Zod block. The worked examples carry `memory.yaml` 1.7's values, as the approver ruled
at `task-127`'s review (2026-10-01, ruling (a)): `true` for `tech-spec`, `decision-log`, `service`,
`task`, `bug` and `plan`; `false` for `adr` (`dl-108` A3), `release` and `release-line`. The
`wingfoil init` scaffold follows the same rule for the types it declares (ruling (c)). Edited in place, with no `version:` bump
(`dl-047`); pending the approver's sign-off at `task-127`'s review.

**Revision (2026-10-02, `task-168-accept-declared-not-applicable-value-required-fields-explicit`) —
`template.frontmatter.not_applicable_allowed`.** `dl-124` (`ready`; Q1 (A), Q2 (a), Q3 (ii)) lets a
type declare which required fields accept a not-applicable value; its Action 2 asks this spec for the
declaration. `TemplateConfig.frontmatter` gains the optional list, described in the paragraph after
the `amendable` one, with its two semantic checks (a member of `required`; never `title`). At the
approver's ruling of 2026-10-02 (`task-168` re-review, `bug-147`) it also gains `lists`, the required
fields whose value is a list, with the same two checks. This
repository's `memory.yaml` 2.0 declares `not_applicable_allowed: [ pillar, requirements ]` on
`release` (`dl-124` Action 4, approver ruling 2026-10-02), and `lists: [ features ]`. `features` is
not in `not_applicable_allowed`: as a declared list field, an explicit `[]` already says "none"
(`spec-010`). The same commit
moved `version` from 1.9 to 2.0, not 1.10. `version` is a number, compared numerically, and YAML
reads `1.10` as 1.1, below 1.9 (approver ruling, `task-168` review). Edited in
place, with no `version:` bump (`dl-047`); pending the approver's sign-off at `task-168`'s review.

**Revision (2026-10-02, `task-153-reconcile-req-state-08-p1-13-scenario-memory`) — reserved type
names, and the reconciliation § Consequences asked for.** `bug-177`: the paragraph after `version`'s
reserves the three configuration commit scopes as type names. `bug-052`: § Consequences said
REQ-STATE-08's wording "must be reconciled"; REQ-STATE-08 and its P1.13 scenario now name this spec's
default machine, so that bullet records history, not an open debt. `dl-072` (A) + S1: the `wingfoil
init` scaffold keeps the shared `defaults` block and shows a commented per-type `states:` example on
`bug`, which `spec-011` states. No field, edge or worked example changes. Edited in place, with no
`version:` bump (`dl-047`); pending the approver's sign-off at `task-153`'s review.

**Revision (2026-10-02, `task-158-reconcile-adr-001-adr-010-node-22-floor`) — `adr` is amendable.**
At the approver's ruling of 2026-10-02 this repository's `memory.yaml` 2.2 declares `adr`
`amendable: true`, and the `wingfoil init` scaffold follows. `dl-108` A3 counts "facts that later
evidence corrected, and dated revision notes" as amendments and only a change to the decision itself
as a new element; the worked example and the `amendable` paragraph now say so. Edited in place, with
no `version:` bump (`dl-047`); pending the approver's sign-off at `task-158`'s review.

**Revision (2026-10-02, `task-162-fire-supersedes-trigger-superseding-element-approval`) — the
`supersedes:` trigger.** The `waiting` row and the worked `adr`/`tech-spec` examples named an engine
trigger that nothing implemented (`dl-065`, `ready`; Q1.1 chose to build it, fired on the superseding
element's `approve`). The paragraph after "`deprecated` is implicit" states the rule. No schema field
changes. Edited in place, with no `version:` bump (`dl-047`); pending the approver's sign-off at
`task-162`'s review.

**Revision (2026-10-02, `task-163-implement-date-author-id-tokens-edit-frontmatter-through`) — the
`{date}`, `{author}` and `{n:N}` tokens are implemented.** The placeholder table declared all three, and
`memory add` implemented none of them (`bug-158`, `bug-176`). The `{date}` row now names its source
precisely: the author date git records for the add commit, which is the system clock unless
`GIT_AUTHOR_DATE` is set. It is read once per add, and the add commit is pinned to it, so a run can be
reproduced by fixing that variable (the `determinism` directive) and the id always matches its own
commit's date. The `{author}` row now follows the author identity `memory add` already resolves and
pins on its commit (`GIT_AUTHOR_NAME`, then `author.name`, then `user.name`; `task-132`), not
`user.name` alone. The `{n}` row said "no padding" while the engine has always padded `{n}` to three
digits, the width every id in this repository carries; the row now states the engine's behaviour, and
`{n:1}` is the way to get no padding. Counter step 3 drops its note that `{n:N}` is not implemented.
Edited in place, with no `version:` bump (`dl-047`); pending the approver's sign-off at `task-163`'s
review.

**Revision (2026-10-05, `task-164-file-new-release-under-folder-siblings-use`) — `release`'s path
folder is the release-line's id.** The worked example gave `release` the path
`planning/{release-line}/{id}.md`, filled from the `release-line` field, which holds the
release-line's version (`v1`), while every release in this repository sits under the release-line's
id, `planning/rl-v1/` (`bug-163`). The example now reads `planning/rl-{release-line}/{id}.md`, as
`memory.yaml` 2.3 does, and the paragraph on `path` placeholders says that a placeholder may share a
segment with literal text; counter step 1 says that such a placeholder's wildcard starts inside its
segment. The field keeps its meaning, so no release document moves. No schema
field, token or edge changes. Edited in place, with no `version:` bump (`dl-047`); pending the
approver's sign-off at `task-164`'s review.

**Revision (2026-10-05, `task-251-add-the-format-key-to-the-config-workflow-directive-and-template-schemas-check-it-in-the-loaders-and-write-it-in-the-init-scaffold`)
— the `format` key (`dl-149`).** The top-level shape gains the optional `format` key, the Zod listing
its field, and a paragraph after `version`'s gives its default (absent = 1), its bump rule, the
newer-format refusal and the same key in a Memory template's frontmatter. `version`'s comment, which
called it the "config-file format version", now calls it the content revision (`dl-047`). Every file
valid before stays valid. Edited in place, with no `version:` bump (`dl-047`); pending the approver's
sign-off at `task-251`'s review.

**Revision (2026-10-05, `task-180-add-memory-park-declared-returns-edge-optional-per`) — `returns` and
`limits`, per `dl-110` (`ready`; P1 (a), P3 (a), approve `6d12740d`).** The `StateMachine` sub-schema
gains two optional keys next to `gates` and `waiting`: `returns`, a declared return edge to an earlier
state that `memory park` takes, and `limits`, a per-state WIP limit enforced by the verb that enters
the state. The field table, the verb list and the semantic validation say so, and the worked `task`
example declares `returns: { in-progress: backlog }`, as this repository's `memory.yaml` 2.5 does.
Every file valid before stays valid. The `sequence[0]` rule of the field table is unchanged; `memory
add` now follows it (`bug-214`). Edited in place, with no `version:` bump (`dl-047`); pending the
approver's `memory amend` at `task-180`'s review.

**Revision (2026-10-06, `task-257-check-the-format-key-on-memory-elements-and-on-memory-amend-s-template-read`)
— the `format` of an element (`dl-149`, `bug-241`, `bug-243`).** The paragraph on the template's `format`
gains the element rule: an element keeps its template's `format` (the approver's ruling at `task-251`'s
review) and reads with `MEMORY_TEMPLATE_FORMAT`; a newer one is refused by the transition verbs and
`memory amend` (as `HEAD` records it or as the working tree would commit it) and by `memory history` for
the element it is asked about, and is reported, not refused, by the scans (`memory search`, a lookup
passing it, the snapshot at a commit); `memory amend` reads the committed template with `memory add`'s
check. No schema field, token or edge changes, and every file valid before stays valid. Edited
in place, with no `version:` bump (`dl-047`); pending the approver's `memory amend` at `task-257`'s
review.

**Revision (2026-10-07, `task-205-rewrite-dev-loop-yaml-v1-5-red`) — `bug` declares a return edge.** The
example's `bug` block gains `returns: { in-progress: planned }`, as this repository's `memory.yaml` 2.6
does: when `dev-loop` parks a fix task (`dl-110` P2), the linked bug is synced back
`[in-progress → planned]`, and that hop must be an edge of the bug machine (`isMachineEdge`) for the
audit to accept it. No key, rule or diagnostic changes; `returns` already allowed any type to declare
a return edge (`dl-110` P1 (a)). Edited in place without a supersede or a state change (`dl-047`);
pending the approver's `memory amend` at `task-205`'s review.

**Revision (2026-10-09, `task-212-add-change-proposal-memory-type-startable-vision-change`) — the
`change-proposal` type.** `dl-132` Q1 (a): a change to the vision, of which a feature request is a case
(`kind: feature | vision`), is a Memory element of its own. `memory.yaml` 2.7 declares it exactly as the
worked example above, with `template.file: "memory/templates/change-proposal.md"`, required
`[title, kind]` and `amendable: true`; the Context's type list names it as the tenth. Its machine uses only
existing keys: `in-analysis` is the gate (reject → `draft`), and `accepted → scheduled` is a `waiting`
edge driven by the `vision-change` workflow's `schedule` step, not by a CLI verb. No key, rule or
diagnostic changes, and no source file names the type (REQ-SYS-04's fit criterion). Edited in place
without a supersede or a state change (`dl-047`); pending the approver's `memory amend` at `task-212`'s
review.

**Revision (2026-10-10, `task-274-count-wip-limit-holders-across-every-ref-and-exempt-reject-and-returns-edges-from-the-limit`) —
where `limits` holders are counted, and which edges are exempt.** `dl-156` (`ready`, approve `f3354102`):
Q1 (a), the holders of a limited state are counted at the decided commit and at every local and
remote-tracking branch tip, so parallel task branches see each other's holders; a tip's copy counts
only when that ref changed the element's `status` since its merge-base with the decided commit,
otherwise the decided commit's copy does (approver ruling 2026-10-11, option (a), at `task-274`'s
review: "most advanced wins" kept a parked holder counted from a stale branch and hid a rejected one
behind an older copy; among several changed copies the most advanced wins); Q2 (i), a `reject` along a `gates` reject edge and a `park` along a
`returns` edge take no slot check. The `limits` row says both. No key, rule or diagnostic changes.
Edited in place without a supersede or a state change (`dl-047`); pending the approver's `memory amend`
at `task-274`'s review.

**Revision (2026-10-12, `task-230-add-waves-governance-resweep-growth-threshold-release-process`) — `release` is
amendable.** Approver ruling D3 of 2026-10-12, revising `task-127`'s value for `release` as `task-158` did for
`adr`: dated notes and corrected facts are amendments (`dl-108` A3), here the rows a wave's re-plan adds to the
release's `## Scope changes` and its `backlog_committed` (`dl-100` §2). The example above follows this
repository's `memory.yaml` 3.2; `release-line` stays `false`, and so does the `amendable` rule itself (no
default, read at `HEAD`). The same version declares, `[AUTHORING]` and so outside this schema's fixed keys
(every node passes unknown keys through), the release's optional `fields` (`backlog_committed`, `waves`), its
`growth_threshold` (`dl-100` §3 (a), in force from v0.4) and the task's `fields.wave`; the `init` scaffold's
`release` is amendable too (`src/storage/templates.ts`). Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend` at `task-230`'s review.

**Revision (2026-10-12, `task-277-sweep-scheduled-change-proposals-into-the-release-s-features-at-define-scope-and-narrow-schedule-to-its-own-stamps`)
— the `change-proposal` example's `waiting` comment.** Approver ruling 2026-10-10 (item 5 on `task-212` decision 4):
`vision-change`'s `schedule` stamps the element's `release` and the sequencer entry only, and the release's
`features:` gain the change at `release-planning`'s `define-scope`. The worked example's comment now says the
`schedule` step stamps `release`, as this repository's `memory.yaml` 3.3 does. No key, rule or diagnostic
changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`
at `task-277`'s review.

**Revision (2026-10-12, `task-279-let-memory-amend-accept-a-release-added-before-dl-092-which-carries-no-kind-field`) —
`template.frontmatter.exempt`.** `memory amend` refused every release added before `dl-092` (`minor-v0.1` …
`minor-v1.0`), which carry no `kind:` by design, although `release-planning`'s `define-scope` check exempts them
from that field (`bug-342`). `TemplateConfig.frontmatter` gains the optional `exempt` mapping, described in the
paragraph after the `lists` one, with the same two semantic checks on its keys. This repository's `memory.yaml`
3.5 declares `exempt: { kind: [ minor-v0.1, minor-v0.2, minor-v0.3, minor-v0.4, minor-v1.0 ] }` on `release`.
Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at
`task-279`'s review.

**Revision (2026-10-30, `task-313`, the task validating `memory.yaml` id patterns and type paths)
— a type's `path` and `id_pattern` are checked at load, and a past revision's `format` in history.** Approver
design gate of 2026-10-30, D1 (a) – D5 (a). `bug-360`: the `path` paragraph of `MemoryTypeEntry` states that an
absolute pattern or a `.`/`..` segment is refused at load, with its two messages. `bug-216`: the per-action
override paragraph states that a type's own `id_pattern` is checked at load by `idPatternIssues`, as an
override is. `bug-262`: the element-`format` paragraph states that a past revision in a newer format is an
unreadable revision for `memory history` and a refusal for a strict reader. Both load-time checks are
`E_VALIDATION`, exit `1`, like every other refusal of this schema; `src/storage`'s path guards stay as defence
in depth. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory
amend` at `task-313`'s review.

**Revision (2026-12-20, `task-394-enforce-declared-frontmatter-value-sets-and-emit-the-declared-e-invalid-codes`) —
the `values` key and the schema's error codes (`bug-195`, `bug-205`).** Edited in place without a supersede or a state
change (`dl-047`).

**Revision (2026-12-20, `task-395-allocate-ids-and-file-names-safely-the-8-digit-date-counter-a-known-release-line-a-bounded-slug-subject-only-wf-commits`) —
the counter's highest number, the slug's bound and the `references` key (`bug-215`, `bug-277`, `bug-229`, `dl-189`).**
Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-12-20, `task-399-keep-storage-inside-its-bounds-confinement-below-git-and-built-in-dirs-the-snapshot-without-the-run-registry-a-deterministic-batched-cat-file-failure`) —
the in-root locations off-limits to Memory documents and the run log (`bug-279`).** Edited in place without a
supersede or a state change (`dl-047`).

**Revision (2026-12-26, `task-402`) —
side states, the finalize target and the gated release (`dl-224`, `bug-334`, `bug-506`).** The key is optional and an older
build ignores it, so the file kind's `format` is not raised.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-402`'s
design gate.

**Revision (2026-12-26, `task-406`) —
the `retrospective` type (`dl-196`, `spec-021`).** No key of the schema changes.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-406`'s
design gate.

**Revision (2027-01-01, `task-420`) —
the `{<field>}` row names `--set`, and says what `--field` does (`dl-197`).** No key of the schema changes. Edited in
place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-420`'s design gate.

**Revision (2027-01-02, `task-403`, `task-409`) — the frozen states (`dl-184`) and the `deprecate` key (`dl-220` Q1
(a)).** The key is optional and an older build ignores it, so the file kind's `format` is not raised; the frozen states
are read from `gates` and `waiting`. Edited in place without a supersede or a state change (`dl-047`), by the approver's
`memory amend` at the tasks' design gates.
