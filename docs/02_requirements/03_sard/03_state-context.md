# SARD — Part 3: State & Context Management (NFR)

**ID prefix:** `REQ-STATE-*`
**Derivation:** how information, directives, and state persist and pass between components, per the BDD suite.

---

## 3. Non-Functional Requirements — State & Context

### REQ-STATE-01 — Frontmatter-based lifecycle, validated per type

* **Description:** Each deliverable's state lives in its Memory frontmatter; every transition is validated against the
  element type's state machine.
* **Rationale:** State close to the deliverable; illegal lifecycle moves blocked.
* **Fit Criterion:** A transition not permitted by the type's `sequence`/`gates`/`waiting` state machine
  (`spec-001-memory-yaml-schema`) is rejected with `"illegal transition <from> -> <to> for type '<type>'"` and
  leaves the state unchanged. Per `dl-032-illegal-transition-message-contract` (option c) that string is the
  message; any explanatory text (e.g. "a `gates` state — its forward edge requires `approve`, not `submit`")
  rides as the issue's detail rather than replacing it. The exit code is **`1`**, per BDD P1.6 and
  REQ-INT-04 (an illegal transition is a logic error, not a usage/argument error); `spec-009` §3 has been
  rewritten to key exit codes on the nature of the failure rather than on the detecting pass.
  `<to>` is what the verb the user typed (`submit`, `approve`, `reject`, `park`, `resume`) reaches **from `<from>`**. A verb names
  no target of its own, and a call is illegal exactly when the verb has no edge from `<from>`, so on a refusal `<to>`
  is always `(none)` (`illegal transition approved -> (none) for type 'task'`, the string BDD P1.6 and P5.2.3 pin).
  It is never a target the verb reaches from some other state: the earlier rule (the verb's **canonical edge**,
  `dl-053-illegal-transition-target-for-verbless-edges` option 1) printed backward moves (`approve` on a `planned`
  bug → `planned -> triaged`) and skips (`triaged -> resolved`), misinforming exactly the user who has just made an
  illegal call (`bug-165`, `bug-127`). Why the verb has no edge — a gate needing `approve`, a `waiting` state whose
  edge only a Workflow action fires, the last state of `sequence`, a state with no `returns` edge for `park` — is the issue's detail, shown under the message.
  Ratified by `dl-154-an-illegal-transition-prints-none-as-its-target-replacing-dl-053-s-canonical-edge` (2026-10-06, option A), which replaces `dl-053`; implemented by
  `task-181-name-attempted-move-not-verb-canonical-edge-illegal`. A pure function of `(machine, from, verb)`, per
  REQ-SYS-07.
* **Traceability:** Feature P1.6 (US-3-09, BDD `p1-memory/P1.6-memory-submit.feature`); Feature P4.11 (US-4-08,
  BDD `p4-workflow/P4.11-deliverables.feature`); Feature P4.13 (US-1-02, BDD `p4-workflow/P4.13-state-deduction.feature`).

### REQ-STATE-02 — State recomputability (no index)

* **Description:** Project/workflow state is recomputable from Memory files and the commit history reachable from the
  commit, at a given commit (`spec-017` §4.8); no `.wingfoil/state/` index is read or written.
* **Rationale:** Single source of truth (see REQ-SYS-03).
* **Fit Criterion:** Recomputing state from files for a fixed commit equals any previously cached state; no
  `.wingfoil/state/` artifact is required for correctness.
* **Traceability:** Feature P4.13 (US-1-02, BDD `p4-workflow/P4.13-state-deduction.feature`).

### REQ-STATE-03 — Active workflow context with multiple open mains

* **Description:** `workflow start` sets the active context; multiple main workflows may be open; commands target the
  last started unless a positional `<ref>` (a workflow name or an open instance id) is given; `end` clears or restores
  context.
* **Rationale:** Real teams interleave workflows (e.g., a bug report during a release cycle).
* **Fit Criterion:** With two mains open, a command without `<ref>` targets the last started; `workflow end X`
  closes X and restores the previously active workflow (P4.2/P4.3 scenarios pass).
* **Traceability:** Feature P4.2 (US-0A-16, BDD `p4-workflow/P4.2-workflow-start.feature`); Feature P4.3 (US-0A-17,
  BDD `p4-workflow/P4.3-workflow-end.feature`).

### REQ-STATE-04 — Atomic step execution

* **Description:** A workflow step's actions execute atomically: on failure, no partial side effects remain.
* **Rationale:** Prevent half-applied git/state operations.
* **Fit Criterion:** When an action fails (e.g., `git.merge` conflict), the working tree is left clean and the step is
  marked `failed`; a multi-action step stops at the first failing action.
* **Traceability:** Feature P4.10 (US-0A-20, BDD `p4-workflow/P4.10-workflow-steps.feature`).

