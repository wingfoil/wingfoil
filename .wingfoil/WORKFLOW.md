# WingFoil — Workflow Reference

This document describes the complete workflow configuration for the WingFoil project as defined in
`.wingfoil/` (this directory). The single startable lifecycle is `sw-life-cycle`; four independent
**ingest mains** can be started on demand at any time, and so can **`vision-change`**, which changes the
vision after inception through a `change-proposal` (`dl-132`).

---

## Software Life Cycle — `sw-life-cycle`

The end-to-end lifecycle from product discovery to end-of-life. Inception, specification, init,
and sunset run once; `release-line-cycle` iterates once per major version (v1, v2, ...) and
contains its own `initial-design` + `delivery` sub-phases — reusable as-is when a new major
version starts, without re-running `wingfoil-init`.

```mermaid
flowchart TD
    I["**inception**\n`lean-inception`\nProduct discovery — Vision Package"]
    S["**specification**\n`specification-downcast`\nUSM → BDD → SARD → Backlog"]
    INIT["**init**\n`wingfoil-init`\nConfig pillars only"]
    SFR["**seed-first-release-line**\nmemory.add(release-line, v1)\ninline phase, no include"]
    RLC["**release-line-cycle**\niterate_over: release-line\napprove → initial-design → delivery → align-agent-docs → plan-next-release-line"]
    SU["**sunset**\n`end-of-life`\nDeprecate + archive"]

    I --> S --> INIT --> SFR --> RLC --> SU
```

---

## Phase 1 — Inception: `lean-inception`

Five sessions transform the Product Brief into the Vision Package.
Input: `docs/01_vision/01_product-brief.md`.

```mermaid
flowchart TD
    PB["Product Brief"]

    S1["**Session 1** · `vision` *(facilitator)*\nProduct Vision · Is/Is Not"]
    S2["**Session 2** · `personas` *(facilitator)*\nPersonas"]
    S3["**Session 3** · `journeys` *(facilitator)*\nUser Journeys"]
    S4["**Session 4** · `features` *(architect)*\nFeature Brainstorm + Review"]
    S5["**Session 5** · `sequencer` *(product-owner)*\nSequencer + MVP Canvas"]

    VP["Vision Package\n`docs/01_vision/`"]

    PB --> S1 --> S2 --> S3 --> S4 --> S5 --> VP
```

**Outputs:** `product-vision.md`, `is-isnot.md`, `personas.md`, `journeys.md`, `features.md`,
`sequencer.md`, `mvp-canvas.md`.

---

## Phase 2 — Specification: `specification-downcast`

Four modules in strict sequence. Each module ends with a Stop-Check gate before the next begins.
Input: the full Vision Package from Phase 1.

```mermaid
flowchart TD
    VP["Vision Package\n`docs/01_vision/`"]

    M1["**Module 1** *(product-owner)*\n`user-story-mapping`\nbackbone → vertical-explosion → mvp-cut"]
    SC1{{"Stop-Check\n100% MVP Canvas features covered (manual until a command)\nedge-case stories present (manual on purpose)"}}

    M2["**Module 2** *(qa)*\n`specification-by-examples`\nisolate-mvp → write-scenarios (Gherkin)"]
    SC2{{"Stop-Check\nscenarios atomic + testable\nzero ambiguous adjectives/adverbs"}}

    M3["**Module 3** *(architect)*\n`volere-requirements`\nextract-requirements → apply-volere-shell → group-by-macro-area"]
    SC3{{"Stop-Check\nevery REQ has numeric/boolean Fit Criterion"}}

    M4["**Module 4** *(product-owner)*\n`backlog-export`\ngenerate-records → map-dependencies → validate (JSON)"]
    SC4{{"Stop-Check\nvalid JSON · no duplicate IDs · no circular deps"}}

    VP --> M1 --> SC1 --> M2 --> SC2 --> M3 --> SC3 --> M4 --> SC4
```

**Outputs:** `docs/02_requirements/01_user_story_map/`, `02_bdd/`, `03_sard/`,
`docs/03_backlog/04_backlog/`.

---

## Phase 3 — Init: `wingfoil-init`

Runs once, ever, between specification and the first release-line. Pure config/tooling bootstrap:
creates the four WingFoil configuration pillars. No Memory content at all — no release roadmap, no
ADRs/Decision Logs/tech-specs; those all moved to `release-line-cycle` (Phase 5) so they can run
again for v2, v3, ... without repeating this phase.

```mermaid
flowchart TD
    IN["Specification outputs\n`docs/01_vision/` · `docs/02_requirements/` · `docs/03_backlog/`"]

    P1["**init-config** *(tech-lead)*\ndna.yaml · memory.yaml\ndirectives/ · roles.yaml · workflows.yaml"]
    SC1{{"Stop-Check\nschema valid per pillar · no status: fields\n[SPEC] refs present · roles declared in DNA"}}

    IN --> P1 --> SC1
```

---

## Phase 4 — Seed First Release Line

Runs once, ever, right after init — an inline `sw-life-cycle` phase (no `include:`), since it just
seeds the single input `release-line-cycle` (Phase 5) needs to start.

```mermaid
flowchart TD
    P2["**seed-first-release-line** *(product-owner)*\nmemory.add(type: release-line, version: v1) → memory.submit\nrelease-line: draft → planning\n✔ P4.12: [title, version]\n`docs/04_memory/planning/{id}.md`"]
```

Every *subsequent* release-line (v2, v3, ...) is **self-seeded** instead — by `plan-next-release-line`
at the end of the previous release-line-cycle iteration (Phase 5 below). This is the only place in
the whole config where a workflow creates an element of the same type its own outer loop iterates
over; it fits the existing `iterate_over` + `where` semantics (always a live query against current
Memory state, REQ-SYS-03 — never a fixed snapshot), just not previously exercised this way.

---

## Phase 5 — Release Line: `release-line-cycle`

Iterated once per release-line (`iterate_over: release-line`, `where: status ∈ [planning, active]`).
Composes the release-line-scoped setup (`initial-design`) with the per-release delivery loop
(`delivery`), re-aligns the agent-facing docs (`align-agent-docs`, the `agent-docs` workflow user-docs
runs per release, dl-025), then closes the release-line and self-seeds the next one.

```mermaid
flowchart TD
    AP["**approve** *(tech-lead)*\nmemory.approve\nrelease-line: planning → active\n🔑 Approval gate — *approver*\n↩ REJECT → approve"]
    ID["**initial-design**\nseed-releases + optional ADRs/DLs/tech-specs\n(see Phase 5a below)"]
    DL["**delivery** *(iterate_over: release)*\nwhere: release-line={release-line.version}, status∈[draft,planning,in-development]\n— release-cycle per minor release (see Phase 6 below) —"]
    AA2["**align-agent-docs** → `agent-docs`\nthe same phase user-docs runs per release (dl-025)\n🔑 Approval gate — *approver*"]
    PN["**plan-next-release-line** *(product-owner)*\nelement.set_state(done); IF another major planned:\nmemory.add(release-line) → memory.submit (self-seed)\n✔ pre-check: all its releases are `released`\n`{ type: release-line, path: docs/04_memory/planning/{release-line.id}.md }`"]

    AP --> ID --> DL --> AA2 --> PN
```

### Phase 5a — Initial Design: `initial-design`

Runs once per release-line-cycle iteration — reusable as-is for v2, v3, ... Generates this
release-line's minor-release roadmap, then records the architecture/product decisions and
artefact specs already implied by it. `seed-releases` is required; the other three are optional.

