---
id: spec-017-workflow-commands-and-state-deduction
type: tech-spec
title: "Workflow commands and state deduction"
status: approved
scope: "src/workflow — `wingfoil workflow start|end|next|status|finalize|list|show|create|remove|adopt|rekey`, the active-workflow context and the deduction of workflow state from Memory"
supersedes: ""
release: "v0.3"
contributor: ""
credit: ""
tmpl_version: 260703   # Orignal template version
---

## Context

`minor-v0.3` ("WingFoil v0.3 - Project Workflow") lists P4.1–P4.9, P4.11, P4.13–P4.16, X1.1 and X1.2
among its `features:` (`docs/04_memory/planning/rl-v1/minor-v0.3.md`'s `features:`). Its Scope says that in v0.3
WingFoil "tells humans and agents what to do next and tracks it" but does not execute steps (P4.10) or
run checks (P4.12), both v1.0 (ruling R3, `release-planning-rel-v0.3-plan`). Two of its Success
Criteria bind this spec directly: "`workflow next` names the current step's verb, role and element",
and "The workflows under `.wingfoil/workflows/custom/` load through the workflow commands with zero
errors". The identify-specs rulings of the same plan (R11–R14, 2026-09-30) add a ninth command,
`workflow finalize` (R11), serve the `next` and `status` MCP Resources in v0.3 (R12), move git-hook
notifications to v0.4 (R13), and fold `dl-104` into the `spec-003` revision reviewed with this spec
(R14).

**Element provenance (`patch-v0.3.1`).** P4.21 (`cp-002`, `REQ-STATE-11`, BDD
`docs/02_requirements/02_bdd/features/p4-workflow/P4.21-element-provenance.feature`) adds two commands decided by
`dl-187`: `workflow adopt`, which records that an element added without linkage counts as created by a step, and
`workflow rekey`, which remaps the records of a renamed step key (§4.8, §7.11, §7.12). They ship in `patch-v0.3.1`
(`rekey` unconditionally: WingFoil-Templates' `software` charter renames step keys, approver ruling R6 of
2026-10-21, `release-planning-rel-v0.3.1-plan`, settling `dl-187`'s "if the packs rename");
`transfer`, the provenance shown by `memory history` and the warning of `memory add` without `--workflow` are v0.4
(`dl-187` "What changes elsewhere"; approver ruling 2026-10-21, `release-planning-rel-v0.3.1-plan`).

**What ships today.** One workflow operation, `workflowList`, registered under the `workflow` module
(`src/core/index.ts`, operation `workflowList`). It returns `loadWorkflowsYaml`'s result verbatim
(`loadWorkflowsYaml`, `src/core/loaders.ts`): the manifest plus every included file, validated against
`spec-003-workflows-yaml-schema`'s two layers, with two semantic checks, `E_WORKFLOW_FILE_NOT_FOUND`
and `E_NO_MAIN_WORKFLOW`. No check resolves a phase's `include:` against the loaded names (`bug-145`),
which is why the Kanban scaffold's include-by-path (`bug-144`) passes. The production MCP server
registers the read-only Resources `wingfoil://workflows` and `wingfoil://workflows/{name}`
(`registerWorkflowResources`, `src/mcp/workflow-resource.ts`, wired by `registerReadOnlyResources`,
`src/mcp/read-only-resources.ts`) and deliberately does not call `registerCoreModules` (`createMcpServer`,
`src/mcp/server.ts`), so the mechanical `wingfoil://workflow/list` URI exists only in tests.

**What is undefined.** Nothing states where an open main workflow is recorded, what "the current step"
is, how a phase's completion is known, how an `iterate_over` phase is walked, how a pending approval
is found, or what `workflow next` prints. Every consumer would re-derive these: `wingfoil agent
execute --next` (P5.3.1, `spec-016`), `agent list --waiting` (which `dl-135` point 1 defines as "a
step that is ready (`workflow next`, P4.4) and whose role is an agent role"), the X1 notification
baseline, and the MCP Resources. Two consumers deducing differently would give two agents two
different "next steps" from one commit — the failure REQ-SYS-07 and REQ-STATE-09 exist to prevent.

**What this spec does not redefine.** The YAML schema, its load-time diagnostics (codes, order, shape)
and the built-in token bindings are `spec-003`'s, as revised on 2026-09-30 with `dl-090`, `dl-104`,
`dl-105`, `dl-109`, `dl-134` and `dl-135`; until the code implements that revision, the fields it adds
reach the loader through `.passthrough()` (the phase schema of `src/workflow/schema.ts`). State machines are
`spec-001`'s; directive resolution is `spec-012` §5's; exit codes and formats are `spec-005`'s; the
grammar is `spec-008`'s; the MCP naming is `spec-004`'s; the operation table is `spec-006` §3's; the
baseline rules are `spec-006` §6's.

## Specification

### 0. Release boundaries

| Concern | v0.3 (this spec) | v0.4 | v1.0 |
|---|---|---|---|
| Workflow commands | `start`, `end`, `next`, `status`, `finalize`, `list`, `show`, `create`, `remove` (P4.2–P4.9; `finalize` ruling R11) | — | — |
| Step execution | reported, never run (`next` names the verb) | — | P4.10, REQ-STATE-04, REQ-INT-06 |
| `checks.pre/post`, `awaits.evidence` | listed with their binding, never evaluated | — | P4.12 |
| Phase records | written by `workflow finalize` (§7.9) | — | also written by the engine |
| Fallback (P4.15) | deduced: after a reject, the fallback step is reported as current | — | the engine applies `set_state` |
| Approval routing (P4.14) | resolved and reported; pending approvals listed | — | — |
| Notifications (X1.1/X1.2) | CLI output of `workflow status` / `next` (§5.3) | git hooks, the enabling setting, decision-type routing (ruling R13) | — |
| `mode` / `distinct_from` (`dl-134`, `dl-135`) | surfaced read-only in `next`/`show` | `--resume`/`--ref` (`dl-135`) | enforced with P4.12 |
| `cadence` (`dl-105`) | surfaced read-only | — | engine trigger |
| Collections in `iterate_over` (`dl-104` D2 (b)) | deduced (§4.6) | — | — |
| MCP Resources `next`, `status` | served (§9, ruling R12) | URI unification (`dl-040`) | — |
| MCP Tools for the mutating ops | declared `mutates: true`; not served (§9) | P5.2.3 | — |
| Element provenance (P4.21, `dl-187`) | `adopt`, `rekey` from `patch-v0.3.1` (§4.8, §7.11, §7.12) | `transfer`; `memory history` shows provenance; `memory add` without `--workflow` warns | — |

### 1. Inputs, baseline and determinism

**1.1 One baseline.** Every operation of this spec reads the repository **as committed at `HEAD`**:
`workflows.yaml` and the files it includes, `bindings.yaml`, `memory.yaml`, `dna.yaml`, `roles.yaml`,
the directive files, every Memory document's frontmatter, the existence of `produces:` artefacts, and
the commit history walk of §4.8. Two inputs may come from an older commit: the workflows an open instance is
deduced against (§4.8, *The instance's configuration*), and its bound element's status at its start commit (§4.4). The normative rule is `spec-006` §6 (`dl-080` (B)):

- The mutating operations (`start`, `end`, `finalize`, `create`, `remove`) gate on what they read, so
  item 1 ("a read that gates resolves at `HEAD`") applies.
- `next` gates too: it refuses an unresolvable `<ref>` (§10), and its first step is what `agent
  execute --next` launches on and records a run for (`spec-016`), so item 1 applies to it. R15 lists
  `next` with the exception; under item 1 it needs none, and the §6 sentence names it only for
  completeness.
- `status`, `list` and `show` gate nothing beyond resolving their operand, and `spec-006` §6 item 4
  would let them read the working tree (as the `command-baseline` directive's default, "a read that
  gates nothing keeps reporting the working tree", in its *Consequences already decided*,
  and `dl-084` (A), approve `2985b0ee`). This spec makes them read `HEAD` as well, as a **declared
  exception** to `dl-084` (A), `spec-006` §6 item 4 and that `command-baseline` bullet, justified by
  determinism: one deduction function answers `next`, `status` and the MCP Resources of §9, and it must
  not answer from two baselines. The exception is decided (approver ruling R15, 2026-09-30, `release-planning-rel-v0.3-plan`), and
  covers `agent list` and `agent show` as well (`spec-016` §5.1); `spec-006` §6 gains the sentence
  that declares it in the implementing task (Consequences).

Every payload carries the baseline it answered from (`dl-084` (A)).

**1.2 The working tree explains, never decides.** When the working tree differs from `HEAD` under the
Memory paths, `.wingfoil/workflows*`, the other configuration files §1.1 reads (`.wingfoil/memory.yaml`,
`.wingfoil/dna.yaml`, `.wingfoil/roles.yaml`, `.wingfoil/directives/`), a `produces:` pattern or the run-log
files (`dna.yaml` `paths.runs`, `<runs>/<element-id>.jsonl`, `spec-016` §4.1), the read-only operations emit the
diagnostic `W_UNCOMMITTED_INPUTS` naming the paths, and still answer from `HEAD`
(the `command-baseline` directive's "The working tree may be read to *explain* a refusal, never to decide one"; approver ruling R15, 2026-09-30, `release-planning-rel-v0.3-plan`). `spec-016`'s `agent list` and
`agent show` reuse this code and rule unchanged (`spec-016` §5, §5.1). The one exception is a guard over a filesystem effect (`dl-086`): `create`
checks that its target file does not exist on disk.

**1.3 Determinism rules** (REQ-SYS-07, REQ-STATE-09, REQ-SYS-03, REQ-STATE-02):
- No wall-clock value and no random value enters any deduction or output. Nothing is cached between
  invocations: recomputing at the same commit yields the same result byte-for-byte. The one future
  exception is `dl-105` R3 (a)'s "overdue", which, when it is computed at all, is computed only for
  the status display (§6.4); v0.3 does not compute it.
- Every collection has a declared order:

| Collection | Order |
|---|---|
| workflows (in `list`, MCP) | byte-wise ascending `name` |
| phases | declared order |
| iterations over Memory elements | ascending by the `{n}` token of the type's `id_pattern` when it has one (an id the pattern does not match after every one it does), else byte-wise ascending `id` |
| iterations over a collection | the collection's declared order (`spec-003` § "Collections") |
| open instances | most recently started first (§3.3); ties by byte-wise ascending instance id |
| frontier steps (§4.9) | instance order, then depth-first phase order, then iteration order |
| elements a step created or awaits | ascending `(type, id)` |
| directives | ascending id (`spec-012` §5) |
| approvers routed to | ascending `(name, email)` |
| diagnostics | load-time diagnostics in `spec-003`'s order, then this spec's: `W_UNCOMMITTED_INPUTS` first, then `W_MEMORY_*` by path, then `W_INSTANCE_WORKFLOW_UNKNOWN` in the start order of the plans it names (§3.3's order, ties by id), then `W_INSTANCE_CONFIGURATION_UNREADABLE` in the same order, then step-attached codes in frontier order; `workflow status` appends its own after them, `W_INSTANCE_PRE_MARKER` last, in the order of its `open` (§2, transitory, §3.2) |

- Memory documents are enumerated from `HEAD`'s tree in sorted path order, never by directory
  listing order.

**1.4 Tolerant reads** (`bug-031`, P4.13 scenario 3). A Memory document whose frontmatter does not
parse, has no `status`, or holds a status its type's machine does not declare is excluded from
deduction and reported as a diagnostic, never as a crash (`W_MEMORY_INVALID_STATE`:
`invalid state '<status>' for type '<type>' in <file>`, P4.13; `W_MEMORY_UNREADABLE`). `W_MEMORY_UNREADABLE` is a
Memory document a scan left out — this deduction's, or any other reader's built on the same scan — and its message
says what the reader did and why (from `minor-v0.4`, `bug-264`): `unreadable frontmatter in <file>: <reason>` when its
frontmatter does not parse, `<reason>` the parser's first line; `left out <file>: <reason>` for every other cause:
here `no frontmatter`, `no 'type' field`, `type '<type>' is not declared in memory.yaml`,
`no 'id' field` and `no 'status' field`; a document in a newer `format:`, `E_INVALID_FORMAT: <the dl-149 refusal>`;
a symbolic link, `a symbolic link is not read as a Memory document`; and the execution context's own reasons
(`dl-150` B), each ending in what the context cannot do (`…, so an execution context cannot name it`, or `carry it`,
or `…that closes it in an execution context`). `memory history` names the commit of a revision it cannot read after
the reason, ` (at <sha>)`, with the same two leads. Before `minor-v0.4` every cause had the first lead.
The six pre-`dl-019` plan files that carried no frontmatter (for example
`docs/05_plans/rl-v1/initial-design-rl-v1-plan.md`) were reported this way until `task-301` (`bug-389`) gave them
the `plan` frontmatter (`status: done`, `parent` set, so none is an instance, §3.2). A file with no frontmatter whose
path matches no type's `path` pattern is not a Memory document and is left out silently: the top-level
`docs/05_plans/X_*.md` plans `dl-019` grandfathers (`.wingfoil/memory.yaml` `plan.path`). In a `path` pattern a
token in the file name stands for one name, a token in a directory for one or more directories (the plan's
`{scope}` nests, as in `rl-v1/rel-v0.3`).

### 2. The workflow registry and its diagnostics

The registry is the loader's result (`spec-003` Layers 1–3) plus `spec-003`'s *core* checks, which need
`memory.yaml` or `dna.yaml` at `HEAD` (none reads `roles.yaml`) and therefore run in the workflow
operations of `src/core`, not in the loader (`spec-003` § "Diagnostics", "Runs in"). Every load-time code, its
severity, its message and its order are `spec-003`'s; this spec adds none.

Deduction raises its own diagnostics, in the same shape (`spec-003`: `{ code, severity, file, path,
message }`, one array named `diagnostics`; for these codes `file` is repository-relative), all of them warnings, because deduction never refuses:

| Code | Severity | Condition |
|---|---|---|
| `W_UNCOMMITTED_INPUTS` | warning | §1.2 |
| `W_MEMORY_INVALID_STATE` | warning | §1.4, P4.13 sc. 3 |
| `W_MEMORY_UNREADABLE` | warning | §1.4 |
| `W_UNRESOLVED_TOKEN` | warning | a token of a `where`, `produces` or action argument has no value on the element it resolves against (§4.1) — the element lacks the field, or the field is blank |
| `W_INSTANCE_WORKFLOW_UNKNOWN` | warning | an open plan — a plan with `parent` empty and status `draft` or `active` (§3.2) — whose workflow (§3.1) is one neither the instance's configuration nor the registry at `HEAD` loads, whoever added it; the plan is not an instance (§3.2): it is never the active instance, no `<ref>` selects it except rekey's workflow form (§7.12), and the warning is how `workflow list`, `status` and `next` report it |
| `W_INSTANCE_CONFIGURATION_UNREADABLE` | warning | from `minor-v0.4` (`bug-388`): the workflows an open instance reads at its configuration commit (§4.8, *The instance's configuration*) do not load, alone or against `HEAD`'s `memory.yaml` and `dna.yaml`; the instance is deduced against `HEAD`'s workflows. `file` is the instance's plan, `path` the configuration commit, the message `the workflows instance <id> reads, at <sha>, do not load: <first error>; it is deduced against HEAD's` |
| `W_APPROVAL_ROLE_WITHOUT_AUTHORITY` | warning | the member a `by_person` approval is routed to does not hold the `approver` role (§5.1) |
| `W_INSTANCE_PRE_MARKER` | warning | `workflow status` only, transitory (§3.2): an open instance it reports is kept only by the pre-marker rule — its start commit carries no start marker. `file` is the instance's plan, `path` is empty, the message is `instance <id> is kept by the pre-marker rule: restart it with workflow start`; one per such instance, in the order of the payload's `open`, after every other diagnostic of the payload |
| `W_ACTION_ARGUMENT_NOT_PASSED` | warning | `workflow list` only (§7.5): a `memory.add` action declares an argument `memory add` has no way to take (§6.1): neither `type`, `title` or `tags`, nor a token of the type's `id_pattern` or `path` that can be passed. `file` is the workflow's file, `path` is `phases[<p>].actions[<a>]`, the message is `memory.add argument '<name>' cannot be passed: type '<type>' has no token {<name>} in its id_pattern or path`, for a name `--set` reserves (§6.1), `memory.add argument '<name>' cannot be passed: memory add --set reserves the name '<name>'`, and for any other numeric token (§6.1), `memory.add argument '<name>' cannot be passed: memory add generates the numeric token {<name>}`; one per such argument, by workflow in registry order, then phase, action and argument in declared order, after every other diagnostic of the payload |
| `W_PROVENANCE_ORPHAN` | warning | a linkage, record or adoption in an instance's walk names a `<workflow>.<phase>` the instance's configuration does not declare and no `rekey` maps (§4.8); it is evidence of nothing. Not raised for a plan whose workflow neither the instance's configuration nor the registry at `HEAD` loads: that plan is no instance (§3.2), its walk is not read, and `W_INSTANCE_WORKFLOW_UNKNOWN` reports it |
| `W_PROVENANCE_CONFLICT` | warning | two or more maximal claims on one element in the walks — linkages and adoptions, none descending from another — that name different `(instance, step)` pairs after rekeys (§4.8); the element counts as created by none of them |
| `W_APPROVAL_RECORD_REFUSED` | warning | a record names a step of an `approval:` phase, would otherwise count for it, and has no `Approver:` line the authority rule accepts (§4.8), while no other record completes the step. `file` is the instance's plan, `path` the record's commit, the message `record <sha> does not complete <step key>, an approval: phase: <problem>`; in §1.3's order it is a step-attached code (`bug-559`) |
| `W_PHASE_ROLE_UNRESOLVED` | warning | a frontier step whose phase selects its role by a field (`spec-003` Layer 2) resolves to no role (§6.2). `file` is the instance's plan, `path` the step key; a step-attached code (§1.3), after the step's other ones. The message is `step <key> selects its role by field '<field>' of <type>:<id>, whose value '<value>' matches no case, and declares no default`; for a field with no value, `…, which has no single value, and declares no default`; for a phase bound to no element, `step <key> selects its role by field '<field>' but has no bound element` (`dl-229`) |

An error among `spec-003`'s diagnostics makes every workflow operation exit `1` (`VALIDATION`, §10), except that
`list`, `show`, `next`, `status`, `tree` and `agent list` (`spec-016` §5) answer when the only error is
`E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE`, and carry it in `diagnostics`. The workflow stays in the registry,
neither startable nor includable. Every command that writes, `workflow start --dry-run`, `memory add --workflow`,
`adopt --plan` and `agent execute` refuse.
"Startable" and "includable" are `dl-109` K1 (a)'s two booleans; `kind: main` reads as startable-only
and `kind: sub` as includable-only, which is the alias `dl-109` ratified.

### 3. Workflow instances and the active context (REQ-STATE-03)

**3.1 The record of an open main — a `plan` element.** A started workflow is a **workflow
instance**, recorded as a Memory element of type `plan` (`dl-019`; `memory.yaml` `plan`,
`.wingfoil/memory.yaml`, type `plan`): its `workflow` field names the workflow (after a rename, the name the instance's
workflow rekeys map it to, §4.8); its `element` field holds
the bound element's id when the workflow declares `element:`, or the context element's id (§3.5)
when it does not; its `parent` field (a new optional plan field) is empty. A plan whose `parent` is set
(`<workflow>.<phase>`) is a **phase plan**, not an instance. The instance id is the plan's id. No
other store exists: no `.wingfoil/state/`, no index file (REQ-SYS-03, `adr-007`). This keeps the
record inside Memory, where it can be inspected, amended and approved like any element, and it is the
practice already in use: `git log --format=%s | grep '^wf(plan)'` counts 26 `add`, 26 `submit` and 20
`finalize` commits at `997e8998`.

**The start marker** (`dl-217` (a), from `minor-v0.4`). Starting is an act, not a document's content: `workflow
start` writes its `wf(plan): add <id>` commit with the trailer `WingFoil-Start: <workflow>` — the name of the
workflow it starts — in the commit's final trailer paragraph, before the `WingFoil-Version:` line (`spec-008` §2,
`git-conventions` §8). `memory add` never writes it, with or without `--workflow`, and no option asks for it. A
**marked start** is the add commit of a plan whose `parent` is empty, in any status, that carries the trailer with a
non-blank value in that paragraph; the marked starts are read for the plans `HEAD` holds, as §3.3 finds their start
commits.

**3.2 Open.** A plan whose `parent` is empty is an **open instance** when all three hold:

- its status is `draft` or `active` (an **open plan**);
- its workflow (§3.1) is a workflow that the instance's configuration (§4.8) or the registry at `HEAD` loads and that
  is startable;
- `workflow start` opened it: its start commit (§3.3) carries the start marker, or — a plan added before the
  marker existed — carries none and no marked start is an ancestor of it (the **pre-marker rule**, transitory as
  stated below, which keeps the instances already open, `dl-217`'s ratification). A plan added without the marker once a marked start is in its
  history — by `memory add --type plan`, by hand, or by a build older than the marker — is not an instance,
  whatever it names and whatever its status.

An open plan naming a workflow neither the instance's configuration nor the registry at `HEAD` loads is no instance
and is reported `W_INSTANCE_WORKFLOW_UNKNOWN` (§2), whether or not it carries the marker; one naming a loaded
workflow that is not startable, and a phase plan (`parent` set), are ignored without a diagnostic. A plan that is no
instance is never the active instance, no `<ref>` selects it (§10: `workflow is not open: <ref>`) except rekey's
workflow form (§7.12), and no walk is read for it (§4.8).
A plan moved to another path starts at the commit that moved it (§3.3), which carries no marker: once a marked start
precedes it, moving an instance's plan ends it as an instance.

**A parked run** (`dl-224`, from `minor-v0.4`). A plan whose status is a `side` key of the `plan` machine (`spec-001`, the
`memory.yaml` at the baseline), and which would be an open instance if it were in that side state's `from`, is a
**parked run**: a phase plan (`parent` set) never is one. It is not an open instance, so it is never the active one,
and it is not a closed run either. Only `workflow status` lists it (§7.4). Every command that takes a `<ref>` and is
given its id refuses it with §10's `workflow is parked: <id>`; a workflow name selects open instances only.
`memory resume` makes it an open instance again, with the start commit it had, so the walk of §4.8 includes the commits
made while it was parked.

**The pre-marker rule is transitory** (approver ruling at `task-345`'s design gate, `D1` (a)). It exists only so that
the instances opened before the marker existed stay open; it is not part of the instance model. While it lasts:

- **It is made visible.** `workflow status` reports every open instance that only this rule keeps — an open
  instance whose start commit carries no marker — with the warning `W_INSTANCE_PRE_MARKER` (§2, §7.4): in the
  payload's `diagnostics` (`--format json` and `--format yaml`, and the MCP Resource that serves the same payload,
  `spec-004`), and, as every diagnostic `status` reports, on stderr as one success warning (§7.4, `dl-176` (a)):
  `warning: W_INSTANCE_PRE_MARKER (<plan file>): instance <id> is kept by the pre-marker rule: restart it with
  workflow start` under `--format console`. No other command raises it. An instance whose start commit carries the
  marker never gets it.
- **Its removal condition** is that no WingFoil repository holds an open unmarked instance, checked by zero
  `W_INSTANCE_PRE_MARKER` in `workflow status --format json` of each. Each such instance is ended (`workflow end`,
  or `memory deprecate` of its plan) and, when its run goes on, restarted with `workflow start`, which writes the
  marker.
- **Its removal** is tracked by a follow-up element with a target release. Once the condition holds, that element
  removes the rule — an unmarked plan is then never an instance — together with `W_INSTANCE_PRE_MARKER`, and amends
  this section, §2 and §7.4. The code that applies the rule says the same in its comment.

**3.3 Start order and the active instance.** An instance's **start commit** is the commit that added
its plan file; its start position is that commit's position in `git rev-list --topo-order HEAD`. The
open instances (§3.2) are ordered most recently started first; the **active instance** is the first. A plan that
is no instance takes no place in this order, so neither a draft plan just added nor a plan of ad-hoc work moves the
active instance.
`workflow end` of the active instance therefore makes the previous one active again (P4.3 sc. 2), and
ending the last open instance leaves no active instance (P4.3 sc. 1). Every operation that works on
one instance takes an optional positional `<ref>` — a workflow name (the most recently started open
instance of it) or an open instance id — and otherwise uses the active instance (REQ-STATE-03 fit
criterion).

**3.4 The bound element** (`dl-109` K2 (a) with (b); `spec-003` Layer 2 `element`). Three cases:

- **Declared.** A workflow that declares `element: T` is started with `--element T:<id>`
  (`spec-008` §7). When the argument is absent, the bound element of the active instance is inherited
  if its type is `T`; otherwise `start` refuses. The element must exist at `HEAD`; the `<id>` may be a short reference (`spec-008` §7), resolved among the documents of `T` at `HEAD`, and the instance binds the element's full id.
- **Self-creating.** A startable workflow that declares no `element` and whose own phases contain a
  `memory.add(type: T)` — the four ingest mains (the header comment of `bug-ingest.yaml`: "No fixed `element:`"),
  `vision-change` (`capture`, a `change-proposal`, `dl-132`) and `sw-life-cycle`
  (`seed-first-release-line`, `sw-life-cycle.yaml`) — starts **unbound**. Its
  **creating phase** is the first of its own phases that declares a `memory.add`, and `T` is that
  action's type. The instance's element is **bound when its first element is created**: it is the
  element of type `T` that the creating phase's step created (§4.8, linkage) with the oldest add
  commit. From then on every rule that resolves against "the bound element" — `{id}` in `produces`,
  `state` evidence, approval detection, completion — resolves against it. Until then the instance
  reports `element: null`, its frontier is deduced as usual (for the ingest mains, whose creating
  phase is the first, that is the creating step), and its `{id}` tokens are pending, not
  unresolved (no `W_UNRESOLVED_TOKEN`). Further elements linked to the same step are listed in
  `Instance.created` and do not change the binding: an ingest main captures one element per instance
  ("Capture a single defect report", `bug-ingest.yaml`'s `description`).
- **None.** A workflow that declares no `element` and adds none has no bound element.

A workflow that is includable as well as startable (`dl-109`) self-binds only when it runs as an
instance; included, it has the element its includer provides (`spec-003` Layer 2 `element`).

**3.5 The context element** (`bug-413` option (c), from `minor-v0.4`). A workflow that declares no `element` — an
**element-less main**, the self-creating ones of §3.4 included — may record a **context** (`Instance.context`): the
id of the element the run is started in, written into the plan's `element` field — as the practised plans do
(`docs/05_plans/rl-v1/rel-v0.3/bug-ingest-rel-v0.3-planning-findings-plan.md`: `workflow:
"bug-ingest"`, `element: "minor-v0.3"`). `start` decides it in this order:

- `--element <type>:<id>` sets it: the element must exist at `HEAD`, of any declared type, and the `<id>` may be a
  short reference (`spec-008` §7), resolved among the documents of `<type>`; the plan records the full id;
- `--element none` clears it: the plan records no context;
- with no `--element`, the context is the active instance's bound element when the active instance's workflow
  declares `element:`; when the active instance is itself an element-less main — one ingest started while another
  is open, or a run started while the lifecycle instance is active — or no instance is open, there is none.

`--element none` on a workflow that declares `element:` is refused as an absent element is (§10). The context
never binds and never enters deduction; what the
bug-ingest comment's "the created Memory file inherits that element" means for the created element's
frontmatter is the Memory pillar's, not this spec's.

### 4. State deduction (P4.13, `adr-007`, `adr-008`)

**4.1 Scope chain and tokens.** Deduction walks an instance's workflow with a scope: the bound element
(or collection entry) of each enclosing workflow, from the instance down to the phase. In a `where`
value, a `produces` pattern or an action argument:
- `{<type>.<field>}` resolves to `<field>` of the nearest enclosing element of type `<type>`;
- `{<field>}` and `{element.<field>}` resolve to a field of the innermost bound element; `{id}` is
  that element's id;
- `{item}` and `{item.<field>}` resolve to the innermost collection entry's key and field
  (`spec-003` § "Collections");
- inside a `{ type: T, path }` `produces` entry, `{T.<field>}` resolves against each element the step
  created of type `T` (`dl-104` D3);
- in an action argument of a phase that declares a selection (`spec-003` § "Selections"),
  `{T.<field>}` for a type `T` the selection selects resolves against each selected element of type
  `T`, so the action runs once per such element (`release-planning.build-backlog`'s
  `memory.add(type: task, …, bug: "{bug.id}")`: one fix task per selected bug); `{element.<field>}`
  still names the innermost bound element. An action names at most one selected type. One that names several
  (`dl: "{decision-log.id}", bug: "{bug.id}"`) is not expanded into pairs: it is offered once, without those
  arguments and with no diagnostic. Write one action per type, as `build-backlog` does (`bug-294`).

A token with no value leaves its pattern unresolved: the evidence that uses it is not satisfied, and
`W_UNRESOLVED_TOKEN` names it. A token whose type is in no enclosing scope is caught at load time
(`spec-003` `W_PHASE_TOKEN_OUT_OF_SCOPE`). Tokens are substituted as whole values, never evaluated
(`dl-090` Q3 (a)).

**4.2 What an action acts on.** Each Memory action of a phase has a **target**, fixed by its position
and its token:

| Action | Target |
|---|---|
| `memory.add(type: T, …)` | creates an element; the element is **created by** the step when its add commit carries the step's linkage (§4.8) |
| `memory.submit\|approve\|reject\|deprecate`, `element.set_state`, `element.set_release` **before** any `memory.add` in the phase | the phase's **selection** when it declares one (`spec-003` § "Selections"); otherwise the bound element |
| the same tokens **after** a `memory.add(type: T)` in the phase | the elements of type `T` the step created — in a self-creating workflow's creating phase, that is the bound element (§3.4) |
| `<T>.set_state(…)` | the bound element when `T` is its type; otherwise the elements of type `T` created by an earlier step of the same workflow pass (same instance, same enclosing scope); otherwise the phase's selection when it selects `T`; otherwise nothing |
| `<T>.sync_state(…)` | the elements its argument names; a sync is derived from other elements' state and is never evidence |
| every other token (`agent.*`, `git.*`, `tests.*`, `cli.run`, …) | nothing |

An untyped Memory action with no target at all is `spec-003`'s load-time `W_PHASE_ACTION_UNTARGETED`
(none on this repository since `task-199` gave `end-of-life.deprecate` a selection).

**4.3 Evidence** (`spec-003` § "Evidence", `dl-104` D1 (c), D3, D4). A phase is **complete** when every
kind of evidence it declares is satisfied:

| Kind | Satisfied when |
|---|---|
| `state` | the bound element's status is at or after the phase's exit state (§4.4) in its type's `sequence` |
| `created` | for each type `T` the phase adds: the step created at least one element of `T` — through its add commit's linkage or an adoption record (§4.8; an adoption is `created` evidence only, never `record` or `state`, `dl-187` rule 4) — each of them is at or after the state the phase's later actions leave it in (§4.4 applied to it), and each `{ type: T, path }` entry resolves to a committed path for each of them. An element the step created that is archived at `HEAD` (§4.11) counts as handled: it is left out of the at-or-after check and of the `{ type, path }` check, and `workflow next` does not report it pending (`bug-570`). When every element of `T` the step created is `deprecated`, the step counts as having created no element of `T`; a `superseded` one is a decision the step delivered, and still counts as created. A step that created **no** element leaves this kind satisfied when the phase declares other evidence, and otherwise **missing**, completed only by a `record`; it is missing in the same way, whatever else the phase declares, while a `scope_only` entry of its selection matches |
| `produces` | every string entry, resolved (§4.1), matches at least one path in `HEAD`'s tree (a pattern ending in `/` matches when a committed file lies under it). When the files an entry matches include Memory documents, only the instance's **own** documents count (below). An entry `spec-003` flags `W_PHASE_PRODUCES_OWNER_IMPLICIT` is shown but is **not evidence** until it is rewritten in the `{ type, path }` form: under `dl-104` D3's default it would name a file of the workflow's element that the phase never writes (a task-named spec), or one that exists from the start (the release-line's own file) |
| `selection` | no Memory document at `HEAD` that the selection reads matches the phase's `where`, documents of a type and status `scope_only` names (`spec-003` § "Selections") excluded. The selection reads, for a type `T` that an earlier phase of the same workflow adds (`memory.add(type: T)`), the instance's own documents (below); for any other type, every document, since such a selection sweeps the repository (`dl-016` §1); an archived document (`deprecated`, or `superseded`, §4.11) never matches. When `scope_only` names every entry (below) and neither `where.type` nor `where.status` holds a `{…}` token, the phase does not declare this kind |
| `include` | the included workflow is complete for the element(s) or entries it runs on (§4.5, §4.6) |
| `awaits` | never in v0.3 — its `evidence` is a check, evaluated from v1.0 (P4.12); the phase completes by a `record` |
| `record` | a phase record for the step exists (§4.8) |

A phase that declares none of the first six is a **checkpoint**: its only evidence is `record`. A phase
with `approval:` also needs what §5.1 says. The evidence of a completed phase is not re-checked in any
other way: files are not diffed, checks are not run (P4.12, v1.0).

**Evidence that can be false** (`bug-295`). A typed `<T>.set_state(s)` on elements an earlier step created is not
evidence by itself. A phase that only approves such an element declares a selection that stops matching once the
approval is given, and lists every state before it: `retrospective.approve` selects `retro-{release.version}` in
`draft` or `in-discussion`, so a retrospective never submitted does not complete it (type `retrospective` from `task-406`,
`spec-021`; `decision-log` before). A literal `produces` path proves
that the file exists, not that the phase changed it. A phase whose files exist before it runs therefore needs another
evidence: `user-docs.align-user-docs` and `agent-docs.align-agent-docs` declare `approval:` and complete by the
approver's record (§5.1).

**A selection that never empties** (`dl-160`). An **entry** of a selection is a type of its `where.type` paired with a
status of its `where.status`. A pair whose status is no state of that type, and a value carrying a `{…}` token, are not
entries; a selection with no `status` key has none. At load, each entry goes through the phase's actions in order:
- an action applies to it when its target (§4.2) is the selection, for its type; a typed `<T>.set_state(s)` also
  applies to an entry of `T` when it targets the elements an earlier phase created, because the selection then reads those same
  documents (`retrospective.approve`);
- the entry's status moves as in §4.4, and an action the machine refuses leaves it where it is.

The entry leaves the filter when one of these holds:
- a status it reaches is outside `where.status`, is archived (§4.11), or is one `scope_only` names for its type;
- an `element.set_release(v)` applies to it, `where` has a `release` key, and that key does not hold `v`, compared as written
  and without quotes.

An entry that never leaves, and that `scope_only` does not name, is `W_PHASE_SELECTION_NEVER_EMPTIES`.

**A selection that captures a verb** (`bug-349`). In a phase with a selection an untyped verb before any `memory.add`
acts on the selection, not on the bound element (§4.2), and the phase has no `state` evidence from it.
`W_PHASE_SELECTION_CAPTURES_VERB` reports it when the machine lets the verb move the bound element from the state it is
in there, and lets it move no entry of the selection, each taken in the status the phase's earlier actions leave it in. For
a selection with no entries, it must move no state of a selected type. A verb that can move an entry was meant for the
selection, and is not reported.

**Own documents** (`bug-488`). A Memory document is an instance's **own** when one of these holds:
- a counted linkage or adoption (§4.8) of the instance names it;
- it is the bound element, or the element of an enclosing iteration, of the step;
- a `wf(<type>): add` commit inside the instance's walk names it, and no linkage or adoption gives it to another
  instance (a document in a `W_PROVENANCE_CONFLICT` is nobody's).

A later `submit` or `approve` inside the walk does not make a document own. A document added before the start, or
committed without a `wf()` add, is taken in with `workflow adopt`. So a second instance never completes a step from
what another one created (`bug-488`). A file outside Memory counts by existence.

**4.4 Exit states.** A phase's exit state for the bound element is computed statically, by applying
the phase's actions that target the bound element (§4.2) in order along its machine (`spec-001`),
starting from the state the previous phase leaves it in. The first phase of a workflow starts from:
the lowest-`sequence` value of the governing `where.status` when the workflow runs under
`iterate_over`; the including workflow's state at the including phase under a plain `include`; the
type's first state at the `memory.add` of a self-creating workflow's creating phase; for a startable workflow bound by
`element:`, the state below; otherwise the type's first state. `element.set_state(s)` and `<T>.set_state(s)` yield `s`;
`memory.submit` yields
the target of the forward edge from the current state; `memory.approve` yields the gate's approve
target. The same computation, applied to a created element from the type's first state at its
`memory.add`, gives the `created` target state. A state reached by a reject edge that lies forward in
the `sequence` (a `bug` rejected `open → closed`) is "at or after" the exit state, so the phase counts
as complete: the decision was taken. If the exit state cannot be computed, `spec-003`'s
`W_PHASE_EXIT_STATE_UNDETERMINED` is raised at load and the phase's `state` evidence is unsatisfied.

*The start of an instance bound by `element:`* (`bug-335`). A phase is **determined** from a start state when each of its
actions that targets the bound element (§4.2) applies along the machine; a plain `include`, when every phase its sub runs
on the same element is. Actions on created elements do not count here. The start is the first of these from which every
phase of the workflow is determined:
1. the type's first state;
2. the element's status at the instance's start commit (a preview reads `HEAD`);
3. the earliest state of the `sequence` that does it.

With none, it is the type's first state. So an instance started on an element already waiting for the first phase's
approval needs no `record`, and the start commit, not `HEAD`, keeps the start fixed while the element moves. The load
check knows no instance: it takes 1, then 3, and raises the warning, from the type's first state, only when neither exists.

**4.5 Plain `include`.** The sub runs on the including workflow's bound element (or on none). The
phase is complete when every phase of the sub is complete or skipped (§4.10).

**4.6 `iterate_over`** (P4.16, REQ-STATE-07, `adr-003`'s live query).

*Over a Memory type.* The `where` map is split in two: its `status` key is the **entry filter**, every
other key is the **scope filter**. Candidates are the documents of type `iterate_over`, at `HEAD`,
whose frontmatter matches the scope filter by `spec-003`'s match rule (an equal value; membership in a
list value; a list-valued field matches when the two lists share an element —
`release-cycle.yaml`'s `tags: ["{release.version}"]` against a task's `tags:` list). A candidate is:
- **eligible** when it also matches the entry filter and no phase of the sub before its current phase is
  complete other than vacuously;
- **entered** when a phase of the sub before the sub's current phase (§4.9) is complete for it other than
  vacuously (§4.7), and the sub is not complete;
- **complete** when the sub is complete for it;
- otherwise ignored.

The entry filter alone would drop an element the moment the sub moves it on (a `task` leaves
`backlog` in `dev-loop`'s `start`), so entered elements stay visible through the scope filter.

*Over a collection* (`dl-104` D2 (b)). Candidates are the collection's entries at `HEAD` that match
`where`, in declared order; collections carry no status, so every candidate is eligible until the sub
is complete for it, entered once a phase of it before its current phase is complete other than vacuously, and
complete with the sub.

*Over an element's field* (`iterate_over: element:<field>`, `spec-003` § "Collections", `task-230`). The
entries are the list in `<field>` of the innermost bound element (the frontmatter read at the snapshot's
commit, §1), and they follow the collection rule above. The iteration's scope is labelled
`<type>:<id>/<field>#<key>` — the element the list was read from, then the entry's key (§4.8 `WingFoil-Item`,
§8) — so two elements whose lists share a key (two releases' `w0`) never share a phase record. An explicit
empty list (`waves: []`) has no entries: the phase is vacuously complete, with the note below. An **absent**
field, no bound element, a value that is not a list, or entries with a key problem (no key, a duplicate, a key
outside the ID characters) leave the candidates undecided, as a `where` token with no value does: the phase is
one unexpanded step, reported as `W_UNRESOLVED_TOKEN` at `phases[<i>].iterate_over` with the reason
(`collection 'element:<field>' of <type>:<id> has no field '<field>'`, `… is not a list`, `… entry <n>: <key
problem>`), so a release planned without `waves:` never reads as a finished implementation.

The entries are ordered keys, but like every collection entry each is a candidate until its iteration is
complete: **all listed entries are open at once**, and the frontier carries the steps of every one. Nothing
makes a later wave wait for an earlier one; a project that wants waves in sequence lists only the waves to open
now and appends the next at the previous one's re-plan (`wave.yaml`). A sequential `element:` iteration is not
specified here.

*Limit.* Inside an `element:` iteration the innermost frame is the collection entry, so a sub bound to the
enclosing element and included there (§4.5) is keyed and recorded per entry, and `state` evidence would have no
element to read. The registry refuses a phase that would declare it there (`E_PHASE_STATE_IN_COLLECTION`,
`spec-003`; `bug-347`).

The phase is complete when no candidate is eligible or entered. When no candidate is eligible, entered
or complete — there is none, or every one is ignored (P4.16 sc. 3's "no task has `status: backlog`",
where an empty scope filter makes every task a candidate) — it completes with the note
`no elements matched the iterate_over filter` (P4.16 sc. 3) and is **vacuously complete** (§4.7). A
`where` token with no value leaves the candidates undecided: the phase is then one unexpanded step,
missing `include`, and the token is reported (`W_UNRESOLVED_TOKEN`). REQ-STATE-07's "N elements matching the `where` filter" is read as the eligible
plus entered candidates defined here, which keeps an element counted after the sub moves it out of
the entry filter; the SARD wording is amended with this spec (Consequences), together with `dl-104`
Action 1's "or collection entries".

**4.7 Live queries after the workflow has moved on.** A selection or `iterate_over` phase is a live
query over current Memory (REQ-SYS-03): an element that matches later reopens it. Two rules keep that
from undoing finished work:
- a live-query phase is also **complete** once a later phase of the same workflow pass is complete
  other than vacuously; a candidate that matches after that point is reported as `late` in
  `status` (and, if it sits in a gate state, among the ungated elements of §5.1), never put back on
  the frontier — a bug opened while a release is in development does not reopen that release's
  planning. For an `iterate_over` phase the late candidates are the ones still eligible or entered;
  each is counted in the `late` count of `iterations` (§8), and an element (not a collection entry, which is no
  `ElementRef`) is listed in the instance's `late`; for a selection they are the elements it matches, those
  `scope_only` names excluded, and the phase is a live query even when it names every entry;
- a phase that is complete only **vacuously** (an `iterate_over` with no candidate counted, a selection
  matching nothing whose only other evidence is a `created` with no element, or a plain `include` whose
  sub completed only vacuously) never makes an earlier phase complete or skipped by this rule or by §4.10.

**4.8 The history walk: records, linkage and re-entry.** Deduction reads commit history once per
invocation, per open instance, over a bounded **walk**: the commits reachable from `HEAD` and not
reachable from the parents of the instance's start commit, read with their subject and trailers.
Four things are found there.

- **Linkage.** An add commit (`wf(<type>): add <id>`) whose trailers carry
  `WingFoil-Instance: <instance-id>` and `WingFoil-Step: <step key>` makes the element it adds
  **created by** that step. `memory add` writes them when given `--workflow <ref>` (§7.10); `next`
  reports every `memory.add` action with those options filled, so following the reported command
  links the element.
- **Records** (`dl-104` D1 (b); `spec-003` § "Evidence"). A commit whose trailers carry
  `WingFoil-Phase: <workflow>.<phase> completed`, `WingFoil-Instance: <instance-id>` and the step's
  `WingFoil-Element: <type>:<id>` or `WingFoil-Item: <collection>#<key>` is the phase record of that
  step. In v0.3 it is written by `workflow finalize` (§7.9). On a phase that declares `approval:`, a record counts
  only with one `Approver:` line, as `workflow finalize` writes it (§7.9): the role `approver`, naming the commit's
  author, who holds that role in the `dna.yaml` of the record's first parent. These are the predicates of
  `spec-020` §4.10. Any other record leaves the phase pending, with `W_APPROVAL_RECORD_REFUSED` (`bug-559`).
- **Provenance records** (`dl-187`, P4.21, REQ-STATE-11; from `patch-v0.3.1`). Empty commits outside the `wf()`
  grammar, in the `workflow finalize` family:
  - an **adoption**, subject `workflow: adopt <instance-id> <step key> <type>:<id>`, trailers
    `WingFoil-Instance: <instance-id>`, `WingFoil-Step: <step key>` and `WingFoil-Adopted: <type>:<id>`, makes
    the element **created by** that step exactly as linkage does, for `created` evidence only (§4.3). It is never
    a `record` and never `state` evidence, so it cannot pass a gate, and since `created` evidence is not cut by a
    re-entry, it neither cuts nor is cut by a reject or a park (`dl-187` rule 4);
  - a **rekey**, subject `workflow: rekey <instance-id> <from> <to>`, trailers `WingFoil-Instance`,
    `WingFoil-Rekey-From: <workflow>.<phase>` and `WingFoil-Rekey-To: <workflow>.<phase>`: every linkage, record
    and adoption of that instance that the rekey commit descends from and that names `<from>` (with any `@<scope>`
    suffix, which is kept) is read as naming `<to>`. Rekeys apply in walk order, so a chain `a → b`, `b → c`
    maps `a` to `c`; the mapping stays in the commit, so a reader comparing phases across releases can follow it
    (`dl-187` "Constraints on every reader"). From `minor-v0.4` `<from>` and `<to>` may both be a workflow name
    (`bug-424`): every such entry that names `<from>.<phase>` is read as naming `<to>.<phase>`, and the instance's
    workflow, when it is `<from>`, is `<to>`. Both forms apply in one walk order. The plan's document is not edited.

  **One owner** (`dl-187` rule 3). An element is owned by the step whose linkage its add commit carries, or by the
  step an adoption names. An element's claims are its linkages and its adoptions in the open instances' walks, read
  after rekeys and orphans. Its **maximal** claims are those no other claim of it descends from. They are grouped by
  `(instance, step)` (`dl-204` (b)): when they fall in one group, the element is owned by that step, every claim of
  the group counts, and the owner is reported under the first claim in instance-id, step-key, then commit order; when
  they fall in two or more groups, the element counts as created by none of them and `W_PROVENANCE_CONFLICT` names the
  maximal claims, until v0.4's `transfer` resolves it — `dl-187` rule 3's "refused until one is withdrawn", read for
  deduction. So two agreeing adoptions written on sibling branches (a `release/X.Y` line merged forward into `main`)
  are one owner, and so are two add commits naming one element at one step (a cherry-picked add that keeps its
  trailers), the case approver ruling (ii) of 2026-10-24 (`task-293` review) settled for linkages alone. A new `adopt`
  of an owned or conflicted element is refused as already owned, naming the first of its owners in instance-id then
  step-key order. **Orphans:** after rekeys, a linkage, record or adoption naming a `<workflow>.<phase>` the registry
  does not declare is evidence of nothing and owns nothing, so its element can be adopted again; `W_PROVENANCE_ORPHAN`
  names it, and `adopt --plan` lists it (§7.11). A later rekey that maps an orphaned adoption onto a step that already
  holds an adoption of the same element resolves the two by the rule above. A plan whose workflow the registry does
  not load is no instance (§3.2): its walk is not read, so its records own nothing and raise no `W_PROVENANCE_ORPHAN`;
  `W_INSTANCE_WORKFLOW_UNKNOWN` reports the plan (`task-293` design D3 (a)).
- **Re-entries.** A commit that moved an element to an earlier position of its `sequence` — a
  `reject` (`wf(<type>): reject <ids> [<from> → <to>]`) or a `park` (`dl-110`) naming it. After a
  re-entry of the element a workflow pass runs on, the `record` and `state` evidence of the phases
  from the `fallback.step` of the phase whose gate state was `<from>` onward counts only if its
  commit is newer than the re-entry commit. For `state`, that commit is the latest commit in the walk
  whose Memory-operation subject names the element and left it at its current status: a
  `wf(<type>): <verb> <ids> [<from> → <to>]` subject whose `<to>` is that status, or a subject with no
  bracket — `add` and `submit`, which `memory add` and `memory submit` write without one — at which the
  element's file holds that status (read from its frontmatter, as `memory history` reads it). When no
  subject does, it is the latest commit that changed the element's file. Phases
  before `fallback.step` keep their evidence, and `produces` evidence is not affected. This is how the
  fallback step becomes current after a reject (§5.2): after `dev-loop.review` is rejected, `start`
  and `design` stay complete, `red` needs a new record, and `review`'s `state` needs a new `submit`.
  A `park` whose `<from>` is no gate state a phase holds (a task's `in-progress` in `dev-loop`)
  reaches no phase's cutoff: the element's state alone decides, and the first phase whose `state`
  evidence the returned state no longer meets (`dev-loop`'s `start`) is current again. A `park` whose
  `<from>` is a held gate re-enters at that phase's `fallback.step`, like a reject.
  **Newer** means *descends from* (for re-entries, adoptions and rekeys alike): a commit is newer than the re-entry commit when the re-entry commit
  is a strict ancestor of it, decided through the parent links the walk reads. Neither the commit date
  nor the position in `--topo-order` decides it. A record made on a branch that had not seen the reject
  does not count once that branch is merged, whichever parent order the merge has. When several
  re-entries reach a phase, its evidence must descend from each. A plain `include` runs on the same
  element, so the re-entries that reach the including phase reach every phase of its sub. An
  `iterate_over` phase does not hand its own re-entries to its iterations: each iteration runs on
  another element (or a collection entry, which has none), and only that element's re-entries cut its
  sub's evidence (approver ruling 2026-10-09, `task-202`).

A commit older than the start commit is outside the walk: a record, linkage or reject from before
the instance was started does not count for it.

**The instance's configuration** (`US-6-E2`, `bug-388`, from `minor-v0.4`). An instance whose start carries the start
marker is deduced against `workflows.yaml`, the files it includes and `bindings.yaml` as its **configuration
commit** holds them: the newest `rekey` record of the instance in its walk, with or without `--move` (§7.12), or else
its start commit. So a commit that renames a workflow, inserts a phase or adds evidence does not change the progress
of a run already open. Of two such records on unrelated branches, the first in the walk's `--topo-order` counts.
Everything else is read at `HEAD`, the start status of §4.4 excepted: the Memory documents, `memory.yaml`, `dna.yaml`, `roles.yaml` and the directives.
A configuration that does not load against them is replaced by `HEAD`'s, with `W_INSTANCE_CONFIGURATION_UNREADABLE`.
A pre-marker instance (§3.2) reads `HEAD`'s workflows. To adapt in-flight work to a restructured workflow, the
approver writes a `rekey` (§7.12). When the old governance must stay in use meanwhile, the restructuring and those
records are made on a branch, and its merge carries both (`dl-187` D5).

**Cost** (REQ-PERF-03, `workflow next` < 1,000 ms p95). One deduction reads `HEAD`'s tree once and the
Memory frontmatter once. It reads history with one `git merge-base --octopus` over every open instance's
start commit and one `git log` over the union of the open instances' walks: the commits reachable from
`HEAD` and not from that merge base's parents. With no common ancestor, the walk is not bounded. It then
makes one lookup per element that has a re-entry in the walk, and one batched read of those elements' files at
the bracketless `add` and `submit` commits that name them. The merge base is an ancestor of every
start, so no commit any instance's walk holds is cut off. The oldest start alone would cut one off in a
branching history: a commit on another branch that precedes the oldest start. When a record carries an `Approver:`
line, one more batched read gives the `dna.yaml` of those records' first parents. The start statuses of §4.4 are one more
batched read, made only when an open instance needs one.
Nothing scales with the full history. The configuration is read at `HEAD`, and the workflows once more per
distinct configuration commit of the open marked instances, resolved once: no loader resolves the revision again,
the tree is listed once and filtered in memory, the manifest, the workflow files, the bindings, `memory.yaml`,
`dna.yaml` and the Memory templates are read in one batch, and the Memory documents and the directives in one batch
each, never one read per file. `workflow next` lists the directives' folder with one more `ls-tree`. The number of git
processes one `workflow next` starts is pinned by a test on a fixed fixture, so it cannot creep back. The fit
criterion is verified by timing tests in the implementing task, on this repository's history, in-process and
as the spawned command; it is not measured here.

**4.9 The current step and the frontier.** An instance's phases are sequential. The **current phase**
is the first phase that is neither complete nor skipped. When it is an `include` or `iterate_over`
phase, deduction descends into the sub for each eligible or entered candidate, in iteration order. The
**frontier** of an instance is the list of leaf steps reached this way; a leaf step is
`(instance, trail, scope, phase)`, where `trail` is the chain of `(workflow, phase, scope)` from the
instance to the step and `scope` is the step's element or collection entry. A step's **key** is
`<workflow>.<phase>`, followed by `@<type>:<id>` or `@<collection>#<key>` when it has a scope (e.g.
`dev-loop.red@task:task-130`); within one instance a key names one step. Several steps are ready at
once when several iterations are in flight (parallel `dev-loop`s, `dl-014`).
**A key given to a command** (`--step <key>` of `finalize`, `adopt`, `memory add --workflow` and `agent execute`)
names the frontier step whose key equals it. A key without a scope (`<workflow>.<phase>`, no `@`) that equals no
frontier key names the frontier steps of that workflow and phase whatever their scope: exactly one is the step it
names (a key copied before a binding resolved, `bug-ingest.capture` for `bug-ingest.capture@bug:<id>`, `bug-468`);
two or more are refused, listing their keys (§10); none is the out-of-frontier refusal (§10). A key with a scope
is matched exactly, and so is every key everywhere else (records, trailers, `rekey`'s `--from` and `--to`).
Whatever the key given, the step's full key is what the command writes and prints. An instance is
**complete** when its frontier is empty, except an abandoned instance (§4.11): its frontier is empty because
nothing can be deduced, and it is reported `complete: false`. Every instance's workflow is loaded (§3.2), so no
other instance has an empty frontier it cannot deduce.

**4.10 Optional phases.** A phase with `optional: true` whose evidence is unsatisfied is **skipped**
when a later phase of the same workflow is complete other than vacuously (§4.7); otherwise it is
current, and the step reports `optional: true`; the frontier then also carries the steps of the following
phases that are not complete, up to and including the next non-optional one, which the optional phase does
not hold back. From v1.0 an
optional phase is also skipped when its `checks.pre` are unmet (`spec-003` `optional` row).

**4.11 Archived elements.** A candidate or bound element in `deprecated`, or in `superseded` on
`adr`/`tech-spec` (REQ-STATE-06, `dl-065`), is neither eligible nor entered; an instance whose bound
element (declared or self-bound, §3.4) is archived reports `abandoned: true`, an empty frontier, no phase progress and
`complete: false` (§4.9). A self-bound element stays bound when it is archived: a later element the creating
step linked does not rebind the instance. A selection never matches an archived element either (§4.3). An
element a step created that is archived later, other than the bound element, is handled for that step's `created`
evidence (§4.3): a duplicate withdrawn with `memory deprecate`, with or without a `Reason:`, no longer holds the step
open (`bug-570`). The bound element archived still abandons the instance.

### 5. Approvals, fallback, notifications and third parties

**5.1 Pending approvals and routing** (P4.14, P4.5, X1.1). A phase that declares `approval:` holds an
approval on every element its actions move through a `gates` state — its **carried elements**:

| Carrier | Awaiting while |
|---|---|
| the bound element | it sits in a gate state the phase's actions pass through: the state an approve edge leaves (`memory.approve`, or a `set_state` to a gate's approve target — `release-line-cycle.approve`, release-line `planning`, `.wingfoil/memory.yaml`, `release-line`'s `gates`), or the gate state a `memory.submit` enters (`dev-loop.review`, task `in-review`) |
| the selection (`spec-003` § "Selections") | each selected element sits in a gate state of its type (`release-planning.triage-bugs`: bugs `open`; `reconcile-governance`: decision-logs `in-discussion`, ADRs `pending`; `end-of-life.approve`: the decision-log tagged `end-of-life`, `in-discussion`) |
| the created elements | each element the step created sits in a gate state the phase's later actions pass through (`identify-specs`, `record-adrs`, `dev-loop.design`: `tech-spec`/`adr` `pending`) |
| the run elements of a typed `<T>.set_state(s)` | each targeted element (§4.2) sits in the gate whose approve target is `s` (`release-planning.commit-backlog`: tasks `pending → backlog`) |

The approval is given when no carried element awaits any more — by `memory approve` (or a `reject`,
§4.4) on each of them — and the phase's other evidence is satisfied. A phase whose actions carry
**no** element through a gate has its approval recorded by `workflow finalize` with approver
authority (§7.9): the step awaits that record once its other evidence is satisfied. On this repository
those are `wave.re-plan` (since `task-230`), `user-docs.align-user-docs`, `agent-docs.align-agent-docs` (included by `user-docs` and
`release-line-cycle`), `e2e-smoke.gate`, `release-submit.approve-release`, `release-publishing.publish`,
`release-publishing.merge-forward` and `retrospective.additional-points` (§12); `retrospective.approve` carries its
retrospective through its selection.

A **pending approval** is a frontier step with at least one awaiting carried element, or awaiting its
approval record. It is routed per `spec-003`'s `approval`: `by_role: R` to every `dna.yaml`
`team.members[]` entry whose `roles` include `R`, `by_person: P` to the one member whose `name` or
`email` is `P` (P4.14 sc. 1–2), read at `HEAD`, in the order of §1.3. When no member holds `R`, the
approval carries `routedTo: []` and `routingError: "no approver found for role '<R>' in dna.yaml"`
(P4.14 sc. 3); this is reported, not an exit `1`, because `status` and `next` do not refuse on it.
Routing reports who is asked. Passing the gate stays with the `approver` role (REQ-SEC-03, `APPROVER_ROLE`,
`src/dna/schema.ts` (re-exported by `src/core/approval-authority.ts`)). Sending back does not: from `minor-v0.4`
(`dl-221`) a member holding the role `R` a `by_role: R` routing names may **reject** an element the pending approval
carries, and `memory reject` then records `Approver: <name> <email> (<R>)` (`spec-008` §2). The pending approvals are
the ones deduced at `HEAD`, each read from its own instance's workflows (§4.8); the first step in the order of §1.3 that
carries the element and whose role the member holds decides which role is recorded. Nothing else a routed member may do
changes: `memory approve`, and a phase's approval record, need `approver`. So a `by_role` routing to another role on a
phase that holds no element at a gate could decide nothing, and is refused when the workflow is read
(`E_APPROVAL_ROUTING_CANNOT_DECIDE`, `spec-003`). The member a `by_person` routing names gains no such right; one who
does not hold `approver` is flagged `W_APPROVAL_ROLE_WITHOUT_AUTHORITY` (`file` `.wingfoil/dna.yaml`, `path`
`team.members[<i>].roles`, one per step and member, by `next` and `status` alike). The routed members are reported
(`routedTo`), not recorded anywhere: nothing in Memory changes when an approval becomes pending.

Separately, `status` lists **ungated elements**: Memory elements sitting in a `gates` state of their
type that no pending approval of an open instance carries. A state that is also `waiting` is left out: its
forward edge has no verb, so a workflow action advances it, not the approver (`memory approve` refuses it). They are the "human needed" set that
exists outside any started workflow.

A pending approval is always a frontier step (§4.9): no approval of a phase the frontier has not reached is reported.
An `iterate_over` phase puts one step per open candidate on the frontier (§4.6), so the approvals of several candidates
— a release in `planning` and another already `releasing`, a second release line's `approve` — are pending at once,
each under its own scope; whether those iterations should be ordered is not this section's (`bug-483`).

An ungated element is **held** by an open instance (`bug-487`, from `minor-v0.4`) when one of its frontmatter fields is
named after the type of an element `S` that scopes a step of that instance's frontier — `S` is the scope of an entry of
the step's `trail` — and the field's value is `S`'s id or the value of `S`'s own `version` field: a bug whose `release`
is `minor-v0.4`, or `v0.4` when `minor-v0.4` declares `version: "v0.4"`, while a `release-cycle` iteration over
`minor-v0.4` is on the frontier. An element that is itself `S` — the scope of an entry of such a step's trail — is held
by that instance whatever its fields; its `heldBy` records the first holder in the order below, which is the element
itself unless an earlier holder in that order holds it by a field. A held element stays ungated — no step of the frontier approves it — and records the
first such instance and `S`, in instance order (§3.3), then frontier order, then trail order; it is never reported as
carried by no open workflow.

**5.2 Fallback** (P4.15). After a reject, §4.8 makes the `fallback.step` the current step; `next`
reports it with `reentered: true`, the reject commit, and the `fallback.set_state` the phase
declares — in the step's `fallback`, which on a re-entered step is the fallback that re-entered it (the
phase whose gate the newest reaching re-entry left), and on any other step its own phase's. WingFoil does not apply `set_state` in v0.3: the element's state after a reject is always
`memory.yaml`'s reject target, written by `memory reject`. When the reject target already equals
`set_state` (true of the three reject-reachable fallbacks with `set_state` in this repository:
`dev-loop.review`, `release-planning.triage-bugs`, `release-planning.reconcile-governance`, checked
against the `gates` of those types in `.wingfoil/memory.yaml`), the reject itself produced it; a
difference is `spec-003`'s load-time `W_PHASE_FALLBACK_STATE_MISMATCH`. A reject whose target lies
forward (`bug-ingest.triage`: bug `open → closed`) completes the phase instead of re-entering it; a
`fallback.step` naming an earlier phase there is `spec-003`'s `W_PHASE_FALLBACK_NOT_REENTRANT`
(`bug-ingest.triage` declared one until `task-199`). `dev-loop.done`'s `fallback`
answers a failed merge, which is P4.10 (v1.0), not a reject, and is reported only. A `fallback.step`
that names no phase is a load-time error (`E_PHASE_FALLBACK_STEP_UNKNOWN`), not a runtime refusal of
the reject: `memory reject` reads no workflow.

**5.3 Notification baseline** (X1.1, X1.2; ruling R13). In v0.3 the notification channel is the CLI
output: `workflow status` prints every pending approval and every ungated element as a "human needed"
line naming the required action (`approve or reject`, or `finalize` for an approval record), the
element id(s) or step key, and the routed members; `workflow next` prints the same line when its first
step awaits approval. An ungated element belongs to no step, so its line names the holders of the
`approver` role, the one role that may decide it (REQ-SEC-03); `StatusResult.ungatedRoutedTo` carries them. From
`minor-v0.4` (`bug-341`) the console prints the ungated elements as one summary line by default — their count, the
count of each type in type order, the routed members and the hint that `--full` lists them — and one line per element
under `--full` (§7.4); the payload carries both forms whatever the flag. Steps between automated states print none (X1.1 sc. 2). Role routing is §5.1's
(X1.2 sc. 1). Delivery through git hooks, the "notifications enabled" setting, delivery failure
(X1.1 sc. 3) and decision-type routing (X1.2 sc. 2) are v0.4 (ruling R13).

**5.4 Third parties** (`dl-104` D4). A step whose phase declares `awaits:` reports
`awaiting: { kind: "party", party, evidence }` once its other evidence is satisfied. Its `evidence`
check is not evaluated in v0.3, so the step completes by a record (`workflow finalize`, §7.9), which
needs approver authority only when the phase also declares `approval:`.

### 6. What a step reports beyond its position

**6.1 Actions and checks** (`dl-090`). Each action is reported with its interpolated text and its
binding: the built-in bindings of `spec-003` (§ "Action expressions", the built-in table: binding
kind, command, Memory verb), then the project's `bindings.yaml`, otherwise `unbound`. A `wingfoil`
binding carries its argv (`memory.add` with `--workflow <instance-id> --step <key>` filled, §4.8); an
`agent` binding carries `wingfoil agent execute --workflow <instance-id> --step <key>` with the phase's
role (`dl-090` Q6 (a), `spec-016` §3.1), so that each frontier step's binding launches on that step
and not on the instance's first (approver ruling R16, 2026-09-30, `release-planning-rel-v0.3-plan`); a `manual` binding (`dl-090` Q2 (c)) carries the commit subject
`spec-003`'s verb rule prescribes, e.g. `wf(task): start task-130 [backlog → in-progress]`. Checks and
`awaits.evidence` are listed with their binding and `evaluated: false`; an unbound check is reported
`unbound`, never passed (`dl-090` Q2 (c)); a check bound `manual: true` (`spec-003` Layer 3, `dl-172` (a), from
`patch-v0.3.1`) is reported with binding kind `manual` and `evaluated: false`, and raises no
`W_WORKFLOW_UNBOUND_TOKEN`: it is a deliberate human confirmation, not a missing binding. Nothing is executed.
A check's `run` is printed with the token's arguments, `{step.instance}` and `{step.key}` filled.

A printed `wingfoil` argv is a whole command: what only the user can give is a placeholder — `<id>` for a
target not known yet, `--title <title>` on `memory add`, `--reason <reason>` on `approve` / `reject`. `workflow show`
prints the same commands with a placeholder for every operand that depends on an instance or that only the user can
give, since no instance is involved; a value the action declares as a literal stays as declared (§7.6).

*The arguments of `memory.add`.* The command carries each argument the action declares, in this order: `--type <T>`;
`--title` with the action's `title`, else `<title>`; `--tags` with the action's `tags` joined by commas, and no
`--tags` operand when they join to nothing (`tags: []`): the action declares that the element has no tags; one
`--set <name>=<value>` per other argument that names a token of the type's `id_pattern` or `path` that can be passed,
in declared order; one `--set <name>=<<name>>` per such token the action does not give, in the order the
`id_pattern` then the `path` name them, because the command fails without it; then `--workflow` and `--step` (§4.8).
Two kinds of token cannot be passed. `--set` reserves `id`, `type`, `status`, `title`, `tags`, `n`, `slug`, `date` and
`author` (`spec-008` §10). A numeric token (`{nnn}`, `{n:3}`) is generated by `memory add`: `--set` accepts a name such as
`nnn`, but the id ignores its value. Any other argument, one naming either kind of token included, is left out and
reported by `workflow list`
(`W_ACTION_ARGUMENT_NOT_PASSED`, §2); it stays a rule of `workflow adopt`'s candidates (§7.11). A value
fills one whole argv element, and each interpolated value in it must match `spec-009`'s ID character class (`dl-090`
Q3 (a)): a value that has none, or that fails the class, is printed as the placeholder `<<name>>` (an empty `tags`
aside). The console quotes an element a POSIX shell would misread, a declared value spelled like a placeholder
included, and never a placeholder. The first element of a command is also quoted when it holds `=` or is a word a
shell reserves, since a shell would read it as an assignment or a keyword: POSIX's reserved words, and bash's
`function`, `select`, `time` and `coproc`.

*One command per element.* A Memory transition verb acts on one document per call (`spec-008` §1), so an action with
several targets offers one command per target: the binding's `argv` is the first and its `commands` lists them all, in
target order, present only when there are two or more. A target whose state has no edge for the verb
(`resolveTransitionTarget`: for `approve` and `reject` a gate of its type, for `submit` a state `submit` may leave; for
`deprecate` every state but `deprecated`, which `memory deprecate` refuses) is in no command: it is listed in the action's `notOffered`, with the reason `no <verb> edge from '<state>'`. When no target
remains the binding has no `argv`. A target not known yet stays the placeholder `<id>`.

*A creation already made.* A `memory.add` action of whose type the step has created an element reports those elements
in `done`, and its binding has no `argv`: the engine no longer offers the creation. `memory add --workflow --step`
stays accepted for a further element. While such an element keeps `created` missing, the step's `pendingCreated` names
what it lacks: the state the phase leaves it in (`reaches`, `null` when §4.4 cannot determine one) and the paths of its
`{ type, path }` entries not committed (`missingPaths`). The evidence's `missing` keeps the kind `created` (§4.3).

*A step nothing checks.* The evidence's `manualOnly` is `true` when the step is `finalizable` and no evidence the engine can
check stands behind it: its `kinds` hold nothing but `record` and `awaits`, or `created` for a step that created
nothing. The binding kinds do not enter it, since no binding runs in this release. It marks what a person has to decide;
`workflow finalize` (§7.9) does not read it. The console of `next` appends `manual only: no evidence checks this step` to
the evidence line, and that of `status` appends `manual only` to the step's line (§7.4).

The expected subject of a `manual` Memory action (`spec-003` § "Action expressions") names its targets (§4.2):
`<from>` is the bound element's status at `HEAD` until an earlier action of the phase moves it, and the
state that action leaves it in after; another target's `<from>` is its status. Targets that share a type,
a verb and a bracket make one commit and one subject, `wf(<type>): <verb> <id1>, <id2> […]`; otherwise
`expectedCommit` holds one subject per line. A target not known yet (an element not created, a selection
that matches nothing) is written `<id>`, its state `<from>`, and its type `<type>` when the action does
not name it. A `<T>.sync_state(for_each: <S>.<field>)` moves each element the field names to the state of
the same name as `<S>`'s at that action, or, when `<S>` is in its type's last state, to `<T>`'s last state;
its bracket chains the states it passes forward (`[in-review → resolved → closed]`), and an element
already there needs no commit. The aggregate rule of `dev-loop`'s header (a bug moves once all its tasks
have) is applied to a forward move: the element moves only once every other element of `<S>` whose
`<field>` names it (archived ones aside) has reached `<S>`'s state at that action — `<S>`'s last state when the
source is in its last — and otherwise needs no commit yet; a move back (after a reject) is never held.

**6.2 Role and directives** (P4.4, P3.6, REQ-STATE-05). The step reports its `role`, the members who
hold it (§5.1 ordering), and the role's directives resolved by `spec-012` §5 (`resolveRoleDirectives`,
`src/core/context.ts`): ids and titles, role-bound and global, plus that resolution's warnings.
The warnings are the step's `directiveWarnings`.
Directive content is not inlined; it is `agent execute`'s (`spec-012` §7). A phase references
directives only through its role (`dl-066` option 1).

*A role selected by a field* (from `minor-v0.4`, `dl-229`). When the phase's `role` is a selection (`spec-003` Layer 2),
the step's `role` is resolved here, once, from the element the phase is bound to, as it is at the commit the deduction
reads; every reader of the step takes that one:
- the field's value, compared as text, is a key of `cases`: that role;
- otherwise, `default` when it is declared. This covers a field with no value: missing, blank, or anything but a text, a
  number or a boolean (a list, a map, an unquoted date);
- otherwise, the role is unresolved: `role` is `null`, `agentRole` is `false`, and the step has `W_PHASE_ROLE_UNRESOLVED`
  (§2). It is unresolved, `default` or not, when the phase is bound to no element; a phase whose innermost scope is a
  collection entry (§4.6) is one here, and the element that encloses the iteration is not read. While the bound element
  is still to be created (§3.4), `role` is `null` and there is no warning.

The step's `roleSelection` names the field, its value (`null` for none) and what chose the role: `case`, `default`, or
`null` when it is unresolved. It is `null` itself for a phase whose `role` is a plain string or absent. `next` prints, after
the role and its `(an agent role)`, `, selected by <field>: <value>`, with ` (default)` when the default chose it, or `, selected by default: field
'<field>' has no value`; an unresolved role prints as `(unresolved: field '<field>')`. No case matching is an error only
where a role is needed: `agent execute` refuses the step (`spec-016` §3.7).

**6.3 Executor attributes** (`dl-134` §4 (c), `dl-135` points 3–4). `allowedModes` lists what the
phase's `mode` allows (`fresh` always, plus the declared non-fresh mode), and `mode` is the mode that
runs — `fresh` in every v0.3 run, because `--resume`/`--ref` are v0.4. `distinct_from` (phase names) is
reported as declared. `agentRole: true` marks a role listed in `dna.yaml`
`team.agents[].executes_as` (`.wingfoil/dna.yaml`), which is the predicate `dl-135` point 1 uses
for `agent list --waiting`. Nothing enforces them in v0.3. `launch` is the phase's declared launch kind
(`spec-003` Layer 2, `dl-183` Q1 (a)) — `interactive`, `headless` or `any` — or `null` when the phase declares
none, which reads as `interactive`; it is reported as declared, so a reader can tell a declared kind from the
default, and `agent execute` takes the run's kind from it (`spec-016` §3.2 step 7, v0.4).

**6.4 Cadence** (`dl-105`). A declared `cadence` is reported. "Overdue" needs the current time and the
last run's evidence, which `dl-105` R2 (c) keeps outside the repository while the trigger is
provisional; v0.3 reports `lastRun: "not-recorded"` and never computes overdue (`spec-003`
§ "Recurring phases", release boundaries).

### 7. Commands

Grammar (`spec-008` §1; target positional per `dl-082`; the shared selector `<ref>` of §3.3):

```
wingfoil workflow start    <name> [--element <type>:<id>|none] [--title <t>] [--set phase=<v>] [--set scope=<v>]
wingfoil workflow end      [<ref>]
wingfoil workflow next     [<ref>] [--assigned-to <who>]
wingfoil workflow status   [<ref>] [--full]
wingfoil workflow finalize [<ref>] [--step <key>] [--reason <text>]
wingfoil workflow list     [--all]
wingfoil workflow show     <ref>
wingfoil workflow create   <name> (--kind main|sub | [--startable] [--includable]) [--element <type>] [--description <t>]
wingfoil workflow remove   <ref>
wingfoil workflow adopt    <ref> [--step <key>] [--element <type>:<id>] --reason <text>
wingfoil workflow adopt    <ref> --plan [--apply --reason <text>]
wingfoil workflow rekey    <ref> --from <workflow>[.<phase>] --to <workflow>[.<phase>] --reason <text>
wingfoil workflow rekey    <ref> --move --reason <text>
wingfoil workflow tree     <ref>
wingfoil workflow tree     <name> --preview [--element <type>:<id>|none]
```

`create` requires `--kind` or at least one of `--startable` / `--includable` (`spec-003`
`E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE`), never both forms. On `remove`, `<ref>`
resolves to a workflow: a name, or an open instance id standing for its workflow; on `show`, any instance plan's id
stands for its workflow, open or not (§7.6). On `tree`, `<ref>` names a run: an open instance (a name or an id, §3.3)
or a closed instance plan's id (§7.13). All accept the
global flags of `spec-008` §2, including `--format console|json|yaml` (REQ-INT-05). No `--name`
option exists (§ Consequences, BDD amendment).

**7.1 `start`** (P4.2). Refuses unless `<name>` is a startable workflow
(`cannot start a sub workflow directly: <name>`, P4.2 sc. 3). Resolves the element (§3.4, §3.5).
Derives the plan's `id_pattern`/`path` tokens (`{workflow}-{phase}-plan`,
`docs/05_plans/{scope}/{id}.md`, `.wingfoil/memory.yaml`, `plan`'s `path` and `id_pattern`) by a declared rule,
each overridable with `--set` (`spec-008` §10, whose invalid-value errors apply unchanged):
- `phase` = the bound element's id; with no bound element, the context element's id; with neither,
  `1` (approver ruling R18, 2026-09-30, `release-planning-rel-v0.3-plan`). When the resulting plan id exists at `HEAD` or on any ref `dl-101` names, the lowest suffix
  `-<n>` (`n ≥ 2`) that makes it free is appended to `phase`. A `--set phase=` value that collides is
  refused (`CONFLICT`). The suffix is tried only when `{phase}` is a token of the `id_pattern` itself, and at
  most up to `n = 1000`: a `{phase}` in the `path` alone cannot change the id, so a colliding id is then
  refused (`CONFLICT`) as a `--set phase=` one is. An `id_pattern` with a `{n}` counter, and a `path` with no
  `{id}`, are not checked here: the counter makes the id unique, and `memory add` refuses an occupied path.
- `scope` = the workflow's name (ruling R18).
- `title` = `--title`, else `<workflow> — <phase>`, with the `phase` the plan records.

`workflow` and `phase` are written to the plan's frontmatter whatever the plan type's `id_pattern` and `path`
declare (`task-346`, `bug-491`): a token the patterns hold is handed to `memory add` as a token, and a value they do
not hold is written as a field. So `--set phase=` is accepted whether or not `{phase}` is a token; `--set scope=`
stays a token only, refused as `spec-008` §10 refuses a `--set` naming no token when the patterns hold no `{scope}`.

No `--set` is therefore ever mandatory. A project that nests its plans otherwise, as this repository
does (`docs/05_plans/rl-v1/rel-v0.3/…`, `phase: "rel-v0.3"`), keeps its layout by passing `--set`. `start` then writes **one commit**, touching only the
plan file (`verifyCommittedScope`, `spec-006` §6 item 2): `wf(plan): add <id>` through `memoryAdd`
(fields `workflow`, `phase`, `element`, `title`, `status: draft`, the template body), its final trailer paragraph
carrying the start marker `WingFoil-Start: <name>` before `WingFoil-Version:` (§3.1). The plan is left `draft`, to
be written (`task-346`, `bug-390`): its author writes the body and runs `wingfoil memory submit <id>` (`draft →
active`, the template's `required` fields checked then), as for every element `memory add` creates — no approver's
`memory amend` is needed to give the plan a body. The instance is open from the add, since the marker rides that
commit and §3.2 admits a `draft` plan; `end` refuses it until it is submitted (§7.2). The new instance becomes active
(P4.2 sc. 2; the others stay open). The output is the instance, its first frontier step ("its first step is
initialized", P4.2 sc. 1) and the command that submits the plan, `wingfoil memory submit <id>` (§8 `submit`; on the
console, the line `plan <id> is draft: write its body, then run wingfoil memory submit <id>` after the `started`
line). The `started` line, `started <name> as <id>`, names no state. A project whose `memory.yaml` declares no
`plan` type is refused (§10).

**7.2 `end`** (P4.3). Resolves the instance (§3.3); with none open: `no active workflow to end`
(P4.3 sc. 3). A plan still in `draft` is refused with `workflow '<name>' was not submitted: run
wingfoil memory submit <id>` (`INVALID_TRANSITION`). An instance whose deduction is not complete is
refused: `workflow '<name>' is not complete: current step <key>`, with the hint that
`memory deprecate <id>` abandons it. A plan with no `### Retrospective` entry is refused before anything is written
(`VALIDATION`, `bug-532`). An entry is a line outside HTML comments, `None` included, under the last
`### Retrospective` of a `## …Execution Notes` section: the rule of the governance check's `plan-retrospective`. It
applies when the plan, or its type's template at `HEAD`, has that heading, so a project whose plans have no such
section ends them as before. Otherwise moves the plan `active → done` — the `waiting` edge
`memory.yaml` declares for `plan` (`.wingfoil/memory.yaml`, `plan`'s `waiting`) — writing
`wf(plan): finalize <id> [active → done]` (`dl-079` (A)'s `finalize`, as the 20 practised commits
write it). The output names the ended instance and the instance now active, or none.

**7.3 `next`** (P4.4, REQ-PERF-03). Deduces the selected instance's frontier. With `--assigned-to`,
keeps the steps whose role the named party holds: `me` is the git identity's email matched against
`team.members[]` (the same "who" as `readGitIdentity`), otherwise a member name, email, or role name
(P4.4 sc. 2). The first step of the result is **the next step** — the one `agent execute --next`
consumes; the rest are reported as further ready steps. Exit `0` in every deduced case: with no open
instance it prints `no open workflows`; with an empty frontier,
`no next step: workflow '<name>' is complete` (P4.4 sc. 3). An abandoned instance (§4.11) says
`no next step: workflow '<name>' is abandoned: its element <type>:<id> is <status>`, and a filter that keeps no step
`no next step of workflow '<name>' is assigned to '<who>'`; each has `complete: false`. `me` matches
emails case-insensitively; a `<who>` that names no member is read as a role name, and one that is neither
a member's name or email nor a `team.roles` role (or `me` when the identity's email is no member's) is
reported as a warning. **Diagnostics** (`dl-176` (a)): the payload's `diagnostics`, in §1.3's order, are also
written on stderr, one success warning each (`spec-008` §6), `<code> (<file>): <message>` — `<code>: <message>` for
one with no `file` —, the form `agent list` prints for the same deduction (`spec-016` §5); the console text on
stdout carries no diagnostic and no count of them, so stdout is only the answer.

**7.4 `status`** (P4.5, REQ-INT-05). Every open instance (or the one `<ref>` selects), active first
and marked, each with its top-level phase progress (`complete` | `current` | `pending` | `skipped`),
its frontier, its pending approvals and its `late` candidates (§4.7); then the ungated elements
(§5.1). With no open instance: `no open workflows`, exit `0` (P4.5 sc. 3), the ungated elements listed after it.
Its diagnostics are presented as `next`'s are (§7.3, `dl-176` (a)): in the payload, and on stderr one success
warning each, with nothing about them on stdout. While the transitory pre-marker rule lasts (§3.2), each reported
instance that only that rule keeps open carries `W_INSTANCE_PRE_MARKER` (§2), the last of the payload's
diagnostics, so its stderr line is the last of them; with a `<ref>`, only for the instance it selects. Exit `0` as
before. From `minor-v0.4` an instance that reads other workflows than `HEAD`'s (§4.8, *The instance's
configuration*) carries `configuration`, the full sha of its configuration commit, and the console prints under the
instance the line `    workflows: as of <sha, 9 characters>, not HEAD's; workflow rekey <id> --move takes HEAD's`
(`bug-388`).

*The parked runs* (from `minor-v0.4`, `dl-224`). After the open runs, or after `no open workflows`, the console prints
`parked workflows: <n>` and one line per parked run (§3.2), `  <plan id> (<workflow>) — <side state>`; nothing when there
is none. The payload carries them in `parked`, ascending by id, `[]` when there is none. With a `<ref>` they are left out
and `parked` is `[]`.

*The ungated elements* (from `minor-v0.4`, `bug-341`, `bug-487`). The payload lists every ungated element in
`ungated`, ascending `(type, id)`, a held one with its `heldBy` (§5.1), and counts them per type in `ungatedByType`,
ascending by type in byte order, one entry per type that has one. The console prints them as one line by default,
after the pending approvals: `ungated elements: <n> (<type> <count>, …) — routed to <members>; --full lists them`, the
members as a pending approval's line names them (§5.3). When no member holds the `approver` role, `<members>` is
§5.1's routing error, `no approver found for role 'approver' in dna.yaml`, the text a pending approval's line prints in
their place, in the summary line and in each `--full` line alike. The boolean flag `--full` prints instead the line `ungated
elements: <n>` and one line per element in `ungated`'s order: `human needed: approve or reject <id> (<type>, <status>;
no open workflow carries it) — routed to <members>`, or for a held element `human needed: approve or reject <id>
(<type>, <status>; held by <instance>'s <S type> <S id>, no step of it approves it now) — routed to <members>`. `--full`
changes the console only: the `json` and `yaml` payloads, and the MCP Resource (§9), are the same with or without it.
With no ungated element neither form prints a line.

**7.5 `list`** (P4.6). Without `--all`: the startable workflows, plus every includable workflow that
is the current phase's sub on some open instance's frontier (P4.6 sc. 1–2). With `--all`: every
loaded workflow (P4.6 sc. 3). Each entry: `name`, `startable`, `includable`, `description`, and
`executableNow` — with `--full`; from `minor-v0.4` the default entry is the compact `name`, `startable` and
`executableNow`, in every format (`spec-008` §12, `dl-215` (A)), and §8's `ListResult` is the `--full` payload. An includable workflow is executable now when it is the `include` of a phase on the
trail of some open instance's frontier step (§4.9), ancestors included, or of that step's own phase when
it is an `iterate_over` phase reported as the leaf, even one with no eligible candidate. This replaces today's payload, which is the raw loader result (§ Consequences).
With no manifest: `no workflows defined`, exit `0` (P4.6 sc. 4; `spec-003` Layer 1, "an absent
manifest is an empty registry"). `list` alone reports `W_ACTION_ARGUMENT_NOT_PASSED` (§2), for every loaded workflow
with or without `--all`, and exits `0`. Each diagnostic of the payload is also a success warning on stderr, under
every format (`spec-008` §2, `bug-589`).

**7.6 `show`** (P4.7). The workflow's declaration resolved: each phase with role, the role's
directive ids (§6.2; for a role selection, `role` is the declared object, `directives` is empty and `roleDirectives` gives
the ids of each role it names, and `directiveWarnings` the warnings of those roles, in the selection's order, each once), actions and checks with their bindings (§6.1), `produces` with its owner,
`approval`, `awaits`, `fallback`, `iterate_over`/`where` or the selection with its `scope_only`, `mode`/`distinct_from`,
`cadence`, the phase's evidence kinds (§4.3), and each included sub nested under its phase,
recursively (P4.7 sc. 2; `spec-003`'s `E_WORKFLOW_INCLUDE_CYCLE` bounds the recursion). A built-in binding's `argv` is
the whole command of §6.1 with placeholders: `wingfoil memory submit <id>`, `wingfoil memory approve <id> --reason
<reason>`, `wingfoil memory reject <id> --reason <reason>`, `wingfoil memory deprecate <id>`, `wingfoil memory add --type
<T> --title <title> … --workflow <instance-id> --step <key>` and `wingfoil agent execute --workflow <instance-id> --step
<key>`. An argument the action declares as a literal stays as declared; one that interpolates a value is written
`<<name>>` as a whole, a list included. Unknown name:
`unknown workflow: <name>` (P4.7 sc. 3). No instance state is involved. Each diagnostic of the payload is also a
success warning on stderr, under every format (`spec-008` §2, `bug-589`).

*An instance plan's id* (from `minor-v0.4`, `bug-359`). `<ref>` may be the id of any instance plan at `HEAD` (type
`plan`, `parent` empty, §3.1), in any status: it stands for the workflow its `workflow` field names, and the payload
says so in `instance: { id, workflow, open }`, `open` true when the plan is an open instance (§3.2). The field is
absent when `<ref>` is a workflow name. An instance plan naming a workflow the registry does not load is `unknown
workflow: <that name>`; a phase plan's id stays `unknown workflow: <ref>` (§10).


**7.7 `create`** (P4.8). Writes `.wingfoil/workflows/custom/<name>.yaml` — never under `built-in/`
(REQ-SEC-07's structural discriminator) — with `name`, the startable/includable declaration (`--kind`
maps through `dl-109`'s alias), optional `element` and `description`, `version: 1.0`, and one phase
`name: step-1` (Layer 2 requires one); and appends `workflows/custom/<name>.yaml` to `workflows.yaml`
`include`, raising `workflows.yaml`'s `version:` in the same commit (`spec-006` §6, the configuration writers'
version rule, `dl-174` (a), from `patch-v0.3.1`). One commit with both files, subject `wf(workflow): create <name>`, on the precedent of
`wf(directive): create <name>` (`src/core/index.ts`, the directive writer). Refused when a workflow of that name is
loaded at `HEAD`, or when the target file exists on disk (`dl-086`):
`workflow already exists: <name>` (P4.8 sc. 3); the write guard refuses a modified `workflows.yaml`.
`<name>` must match `spec-003`'s name class `[a-z][a-z0-9-]*` (else exit `2`). Instances in flight
are untouched (P4.8 sc. 2), since deduction reads each instance's own workflow. Interactive creation
is not in v0.3 (`dl-082` point 3 records that only `init` prompts). `--kind main` is written
`startable: true` and `--kind sub` `includable: true`, the booleans `dl-109` K1 (a) makes canonical;
`description` is written double-quoted, `element` plain when it is a name of that class. The
`include` entry is appended after the last entry of a block list, at its indentation, keeping every
comment; a `workflows.yaml` the edit cannot make in place (a flow-style `include: [ … ]`, no
`include:` list) is refused (`CONFLICT`), never rewritten as a whole; with no `workflows.yaml`,
one is written holding that entry. Before writing, `create` loads the registry the commit would
leave — `HEAD`'s files with the new file and the edited manifest in their place — through the
loader and the core checks (§2), and refuses on any `spec-003` error (`VALIDATION`): the created
file therefore loads with zero errors, and an `--element` type `memory.yaml` does not declare is
refused.

**7.8 `remove`** (P4.9, REQ-SEC-07, `dl-030`, `dl-066`). Refused for a workflow whose file is under
`workflows/built-in/`: `built-in workflows cannot be removed` (P4.9 sc. 3). Refused while another
loaded workflow's phase includes it: `cannot remove '<name>': included by '<referrer>'` (P4.9 sc. 2;
all referrers in `details`, ascending) — the check always runs, so there is no `--verify-includes`
flag. The referrer source is `include:` alone: under `dl-066` option 1 no phase references a
directive, so removal checks no directive, and `directive remove` checks no workflow. Refused while an
open instance of it exists: an open instance is a referrer in REQ-SEC-07's sense ("prevent dangling
references"); the first open instance id ascending is named, all in `details.instances`. A parked run (§3.2) is a
referrer too, since `memory resume` reopens it: it is refused in the same place, `parked run` in the message for `open
instance`. Refusals
come in that order — built-in, included, open instance — then the write guard on the file and on
`workflows.yaml`. As `create` does, `remove` loads the registry the commit would leave before
writing and refuses on any `spec-003` error (`VALIDATION`): removing the last startable workflow
(`E_NO_MAIN_WORKFLOW`) or the last entry would leave a registry no command can read. Otherwise deletes the file and its `include` line in one commit,
`wf(workflow): remove <name>` (P4.9 sc. 1), raising `workflows.yaml`'s `version:` in it (`spec-006` §6, `dl-174` (a)).

**7.9 `finalize`** (ruling R11; `dl-104` D1 (b)–(c)). Records a phase's completion where the phase
has no Memory or file evidence to deduce it from.
- Resolves the instance (§3.3) and the step: `--step <key>` (§4.9, an unscoped key included), else the
  instance's next step. The step must be on the frontier at `HEAD`: `step '<key>' is not on the frontier of
  <instance>` (`CONFLICT`); an unscoped key naming several frontier steps is §10's ambiguity refusal.
- The step's missing evidence must be `record` alone — a checkpoint (§4.3), an approval no element
  carries (§5.1), an `awaits` (§5.4), or `created` evidence of a step that created nothing (§4.3).
  Otherwise: `phase '<workflow>.<phase>' completes from its evidence: <missing kinds>` (`CONFLICT`) —
  a phase that should produce a document or move an element is never completed by a record
  (`dl-104` D1 rationale).
- When the phase declares `approval:`, the authority check refuses an agent's session first, before the identity
  is judged (`E_AGENT_CONTEXT`, `spec-018` §3, §10); the agent context is resolved only once the step's phase is
  known, since only the phase says whether the operation is approver-gated (`spec-018` §2.6). Without `approval:`,
  in an agent's session the record carries the agent trailers `Co-Authored-By:` and `AI-Model:` after
  `WingFoil-Version:` (`spec-018` §2.1–§2.2, `spec-008` §2), signed by the entry `spec-018` §2.3 selects, and a
  `--reason` comes after the body line of `spec-018` §2.3 rule 4 when the entry is the first one by default.
- When the phase declares `approval:`, the git identity must hold approver authority (REQ-SEC-03,
  the same check `memory approve` makes) and `--reason` is required, non-blank and shaped as
  `dl-067`'s `Reason:` block; the body carries `Approver: <name> <email> (approver)` and
  `Reason: …`, as `memory approve` writes them (P1.7). Without `approval:`, `--reason` is optional.
  `wingfoil verify`'s `workflow-record-authority` check judges that `Approver:` line as an approval's: its grammar,
  the `approver` role and the author's authority in the first parent's `dna.yaml` (`spec-020` §4.10).
- Writes one commit with no file change: subject `workflow: finalize <instance-id> <key>`, which is
  outside the `wf({type})` grammar (`spec-003` verb table, closing paragraph) so `memory history`
  does not read it as a Memory operation. From `minor-v0.4` `memory history <instance-id>` lists it all the same, and
  the records of §7.11 and §7.12 of that instance, as a phase record with its approver and reason (`spec-008` §2,
  `dl-219`); the trailer block carries `spec-003`'s phase-record
  trailers. The trailer block is the message's final paragraph — the one git reads trailers from — so
  the record's trailers share it with the `WingFoil-Version:` line, which follows them, and only the agent
  trailers come after it (`spec-008` §2);
  an `Approver:` / `Reason:` body is its own paragraph before it. A git identity is required (REQ-SEC-01).
  The commit is made with `git commit --only --allow-empty`, so nothing staged rides along, and it is
  refused while the index holds staged changes (`dl-106`; the write-guard row of §10).
- No `<ref>` and no open instance: `no active workflow to finalize` (`NOT_FOUND`); an instance whose
  frontier is empty: `CONFLICT` with `next`'s message (§7.3). The authority refusal names the step's
  scope element's type, else the bound element's, else `plan`.
- Output: the finalized step and the instance's new next step.

**7.10 What this spec requires of `memory add`** (`spec-008` owns the grammar; Consequences;
approver ruling R16, 2026-09-30, `release-planning-rel-v0.3-plan`). `wingfoil memory add … --workflow <ref> [--step <key>]` links the
element it adds to a step (§4.8), which is explicit and survives concurrent instances:
- `<ref>` resolves to an open instance (§3.3); `--step` selects a frontier step (§4.9, an unscoped key included)
  whose phase declares `memory.add(type: T)` for the `--type` given; without `--step`, the one such frontier step of the
  instance. None: `no step of <instance> adds a <type>` (`CONFLICT`); several: the same refusal
  listing their keys, asking for `--step`. A `--step` that is not on the instance's frontier is refused as
  `finalize` refuses it (§10); `--step` without `--workflow` is a usage error (`spec-008` §12).
- The add commit carries the trailers `WingFoil-Instance: <instance-id>` and `WingFoil-Step: <key>`, in
  its final paragraph with the `WingFoil-Version:` build signature (`dl-111`), which follows them, and only the
  agent trailers of `spec-008` §2 come after it:
  git reads trailers from that paragraph only, and so does the walk (§4.8).
- Without `--workflow`, `memory add` is unchanged and links nothing; an element added this way can be linked later
  only by `workflow adopt` (§7.11).

**7.11 `adopt`** (P4.21, `dl-187` rules 1–7, REQ-STATE-11; from `patch-v0.3.1`). Records which step an existing
element counts as created by, without changing the element or rewriting history.
- **Single form** (`--step`, `--element`, `--reason`; at least one of `--step` and `--element`, else a usage error,
  `spec-008` §12). Resolves the instance (§3.3) and the step: `--step <key>` (§4.9, an unscoped key included), which must be on the frontier at `HEAD`
  (as `finalize` requires, §7.9), else the one frontier step whose phase adds the `--element`'s type (as
  `memory add --workflow` chooses, §7.10). The step's phase must add a type (`memory.add(type: T)` or a
  `{ type: T, path }` produces entry, `dl-187` rule 2) and its `created` evidence must be missing: the step created no
  element of `T` (§4.3 never reports `created` missing for a step that created nothing, so it is read off what the
  step created, `task-294` design D1). The element: `--element <type>:<id>`, which must exist at `HEAD` (rule 1; the `<id>` may be a short reference, `spec-008` §7, and the record names the full id) and
  be of type `T`; without `--element`, the one **candidate** the declared rules find (below), else refused, naming the
  candidates. An element already owned (§4.8, rule 3) is refused. `--reason` is required, non-blank and shaped as
  `dl-067`'s `Reason:` block; any role may run it (rule 7, `dl-187` D3).
- **Candidates** (rule 5, no heuristics). The elements of type `T` at `HEAD`, not archived (§4.11), not owned, that
  match the step's declared rules: the field values the phase's `memory.add(type: T, …)` action declares — every
  scalar argument other than `type` and `title`, literal (`sw-life-cycle.seed-first-release-line`'s `version: "v1"`)
  or with each `{…}` token resolved in the step's scope, which is how the scope of the iteration the step runs in
  reaches them (`seed-releases`' `release-line: "{release-line.version}"`); an argument whose tokens do not resolve,
  or whose value is a list, is no rule, and with several such actions a candidate meets the rules of one of them; and
  the `{ type: T, path }` entry's resolved path, when the phase declares one. The enclosing `iterate_over`'s `where`
  describes the iterated type, not `T`, and is not applied (`task-294` design D2). Never by title or similarity.
  Listed in id order.
- **`--plan`** (rule 6). Writes nothing. First lists the instance's adoptions that own their element (not orphaned,
  not in a conflict), oldest first, `recorded: true`, the element as the one candidate (`task-294` design D3). Then
  walks the instance from its frontier: every step whose phase adds a type `T` it created no element of is listed with
  its candidates, none included, whatever other evidence it declares. When adopting its first candidate would leave
  evidence other than `record` missing, the entry carries those kinds in `missing`, and the console adds them and the
  single-form command: such a step stops its branch and `--apply` skips it, because the plan applies only what an
  adoption alone completes, while a named adoption may precede the step's other work (`bug-426`, from `minor-v0.4`).
  When a step has exactly one candidate and no `missing`, the walk
  counts that adoption and deduces again, one adoption per deduction, so two frontier steps sharing a candidate never
  both get it; it stops when no listed step has a single candidate or the frontier stops on other evidence (an
  adoption proves creation only, so a gate, a `state` or a `record` stops the walk there). Steps with zero or several
  candidates are listed and stop their branch. The orphans of §4.8 are listed with their unknown key. The output is
  byte-identical when run twice on one commit (REQ-STATE-11 fit criterion). §8 gives the result no `diagnostics`: the
  `W_UNCOMMITTED_INPUTS` of §11's working-tree read go out as success warnings (`spec-008` §6), in the active
  `--format`'s shape (`task-294` design D5).
- **`--plan --apply`** writes one adoption commit per listed step that has a single candidate and no `missing`, in the
  order the walk listed them, each as the single form would write it at its own `HEAD` (so its step is on the frontier
  then);
  a pair already recorded writes nothing (re-running is a no-op). Bulk application needs the approver role (rule 7,
  REQ-SEC-03, the check `memory approve` makes), checked even when nothing is left to write, so the result does not
  depend on the state, and a `--reason`, which every commit carries.
- **The commit** (`dl-187` "The commit", D4). No file change: subject `workflow: adopt <instance-id> <key>
  <type>:<id>`, outside the `wf({type})` grammar like `finalize`'s; body `Reason: …` (and `Approver: <name>
  <email> (approver)` on a bulk application); the trailers of §4.8 in the final paragraph with `WingFoil-Version:`
  last (`spec-008` §2). A bulk application's `Approver:` line is judged by `wingfoil verify`'s
  `workflow-record-authority` check (`spec-020` §4.10). Made with `git commit --only --allow-empty`, refused while the index holds staged changes
  (`dl-106`); a git identity is required (REQ-SEC-01).
- **Readers.** Dates and authorship of an adopted element come from its own commits, never from the adoption; an
  adopted instance stays distinguishable from a created one (`dl-187` "Constraints on every reader").
- Output: the adoptions written (or proposed) and the instance's new next step.

**7.12 `rekey`** (P4.21, `dl-187` C5; from `patch-v0.3.1`). Remaps an instance's records from a renamed step key.
`--from` must name a `<workflow>.<phase>` the registry no longer declares and that a linkage, record or adoption of
the instance names (after earlier rekeys); `--to` must name one it declares, in the instance's workflow or in a
workflow it includes, directly or through another one. Both are two names of `spec-003`'s name class joined by one
`.`, with no `@<scope>` (`spec-008` §12). A rekey with the same `<from>` and `<to>` already in the instance's walk,
while no linkage, record or adoption of the instance still names `<from>` after the rekeys, writes nothing and exits
`0` (`commit: null`, `remapped: 0`, `next` at `HEAD`); that check comes before the refusal of a `<from>` no record
names. When one still does (a branch merged in after the first rekey, which that rekey does not descend from), a new
rekey record is written; the reader counts each commit once. Needs the approver role and a `--reason` (rule 7). The
refusals run in this order, each before any write: the usage errors (`--from`, `--to`, their shape, `--reason`), the
git identity, approver authority (before the instance, so the answer does not depend on the state), the instance,
`<from>` still declared, `<to>` not declared, `<to>` outside the instance's workflow and the workflows it includes,
the mapping already recorded (exit `0`), `<from>` named by no record, a staged index. One commit with no file change:
subject `workflow: rekey <instance-id> <from> <to>`, the trailers of §4.8, `Approver:` and `Reason:` as on a bulk
adoption, the `Approver:` line judged by `wingfoil verify`'s `workflow-record-authority` check (`spec-020` §4.10). Output: `remapped`, the number of the instance's entries the commit remaps (one per element a linkage
names, one per record, one per adoption), and the instance's new next step.

From `minor-v0.4` (`bug-388`) `--from` and `--to` are judged against `HEAD`'s workflows, whatever configuration
the instance reads (§4.8, *The instance's configuration*), and the record moves the instance to them: it is its new
configuration commit, and `remapped` counts what the record remaps once the instance is there. The refusals,
their messages and the record do not change.

**`--move`** (from `minor-v0.4`, `bug-388`). `workflow rekey <ref> --move --reason <text>` moves the instance to
`HEAD`'s workflows when no key was renamed. It takes no `--from` or `--to` (`invalid flag value: --move takes no
--from or --to`, exit `2`). After the usage errors, the git identity, approver authority and the instance, it is
refused when `HEAD` does not load the instance's workflow as startable: `cannot move <id>: HEAD does not load
workflow '<workflow>' as startable` (`CONFLICT`). An instance that already reads `HEAD`'s workflows writes nothing
and exits `0` (`commit: null`), as a repeated rekey does. Otherwise one commit with no file change: subject
`workflow: rekey <instance-id>`, `Approver:` and `Reason:` as on the step form, and the trailers
`WingFoil-Instance: <instance-id>` and `WingFoil-Move: <workflow>`, before `WingFoil-Version:`. It carries no
`WingFoil-Rekey-From`, so it maps no key. Records whose key `HEAD`'s workflows do not declare are then
`W_PROVENANCE_ORPHAN` (§2), and a `rekey` maps them.

**The workflow form** (from `minor-v0.4`, `bug-424`). When `--from` and `--to` are both a bare name of `spec-003`'s
name class (no `.`), the rekey follows a renamed workflow (§4.8); any other value is judged as above, with the same
messages. Its `<ref>` is an open instance, or the id of an open plan that fails §3.2 only because its workflow is not
loaded; a workflow name does not select such a plan. The record is the step form's, subject
`workflow: rekey <instance-id> <from> <to>`. After the usage errors, the git identity and approver authority, the
refusals run in this order, each before any write: a `<ref>` that selects nothing (as above, `NOT_FOUND`); `<from>`
still loaded at `HEAD`, `cannot rekey <from>: it is still declared` (`CONFLICT`); `<to>` not loaded at `HEAD`,
`unknown workflow: <to>` (`NOT_FOUND`); `<from>` the instance's workflow and `<to>` not startable, `cannot rekey
<from>: <to> is not startable` (`CONFLICT`); `<from>` another workflow while the instance's own is not loaded,
`workflow is not open: <ref>` (`NOT_FOUND`: rekey the instance's workflow first); `<from>` another workflow and `<to>`
neither the instance's nor one it includes, `<to> is not <workflow> or a workflow it includes` (`CONFLICT`); the
same mapping already recorded while no record still names `<from>`, nothing written, `commit: null`, exit `0`;
`<from>` neither the instance's workflow nor named by a record, `no record of <instance> names <from>`
(`CONFLICT`). `remapped` counts the entries that named `<from>`; it can be `0` with a commit, when the run has no
record yet. `instance` is the one deduced after the record. `--dry-run` prints the same commit and writes nothing.

**7.13 `tree`** (P4.5, `bug-485`; from `minor-v0.4`). Reads one workflow run as a tree and writes nothing. Three forms:

- **An open run.** `<ref>` selects an open instance as §3.3 does (a workflow name or an open instance id; `tree` has
  no default `<ref>`). The tree is the instance's deduction at `HEAD` (§4).
- **A closed run.** `<ref>` is the id of an instance plan at `HEAD` (§3.1) that is neither an open instance nor a
  parked run (§3.2). Its **end
  commit** is the newest commit reachable from `HEAD` that changed the plan's file and at which the plan's status is
  not an open plan's while at that commit's first parent it is (`wf(plan): finalize <id> [active → done]` from
  `workflow end`, or a `memory deprecate`). The plan is followed by its `id` across moves: when its path at `HEAD`
  gives no end commit at whose first parent the run is open, the search goes on at the path the plan had before the
  commit that moved it, and so on back. A commit that moves and closes the plan is its end commit, and so is a move
  that ended the run as an instance (§3.2) (`bug-555`). A park is never an end commit: a run deprecated while parked
  (§3.2) ends at the `memory deprecate`, and at that commit's first parent its plan is read as in the side state's
  `from`, so the commits made while it was parked count (`dl-224`). The run is deduced at that first parent — the state `end` judged complete,
  or the one the deprecate abandoned — on the snapshot §1.1 reads, read at that commit instead of `HEAD`, where the
  plan must be an open instance (§3.2). A plan with no end commit on any of its paths (one never open, a `done` plan written as `done`) or
  that is no instance at its end commit's parent answers `workflow run never opened: <ref>` (`NOT_FOUND`, exit `1`).
- **A preview** (`--preview`). `<ref>` is a startable workflow's name, and `--element` is read as `start` reads it
  (§3.4, §3.5, §7.1), with `start`'s refusals but those of the git identity (its membership in `team.members`
  included) and the write side (the write guard and `memory add`'s checks of the plan type, its `id_pattern` and template): the tree is the
  deduction at `HEAD` with the instance `workflow start <ref>` would record added as the active instance, its plan id
  the one §7.1 derives, its start marker set (§3.1) and its walk empty — no linkage, record or adoption yet. It has no
  start commit: the run's `startCommit` is `null` and its instance's `startCommit` is the empty string. Nothing
  is written; the output says `preview: true`.

Each **phase node** carries its `phase` and its state (`complete` | `current` | `pending` | `skipped`, §4.4, §4.10),
`vacuous` as §8's `PhaseProgress` does; a phase the deduction evaluated (complete or current) also carries its
content: a leaf, its step key (§4.9) and its `evidence` — the kinds and the missing ones (§4.3), the element and the
commit that put it in its status for `state` evidence (for an element a re-entry names, the commit §4.8 finds;
otherwise the newest commit of the run's walk whose subject's bracket leaves the element in that status; `null` when
neither names one, as for a status a bracketless `add` or `submit` wrote), the created elements (§4.8 linkage or adoption), each
`produces` entry with its resolved paths and whether they exist, and the record commit (§7.9) when a record counts; a
plain `include`, its sub's tree (§4.5); an `iterate_over`, its counts (§4.6) and one entry per complete, entered or
eligible candidate, in iteration order, each with its scope, its state and its sub's tree. A pending or skipped phase
carries nothing more: deduction does not evaluate it. The run itself carries the instance (§8 `Instance`), `open`, the
plan's status at `HEAD`, its start commit and its end commit (`null` for an open run and a preview), and the commit the
tree was deduced at; then the frontier (§8 `Step`, as `next` builds it; `[]` for a closed run) and the **adoptions**
the frontier needs — each frontier step blocked on a `created` evidence with no linkage, its type and its candidates,
as `adopt --plan` lists them, `missing` included (§7.11; `[]` for a closed run). WingFoil records no parent step
for an instance: the element a run was started in is its `context` (§3.5).

`<ref>` resolution, in order: an open instance; a parked run, refused with §10's row; a closed instance plan; a phase plan's id — `<ref> is a phase plan of
<parent>, not a workflow run` (`NOT_FOUND`, exit `1`), naming the plan's `parent`; a loaded workflow with no open
instance — `workflow is not open: <ref>` with the hint `wingfoil workflow tree <ref> --preview shows what a start
would deduce`; otherwise `unknown workflow: <ref>`. Under `--preview`, `<ref>` is a workflow name only. `--element`
without `--preview` is a usage error (exit `2`). Its diagnostics are presented as `status`'s (§7.4, `dl-176` (a)).
Exit `0` for every run read; `1` for a `spec-003` error at the commit read and for the refusals above.


### 8. Output shapes

`--format json|yaml` carry these values on stdout (`spec-005` §2); errors follow `spec-005` §3.

```ts
interface Baseline { rev: "HEAD"; commit: string }            // full sha
interface Diagnostic { code: string; severity: "error" | "warning"; file: string; path: string; message: string }  // spec-003 shape
interface ElementRef { type: string; id: string; status: string }
type ScopeRef = { element: ElementRef } | { item: { collection: string; key: string } };
interface Member { name: string; email: string }
interface Instance {
  id: string; workflow: string; element: ElementRef | null; context: ElementRef | null;
  created: ElementRef[]; planStatus: "draft" | "active"; startCommit: string;
  active: boolean; abandoned: boolean;
  configuration?: string;        // full sha, only when not HEAD's workflows (§4.8, §7.4), from minor-v0.4
}
interface TrailEntry { workflow: string; phase: string; scope: ScopeRef | null }
interface ActionView {
  token: string; text: string; unresolved: string[];
  target: "bound" | "selection" | "created" | "run" | "none";
  binding: { kind: "wingfoil" | "run" | "agent" | "manual" | "unbound";
             argv?: string[];                              // the first command when there are several (§6.1)
             commands?: string[][];                        // every command; only when two or more (§6.1)
             expectedCommit?: string };                    // one subject per line (§6.1)
  done?: ElementRef[];                                     // a `memory.add` already made: no `argv` (§6.1)
  notOffered?: { element: ElementRef; reason: string }[];  // targets with no edge for the verb (§6.1)
}
interface PendingCreated { element: ElementRef; reaches: string | null; missingPaths: string[] }  // §6.1
interface CheckView { token: string; binding: ActionView["binding"]; evaluated: false }
type Awaiting =
  | { kind: "approval"; byRole?: string; byPerson?: string; elements: ElementRef[]; recordNeeded: boolean;
      routedTo: Member[]; routingError?: string }
  | { kind: "party"; party: string; evidence: CheckView };
type EvidenceKind = "state" | "created" | "produces" | "selection" | "include" | "awaits" | "record";
interface Step {
  key: string; instance: string; trail: TrailEntry[]; workflow: string; phase: string;
  scope: ScopeRef | null; role: string | null; agentRole: boolean; members: Member[];
  roleSelection: { field: string; value: string | null; by: "case" | "default" | null } | null;   // §6.2, from minor-v0.4
  directives: { id: string; title: string }[]; directiveWarnings: string[];
  actions: ActionView[]; checks: { pre: CheckView[]; post: CheckView[] };
  produces: { pattern: string; owner: string | null; resolved: string[]; exists: boolean; evidence: boolean }[];  // evidence: false for an implicit-owner entry (shown, §4.3) and a created-owned one
  created: ElementRef[];
  evidence: { kinds: EvidenceKind[]; missing: EvidenceKind[]; finalizable: boolean; manualOnly: boolean };  // §6.1
  pendingCreated?: PendingCreated[];                                 // only while a created element keeps `created` missing (§6.1)
  optional: boolean; awaiting: Awaiting | null;
  fallback: { step: string; setState: string | null } | null;
  reentered: boolean; reentryCommit: string | null;
  mode: "fresh"; allowedModes: ("fresh" | "resume" | "reference")[]; distinctFrom: string[];
  launch: "interactive" | "headless" | "any" | null;                 // null: not declared, reads interactive (§6.3)
  cadence: { recurring: unknown; lastRun: "not-recorded" } | null;   // null: `once` (§6.4)
}
interface NextResult { baseline: Baseline; instance: Instance | null; complete: boolean;
                       next: Step | null; more: Step[]; message?: string; diagnostics: Diagnostic[] }
interface PhaseProgress { phase: string; state: "complete" | "current" | "pending" | "skipped";
                          vacuous?: boolean;
                          iterations?: { eligible: number; entered: number; complete: number; late: number; note?: string } }
interface PendingApproval { step: string | null; instance: string | null; trail: TrailEntry[];
                            awaiting: Extract<Awaiting, { kind: "approval" }> }
interface UngatedElement extends ElementRef { heldBy?: { instance: string; element: ElementRef } }   // §5.1, from minor-v0.4
interface StatusResult { baseline: Baseline; active: string | null;
                         open: { instance: Instance; complete: boolean; phases: PhaseProgress[]; frontier: Step[];
                                 late: ElementRef[] }[];
                         pendingApprovals: PendingApproval[]; ungated: UngatedElement[];
                         ungatedByType: { type: string; count: number }[];             // §7.4, from minor-v0.4
                         ungatedRoutedTo: Member[];
                         parked: { id: string; workflow: string; status: string }[];   // §7.4, from minor-v0.4 (dl-224)
                         message?: string; diagnostics: Diagnostic[] }
interface PhaseEvidence  { kinds: EvidenceKind[]; missing: EvidenceKind[];
                           state: { element: ElementRef; commit: string | null } | null;   // null without `state` evidence
                           created: ElementRef[];
                           produces: { pattern: string; resolved: string[]; exists: boolean }[];
                           record: string | null }                                          // the record commit (§7.9)
interface PhaseNode      { phase: string; state: "complete" | "current" | "pending" | "skipped"; vacuous?: boolean;
                           step?: string; evidence?: PhaseEvidence;                         // an evaluated leaf
                           sub?: RunTree;                                                   // an evaluated plain include
                           iterations?: { counts: { eligible: number; entered: number; complete: number; late: number; note?: string };
                                          entries: { scope: ScopeRef; state: "complete" | "entered" | "eligible"; tree: RunTree }[] } }
interface RunTree        { workflow: string; scope: ScopeRef | null; phases: PhaseNode[] }
interface TreeResult     { baseline: Baseline;
                           run: { instance: Instance; open: boolean; planStatus: string | null;   // null: a preview
                                  startCommit: string | null; endCommit: string | null; deducedAt: string };
                           preview: boolean; tree: RunTree; frontier: Step[];
                           adoptions: { step: string; type: string; candidates: ElementRef[];
                                        missing?: EvidenceKind[] }[];                       // §7.11, from minor-v0.4
                           diagnostics: Diagnostic[] }                                      // §7.13, from minor-v0.4
interface StartResult    { baseline: Baseline; instance: Instance; next: Step | null; commits: string[];   // the add commit
                           submit: string }                     // "wingfoil memory submit <id>" (§7.1)
interface EndResult      { baseline: Baseline; ended: Instance; active: Instance | null; commit: string }
interface FinalizeResult { baseline: Baseline; instance: Instance; finalized: Step; next: Step | null; commit: string }
interface CreateResult   { baseline: Baseline; name: string; file: string; startable: boolean; includable: boolean; commit: string }
interface RemoveResult   { baseline: Baseline; name: string; file: string; commit: string }
interface Adoption       { step: string; element: ElementRef; commit: string | null }   // null: proposed, or already recorded
interface AdoptResult    { baseline: Baseline; instance: Instance; adopted: Adoption[]; next: Step | null }
interface AdoptPlanResult { baseline: Baseline; instance: Instance;
                           steps: { step: string; type: string; candidates: ElementRef[]; recorded: boolean;
                                    missing?: EvidenceKind[] }[];      // §7.11, from minor-v0.4
                           orphans: { commit: string; key: string; element: ElementRef | null }[];
                           applied: Adoption[] }          // empty without --apply
interface RekeyResult    { baseline: Baseline; instance: Instance; from: string; to: string; remapped: number;
                           commit: string | null; next: Step | null }
interface ListResult     { baseline: Baseline; workflows: { name: string; startable: boolean; includable: boolean;
                           description: string | null; executableNow: boolean }[]; message?: string; diagnostics: Diagnostic[] }
type TokenBinding = { kind: "wingfoil" | "manual" | "agent" | "run" | "unbound"; source: "built-in" | "project" | "none";
                 argv?: string[]; expectedCommit?: { type: string | null; verbs: string[] }; severity?: "warn" | "reject" };  // spec-003's resolution of one token
interface CheckTokenView { token: string; binding: TokenBinding; evaluated: false }
interface PhaseView      { name: string; description: string | null; optional: boolean;
                           role: string | { by_field: string; cases: Record<string, string>; default?: string } | null;
                           roleDirectives?: Record<string, string[]>;   // only for a role selection (§7.6): role → directive ids
                           directives: { id: string; title: string }[]; directiveWarnings: string[];
                           actions: { token: string; binding: TokenBinding }[]; checks: { pre: CheckTokenView[]; post: CheckTokenView[] };
                           produces: { pattern: string; owner: string | null; evidence: boolean }[];
                           approval: { byRole: string } | { byPerson: string } | null;
                           awaits: { party: string; evidence: CheckTokenView } | null;
                           fallback: { step: string; setState: string | null } | null;
                           iterate: { over: string; where: Record<string, unknown> | null } | null;
                           selection: { where: Record<string, unknown>; scopeOnly?: Record<string, string[]> } | null;   // scopeOnly only when declared
                           mode: "fresh" | "resume" | "reference"; allowedModes: ("fresh" | "resume" | "reference")[];
                           distinctFrom: string[]; launch: "interactive" | "headless" | "any" | null;
                           cadence: unknown; evidence: EvidenceKind[];
                           include: string | null; sub: WorkflowView | null }
interface WorkflowView   { name: string; file: string; startable: boolean; includable: boolean; description: string | null;
                           element: string | null; phases: PhaseView[] }
interface ShowResult     { baseline: Baseline; workflow: WorkflowView;
                           instance?: { id: string; workflow: string; open: boolean };      // `<ref>` an instance plan's id (§7.6)
                           diagnostics: Diagnostic[] }

```

`show` returns the resolved declaration of §7.6 with the `Baseline` and `diagnostics`: `ShowResult`. A
phase's `evidence` is the kinds §4.3 gives it, by the rules deduction applies to the same phase
(`include` alone for a plain `include`); `owner` and `state` evidence use the element the phase is bound to
where the shown workflow, or its includer, binds it; `mode` is the declared mode, `fresh` when absent. A
`list` or `show` payload carries the same `diagnostics` the deduction of §4 reports at that commit, since
both resolve against it (`executableNow`, an instance id as `<ref>`). Console
rendering is free-form (`spec-005` §2) but always prints, for `next`, the step's key, trail, role,
scope, the actions with their bindings, the directive ids and any "human needed" line (§5.3), and, for `next`,
`status` and `tree`, no diagnostic: those are stderr warnings (§7.3, §7.4, §7.13); for `tree`, one line per phase node,
indented by its depth, with its state and, for an evaluated leaf, its missing evidence kinds, an iteration entry as
its scope and state with its sub indented under it, a complete iteration entry or a complete include on one line,
the head line of an abandoned instance ending `, abandoned`, then the frontier keys and the adoptions;
`dl-043`'s generic console renderer is v0.4 scope.

### 9. Core API and MCP exposure

These rows implement `spec-006` §3's planned Workflow rows, add `workflowFinalize` (ruling R11), and
reconcile `workflowList` in place.

| function | module | mutates | CLI | MCP (production server) |
|---|---|---|---|---|
| `workflowStart` | `workflow` | true | `wingfoil workflow start` | Tool `workflow.start` *(v0.4, P5.2.3)* |
| `workflowEnd` | `workflow` | true | `wingfoil workflow end` | Tool `workflow.end` *(v0.4)* |
| `workflowNext` | `workflow` | false | `wingfoil workflow next` | Resource `wingfoil://workflows/-/next` (the active instance) — v0.3, ruling R12 |
| `workflowStatus` | `workflow` | false | `wingfoil workflow status` | Resource `wingfoil://workflows/-/status` — v0.3, ruling R12 |
| `workflowFinalize` | `workflow` | true | `wingfoil workflow finalize` | Tool `workflow.finalize` *(v0.4)* |
| `workflowList` | `workflow` | false | `wingfoil workflow list` | the shipped `wingfoil://workflows` keeps its payload in v0.3 (below) |
| `workflowShow` | `workflow` | false | `wingfoil workflow show` | the shipped `wingfoil://workflows/{name}` keeps its payload in v0.3 (below) |
| `workflowCreate` | `workflow` | true | `wingfoil workflow create` | Tool `workflow.create` *(v0.4)* |
| `workflowRemove` | `workflow` | true | `wingfoil workflow remove` | Tool `workflow.remove` *(v0.4)* |
| `workflowAdopt` | `workflow` | true | `wingfoil workflow adopt` (`--plan` alone writes nothing) | Tool `workflow.adopt` *(v0.4)* — from `patch-v0.3.1` |
| `workflowRekey` | `workflow` | true | `wingfoil workflow rekey` | Tool `workflow.rekey` *(v0.4)* — from `patch-v0.3.1` |
| `workflowTree` | `workflow` | false | `wingfoil workflow tree` | none served (below) — from `minor-v0.4` |

**The two v0.3 Resources** (ruling R12) extend the already-shipping `wingfoil://workflows…` family
(`registerWorkflowResources`, `src/mcp/workflow-resource.ts`) without colliding with
`wingfoil://workflows/{name}`: their
second segment is `-`, which no workflow name can be (`spec-003` names start with a letter), and they
have a third segment, which the single-segment `{name}` template never matches. A workflow named
`next` or `status` stays `wingfoil://workflows/next` / `wingfoil://workflows/status`. The payloads are
`NextResult` and `StatusResult`, read at `HEAD` (§1.1, ruling R15). Because the production server serves
only `registerReadOnlyResources` (`createMcpServer`, `src/mcp/server.ts`), both are registered there, next to
`registerWorkflowResources`, with the same read-only refusal. Unifying the workflow URIs with
`spec-006`'s `wingfoil://workflow/…` form is `dl-040`'s (v0.4).

**The two shipped Resources are unchanged in v0.3**: `wingfoil://workflows` and
`wingfoil://workflows/{name}` keep their payload and their working-tree baseline (`spec-006` §6
item 4), so v0.3 introduces no breaking change on the MCP surface; aligning them with `ListResult` and
`show`'s view belongs with the URI unification (`dl-040`, v0.4). The mutating operations' Tools arrive
with P5.2.3 (v0.4): the production server serves one Tool per mutating operation of `CORE_MODULES` (`registerCoreTools`,
`spec-014` §3) — the Memory Tools since `task-367`, and since `task-368` the workflow Tools too (`workflow.start`, `end`,
`finalize`, `create`, `remove`, `adopt`, `rekey`; `spec-004` §4.1).

**From `minor-v0.4`** (`task-374`): `wingfoil://workflows/-/status` serves the `StatusResult` of `status` with no
operand and no flag, so it carries `ungatedByType` and every ungated element with its `heldBy` (§7.4), unchanged
otherwise; `--full` is a console flag and has no Resource. `workflowTree` is not served: its required `<ref>` derives
`wingfoil://workflow/tree/{ref}` (`spec-006` §4, `task-364`), which the production server does not register, as for
every operation it does not hand-register (`spec-014` §3); serving it waits for the workflow URI unification
(`dl-040`).


### 10. Errors and exit codes (REQ-INT-04, `spec-005` §1, `spec-008` §5)

| Case | Message | `CoreError.code` | Exit |
|---|---|---|---|
| any `spec-003` error (for a read, §2's exception) | the first error's message, in `spec-003`'s order; every diagnostic in `details` | `VALIDATION` | 1 |
| unknown workflow name (`start`, `show`, `remove`, a name `<ref>`); a `<ref>` that names neither a loaded workflow nor an instance plan at `HEAD` — a phase plan's id included (§3.1) | `unknown workflow: <name>` | `NOT_FOUND` | 1 |
| not startable | `cannot start a sub workflow directly: <name>` | `VALIDATION` | 1 |
| no `plan` type in `memory.yaml` | `memory type 'plan' is not declared in memory.yaml; workflow start records an instance as a plan element` | `VALIDATION` | 1 |
| element required and absent, `--element none`, or `--element` of another type | `workflow '<name>' needs a <type> element: give --element <type>:<id>` | `VALIDATION` | 1 |
| element not found at `HEAD` | `element not found: <type>:<id>` | `NOT_FOUND` | 1 |
| `--element` short reference matching several elements (`start`, `adopt`) | `ambiguous reference: <id> matches <N> elements` (`spec-008` §6; every full id in `details`, id order) | `CONFLICT` | 1 |
| `--set phase=` collides (`start`) | `plan id already exists: <id>` | `CONFLICT` | 1 |
| no open instance (`end`) | `no active workflow to end` | `NOT_FOUND` | 1 |
| `<ref>` names a loaded workflow with no open instance, or an instance plan (`plan`, `parent` empty) at `HEAD` that is no open instance (§3.2: closed, added without the start marker after a marked start, or naming a workflow the registry does not load) — `next`, `status`, `finalize`, `end` and `memory add --workflow <ref>` alike; `tree` on a loaded workflow with no open instance, with the hint `wingfoil workflow tree <ref> --preview shows what a start would deduce` (a closed instance plan is a run `tree` reads, §7.13) | `workflow is not open: <ref>` | `NOT_FOUND` | 1 |
| `<ref>` is the id of a parked run (§3.2), on every command that takes a `<ref>`, `memory add --workflow` included | `workflow is parked: <ref>`, with the hint `resume it with: wingfoil memory resume <ref> --reason "<why>"` | `NOT_FOUND` | 1 |
| a phase plan's id (`tree`, §7.13) | `<ref> is a phase plan of <parent>, not a workflow run` | `NOT_FOUND` | 1 |
| an instance plan with no end commit, or no open instance at its end commit's first parent (`tree`, §7.13) | `workflow run never opened: <ref>` | `NOT_FOUND` | 1 |
| plan in `draft` at `end` | `workflow '<name>' was not submitted: run wingfoil memory submit <id>` | `INVALID_TRANSITION` | 1 |
| incomplete at `end` | `workflow '<name>' is not complete: current step <key>` — with an empty frontier, `…: it is abandoned: its element <type>:<id> is <status>`; the hint `wingfoil memory deprecate <id> abandons it` | `CONFLICT` | 1 |
| no Retrospective entry at `end` (§7.2) | `plan <id> has no ### Retrospective entry`, with the hint `write a line under it ("None" counts), commit the plan, then run wingfoil workflow end again` | `VALIDATION` | 1 |
| step not on the frontier (`finalize`, `memory add --step`, `adopt --step`, `agent execute --step`) | `step '<key>' is not on the frontier of <instance>`; `details.frontier` holds the frontier's keys in frontier order (`task-330`, `bug-340`) | `CONFLICT` | 1 |
| an unscoped `--step` key names several frontier steps (`finalize`, `memory add --step`, `adopt --step`, `agent execute --step`; §4.9, `bug-468`) | `step '<key>' names <N> steps of <instance>: give --step, one of: <key>, <key>` (the keys in frontier order, also in `details.steps`) | `CONFLICT` | 1 |
| no frontier step adds the type (`memory add --workflow`, §7.10; `adopt` without `--step`, §7.11) | `no step of <instance> adds a <type>` | `CONFLICT` | 1 |
| several frontier steps add the type, no `--step` (`memory add --workflow`, `adopt`) | `no step of <instance> adds a <type> alone: give --step, one of: <key>, <key>` (the keys in frontier order, also in `details.steps`) | `CONFLICT` | 1 |
| step has deducible evidence (`finalize`) | `phase '<workflow>.<phase>' completes from its evidence: <kinds>` | `CONFLICT` | 1 |
| approval phase without authority (`finalize`) | the message `memory approve` gives (REQ-SEC-03) | as today | 1 |
| approval phase run in an agent's session (`finalize`; `spec-018` §1 markers) | `E_AGENT_CONTEXT: 'workflow finalize' needs the approver and does not run in an agent's session (<markers>): …` (`spec-018` §3.2, with its `hint:`), before the authority check | `VALIDATION` | 1 |
| approval phase without `--reason`, or a blank or malformed one (`finalize`) | `spec-008` / `dl-067` reason messages | — | 2 |
| duplicate name (`create`) | `workflow already exists: <name>` | `CONFLICT` | 1 |
| built-in (`remove`) | `built-in workflows cannot be removed` | `VALIDATION` | 1 |
| included elsewhere (`remove`) | `cannot remove '<name>': included by '<referrer>'` | `CONFLICT` | 1 |
| open instance (`remove`) | `cannot remove '<name>': open instance <id>` | `CONFLICT` | 1 |
| parked run (`remove`, §7.8) | `cannot remove '<name>': parked run <id>` | `CONFLICT` | 1 |
| the registry the commit would leave has a `spec-003` error (`create`, `remove`) | `workflow '<name>' would not load: <first error>` / `cannot remove '<name>': the workflows would not load: <first error>`; every diagnostic in `details` | `VALIDATION` | 1 |
| `workflows.yaml` cannot be edited in place (`create`, `remove`) | `workflows.yaml cannot be edited in place: <reason>` | `CONFLICT` | 1 |
| `workflows.yaml` cannot be read, or its `version:` cannot be raised (`create`, `remove`) | the messages of `spec-008` §6 | `IO` / `VALIDATION` | 1 |
| element already owned (`adopt`, §4.8) | `<type>:<id> is already owned by <instance> <key>; move it with workflow transfer` | `CONFLICT` | 1 |
| element of another type than the step adds (`adopt`) | `<key> adds a <T>, not a <type>` | `VALIDATION` | 1 |
| the step adds no element, or its `created` evidence is not missing (`adopt`) | `<key> adds no element to adopt` / `<key> already has its created element` | `CONFLICT` | 1 |
| several candidates, no `--element` (`adopt`) | `<n> candidates for <key> (<type>:<id>, …); name one with --element` (ids ascending, also in `details.candidates`) | `CONFLICT` | 1 |
| no candidate, no `--element` (`adopt`) | `no candidate for <key>; name one with --element` | `CONFLICT` | 1 |
| `--plan --apply` without approver authority | `user not authorized to apply adoptions in bulk` | as `memory approve`'s refusal | 1 |
| `rekey` without approver authority | `user not authorized to rekey` | as `memory approve`'s refusal | 1 |
| `--plan --apply` in an agent's session (`spec-018` §1 markers) | `E_AGENT_CONTEXT: 'workflow adopt --plan --apply' needs the approver and does not run in an agent's session (<markers>): …` (`spec-018` §3.2, with its `hint:`), before the authority check | `VALIDATION` | 1 |
| `rekey` in an agent's session (`spec-018` §1 markers) | `E_AGENT_CONTEXT: 'workflow rekey' needs the approver and does not run in an agent's session (<markers>): …` (`spec-018` §3.2, with its `hint:`), before the authority check | `VALIDATION` | 1 |
| `--from` still declared, or named by no record of the instance; `--to` not declared (`rekey`) | `cannot rekey <from>: it is still declared` / `no record of <instance> names <from>` / `unknown step: <to>` | `CONFLICT` | 1 |
| `--to` is not a step of the instance's workflow or of a workflow it includes, directly or indirectly (`rekey`) | `<to> is not a step of <workflow> or of a workflow it includes` | `CONFLICT` | 1 |
| `--to` names a workflow not loaded at `HEAD` (`rekey`, workflow form, §7.12) | `unknown workflow: <to>` | `NOT_FOUND` | 1 |
| `--from` is the instance's workflow and `--to` is not startable (`rekey`, workflow form) | `cannot rekey <from>: <to> is not startable` | `CONFLICT` | 1 |
| `--from` is another workflow while the instance's own is not loaded (`rekey`, workflow form) | `workflow is not open: <ref>` | `NOT_FOUND` | 1 |
| `--from` is another workflow and `--to` is neither the instance's nor one it includes (`rekey`, workflow form) | `<to> is not <workflow> or a workflow it includes` | `CONFLICT` | 1 |
| `rekey --move` with `--from` or `--to` (§7.12) | `invalid flag value: --move takes no --from or --to` | — | 2 |
| `rekey --move` when `HEAD` does not load the instance's workflow as startable (§7.12) | `cannot move <id>: HEAD does not load workflow '<workflow>' as startable` | `CONFLICT` | 1 |
| dirty write target, missing git identity, an identity outside `team.members` (`start`, `end`, `finalize`, `adopt` but `--plan` alone, `rekey`, `create`, `remove`) | the existing messages of `write-guard.ts` and REQ-SEC-01; `E_NOT_A_MEMBER: …` (`spec-006` §7, "Membership") | as today; `VALIDATION` | 1 |
| missing `<name>`; malformed `--element` (`spec-008` §7); a `--set` name other than `phase` / `scope` on `start`; invalid `<name>` syntax; `--kind` with `--startable`/`--includable`; `create` with neither; unknown flag; on `adopt`, `--apply` without `--plan`, `--plan` with `--step` or `--element`, a missing or blank `--reason` (`dl-067`) where one is required; on `rekey`, a missing `--from`, `--to` or `--reason`; on `tree`, a missing `<ref>` or `--element` without `--preview` | `spec-008` §2/§5/§12 messages | — | 2 |

`next`, `status`, `list`, `show` and `tree` exit `0` for every deduced outcome and `1` only for a `spec-003`
error or an unresolvable `<ref>`/name (`spec-005` §1's read-only rule).

### 11. Command baseline

| Operation | Gating reads (at `HEAD`) | Reads on the filesystem | Writes (guarded by `requireUnmodifiedTarget`) |
|---|---|---|---|
| `start` | registry, `memory.yaml`, `dna.yaml`, the element, existing plans (id collision, `dl-101`) | — | the new plan file (one commit) |
| `end` | registry, the plan, deduction, the plan type's template | — | the plan file |
| `finalize` | registry, deduction, `dna.yaml` (authority) | — | nothing (an empty commit) |
| `create` | registry (name uniqueness) | target file existence (`dl-086`) | the new file, `workflows.yaml` |
| `remove` | registry, referrers, open instances | — | the removed file, `workflows.yaml` |
| `memory add --workflow` (§7.10) | deduction of the named instance | — | as `memory add` |
| `adopt`, `adopt --plan --apply` (§7.11) | registry, deduction, the candidates' frontmatter; `dna.yaml` (authority) on `--plan --apply` only | — | nothing (empty commits) |
| `adopt --plan` | registry, deduction, the candidates' frontmatter | working-tree diff, for `W_UNCOMMITTED_INPUTS` only | — |
| `rekey` (§7.12) | registry, deduction, `dna.yaml` (authority) | — | nothing (an empty commit) |
| `next` | everything, at `HEAD` (§1.1, gating) | working-tree diff, for `W_UNCOMMITTED_INPUTS` only | — |
| `status`, `list`, `show`, the two Resources | everything, at `HEAD` (§1.1, declared exception, ruling R15) | working-tree diff, for `W_UNCOMMITTED_INPUTS` only | — |
| `tree` (§7.13) | everything, at `HEAD` (as `status`); for a closed run, everything at its end commit's first parent too, the one commit besides `HEAD` it reads | working-tree diff, for `W_UNCOMMITTED_INPUTS` only | — |


### 12. Conformance of this repository

The minor-v0.3 criterion "load … with zero errors" is measured by loading the committed configuration at `HEAD` and
requires zero `spec-003` **errors**; warnings are reported and counted.

**Figures.** This section states none. `test/core/workflow-repository-conformance.test.ts` measures them through
`loadWorkflowRegistryAtHead` and pins them: the workflows and phases, the errors, the exact warning set, the checkpoint
phases, the approvals recorded by `workflow finalize` and the `{ type, path }` owners. A task that changes one updates
the test in the same commit. The earlier measurements are in this file's git history.

**Consequences for deduction** (§3.4, §4, §5.1).
- *Self-creating instances:* `sw-life-cycle` (`release-line`), `bug-ingest`, `decision-log-ingest`, `adr-ingest`,
  `service-ingest` and `vision-change` (`change-proposal`) bind the element their creating phase creates, so their
  later phases deduce from it and each instance can end.
- *Scope-only entries:* `build-backlog` and `reconcile-governance` declare their `ready` decision-logs `scope_only`
  (`dl-160`, from `task-412`), since no action there moves one (`dl-017`). `reconcile-governance` completes once no `in-discussion`
  decision-log and no `pending` ADR matches. `build-backlog` completes once no `triaged` bug matches and its tasks are
  created; with a `ready` decision-log matching and no task created, it stays open until a record or a later
  phase completes it (§4.7). Neither lists a `ready` decision-log
  as `late` (§4.7).
- *Instances started mid-release:* records before an instance's start commit do not count (§4.8), so an instance
  started after some tasks are done puts each done task's four records (`dev-loop.design|red|green|refactor`) back on
  the frontier (§4.9), unless the task's state evidence completes the sub. `design`'s record needs the approver's
  authority (§5.1). An adoption (§7.11) does not change this: it is `created` evidence only, so each still completes
  by `workflow finalize` (`dl-187` rule 4; approver ruling 2026-10-21).
- *Specification directories:* the phases of `user-story-mapping`, `specification-by-examples`, `volere-requirements`
  and `backlog-export` declare their output directory as `produces`, so `specification` completes by the existence of
  those directories, and an uncommitted edit under them is `W_UNCOMMITTED_INPUTS` on every read (§1.2). The optional
  downcasts of `vision-change` include the same workflows and complete at once after `update-vision` (approver ruling
  2026-10-26, `task-301` D3).
- *End of life* (`dl-161` (A)): `end-of-life.deprecate` retires releases only. An ADR or a tech-spec is retired when a
  later one that names it in `supersedes:` is approved, a decision-log by `memory deprecate` with a reason that names
  its replacement; `end-of-life` sweeps neither. `sw-life-cycle` is bound to the release line
  `seed-first-release-line` created, so `sunset` resolves `{release-line.version}` to that first line even when later
  lines have run. The unreleased releases of a later line are retired with `memory deprecate` by hand.

### 13. Open questions

**Settled at this revision** (review recommendation or approver ruling):
- *OQ-1, where an open main is recorded:* a `plan` element with a new optional `parent` field (§3.1),
  together with §3.4's binding and §7.1's add, whose `draft` plan its author submits, which make every started
  instance endable (the add-then-submit in one call until `task-346`).
- *OQ-2, positional names:* positional `<ref>` on every workflow command, no `--name` alias (§7);
  BDD and REQ-STATE-03 amended (Consequences).
- *OQ-3, recording a checkpoint:* `workflow finalize` (ruling R11, §7.9).
- *OQ-4, `end` on an incomplete instance:* refused (§7.2); P4.3 fixtures use complete instances.
- *OQ-5, `by_person` and non-approver roles:* `approval: { by_role } | { by_person }` in `spec-003`;
  passing a gate stays with `approver`. A `by_role` routing lets its role reject, and one that cannot decide is refused
  at load (`dl-221`); a `by_person` routing to a member without `approver` is flagged by
  `W_APPROVAL_ROLE_WITHOUT_AUTHORITY` (§5.1).
- *OQ-6, "no workflows defined":* an absent manifest is an empty registry (`spec-003` Layer 1).
- *OQ-7, notification delivery:* CLI output in v0.3, hooks and the rest in v0.4 (ruling R13, §5.3).
- *OQ-8, `remove` with an open instance:* refused (§7.8); P4.9 gains a scenario.
- *OQ-9, `where` on a non-iterating phase:* a selection, named in `spec-003` from `dl-016` (§4.2).
- *OQ-10, `HEAD` for `status`, `list`, `show` and the two Resources:* Resolved: R15 (approver ruling,
  2026-09-30, `release-planning-rel-v0.3-plan`) — a declared exception to `dl-084` (A), `spec-006` §6
  item 4 and the `command-baseline` directive's *Consequences already decided* bullet "A read that gates nothing keeps reporting the working tree", with `W_UNCOMMITTED_INPUTS` covering the run-log paths too
  (§1.1, §1.2, §11). The rejected alternative, the working tree for those commands, would let
  `workflow status` and `workflow next` / `agent execute --next` disagree whenever the tree is dirty.
- *OQ-11, how a created element is tied to its step:* Resolved: R16 — the `WingFoil-Instance` /
  `WingFoil-Step` trailers written by `memory add --workflow <ref> [--step <key>]` (§4.8, §7.10); one
  bound element per self-creating instance, further elements listed but not bound (§3.4). The
  rejected alternatives: binding the first element of type `T` added after the start commit (two open
  ingest instances, or a hand-made add, bind the wrong element), and recording the element in the
  plan's frontmatter after the fact (a second commit on the plan per element).
- *OQ-12, default plan tokens at `start`:* Resolved: R18 — `phase` = the bound (or context) element's
  id, else `1`, with a collision suffix; `scope` = the workflow name (§7.1). The rejected alternative,
  a per-project `scope` rule in `memory.yaml`'s `plan` type, would have been a `spec-001` change.

**Open:** none.

## Consequences

- **Depends on this spec:** the agent-adapter spec (`spec-016`: `agent execute --next` takes
  `NextResult.next` and `--workflow <ref>` is §3.3's selector; P5.3.1's `no next step to execute` maps
  from `next: null`); `dl-135`'s `agent list --waiting` (every step of `StatusResult.open[].frontier`
  whose `agentRole` is true, in §1.3's frontier order); the build-backlog tasks for P4.2–P4.9,
  P4.13–P4.16, `bug-144`, `bug-145`, and the workflow-alignment task (§12, `spec-003` Consequences),
  which is a precondition of running `release-cycle` end to end.
- **Changes other documents must receive**, each through its own owner and carried to a task:
  - `spec-003`: revised in the same review (ruling R14) — nothing further.
  - `spec-004` §4.1: its `workflow.next` row reads "advances/reads active step" as a Tool,
    but in v0.3 `workflowNext` is `mutates: false` and a Resource; the row moves to
    v1.0's step advancement.
  - `spec-004` §2.1: the URI scheme gains `wingfoil://workflows/-/next` and
    `wingfoil://workflows/-/status` (ruling R12), with the non-collision rule of §9 (a `-` second
    segment, which no workflow name can be), in the v0.3 task that registers them; the unification of
    the `workflows`/`workflow` families stays with `dl-040` (v0.4).
  - `spec-006` §6: the sentence declaring the `HEAD`-read exception of §1.1 for `workflow
    status|list|show` (and `next`, which item 1 already covers), `agent list|show` and the two v0.3 workflow Resources (ruling R15), in the
    implementing task.
  - `spec-006` §3: a `workflowFinalize` row; `workflowNext` / `workflowStatus` served in v0.3 as
    `wingfoil://workflows/-/next` and `wingfoil://workflows/-/status` (ruling R12); `workflowList` /
    `workflowShow` note the shipped `wingfoil://workflows…` Resources, unchanged until `dl-040`; every
    workflow Tool *(v0.4)*.
  - `spec-008` §1/§7: the `workflow` grammar of §7, `--element` on `workflow start`, `memory add
    --workflow <ref> [--step <key>]` (§7.10) and `agent execute --step <key>` (§6.1, `spec-016` §3.1),
    both ruling R16, in a task.
  - `memory.yaml` / plan template: the optional `parent` field (§3.1); `src/storage/templates.ts`:
    the `plan` type in `wingfoil init`'s scaffold, which it does not declare today
    (`src/storage/templates.ts`).
  - `dl-079`'s declared list: nothing for this spec's Memory commits (`wf(plan): add|submit|finalize`
    are listed). The configuration subjects `wf(workflow): create|remove` join `wf(directive): …` as
    non-Memory `wf()` scopes the `dl-079` task declares so `memory history` ignores them; the phase
    record `workflow: finalize …` is outside `wf()` (`spec-003` verb table, closing paragraph).
  - SARD: REQ-SYS-03's description and REQ-STATE-02 read "from Memory files **and the commit history
    reachable from the commit**" — deduction reads plan start commits (§3.3), linkage, records and
    re-entries (§4.8) from history, which `dl-104` D1 (b) sanctions without amending the SARD;
    recomputability at a fixed commit is unchanged, and no `.wingfoil/state/` exists. REQ-STATE-03's
    `--name` wording becomes the positional `<ref>`. REQ-STATE-07's N is read as §4.6's eligible
    plus entered candidates, and counts collection entries (`dl-104` Action 1).
  - BDD (`docs/02_requirements/02_bdd/features/`):
    - P4.2 / P4.3 / P4.7 / P4.8: `--name <w>` becomes the positional; P4.2 sc. 1's fixture
      workflow either declares no `element` or the step gives `--element` or has an active context;
      P4.3 sc. 1–2 use complete instances, and a scenario covers `end` refusing an incomplete one.
    - P4.9: a scenario for `remove` refused by an open instance.
    - P4.14 sc. 1: "Morgan is recorded as the responsible approver" becomes "reported"; nothing is
      recorded (§5.1).
    - P4.15 sc. 1: holds in v0.3 only because the reject target equals `set_state`; its fixture keeps
      them equal, or it gains a v0.3 note (the engine applies a differing `set_state` from v1.0).
      sc. 2: "keeps its current state" becomes "has the reject target's state". sc. 3: the unknown
      `fallback.step` becomes a `workflow list` validation failure, not a refused reject (§5.2).
    - X1.1: the Background's "notifications enabled" and sc. 3 (delivery failure) move to v0.4 with
      the hooks (ruling R13). X1.2: sc. 2 (decision types) moves to v0.4; sc. 3's message
      `no recipient for notification: unrouted role '<role>'` becomes P4.14's
      `no approver found for role '<role>' in dna.yaml` in v0.3 (§5.1), or is kept for the v0.4
      delivery.
  - `docs/01_vision/X_cli-cmds.md` (§ "Pillar 4: Project Workflow Commands", its `wingfoil workflow`
    rows): `workflow status --filter STATUS` is dropped (the
    output is the full status); `workflow remove --verify-includes` is dropped (the check always
    runs); interactive creation (the `workflow create` row) is not in v0.3; `workflow list` shows startable/includable,
    not `kind`; `workflow finalize` and `memory add --workflow` are added.
  - `docs/01_vision/06_features.md`: `dl-109` Action 3 (the P4.2 / P4.6 descriptions for startable and
    includable); the `P4.8` row of its feature list ("interactive post-v0.3").
  - `docs/cli-reference.md`: one entry per new command (`test/docs/cli-reference.test.ts` enforces
    it), with the baseline each reads (`dl-084` (A)).
- **Breaking change:** `workflow list`'s CLI payload changes from the loader result to `ListResult`, and
  its default view narrows to what is executable now (P4.6). The MCP Resources that already ship do
  not change in v0.3 (§9).
- **Revising this spec:** a change to the deduction rules of §3–§5 changes what every consumer reports
  as the next step; it is made here first, then in code, never in a consumer.

## Process Notes

Discovered proactively by `release-planning`'s `identify-specs` for rel-v0.3 (plan step 5): the
workflow commands are the core deliverable of `minor-v0.3` and had only `spec-006`'s planned rows.
Grounded in `src/workflow/schema.ts`, `src/core/loaders.ts`, `src/core/index.ts`, `src/mcp/`, the
committed `.wingfoil/` configuration and the BDD files under
`docs/02_requirements/02_bdd/features/p4-workflow/` and `x1-notification/`, read at `997e8998` on
branch `design/release_planning_v0.3`.

**Revised after the `dl-022` spec review** (same day, before submit): self-creating workflows bind the
element they create (§3.4); `start` adds and submits its plan with derived tokens (§7.1);
approvals are detected on every carrier, and approvals no element carries are recorded (§5.1); the
re-entry rule no longer invalidates the phases before `fallback.step` (§4.8); `dl-104` D1–D5 are
consumed through the `spec-003` revision (ruling R14) — records, `produces` ownership, collections,
`awaits`; `workflow finalize` is the ninth command (R11); the `next`/`status` Resources are served in
v0.3 without touching the shipped ones (R12); hook notifications are v0.4 (R13); load-time
diagnostics and built-in bindings are `spec-003`'s alone. §12 was recomputed from the corrected rules.

**Revised after approver rulings R15–R18** (2026-09-30, `release-planning-rel-v0.3-plan`): OQ-10
(R15), OQ-11 (R16) and OQ-12 (R18) are closed and stated as decided (§1.1, §7.1, §7.10, §13);
`W_UNCOMMITTED_INPUTS` covers the run-log paths (§1.2); the `agent` binding's argv carries
`--step <key>` (§6.1).

Confirming dl-022 pass (2026-09-30): N3, N5, N8, N9 applied.

The §12 figures differ from `dl-104`'s "17 of 81" phases without evidence because that count excluded
phases with any action, while §4.3 counts only actions that yield evidence (a `cli.run` or `git.*`
action yields none), and because the configuration has grown to 85 phases.

Mismatches with the acceptance contracts are all listed under Consequences → BDD, each carried to a
task: the `--name` spelling (P4.2/3/7/8), P4.2 sc. 1's element, P4.3's completeness, P4.9's open
instance, P4.14 sc. 1's "recorded", P4.15 sc. 1–3, and X1.1/X1.2's hook-era scenarios. P4.2's
example workflow `release-cycle` is `kind: main` in the BDD but a sub in this repository; the BDD is
generic and this is not a conflict.

**Revision (2026-10-01) — line-offset citations of the `command-baseline` directive replaced by
section names, per `dl-075-no-bare-line-offsets-in-memory` and `task-161-revise-command-baseline-which-verbs-read-head-filesystem`.**
`task-161` revised the directive to 1.2, which moved every line it had; the `command-baseline.md:<n>`
citations in §1.1, §1.2 and OQ-10 named lines that no longer held the quoted text (they had already drifted with
`task-128`'s 1.1). Each now names the section or bullet it meant. No rule changed. Edited in place
without a supersede or a state change (`dl-047`); recorded with `memory amend`.

**Revision (2026-10-07, `task-199-align-wingfoil-workflows-custom-v0-3-schema-commands`) — this
repository's workflows aligned; a selection's types in scope.** §4.1 gains the rule the workflow
alignment needed to rewrite `release-planning.build-backlog`'s `{dl.id}` / `{bug.id}` "against a
selection" (`spec-003` Consequences): in an action argument of a selecting phase, `{T.<field>}` names
each selected element of type `T`; `spec-003`'s `W_PHASE_TOKEN_OUT_OF_SCOPE` row follows. §12 is
re-measured after the alignment (zero errors, 61 unbound checks, 27 checkpoints, 6 approvals
recorded by `finalize`; `build-backlog`'s selection never empties and the phase completes through
§4.7; the pinned build 0.2.2 no longer loads the workflow files), §5.1's list and §4.2's untargeted example follow it, §5.2 records that
`bug-ingest.triage` no longer declares a fallback, and §2 no longer names `roles.yaml` among the core
checks' inputs (`spec-003` § "Where each check runs", task-194). The two out-of-scope citations of §12
gain the phase they named and their offsets at `4fd77678`; `dev-loop.done`'s fallback is cited by key
(`dl-075` (A), fix on touch). No command contract, code or diagnostic changes. Edited in place without
a supersede or a state change (`dl-047`); pending the approver's `memory amend` at `task-199`'s review.

**Revision (2026-10-07, `task-198-deduce-workflow-instances-phase-evidence-frontier-memory-head`) — three readings
the first implementation of the deduction needed, stated here.** §1.4 names every `W_MEMORY_UNREADABLE`
reason (no frontmatter, no `type`, an undeclared type, no `id`, no `status`) and leaves out silently a file with
no frontmatter that lies on no type's `path` pattern, so this repository reports exactly the six plans §1.4
counts and not the top-level `X_*` plans `dl-019` grandfathers; it also says how a `path` token matches
(a file-name token one name, a directory token one or more directories). §4.9 says that an instance whose
workflow the registry does not load is `complete: false` although its frontier is empty. §8's `produces`
entry gains `evidence: boolean`, which tells an entry that is shown but is not evidence (§4.3) from one of a
workflow with no element (both have `owner: null`). No deduction rule changed. Edited in place without a
supersede or a state change (`dl-047`); recorded with `memory amend`.

**Revision (2026-10-09, `task-203-read-instance-history-walk-step-linkage-created-elements`) — §4.8's
"newer" and the walk's bound, per the approver's rulings on task-203's review findings F1 and F3, both
option (a).** "Newer than the re-entry commit" is now defined by ancestry: the evidence commit is a
strict descendant of the re-entry commit, read from the walk's parent links. It is no longer read from
the commit date or the `--topo-order` position, which put a record made on a branch that never saw the
reject after it or before it depending on the merge's parent order. The Cost paragraph now bounds the
single union walk by the octopus merge base of the open instances' start commits. It is no longer bounded
by the oldest start, which dropped a younger instance's commits made on another branch before that
start. One `git merge-base` spawn is added; nothing else scales with the full history. No other
deduction rule changed. Edited in place without a supersede or a state change (`dl-047`); pending the
approver's `memory amend` at task-203's review.

**Revision (2026-10-09, `task-202-deduce-iterate-over-over-memory-types-collections-live`) — readings the
`iterate_over`, live-query, optional and archived rules needed, and rules added.** Readings: §4.6, a candidate
is eligible when it matches the entry filter and no phase of the sub before the sub's current phase is
complete other than vacuously, and entered once such a phase is complete; the note
and vacuous completion apply when no candidate is eligible, entered or complete (an empty scope filter makes
every element of the type a candidate, so "zero candidates" alone would never hold for P4.16 sc. 3); an
unresolved `where` token leaves the phase one unexpanded step. §1.3, an id the `{n}` pattern does not match
iterates after every one it does. §4.7, which candidates are late, how they are counted and listed, and which
completions are vacuous. §4.10, the frontier of an optional current phase also carries the following phases up
to the next non-optional one. Rules added: §4.3 and §4.11, a selection never matches an archived element;
§4.9 and §4.11, an abandoned instance has no phase progress and is reported `complete: false`; §4.11, an
instance whose self-bound element is archived is abandoned, and a later linked element does not rebind it; §4.8, an
`iterate_over` phase does not hand its re-entry cutoff to its iterations, each element having its own
re-entries (approver ruling 2026-10-09), while a plain `include` passes it to its sub. §12 records two
known consequences: the late `ready` decision-logs of `build-backlog`'s selection (until `dl-160`) and the
record checkpoints an instance started mid-release reports again. Edited in place without a supersede or a
state change (`dl-047`); pending the approver's `memory amend` at `task-202`'s review.

**Revision (2026-10-09, `task-204-reshape-workflow-list-add-workflow-show-both-answering`) — `show`'s payload
declared, `list`'s rule stated.** §8 said only that `show` returns "the resolved declaration of §7.6"; implementing it needed a
shape, and a payload two consumers can read differently is the failure REQ-SYS-07 exists to prevent. §8 gains
`ShowResult` (with `WorkflowView`, `PhaseView`, `CheckTokenView` and the `TokenBinding` `spec-003`'s resolution of a token
yields; `run` is the kind of a project binding, so the action and check views of `next`
read `run` where they read `command`, as `spec-003` Layer 3 and the code say), states that a
phase's evidence kinds follow §4.3 as deduction applies them and that `list` and `show` carry the deduction's
diagnostics; §7.5 states the `executableNow` rule `list` applies. No command, rule or diagnostic changes. Edited in place without a supersede or a state change
(`dl-047`); pending the approver's `memory amend` at `task-204`'s review.

**Revision (2026-10-10, `task-216-add-workflow-next-naming-next-step-verb-role`) — `next`'s step view
completed.** Implementing `workflow next` needed readings §4.8 and §6–§8 left open. §8's `Step` gains
`directiveWarnings` (the warnings §6.2 already reports), its `cadence` takes the shape §6.4 describes
(`{ recurring, lastRun: "not-recorded" }`, `null` for `once`), and `expectedCommit` may hold one subject
per line; §6.1 states how a `manual` action's subject names its targets and its `<from>`, and the
`sync_state` target-state rule; §7.3 gives the messages of an abandoned instance, an instance whose workflow
is not loaded and a filter that keeps no step, the warning of an `--assigned-to` that names nobody, and
§6.1 the placeholders of a printed `wingfoil` argv (`<id>`, `--title <title>`, `--reason <reason>`); §4.8 says
what a `park` re-enters when its `<from>` is no held gate (the W3 B3 handover). No
command, deduction rule or diagnostic changes. Edited in place without a supersede or a state change
(`dl-047`); pending the approver's `memory amend` at `task-216`'s review.

**Revision (2026-10-10, `task-219-define-release-candidate-staging-rehearsal-phase-recut-reentry`) — §12's
checkpoint list re-measured.** `task-219` (`dl-099` §1–§2) moved the release commit out of
`release-publishing.tag` into a phase of its own, `release-commit`, which declares no evidence, and added
`staging-rehearsal`, which produces its transcript and so is no checkpoint. The list now names
`release-commit`. It also drops what earlier changes had already made evidence-bearing and the list still
named: `end-of-life.deprecate`, which selects what it deprecates since the 2026-10-07 ruling, and
`e2e-smoke.gate`, which produces its report since `task-207` (`bug-134`). The count is 27, the list
`test/core/workflow-repository-conformance.test.ts` pins at `task-219`'s branch. No rule, command or
diagnostic changes. Edited in place without a supersede or a state change (`dl-047`); pending the
approver's `memory amend` at `task-219`'s review.

**Revision (2026-10-10, `task-222-declare-release-health-catalogue-v2-report-schema-release`) — §12 re-measured with
`release-health`.** `dl-089` §1 adds the `release-health` sub-workflow (measure → compare → propose), included by
`release-cycle` between `publishing` and `retrospective`. Re-measured on the tree merged with `task-216`, `task-228`
and `task-219` (`node dist/cli.js workflow list --all --format json` and `loadWorkflowRegistryAtHead` at the merge
commit): 25 workflows, 93 phases, **0 errors, 69 `W_WORKFLOW_UNBOUND_TOKEN` warnings**, each on a check (three are
`release-health`'s report checks, unbound until its scripts ship); every action resolves,
`release-health.measure` / `.compare` through `workflows/bindings.yaml`. The checkpoint list gains
`release-health.propose` (its proposals go into the report `compare` produced): 28, the list
`test/core/workflow-repository-conformance.test.ts` pins after the merge. §12's earlier figures (61 warnings) stay as
the record of `task-199`'s measurement. No command, rule or diagnostic changes. Edited in place without a supersede
or a state change (`dl-047`); pending the approver's `memory amend` at `task-222`'s review.

**Revision (2026-10-10, `task-212-add-change-proposal-memory-type-startable-vision-change`) — `vision-change`
is self-creating; §12 re-measured on the merged tree.** `dl-132` adds a startable main that declares no
`element` and whose `capture` phase adds a `change-proposal`, so §3.4 names it beside the four ingest mains,
and §12's consequence lists name it: a self-creating instance, the checkpoint `vision-change.update-vision`,
and the Memory-carried approval `vision-change.impact-analysis`. Re-measured on `task-212`'s branch merged
with `main` at `6af698f0` (`task-216`, `228`, `219`, `197`, `208`, `222`, `221`), through
`loadWorkflowRegistryAtHead` at the merge commit and `node dist/cli.js workflow list --all --format json`:
26 workflows, 100 phases, **0 errors, 76 `W_WORKFLOW_UNBOUND_TOKEN` warnings**, each on a check (two are
`vision-change`'s: its capture's `frontmatter.required` and `schedule`'s `target_release` pre-check); 29
checkpoints; 21 approval phases, 6 recorded by `workflow finalize` and 15 carried by Memory. The bullets
above give those two counts and lists as measured now (the approval bullet also names
`retrospective.approve`, carried by its decision-log since `task-199`); §12's earlier figures (103 and 61
warnings, `task-222`'s 69) stay as the record of their measurements. The figures are those
`test/core/workflow-repository-conformance.test.ts` pins after the merge. No rule, command or diagnostic
changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend` at `task-212`'s review.

**Revision (2026-10-10, `task-217-add-workflow-start-workflow-end-recording-instance-plan`) — §10's `start`
and `end` refusals completed.** Implementing `workflow start` and `workflow end` needed three cases §10 left
open: `--element` naming another type than the workflow declares reads as the element being absent (the
same message); `--element` given to a workflow that declares no element is refused, since §3.4–§3.5 give it
no element to bind and its context comes from the active instance only; a `--set` name other than `phase` or
`scope` is a usage error (exit `2`), since §7.1 lets only those two tokens be overridden. `end`'s refusal of
an incomplete instance names why an empty frontier is not complete (§4.9, §4.11) and carries the
`memory deprecate` hint as a `hint:` line. §7.1 says when the `-<n>` suffix applies (only for a `{phase}`
in the `id_pattern`, at most 1000 times; otherwise a colliding id is `CONFLICT`), since a `{phase}` in the
`path` alone made the suffix loop without changing the id (task-217 review F1). No deduction rule or other
command changes. Edited in place
without a supersede or a state change (`dl-047`); pending the approver's `memory amend` at `task-217`'s
review.

**Revision (2026-10-10, `task-226-add-workflow-finalize-which-records-checkpoint-or-uncarried`) — §7.9
details.** `task-226` implements `workflow finalize`. §7.9 now says where the record's trailers go — the
final paragraph, with `WingFoil-Version:` last, since git reads trailers from that paragraph only
(`spec-008` §2's build-signature bullet is amended with it) — that the empty commit uses
`git commit --only --allow-empty` and is refused on a dirty index (`dl-106`), and the two refusals and the
authority type the section left open. No rule of §4 or §5 changes. Edited in place without a supersede or
a state change (`dl-047`); pending the approver's `memory amend` at `task-226`'s review.

**Revision (2026-10-10, `task-227-link-added-element-workflow-step-memory-add-workflow`) — §7.10 and §10 for
`memory add --workflow` / `--step`.** `task-227` ships the two options. §7.10 now says where the linkage
trailers sit — in the final paragraph, before `WingFoil-Version:`, since `%(trailers)` reads only that
paragraph (`readFacts`, `src/core/workflow-deduction.ts`) — and how a `--step` off the frontier and a `--step`
without `--workflow` are refused. §10 gains the rows for the "none" and "several" refusals §7.10 already
named, and the `<ref>` and off-frontier rows name `memory add` too. No deduction rule changes. Edited in
place without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at
`task-227`'s review.

**Revision (2026-10-10, `task-225-add-workflow-status-pending-approvals-role-routing-fallback`) — `workflow
status` and approvals implemented; four readings stated.** §6.1 applies the aggregate rule of `dev-loop`'s
header to a forward `sync_state` (a bug passes `in-review` only once every task naming it is `done`), as the
W3 B4 review of `task-216` asked, instead of declaring it not applied. §5.1 gives the
`W_APPROVAL_ROLE_WITHOUT_AUTHORITY` diagnostic its file and path. §5.2 says that a re-entered step's `fallback`
is the one that re-entered it, which is how the fallback step reports the declared `set_state`. §5.3 and §8 route
an ungated element's line to the `approver` role's holders and carry them in `StatusResult.ungatedRoutedTo`, so
the console view is rendered from the payload alone. §5.1 leaves a gate state that is also `waiting` out of the
ungated elements (bug `triaged` / `planned`, `dl-123`): no approver can act on it. §7.4 prints `no open workflows`
whenever no instance is open, as P4.5 sc. 3 states it, with the ungated elements after it. §5.1's count of approvals recorded by `finalize` stays six
(seven before `task-199`). No command, deduction rule or diagnostic code is added. Edited in place without a
supersede or a state change (`dl-047`); pending the approver's `memory amend` at `task-225`'s review.

**Revision (2026-10-10, `task-272-add-a-read-only-collect-feedback-phase-to-the-retrospective-workflow`) — §12
re-measured with `retrospective.collect-feedback`.** `dl-163` S3d adds a read-only phase between `explore` and
`additional-points` that reads the registered consumer inboxes and `produces` its read record,
`docs/09_retrospectives/rl-{release.release-line}/rel-{release.version}-feedback-triage.md`: a string `produces`, so
it is evidence (§4.3) and no checkpoint, and it carries no approval. Re-measured on `task-272`'s branch at its green
commit (from `main` `30b268a3`), through `loadWorkflowRegistryAtRev` at that commit and at `30b268a3`, and `node
dist/cli.js workflow list --all --format json`: 26 workflows, 101 phases (100 at `30b268a3`), **0 errors, 78
`W_WORKFLOW_UNBOUND_TOKEN` warnings** (77 at `30b268a3`; the new one is the phase's own `feedback-notes.recorded`
check, which no command asserts yet). The checkpoint list (29), the 6 approvals recorded by `workflow finalize` and
the 15 carried by Memory are unchanged, so the bullets above stand as written; the figures are those
`test/core/workflow-repository-conformance.test.ts` pins. No rule, command or diagnostic changes. Edited in place
without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-272`'s review.

**Revision (2026-10-11, `task-211-add-workflow-create-workflow-remove-req-sec`) — §7.7, §7.8, §8 and §10 for
`workflow create` / `workflow remove`.** `task-211` implements both. §7.7 now says how `--kind` is written (the
`dl-109` booleans), how the `include` entry is added in place and when that edit is refused, and that `create`
loads the registry its commit would leave and refuses a `spec-003` error before writing — which is what makes
the created file load with zero errors. §7.8 gives the refusal order, names the open instance it reports, and
applies the same prospective load to `remove`. §8 gains `CreateResult` and `RemoveResult`; §10 gains the
"would not load" and "cannot be edited in place" rows. No deduction rule, other command or exit code changes.
Edited in place without a supersede or a state change (`dl-047`); pending the approver's `memory amend` at
`task-211`'s review.

**Revision (2026-10-12, `task-230-add-waves-governance-resweep-growth-threshold-release-process`) — §4.6
iterates a list read from the bound element, and §12 re-measured.** Approver ruling D1 (a) of 2026-10-12
(`spec-003` § "Collections", Revision of the same date): §4.6 gains *Over an element's field* —
`iterate_over: element:<field>` reads its entries from the innermost bound element at the snapshot's commit,
labels each scope `<type>:<id>/<field>#<key>` so that records stay per element, treats an explicit `[]` as no
entries and an absent field or a malformed list as undecided, states that every listed entry is open at once,
and states the limit of a sub bound to the enclosing element (`src/workflow/deduce.ts`; pinned by
`test/workflow/deduce-element-collection.test.ts` and `deduce-element-collection-absent.test.ts`). §12, on this repository at `task-230`'s branch (the
configuration `HEAD` holds, `loadWorkflowRegistryAtRev(root, 'HEAD')`): 27 workflows and 105 phases, 0 errors,
86 warnings (`main` at `3e692099`: 26 workflows, 101 phases, 79 warnings), every one a
`W_WORKFLOW_UNBOUND_TOKEN`; the seven new ones are `release-planning.reconcile-governance`'s
`ready-decision-logs.covered`, `build-backlog`'s `acceptance-criteria.consistent` and `task.wave.declared`,
`commit-backlog`'s `frontmatter.required: [backlog_committed]` and `waves.declared`, `dev-loop.start`'s
`growth.clear` and `wave.wave-checks`' `docs.examples.passing`. The checkpoints are 30 and the approvals recorded by `finalize` 7, both with
`wave.re-plan` added (`test/core/workflow-repository-conformance.test.ts`), which §5.1's list names too
(`test/core/workflow-status.test.ts`). `wave.re-sweep` is a selection
over the unscheduled elements (`release: [""]`), which empties once each is stamped, deprecated or closed;
`release-planning.reconcile-governance`, which now selects `ready` decision-logs too (ruling D2), never
empties and completes through §4.7, as `build-backlog` does. No sw-life-cycle instance is open on this
repository (`node dist/cli.js workflow status`), so no deduction it reports changes. Edited in place without
a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-230`'s review.

**Revision (2026-10-12, `task-277-sweep-scheduled-change-proposals-into-the-release-s-features-at-define-scope-and-narrow-schedule-to-its-own-stamps`)
— §12 re-measured with `define-scope`'s sweep check.** Approver rulings 2026-10-12 D1 (c), D2: `release-planning`'s
`define-scope` declares the sweep of the `scheduled` change-proposals into the release's `features:` as the unbound
post-check `change-proposals.swept(…)`, not as a `where` selection (a selection would be the target of the phase's
`memory.submit`, §4.2, and the release's state would stop being its evidence). §12, on this repository at
`task-277`'s branch (`loadWorkflowRegistryAtHead`): 27 workflows and 105 phases, 0 errors, 87 warnings, every one a
`W_WORKFLOW_UNBOUND_TOKEN`; the new one is `define-scope`'s `change-proposals.swept`. `define-scope`'s evidence stays
`state` and `produces` (`node dist/cli.js workflow show release-planning --format json`); the checkpoints (30) and
the approvals `finalize` records (7) do not move. No rule, command or diagnostic changes. Edited in place without a
supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-277`'s review.


**Revision (2026-10-12, W3 B6 gate, for `task-239-serve-wingfoil-workflows-next-wingfoil-workflows-status-production`)
— the Context's line range for `registerReadOnlyResources`.** `task-239`'s call to
`registerWorkflowStateResources` moved the function: the Context cited `src/mcp/index.ts:79-84`, it is now
`src/mcp/index.ts:84-90` (`grep -n "^export function registerReadOnlyResources" src/mcp/index.ts` → 84; `dl-075`
offset class). No rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend`.

**Revision (2026-10-13, `task-281-fix-workflow-deduction-inputs-not-open-refs-and-the-dev-loop-done-order-and-confine-path-tokens-to-the-type-s-folder`)
— the state rule after a re-entry, the inputs §1.2 names and the `<ref>` refusals.** §4.8: a bracketless `add` /
`submit` subject (what `memory add` / `memory submit` write) counts as the commit that set an element's status when
the element's file holds that status at that commit (`bug-300`: an older hand-written bracketed `submit` hid a later
CLI one, so `review` stayed `missing=state` after a re-submit); a plain edit of the file after a re-entry still
counts for nothing. Its *Cost* gains the one batched read this needs. §1.2 lists the configuration files §1.1
reads (`bug-301`, approver ruling 2026-10-12 D2). §10: a `<ref>` naming an instance plan that is not open is
`workflow is not open` for every command that takes one, and a `<ref>` naming neither a workflow nor an instance plan
— a phase plan's id included (ruling D4) — is `unknown workflow` (`bug-326`). No command or diagnostic code
changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-10-15, `task-283-cut-the-git-spawns-of-workflow-next-so-its-p95-is-back-under-req-perf-03-s-budget-with-margin`)
— the cost of reading the configuration.** §4.8 *Cost*: the snapshot's commit is resolved once and shared by every
loader; `memory.yaml` and `dna.yaml` are read once; the Memory templates and the directives are read in one batch
each, as the workflow files already were (`bug-309`: 47 git processes per `workflow next` on the latency fixture,
18 after); a test pins the count, and REQ-PERF-03 is timed as the spawned command too (`dl-146` Q3). No command,
output or diagnostic changes. The core checks read every template `memory.yaml` declares, and a declared path that
is not a regular file reads as absent at a commit and in the working tree alike (the working-tree registry, which no
command reads, threw on a directory there). Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend`.

**Revision (2026-10-21, `release-planning-rel-v0.3.1-plan`, identify-specs) — element provenance, manual checks,
version-raising writers.** For `patch-v0.3.1`: `workflow adopt` and `workflow rekey` (P4.21, `cp-002`, `dl-187`,
REQ-STATE-11): the Context, §0's row, two deduction diagnostics (§2), `created` evidence met by an adoption (§4.3),
provenance records in the walk with the one-owner and orphan rules (§4.8), the grammar (§7), §7.11, §7.12, the
output shapes (§8), the core rows (§9), the errors (§10) and the baseline rows (§11); `transfer` stays v0.4.
Approver rulings of 2026-10-21: an adoption does not complete `dev-loop`'s record checkpoints (§12); `memory
history`'s provenance and the `memory add` warning are v0.4; the BDD's "document not found" becomes `element not
found: <type>:<id>`, the message this spec and `src/core/workflow-start-end.ts` already give; `--plan` proposes and
`--plan --apply` writes (`spec-008` §12). A check bound `manual: true` is reported `manual`, unwarned (§6.1,
`dl-172` (a)); `create` and `remove` raise `workflows.yaml`'s `version:` (§7.7, §7.8, `dl-174` (a), rule in
`spec-006` §6). §12: the token list names 10 distinct tokens (the text said 13) and 13 of the 17 occurrences, now said so; the "28 above" names
the list before `task-212`; the pinned build loads the workflows again from 0.3.0; the figures `patch-v0.3.1`'s
tasks change are named. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-10-24, `task-293-read-adoption-and-rekey-records-in-the-workflow-deduction-p4.21`) — §2 and §4.8
"One owner".** As the approver ruled at `task-293`'s design gate and review (2026-10-24): §4.8 "One owner" gains three
sentences — a linkage and an adoption are claims under one descends-from rule when the element's claims include an
adoption (D2 (a)); claims that are all linkages all count and never conflict (ruling (ii)); an instance of a workflow
the registry does not load raises no `W_PROVENANCE_ORPHAN` (D3 (a)). §2's `W_PROVENANCE_ORPHAN` row gains the D3 (a)
exception, and its `W_PROVENANCE_CONFLICT` row reads "two or more claims, at least one of them an adoption" instead
of "two adoptions". Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-10-25, `task-298-let-a-workflow-check-be-bound-manual-dl-172`) — §12 re-measured.** After `task-298`
binds `demo.rendered` `manual: true` (`dl-172` (a)), §12 records the load-time figures on `release/0.3` with
`task-293` and `task-299` merged: 27 workflows, 105 phases, 0 errors, 86 warnings (87 before), all `W_WORKFLOW_UNBOUND_TOKEN` on
checks; the pinned 0.3.0 refuses that binding, so the figures are the code build's and `check:mcp` declares the
three workflow Resources known failures of 0.3.0 until the pin reaches 0.3.1. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-10-25, `task-294-add-workflow-adopt-with-its-single-plan-and-apply-forms-p4.21`) — §7.11.** As the
approver ruled at `task-294`'s design gate (2026-10-24) and review (2026-10-25): the single form's "`created` evidence
missing" is read as "the step created no element of `T`" (D1); `--plan` lists a step when adopting a candidate empties
its missing evidence other than `record`, or, with no candidate, when `created` is its only declared evidence, and
deduces again after each simulated adoption (D1 re-ruled, review finding 2); the declared rules are the scalar
`memory.add` arguments other than `type` and `title`, literal or token-resolved, and the `{ type, path }` path, with
no `iterate_over` filter (D2); `--plan` lists the instance's recorded adoptions first, `recorded: true` (D3);
`--plan`'s `W_UNCOMMITTED_INPUTS` are success warnings (D5). Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend`.

**Revision (2026-10-26, `task-295-add-workflow-rekey-p4.21`) — §7.12, §10.** As the approver ruled at `task-295`'s
design gate (2026-10-24) and review (2026-10-26): the refusal order, with approver authority before the instance (D1);
`--from` and `--to` are two `[a-z][a-z0-9-]*` names joined by one `.` (D2); `--to` must be a step of the instance's
workflow or of a workflow it includes, directly or indirectly, with a new §10 row for the refusal (review ruling
C (a)); `remapped` counts the entries remapped, not the commits (D4); the no-op returns `remapped: 0` and `next` at
`HEAD` (D5), and holds only while no record of the instance still names `<from>`, else a new record is written (review
ruling B (a)). Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-10-26, `task-301-give-the-six-v0.1-plans-their-frontmatter-and-the-specification-phases-their-produces`)
— §1.4, §12.** As the approver ruled at `task-301`'s design gate (D1–D3): §1.4 records that the six pre-`dl-019`
plans now carry the `plan` frontmatter; §12 is re-measured — 86 warnings unchanged, 17 checkpoints (the eleven
specification phases declare `produces`, `bug-389`), workflow reads without `W_MEMORY_UNREADABLE`, and the
`vision-change` downcast consequence (D3). Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend`.

**Revision (2026-10-26, `task-303-bind-this-repository-s-manually-confirmed-prose-checks-as-manual-dl-186-q6`) —
§12 re-measured.** As the approver ruled at `task-303`'s design gate (D1 (a)): a check is bound `manual: true` only
when no program can decide its condition. §12 records 65 warnings over 44 check names (86 before), 17 prose checks
bound manual (21 occurrences), 17 checkpoints unchanged. Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-01, `task-332-resolve-a-short-element-reference-prefix-and-number-or-a-unique-prefix-of-the-full-id-in-the-memory-verbs`) — §3.4, §7.11 and §10.** `--element` of `workflow start` and `workflow adopt` takes a short
reference (`spec-008` §7); the plan binds, and the adoption record names, the element's full id, and an ambiguous
reference is a `CONFLICT` row (approver design gate 2026-11-01, D1 (b)). Edited in place without a supersede or a
state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-07, `task-354-remove-the-import-cycles-between-src-core-and-src-agent-and-the-surface-imports-bypassing-src-core`)
— the Context's location of `registerReadOnlyResources`.** `task-354` moved the function verbatim from `src/mcp/index.ts`
to `src/mcp/read-only-resources.ts` to break the `src/mcp/index.ts` ↔ `src/mcp/server.ts` import cycle (`bug-345`); the
barrel still re-exports it. The Context cited `src/mcp/index.ts:84-90`, it is now `src/mcp/read-only-resources.ts:28-34`
(`grep -n "^export function registerReadOnlyResources" src/mcp/read-only-resources.ts` → 28; `dl-075` offset class). No
rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-07, `task-345-open-an-instance-only-from-a-plan-workflow-start-marked-and-fix-the-element-less-start-context`)
— §1.3, §2, §3.1–§3.3, §3.5, §4.8, §4.9, §7, §7.1, §7.3 and §10.** `dl-217` (a), ratified with a marker `workflow
start` writes and a rule that keeps the instances already open: `start`'s add commit carries `WingFoil-Start:
<workflow>` in its final trailer paragraph (§3.1); a plan is an open instance only when it is open, names a loaded
startable workflow and was opened by `start` — its start commit carries the marker, or carries none and no marked
start is among its ancestors (§3.2); an open plan naming an unloaded workflow is no instance and stays reported by
`W_INSTANCE_WORKFLOW_UNKNOWN`, so §4.8, §4.9, §7.3 and §10 drop the instance "whose workflow the registry does not
load". `bug-413` option (c), the approver's ruling at the `minor-v0.4` planning: `--element <type>:<id>` on a
workflow that declares no element sets the context, `--element none` clears it, and with neither the context is taken
only from an active instance whose workflow declares `element:` (§3.5, §7, §10). Edited in place without a supersede
or a state change (`dl-047`), pending the approver's `memory amend` at `task-345`'s design gate.

**Revision (2026-11-08, `task-345-open-an-instance-only-from-a-plan-workflow-start-marked-and-fix-the-element-less-start-context`,
design addendum) — §1.3, §2, §3.2 and §7.4: the pre-marker rule is transitory.** As the approver ruled at `task-345`'s
design gate (`D1` (a), made transitory): §3.2 declares the pre-marker rule transitory, with its removal condition (no
open unmarked instance in any WingFoil repository, checked by zero `W_INSTANCE_PRE_MARKER` in each) and its removal
by a follow-up element with a target release; `workflow status` reports every instance the rule keeps open with the
new warning `W_INSTANCE_PRE_MARKER` (§2), a console line under the instance and an entry in the payload's
`diagnostics`, last (§1.3, §7.4). §3.5, §7.1 and §10 state no part of the rule beyond what §3.2 now qualifies, and are
unchanged. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-07, `task-335-add-the-headless-work-run-the-launch-phase-key-headless-interactive-timeout-next-on-a-waiting-step`)
— §6.3, §8 and a Consequences citation.** A phase's `launch` (`spec-003` Layer 2, `dl-183` Q1 (a)) is reported on
each `Step` and `PhaseView` as declared, `null` when absent (§6.3), so that `agent execute` takes a run's launch kind
from the step it resolves (`spec-016` §3.2 step 7, `dl-183` Q4 (a)); the console renderings do not change. The
Consequences bullet on `docs/01_vision/X_cli-cmds.md` cited its lines `:163-170` and `:169`, which the file's version
1.7 had moved: it cites its section and rows instead (`bug-380`, `dl-075`). Edited in place without a supersede or a
state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-08, `task-346-fix-workflow-start-s-plan-leave-it-to-be-written-fill-workflow-and-phase-always-and-make-the-dead-test-fail`)
— §7.1, §8, §10, §11 and §13 (OQ-1).** `bug-390`: `start` writes only the plan's `add` and leaves the plan `draft`, to be written
by its author and submitted with `wingfoil memory submit <id>`, which the output names (§8 `StartResult.submit`, a
console line); the `submit` commit and §10's row for a failed second commit are gone, and §11 counts one commit. The
instance is open from the add (the start marker rides it, §3.1, and §3.2 admits a `draft` plan), and `end` keeps
refusing a `draft` plan (§7.2). `bug-491`: `workflow` and `phase` are written whatever the plan type's `id_pattern`
and `path` declare, a value the patterns hold no token for as a field, so `--set phase=` is accepted on any plan type;
the default `title` uses the `phase` the plan records. Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend` at `task-346`'s design gate.

**Revision (2026-11-09, `task-351-adopt-the-published-software-template-packs-into-wingfoil-by-hand-after-a-per-file-comparison-r8`)
— §5.1 and §12.** `end-of-life` adopts the `software@1.0.0` pack's phases (`end-of-life.yaml` 1.2): `announce` adds the
decision-log tagged `end-of-life` with no approval, and a new phase `approve` selects it `in-discussion`. §5.1's
example of a created-elements carrier (`end-of-life.announce`) becomes an example of a selection carrier
(`end-of-life.approve`), and §12's list of the approval phases carried by Memory names `end-of-life.approve`; the count
stays 15. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-08, `task-356-pin-codex-s-c-override-behaviour-record-codex-cli-session-ids-and-resolve-an-unscoped-step-key`)
— §4.9, §7.9, §7.10, §7.11 and §10: an unscoped step key.** A `--step` key without a scope that equals no frontier
key names the frontier steps of its workflow and phase: one resolves to it, several are a new `CONFLICT` row of §10
listing their keys, none keeps the out-of-frontier refusal with `details.frontier` (`bug-468`, the half of `bug-340`'s
Expected Behavior that release-planning ruling R8 of `patch-v0.3.2` deferred). `bug-340` cited §4.9 and §7.10 for the
rule, which neither stated. A scoped key, and every key outside `--step`, stays exact. Edited in place without a
supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-11, `task-333-refuse-approver-gated-verbs-in-an-agent-context-and-mutating-verbs-for-non-members-l0-spec-018`)
— §10 gains the `E_AGENT_CONTEXT` rows and the membership refusal.** `spec-018` Consequences asks for an
`E_AGENT_CONTEXT` row beside each authority row of §10 (`finalize` on an `approval:` phase, `--plan --apply`,
`rekey`); `dl-220` Q2 (b) adds the membership refusal of `spec-006` §7 to every workflow command that writes, cited
on the row of the other pre-flight refusals. The §7.9 sentences `spec-018` also asks for (the agent refusal on an
`approval:` phase, the agent trailers on a phase without one) land with the attribution half, `task-334`. No other row
changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-12, `task-334-write-the-agent-attribution-trailers-from-the-mutating-verbs-and-restate-agents.md-5.1-for-l0-spec-018-2`)
— §7.9 and §7.10: the agent refusal and the agent trailers.** `spec-018` Consequences asks §7.9 to state that on a
phase that declares `approval:` the authority check refuses an agent context first, and that on a phase without one
the record carries the agent trailers (§2.1); it also says where the gated resolution sits for `finalize`, only once
the phase is known (`task-333` design D11). §7.9's and §7.10's sentences that kept `WingFoil-Version:` as the last
line of the trailer paragraph now let the two agent trailers follow it (`spec-018` §2.2). No row of §10 changes.
Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-18, `task-376-make-workflow-next-and-workflow-show-offer-complete-honest-commands`) — §2, §6.1, §7.5,
§7.6 and §8: the commands `workflow next` and `workflow show` offer.** `bug-486`: the evidence's `manualOnly` marks a
finalizable step no checkable evidence stands behind; `finalizable` stays a boolean. `bug-439`: a `memory.add` already
made reports `done` and offers no command, and `pendingCreated` names what its element lacks. `bug-490`: the offered
`memory add` carries the action's arguments and the pattern tokens it needs, and an argument it cannot take is the new
`workflow list` warning `W_ACTION_ARGUMENT_NOT_PASSED`. `bug-479`: `workflow show` prints a built-in binding as a whole
command with placeholders. `bug-518`: a verb's command names only targets with an edge for it, the others are in
`notOffered`, and several targets give one command each, because `spec-008` §1 keeps one id per call. Step keys do not
change; every field added to the payload is additive, and `argv` no longer holds several ids. Edited in place without a
supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-376`'s design gate.

**Revision (2026-11-18, `task-376-make-workflow-next-and-workflow-show-offer-complete-honest-commands`, design addendum)
— §2, §6.1 and §7.6: a reserved token and a declared literal.** Found at green. A `memory.add` argument naming a token
`memory add --set` reserves (`slug`, for one) or a numeric token `memory add` generates (`nnn`, for one) cannot be passed,
yet §2 excluded every token of the patterns from `W_ACTION_ARGUMENT_NOT_PASSED`: §6.1 now leaves such an argument out of the
offered command, §2 reports each kind with a message of its own, and the placeholders §6.1 prints for a token not given
follow the same rule. §6.1's "every operand a
placeholder" and §7.6's `<<field>>` did not settle `workflow show` on a declared literal: it prints a placeholder for an
operand that depends on an instance or that only the user can give, and keeps a literal as declared. Edited in place without
a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-18, `task-376-make-workflow-next-and-workflow-show-offer-complete-honest-commands`, review) — §6.1: an
element already deprecated.** Found at review. `resolveTransitionTarget` answers `deprecated` from `deprecated`, so §6.1
read literally kept a command that `memory deprecate` refuses with `document already deprecated`. §6.1 now names the
`deprecate` edge: every state but `deprecated`; a `superseded` element keeps its command. §6.1 also said the console
quotes what a shell would split: it quotes what a shell would misread, and a declared value spelled like a placeholder
is a value, so it is quoted. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-11-20, `task-373-report-the-deduction-readers-diagnostics-as-stderr-warning-lines-dl-176`)
— §3.2, §7.3, §7.4 and §8: the deduction readers' diagnostics are stderr warnings.** `dl-176` (a) (`ready`): stdout
carries only the answer, so `next` and `status` write each entry of the payload's `diagnostics` on stderr as one success
warning (`spec-008` §6), `<code> (<file>): <message>`, the form `agent list` already prints (`spec-016` §5), and their
console text drops the `<n> diagnostic(s): --format json lists them` line. `W_INSTANCE_PRE_MARKER` follows the rule:
§3.2 no longer prints it as a stdout line under its instance, nor says that stderr carries nothing; this reverses the
stdout half of the approver's ruling at `task-345`'s design gate, `D1` (a), by the approver's ruling `D4` at
`task-373`'s design gate, and keeps its other half, the rule's transitory nature. Its code, message and place in the
payload are unchanged. No payload field, diagnostic code, message or exit code changes. Edited in
place without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-373`'s design
gate.

**Revision (2026-11-21, `task-365-ship-wingfoil-verify-with-the-generic-authority-and-state-checks-spec-020`)
— §7.9, §7.11, §7.12: the records' `Approver:` line is judged by `wingfoil verify`.** `spec-020` (`approved`, §4.10,
"Amendments owed") ships the check `workflow-record-authority`, which holds the `Approver:` line of a `workflow:
finalize|adopt|rekey` record to an approval's grammar and authority (`bug-444`). §7.9, §7.11 and §7.12 each say so
where they describe the record's body. No record, trailer, refusal or deduction rule changes. Edited in place without
a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-23, `task-374-read-a-workflow-run-closed-runs-an-instance-s-phase-tree-what-a-start-would-deduce-bug-485-bug-487-w1-r12`)
— §5.1, §5.3, §7, §7.4, §7.6, §8 and §9: the ungated elements and an instance plan's id.** `bug-487`, reproduced at the
task's design on a scratch project: every pending approval is a frontier step, and §5.1 now says so and says why an
iterating phase offers the approvals of several candidates at once (`bug-483` owns their order); an ungated element
whose field names an element scoping an open instance's frontier is **held** (`heldBy`) and is no longer reported as
carried by no open workflow. `bug-341`: `status` counts the ungated elements per type (`ungatedByType`) and prints that
summary by default, one line per element under the new console flag `--full`; the payload, and so the
`wingfoil://workflows/-/status` Resource, carries both. `bug-359`: `show` takes any instance plan's id and says which
workflow it is an instance of (`instance`). Every payload field added is additive; no exit code, diagnostic code or
deduction rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend` at `task-374`'s design gate.

**Revision (2026-11-23, `task-374-read-a-workflow-run-closed-runs-an-instance-s-phase-tree-what-a-start-would-deduce-bug-485-bug-487-w1-r12`,
the run reader) — §7, §7.13, §8, §9, §10 and §11: `workflow tree`.** `bug-485`: one read answers the three questions
no command answered — a closed run, deduced at its end commit's first parent; an open instance's nested tree, per
included workflow and iteration entry, each evaluated phase with its evidence; and, under `--preview`, what `workflow
start` would deduce, with the adoptions its frontier needs, committing nothing. `workflowTree` is a read
(`mutates: false`) that the production MCP server does not serve until `dl-040`. Its refusals are two new `NOT_FOUND`
rows and the `workflow is not open` row's hint; no deduction rule changes. `workflow tree` is implemented by
the task split from `task-374` at its design gate (D1 (a)).
 Edited in place without a supersede or a
state change (`dl-047`), pending the approver's `memory amend` at `task-374`'s design gate.

**Revision (2026-11-23, `task-374-read-a-workflow-run-closed-runs-an-instance-s-phase-tree-what-a-start-would-deduce-bug-485-bug-487-w1-r12`,
design gate) — §9: the Tools the production server serves.** §9 said "the production server serves no Tool today",
wrong since `task-367` registered the Memory Tools on it (`registerCoreTools`, `src/mcp/tools.ts`); it now names them
and says no workflow Tool is served yet (W0-R10, a same-class instance in a section this task amends). No Tool,
Resource or rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend` at `task-374`'s design gate.

**Revision (2026-11-24, `task-374-read-a-workflow-run-closed-runs-an-instance-s-phase-tree-what-a-start-would-deduce-bug-485-bug-487-w1-r12`,
review) — §5.1 and §7.4: an element that scopes a frontier step itself, and the ungated elements with no approver.**
F2: a gated element that is itself the scope of a frontier step of an open instance — a run's own iteration element,
sitting at its gate on a step that approves nothing — is held by that instance whatever its fields, so it is never
reported as carried by no open workflow; `heldBy` keeps its shape and records the first holder in §5.1's order, which
is the element itself unless an earlier holder in that order holds it by a field (for example, a nested iteration
element whose own field names its parent is held by that ancestor), and §7.4's held line is unchanged. F1: §7.4 states the console form of the ungated elements when no member holds the `approver`
role, §5.1's routing error in place of the members, as the code already prints it. No payload key, exit code,
diagnostic code or other deduction rule changes. Edited in place without a supersede or a state change (`dl-047`),
pending the approver's `memory amend`.

**Revision (2026-11-26, `task-383-read-a-workflow-run-with-workflow-tree-a-closed-run-an-open-instance-s-phase-tree-and-what-a-start-would-deduce-bug-485`,
design) — §7.13: the commit of a `state` evidence, and a preview's start.** The node's `state` commit was "the commit
that put it in its status (§4.8)", which §4.8 determines only for an element a re-entry names; for any other element it
is now the newest commit of the run's walk whose subject's bracket leaves the element in that status, read from the
walk the deduction already reads, so no git read is added (REQ-PERF-03), and `null` when no such subject names it. A
preview has no start commit: the run's `startCommit` is `null` and its instance's `startCommit` the empty string, and the
git identity whose check a preview skips includes its membership in `team.members`. No payload key, exit code,
diagnostic code or deduction rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend` at `task-383`'s design gate.

**Revision (2026-11-26, `task-368-register-the-dna-directive-workflow-and-agent-tools-and-hold-req-sys-05-s-bijection-the-mcp-packaging-note-w1-r14`)
— the workflow Tools are served.** The paragraph after the two shipped Resources said that the production server
serves the Memory Tools and no workflow Tool yet; it now says that it serves one Tool per mutating operation of
`CORE_MODULES`, the seven workflow Tools included (`spec-014` §3, `spec-004` §4.1). No command, payload, diagnostic or
deduction rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-11-26, `task-383-read-a-workflow-run-with-workflow-tree-a-closed-run-an-open-instance-s-phase-tree-and-what-a-start-would-deduce-bug-485`,
review) — §7.13 and §8: what a preview skips, and the `tree` console.** §7.13: a preview skips the write side as a
whole — the write guard and `memory add`'s checks of the plan type (its `id_pattern` and template), which `start` meets
only when it writes — besides the git identity. §8: the `tree` console prints a complete include on one line, as a
complete iteration entry, and ends the head line of an abandoned instance with `, abandoned`, as `workflow status`
flags it. No payload key, exit code, diagnostic code or deduction rule changes. Edited in place without a supersede or
a state change (`dl-047`), pending the approver's `memory amend` at `task-383`'s review.

**Revision (2026-11-28, `task-371-print-listings-one-line-per-record-by-default-with-full-and-add-directive-show-dl-215`)
— §1.4's `W_MEMORY_UNREADABLE` and §7.5's `list` entry.** `bug-264`: every left-out document was reported as
`unreadable frontmatter in <file>: <reason>`, including a readable one refused for its newer format, a symbolic link
and a document the execution context cannot name or delimit. §1.4 now defines the code as a Memory document a scan
left out, keeps the lead for a frontmatter that does not parse, and gives every other cause the lead
`left out <file>: <reason>`; the reasons, the code, the file and the diagnostic's shape are unchanged. §7.5: from
`minor-v0.4` `workflow list` prints the compact entry `spec-008` §12 fixes by default (`dl-215` (A)), and §8's
`ListResult` is its `--full` payload. Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend` at `task-371`'s design gate.

**Revision (2026-12-18, `task-390-complete-an-approval-phase-only-from-a-record-with-an-approver-line-and-read-an-instance-s-evidence-only-from-its-own-run`) —
§2, §4.3, §4.6, §4.8, §7.13: an approval phase's record needs an accepted `Approver:` line, an instance reads its own
documents, and a closed run follows its plan across moves (`bug-559`, `bug-488`, `bug-347`, `bug-555`).** §2 adds
`W_APPROVAL_RECORD_REFUSED`; §4.3's `produces` and `selection` rows read the instance's own documents, defined after the
table, a selection of a type no earlier phase adds still sweeping the repository (`dl-016` §1); §4.6's *Limit* names the
registry's refusal `E_PHASE_STATE_IN_COLLECTION`; §4.8's Records and Cost state the authority rule and its one batched
read; §7.13 follows a moved plan by its `id`. Edited in place without a supersede or a state change (`dl-047`), by the
approver's `memory amend` at `task-390`'s design gate.

**Revision (2026-12-20, `task-396-deduce-an-open-instance-against-the-configuration-it-started-under-and-write-us-6-e2-s-scenario`)
— an open instance keeps the workflows it started with (`bug-388`).** §1.1 names the one input read at an older
commit; §1.3 and §2 add `W_INSTANCE_CONFIGURATION_UNREADABLE`, and §2's `W_INSTANCE_WORKFLOW_UNKNOWN` and
`W_PROVENANCE_ORPHAN` rows and §3.2 read the instance's configuration; §4.8 defines *The instance's configuration*
and its *Cost*; §7.4 and §8 report `configuration`; §7.12 judges `--from` and `--to` at `HEAD` and adds `--move`, with
its two rows in §10. Edited in place without a supersede or a state change (`dl-047`), by the approver's
`memory amend` at `task-396`'s design gate.

**Revision (2026-12-20, `task-397-let-workflow-rekey-follow-a-renamed-workflow-and-workflow-adopt-plan-show-every-candidate`)
— `rekey` follows a renamed workflow (`bug-424`); `adopt --plan` lists every step that lacks its creation
(`bug-426`).** §3.1, §3.2 and §2's `W_INSTANCE_WORKFLOW_UNKNOWN` row read an instance's workflow after its rekeys,
and the plan such a row reports is selected by rekey's workflow form; §4.8's rekey item maps a workflow name; §7.11
lists every step whose phase adds a type it created none of, with `missing`; §7.12 adds the workflow form, its
refusals and its no-op, with its rows in §10; §7.13 and §8 carry `missing`. Edited in place without a supersede or a
state change (`dl-047`), by the approver's `memory amend` at `task-397`'s design gate.

**Revision (2026-12-20, `task-400-read-configuration-once-and-through-the-loaders-and-raise-every-version-spelling`)
— reading and raising configuration files (`bug-454`, `bug-425`, `bug-297`, `bug-605`).** §4.8's *Cost* lists the
tree once and reads the configuration files in one batch; §10 refuses a `workflows.yaml` that cannot be read or
whose `version:` cannot be raised. Edited in place without a supersede or a state change (`dl-047`), by the
approver's `memory amend` at `task-400`'s design gate.

**Revision (2026-12-20, `task-407`)
— the loader's and the bindings' misuse reported (`bug-293`, `bug-305`, `bug-441`, `bug-421`, `bug-436`,
`bug-482`).** §2: the reads answer when the only `spec-003` error is `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE`,
and the writes refuse; §10's row of a `spec-003` error points at that exception. No `format` bump. Edited in place
without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-407`'s design gate.

**Revision (2026-12-20, `task-410-word-workflow-start-and-workflow-next-s-offers-exactly-the-plan-s-state-an-empty-tags-quoted-tabs-and-newlines-a-run-binding-s-first-argument`)
— §6.1 and §7.1: an empty `tags`, a command's first word and the `started` line (`bug-582`, `bug-584`,
`bug-580`).** The payload changes in one point: the `argv` of a `memory add` whose action declares an empty `tags` no
longer holds `--tags <tags>`. Edited in place without a supersede or a state change (`dl-047`), by the approver's
`memory amend` at `task-410`'s design gate.

**Revision (2026-12-20, `task-413-make-spec-017-match-the-engine-two-type-actions-typed-set-state-evidence-12-s-figures-under-a-parity-test-line-number-citations-adr-dl-retirement-at-end-of-life-the-readers-list`)
— §4.1, §4.3, §5.1, §7.5, §7.6, §12 and the line citations.**
§4.1 states that an action naming several selected types is not expanded (`bug-294`); §4.3 says which evidence can
be false before a phase runs (`bug-295`); §5.1 lists `release-publishing.merge-forward`; §7.5 and §7.6 state `list`'s
and `show`'s stderr (`bug-589`); §12 drops its figures for the conformance test that pins them, names the four records
of `dev-loop` (`bug-315`) and states how ADRs, tech-specs and decision-logs are retired (`dl-161`). The body cites
symbols, keys and headings instead of line numbers (`bug-517`, `bug-542`, `dl-075`). Edited in place without a
supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-413`'s design gate.

**Revision (2026-12-20, `task-416`)
— §6.1, §7.2, §10 and §11: a check's step placeholders and the Retrospective entry at `end` (`bug-296`,
`bug-532`).** §6.1 fills `{step.instance}` and `{step.key}` in a check's `run`; §7.2 refuses to end a plan with no
`### Retrospective` entry when the plan or its type's template has that heading, with its row in §10; §11 adds the
plan type's template to `end`'s gating reads. Edited in place without a supersede or a state change (`dl-047`), by
the approver's `memory amend` at `task-416`'s design gate.

**Revision (2026-12-26, `task-402`) —
§3.2, §7.4, §7.8, §7.13, §8 and §10: parked runs (`dl-224`).** No evidence or completion rule changes.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-402`'s
design gate.

**Revision (2026-12-26, `task-406`) —
`retrospective.approve` selects a `retrospective` (`dl-196`, `spec-021`).** The rule and the evidence are unchanged.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-406`'s
design gate.

**Revision (2026-12-30, `task-412`) —
§1.1, §4.3, §4.4, §4.7, §4.8, §7.6, §8 and §12: scope-only entries, a selection that captures a verb and the start of an instance bound by
`element:` (`dl-160`, `bug-349`, `bug-335`).** A workflow without `scope_only` whose phases are all determined from its
type's first state is deduced as before, and `show`'s payload changes only for a phase that declares the key. Edited in place without a supersede or a state change (`dl-047`), by the
approver's `memory amend` at `task-412`'s design gate.

**Revision (2026-12-30, `task-418`) —
§2, §6.2, §7.6 and §8: a step's role selected by a field of its element (`dl-229`).** `Step` gains `roleSelection`, `null` for
a plain string role, whose steps are otherwise as before; `show` changes only for a phase that declares a selection. Edited in place without a supersede or a
state change (`dl-047`), by the approver's `memory amend` at `task-418`'s design gate.

**Revision (2027-01-02, `task-408`, `task-411`) — §2, §5.1, §7.9 and §13 (OQ-5): `memory history` lists an instance's
phase records (`dl-219`), and a routed role may reject what the pending approval carries (`dl-221`).** No evidence or
completion rule changes. Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory
amend` at the tasks' design gates.

**Revision (2027-01-02, `task-417`) — §2, §4.3, §4.8 and §4.11: claims that name one step are one owner (`dl-204`
(b)), and a created element archived later is handled (`bug-570`).** Edited in place without a supersede or a state
change (`dl-047`), by the approver's `memory amend` at the task's design gate.
