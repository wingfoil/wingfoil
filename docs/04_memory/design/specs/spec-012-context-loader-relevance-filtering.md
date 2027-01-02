---
id: spec-012-context-loader-relevance-filtering
type: tech-spec
title: "Agent Context Loader — deterministic assembly & relevance filtering"
status: approved
scope: "src/core"
supersedes: ""
tmpl_version: 260703   # Orignal template version
---

## Context

Before any AI agent executes a workflow step (`wingfoil agent execute [--next]`, P5.3.1), it must be
handed a **curated execution context**: the relevant slice of Project DNA, the directives bound to the
agent's role, and the relevant Memory documents — assembled into a single structured payload
(P5.4.3 Agent Context Pre-Loading, P5.4.4 Agent Execution Context). This is the harness's core value
proposition against "load everything" (Product Brief, Key Differentiators): selective + curated, not a
full codebase dump.

Two hard requirements make this a spec-worthy surface rather than an implementation detail:

- **REQ-SYS-07 (North Star — Deterministic context assembly).** Assembling the execution context twice
  for the same **task**, **role**, and **unchanged project state** must yield **byte-for-byte identical
  output**. Any non-determinism in selection, ordering, or serialization breaks the Determinism Index.
- **Context Load Time < 30 s** (Product Brief, Supporting Indicators; `agent execute` performance
  target). The payload must be **bounded** so it stays well under agent token limits and assembles fast.

There is **no ADR and no other tech-spec** covering this module today, so this document is the single
shared definition of *what gets loaded, in what order, and in what exact serialized form*. Without it,
`relevance-filter`, `directive-loader`, `dna-loader`, and `context-builder` would each re-derive selection
and ordering rules independently, and the byte-for-byte guarantee would be impossible to test.

Scope note: the Context Loader lives in the **`core`** module (`src/core/`, planned) per the current DNA
module list (`core, storage, memory, dna, directives, workflow, cli, mcp-server`). It **reads only** —
it never mutates Memory, DNA, or workflow state during assembly (REQ-SYS-03: state is derived, not
indexed). Semantic search is out of scope (deferred to v1.1 per Product Brief); relevance is
**keyword/link/frontmatter-based** and therefore fully deterministic.

## Specification

### 1. Placement & responsibilities

Four cooperating units under `src/core/` (folded into the `core` module):

| Unit                  | Responsibility                                                                 |
|-----------------------|--------------------------------------------------------------------------------|
| `dna-loader`          | Select the relevant DNA sections for the task/role.                            |
| `directive-loader`    | Resolve `role → directives` (via `roles.yaml`) + global directives.            |
| `relevance-filter`    | Rank and select relevant Memory documents (keyword/link/scope), bounded.       |
| `context-builder`     | Orchestrate the three loaders and emit the **canonical serialized payload**.   |

`context-builder` is the only public entry point. It is a **pure function** of its inputs (below): no
wall-clock, no randomness, no environment reads, no unordered map/set iteration in any output-affecting
path (REQ-SYS-07, Conventions §8 Determinism).

### 2. Input — `ContextRequest`

All inputs are explicit and content-addressed; nothing is inferred from ambient state.

```ts
interface ContextRequest {
  role: RoleId;            // e.g. "developer" — resolved from the workflow step (P5.3.2) or --element
  element: {               // the active Memory element the step operates on (usually a task)
    type: MemoryType;      // "task" | "bug" | "release" | ...
    id: string;            // e.g. "task-042-implement-cli-grammar"
  };
  stateRef: string;        // git commit SHA pinning "project state" (REQ-SYS-01/03)
  limits?: ContextLimits;  // optional caps; defaults in §6
  label?: string;          // how warnings and errors name the revision; defaults to stateRef as given
}
```

`stateRef` makes "unchanged project state" concrete: the same `(role, element, stateRef)` MUST always
produce the same bytes. If any input differs, output MAY differ; if none differ, output MUST NOT differ.

`label` only names the revision in the `<label>:<path>` of a warning or an error the reads raise: a caller
that resolved `HEAD` to the sha it passes as `stateRef` passes `label: 'HEAD'`, so a file is reported as
`HEAD:<path>` rather than under a 40-hex label (`bug-317`). It never reaches the payload, so the bytes
above stay a function of `(role, element, stateRef, limits)` alone.

### 3. Assembly pipeline (fixed order)