```mermaid
flowchart TD
    IN2["`approve` output\nrelease-line: active"]

    P2b["**seed-releases** *(product-owner)*\nmemory.add(type: release, release-line: {release-line.version}, kind: minor) × N\nstatus: draft (no pending state)\n✔ P4.12: [title, kind, version, pillar, features, requirements, release-line]\n(kind exempt for minor-v0.1 … minor-v1.0)\n`{ type: release, path: docs/04_memory/planning/rl-{release-line.version}/{release.id}.md }`"]
    SC2b{{"Stop-Check\nN files · all draft\nfeatures list complete per release"}}

    P3["**seed-adrs** *(architect)* · **OPTIONAL**\nmemory.add(type: adr)\ndraft → pending → accepted\n✔ P4.12: [title, sard_ref]\n`{ type: adr, path: docs/04_memory/design/adrs/{adr.id}.md }`"]
    SC3{{"Stop-Check\nSARD ref present · Context/Decision/Consequences\nall ADRs status: accepted"}}

    P4["**seed-dls** *(architect)* · **OPTIONAL**\nmemory.add(type: decision-log)\ndraft → in-discussion → ready\n✔ P4.12: [title]\n`{ type: decision-log, path: docs/04_memory/design/dls/{decision-log.id}.md }`"]
    SC4{{"Stop-Check\nContext/Decision/Consequences\nall DLs status: approved"}}

    P5["**seed-specs** *(architect)* · **OPTIONAL**\nagent.execute: survey (this release-line) → memory.add(type: tech-spec)\ndraft → pending → approved\n✔ P4.12: [title, scope]\n`{ type: tech-spec, path: docs/04_memory/design/specs/{tech-spec.id}.md }`"]
    SC5{{"Stop-Check\nnot already covered by an approved spec\nall specs status: approved"}}

    IN2 --> P2b --> SC2b --> P3 --> SC3 --> P4 --> SC4 --> P5 --> SC5

    style P3 fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
    style SC3 fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
    style P4 fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
    style SC4 fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
    style P5 fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
    style SC5 fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
```

`seed-specs` is the release-line-wide sibling of `release-planning`'s `identify-specs` (Phase 6
below): same survey logic, but for artefacts spanning this whole release-line rather than one
release's task scope (e.g. `memory.yaml`'s own schema). `identify-specs` already dedupes against
"not yet covered by an approved spec", so nothing seeded here is re-created once a release's own
delivery starts.

---

## Phase 6 — Delivery: `release-cycle`

Iterated once per release (`iterate_over: release`, `where: release-line = {release-line.version},
status ∈ [draft, planning, in-development]` — scoped to the current release-line-cycle iteration).
Eight phases in sequence, each including one sub-workflow: `planning` (`release-planning`),
`implementation` (`wave`, once per entry of the release's `waves:`), `user-docs` (`user-docs`, dl-013/dl-025), `e2e-smoke` (`e2e-smoke`,
dl-023), `submit` (`release-submit`), `publishing` (`release-publishing`), `release-health`
(`release-health`, dl-089) and `retrospective` (`retrospective`). A patch runs every phase except
`retrospective` (dl-092); its release-health run reports D01 as not-comparable,
and its proposals are disposed of by the next minor's retrospective (dl-167).

```mermaid
flowchart TD
    RP["**planning** → `release-planning`\nadvance-pinned-build → collect-feedback → define-scope → triage-bugs → assign-bugs\n→ reconcile-governance → record-adrs (opt.) → identify-specs → build-backlog → commit-backlog\n✔ P4.12 per step (see sub-diagram below)\n🔑 Approval gates — *approver*\nrelease: draft → planning → in-development"]

    DL["**implementation** → `wave` *(iterate_over: element:waves)*\none wave per entry of the release's waves: (all listed waves open at once)\ntasks → wave-checks → re-sweep → re-plan\n(see sub-diagram below)"]

    UD["**user-docs** → `user-docs`\ncheck-implementation-complete → align-user-docs → align-agent-docs\n🔑 Approval gates — *approver*\n(see sub-diagram below)"]

    ES["**e2e-smoke** → `e2e-smoke`\nfresh-init → drive-cli → mcp-registration → gate\n🔑 Approval gate — *approver*\n(see sub-diagram below)"]

    RS["**submit** → `release-submit`\npre-release-checks → enter-releasing → approve-release\n✔ tests.no-identity: the suite with no git identity\nnpm run test:report → the candidate's test-results summary (dl-136)\n🔑 Approval gate — *approver*\nrelease: in-development → releasing\n↩ REJECT → pre-release-checks"]

    RP2["**publishing** → `release-publishing`\nrelease-commit → staging-rehearsal → tag → publish → mark-released → merge-forward\nrelease commit = the candidate · staging rehearsal on it · git tag · npm stage publish + approve\n🔑 Approval gate — *approver*\nrelease: releasing → released\n(see sub-diagram below)"]

    RT["**retrospective** → `retrospective`\nexplore → collect-feedback → additional-points → capture → approve\nexplore reads every Retrospective subsection first, lists its secondary sources (dl-115), the release-health report among them, and those of the patches released since the previous retrospective (dl-167)\ncollect-feedback (read-only, dl-163) reads every active repository service's feedback_inbox at its main, one row per note with a proposed outcome: `docs/09_retrospectives/rl-{release.release-line}/rel-{release.version}-feedback-triage.md`\n✔ pre additional-points: every proposal and every consumer note has one outcome (four; six for a consumer note, dl-163)\ncapture adds the `retro-{version}` element with memory.add(type: retrospective), whose template carries the disposition table (spec-021)\n✔ P4.12: frontmatter.required [title, version]\n🔑 Approval gates — *approver* (approve: retrospective.set_state(ready), retro in-discussion → ready)\nOUTPUT: `docs/04_memory/design/dls/retro-{release.version}.md`"]

    RH["**release-health** → `release-health`\nmeasure → compare → propose\ncatalogue `docs/08_health/metrics.yaml` · report `docs/08_health/release-health-{version}.md`\nnot a gate (dl-089 §5)"]

    RP --> DL --> UD --> ES --> RS --> RP2 --> RH --> RT
    RP2 -.->|re-cut candidate| ES
```

**Release candidate** (`dl-099` §1): the commit of the release's integration branch proposed for the
version tag, cut by `release-publishing`'s `release-commit`. The two checks are the `e2e-smoke` gate,
which packs and smokes the candidate with its build stamp bound (`e2e-smoke-passed`, `--candidate`: it
refuses only a pack input with uncommitted changes, `PACK_INPUTS` in `scripts/write-build-info.cjs`, and
packs from a removed `dist/`), and
`staging-rehearsal`. The release commit does not re-cut the candidate: `e2e-smoke` runs before it, so on
the first candidate the rehearsal's smoke (the same scenario of `scripts/e2e-smoke.cjs`, against the staged
tarball, with `--expect-commit`) stands as its e2e-smoke run. A commit that must ship and lands
after the checks ran **re-cuts** the candidate: the release re-enters `e2e-smoke` (and `submit`'s checks),
then `staging-rehearsal`. Only a candidate that passed both is tagged; a commit that only records evidence
(a gate report, a transcript, a Memory transition) does not re-cut, because `tag` tags the candidate the
rehearsal transcript names; `tag`'s pre-check `evidence-only-since-candidate` verifies that every path
changed between that candidate and the tip is an evidence path (the gate reports, the transcript, the
Memory and the plans, as its binding in `bindings.yaml` declares them), and names the paths that require a
re-cut otherwise.

### Wave — `wave`

The unit of `implementation` (`dl-100` §1 (a), `task-230`): `release-cycle` runs it once per entry of the
release's `waves:` field (`iterate_over: element:waves`, `spec-003` § "Collections"). The waves are ordered
keys, but the deduction runs every listed wave at once (`spec-017` §4.6), so a wave is opened by appending its
key at the previous wave's `re-plan`. Each wave runs its tasks' dev-loops, then its boundary: the wave-end
checks (a failure opens a bug in the same wave, `dl-133` §2), the re-sweep that schedules it, and the re-plan.
Everything is per `release` element (`dl-159`): the wave's tasks are the ones whose `release` is this release
and whose `wave:` is the wave's key. `waves:` (non-empty) and `backlog_committed` are fixed at
`commit-backlog`; a release with no `waves:` leaves `implementation` undecided. Only a wave's `re-plan` changes
them afterwards, recording the delta in the release's `## Scope changes`. The growth threshold (`memory.yaml`
`release.growth_threshold`, `dl-100` §3 (a)) stops `dev-loop` `start` once the release's tasks exceed
`backlog_committed` by more than 25 %, until a `re-plan` has run — in force from v0.4 (approver ruling
2026-10-12).

