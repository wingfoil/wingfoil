---
id: "minor-v0.4"
type: release
title: "WingFoil v0.4 - Interaction Layer + Polish"
status: in-development
version: "v0.4"
pillar: "P5"
features: [P1.14, P4.18, P4.19, P4.20, P4.21, P5.1.1, P5.1.4, P5.1.5, P5.2.3]
requirements: "docs/03_backlog/04_backlog/by-release/v0.4.json"
release-line: "v1"
backlog_committed: 102   # optional — set at release-planning's commit-backlog: the count of the release's tasks then (dl-100 §2); the growth threshold's baseline (memory.yaml `release.growth_threshold`)
waves: [w0, w1, w2]          # optional — the release's wave keys, e.g. [w0] (dl-100 §1 (a)); a non-empty list fixed at commit-backlog; each later wave is appended at the previous wave's re-plan (every listed wave runs at once)
tmpl_version: 260703
---

## Scope

v0.4 completes the Interaction Layer (P5): the MCP Tools through which agents submit deliverables and update workflow
state, an agent run that works without a terminal and is recorded, and the agent instruction files generated from the
project's own configuration. Around that core it delivers the reference workflow templates (P4.18–P4.20) as packs, the
third verb of Element Provenance (P4.21, `transfer`), the migration path for projects already in development, and CLI
polish. Scope as ruled at release-planning's `define-scope` (approver, 2026-11-05, `release-planning-rel-v0.4-plan`
R6 and S2):

- **Tier 1, the Interaction Layer.** P5.2.3 MCP Tools; P5.1.4 CLI UX (compact listings, `dl-215`; reading workflow
  runs, `bug-485` … `bug-487`); P4.18–P4.20 through packs (`dl-138`, `dl-178`; the published `software` pack adopted
  in `w0`); P4.21 `transfer` (`dl-187`). Agents: the headless work run (`dl-181`, `dl-183`, `dl-188`), approval binding
  L0 (`dl-212`), the `coordinator` role and the hand-driven cycle (`dl-203` Q3, Q4), permissions per role if ratified
  (`dl-223`). The generator (`dl-143`, refined by `dl-208`) with `dl-209`'s alternative B — `agent sync` and
  `agent context` in v0.4, the hook engine in `v1.0` — and `dl-210` D1–D3 and D7. Positioning: `dl-140` Action 2 on
  every public surface, with its runnable example and its announcement.
- **Tier 2, migration** (journey 0b): P1.4 `memory import` (`dl-144`, OpenSpec first), P2.3 `dna infer`, P5.1.2
  `init --mode infer`, P5.1.3 `audit`, with `dl-226`'s import and `dl-234`'s `migrate`. Moved to `v1.0` as a whole at
  `reconcile-governance` (approver, 2026-11-05): the decision-logs ratified there for v0.4 took the budget this tier
  held, so the four features leave `features:`.
- **Deferred to `v1.0`:** tier 2 (above); P5.4.5 (agent-assisted init wizard, removed from `features:`), `dl-209`'s hook engine, `dl-210` D4–D6, and the
  decision-logs that place themselves after v1.0.
- **Change-proposals:** `cp-001` (a feature for the vision-change process, P4.22) is accepted into v0.4; its
  `update-vision`, downcasts and `schedule` run as one task, and P4.22 joins `features:` when `schedule` stamps it.
  `cp-003` (P1.14 `wingfoil verify`, P5.1.5 `wingfoil capabilities`, P5.2.3 restated: the approval Tools refuse) is
  scheduled into v0.4 (2026-11-19, `task-360`); P1.14 and P5.1.5 join `features:`.

**Budget and reservation** (`dl-100` §4 (b), `dl-191`, `dl-133`): about 125–135 tasks after tier 2 left: tier 1 and
the decision-logs ratified for v0.4 at `reconcile-governance`, and about 40 fix tasks; build-backlog fixes the count. At least 20 % of the task budget is reserved for bug fixes and governance debt,
and within it at least 10 % goes to the oldest low-severity bugs. Every medium bug, and the low bugs of the modules the
features touch, are fixed in v0.4 (about 2.5 bugs per fix task); the other low bugs are stamped `v0.4.1`, a patch whose
element is added after the `v0.4.0` tag. No element in scope is left without a release.

## Pillar Focus