The builder runs these stages in this exact sequence and concatenates their outputs in this order:

```
1. resolve-element   → read the element's frontmatter + body (storage, read-only)
2. load-dna          → dna-loader:        DNA sections (§4)
3. load-directives   → directive-loader:  role directives + globals (§5)
4. filter-memory     → relevance-filter:  ranked, bounded Memory docs (§6)
5. serialize         → context-builder:   canonical envelope (§7)
```

Stages 2–4 are independent and MAY execute concurrently, but their results are placed into the envelope
in the **fixed section order** of §7 regardless of completion order.

### 4. DNA selection (`dna-loader`)

DNA is small and fully declared, so selection is inclusion-by-category, not fuzzy matching:

- Always include: `project`, `stacks` (technologies and methodologies, whole — `dl-151` option A) and
  `team` (roles/members). The rules the former `conventions` section held are directives since
  `spec-002` v1.1, and reach the context through §5.
- Include the `modules[]` entries the element's `modules:`/`scope:` frontmatter selects. Every value
  (a string, or each string of a list) is read as follows: parenthesised text is set aside, the rest
  is split on commas into entries, and each entry is read by its leading token with surrounding quotes
  and backticks and trailing punctuation (`.,;:!?`) stripped — ``src/mcp/server.ts, src/cli (the
  `wingfoil mcp` command)`` names `src/mcp/server.ts` and `src/cli`; `src/workflow — the engine` names
  `src/workflow`. A token selects a module whose `name` equals it, or — compared as paths at segment
  boundaries — whose `path` equals it, lies under it (`src` selects `src/core`) or holds it
  (`src/mcp/server.ts` selects the module at `src/mcp`); a prefix that ends mid-segment
  selects nothing. If the element declares
  none, include **all** modules (deterministic superset, never a guess); if it declares some and none
  selects a module, include **all** modules too and record the note `no module matches the element's
  modules:/scope: (<entries>); all modules included` among the build's diagnostics, never in the
  payload.
- Always include the `paths:` section whole, so every query category it declares is included
  (`sources, tests, docs, config, governance`, and `runs` — `spec-016` §4.1).
- Emit sections in the **declared order of `dna.yaml`** (source order is the canonical order).

### 5. Directive resolution (`directive-loader`)

- Look up the request `role` in `roles.yaml`; collect its bound directives (P5.4.2, REQ-SYS-08 — bind by
  role, never by person).
- Add the **global** directives applied to all roles (`doc-versioning, documentation, security,
  security-secrets, claim-evidence`).
- Deduplicate by directive id; **sort the final list lexicographically by directive id** (stable,
  reproducible order — never rely on `roles.yaml` listing order or file-system enumeration order).
- **Precedence when two directives share an id: `custom/` wins over `built-in/`** — a local
  customization overrides the shipped default, matching P3.8's "teams can create custom directives"
  on top of pre-configured templates. Ratified by `dl-037-builtin-vs-custom-directive-precedence`
  (option A.1), which replaced an accidental rule: an earlier implementation broke the tie on shortest
  path, so `built-in/` won because `'b'` sorts before `'c'`.
- **A shadowed directive is reported, never silently dropped** (`dl-037` option B.1), and so is a
  **dangling binding** — an id bound to the role with no directive file on disk (`dl-042` D, ratified
  by `dl-051-dangling-directive-binding-warning`). Both are emitted through the resolution's
  `warnings` channel (the one `dl-029-role-with-no-directive-assignments` introduced); §5.1 fixes the
  exact texts and their order. Dropping one in silence would contradict this section's own
  "authoritative rules … never truncated" rule below, and would leave an agent unaware of a directive
  it was meant to obey.
- Each directive is included **verbatim** (full Markdown body); directives are authoritative rules and
  are never truncated by the bounding logic in §6.

#### 5.1 Resolution warnings — the three kinds, their texts and their order

Directive resolution emits **three** kinds of warning, and no others. They appear in this **fixed
order** (REQ-SYS-07 — the payload must be a pure function of the inputs, never of `roles.yaml` listing
order or file-system enumeration order): the no-assignments warning first, then dangling ids ascending,
then shadowed ids ascending. None of the three is an error; resolution always completes.