```mermaid
flowchart TD
    WT["**tasks** → `dev-loop` *(iterate_over: task)*\nwhere: status=backlog, release=release.version, wave={item}\n— design gate + TDD cycle per task, incl. bug-fix tasks —\nkeeps source bug in sync via bug.sync_state"]
    WS["**re-sweep** *(tech-lead)*\nselection: unscheduled bugs, decision-logs, ADRs (release empty)\nmemory.approve (open bug → triaged only) · element.set_release (this or a named later release)\nmemory.reject (a bug's legal close) · memory.deprecate\n🔑 Approval gate — *approver*"]
    WP["**re-plan** *(tech-lead)* · checkpoint\n## Scope changes · count vs backlog_committed (growth threshold)\nplanning plan revised · next wave appended to waves:\n🔑 Approval gate — *approver*"]
    WC["**wave-checks** *(qa)*\ne2e smoke (report per wave) · docs/examples · docs.parity · latency pass\na failure opens a bug (bug-ingest)\n`docs/07_gates/rl-{release.release-line}/rel-{release.version}-{item}-e2e-smoke.md`"]

    WT --> WC --> WS --> WP
```

### Dev Loop — `dev-loop`

Iterated once per task of a wave (`iterate_over: task`) — including fix tasks derived from bugs. A `design`
gate precedes the TDD red-green-refactor cycle; rejection at review sends the task back to `red`.
Every phase that changes the task's state also calls `bug.sync_state`: a no-op unless the task
carries a `bug:` field, in which case it recomputes the source bug's own state from the aggregate
progress of *all* its derived fix tasks (task and bug share the `in-progress`/`in-review` state
names by design, so no separate bug-fix workflow is needed). The reject path has its own sync, the
first action of `red`: `tester` writes it there, citing the reject commit's full sha (`dl-061` A.1,
`dl-248` D12); the approver's commit is the reject alone. That is the case by hand. Under the script runner, the
script runner writes the same sync before red's launch (`config/runner.yaml` `hand_records` `phases.red`, the
design gate of `task-428`, 2026-12-16, D3 (a)), without the agent pair (`git-conventions` §7).

While the script runner runs the line, `review` writes no bug sync (the same design gate, D2 (b)): the bugs stay
`in-progress` through review, a reject at review meets them `in-progress`, so no red sync is owed, and done's sync
starts from `in-progress` (`in-progress → in-review → resolved → closed`, `hand_records` `phases.done`). By hand,
`review` syncs the bugs to `in-review` as the diagram below shows.

A reviewer the script runner launched rejects without moving the task (`config/runner.yaml` `review.reject_route:
fallback`, the design gate of `task-429`, 2026-12-21, D2 (b)): the script runner submits the task to `in-review` and
opens a `review-reject-…` notice, the approver closes it with `gate.mjs --element <id> --reject`, which writes their
`memory reject`, and `review`'s `fallback:` takes the task back to `red`, whose sync cites that reject. `task`'s
`returns:` stays `{ in-progress: backlog }`.

Separation of duties (`dl-134`, v1.5; `dl-248` D6): `red` is `tester`'s, black-box, and `green` and `refactor` leave
the files `red`'s commit touched unchanged (`tests.unchanged(since: red)`, evaluated from v1.0).
`green` never shares an agent session with `red`, `refactor` may resume `green`'s, and `review`
shares none with the three; the reviewer loads the developer's and `tester`'s directives too.

A task works against the integration branch (`main`, or `release/X.Y` for a patch) of its release
(`dl-159`, `task-288`; `git-conventions` §1): `start` cuts `task/{task.id}` from it, `done` merges into
it with `--no-ff`, and the actions name it `integration_branch`, which `node
scripts/integration-branch.cjs --kind <kind> --version <version>` prints from the release's frontmatter.
A task resumed after a reject or a park merges its integration branch at the start of `red`, run by the
developer before `tester` writes a test, and again as `refactor`'s last action if it moved, so the checks
and the review measure the merged tree (`dl-035`; approver ruling 2026-10-09). `memory park` returns a started
task to the backlog: its branch is kept, its worktree removed, its bugs synced back to `planned`
(`dl-110`).

Every Memory and workflow record of the task's run is committed on the integration branch, never on
`task/{task.id}` (`dl-242`). Since `dev-loop` v2.7 (`task-384`, `git-conventions` §1), `start` moves the task to
`in-progress` and syncs its bugs there before it cuts the branch, `review` ends with the approver's
`memory approve`, whose reason names the full sha of the reviewed head, and `done` merges exactly that head,
then moves the task `approved → done` and syncs its bugs. The task branch carries the code, the tests and the
task's body, and never changes the task file's frontmatter.

The v0.3 gates (v1.6, `task-221`): `start` refuses a feature task while open fix tasks are more than
the share `memory.yaml` `task.stop_the_line` declares (`dl-133`); `design` reads each acceptance
criterion against the bound directives and the ratified specs (`dl-102` §4); `refactor` also runs
`typecheck.clean` (`dl-044`); `review` re-runs the summary's claims (`dl-097`), re-verifies a previous
reject's items first on a re-review (`dl-098`) and runs the document-parity suites (`docs.parity`,
`dl-116`); since v1.9 (`task-230`) `start` also waits while the release's tasks exceed `backlog_committed`
by more than `memory.yaml` `release.growth_threshold` allows, until a wave's `re-plan` (`dl-100` §3, from
v0.4); `done` checks that the task's `### Retrospective` subsection holds an entry, and that of each bug
it closes (`dl-115`; `scripts/check-retrospective.cjs`, since v2.5, `task-358`); since v2.5 `design` also reads the
decision-logs the task's `ref:` names, as it reads the `depends_on` tasks (`bug-320`). No check is evaluated before v1.0 (P4.12); until then the phase's role applies it.