**Pillar 5 (Interaction Layer)** provides the dual interface — CLI for humans, MCP for agents — that makes WingFoil accessible and deterministic. v0.4 shifts focus from greenfield project setup (v0.1) to migration and adoption of existing projects. By inferring DNA from codebase structure, auto-importing scattered documentation, and exposing state mutations via MCP Tools, v0.4 removes friction from the onboarding journey. Polish to help text and error messages ensures the tool stays intuitive as feature surface grows.

## Success Criteria

Per `docs/01_vision/07_sequencer.md` (Week 4 Definition of Done):

- All v0.3 features stable (no regressions)
- `wingfoil init --mode infer` functional — deferred to `v1.0` with tier 2
- `wingfoil audit` functional — deferred to `v1.0` with tier 2
- `wingfoil dna infer` functional (or simplified fallback) — deferred to `v1.0` with tier 2
- `wingfoil memory import` functional — deferred to `v1.0` with tier 2
- MCP server stable (Resources + Tools + Prompts all working)
- Reference workflow templates (Scrum, Kanban, Lean, Trunk-Based) functional
- CLI help + error messages polished
- >80% test coverage on all modules
- npm package v0.4.0 published
- Journey 5 (Casey - PM) and Journey 6 (Morgan - evolution) manually tested

## Scope changes

<!-- One row per task added after commit-backlog (dl-100 §2), written at the wave's re-plan checkpoint
     that admitted it: the task, the element it came from (a bug, a decision-log, a review finding),
     the checkpoint (`wave.re-plan` of which wave), and the count against `backlog_committed`. A patch
     also records here the consumer notes triaged into it outside the retrospective (dl-163 R6). -->

Recorded at `w0`'s re-plan checkpoint (rulings W1-R1 … W1-R14 and the W0.3 re-sweep of `dev-loop-rel-v0.4-plan`).
Commit-backlog listed only `w0` on purpose: each wave's re-plan appends the next, so this growth is planned, and
`backlog_committed` moves from 27 to 50, the task files of this release (W1-R1).

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-360` … `task-381` (22 tasks, `wave: w1`: 16 feature, 6 fix) | the `w1` survey of this release's decision-logs and bugs; each task's Implementation Notes name its sources | `wave.re-plan` of `w0` | 50 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 50 |
| `task-382` (1 task, `fix`, `wave: w2`) | W1-21, moved to `w2` by W1-R9 and filed with the `w1` tasks | `wave.re-plan` of `w0` | counted in the same 50 |

Recorded at `w1`'s re-plan checkpoint (rulings W2-R1 … W2-R8 and the W1.3 re-sweep of `dev-loop-rel-v0.4-plan`).
`waves` gains `w2`, and `backlog_committed` moves from 50 to 89, the task files of `[w0, w1, w2]`: 27 + 22 + 40, with
the three governance tasks counted and `task-361` moved from `w1` to `w2` (W2-R8).

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-383` (1 task, `feature`, `wave: w1`, `done`) | part B of `task-374`'s design, with `bug-485`, split off by the approver's ruling at that design gate | during `w1`, recorded at `wave.re-plan` of `w1` | 89 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 89 |
| `task-384` … `task-386` (3 tasks, `feature`, `wave: w2`, exempt from the fix share) | the governance tasks G-1 to G-3: `dl-242`, `dl-248` and `dl-250` (b) (W2-R1, W2-R4) | `wave.re-plan` of `w1` | counted in the same 89 |
| `task-387` … `task-421` (35 tasks, `wave: w2`: 20 fix, 15 feature) | the `w2` survey of this release's bugs and decision-logs, rows W2-02 … W2-37 of `## Rulings W2`; each task's Implementation Notes name its sources | `wave.re-plan` of `w1` | counted in the same 89 |
| `task-361` (1 task, `feature`, moved from `w1` to `w2`) | row W2-39, its `wave` moved by W2-R8 | `wave.re-plan` of `w1` | already counted in 50; counted in `w2` |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2026-12-08 on `bug-602`: a fix task
that declares the keys the script runner reads, run before the pilot `task-382`. `backlog_committed` moves from 89
to 90.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-422` (1 task, `fix`, `wave: w2`, exempt from the fix share) | `bug-602`, a follow-up of `task-385`'s review | during `w2`, by the approver's ruling of 2026-12-08 | 90 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 90 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2026-12-09: a task that adopts the
script runner 1.2.17 and turns on its co-author, denied-command and release-state keys, run before the pilot
`task-361`. `backlog_committed` moves from 90 to 91.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-423` (1 task, `feature`, `wave: w2`, exempt from the fix share) | `dl-248` D1, D2; the four defects of the script runner 1.2.13 that the `--dry-run` after `task-422` showed | during `w2`, by the approver's ruling of 2026-12-09 | 91 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 91 |