### REQ-STATE-05 — Role- and task-scoped context passing

* **Description:** The execution context passed to an agent contains only the directives for its role and the Memory
  relevant to its task, as distinct addressable sections.
* **Rationale:** Crisp, low-noise context; determinism.
* **Fit Criterion:** The assembled context object exposes separate `dna`, `memory`, `directives` sections; it contains
  100% of the role's assigned directives and 0 directives of other roles.
* **Traceability:** Feature P5.4.3 (US-1-04, BDD `p5-interaction/P5.4.3-context-preloading.feature`); Feature P5.4.4
  (US-1-05, BDD `p5-interaction/P5.4.4-execution-context.feature`); Feature P3.6 (US-3-06,
  BDD `p3-directives/P3.6-auto-load-by-role.feature`).

### REQ-STATE-06 — Archived content excluded from context

* **Description:** Documents in an archived state — `deprecated` on any type, and `superseded` on `adr`/`tech-spec` —
  remain in the repo but are excluded from agent context and default searches.
* **Rationale:** Distinguish active from archived decisions.
* **Fit Criterion:** A `deprecated` or `superseded` document never appears in an assembled agent context nor in default
  `memory search` results, while remaining present on disk and in git history.
* **Traceability:** Feature P1.9 (US-5-04, BDD `p1-memory/P1.9-memory-deprecate.feature`); Feature P5.3.3 (US-1-10,
  BDD `p5-interaction/P5.3.3-relevance-filtering.feature`). Archived set ratified by
  `dl-028-archived-states-excluded-from-context`.

### REQ-STATE-07 — Iteration state for include() composition

* **Description:** An `include()` with `iterate_over: <type>` and optional `where` filters runs the sub once per
  matching element. `iterate_over` may also name a collection declared in versioned configuration — `dna:<path>` in
  `dna.yaml` or `bindings:<name>` in `workflows/bindings.yaml` — and then runs the sub once per matching collection
  entry, in the collection's declared order.
* **Rationale:** Drive per-element sub-workflows (e.g., TDD loop per backlog task).
* **Fit Criterion:** Given N elements or collection entries matching the `where` filter, the included sub executes
  exactly N times; given 0 matches (no candidate eligible, entered or already complete), it executes 0 times and the
  phase completes with a "no elements matched" note. Over a Memory type, N counts the **eligible plus entered**
  candidates (`spec-017-workflow-commands-and-state-deduction` §4.6): an element matching the whole filter on which
  no phase of the sub is complete yet, and an element matching the filter's non-`status` keys on which the sub has
  started and is not complete. The second kind keeps an element counted after the sub moves it out of the filter's
  `status` (a task leaves `backlog` when its `dev-loop` starts).
  Over a collection, every matching entry the sub is not complete for is counted.
* **Traceability:** Feature P4.16 (US-6-04, BDD `p4-workflow/P4.16-include-composition.feature`);
  `dl-104-phase-scope-evidence-and-entry-points` D2 (b) and Action 1 (collection entries);
  `spec-017-workflow-commands-and-state-deduction` §4.6 (eligible and entered candidates).

### REQ-STATE-08 — Default state-machine fallback

* **Description:** A Memory type that does not declare its own `states` uses the default machine: the top-level
  `defaults.states` block of `memory.yaml` when the file declares one, otherwise a built-in machine of the same value,
  `sequence: [draft, pending, approved]` with `gates: { pending: { reject: draft } }`. So `submit` moves
  `draft → pending`, `approve` moves `pending → approved`, `reject` sends `pending` back to `draft`, and `deprecate`
  reaches `deprecated` from any state. There is no `rejected` status: the rejection reason lives in the reject
  commit's `Reason:` block (P1.7). The encoding is `spec-001-memory-yaml-schema`'s, which retired the earlier
  `draft → pending → approved/rejected → deprecated` machine.
* **Rationale:** Reduce config friction for simple types.
* **Fit Criterion:** A type defined without a `states` block accepts exactly the default transitions and rejects any
  transition outside them.
* **Traceability:** Feature P1.13 (US-0A-04, BDD `p1-memory/P1.13-memory-element-schema.feature`);
  `spec-001-memory-yaml-schema` (the encoding, and the retired `rejected` status).

### REQ-STATE-09 — Context assembly determinism

* **Description:** Context assembly is deterministic for unchanged inputs: the same `(task, role, project-commit)` tuple
  always produces the same assembled context, independent of incidental on-disk ordering.
* **Rationale:** Supports REQ-SYS-07 (North Star); this requirement scopes the determinism guarantee specifically to the
  context-assembly path.
* **Fit Criterion:** Assembling the execution context twice for the same `(task, role, project-commit)` tuple yields
  byte-for-byte identical output across ≥ 2 runs; shuffling the on-disk order of unrelated Memory files does not change
  the assembled output. (Path-scoped specialization of REQ-SYS-07.)