| # | Kind | Text | Cardinality |
|---|------|------|-------------|
| 1 | No assignments (`dl-029`) | `` no directives assigned to role '<role>' `` | 0 or 1 |
| 2 | Dangling binding (`dl-042` D, `dl-051`) | `` directive '<id>' bound to role '<role>' has no directive file `` | one per dangling id, ascending by id |
| 3 | Shadowed directive (`dl-037` B.1) | `` directive '<id>' defined in <paths>; using <winner> `` | one per shadowed id, ascending by id |

- **Kind 1** fires when the role contributes no assignments of its own — absent from `assignments`, or
  bound to an explicitly empty list. It still resolves to exactly the globals (`dl-029`'s ratified
  hybrid); the warning is the operator signal that the role is unbound, not a refusal. It needs a
  `roles.yaml`: with none, nothing was read that could bind a role, so nothing is asserted about any
  role — context assembly resolves no directive and warns nothing, and `directives list --role <r>`
  prints no role warning either.
- **Kind 2** checks *every* id bound to the role — through its own `assignments` entry **and** through
  `global`. A dangling **global** is therefore reported too, which matters most: a missing global
  removes a directive from **every** role.
- **Kind 3**: `<paths>` is every file defining the id, in ascending path order, joined with `, `;
  `<winner>` is the path the precedence rule above selects.

**These warnings reach context assembly, not only the listing.** All three are produced by the
directive resolver itself, so the same array is carried by `directives list --role <r>`'s `warnings`
**and** by the assembled execution context (`ExecutionContext.warnings`). The two surfaces are one
rule, never two: a listing-only warning would be a second implementation that can drift, and would
leave agent-session context assembly silent about the exact directive an agent will not receive
(`dl-051`). The warnings are diagnostics *about* the context, not content *of* it — §7's canonical
envelope has no warnings section, so they never enter the serialized payload and never perturb its
byte stream.

`directives list` **without** a role filter has no role to resolve against. Its `warnings` are, in this
order: the directive entries the loader skipped; kind 2 for every binding in `roles.yaml` — a role's own
assignment in kind 2's text, and a `global:` entry, which has no single role to name, as
`` directive '<id>' bound to every role (roles.yaml 'global') has no directive file `` — ids ascending,
for each id the global form first, then roles ascending (none without a `roles.yaml`); kind 3, computed
by the same selection primitive over every installed directive file; then `spec-013`'s scope
disagreements. A `roles.yaml` that exists but cannot be read is refused on both views; only an absent
one reads as "nothing is bound".

### 6. Relevance filtering (`relevance-filter`) — Memory selection

Deterministic, keyword/link-based selection over Memory documents (no semantic/embedding search; that is
v1.1). Every document is scored by a **fixed tiered rule set**; higher tier = higher relevance:

| Tier | Rule                                                                                      |
|------|-------------------------------------------------------------------------------------------|
| T1   | **Explicit links**: ids the element references in frontmatter (`adr:`, `spec:`, `dl:`, `bug:`, `depends_on:`). |
| T2   | **Same release scope**: docs under the element's release / release-line path.             |
| T3   | **Shared traceability keys**: docs citing the same feature (`P*`) or requirement (`REQ-*`) as the element. |
| T4   | **Keyword/tag overlap**: docs whose `tags:` or title tokens intersect the element's tags/title tokens. |

Scoring and ordering:

```
score(doc) = 1000*T1 + 100*T2 + 10*T3 + overlapCount(T4)
order:      score DESC, then type ASC, then id ASC   // total, deterministic tie-break
```

Bounding (the "curated, not full dump" guarantee — Product Brief; keeps assembly < 30 s and under token
limits):

```ts
interface ContextLimits {
  maxDocs: number;   // default 40  — max Memory docs included
  maxBytes: number;  // default 262144 (256 KiB) — max total Memory body bytes
}
```

- Walk documents in the order above; include until either cap would be exceeded.
- **Deterministic truncation**: when a cap is reached, stop — never partially include a document, and
  never drop a higher-ranked doc to fit a lower-ranked one. Because the order is a total order, the
  included set is a pure function of `(element, stateRef, limits)`.