Recorded during `w2`, at its mid-wave checkpoint (rulings W2-R9 … W2-R15 of `dev-loop-rel-v0.4-plan`, the approver's
rulings of 2026-12-10 and 2026-12-11): the script runner's adoption task, which holds `bug-606`, and the tasks of
`dl-253` and `dl-254`. `waves` stays `[w0, w1, w2]`, and `backlog_committed` moves from 91 to 94. `bug-605` joins
`task-400` (W2-R12) and adds no task.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-424` (1 task, `feature`, `wave: w2`, exempt from the fix share, `bug: [bug-606]`) | W2-R9: the script runner's adoption, its target the newest release when it starts (1.2.21, or 1.2.22 if out by then); `bug-606` (W2-R14) | the mid-wave checkpoint of `w2` | 94 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 94 |
| `task-425` (1 task, `feature`, `wave: w2`) | `dl-253` (b), W2-R13 | the mid-wave checkpoint of `w2` | counted in the same 94 |
| `task-426` (1 task, `feature`, `wave: w2`) | `dl-254` (c), W2-R13 | the mid-wave checkpoint of `w2` | counted in the same 94 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's rulings D5 and B2 of 2026-12-14 after the pilot's
first launches (`dl-248`'s revision of that day): a task that gives the script runner's green, refactor and review steps 90
minutes and holds start, design, review and done until its next adoption. `backlog_committed` moves from 94 to 95.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-427` (1 task, `feature`, `wave: w2`, exempt from the fix share) | `dl-248` D3 and D4, rulings D5 and B2; `task-424`'s design left the timeout key out of its scope | during `w2`, by the approver's ruling of 2026-12-14 | 95 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 95 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's rulings on `dl-255` of 2026-12-15 (D4 and D5 (b),
W2-R17 of `dev-loop-rel-v0.4-plan`): the adoption of the script runner 1.2.26, which writes the waiting-edge records,
waits for the approver on approval phases and ends `task-427`'s stopgap. `backlog_committed` moves from 95 to 96.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-428` (1 task, `feature`, `wave: w2`, exempt from the fix share) | `dl-255` D4 and D5 (b); `dl-248` D1, D2; the script runner 1.2.26, published 2026-12-15 | during `w2`, by the approver's ruling of 2026-12-15 | 96 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 96 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2026-12-21: the adoption of the script
runner 1.2.30 with the continuous loop, the review reject route, the agents' permissions and the single commit
signature, as one package, first in `w2`'s remaining start order and exempt from the fix share (the stop-the-line
override at its start); `svc-024` records the machine account the signature names. `backlog_committed` moves from 96
to 97.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-429` (1 task, `feature`, `wave: w2`, exempt from the fix share) | `dl-248` D2; the script runner 1.2.30, published 2026-12-19; `svc-024` | during `w2`, by the approver's ruling of 2026-12-21 | 97 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 97 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2026-12-22: the fix of `bug-616`, the jest
run keeping the git identity of the shell that starts it, which fails every membership-gated case in the tests an agent
runs under the script runner 1.2.30. It goes first in `w2`'s remaining start order; until it is merged, an agent runs the
suites with the four identity variables unset and records it in its task's Execution Notes. `backlog_committed` moves
from 97 to 98.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-430` (1 task, `fix`, `wave: w2`, `bug: [bug-616]`) | `bug-616`, found at `task-393`'s second green on 2026-12-22 | during `w2`, by the approver's ruling of 2026-12-22 | 98 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 98 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2026-12-23: the fix of `bug-617`, the
governance check reporting a correct co-author pair on a branch cut before the merge that declares its `team.agents`
entry. The next push of `main` waits for it. `backlog_committed` moves from 98 to 99.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-431` (1 task, `fix`, `wave: w2`, `bug: [bug-617]`) | `bug-617`, found by the checks before the push on 2026-12-23 | during `w2`, by the approver's ruling of 2026-12-23 | 99 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 99 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2026-12-24: two small fix tasks, one for the two
failures that keep `ci.yml` red on `main` (`bug-608`, `bug-609`), one for the time limit that fails a full suite under load
(`bug-601`). `backlog_committed` moves from 99 to 101.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-432` (1 task, `fix`, `wave: w2`, `bug: [bug-608, bug-609]`) and `task-433` (1 task, `fix`, `wave: w2`, `bug: [bug-601]`) | `bug-608` and `bug-609`, recorded on 2026-12-16; `bug-601`, met again at `task-396`'s refactor on 2026-12-23 | during `w2`, by the approver's ruling of 2026-12-24 | 101 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 101 |