* **Traceability:** Feature P5.4.4 (US-1-05, BDD `p5-interaction/P5.4.4-execution-context.feature`).

### REQ-STATE-10 — Process conformance computed from git and the configuration

* **Description:** Every development run's **process conformance** — component **P** of the composite Determinism
  Index (`dl-131-determinism-index-scope`, Decision 3) — is computed from the git history and the WingFoil
  configuration alone, with no input from the agent that ran the process and no state stored outside git.
* **Rationale:** P is the Index component WingFoil answers for together with the agent: WingFoil declares the process,
  the agent follows it, and every deviation is visible in git (`REQ-SEC-02`, `REQ-STATE-01`). Computing P from those
  two sources only keeps the measure reproducible and lets it run on every run, not only on releases. Input (I) is
  covered by `REQ-SYS-07` and `REQ-STATE-09`; Outcome equivalence (O) is measured by the release-health metric D01
  (`dl-089-release-health-analyses-before-retrospective`) and is not a requirement, since it depends on the customer's
  agent and model.
* **Fit Criterion:** For a range of commits and the configuration at its head, the computation reports, for each of the
  checks below, the number of items checked and the number that fail, and names every failing item:
  1. every `wf(...)` commit's subject and body are well-formed per the commit grammar (a declared verb; the
     `[from → to]` bracket, `Approver:` line and non-blank `Reason:` block wherever the verb requires them);
  2. every status change in the range is a legal transition of its type's state machine (`REQ-STATE-01`);
  3. every phase recorded as complete has each of its `produces:` artifacts present at the head;
  4. the traceability chain feature → US → BDD → REQ → task has no broken link for the elements touched in the range;
  5. each phase was run by an actor of its declared role, and by distinct actors where the workflow requires it
     (`dl-134-dev-loop-separation-of-duties`);
  6. between two runs from the same base: the sequence of checkpoint and flow commits (`wf(...)` subjects with ids
     normalized) is reported side by side, with the count of positions where they differ.

  Running the computation twice on the same commit range and configuration yields byte-identical reports
  (determinism of the measure itself), and a range containing one injected defect of each kind 1–5 reports exactly
  that defect for each.
* **Traceability:** `dl-131-determinism-index-scope` Decision 3 (component P) and Action 7; the P measures join the
  release-health catalogue (`dl-089-release-health-analyses-before-retrospective`, catalogue v2). Features P1.2, P1.7,
  P1.10 (audit trail, approval record, history), P1.13 and P4.13 (per-type state machines, deduced state), P4.1 (phase
  `produces:`). User story US-6-12 (`01_user_story_map/07_workflow-config.md`); BDD
  `p1-memory/P1.2-versioning-audit-trail.feature`, the scenarios tagged REQ-STATE-10 (task-222); the measure itself is
  the release-health measure script (`task-231`), P01–P07 of `docs/08_health/metrics.yaml`.

### REQ-STATE-11 — Element provenance recorded, never inferred

* **Description:** An element whose add commit carries no workflow linkage counts as created by a workflow step only
  through an explicit provenance record (`adopt`), and a record names a step key that a later `rekey` may remap; a
  provenance record changes neither the element nor history, and is evidence of creation only.
* **Rationale:** The deduction (`REQ-STATE-02`) can then follow a project whose history predates the engine, or whose
  workflows were renamed, without guessing which element a step created: guessing would bind the wrong element when two
  qualify, and would make a second iteration (a second release-line) read as done from the first one's element
  (`dl-187` D1). An explicit record keeps who adopted what, when and why auditable, like every other WingFoil write.
* **Fit Criterion:** On a fixture with N elements added without linkage, `workflow adopt --plan` proposes exactly the
  steps whose declared rules match one candidate, writes 0 commits, and returns a byte-identical output when run twice
  on the same commit; `--apply` writes exactly one commit per proposed step, each touching no file; re-running
  `--apply` writes 0 commits; after an adoption every adopted element's file is byte-identical to before; an element
  already owned, of another type than the step adds, or one of several candidates with none named, is refused with
  exit `1` and 0 commits; a step held at a gate stays held after its element is adopted (adoption is never `record` or
  `state` evidence).
* **Traceability:** Feature P4.21 (US-0B-07, US-6-13, US-6-E3; BDD `p4-workflow/P4.21-element-provenance.feature`);
  extends P4.13 (state deduction) and, from v0.4, P1.10 (`memory history` shows provenance records; approver ruling 2026-10-21). Decision `dl-187`; change
  `cp-002`. Related: `REQ-STATE-01` (a provenance record is not a transition), `REQ-SEC-03` (the bulk operations need the
  approver), `REQ-PERF-03` (one record per adopted element in the instance's walk), `REQ-SYS-07` (determinism).