```mermaid
flowchart TD
    ST["**start** *(developer)*\n✔ pre: stop-the-line clear (feature tasks only, dl-133)\n✔ pre: growth clear (release.growth_threshold, dl-100 §3; from v0.4)\non the integration branch: task: backlog → in-progress\n↳ bug.sync_state: source bug planned → in-progress\nthen git.create_branch(task: {task.id}) → branch task/{task.id}, cut from the integration branch"]
    DES["📐 **design** *(architect)* · safety net\nverify a tech-spec exists + is approved for every\nfile format/schema/constant/API the task implements\n✔ P4.12: [title, scope] (if scaffolded) + tech-spec: approved\n✔ each AC consistent with the directives and specs (dl-102)"]
    RED["🔴 **red** *(tester)* · fresh\n↳ bug.sync_state: source bug in-review → in-progress (after a reject; by hand tester's first action, under the script runner written before the launch, D3 (a))\ndeveloper merges the integration branch first (on a resume)\nwrite the tests black-box from the ACs\n✔ tests.exist + tests.failing"]
    GREEN["🟢 **green** *(developer)* · distinct from red\nmin code to pass\n✔ tests.passing + tests.unchanged(since: red)"]
    REF["🔵 **refactor** *(developer)* · may resume green\nclean code, keep tests green\nlast: merge the integration branch (if it moved)\n✔ tests.passing + coverage ≥ 80% + lint + typecheck + tests.unchanged(since: red)"]
    REV["📋 **review** *(reviewer)* · distinct from red, green, refactor\n✔ pre: BDD + claims re-run + previous reject re-verified + docs.parity\ntask: in-progress → in-review\n↳ bug.sync_state: source bug → in-review (once ALL its fix tasks are; by hand only: under the script runner none, the bugs stay in-progress, D2 (b))\n🔑 Approval gate — *approver*: memory approve on the integration branch, naming the reviewed head's full sha\ntask: in-review → approved"]
    DONE["✅ **done** *(developer)*\ngit merge of the approved head into the integration branch (main, or release/X.Y for a patch; --no-ff)\nthen task: approved → done, on the integration branch\n↳ bug.sync_state: source bug → resolved → closed (once ALL its fix tasks are done; under the script runner from in-progress, → in-review → resolved → closed, D2 (b))\nthen remove the worktree\n✔ ### Retrospective present (task, closed bugs), read after the merge"]

    ST --> DES --> RED --> GREEN --> REF --> REV
    REV -->|APPROVE| DONE
    REV -->|REJECT| RED
```

`design` is a fallback: most artefacts should already have an approved tech-spec from
`release-planning`'s `identify-specs` step; this gate only catches artefacts discovered while
implementing the task (detail not predictable at planning time).

### Release Planning — `release-planning`

Ten steps in sequence; `record-adrs` is optional. `advance-pinned-build` moves the pinned
published build forward first (dl-095) and re-checks the `wingfoil-cli` directive against the new
pin (dl-163 S3e). The pin is per line: a patch's switch is committed on `release/X.Y` and pins only a
published `X.Y.z`, a minor's on `main`; run `npm ci` in the release worktree before the pre-check (`bug-429`).
After the switch the phase updates `AGENTS.md` §1's status sentence, and only it, in its own commit.
`collect-feedback` then makes the read `retrospective`'s `collect-feedback` makes (`dl-163` S3d), at every planning
because a patch has no retrospective (`release-planning-rel-v0.4-plan` R11, `task-347`): every `active` service of
kind `repository` with a `feedback_inbox`, read at the consumer's `main`, the commit read recorded for each, one row
per note in `rel-<version>-planning-feedback-triage.md`, every row ruled by the approver before `define-scope`. For a
`kind: patch`, `define-scope` and `triage-bugs` admit an element only if
`git log --no-merges release/X.Y..main -- <file>` prints nothing; any other is captured again on the line first
(`dl-206`, `git-conventions` §1). By the same test `assign-bugs` gives a bug the patch release, and any other bug a
later release. `triage-bugs` and `reconcile-governance` sweep in-scope
`open` bugs and not-ready decision-logs/ADRs into their gated states (dl-016), selecting only
elements whose `release` is empty or this release; `assign-bugs`, right after `triage-bugs`, gives every `triaged`
bug with no release this release or a later one (a `wf(bug): assign` commit), or the approver closes it with
`memory reject`, so no bug stays unassigned past a planning (`dl-191` (a)); `reconcile-governance` also selects `ready`
decision-logs, for a coverage check only: each one of this release must be named by a task's `ref:`
(approver ruling 2026-10-12). Before it approves anything, `reconcile-governance`'s pre-check
`role-directives.clean` (`npm run check:role-directives`, `dl-050` option 1, `task-215`) runs `directives list
--role` for every `dna.yaml` role and fails on any warning: a role with no directives, a dangling binding, a
shadowed id. `define-scope` states the 20 % reserved for fixes and governance debt
(`dl-100` §4 (b)), inside it at least 10 % of the task budget, rounded up, for `low`-severity bugs, the oldest first
by bug number (`dl-191` (a)), and sweeps the `scheduled` change-proposals whose `release` is this release into the
release's `features:` (`dl-132` element 4, `task-277`): a `memory amend` by the approver of a release already past `draft`,
one predating dl-092 with no `kind:` included (bug-342, `task-279`); `build-backlog` checks every criterion against the bound directives and ratified
specs (`dl-102` §2) and gives each task its `wave:`; `commit-backlog` fixes `backlog_committed` and
`waves:` (`dl-100` §1–§2, `task-230`). Each `memory.add` step carries a P4.12 check gate
enforcing the required frontmatter fields before the next step begins. `define-scope`'s gate exempts
the releases added before dl-092 (`minor-v0.1` … `minor-v1.0`) from `kind`, which they do not carry
(bug-175); the exemption is declared once, as `memory.yaml`'s `release` `template.frontmatter.exempt`,
which `memory submit` and `memory amend` read and the check restates (bug-342).

```mermaid
flowchart TD
    AB["**advance-pinned-build** *(tech-lead)*\nnpm.pin_advance(package: wingfoil-released)\nforward only, published builds only, per line\n✔ check:lockfile · check:mcp · wingfoil-cli re-check\n→ AGENTS.md §1 status"]
    CF["**collect-feedback** *(facilitator)*\nagent.execute: read every active repository service's feedback_inbox\nat the consumer's main, the commit read recorded (dl-163 S3d)\n✔ feedback-notes.recorded (manual until a command)\nrows ruled by the approver before define-scope\n`docs/09_retrospectives/rl-{release-line}/rel-{version}-planning-feedback-triage.md`"]
    DS["**define-scope** *(product-owner)*\nmemory.submit\nrelease: draft → planning\n✔ P4.12: [title, kind, version, pillar, features, requirements, release-line]\n(kind exempt for minor-v0.1 … minor-v1.0)\n20 % reserved for fixes and debt (dl-100 §4 (b))\n≥ 10 % of the task budget for low-severity bugs, oldest first (dl-191 (a))\nsweeps the scheduled change-proposals of the release\ninto its features: (dl-132 element 4; ✔ change-proposals.swept)\npast draft: memory amend by the approver\n(no kind: too, bug-342)"]
    TB["**triage-bugs** *(tech-lead)*\nmemory.approve: bug open → triaged\n🔑 Approval gate — *approver*\n↩ REJECT → closed"]
    AS["**assign-bugs** *(tech-lead)*\nselection: triaged bugs with an empty release\nelement.set_release: this release or a later one (wf(bug): assign)\nor memory reject by the approver: triaged → closed\n(dl-191 (a))"]
    RG["**reconcile-governance** *(product-owner)*\nmemory.approve: decision-log in-discussion → ready\nadr pending → accepted\nready decision-logs: coverage check only (a task ref: names each)\n✔ pre: role-directives.clean (check:role-directives)\n🔑 Approval gate — *approver*\n↩ REJECT → draft"]
    RA["**record-adrs** *(architect)* · **OPTIONAL**\nmemory.add(type: adr) → memory.submit → memory.approve\n✔ spec-review.passed · P4.12: [title, sard_ref]\n🔑 Approval gate — *approver*\n`{ type: adr, path: docs/04_memory/design/adrs/{adr.id}.md }`"]
    IS["**identify-specs** *(architect)*\nagent.execute: survey → memory.add(type: tech-spec) → memory.submit\n✔ P4.12: [title, scope]\n🔑 Approval gate — *approver*\n`{ type: tech-spec, path: docs/04_memory/design/specs/{tech-spec.id}.md }`"]
    BB["**build-backlog** *(product-owner)*\nselection: in-scope ready decision-logs + triaged bugs\nelement.set_release (selected DLs + bugs)\nmemory.add(type: task) → memory.submit\nper selected DL / bug: memory.add(type: task, dl: {decision-log.id} / bug: {bug.id}) → memory.submit\n→ bug.set_state(planned) · element.set_release (created tasks) · wave:\n✔ P4.12: [title, release, kind] · acceptance-criteria.consistent (dl-102)\n✔ each task's wave is one of the release's waves\n`{ type: task, path: docs/04_memory/{task.release}/{task.id}.md }`"]
    CB["**commit-backlog** *(tech-lead)*\n✔ pre: backlog_committed fixed · waves: a non-empty list\ntask.set_state(backlog) · release.set_state(in-development)\n🔑 Approval gate — *approver*"]

    AB --> CF --> DS --> TB --> AS --> RG --> RA --> IS --> BB --> CB
    RG --> IS

    style RA fill:#f9f9f9,stroke:#bbb,stroke-dasharray:5 5
```