- Documents in states `draft`/`deprecated`/`superseded` are **excluded** (only stable, decided and
  still-current content enters an execution context), so a doc's frontmatter `status:` is part of the
  selection input. `superseded` — the terminal state of `adr`/`tech-spec` — is archived content and is
  excluded for the same reason as `deprecated`; the previously-listed `rejected` is dropped, as
  `spec-001-memory-yaml-schema` removed that status from every type's machine. Ratified by
  `dl-028-archived-states-excluded-from-context`; the shared predicate is `isArchivedStatus`. The
  type-scoped Memory lookups (`listMemoryDocumentsByType`, `findMemoryDocumentByTypeAndId` and its
  `…AtRev` form) exclude archived documents by default and take an explicit `includeArchived` opt-in
  (`dl-038` option 1, `task-171`), so a consumer that omits the filter fails closed. The context
  builder does not rest on that default: it reads the whole snapshot at `stateRef`
  (`loadMemoryDocumentsAtRev`), refuses an archived subject element itself, and drops archived
  candidates here through `isArchivedStatus`.

### 7. Canonical serialized payload (`context-builder`)

The output is a **single UTF-8, LF-terminated Markdown document** with a fixed section order and fixed
formatting. This canonical form is the byte-for-byte artifact REQ-SYS-07 tests against. Its byte
format is **format 1** (`dl-150` option B), named in the header comment:

````
# WingFoil Agent Context
<!-- format: 1 | role: {role} | element: {type}:{id} | state: {stateRef} -->

## 1. Task

```yaml
{element frontmatter}
```

<!-- begin:{type}:{id} -->
{element body}
<!-- end:{type}:{id} -->

## 2. Project DNA

### {section}               (repeated, in dna.yaml declared order)

```yaml
{section value}
```

## 3. Directives ({role} + global)

### {directive-id}          (repeated, ids sorted ascending)

<!-- begin:directive:{directive-id} -->
{directive body}
<!-- end:directive:{directive-id} -->

## 4. Relevant Memory ({n} documents)

### {type}:{id}             (repeated, in §6 order)

```yaml
{doc frontmatter}
```

<!-- begin:{type}:{id} -->
{doc body}
<!-- end:{type}:{id} -->
````

The parenthesised notes are not part of the payload. Format 1, block by block:

- **Blocks.** The title line with the header comment on the next line, each heading line, each fenced
  YAML block and each marked body is one block; blocks are joined by exactly **one blank line**. No
  block is ever empty, so none is dropped.
- **YAML blocks** are fenced by ```` ```yaml ```` and ```` ``` ````, each on its own line, around the
  value dumped with keys sorted ascending, no line folding and no anchors (js-yaml `dump` with
  `sortKeys`, `lineWidth: -1`, `noRefs`) and the payload's YAML schema (next bullet). A dumped line at column 0 is a key or a `-` list item (YAML
  quotes a scalar beginning with `#` or a backtick, and indents multi-line scalars), so no line inside a
  YAML block can pass for a heading or a fence.