Recorded during `w2`, before its re-plan checkpoint, by the approver's ruling of 2027-01-01: one small fix task for the `js-yaml` advisory
that turns `ci.yml` red on `main` (`bug-621`). `backlog_committed` moves from 101 to 102.

| Task | From | Admitted at | Count vs backlog_committed |
|---|---|---|---|
| `task-434` (1 task, `fix`, `wave: w2`, `bug: [bug-621]`) | `bug-621`, found by the CI run of 2026-12-31 on `main` | during `w2`, by the approver's ruling of 2027-01-01 | 102 task files carry `release: "v0.4"` (`grep -lE '^release: "v0\.4"' docs/04_memory/v0.4/task-*.md \| wc -l`), against the new baseline 102 |

## Execution Notes

### Planning (release-planning)

<!-- identify-specs: artefacts discovered late or missed; build-backlog: scope/estimation
     surprises, bugs selected for this release and their derived fix tasks. -->

**Scope change recorded during v0.3's define-scope (2026-09-29).** P4.18, P4.19 and P4.20 moved
here from `minor-v0.3` on the approver's ruling (`release-planning-rel-v0.3-plan` R3). The Success
Criteria already listed the reference templates. Carried with them for this release's planning: the
idea of composable **methodology packs** (directives + workflows + configuration per methodology,
selectable at `init` and addable afterwards, the first packs extracted from WingFoil's own workflows),
which the planning conversation proposed for this release. `bug-144` (the Kanban template includes a
workflow by path) stays in v0.3: the Kanban template already ships with `init --template`.
Also moved here from v0.3 (2026-09-30, plan R13): the git-hook half of the notification system
(X1.1); v0.3 notifies through the CLI output only.

### Implementation (dev-loop, per task)

<!-- Recurring blockers across tasks, tech-specs revised mid-release, review rejections and why,
     anything that deviated from the plan in Scope/Pillar Focus above. -->

**`w0` closed (2026-11-17).** All 27 tasks are `done`, the last merge being `02ffe01ca`. The wave-checks passed on
`cff227eb4`: the e2e smoke 85/85 (`docs/07_gates/rl-v1/rel-v0.4-w0-e2e-smoke.md`), the examples 6/6, coverage 98.84 %
statements and 96.45 % branches, latency 34/34. The re-sweep stamped 47 elements (`5690a4b5c` … `a778b7d3e`): 29 for
`v0.4`, 13 for `v0.4.1` and 5 for `v1.0`.

**`w1` closed (2026-12-02).** Its 22 tasks are `done` (the 21 filed at `w0`'s re-plan and `task-383`), the last merge
being `cee1bb05c`; `task-361` moved to `w2`. The wave-checks ran on `cee1bb05c`: the e2e smoke 85/85
(`docs/07_gates/rl-v1/rel-v0.4-w1-e2e-smoke.md`), the examples 6/6, the full suite 14848/14848 tests with the uncovered
counts equal to the previous baseline, lint, `docs:api` and typecheck clean. The latency pass was blocked by `bug-599`
(the suite asserts on a search match that is now compact); `task-387` fixes it with `bug-510` in `w2`'s first
round. The closing ingest filed `bug-576` … `bug-599` and `dl-248` … `dl-251`; the re-sweep stamped 37 elements
(`7e04d79c8` … `1b8a25b9c`): 31 for `v0.4` and 6 for `v0.4.1`.

### Submit & Publishing

<!-- pre-release-checks failures and fixes, approve-release rejections, publishing issues. -->