`identify-specs` surveys the release scope for file formats, schemas, constant sets, and module
APIs implied by its tasks, and scaffolds a tech-spec draft for each one not yet covered by an
approved spec — proactively, before `build-backlog` creates the tasks that will implement them.
`dev-loop/design` (above) remains as a reactive fallback for artefacts discovered only during
implementation.

### User Docs — `user-docs`

The documentation gate between `implementation` and `submit` (dl-013), which also owns the
agent-facing documents (dl-025). It starts only once every task of the release is `done`.

```mermaid
flowchart TD
    CI["**check-implementation-complete** *(tech-lead)*\n✔ pre: every task tagged {release.version} is done"]
    AU["**align-user-docs** *(developer)*\nREADME.md · docs/user-guide.md · docs/cli-reference.md\ndocs/examples/ · CHANGELOG.md\nCOLLABORATION.md + community health files (dl-127)\nREADME badges + demo: example 01 tape → GIF (dl-128)\ndocs/comparison.md · docs/case-study.md (dl-128)\ndocs/site.yaml → llms.txt + Pages site with the API reference (dl-129)\n✔ aligned with the shipped CLI/feature surface\n✔ presentation.current · demo.rendered (manual)\n🔑 Approval gate — *approver*"]
    AA["**align-agent-docs** → `agent-docs`\n(see Agent Docs below)"]

    CI --> AU --> AA
```

### Agent Docs — `agent-docs`

The agent-facing documentation gate (dl-025, shape B), a workflow of one phase so that two callers
run the same phase: `user-docs` per release, and `release-line-cycle` right before
`plan-next-release-line` closes a release-line (dl-025's open question, ratified: structural changes
land at release-line boundaries). It declares no `element`, so either caller may include it.

```mermaid
flowchart TD
    subgraph AD["agent-docs"]
        AGD["**align-agent-docs** *(architect)*\nAGENTS.md (CLAUDE.md: its @AGENTS.md pointer) · .wingfoil/README.md · .wingfoil/WORKFLOW.md\n✔ agents-md.current: AGENTS.md status, element/state tables, workflow list and role bindings\nmatch CORE_MODULES, memory.yaml, workflows.yaml, roles.yaml; CLAUDE.md imports AGENTS.md (dl-137)\n(test/docs/agents-md.test.ts)\n✔ workflow-md.complete: WORKFLOW.md names every workflow and phase\n🔑 Approval gate — *approver*"]
    end
```

### E2E Smoke — `e2e-smoke`

The end-to-end gate before `submit` (dl-023): a fresh `wingfoil init` per template, driven through a
use scenario (dl-099 §3) by `scripts/e2e-smoke.cjs`, then, per template, one adhoc `agent execute` through
the fake adapter `custom/fake` in a fresh project (spec-016 §2.7, task-243), its record re-loaded by `agent show`
and `agent list --past`, then, per template, Journey 4 (task-242): the self-checking example
`docs/examples/06-workflow-approval/run.sh` creates and starts a workflow, adds a task with `memory add
--workflow`, routes its approval (the "human needed" line of `workflow status`), records a checkpoint with
`workflow finalize` and ends the instance with `workflow end`, each checked for its exit code and its commit; and
the repository's MCP registration checked. Before the
templates the gate also reads the repository's own workflows with the build under test (task-327, bug-404):
`workflow list --all`, `workflow show` for every workflow it names and `workflow status`, each `--format json`;
a non-zero exit, a stdout that is not JSON or an error diagnostic fails it, and the report states the counts. The
gate hard-rejects, and its report is the phase's evidence (`produces:`, bug-134). The same smoke runs
on every push in `ci.yml`'s `e2e-smoke` job, against the packed tarball.

```mermaid
flowchart TD
    FI["**fresh-init** *(qa)*\nwingfoil init on a scratch project\n✔ e2e-smoke.scenario: exit 0 · scaffold round-trips its own loaders"]
    DC["**drive-cli** *(qa)*\none task each: add → submit → approve · reject · deprecate · history\nrefusals at exit 1 and 2 · dna set/add · paths · directives/workflow list\nagent run: agent execute through the fake adapter custom/fake → agent show · agent list --past\nJourney 4: docs/examples/06-workflow-approval/run.sh — workflow start → next → memory add --workflow → submit → status → approve → finalize → end\n✔ e2e-smoke.scenario: each step's declared exit (spec-005) · every write re-loaded after the last writer\n· tree clean after every step (scripts/e2e-smoke.cjs --candidate)"]
    MR["**mcp-registration** *(qa)*\nnpm run check:mcp\n✔ mcp.registered: registered server version == package.json pin\n✔ advertised channels == EXPECTED_CHANNELS\n✔ every Resource reads, every Prompt gets (pin + dev build; KNOWN_READ_FAILURES)"]
    GA["**gate** *(qa)*\n✔ e2e-smoke-passed — hard-reject (dl-023)\n`docs/07_gates/rl-{release-line}/rel-{version}-e2e-smoke.md`\n🔑 Approval gate — *approver*"]

    FI --> DC --> MR --> GA
```

### Release Publishing — `release-publishing`

The release commit is its own phase, so the staging rehearsal runs on the candidate it cuts (`dl-099`
§2, task-219). The rehearsal starts a local Verdaccio registry: the rehearsal of the candidate is a gate run
once per candidate (`dl-099` §4 (a)), and `publish.yml`'s `stage` job runs the same script again in CI on
the tagged build. `tag` tags the candidate on the integration branch (`main`, or `release/X.Y` for a
patch) of the release once that branch is pushed: a minor on `main`, a patch on `release/X.Y` (`dl-159`
point 4, `git-conventions` §3); its pre-check `on-integration-branch` (task-288) runs
`node scripts/integration-branch.cjs --check-head` with the release's `kind` and `version`, and refuses a
HEAD on any other branch. Before the tag, `evidence-only-since-candidate` (task-282) runs `git diff --name-only
<candidate>..<tip>` and passes only when the candidate is an ancestor of the tip and every changed path is
an evidence path its binding declares; otherwise the candidate is re-cut. After a patch's tag, its
`release/X.Y` line is merged forward into `main` with `--no-ff` (`git-conventions` §1, `dl-185` C1), never the
other way: the last phase, `merge-forward` (`optional: true`, role `tech-lead`, under the approver's
approval; `bug-428`, task-306). The approver records it with `workflow finalize` first, the run's plan is
ended and pushed on `release/X.Y`, and then the merge runs in a detached worktree at `origin/main`, with the
commands `git-conventions` §1 rule 6 lists. A minor has nothing to merge forward and records the phase with
`workflow finalize` and a `--reason` saying so: an optional last phase is never skipped (`spec-017` §4.10).
`publish`'s `release` and `mcp-registry` jobs wait until the version's `dist.tarball` answers HTTP 200, not
only until `npm view` lists it (`bug-433`), and its pre-check `tests.passing` is the run on the release
commit, `npm run test:no-identity` (`bug-405`).