- **Scalars as written** (`bug-232`, `bug-267`). The frontmatter the payload carries (the element's and
  each selected document's) is read at `stateRef` with js-yaml's default schema whose null, boolean,
  integer, float and timestamp types keep the scalar's text instead of constructing a value, and dumped
  with the same schema. Every such scalar is therefore re-emitted exactly as the document wrote it
  (`1.50`, `0o17`, `0x1F`, `1e3`, `+12`, `~`, `True`, `2026-10-05`, `2026-10-05T00:00:00Z`,
  `2026-10-05 10:00:00 +02:00` unchanged). A mapping key written as such a scalar keeps its text and is
  a string, so the dump quotes it (`'1.50'`). A string keeps its value and takes the dump's quoting, so
  a quoted date stays a quoted string (in js-yaml's single quotes), never becoming plain. A key with no
  value has no text to keep and is written `null`. The DNA sections are validated values, not the
  document's text, and are dumped canonically. A `Date` that a caller of the serializer built itself is
  written in its ISO-8601 UTC form.
- **Marked bodies.** Every body — the element's, each directive's, each Memory document's — is carried
  **verbatim** between `<!-- begin:{key} -->` and `<!-- end:{key} -->`, each marker on its own line;
  the key is `{type}:{id}` for the element and a Memory document, `directive:{id}` for a directive.
  No two bodies of a payload share a key (`bug-265`), so a consumer can address a body by its key.
  Only the blank lines before the body and the whitespace after it are dropped (and the payload-wide
  canonicalization below applies); an empty body leaves the two markers on adjacent lines.
- **Splitting rule.** Outside a marker pair, a line starting `# `, `## ` or `### ` is §7 structure;
  after `<!-- begin:{key} -->`, every line up to the first line equal to `<!-- end:{key} -->` is that
  body. A body's own headings therefore never mix with the fixed literals.
- **What never enters a payload.** A Memory document whose `type` or `id` is not a non-empty string
  free of control characters and `-->` cannot be named, and is never headed by its path: it is left
  out before §6 bounds the set and reported as `W_MEMORY_UNREADABLE` (`spec-017` §1.4) when §6 would
  have found it relevant. Two more kinds of document are left out and reported under that same rule
  (`bug-265`): one whose frontmatter `type` is not declared for its path, because `memory.yaml` declares
  no such type or that type's `path` pattern cannot produce the path; and one whose `{type}:{id}`
  repeats that of another document §6 would have found relevant, the first of them in path order being
  the one carried. A document two of whose frontmatter keys, at any depth, have the same text once each
  key is kept as written (`"1.50"` and `1.50`) cannot be rendered; nor can one where a merge key leaves
  a single YAML key with two texts (`<<: {1.5: x}` beside `1.50: y`), or whose frontmatter contains
  itself through an alias. Nor can one with a mapping key written as a sequence that the YAML reader
  shortens (`task-434`, `bug-621`): js-yaml from 4.3.3 cuts such a key after 20 items or 256 characters
  and ends it in `...`, so its text is not the document's. That holds for a key shortened as written
  (21 items of `ab`) and for one shortened only in the longer name the read gives a typed scalar whose
  text is not its YAML name (16 items of `1.50`); a sequence key that is not shortened (`? [1.50, a]`)
  keeps its text. Each is left out and reported under that same rule. A key that overrides a
  merged key of the same text (`<<: {a: 1}` beside `a: 2`) is one key under YAML, and is carried with
  the overriding value. Every one of these is decided over all the documents §6 would find relevant,
  before §6 bounds the set: a document left out takes no `maxDocs` or `maxBytes` slot, claims no `{type}:{id}`
  in the repeat rule, is reported whatever the limits, and no re-selection follows the read. A Memory
  document whose body holds the line that closes it
  (`<!-- end:{key} -->`, after canonicalization) is left out and always reported the same way. An
  element or directive body holding its own end marker, an element whose frontmatter cannot be
  rendered for one of those reasons, an element whose key is a carried directive's, or a directive id
  holding a control character or `-->`, refuses the context as `VALIDATION` — a directive is never dropped (§5). These
  reports are diagnostics, outside the payload, after the scan's own, in path order.
- **Normative example.** `test/fixtures/context/golden-payload.md` is the format-1 payload of the
  context `test/core/context-payload-format.test.ts` builds by hand; the test compares the serializer's
  output with it byte for byte. Where the golden fixture and the illustrative template above differ,
  the golden fixture prevails.

Canonicalization rules (all mandatory for the byte-for-byte guarantee):

- **No wall-clock / no environment data.** The header comment carries only the payload `format`,
  `role`, `element`, and the caller-supplied `stateRef` (a commit SHA). No "generated at" timestamp, no host, no absolute paths.
- **Newlines** normalized to `\n`; exactly one trailing `\n`; no trailing whitespace on any line.
- **YAML frontmatter blocks** (and DNA section blocks) re-emitted with keys **sorted ascending**, so upstream key-order changes
  do not perturb output (paired with the doc-level `stateRef` which does capture real content changes).
- **Section headings and numbering are fixed literals**; a section with no content still renders its
  heading with an empty body (e.g. `## 4. Relevant Memory (0 documents)`), so structure is stable.
- **Paths are repo-relative**; the element/doc ids are the stable identifiers, never filesystem paths.

### 8. Determinism contract (maps to REQ-SYS-07 Fit Criterion)

Given identical `(role, element.type, element.id, stateRef, limits)`:

1. **Selection** is identical — pure function of pinned state (§4–§6).
2. **Ordering** is identical — total orders with lexical tie-breaks everywhere (§5, §6).
3. **Serialization** is identical — canonical form forbids clocks, randomness, and map-iteration order (§7).

Therefore `build(req) == build(req)` byte-for-byte — the North Star fit criterion. This is the primary
acceptance test for the module (Jest, comparing two independent assemblies of the same request).

### 9. Performance

- Target **< 30 s** end to end (`agent execute` target; P5.4.3). In practice bounded by `maxBytes`
  (256 KiB default) and `maxDocs` (40), keeping the payload well under agent token limits.
- All I/O is local git-backed file reads (REQ-SYS-01); no network. Stages 2–4 may run concurrently.
- `stateRef` is resolved to its commit once, every read names that commit, and the bodies of the
  resolved directives are read in one batch (`bug-381`).

## Consequences

- **Depends on stable upstream contracts.** Relevance filtering reads element/doc **frontmatter**
  (`status`, `tags`, traceability keys, link fields) and `roles.yaml` bindings; changes to those field
  names ripple into §5–§6 and require a revision here. The link fields in §6/T1 must exist on the memory
  templates for T1 to fire.
- **Testability.** The determinism contract (§8) is directly executable: build twice, `assertEqual`
  bytes. Relevance tiers (§6) and canonicalization (§7) each get focused unit tests; this satisfies the
  "context building (relevance filtering)" unit-test line in the testing strategy.
- **Bounded by design.** If real workloads need larger contexts, tune `ContextLimits` — but any change to
  default caps, tier rules or ordering is a **breaking change to the selection** and MUST supersede this
  spec (new `spec-*`, `supersedes: spec-012-...`) so the Determinism Index baseline is re-established
  intentionally, not silently. A backward-incompatible change of the canonical envelope (§7) instead
  bumps the payload's `format:` (`dl-149`; format 1 since `dl-150`): the bump is the deliberate baseline
  reset, visible in every payload's header. A rendering that a YAML reader reads with the same values
  does not bump it, as with "Scalars as written" (§7).
- **Semantic search later.** When embeddings arrive (v1.1), they enter as an *additional* deterministic
  tier or a re-ranked candidate set with a fixed tie-break — they must not reintroduce nondeterministic
  ordering. That is a future spec, not this one.

## Process Notes

Grounded in `docs/02_requirements/03_sard/01_architecture.md` (REQ-SYS-07 North Star + fit criterion,
REQ-SYS-03 stateless derivation, REQ-SYS-08 role binding), `docs/01_vision/06_features.md`
(P5.3.3 / P5.4.3 / P5.4.4), and `docs/01_vision/01_product-brief.md` (Context Load Time < 30 s;
"selective + curated" differentiator; keyword-search-only constraint). The module relocates to
`src/core/` because the current DNA has no `context` module (its module list is `core, storage, memory,
dna, directives, workflow, cli, mcp-server`), and uses the current release-line-scoped Memory layout
applied by the T2 scope rule. Discovered proactively as a `release-planning/identify-specs` candidate:
it is a genuinely new architectural surface with no prior ADR/spec.

**Revision (2026-09-17) — §5.1 added: all three resolution warnings, their texts and their reach, per
`dl-051-dangling-directive-binding-warning`.** §5 named only the shadow warning (via `dl-037`) and the
`warnings` channel `dl-029` introduced — no warning text, and no mention of the dangling-binding
warning `task-055-auto-load-directives-by-role` shipped (merged at `9c83ca2`). `dl-051` (`ready`,
approved `8c3fe35`) ratified that warning, its inclusion of dangling **globals**, and the two texts as
written, together with the rule that it is emitted by the resolver and so reaches
`ExecutionContext.warnings` as well as `directives list --role`. The new §5.1 states points 1–4 of that
decision. Every statement in it was read off the code on `main` at `194ff91` —
`selectDirectivesById` and `resolveRoleDirectives` (`src/core/context.ts`: the warning literals at
`:122`, `:166`, `:173`, the `allowedIds = assignments ∪ global` union at `:169`, the ascending
`dangling` sort at `:172`, and the append order `:166` → `:173` → `:174`) and `buildDirectiveListing`
(`src/core/directives-list.ts`, which takes `selectDirectivesById(...).warnings` without a role filter
and `resolveRoleDirectives(...).warnings` with one) — and cross-checked against the shipped assertions
in `test/core/context.test.ts` and `test/core/directives-list.test.ts`. Edited in place without a
supersede or a state change, per the `spec-001` precedent `dl-041` cites.

**Revision (2026-09-24) — §5's global-directive enumeration gains `claim-evidence`, per
`task-094-write-the-baseline-rule-where-implementers-meet-it`.** The list is parenthetical but it is
an enumeration of what the loader adds for every role, and `roles.yaml` v1.1 binds a fourth global
directive, so the sentence would otherwise under-report what a role's context contains. The
resolution rules themselves — deduplicate by id, sort lexicographically, `custom/` wins over
`built-in/` — are untouched. Edited in place without a supersede or a state change.

**Revision (2026-10-05) — §6 states that the Memory scan primitives exclude archived documents by
default, per `task-171-make-memory-scan-primitives-fail-closed-archived-elements` (`dl-038` option 1).**
`dl-038`'s Actions ask for the new default to be stated here. The excluded set and the predicate are
unchanged. Edited in place without a supersede or a state change.

**Revision (2026-10-05) — §4 brought in line with `dna.yaml` as it is, per
`task-176-complete-spec-012-context-builder-dna-selection-relevance`.** §4 told the `dna-loader` to
always include `conventions`, a section `spec-002` v1.1 removed (its rules moved to directives, which
§5 already loads), and listed five `paths` categories where the schema has six since `task-138` added
`runs` (`spec-016` §4.1; `src/dna/schema.ts` `Paths`). The bullet now names no removed section and
includes the `paths` section whole. In the same pass, §5's global-directive enumeration gains
`security`, which `roles.yaml` binds globally since
`task-133-bind-builtin-security-directive-role-stop-tests-pinning` (`dl-059`) and which the enumeration
therefore under-reported (`grep -n -A8 '^global' .wingfoil/roles.yaml`). Selection rules, order and the
§7 envelope are untouched; the builder that implements them is `assembleExecutionContext`
(`src/core/context.ts`). The modules bullet now also matches an entry by path, not only by name, per
the approver's ruling D3 on this task (2026-10-05): a tech-spec's `scope:` is a path (`src/core`) or
prose led by one, which a name-only match never selected, leaving such an element with no module at
all. Edited in place without a supersede or a state change, as the two earlier Revision notes were.

**Revision (2026-10-05) — §6's sentence on the archived default names the primitives that have it,
per `task-176-complete-spec-012-context-builder-dna-selection-relevance`.** The sentence `task-171`
added said the primitives "the loader resolves an element with" exclude archived documents by
default. Since `task-176` the builder resolves the element from the commit's whole snapshot,
`loadMemoryDocumentsAtRev`, which takes no `includeArchived` and returns archived documents
(`grep -n "MemoryTypeScanOptions" src/memory/query.ts` lists the three lookups that do). It now names
those lookups and says how the builder keeps archived content out instead: it refuses an archived
subject and §6 drops archived candidates. The excluded set and the predicate are unchanged. Edited in
place without a supersede or a state change.

**Revision (2026-10-06) — §7 pins the payload's byte format (format 1), §4 carries `stacks` and reads
every scope entry, per `task-255-pin-the-context-payload-s-byte-format-carry-the-dna-stacks-keep-yaml-dates-verbatim-and-match-modules-by-every-scope-entry`.**
`dl-150` (`ready`, option B) asked §7 to state the bytes the implementation had left implicit — the
fenced YAML, the `### {section}` DNA sub-headings, the blank-line joins, the `:<path>` fallback heading —
and to put verbatim bodies between comment markers, so that a body's `#`/`##` headings no longer pass for
§7's literals; the header gains `format: 1` (`dl-149`), and a document with no `type` or `id` is left
out and reported rather than headed by a path. `dl-151` (`ready`, option A) adds `stacks` to §4's
always-included sections. `bug-232` (unquoted dates re-emitted as ISO timestamps) and `bug-233` (only
an entry's leading token read, no match for a file inside a module path, a trailing comma kept) are
fixed in the same change, so the bytes change once; dates are carried exactly as written. The
Consequences section asked that a change to the envelope supersede this spec; the change is made in
place, as `dl-150` (Rationale) and `dl-151` (Context) argue, because no consumer of the payload has
shipped (`task-218`, `task-195` are `backlog`), so no Determinism Index baseline exists to
re-establish. That Consequences bullet now says a later envelope change bumps the payload's `format:`,
while a change to caps, tiers or ordering still supersedes this spec. §7 also states that the golden
fixture prevails over the illustrative template. Every statement was checked against `serializeExecutionContext`,
`entryTokens`/`tokenSelectsModule`, `payloadCandidates` and `writtenFrontmatter` (`src/core/context.ts`) and the tests in
`test/core/context-payload-format.test.ts`. Edited in place without a supersede or a state change, as
the earlier Revision notes were.

**Revision (2026-10-30) — §5.1 states kind 1's reach without a `roles.yaml` and the unfiltered listing's
warnings, per `task-310-make-directives-list-honest-on-an-empty-project-and-flag-a-pending-binding-without-role`
(`bug-199`, `bug-411`, `bug-455`).** The Kind 1 bullet now says the warning needs a `roles.yaml`:
`directives list --role <r>` warned that a role had no assignments in a project with no `roles.yaml`
(`bug-199`), while context assembly already resolved nothing there. The closing paragraph said the
unfiltered listing carries kind 3 only, which was stale since `task-143` (skipped entries) and `task-144`
(scope disagreements), and now also gains kind 2 for every binding, with a form for a `global:` entry
(`bug-411`, design gate D1 (a), D2 (a)); it states the refusal of an unreadable `roles.yaml`
(`bug-455`). The table of the resolver's three kinds is unchanged. Every statement was checked against
`buildDirectiveListing`, `danglingBindingWarnings` and `readRolesYaml` (`src/core/directives-list.ts`) and
the tests in `test/core/directives-list.test.ts`. Edited in place without a supersede or a state change,
as the earlier Revision notes were.

**Revision (2026-11-07) — §2's `ContextRequest` gains the optional `label`, per
`task-354-remove-the-import-cycles-between-src-core-and-src-agent-and-the-surface-imports-bypassing-src-core`
(`bug-317`).** The readers at a revision labelled a file `<rev>:<path>` with whatever revision their caller
passed, so `agent execute`, which resolves `HEAD` once and builds the context at that sha, rewrote every
warning's sha back to `HEAD:` after the fact. The caller now names the revision itself; the rewrite goes. The
payload, its format and the determinism contract are unchanged: `label` reaches warnings and errors only.
Edited in place without a supersede or a state change, as the earlier Revision notes were.

**Revision (2026-11-18) — §7 makes every marker key unique and carries every typed scalar as written, §9
states the single resolution of `stateRef`, per
`task-379-make-the-context-payload-s-markers-unique-keep-scalars-verbatim-resolve-the-commit-once`
(`bug-265`, `bug-267`, `bug-381`).** A Memory document could reuse a directive's marker key through its own
frontmatter, and two documents could share one; such a document is now left out and reported, as an
unnameable one is, and an element whose key is a carried directive's refuses the context. The "Dates as
written" bullet becomes "Scalars as written": the mechanism `bug-232` gave timestamps now also covers the
null, boolean, integer and float types. The payload stays **format 1**: the envelope is unchanged, a
block's values read the same under the schema it is dumped with, and `dl-149` bumps a format only on a
backward-incompatible change. The Consequences bullet "Bounded by design" now states that same rule, in
place of "a change to the canonical envelope". Edited in place without a supersede or a state change, as the earlier
Revision notes were.

**Revision (2026-11-18) — §7 states what happens to two frontmatter keys of the same text, per
`task-379-make-the-context-payload-s-markers-unique-keep-scalars-verbatim-resolve-the-commit-once`.** Keeping
every typed scalar as written (`bug-267`) left a gap: `"1.50": x` beside `1.50: y` are two keys to the Memory
scan, which reads the second as `1.5`, and one key to the payload's schema, which then reports a duplicated
mapping key, and §7 did not say what follows. Such a Memory document is now left out and reported as
`W_MEMORY_UNREADABLE`, under the rule of a document that cannot be named, and an element with the same
defect refuses the context as `VALIDATION`, as its self-closing body does, because its frontmatter enters
`## 1. Task` and it cannot be dropped. The alternative of refusing the context as `VALIDATION` for every
document was rejected: one malformed sibling would then fail every context that finds it relevant. The check
runs before §6 bounds the set, so the selection is that of the remaining documents. The payload stays format
1. Edited in place without a supersede or a state change, as the earlier Revision notes were.

**Revision (2026-11-18) — §7 completes the frontmatter that cannot be rendered, per
`task-379-make-the-context-payload-s-markers-unique-keep-scalars-verbatim-resolve-the-commit-once`.** The
review of that task found that a merge key can leave one YAML key with two texts, so a value YAML had
overridden came back into the payload, and that frontmatter containing itself through an alias overflowed the
stack of the builder. Both are now left out and reported like two keys of the same text, and an element with
either defect refuses the context as `VALIDATION`. An ordinary merge override stays carried. The payload stays
format 1. Edited in place without a supersede or a state change, as the earlier Revision notes were.
