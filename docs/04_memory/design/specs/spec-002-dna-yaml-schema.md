---
id: spec-002-dna-yaml-schema
type: tech-spec
title: "dna.yaml schema (DnaYaml)"
status: approved
scope: ".wingfoil/dna.yaml"
supersedes: ""
tmpl_version: 260703   # Orignal template version
---

## Context

`dna.yaml` is the **Project DNA** configuration file (P2.4). It is a structural map of the project —
`project` identity, `modules`, `stacks` (technologies + methodologies), `team` (members / agents /
roles), and `paths` — that lets humans and agents navigate the project without full codebase scans.
WingFoil manages its own development, so the authoritative live instance is
`.wingfoil/dna.yaml` at the repository root (moved there from `docs/self/.wingfoil/dna.yaml` by
`task-111`).

Without a single shared schema definition, the CLI and the MCP server would each re-implement parsing
and validation of this file, and they could drift — a divergence forbidden by **REQ-SYS-05** (one
behaviour behind both surfaces). This spec pins the **DnaYaml** Zod schema that validates the file at
load time and is shared verbatim by:

- `wingfoil dna show` / `wingfoil dna set` — display and mutate the DNA map (P2.4).
- `wingfoil paths [category]` — query the `paths` section by category (P2.5).
- MCP Resource `wingfoil://dna` — read-only exposure of the same parsed structure (REQ-SYS-05).
- Any engine resolving role-to-directive bindings — role **names** are consumed from `team.roles`
  (see [Role binding](#role-binding-req-sys-08) below).

The schema is deliberately **project-shape-agnostic**: `stacks` holds flat, generically-shaped lists
rather than fixed per-surface keys, so the same schema fits a CLI tool, a web service, a GUI app, or a
batch job — not only WingFoil's own CLI+MCP shape.

## Specification

`DnaYaml` is the top-level Zod object. The TypeScript type is derived exclusively via
`z.infer<typeof DnaYaml>` — no hand-written duplicate `interface`. Every object node but `Paths` is
declared with `.passthrough()` (forward-compat convention; `Paths` declares its extra keys with a typed
catchall, [Categories](#categories-p25)): unknown keys are **preserved, not stripped**, so a file
written by a newer WingFoil version stays loadable by an older client, with validation still
succeeding.

### Top-level fields

| Field      | Type        | Required | Provenance                | Notes                                                          |
|------------|-------------|----------|---------------------------|----------------------------------------------------------------|
| `version`  | `number`    | yes      | [AUTHORING]               | Content revision (e.g. `1.1`, `dl-047`). `z.number().positive()`. |
| `format`   | `integer`   | no       | [SPEC: dl-149]            | The file's format; absent = `1`. See *`format`* below.         |
| `project`  | `Project`   | no       | [AUTHORING]               | Identity/strategy block; `north_star` is its one [SPEC] field. |
| `modules`  | `Module[]`  | yes      | [SPEC: P2.4]              | Ordered list of project modules.                               |
| `stacks`   | `Stacks`    | yes      | [SPEC: P2.4]              | Technologies + methodologies, as flat generic lists (see below). |
| `team`     | `Team`      | yes      | [SPEC: P2.4 / REQ-SYS-08] | Members, agents, and the canonical role catalogue.             |
| `paths`    | `Paths`     | yes      | [SPEC: P2.5]              | Resource path categories queried by `wingfoil paths`.          |

`conventions` is **not** a top-level field of `DnaYaml` — the "how we work" rules it used to hold now
live in `.wingfoil/directives/custom/` (see [Consequences](#consequences) for the value-by-value
mapping).

### Zod definition

```typescript
import { z } from "zod";

// Per-collection NAME UNIQUENESS. Entries of a collection are addressed by `name`
// (`dna update team.members.roberto.roles --value …`, dl-081 + dl-082-cli-parameter-shape), so two
// entries sharing one makes the address ambiguous — and the ambiguity would reach every reader that
// looks an entry up by name (resolveRoleHolders, the role bindings), not only the write verbs.
// Enforced here rather than in each verb so a violating document fails to LOAD, the same way Team's
// referential check below does. [SPEC: dl-081]
function uniquelyNamed<T extends z.ZodType>(entry: T): z.ZodArray<T> {
  return z.array(entry).superRefine((value, ctx) => { /* one issue per repeated `name` */ });
}

const Project = z.object({
  name:        z.string().optional(),
  description: z.string().optional(),
  license:     z.string().optional(),
  repository:  z.string().optional(),
  methodology: z.string().optional(),
  north_star:  z.string().optional(),   // [SPEC] Product Brief North Star / REQ-SYS-07
}).passthrough();

const Module = z.object({
  name:        z.string(),              // [SPEC: P2.4]
  description: z.string().optional(),   // [AUTHORING]
  path:        z.string().optional(),   // [AUTHORING]
}).passthrough();

// A technology in use. `category` is a FREE STRING, not a fixed enum — e.g. language, runtime,
// framework, library, testing, protocol, sdk, storage, distribution, versioning, and (for other
// project shapes) database, ui_toolkit, ci_cd, … This is what keeps the schema flexible across
// project shapes. [SPEC: P2.4] values ← Product Brief §Technical Stack; list/entry shape [AUTHORING].
const TechEntry = z.object({
  name:     z.string(),
  category: z.string(),
  version:  z.string().optional(),
  notes:    z.string().optional(),
}).passthrough();

// A practice/methodology in use. `phase` is a free string naming the workflow phase it is scoped to
// (e.g. inception, specification, delivery) when applicable; omitted when project-wide. [AUTHORING].
const MethodologyEntry = z.object({
  name:  z.string(),
  phase: z.string().optional(),
  notes: z.string().optional(),
}).passthrough();

// stacks replaces the old fixed-key tech_stack (cli/mcp/testing sub-objects). Both lists are
// optional so a minimal project may declare technologies without methodologies (or vice versa).
const Stacks = z.object({
  technologies:  uniquelyNamed(TechEntry).optional(),  // [SPEC: P2.4] (values) / [AUTHORING] (shape)
  methodologies: uniquelyNamed(MethodologyEntry).optional(), // [AUTHORING]
}).passthrough();

const TeamMember = z.object({
  name:  z.string(),
  email: z.string().optional(),
  roles: z.array(z.string()),           // role names → validated against team.roles[].name
}).passthrough();

const AgentEntry = z.object({
  // name + email are the agent's commit identity, written as `Co-Authored-By: <name> <<email>>`
  // (git-conventions §7, dl-117 Q2 (c)): the name may not hold `<`, `>` or a line break, and the
  // optional email is one address, local@domain.tld, with no whitespace or angle brackets — by default
  // the address the agent's vendor publishes for co-authorship, or a project-owned machine account;
  // on GitHub's noreply domain only the id-qualified <id>+<login>@users.noreply.github.com. [AUTHORING]
  // Neither half may be one the attribution audit rejects (bug-261): the name is not empty or blank, and
  // the email has no attributionEmailIssue — git's guessed `.(none)` domain, a parenthesis in the
  // top-level domain, an RFC 2606 reserved TLD, or one of RFC 2606's reserved second-level domains
  // (example.com, example.net, example.org) or a subdomain of one. That is the rule isValidAttribution applies after its
  // non-empty base check (src/validation/identity.ts), shared, not restated: an identity this schema
  // accepts is one the audit accepts. [SPEC: REQ-SEC-02, dl-158]
  name:               z.string().refine(isTrailerSafeName).refine(not(isBlankIdentityName)),
  email:              z.string().regex(AGENT_EMAIL_RE).refine(isIdQualifiedGitHubNoreply)
                        .superRefine(noAttributionEmailIssue).optional(),
  executes_as:        z.array(z.string()),
  approval_authority: z.boolean().optional(),  // always false — agents never approve (REQ-SYS-08)
  // The adapter manifest that says HOW the agent is launched: its basename under
  // .wingfoil/agents/{built-in,custom}/, held to the shared id class [a-z0-9-.] (spec-009 §1).
  // Optional — an agent without one can be named but not launched. [SPEC: spec-016 §2.1]
  adapter:            z.string().refine(isIdPiece).optional(),
}).passthrough()
  // An entry with an adapter can be launched by `agent execute`, so its commits carry its trailer: it must
  // declare an email (dl-158 Rule 2 (ii)); the issue is reported at `email`. [SPEC: dl-158]
  .superRefine(adapterRequiresEmail);

const RoleEntry = z.object({
  name:        z.string(),              // [SPEC: REQ-SYS-08] canonical role name
  description: z.string().optional(),   // [AUTHORING]
  human_only:  z.boolean().optional(),  // [SPEC: dl-202 item 1] no agent executes the role (Human-only roles)
}).passthrough();
  // A `coordinator` entry (dl-203 D2, Q3 (a)) is an ordinary RoleEntry: no field and no rule of its own
  // (Role binding, The coordinator role).

const Team = z.object({
  members: uniquelyNamed(TeamMember),   // [SPEC: P2.4]
  agents:  uniquelyNamed(AgentEntry).optional(),  // [AUTHORING] agent execution model
  roles:   uniquelyNamed(RoleEntry),    // [SPEC: REQ-SYS-08] canonical role catalogue
}).passthrough();

// paths: category name → list of path strings. Fixed category names per P2.5 / X_cli-cmds.md,
// but tolerant of extra categories via passthrough. `runs` holds EXACTLY one directory, the run
// log. [SPEC: spec-016 §4.1]
const Paths = z.object({
  sources:    z.array(z.string()).optional(),
  tests:      z.array(z.string()).optional(),
  docs:       z.array(z.string()).optional(),
  config:     z.array(z.string()).optional(),
  governance: z.array(z.string()).optional(),
  runs:       z.array(z.string()).length(1).optional(),
  health:     z.array(z.string()).length(1).optional(),
}).catchall(z.array(z.string()));   // a project's own category: an ordered string[] (Categories)

export const DnaYaml = z.object({
  version: z.number().positive(),
  format:  formatField(DNA_YAML_FORMAT),   // optional positive integer ≤ the format this build reads
  project: Project.optional(),
  modules: uniquelyNamed(Module),
  stacks:  Stacks,
  team:    Team,
  paths:   Paths,
}).passthrough();

export type DnaYaml = z.infer<typeof DnaYaml>;
```

### `format`

`version` is the file's content revision (`dl-047`); `format` (`dl-149`) is the format the file is
written in. It is optional and an absent key reads as format `1`, so a file written before the key
existed loads unchanged. A value that is not a positive integer is a schema error on `format`
(`E_INVALID_DNA_YAML_SCHEMA`). `dna.yaml`'s format is bumped **only** on a backward-incompatible change of its shape;
an additive, optional field does not bump it. The highest format this build reads is
`DNA_YAML_FORMAT` (`1`), declared once in `src/validation/format.ts` beside every other file kind's. A
file whose `format` is higher is refused by the loader **before** the structural pass, as the one issue
`E_INVALID_FORMAT` on `format`, exit `1` (`spec-005` §1; `spec-009` §3), message
`this file is written in format <N>; this WingFoil reads up to format <M>: upgrade WingFoil`. `dna set`
cannot write a format this build does not read: the post-edit validation refuses it. `wingfoil init`
writes `format: <current>`.

### `stacks` — why a generic list

The old `tech_stack` object used fixed keys (`cli: { framework, formatting }`, `mcp: { protocol,
transport, sdk }`, `testing: { framework, coverage_target }`, …). That shape only fits a TypeScript
CLI+MCP project. `stacks` instead holds two flat lists whose entries are generically shaped:

- `stacks.technologies` — `{ name, category, version?, notes? }`. `category` is a free string, so a
  web service can declare `database` / `http_framework`, a GUI app `ui_toolkit`, etc., without any
  schema change.
- `stacks.methodologies` — `{ name, phase?, notes? }`. Lets agents discover which practices apply and,
  via `phase`, when. Representative values on this project: Lean Inception (inception), User Story
  Mapping / Specification by Example (BDD) / SARD (specification), TDD (delivery).

Beyond navigation, `stacks` is what lets an engine select which directive content (`testing`,
`code-quality`, `architecture`, …) is relevant for a given technology or methodology.

### Role binding (REQ-SYS-08)

`team.roles` is the **canonical role catalogue**: each entry is `{ name, description? }`, and it
enumerates every role the project recognises (`developer, reviewer, qa, architect, product-owner,
tech-lead, facilitator, approver, coordinator, tester` in this repository). Role names referenced elsewhere — `team.members[].roles`,
`team.agents[].executes_as`, and the bindings in `.wingfoil/roles.yaml` and workflow/directive
definitions — are **referenced by name** and semantically validated against this list. This keeps a
single source of truth for "what roles exist" (BDD `P4.20` — role not defined in `dna.yaml`). Agents
execute under a role but never hold approval authority; `agents[].approval_authority`, when present,
is always `false`.

**Human-only roles** (`dl-202` item 1). Which roles an agent may execute is declared per role, not
inferred: a `team.roles` entry with `human_only: true` names a role only a person executes. `approver` is
human-only whatever its entry says — it is the role that holds approval authority (`REQ-SEC-03`, `dl-094`) —
so it needs no declaration, and `human_only: false` on it is a load error at `team.roles[<j>].human_only`,
message `team.roles[<j>] "approver" may not declare human_only: false (the approver role is always
human-only, REQ-SEC-03)`. Every other role is human-only exactly when its entry declares `human_only:
true`; an absent key reads as `false`. A `team.agents[].executes_as` naming a human-only role is a load
error at `team.agents[<i>].executes_as[<k>]`, message `team.agents[<i>] '<name>' executes_as names the
human-only role "<role>" (a human-only role is never executed by an agent)`; like the undefined-role rule
above, it is part of `Team`'s same-document refinement. One predicate, `isHumanOnlyRole` (`src/dna/roles.ts`),
answers the question for `agent execute`, which refuses a human-only role before any side effect (`spec-016` §3.2
step 4, §3.7 `HUMAN_ONLY_ROLE`). The workflow check `W_WORKFLOW_AGENT_ROLE_UNEXECUTED` (`spec-003` § "Diagnostics")
does not read it: it reports an `agent.<x>` action under a role no `team.agents` entry with an `adapter` executes, and
since the load error above keeps a human-only role out of every `executes_as`, a human-only role is always reported. The field is additive and optional, so `format` stays `1`: a build that predates it loads a file
carrying it and warns that the field is ignored (*Unknown keys* below).

**The coordinator role** (`dl-203` D2, Q3 (a)). A project may declare a `coordinator` role: the party that drives a
run between the engine's steps and decides only the judgement points the configuration leaves (which ready steps run
in parallel within the declared caps, the triage of a reported failure, the content of an element no other role's step
writes), never a gate. It is an ordinary `team.roles` entry: the schema reserves no name for it, gives it no field and
no load rule, and it is agent-executable unless its entry declares `human_only: true`, like any other role; an agent
executes it when a `team.agents[].executes_as` lists it. It needs no schema rule against approvals, which it never
holds by construction: approval authority is the `approver` role's, always human-only (above), and the approver-gated
verbs refuse an agent's session (`spec-018` §3, `dl-212` D1). Its limits are a directive's, bound to the role in
`.wingfoil/roles.yaml` (P3.2/P3.7); this repository's is `.wingfoil/directives/custom/coordinator.md`. A session in
the role is recorded as a run when `wingfoil agent execute --element <type>:<id> --role coordinator` launches it
(`dl-135`; a run with no step, phase `adhoc`, `spec-016` §4.3).

**The tester role** (`dl-248` D6, D10). A project may declare a `tester` role: the party that writes a task's acceptance
tests black-box in `dev-loop`'s `red`, from the acceptance criteria and the approved tech-specs, without reading the
implementation they constrain. It is an ordinary `team.roles` entry with no field and no load rule of its own,
agent-executable unless its entry declares `human_only: true`, and it holds no approval authority. The one rule that
names it is a workflow rule, not a schema rule: `fresh` is mandatory on a `tester` phase, as on a `reviewer` or `qa`
phase (`spec-003` § "Execution independence", `E_PHASE_MODE_NOT_INDEPENDENT`). Its directives are bound in
`.wingfoil/roles.yaml`; this repository binds `testing` and `determinism`. `tester` is the common role name across the
projects that adopt it (`dl-248` D10).

`team.roles` is **not** delegated to `.wingfoil/roles.yaml`: that file *binds directives to roles*
(P3.2/P3.7) — it is keyed by role name but does not define the role set. It need not bind every role
(it bound neither `facilitator` nor `approver` until `task-215`; today its `assignments` bind all ten
`team.roles` names), and it carries no per-role `description`, so it
cannot serve as the catalogue. `dna.yaml` therefore remains the authoritative role registry.

### Unknown keys: accepted on read, refused on write

Every node is `.passthrough()`, which is a statement about **reading**: a document carrying fields a
newer (or older) WingFoil does not know still loads, and those fields are preserved rather than
stripped. It is **not** a statement about writing. A write command resolves its `<path>` argument
against this schema and **refuses a path the schema does not declare rather than creating it**
(`dl-081-dna-mutation-surface-shape`, ratified; implemented in `src/dna/path.ts`); the refusal is a
validation failure, exit `1` per `spec-005-cli-command-contract` §1.

The two halves are deliberately asymmetric. Pass-through on read is forward compatibility; pass-through
on **write** meant `dna set nonsense.at.any.depth --value v` invented a key at any depth and committed it at
exit `0`, in the pillar every other pillar reads
(`bug-084-dna-key-alias-writes-unschemad-keys`). Creating a node the schema **declares** and the
document merely omits — an absent optional `project:`, an absent `paths.tests` — is not that case and
stays legal; it is the only way an optional section can ever be filled.

A consequence worth stating: `tech_stack` is not an alias on the write path. `dna show tech_stack`
still resolves to `stacks` (see Consequences below), but `dna set tech_stack.<key> --value <v>` is refused as
the unknown key it is, because `stacks` replaced a fixed-key object and a first-segment rewrite cannot
perform a change of shape.

### Writes keep the file's text, or are refused

`dna.yaml` carries its `[SPEC]`/`[AUTHORING]` field-provenance annotations as comments, and removing
a `[SPEC]` field needs the referenced specification changed first, so a write must not erase them. The
four write verbs therefore edit the file **in place**: only the lines of the node they change are
written, every other byte is kept, and the edited text is accepted only if it reads back as the
intended document (`src/dna/edit.ts`). That covers a key the file does not carry yet (with any parent
keys it lacks, the first `team.agents` entry included), a value held as a `>-`/`|` block scalar, and a
file written with CRLF line endings. A file whose every line ends in CRLF is written back with CRLF in
the working tree under any `core.autocrlf` setting, and git stores it as that setting says (LF in
the blob under `true`); the post-write check compares the commit through git's own filters, so that
normalization is not read as a foreign change.

A change the in-place editor still cannot express — for example, a key under a parent written as a
non-empty flow mapping (`paths: { sources: [src/] }`) — is **refused** (exit `1`, nothing written)
unless the caller passes `--force`, which authorizes rewriting the whole file from its parsed content.
A forced rewrite keeps no comment and says so in a warning on the success (`spec-008-cli-grammar` §6,
§12). This is `dl-062`'s rule for `roles.yaml`, applied to `dna.yaml` by approver ruling R20/Q9
(`release-planning-rel-v0.3-plan`). A write the schema refuses is reported as that validation failure
first: `--force` cannot make it valid.

**Every write raises the file's `version:`** (`dl-174` (a), from `patch-v0.3.1`): the four verbs' commit — in place
or forced — sets `dna.yaml`'s `version:` to its next content revision, or refuses the write when it cannot, by the
rule `spec-006` §6 item 7 states once.

### Categories (P2.5)

`wingfoil paths [category]` queries `paths` by the seven category names **sources, tests, docs, config,
governance, runs, health** (X_cli-cmds.md; `runs` per `spec-016-agent-execution` §4.1; `health` per
`dl-089-release-health-analyses-before-retrospective` §1 (A)). Each maps to an
ordered `string[]`; missing categories are permitted. A project may also add **its own category** (e.g.
`extras: [notes/]`): `Paths` declares it with a typed catchall, `.catchall(z.array(z.string()))`, so it is
validated like the others — one that is not a list of strings is a validation error at `paths.<name>` — loads
with no unknown-field warning (`spec-009` §2), and `wingfoil paths <name>` serves it. The write verbs
(`dna set | add | remove | update`) still address only the seven declared categories: an extra one is refused
as an unknown DNA field, exit 1 (`dl-081`), and is edited by hand.

`runs` is the one category with a cardinality rule: it names the directory of the agent run log
(`<runs>/<element-id>.jsonl`), so it holds **exactly one** entry, and a document declaring zero or two
is a validation error at `paths.runs`. `wingfoil init` scaffolds `paths.runs: [docs/runs/]`.
`governance` was not reused for it, because it already holds `.wingfoil/` and the run log would be
ambiguous there (`spec-016` §4.1).

`health` has the same cardinality rule: it names the directory of the release-health metric catalogue
(`<health>/metrics.yaml`) and of the reports the release-health workflow writes
(`<health>/release-health-<version>.{json,md}`), so it holds **exactly one** entry, and a document
declaring two is a validation error at `paths.health`. `wingfoil init` does not scaffold it: only a project
that runs a release-health workflow needs it.

### Minimal valid instance

```yaml
version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
    - name: Node.js
      category: runtime
      version: "18+"
team:
  members:
    - name: Roberto Pompermaier
      email: robypomper@gmail.com
      roles: [ developer, approver ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
  tests: [ test/ ]
  docs: [ docs/ ]
  config: [ package.json ]
  governance: [ docs/self/.wingfoil/ ]
```

## Consequences

- **Load-time contract.** Every `wingfoil` invocation validates `dna.yaml` against `DnaYaml` before
  running; a schema failure is fatal (the command aborts). CLI and MCP share this exact schema
  (REQ-SYS-05), so neither surface can accept a file the other rejects.
- **`stacks` replaces `tech_stack`.** The fixed-key `cli`/`mcp`/`testing` sub-objects are gone; the
  same facts are now list entries. Every former `tech_stack` value survives as a
  `stacks.technologies` entry — `language: TypeScript` → `{ name: TypeScript, category: language }`,
  `mcp.transport: stdio` → folded into the Model Context Protocol entry's `notes`, `testing.coverage_target: ">80%"`
  → the Jest entry's `notes`, `versioning: semantic versioning` → `{ name: semantic versioning,
  category: versioning }`, and so on. Any consumer that read `tech_stack.<key>` must now scan
  `stacks.technologies` by `name`/`category`.
- **`conventions` removed; every value relocated (nothing lost).** The former `conventions:` section
  is gone from `dna.yaml`; its rules now live where they are actually enforced:

  | Former `conventions` value                        | New home                                                     |
  |---------------------------------------------------|--------------------------------------------------------------|
  | `documentation.versioning`                        | `directives/custom/doc-versioning.md` (already stated it)    |
  | `documentation.traceability`                      | `directives/custom/traceability.md` (already stated it)      |
  | `engineering.methodology` (TDD / test-first)      | `directives/custom/testing.md` (already stated it)           |
  | `engineering.coverage` (`>80% (Jest)`)            | `directives/custom/testing.md` (already stated it)           |
  | `engineering.versioning` (semantic versioning)    | `stacks.technologies` — the `semantic versioning` entry      |
  | `process.determinism`                             | `directives/custom/determinism.md` (already stated it)       |
  | `process.commits` (conventional commits; state change = git commit w/ author + timestamp) | `directives/custom/code-quality.md` — **new bullet added**   |
  | `process.release_cadence` (~1 release/week, one pillar per release) | `directives/custom/traceability.md` — **new bullet added**, tied to task→release assignment |

  The first six were already covered by an existing directive (or, for semantic versioning, by the
  `stacks` list) and were simply dropped. The last two were not captured anywhere, so they were
  **added** to the directive files noted above rather than lost.
- **`team.roles` stays load-bearing.** It is the canonical role registry (REQ-SYS-08 / BDD P4.20);
  removing it would break role-name validation. `roles.yaml` binds directives to roles but does not
  define the role set, so it is not a substitute.
- **Forward-compatible.** Because every node is `.passthrough()`, additive fields do not break older
  clients — schema evolution can proceed without a hard version bump, provided existing required
  fields are preserved.
- Depends on this staying stable: `wingfoil dna show/set`, `wingfoil paths`, the `wingfoil://dna` MCP
  Resource, and any role-binding resolution.

## Process Notes

**Revision (2026-09-23) — the six object collections gain a per-collection `name` uniqueness
refinement, and the write path's treatment of unknown keys is stated, per
`dl-081-dna-mutation-surface-shape` (`ready`, approve commit `5aaa5af`) and
`task-093-dna-mutation-surface-add-remove-update`.** Two things this spec did not say, both now
load-bearing:

- *Uniqueness.* `dl-081` ratified addressing entries by `name` rather than by index, which makes
  uniqueness a prerequisite rather than a convention; the schema carried no constraint keeping it
  (the one refinement was `Team`'s referential check). The ratification left the mechanism open — a
  refinement per collection, or verbs that refuse on more than one match — and the refinement was
  chosen, because it makes the ambiguity unreachable and protects readers that are not verbs.
  Measured non-breaking before adoption: WingFoil's own `dna.yaml` carries 38 object entries across
  these six collections with zero duplicates, and both registered `wingfoil init` templates scaffold
  distinct names (pinned by `test/dna/schema-uniqueness.test.ts` over the real `templateScaffold`
  output, so a future template cannot introduce one silently).
- *Unknown keys.* This spec ratified `.passthrough()` on every node without saying whether it governs
  writes as well as reads. It does not, and the new *Unknown keys* section above says so. Nothing
  about the read contract changed.

Edited in place without a supersede or a state change, per the `dl-041` / `spec-001` precedent
`spec-006`'s 2026-09-17 revision cites.

**Revision (2026-09-24) — the write-path examples are respelled to `dl-082-cli-parameter-shape`'s
grammar.** `dl-082` (`ready`) moves a DNA verb's path out of `--field` into a positional, and turns
`dna set`'s second positional into `--value`, under a rule the other nine `dna`/`memory` commands
already followed: a positional carries the identity of the target, an option a named attribute of the
action. Nothing in this schema changes — not a field, not a refinement, not the read/write asymmetry
the 2026-09-23 revision added. Only the three invocations quoted above are respelled, so a reader
copying one out of this document gets a command that runs. `spec-008` §9 holds the grammar itself.

Edited in place without a supersede or a state change, per the `dl-041` / `spec-001` precedent
`spec-006`'s 2026-09-17 revision cites.

**Revision (2026-09-24) — the path form a write resolves against may quote a segment, and no character
constraint joins `uniquelyNamed`, per `dl-083-dotted-entry-names-in-paths` (`ready`) and `task-099`.**
The *Unknown keys* section above describes a write resolving its `<path>` against this schema, and the
2026-09-23 revision made `name` the key an entry is addressed by. Neither said what happens when a
`name` contains a `.` — and three do, in the file this spec scopes: measured at `c2102c87`,
`stacks.technologies` carries `Node.js` and `Commander.js`, and `team.agents` carries
`AI agent (Claude/Cursor/etc.)`.

Two things follow, and the second is the one that belongs in a schema document:

- *The path.* A segment may be double-quoted and is then taken verbatim, dots included:
  `dna update 'stacks.technologies."Node.js".version' --value 22.14+` (the outer single quotes are the
  **shell's**, the inner double quotes are **WingFoil's**). `spec-008` §9 holds the grammar itself.
- *The schema.* **No dot constraint is added.** `uniquelyNamed` remains the only per-collection
  refinement, and nothing constrains the characters a `name` may contain. The alternative — extending
  that refinement, which is the cheapest change and the one uniqueness itself took — was declined:
  because the refinement runs inside `DnaYaml`, and therefore on every `loadDnaYaml`, it would reject
  this project's own configuration **on read** rather than on write; and because `Node.js`,
  `Commander.js`, `Vue.js`, `Socket.io` and `ASP.NET` are the correct names of the things they name, so
  a schema that cannot hold them fails at the one thing it exists to do (`bug-091`'s Correction;
  `dl-083`'s Rationale declines it on the second ground even for a clean corpus).

`test/dna/path-quoting.test.ts` carries the three live names as a fixture and asserts both halves — the
document loads, and each name is addressable — so a future dot constraint goes red rather than landing
silently.

Edited in place without a supersede or a state change, per the `dl-041` / `spec-001` precedent
`spec-006`'s 2026-09-17 revision cites.

**Revision (2026-09-29) — the live instance's path, per
`task-111-configuration-moves-to-the-repository-root` (`bug-075`).** The Context named
`docs/self/.wingfoil/dna.yaml` and said it "will move to the repository-root `.wingfoil/dna.yaml`";
that task moved it. The illustrative example under Specification is not the live file and keeps its
values. Edited in place without a supersede or a state change (the `spec-001` precedent `dl-041` cites); pending the approver's sign-off at that task's review.

**Revision (2026-10-01) — `team.agents[].adapter` and the sixth `paths` category, `runs`, are
declared, per `task-138-dna-yaml-declares-team-agents-adapter-runs-paths` and `spec-016-agent-execution`
§2.1 and §4.1 (approver ruling R18, `release-planning-rel-v0.3-plan`).** Both were already tolerated on
read by `.passthrough()`, which is why `spec-016` could name them before this spec did; but the
*Unknown keys* section above refuses an undeclared path on write, so `dna update team.agents.<name>
--entry-adapter <a>` and `dna add paths.runs --value <dir>` were refused until they were declared here.
`adapter` takes the shared id class (`spec-009` §1) because it is a manifest's file basename; `runs`
takes exactly one entry because two would make where a run is recorded ambiguous. Nothing else in the
schema changes, and a document carrying neither field — this repository's own included, until the tasks
that adopt them land — loads as before (`test/dna/schema.test.ts`, "validates the real, live
.wingfoil/dna.yaml").

Edited in place without a supersede or a state change, per the `dl-041` / `spec-001` precedent
`spec-006`'s 2026-09-17 revision cites.

**Revision (2026-10-05, `task-251-add-the-format-key-to-the-config-workflow-directive-and-template-schemas-check-it-in-the-loaders-and-write-it-in-the-init-scaffold`)
— the `format` key (`dl-149`).** The top-level table and the Zod listing gain the optional `format`
field, and a new *`format`* section gives its default (absent = 1), its bump rule and the newer-format
refusal. `version`'s row, which called it the "config-file format version", now calls it the content
revision (`dl-047`). Every file valid before stays valid. Edited in place, with no `version:` bump
(`dl-047`); pending the approver's sign-off at `task-251`'s review.

**Revision (2026-10-05, `task-193-keep-dna-yaml-comments-when-dna-set-dna`) — a new section, *Writes
keep the file's text, or are refused*, per approver ruling R20/Q9 (`release-planning-rel-v0.3-plan`)
and `bug-019` / `bug-126`.** The write path used to fall back to a whole-file re-serialization that
dropped every comment at exit `0` with no signal: for a block-scalar value (`project.north_star`), and
for the first entry of a collection the file did not declare (`team.agents`). Those shapes are now
edited in place, a CRLF file under any `core.autocrlf` setting included, and what is left of the
fallback is refused unless `--force`. The schema itself is
unchanged. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-06, `task-256`, the task that gives `team.agents` an email)
— `team.agents[].email`, and an agent `name` that fits a trailer, per `bug-240` and `dl-117` Q2 (c).**
`git-conventions` §7 writes the declared agent as a `Co-Authored-By: <name> <<email>>` trailer, and the
entry had no address to write. `AgentEntry` gains an optional `[AUTHORING]` `email` (one address,
`local@domain.tld`, no whitespace or angle brackets) and refuses a `name` holding `<`, `>` or a line
break. Per the approver's ruling at `task-256`'s review, the email is by default the address the agent's
vendor publishes for co-authorship (for Claude, `noreply@anthropic.com`), or optionally a machine account
the project owns; an address on `users.noreply.github.com` must be GitHub's id-qualified form,
`<id>+<login>@users.noreply.github.com`, and the bare `<login>@…` form is refused, because an
unregistered login can be claimed by anyone. Every refusal names the field (`team.agents.<i>.email` /
`.name`). Declaring `email` also makes it
writable (`dna update team.agents.<name> --entry-email <address>`), which the *Unknown keys* section
refused before. A document valid before stays valid unless an agent's name carries one of those three
characters or its email is a bare GitHub noreply address. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-07, `task-260`, the task that amends `git-conventions` §7 to `dl-158`)
— `AgentEntry` refuses an identity the attribution audit rejects and an adapter entry without an email, per `bug-261` and
`dl-158` Rule 2 (ii).** `git-conventions` §7 writes an agent entry into every `Co-Authored-By:` trailer, and
the schema accepted an empty or blank `name` and an `email` on an RFC 2606 reserved top-level domain
(`.test`, `.example`, `.invalid`, `.localhost`), carrying git's guessed `.(none)` domain, or with a
parenthesis in its top-level domain: identities the attribution audit (`isValidAttribution`, REQ-SEC-02)
rejects as unattributed. All are now refused through the one rule the audit applies after its non-empty
base check (`src/validation/identity.ts`), so an identity the schema accepts is one the audit accepts,
and a later refinement of the rule reaches both. `dl-158` Rule 2 (ii) makes an
entry used for commits declare an email; the schema enforces it where it can see a signing entry: an
entry that declares an `adapter` (one `agent execute` can launch) must declare an `email`. Without an
`adapter` the `email` stays optional (approver ruling F1, `task-256`), and a hand session's signing entry
is governed by the directive. Every refusal names the field (`team.agents.<i>.name` / `.email`). A
document valid before stays valid unless an agent carries one of those identities or an `adapter`
without an `email`. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-09, `task-222-declare-release-health-catalogue-v2-report-schema-release`) — a seventh `paths`
category, `health`.** `dl-089` §1 (A) declares the release-health directory in `dna.yaml` `paths:`; carried by
`.passthrough()` alone it was an unknown key, and every command loading the document printed `unknown field(s)
ignored: paths.health`. Categories gains `health`, holding exactly one directory like `runs`, since the release-health
scripts read and write one place. `init` does not scaffold it. A document valid before stays valid unless it declares
two `health` directories. Edited in place without a supersede or a state change (`dl-047`); pending the approver's
`memory amend` at `task-222`'s review.

**Revision (2026-10-21, `release-planning-rel-v0.3.1-plan`, identify-specs) — the writers raise `version:`.** For
`patch-v0.3.1`, § "Writes keep the file's text, or are refused" gains `dl-174` (a)'s rule, by reference to
`spec-006` §6 item 7. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-10-30, `task-312`, the fix task of `bug-316`)
— a project's own `paths` category is declared, per `bug-316`.** Categories allowed a future category through
`.passthrough()`, yet the unknown-field warning reported each one as "ignored" while `wingfoil paths <name>` served
it. `Paths` now takes `.catchall(z.array(z.string()))`: an extra category is an ordered `string[]`, validated, and
loads with no warning (`spec-009` §2 states the rule); the write verbs still refuse it. The Zod listing gains the
catchall and the `health` line `task-222` added to Categories. A document valid before stays valid unless an extra
category is not a list of strings. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-11-13, `task-352`, the fix task of `bug-193`) — `AgentEntry` also refuses an email on RFC 2606's
reserved second-level domains.** RFC 2606 §3 reserves `example.com`, `example.net` and `example.org` beside the four
top-level domains `task-260` refuses, and no mailbox exists under them either. The shared rule
(`hasReservedDomain`, read by `attributionEmailIssue` in `src/validation/identity.ts`) now also reports an email whose
domain is one of the three or ends in `.` followed by one of them (`a@example.com`, `a@mail.example.org`), compared
case-insensitively and with a trailing dot ignored, as for the top-level domains; a domain that only contains one
(`a@notexample.com`) is not reserved. `AgentEntry` refuses such an email through the same `reserved-domain` issue, and
the attribution audit (`isValidAttribution`, REQ-SEC-02) counts such an author as unattributed, so the schema and the
audit still agree. `team.members` emails are unaffected: no such rule applies to them. A document valid before stays
valid unless an agent's email is on one of those domains. Edited in place without a supersede or a state change
(`dl-047`).

**Revision (2026-11-13, `task-340`)
— Role binding: human-only roles, per `dl-202` item 1.** `RoleEntry` gains the optional `human_only` boolean; `approver`
is human-only without a declaration and may not declare `false`; a `team.agents[].executes_as` naming a human-only role is
a load error naming the entry and the role. The Zod listing gains the field. A document valid before stays valid unless
an agent lists `approver` in `executes_as` (which `agent execute` already refused at launch, `spec-016` §3.7) or lists a
role its project marks human-only. Role binding's sentence on `roles.yaml` no longer says it omits `facilitator` and
`approver`, which it binds since `task-215`. No `format` bump: the pinned build 0.3.2 loads a `dna.yaml` carrying the key with
`warning: .wingfoil/dna.yaml: unknown field(s) ignored: team.roles[<j>].human_only, …` and exit `0` (checked at
`task-340`'s design, `dl-205` Q1 (a)). Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend` at `task-340`'s design gate.

**Revision (2026-11-14, `task-340`)
— Role binding: who reads `isHumanOnlyRole`.** The Human-only roles paragraph said the predicate answers the question
for the workflow check `W_WORKFLOW_AGENT_ROLE_UNEXECUTED` too; that check reads `team.agents` (an entry with an
`adapter` that lists the role), and reports a human-only role always because the load error keeps it out of every
`executes_as`. The sentence now says so; no rule changes. Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend` at `task-340`'s review.

**Revision (2026-11-15, `task-341`)
— Role binding: the coordinator role, per `dl-203` Q3 (a).** Role binding gains The coordinator role paragraph: a
project may declare a `coordinator` role, an ordinary `team.roles` entry with no field, no reserved name and no load
rule of its own, agent-executable unless its entry declares `human_only: true`, holding no approval authority because
that authority is the always human-only `approver`'s and the approver-gated verbs refuse an agent's session; its limits
live in a directive bound in `roles.yaml`, and a session in it is recorded as a run when `agent execute --role
coordinator` launches it (`dl-135`). The Zod listing gains a comment under `RoleEntry`, the role enumeration names
`coordinator`, and the `roles.yaml` sentence counts nine bound roles. No schema change and no `format` bump: a
`coordinator` entry carries only `name` and `description`, which the pinned build 0.3.2 reads with no new warning
(checked at `task-341`'s design, `dl-205` Q1 (a)). Edited in place without a supersede or a state change (`dl-047`),
pending the approver's `memory amend` at `task-341`'s design gate.

**Revision (2026-12-03, `task-385-adopt-the-script-runner-its-files-the-tester-role-red-by-tester-the-reject-syncs-as-red-s-first-action-dl-248`)
— Role binding: the tester role, per `dl-248` D6 and D10.** Role binding gains The tester role paragraph: a project may
declare a `tester` role, an ordinary `team.roles` entry with no field and no load rule of its own, agent-executable
unless its entry declares `human_only: true`, holding no approval authority; the one rule that names it is `spec-003`'s
`E_PHASE_MODE_NOT_INDEPENDENT` (the same revision there). The role enumeration names `tester`, and the `roles.yaml`
sentence counts ten bound roles. No schema change and no `format` bump: a `tester` entry carries only `name` and
`description`, which the pinned build 0.3.2 reads with no new warning (checked at `task-385`'s design on a scratch
clone, `dl-205` Q1 (a)). Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend` at `task-385`'s design gate.

**Revision (2026-12-20, `task-394-enforce-declared-frontmatter-value-sets-and-emit-the-declared-e-invalid-codes`) —
the `values` key and the schema's error codes (`bug-195`, `bug-205`).** Edited in place without a supersede or a state
change (`dl-047`).

**Revision (2026-12-20, `task-400-read-configuration-once-and-through-the-loaders-and-raise-every-version-spelling`) —
reading and raising configuration files (`bug-454`, `bug-425`, `bug-297`, `bug-605`).** Edited in place without a
supersede or a state change (`dl-047`).