```mermaid
flowchart TD
    RC["**release-commit** *(tech-lead)*\ngit.commit: the version bump (package.json, package-lock.json,\nserver.json, CHANGELOG.md, SECURITY.md) → merged: the candidate"]
    SR["**staging-rehearsal** *(qa)*\nnpm run publish:staging -- --expect-commit <candidate> --transcript …\n✔ staging-rehearsal-passed: closing line + the stamp's commit\n`docs/07_gates/rl-{release-line}/rel-{version}-staging-rehearsal.md`"]
    TG["**tag** *(tech-lead)*\n✔ pre: on-integration-branch: HEAD on main (minor) or release/X.Y (patch)\n✔ pre: staging-rehearsal-passed (again)\n✔ pre: evidence-only-since-candidate: only evidence paths changed since the candidate\ngit.tag on the candidate the transcript names, on the pushed integration branch"]
    PB["**publish** *(tech-lead)*\n✔ pre: tests.passing — the run on the release commit, npm run test:no-identity (bug-405)\n✔ pre: services.verify-sweep (warn) — the approver runs each service's verify\npush the tag → publish.yml: gate → stage → promote (npm stage publish) → release + mcp-registry\n🔑 Approval gate — *approver* (npm stage approve, 2FA)\nrelease: GitHub Release + the tag run's four test reports · mcp-registry: MCP Registry listing (GitHub OIDC) — once npm serves the version\nthe summary + coverage-summary.json committed under `docs/07_gates/rl-{release-line}/rel-{version}-…` (dl-136)"]
    MR["**mark-released** *(tech-lead)*\nrelease: releasing → released"]
    MF["**merge-forward** *(tech-lead, optional)*\n🔑 Approval gate — *approver* (workflow finalize, before the merge)\na patch: release/X.Y merged into main --no-ff in a detached worktree, git push origin HEAD:main, git merge --ff-only origin/main\na minor: workflow finalize --reason, nothing to merge forward"]

    RC --> SR --> TG --> PB --> MR --> MF
```

### Release Health — `release-health`

Runs after `publishing` and before `retrospective` on every release (dl-089). It measures the release at
its measurement point — the published tag, else the commit carrying the `released` transition — with the
fixed catalogue `docs/08_health/metrics.yaml` (version 2: git history G, project quality Q, the
Determinism Index's outcome D01 and process conformance P, the external snapshot E), compares every
metric with the previous release's run and turns each regression or breached floor into an
`RH-{version}-NN` proposal for the retrospective. It blocks nothing; a breach of G07, G10, G14, Q01 or Q02
is filed at once through `bug-ingest`. `release-health.measure` / `.compare` are bound to
`scripts/release-health/measure.cjs` / `compare.cjs`: `measure.cjs` measures the history, process-conformance and
external metrics (task-231) and the toolchain metrics Q01–Q04, Q11, Q12, Q17 by running the project's own commands
after `npm ci` with the pipeline's pinned Node (task-232; a loaded latency run is not-measurable), and the static and
Memory metrics Q05–Q10, Q13–Q16, Q18–Q20 from git at the point (task-233; Q08's install size after that `npm ci`);
`compare.cjs` (task-241) classifies every metric against the previous run with the catalogue's tolerances,
evaluates the floors, re-measures a previous point taken with an older catalogue, shows the last three runs,
and drafts the Proposals section after searching Memory (`memory search`, whose matches are candidate trackers
the propose phase confirms; every immediate finding is named on stderr); the
readings taken at run time (G15, Q17, E01–E05) are never compared. Under any other Node than the pinned one
(`publish.yml` `env.NODE_VERSION`) the toolchain metrics are not-measurable unless `--any-node` is passed; the
bound steps pass `--any-node` and `--max-workers 2` (bug-344), so each toolchain entry records `node` and
`node_pinned`. To measure under the pin, run the same command under it, e.g.
`N_PREFIX=<writable-dir> n -d exec 22.12.0 node scripts/release-health/measure.cjs --release <version>` (`-d`
downloads that Node when it is not cached, under `N_PREFIX`, which must name a directory you can write when `n`'s
default `/usr/local` is root-owned) or `npx -p node@22.12.0 node scripts/release-health/measure.cjs --release <version>`;
dl-089 §6 forbids them writing git configuration.

```mermaid
flowchart TD
    ME["**measure** *(qa)*\nrelease-health.measure — every catalogue metric at the measurement point\nD01 / P06 on major and minor releases only\n`docs/08_health/release-health-{version}.json`"]
    CO["**compare** *(facilitator)*\nrelease-health.compare — improved / stable / regressed / new / not-comparable\nfloors, small samples, previous proposals settled\n`docs/08_health/release-health-{version}.md`"]
    PR["**propose** *(facilitator)*\nagent.execute — tracked findings cite their element; the rest become RH proposals\nG07 · G10 · G14 · Q01 · Q02 breaches filed through bug-ingest"]

    ME --> CO --> PR
```

---

## Phase 7 — Sunset: `end-of-life`

Retires the product or a major line. Documents remain in the repository (agents ignore deprecated
content, REQ-STATE-06).

```mermaid
flowchart TD
    AN["**announce** *(product-owner)*\nmemory.add(type: decision-log, tags: [end-of-life]) 'End-of-life plan'\nmemory.submit\n✔ P4.12: [title]\ndraft → in-discussion"]
    AP["**approve** *(approver)*\nselection: the in-discussion decision-log tagged end-of-life\nmemory.approve\n🔑 Approval gate — reject → announce\nin-discussion → ready"]
    DE["**deprecate** *(tech-lead)*\nselection: the closing release-line's releases not yet released\nmemory.deprecate on each selected release\n✔ deprecated content excluded from agent context"]
    AR["**archive** *(tech-lead)*\ngit.commit(message: 'end-of-life: archive')\nfreeze the repository line"]

    AN --> AP --> DE --> AR
    AP -. reject .-> AN
```

---

## Ingest Mains

Four lightweight `kind: main` workflows startable on demand at any point during the project
(REQ-STATE-03 allows multiple open mains concurrently).

```mermaid
flowchart LR
    subgraph BI["bug-ingest"]
        direction TB
        B1["**capture** *(developer)*\nmemory.add(type: bug)\nmemory.submit\n✔ P4.12: [title, severity]\ndraft → open"]
        B2["**triage** *(tech-lead)*\nmemory.approve\n🔑 *approver*\nopen → triaged (reject: open → closed)"]
        B1 --> B2
    end

    subgraph DLI["decision-log-ingest"]
        direction TB
        D1["**capture** *(product-owner)*\nmemory.add(type: decision-log)\nmemory.submit\n✔ P4.12: [title]\ndraft → in-discussion"]
        D2["**approve** *(approver)*\nmemory.approve\nin-discussion → ready"]
        D1 --> D2
    end

    subgraph AI["adr-ingest"]
        direction TB
        A1["**capture** *(architect)*\nmemory.add(type: adr)\nmemory.submit\n✔ P4.12: [title, sard_ref]\ndraft → pending"]
        A2["**approve** *(approver)*\nmemory.approve\npending → accepted"]
        A1 --> A2
    end

    subgraph SI["service-ingest"]
        direction TB
        S1["**capture** *(developer)*\nmemory.add(type: service)\nmemory.submit\n✔ P4.12: [title, provider, kind, owner_role, verify]\n✔ spec-007 scan clean\ndraft → pending"]
        S2["**approve** *(approver)*\nruns `verify`\nmemory.approve\npending → active"]
        S1 --> S2
    end
```

| Workflow | Produces | Typical trigger |
|---|---|---|
| `bug-ingest` | `docs/04_memory/bugs/{id}.md` | Defect found during dev-loop or testing |
| `decision-log-ingest` | `docs/04_memory/design/dls/{id}.md` | Ad-hoc product/process decision |
| `adr-ingest` | `docs/04_memory/design/adrs/{id}.md` | Architectural decision during any phase |
| `service-ingest` | `docs/04_memory/services/{id}.md` | External state set up (account, credential by reference, listing, setting, domain, handle, repository — `dl-088`; a repository with an optional `feedback_inbox` — `dl-163`) |

---

## Vision Change — `vision-change`

A `kind: main` workflow startable on demand (`dl-132`): a change to the vision — a new feature, the most
common case, or any other edit of `docs/01_vision/` — enters as a `change-proposal` element. Its impact
along the traceability chain is analysed before acceptance, only the layers the analysis names are
downcast (the three downcast phases are optional, `dl-132` Q2 (ii)), and it ends only when a release
carries it. It is self-creating: the change-proposal its `capture` phase adds is the instance's element.

```mermaid
flowchart TD
    subgraph VC["vision-change"]
        direction TB
        V1["**capture** *(product-owner)*\nmemory.add(type: change-proposal)\nmemory.submit\n✔ P4.12: [title, kind]\ndraft → in-analysis"]
        V2["**impact-analysis** *(architect)*\nagent.execute (reverse walk of the traceability chain)\nmemory.approve\n🔑 *approver*\nin-analysis → accepted (reject → draft, back to capture)"]
        V3["**update-vision** *(product-owner)*\nvision documents + doc-versioning bumps\n00_index.md in the same commit\n✔ vision-index.current"]
        V4["**downcast-stories** *(optional)*\n`user-story-mapping`\n✔ downcast.in-scope(layer: stories) (manual until a command)"]
        V5["**downcast-scenarios** *(optional)*\n`specification-by-examples`\n✔ downcast.in-scope(layer: scenarios) (manual until a command)"]
        V6["**downcast-requirements** *(optional)*\n`volere-requirements`\n✔ downcast.in-scope(layer: requirements) (manual until a command)"]
        V7["**schedule** *(product-owner)*\nfills target_release (✔ pre: not empty)\nsequencer entry (the release features: are define-scope's sweep)\nelement.set_release · element.set_state(scheduled)\n✔ vision-index.current · change-proposal.assigned\naccepted → scheduled"]
        V1 --> V2 --> V3 --> V4 --> V5 --> V6 --> V7
        V2 -. reject .-> V1
    end
```

| Workflow | Produces | Typical trigger |
|---|---|---|
| `vision-change` | `docs/04_memory/change-proposals/{id}.md` | A feature request, or any change to the vision after inception |

`schedule` stamps the element's `release` and writes the sequencer entry; the release's `features:` gain the
change's feature ids at that release's `release-planning` `define-scope`, which sweeps its `scheduled`
change-proposals (`task-277`). Its post-check `change-proposal.assigned` (`scripts/check-release-exit.cjs`,
`dl-166` Q2 (ii)) refuses the exit until the stamp, the sequencer row and, on a release past `draft`, the release's
`features:` (written then by the approver's `memory amend` of the release) agree; each downcast phase's
`downcast.in-scope` (`dl-166` Q1 (b)) holds its delta to the analysis's subsection for its layer, applied by hand
until a command decides it.

A downcast phase whose layer the analysis marks "no impact" is skipped once `schedule` completes
(`spec-017` §4.10). The included subs are the same ones `specification-downcast` runs at inception,
scoped to the delta.

---

## Phase Keys — what a phase may declare

Beyond `name`, `description`, `role`, `actions`, `include`, `checks`, `approval` and `fallback`, the phases
above use these keys (`spec-003` § Phase; `workflow next` and `workflow show` surface each one read-only,
`spec-017`; none is executed or enforced in v0.3):

| Key | Meaning | Used here |
|-----|---------|-----------|
| `iterate_over` / `where` | Run the included workflow once per matching element of a type, or once per entry of a collection in versioned configuration (`element:waves`, `dl-104` D2 (b)); `where` filters the candidates | `release-line-cycle`, `release-cycle`, `wave` |
| `produces` | The artifacts that deduce the phase's completion. A string is owned by the workflow's `element`; an object `{ type, path }` is owned by the elements of type `type` the phase creates (`dl-104` D3) | the object form in `initial-design` (`seed-releases`, `seed-adrs`, `seed-dls`, `seed-specs`), `release-line-cycle` (`plan-next-release-line`), `release-planning` (`record-adrs`, `identify-specs`, `build-backlog`), `dev-loop` (`design`), the `capture` of `bug-ingest`, `decision-log-ingest` and `adr-ingest`, and `end-of-life` (`announce`) |
| `awaits` | `{ party, evidence }`: the phase waits on an actor outside the project (the npm registry, a GitHub environment reviewer), `evidence` a check token that observes the outcome (`dl-104` D4); distinct from `approval:`, which names a project role. In v0.3 such a phase completes by a `workflow finalize` record | declared by no phase today |
| `mode` | Which non-fresh execution mode the phase's agent run may use: `fresh` (default), `resume`, `reference` (`dl-134` §4 (a), `dl-135`); every v0.3 run is `fresh` | `dev-loop`'s `refactor` (`resume`) |
| `distinct_from` | Phases of the same workflow whose runs this phase's run never shares an agent session with, whatever `mode` says (`dl-134` §4 (b)) | `dev-loop`'s `green` (`[red]`) and `review` (`[red, green, refactor]`) |
| `cadence` | `once` (default) or `{ recurring: { cron } \| { on } }`: whether the phase recurs, and on what trigger (`dl-105`); reported, never fired, until an engine trigger exists | declared by no phase today |
| `optional` | The phase may be skipped: in v0.3 when a later phase of the same workflow is complete | `initial-design`'s seeds, `release-planning`'s `record-adrs`, `vision-change`'s three downcasts |

---

## Token Bindings — `workflows/bindings.yaml`

Every `actions:` and `checks:` token resolves through a binding (spec-003 Layer 3, dl-090). The
`memory.*`, `set_state` / `sync_state`, `element.set_release`, `config.init` and `agent.*` tokens are
built in (`agent.*` is `wingfoil agent execute` under the phase's role; the instruction is the phase's
`description`). Every other token is bound in `.wingfoil/workflows/bindings.yaml` (`format: 1`,
dl-153): a check to a `run` argument vector (`npm test`, `npm run lint`, `npm run docs:api`,
`npm run typecheck`, `npm run check:lockfile`, `npm run check:mcp`, `node scripts/e2e-smoke.cjs`, …),
an action to a command (`release-health.measure` / `.compare`, `node scripts/release-health/… --any-node --max-workers 2`) or `manual: true` (the `git.*` steps, `npm.pin_advance`, `cli.run`,
`approver.execute`), and a check a person confirms on purpose is `manual: true` too (`demo.rendered`,
dl-172 (a)). Token arguments are `key: value` pairs, substituted as whole argv elements, never
through a shell. The prose checks a person confirms on purpose — a reading or a judgement no program can
decide (`spec-review.passed`, the specification-phase quality criteria, the reviewer's re-checks, the
retrospective's dispositions, …) — are bound `manual: true` by their prose (dl-186 Q6), in the file's
"manual on purpose" group. The checks a command could decide but none does yet (`frontmatter.required: […]`,
the Memory state queries, the `tests.*` checks of `dev-loop`, …) are bound `manual: true` too, in a group of
their own, "manual until a command", each entry naming the command it owes, until a `run` binding replaces it
(`task-358`, `bug-469`). `dev-loop`'s `retrospective.present` runs `scripts/check-retrospective.cjs` on
`{element.path}`, the element's file (spec-003 Layer 3). No token of this repository is unbound, so
`workflow list` reports no `W_WORKFLOW_UNBOUND_TOKEN` (`test/core/workflow-bindings-complete.test.ts`); in another
project such a warning fails closed once the engine runs checks (v1.0).

---

## Memory Element State Machines

State is derived from Memory file frontmatter at runtime — no separate state index (REQ-SYS-03).
`memory.deprecate` can be called from any state on any type.

### Release Line

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> planning : memory.submit
    planning --> active : memory.approve
    planning --> draft : memory.reject
    active --> done : trigger (all its releases are `released`)
    draft --> deprecated : memory.deprecate
    planning --> deprecated : memory.deprecate
    active --> deprecated : memory.deprecate
    done --> deprecated : memory.deprecate
```

### Release

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> planning : workflow.set_state
    planning --> in_development : memory.approve (release-planning's commit-backlog, bug-506)
    planning --> draft : memory.reject
    in_development --> releasing : workflow.set_state
    releasing --> released : workflow.set_state
    draft --> deprecated : memory.deprecate
    planning --> deprecated : memory.deprecate
    in_development --> deprecated : memory.deprecate
    releasing --> deprecated : memory.deprecate
    released --> deprecated : memory.deprecate

    in_development : in-development
```

A release is amendable (`memory amend`, approver ruling 2026-10-12, `task-230`): dated notes and corrected
facts, such as the rows a wave's `re-plan` adds to `## Scope changes`; its state never changes that way.

### Task

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> pending : memory.submit
    pending --> backlog : task.set_state (approved)
    pending --> draft : memory.reject (reopen)
    backlog --> in_progress : workflow.set_state
    in_progress --> in_review : memory.submit
    in_review --> approved : memory.approve
    in_review --> in_progress : memory.reject (back to red)
    in_progress --> backlog : memory park (dl-110)
    approved --> done : workflow.set_state

    in_progress : in-progress
    in_review : in-review
```

### ADR

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> pending : memory.submit
    pending --> accepted : memory.approve
    pending --> draft : memory.reject
    accepted --> superseded : waiting (a later ADR's supersedes:, no CLI verb)
    accepted --> deprecated : memory.deprecate
    superseded --> deprecated : memory.deprecate
```

### Tech Spec

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> pending : memory.submit
    pending --> approved : memory.approve
    pending --> draft : memory.reject
    approved --> superseded : waiting (a later spec's supersedes:, no CLI verb)
    approved --> deprecated : memory.deprecate
    superseded --> deprecated : memory.deprecate
```

### Decision Log  *(own machine — `dl-012` as reduced by `dl-017`)*

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> in_discussion : memory.submit
    in_discussion --> ready : memory.approve
    in_discussion --> draft : memory.reject
    ready --> deprecated : memory.deprecate

    in_discussion : in-discussion
```

### Bug

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> open : memory.submit
    open --> triaged : memory.approve
    open --> closed : memory.reject (wontfix / duplicate)
    triaged --> planned : bug.set_state (release-planning/build-backlog, fix task(s) created)
    triaged --> closed : memory.reject (wontfix after triage, dl-123)
    planned --> closed : memory.reject (wontfix before the fix starts, dl-123)
    planned --> in_progress : bug.sync_state (dev-loop, first fix task starts)
    in_progress --> in_review : bug.sync_state (dev-loop review, ALL fix tasks in review, by hand — under the script runner at done, the first edge of its chain, D2 (b))
    in_review --> resolved : bug.sync_state (dev-loop, ALL fix tasks done)
    in_review --> in_progress : memory.reject (reopen); bug.sync_state (dev-loop red, after a task reject, dl-061 — by hand tester's first action, under the script runner written before red's launch, D3 (a))
    in_progress --> planned : bug.sync_state (dev-loop, the fix task is parked, dl-110) — the bug `returns` edge
    resolved --> closed : bug.sync_state (dev-loop, ALL fix tasks done)
    resolved --> in_progress : memory.reject (reopen)
    closed --> deprecated : memory.deprecate

    in_progress : in-progress
    in_review : in-review
```

### Plan  *(`dl-019` — phase-plan execution scaffold)*

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> active : memory.submit (the phase starts)
    active --> done : workflow (the phase's produces:/checks hold)
    draft --> deprecated : memory.deprecate
    active --> deprecated : memory.deprecate
```

### Service  *(`dl-088` — external state, never a secret value)*

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> pending : memory.submit (set up and described)
    pending --> active : memory.approve (the approver ran verify)
    pending --> draft : memory.reject
    active --> deprecated : memory.deprecate (dropped or replaced)
```

### Change Proposal  *(`dl-132` — a change to the vision)*

```mermaid
stateDiagram-v2
    direction LR
    [*] --> draft
    draft --> in_analysis : memory.submit (the change and its impact analysis)
    in_analysis --> accepted : memory.approve
    in_analysis --> draft : memory.reject
    accepted --> scheduled : workflow (vision-change schedule — release stamped, sequencer entry written)
    accepted --> deprecated : memory.deprecate

    in_analysis : in-analysis
```

---

## Roles Summary

| Role | Responsibilities in workflows |
|---|---|
| `product-owner` | Vision change (`vision-change` capture, update-vision, schedule), release-line seeding/closing (`seed-first-release-line`, `plan-next-release-line`), release-line roadmap (`seed-releases`), release planning, scope definition, governance reconcile, backlog creation |
| `tech-lead` | Config init, release-line approval, pinned-build advance, bug triage, backlog approval, wave re-sweep and re-plan (`wave`), implementation-complete check, release submission and publishing, deprecation |
| `architect` | Vision-change impact analysis, features session, Volere requirements, ADR authoring, tech-spec identification/authoring (`identify-specs`, `dev-loop/design`), agent-facing docs (`align-agent-docs`) |
| `developer` | TDD dev-loop (green/refactor), branch management, user-facing docs (`align-user-docs`), bug capture, service capture |
| `reviewer` | Code review in dev-loop (tests and code, under the developer's and tester's directives too, `dl-134`) |
| `qa` | BDD specification, end-to-end smoke (`e2e-smoke`, and per wave in `wave-checks`), pre-release checks, release-health measurement (`measure`) |
| `facilitator` | Lean inception sessions, release-health comparison and proposals (`compare`, `propose`), retrospective exploration, consumer feedback collection and capture |
| `approver` | All approval gates (bug triage, vision-change acceptance, governance reconcile, wave re-sweep and re-plan, backlog commit, task review, documentation, e2e smoke, release, retrospective, end-of-life, service verification) |
| `coordinator` | No phase: the judgement points between steps (`dl-203` D2); never a gate |
| `tester` | The dev-loop `red` phase (black-box tests, `dl-134`, `dl-248` D6) |
