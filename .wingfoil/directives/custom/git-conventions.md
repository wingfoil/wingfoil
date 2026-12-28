---
id: git-conventions
name: "Git conventions: branches, sync, tags, subjects, identity, id allocation, attribution"
type: directive
kind: custom
title: "Git conventions: branches, sync, tags, subjects, identity, id allocation, attribution"
tags: [custom, git, process, security]
scope: global
version: "3.8"   # 3.7 §1 rule 6: step (1) of the merge forward builds with `npm ci` and `npm run build`, so step (3)'s governance check finds `dist/`; §9: the claim lint reads a notes heading with a ` — …` or ` (…)` suffix (task-398, bug-554, bug-563); 3.6 §9: with `--base`, `co-author-identity` also accepts an entry the base's `dna.yaml` declares (`bug-617`, task-431); 3.5 §7: one commit signature, stated by commit kind — every agent signs as its tool, the `team.agents` entry on the one machine account whose address `dna.yaml` `team.agents` declares, the model only on `AI-Model:`; approvals carry no agent; §7 names no address of its own, and `scripts/check-signature.cjs`, run by `sync_checks`, checks the commits descending from the adoption, the removal of the old `team.agents` entry (the design gate of 2026-12-21, D3–D5 (b), task-429); 3.4 §7: the commits the script runner leaves without the agent pair on purpose (the records it writes before a launch, its scripted integrations and the approver's gate decisions), recognised by the body line `Written by the runner (directive runner).` or by the gate's commit form; the governance check stays as it is (the design gate of 2026-12-16, D3 (a), task-428); 3.3 §1: `dl-252` (a), the approver's `memory amend` of an existing element at the task's design gate and the `submit` and `approve` of an element a phase adds are records of the run, in item 1 of the direct-commit list and the records paragraph; §2: `tester` is `red`'s actor in its three places (task-385, dl-248 D6, approver ruling D4, dl-252 (a)); 3.2 §1: a `dev-loop` task's Memory and workflow records are committed on its integration branch, never on `task/<task-id>`, the task branch never changes the task file's frontmatter (a design's frontmatter change is the approver's `memory amend` at the design gate), the approve names the reviewed head's full sha, that head is merged `--no-ff` and `finalize` follows the merge; item 1 of the direct-commit list, its `release/X.Y` counterpart and the shared-working-tree bullet follow; §2: the line is levelled with its remote by `--ff-only`, never by `git pull --rebase` (task-384, dl-242 Q1 (a), Q2 (b), Q3 (i), Q4 (iii)) (prev 3.1 §9: a deletion of a Memory document outside a `wf()` operation is judged; the supersede pair is judged by what followed the approve; a `sync` citation must be a reject of the synced element or of one that lists it; a `wf()` subject carries full ids (`subject-id`); an `Approver:` line on any other commit is held to the approval grammar and authority (`approver-line`); a finalize record of an `approval:` phase and a rekey record carry one; the pre-push hook checks every pushed ref and names one it cannot check; the claim lint reads the Execution Notes; `co-author-identity` reads a merge without git's comment lines; §1 rule 6: the merge forward's push runs its worktree's own hook (task-377, bug-319, bug-458, bug-467, bug-540) (prev 3.0 §9: the pre-push hook is required, installed once per clone by `npm run setup:hooks`, and refuses a push without a build; its base comes from the tracking refs of the remote pushed to (`bug-417`); the script runs `wingfoil verify` for the shipped checks and adds this repository's three; the tag waits for the required check (`dl-190` (a), (c)); §1 rule 6: a gated finding the approver accepted before is named in the go-ahead's `--reason`, any other aborts the merge forward (`bug-448`; task-366) (prev 2.9 §7: `dna.yaml` also refuses an agent email on `example.com`, `example.net`, `example.org` or a subdomain of one (RFC 2606 §3); §9: the rule `co-author-identity`, a non-approval commit's `Co-Authored-By:` names a `team.agents` or `team.members` entry of the `dna.yaml` committed before it, merges included, and its final paragraph carries the attribution pair once (task-352, bug-475, bug-193, bug-535) (prev 2.8 §7, §8: the mutating verbs write the agent's `Co-Authored-By:` and `AI-Model:` themselves in an agent's session, after `WingFoil-Version:`, the signing entry by `spec-018` §2.3's precedence and the model from `--ai-model` or `WINGFOIL_AGENT_MODEL`, else `not-reported`; an agent never adds them again to such a commit (task-334, spec-018 §2) (prev 2.7 §9: the agent-trailer rule `approval-agent-trailer` replaces `approval-ai-trailer`, on every commit with an `Approver:` line, not only `approve` and `reject`; §7, §8 and the preamble: agents never run an approval, the verbs refuse an agent's session (task-333, spec-018 §3, §4) (prev 2.6 §9: two checks on pushed commits, an `Approver:` line on a `workflow:` record and a `WingFoil-*` trailer outside the final paragraph (task-328, bug-444, bug-391; release-planning v0.3.2 R8) (prev 2.5 §1 rule 6: the merge forward is `release-publishing`'s `merge-forward` phase, its sequence in a detached worktree at origin/main, the push, the fast-forward of the shared working tree, and a minor recording the phase with `workflow finalize` (task-306, bug-428; release-planning v0.3.2 R8) (prev 2.4 §1: a triage's line is keyed on the release it gives, the eligibility test `git log --no-merges release/X.Y..main`, the re-capture on the line of an element that exists only on main; rule 5: the dl-095 pin keeps main's value in a merge forward with no conflict too (task-305, dl-206 Q1 (i), Q2 (i); release-planning v0.3.2 R8) (prev 2.3 §4, §8: the `workflow: rekey <instance-id> <from> <to>` record subject and its `WingFoil-Rekey-From:` / `WingFoil-Rekey-To:` trailers (task-295, dl-187 C5) (prev 2.2 §4, §8: the non-Memory record subjects `workflow: finalize`, `workflow: adopt`, `agent: record`, and the `WingFoil-Adopted:` trailer of an adoption (task-294, dl-187) (prev 2.1 §9: the pre-push hook takes a new remote ref's base from the line the branch was cut from, the nearest merge-base among `origin/main` and each `origin/release/X.Y`, and CI stays the enforcing check (task-291, dl-185 C3 (i)) (prev 2.0 §1: the merge forward of a release line — rule 5's two kinds of colliding file and the bump in the merge commit, who runs it, when and where, the release/X.Y counterpart of the direct-commit list (task-290, dl-185 C1 (a)–(d); approver design-gate rulings 2026-10-22) (prev 1.9 §8: the trailer paragraph also carries the workflow `WingFoil-*` trailers (`-Instance`, `-Step`, `-Phase`, `-Element`, `-Item`), which a separate paragraph would unlink from their step (task-252, bug-236 amendment of 2026-10-11) (prev 1.8 §1: the quotation of `dev-loop.yaml`'s `done` merges into the task's integration branch, `git.merge(to: integration_branch, ff: false)`, which carries the on-branch commits into it (task-288, dl-159 A1.8, approver ruling D6) (prev 1.7 §1–§3, §6, §9: the release/X.Y maintenance line, the integration branch, the merge forward, a tag per line, push the add on both lines, the release worktree (task-286, dl-159 A1.6, dl-092 Action 3) (prev 1.6 §1: `dev-loop.yaml`'s `done` declares the on-branch order, approve, finalize and the bugs' sync before the merge (task-281, bug-313, approver ruling 2026-10-12 D6) (prev 1.5 §1: one worktree per task, no task commit in the shared working tree, a dev-loop task's approve/reject/finalize on its branch, `ingest/` for a `vision-change` run; §4: code-commit subjects (task-276, approver rulings 2026-10-10) (prev 1.4 §9: the governance check in CI, the opt-in pre-push hook, and which §§ the check enforces (task-208, dl-103 §1); 1.3 §2: who runs each main-sync in dev-loop and who resolves its conflicts (task-205 review F3, approver ruling 2026-10-09, option 2); 1.2 §7, task-260))))))))))))))))))
ref: [P3.5, P3.7, REQ-SEC-01, REQ-SYS-08]
---

# Directive — Git conventions

**Date:** 2026-12-24

Custom WingFoil rule. Applies to **every role**: whoever writes a commit or names a branch in this
repository — a `developer` on a task branch, the `approver` running an `approve` from their own terminal, a
`facilitator` capturing a retrospective, a `product-owner` filing a decision-log. Bound in
`roles.yaml` `global:` (`dl-119-a-git-conventions-directive` Q2 (b)).

Ratified as `dl-119-a-git-conventions-directive` (`ready`), which gathers rules argued elsewhere. This
directive is where they are met; each decision-log is where its rule is argued, and stays `ready`:

- `dl-024-git-branch-tag-conventions` — branches and the version tag (§1, §3);
- `dl-152-ratify-the-intake-branch-prefix-and-the-commits-made-directly-on-main-and-settle-the-design-versus-qa-and-docs-overlap-in-git-conventions-section-1`
  — the `intake/` prefix, the operations made directly on `main`, and which phase prefix wins (§1);
- `dl-159-patch-a-released-minor-on-a-release-x.y-branch-merged-forward-into-main-alongside-the-next-minor-on-main`
  — the maintenance line `release/X.Y`, the integration branch, the merge forward, a tag per line and the
  release worktree (§1, §2, §3, §6);
- `dl-185-settle-the-undecided-parts-of-the-merge-forward-from-release-x.y-into-main-and-the-checks-of-a-release-x.y-line-before-its-first-push`
  — the merge forward's colliding files, its owner and timing, and the `release/X.Y` counterpart of the
  direct-commit list (§1);
- `dl-206-where-an-element-filed-or-triaged-on-main-is-captured-and-triaged-when-a-patch-on-release-x.y-takes-its-fix`
  — which line a triage is committed on, the eligibility test of a patch, and the re-capture on the line of an
  element that exists only on `main` (§1);
- `dl-242-a-dev-loop-task-s-memory-verbs-are-committed-on-its-integration-branch-not-on-its-task-branch`
  — a `dev-loop` task's Memory and workflow records on its integration branch, the approved head merged, and
  the line levelled with its remote without a rebase (§1, §2);
- `dl-035-task-branch-sync-with-main` — staying current with `main` (§2);
- `dl-054-submit-commit-subject-bracket` — the `wf()` subject bracket (§4);
- `dl-094-one-author-identity-per-act` — whose identity an act carries (§5);
- `dl-101-id-allocation-across-refs` §1 — allocating a Memory id (§6);
- `dl-117-ai-attribution-policy` — AI co-authorship (§7);
- `dl-158-decide-whether-git-conventions-section-7-keeps-the-two-attribution-rules-task-256-wrote-beyond-dl-117-and-the-approver-s-rulings-which-team.agents-entry-signs-and-what-an-entry-without-an-email-writes`
  — which `team.agents` entry signs, and that the signing entry declares an email (§7);
- `bug-236-a-wingfoil-commit-amended-by-hand-with-a-separate-co-authored-by-paragraph-loses-its-wingfoil-version-trailer-and-reads-it-into-the-reason-block` — amending a tool-written commit (§8); the mechanism it protects is
  `dl-111-tool-signature-in-commits` (the `WingFoil-Version:` trailer) and `dl-067-reason-trailer-contract`
  (the `Reason:` block).

Do not re-open a choice here — if you believe a rule is wrong for your case, file a `decision-log`,
do not deviate. The general commit bullet of `code-quality` (conventional messages, one state change
per commit, REQ-SEC-02) stays there; this directive adds the git-specific rules on top of it.

## 1. Branches (`dl-024` rule 1, as amended by `dl-119` Q1 (b), `dl-152`, `dl-159`, `dl-185`, `dl-206` and `dl-242`; `dl-014` G2–G3)

- **The integration branch** (`dl-159` Decision 1). `main` and `release/X.Y` are the two lines: each is
  the integration branch of the work done for it, and a line is never brought up to date from the other
  (the merge forward below is the one way between them). Every other branch — `task/`, a phase branch,
  `ingest/`, `backlog/`, `fix/`, `docs/` — has one integration branch: `release/X.Y` for work on a patch of
  the released minor `X.Y`, `main` otherwise. A `dev-loop` task runs on `task/<task-id>`, cut
  from its integration branch; a workflow phase runs on its own branch, cut from its integration branch.
  Both merge into their integration branch with `git merge --no-ff`, never fast-forward, so every unit of
  work stays one revertible merge commit. The one exception is `intake/` (below), which reaches `main` by
  fast-forward.
- **One worktree per task** (`dl-014` G2; `dev-loop-rel-v0.2-plan` §2 *Branch, worktree & merge*,
  `dev-loop-rel-v0.2.2-plan` §1 *Per-task contract*). A `dev-loop` task runs in its own worktree on
  `task/<task-id>`, created at `start` and removed after the merge, before the branch is deleted.
- **No task commit in the shared working tree** (`dev-loop-rel-v0.2.2-plan` §1 *Per-task contract*).
  The main working tree is shared with other sessions, and its checked-out branch can change under a
  session that works there: no task's code, tests or notes are committed in it — a `dev-loop` task's records
  on `main` are made there, by the runner or the approver (`dl-242`) — and `git branch --show-current` is
  checked before every commit: it must name the task branch for code, tests and notes, and the integration
  branch for a task's record, or the commit is not made.
- A branch name starts with one prefix from this **closed list**; an unlisted prefix is a deviation
  to fix, not a new convention:

  | Prefix     | Meaning                                                                          |
  |------------|----------------------------------------------------------------------------------|
  | `task/`    | one `dev-loop` task: `task/<task-id>`                                             |
  | `design/`  | one lifecycle phase (`sw-life-cycle` / `release-cycle`): `design/<phase>_<version>` |
  | `ingest/`  | one ingest main (`bug-ingest`, `decision-log-ingest`, `adr-ingest`, `service-ingest`), or one `vision-change` run, which files a `change-proposal` (`dl-132`) — always `ingest/`, never `design/` |
  | `fix/`     | an out-of-band fix outside a `dev-loop` task                                     |
  | `docs/`    | a documentation-only change                                                      |
  | `qa/`      | a quality gate (e.g. the `e2e-smoke` phase)                                      |
  | `backlog/` | scheduling work (filing or re-planning tasks and bugs)                          |
  | `release/` | the maintenance line of the released minor `X.Y`: `release/X.Y` (e.g. `release/0.3`), cut lazily when its first patch is needed — from the commit on `main` that closes the minor's retrospective, or from the tag `vX.Y.0` for an urgent patch — long-lived, never deleted while the line is supported (`dl-159` Decision 1) |
  | `intake/`  | a capture-only session that files Memory elements, never code; reaches `main` by **fast-forward**, because each of its commits is already one `wf()` operation and a merge commit adds nothing to them (`dl-152` Q2 (a)) |

- **The specific prefix wins** (`dl-152` Q3 (i)). A quality-gate phase (`e2e-smoke`) runs on `qa/`, a
  documentation phase (`user-docs`) on `docs/`, and every other lifecycle phase on `design/`, although
  `e2e-smoke` and `user-docs` are `release-cycle` phases too.
- **Commits made directly on `main`** (`dl-152` Q1 (A)). This **closed list** of operations may be
  committed on `main` itself, with no branch and no merge commit, because each is one `wf()` commit
  whose subject, `Approver:` and `Reason:` already are the record (P1.7, P1.10); each may equally be
  committed on the branch of the run that makes it (an `ingest/` or `backlog/` triage):
  1. the approver's `approve` and `reject` commits — triage (`[open → triaged]`) whose `release` is a
     `main` release (a minor, or none yet) (`dl-206` Q2 (i)), a task's `[pending → backlog]`, a
     decision-log's ratification — and every record of a `dev-loop` task's run (the paragraph below,
     `dl-242`), the approver's `memory amend` of an existing element at the task's design gate and the
     `submit` and `approve` of an element a phase adds included (`dl-252` (a));
  2. the triage mechanics that follow them: `assign`, `sync`, and the `amend` of the tasks that
     absorb an approved change;
  3. the `dev-loop` coordinator's `docs(plans)` bookkeeping of a plan already merged.

  Everything else — captures, new elements, content, code — goes through a branch. A commit on
  `main` outside this list is a deviation to fix, not a new convention.

  **The counterpart on `release/X.Y`** (`dl-185` C1 (c) (i), `dl-206` Q2 (i)). The same closed list may be
  committed directly on `release/X.Y` for the elements that line owns, and those operations are never
  committed on `main` for them: they reach `main` by the merge forward (rule 4 below). The triage decides an
  element's owning line by the `release` it gives: a triage whose `release` is a patch of `X.Y` is committed
  on `release/X.Y`, directly or on an `ingest/` or `backlog/` branch cut from that line. An element is
  eligible for it only if its file has not changed on `main` since the line was cut:
  `git log --no-merges release/X.Y..main -- <file>` prints nothing (`--no-merges`, because a merge forward is
  otherwise listed for a file it does not change; `release-planning-rel-v0.3.2-plan` R8). An element that
  exists only on `main`, or changed there since the cut, is captured again on the line (`dl-206` Q1 (i)): a
  new element is added on an `ingest/` branch cut from `release/X.Y`, restating the original and citing its
  id, and the copy on `main` is deprecated, on a branch of `main`, with a `Reason:` that names the new id;
  the new element reaches `main` by the merge forward. An element that line will own is captured on a branch
  cut from it too, since `main` is never merged into `release/X.Y` (`task-290` D4 (a)). A patch's `dev-loop`
  task commits its records on `release/X.Y`, in the release worktree, and they reach `main` by the merge
  forward (`dl-242`).

  A `dev-loop` task's Memory and workflow records — `start`, `submit`, `approve`, `reject`, `park`,
  `finalize`, the `sync` of each bug its `bug:` list names, and the `workflow:` records and
  `memory add --workflow` commits of its phases — are committed on its integration branch, in that line's
  checkout, never on `task/<task-id>` (`dl-242` Q1 (a), Q3 (i)); the task branch carries the code, the tests
  and the task's body (Execution Notes, Retrospective) and never changes the task file's frontmatter: a
  change to the task file's frontmatter that a design needs (`depends_on`, `bug:`) is the approver's
  `memory amend` on the integration branch at the design gate. By `dl-252` (a), the run's records also include
  the approver's `memory amend` of an existing element at the task's design gate, its prepared edit copied into
  the line's checkout and the task branch's copy dropped, and the `submit` and the approver's `approve` of an
  element a phase adds with `memory add --workflow`; the task branch then takes the line before `red`. The
  approver's `approve` names the full sha
  of the reviewed `task/<task-id>` head; that sha is merged with `git merge --no-ff`, and `finalize` follows
  the merge (`dl-242`). The merge is never a fast-forward (`dl-014` G3, `dev-loop-rel-v0.2-plan` §2
  *Branch, worktree & merge*). `finalize` is a declared verb
  (`dl-079-wf-commit-verbs-outside-the-declared-grammar` option (A), `spec-008-cli-grammar` §2).
  `dev-loop.yaml`'s `done` declares the same order: `git.merge(to: integration_branch, ff: false)` of the
  approved head, then `element.set_state(done)` and `bug.sync_state(for_each: task.bug)` on the integration
  branch, then `git.remove_worktree`. The line's first-parent log therefore carries the task records, and
  `git log --first-parent --merges` lists its units of work (`dl-242` Q2 (b)). A task started before this
  rule finishes under the old one, its records on its branch (`dl-242` *The switch*).

- **Two release lines: merge forward, never back** (`dl-159` Decision 2–3). This is the parallel-release
  rule `dl-092` Action 3 asked for; `dl-159` supersedes `dl-092`'s option (a), the partial freeze, and
  `dl-002` point 3, for every patch from 0.3.1 on. While a `release/X.Y` is open, `main` carries the next
  minor and `release/X.Y` the patches of `X.Y`:
  1. A fix lands on the oldest affected line first; that line is then merged into `main` with
     `git merge --no-ff`. A fix needed only on the newer line stays on `main`.
  2. Never cherry-pick or rebase between lines: a cherry-picked `approve` or `reject` is a second commit
     for one transition, with an `Approver:` line the approver did not write on that line (§2).
  3. `main` is never merged into `release/X.Y`.
  4. A Memory element changes state only on the line that owns its fix, and reaches `main` by the merge
     forward, so the merge never reconciles two transitions of one frontmatter.
  5. The merge forward conflicts on two kinds of file (`dl-185` C1 (a) (i)). On the version-bearing files
     — `package.json` `version`, `server.json`, `CHANGELOG.md`, the `dl-095` pin — the resolution keeps
     `main`'s values. The `dl-095` pin (`wingfoil-released` in `package.json` and `package-lock.json`) keeps
     `main`'s value even when the merge brings no conflict on it: it is restored to `main`'s in the merge
     commit itself and recorded there (`bug-429`, `release-planning-rel-v0.3.2-plan` R8). On every versioned file both lines changed — a directive, a `.wingfoil` YAML or any
     document whose `version:` `doc-versioning` governs — the `version:` and `**Date:**` resolve to
     `main`'s, and a file whose merged content differs from `main`'s is bumped once more on `main`, in the
     merge commit itself, by a numeric increase and with the merge's date. Both resolutions are recorded in
     the merge commit. That bump is what lets the merge forward pass `test/lint/version-bump.test.ts`, with
     no change to either the test or its helper (`dl-185` C1 (d) (ii)): during the merge, that pending-change
     gate judges the change strictly against `main`'s `version:` at `HEAD`. The governance check's `config`
     rule, which compares the pushed range, is satisfied by the same bump in the merge commit.
  6. **Who, when, where** (`dl-185` C1 (b) (i)). The merge forward is run once per patch, by the
     coordinator of the patch's `release-publishing`, as that phase's last step, after the patch tag (§3),
     in a worktree of its own on `main`: a detached worktree at `main`'s head, since `main` is checked out
     in the shared working tree — never the shared working tree or the release worktree. A conflict it
     cannot resolve trivially is aborted, recorded, and resolved by a developer, as §2 does for syncs.
     The step is `release-publishing`'s `merge-forward` phase (`optional: true`, role `tech-lead`,
     `approval: { by_role: approver }`; `bug-428`, `release-planning-rel-v0.3.2-plan` R8). After
     `mark-released` the approver records it with `workflow finalize`, the go-ahead, and the run's plan is
     ended and merged into `release/X.Y`, which is pushed, so `main` receives the `done` plan
     (`release-publishing-rel-v0.3.1-plan` D6). Then, with the shared working tree's `main` at
     `origin/main`: (1) `git fetch origin`, `git worktree add --detach <path> origin/main`, `npm ci` and `npm run build` there;
     (2) there `git merge --no-ff --no-commit origin/release/X.Y`, rule 5's resolutions (the `dl-095` pin
     restored to `main`'s), and the merge commit with both written in its message; (3) there
     `npx jest test/lint/version-bump.test.ts` and `node scripts/check-governance.cjs --base origin/main`;
     (4) there `git push origin HEAD:main`; (5) back in the shared working tree
     `git merge --ff-only origin/main`, so the local `main` is the merge commit and the next merge into it
     does not diverge from `origin/main`, then `git worktree remove <path>`. A gated finding of step (3) stops
     the merge forward unless the approver accepted it before (`bug-448`): each accepted finding is named — its
     sha, its check and the record of its acceptance — in the `--reason` of the `merge-forward` phase's
     `workflow finalize`, the go-ahead, which precedes the merge. The check is still run, and any other gated
     finding aborts the merge forward: the merge commit is not pushed, the worktree is removed, and the finding
     is recorded in the run's plan. A minor has no merge forward:
     its integration branch is `main`, and the approver records the phase with `workflow finalize`, the
     `--reason` saying so (`spec-017` §4.10: an optional last phase is never skipped). The push of step (4)
     runs the detached worktree's own pre-push hook, the `main` line's, over the pushed ref (§9, `task-377`).
- **One clone, a long-lived worktree for the maintenance line** (`dl-159` Decision 5, `dl-101` §2 (a)).
  `release/X.Y` is worked in a long-lived worktree of this clone (e.g. `.wf2-wt/release-0.3`), kept while
  the line is supported — never a second clone. Worktrees of one clone share `refs/heads`, so
  `memory add`'s allocator sees the other line's `add` commits at once; a second clone sees them only
  after a push and a fetch.

## 2. Staying current (`dl-035`, `dl-159`, `dl-242`)

- Bring a branch up to date with `git merge --no-edit <integration branch>` (§1: `main`, or
  `release/X.Y` on the maintenance line), run from inside its own worktree — never from the other line: a
  fix reaches `main` only by the merge forward (§1). **Never rebase a branch that carries `wf()`
  commits**: a rebase rewrites the approve/reject records the audit trail is made of (P1.2, P1.7, P1.10).
  The line itself is brought level with its remote only by `git merge --ff-only`, and a refused push of the
  line is integrated by a merge, never by `git pull --rebase`, since the line carries every task's records
  (`dl-242` Q4 (iii)).
- A task branch merges its integration branch at two points: when the task **resumes** — after a reject
  or a park, and after `dev-loop`'s `done` fallback — before any `red` work; and again **before
  re-submitting**, if it has moved since. In `dev-loop` the first is
  run by the developer at the start of `red`, before `tester` writes a test; the second is the last action
  of `refactor`, so `refactor`'s checks and the review gate measure the tree that will exist after
  the merge, and `review` itself never merges.
- The developer runs both merges and resolves their conflicts; `tester` never resolves a conflict in
  implementation files. A conflict is never force-resolved: one that is not trivially resolvable is
  aborted and recorded in the task's Execution Notes, and the developer then resolves it — at `red`'s
  merge before `tester` starts; at `refactor`'s merge, when it cannot be resolved there, the task returns
  to `red`, since the conflict may touch `red`'s frozen tests.

## 3. Tags (`dl-024` rule 2, as amended by `dl-074-tag-must-be-on-pushed-main` and `dl-159` Decision 4)

A minor tag `vX.Y.0` is created on `main`, after the release's last phase branch has merged **and after
`main` has been pushed to `origin`**. A patch tag `vX.Y.Z` (Z ≥ 1) is created on `release/X.Y`, after the
patch's last phase branch has merged into it **and after `release/X.Y` has been pushed to `origin`** —
`dl-074`'s pushed-ref precondition, extended to the maintenance line. A version tag is never created on a
phase branch. The publish gate checks the pushed-line part of this rule, not which line a tag belongs
to: the tagged commit must be an ancestor of `origin/main` or of
`origin/release/X.Y`, `X.Y` being the tag's own major.minor, one rule for every `vX.Y.Z` (`task-265`;
`spec-015` §4 as `task-267` amends it).

## 4. Commit subjects (`dl-054`; code commits: `dev-loop-rel-v0.2-plan` §2)

- Subjects take the form `wf({type}): {verb} {ids}`.
- `approve`, `reject` and `deprecate` end in a `[{from} → {to}]` bracket, written with `→` as in
  `spec-004-mcp-surface-contract` §4.3. `add` and `submit` carry no bracket.
- The verbs are a closed, declared list — `add`, `submit`, `approve`, `reject`, `deprecate`,
  `start`, `finalize`, `sync`, `amend`, `park`, `resume`, `assign` — each with its bracket rule and emitter
  (`dl-079-wf-commit-verbs-outside-the-declared-grammar` option (A), `spec-008-cli-grammar` §2).
- **Records that are not Memory operations** take a subject of their own, outside the `wf()` grammar, so
  `memory history` and the governance check never read them as Memory operations:
  `workflow: finalize <instance> <key>` (a phase record, `spec-017` §7.9),
  `workflow: adopt <instance> <key> <type>:<id>` (an adoption, `spec-017` §7.11, `dl-187`),
  `workflow: rekey <instance-id> <from> <to>` (a rekey, `spec-017` §7.12, `dl-187` C5) and
  `agent: record <run-id>` (`spec-016` §4.4). Each is written by its command; the first three are empty commits.
- **Code commits on a task branch** (`dev-loop-rel-v0.2-plan` §2 *Commits*). A commit that is not a
  Memory operation takes the subject `test|feat|fix|refactor|docs({module}): {task.id} — <summary>`:
  `test` for `red`'s failing tests, `feat` or `fix` for `green` (a `fix` cites the bugs it closes, in
  parentheses), `refactor` for `refactor`, `docs` for documentation and the task's own Execution Notes.
  `{module}` is the `dna.yaml` module or area the change belongs to: e.g. `mcp`, `memory` (also
  `docs(memory)` for the Execution Notes), `docs`, `lint`. A fix made at review is a `fix` commit.

## 5. Identity (`dl-094` (ii))

Never write `user.name` or `user.email` with `git config` inside the repository or any of its
worktrees: inside a worktree it writes the configuration every worktree shares. A command that needs a
throw-away identity runs in a throw-away repository outside this one and passes the identity for that
command only — `GIT_AUTHOR_NAME` / `GIT_AUTHOR_EMAIL` / `GIT_COMMITTER_NAME` / `GIT_COMMITTER_EMAIL`
in its environment, or `git -c user.email=… commit`. Which identity a real act carries is `dl-094`'s
rule; this clause only keeps a test identity from leaking into it.

## 6. Allocating a Memory id (`dl-101` §1)

`memory add` allocates the number. When an id is allocated, by the verb or by hand:

1. **Fetch, then scan every ref.** `git fetch --all --prune` first: `git branch -a` lists only the
   remote-tracking refs already fetched. The number is the highest found in the type's directory
   across every ref, plus one.
2. **Push the `add` commit at once**, on its branch, so the next session's scan sees it. Until it is
   pushed, the id is only a local proposal. While a `release/X.Y` is open this is mandatory on both
   lines, `main` and `release/X.Y`, not a recommendation (`dl-159` Decision 5).
3. **Re-scan immediately before merging.** On a collision, the element pushed later yields and is
   renumbered on its own branch, with a commit that names both ids; its `add`/`submit` history is kept.
4. **Cite no id before its element exists.** A draft, a data file or a plan refers to "the
   decision-log this proposes", never to a number, until `memory add` has created the file.
5. **Agents do not allocate in parallel worktrees.** They report the elements they propose, and one
   orchestrating session files them.

## 7. AI attribution (`dl-117` Q1 (B), Q2 (c); `dl-158` Rule 1 (a), Rule 2 (ii))

- **Which commits.** Every commit whose content an agent produced, in whole or in part, carries AI
  co-authorship, **except approval commits** — `approve`, `reject`, `amend` and every `workflow:` record with an
  `Approver:` line: those record the approver's decision and carry no AI co-author, because agents never run them;
  the approver runs them from their own terminal, and the verbs refuse an agent's session with `E_AGENT_CONTEXT`
  (`dl-212` D1, `spec-018` §3; `dna.yaml` declares every agent `approval_authority: false`). Every commit an
  agent caused carries the two trailers, whoever writes it: `wingfoil` on the commits it writes in an agent's
  session (`spec-018` §2.1), the agent on a commit it makes with `git commit`.
- **The script runner's own commits** (`wingfoil-cli` §6; the design gate of 2026-12-16, D3 (a), `task-428`). Some
  commits the script runner writes carry no agent pair, on purpose: no launched agent produced them. They are the
  records it writes before a launch (a task's `start`, the bug syncs of `start` and of `red`), its scripted
  integration, and the approver's gate decisions. A record is written by the line's agent identity and is
  recognised by the body line `Written by the runner (directive runner).`, which ends its body; the scripted
  integration's merge is recognised by its subject `merge: <id>`; a gate decision by the gate's commit form: a
  `docs(notices):` commit of the notices file; a `runner: decision <id> approved` or `runner: decision <id> rejected`
  commit of the notices file, which rules a decision a step asked for, with the body lines `Question:`, `Run:`,
  `Ruling:`, `Approver:` and `Reason:`, its `Approver:` line carrying the git author's name only; or an approval
  commit, with its `Approver:` line, that the gate's CLI writes. After an agent's launch
  (`co_author.runner_commits` in `config/runner.yaml`), the commits the script runner writes itself for the step
  carry that agent's pair. A commit the CLI writes for the step (the `memory submit` after an accepted review, a
  `workflow finalize`) is amended to carry it only when it is the one commit made since that command began and holds
  no `Co-Authored-By:` or `AI-Model:` line yet; when the CLI wrote more than one commit, the script runner leaves
  them as written and logs it. The governance check (`scripts/check-governance.cjs`, §9) stays as it is: it judges the
  `Co-Authored-By:` lines a commit holds and requires none.
- **Which name.** The `Co-Authored-By:` identity is the agent entry declared in `dna.yaml`
  `team.agents`, written as its `name` and `email`: `Co-Authored-By: <name> <<email>>` (`bug-240`).
  A separate `AI-Model:` trailer, in the same trailer paragraph, carries the model identifier the
  running agent reports — the `--ai-model` value or `WINGFOIL_AGENT_MODEL` on a commit `wingfoil` writes, and
  `not-reported` when the agent reports none (`spec-018` §2.4). A commit an agent co-authors ends with this trailer paragraph, the values read from
  `dna.yaml` (`wingfoil dna show team`), never typed from memory:

  ```
  Co-Authored-By: <team.agents name> <<team.agents email>>
  AI-Model: <the model identifier the running agent reports>
  ```

- **Which entry signs** (`dl-158` Rule 1 (a)). On a commit `wingfoil` writes, the first rule that applies
  decides (`spec-018` §2.3): `--co-author <name>`; else a non-blank `WINGFOIL_AGENT`; else the entry whose
  `adapter` is the built-in adapter of the vendor marker (`CLAUDE_CODE_CHILD_SESSION` → `claude-code`,
  `CODEX_SANDBOX` → `codex-cli`); else the first entry, with the body line `Attributed to the first team.agents
  entry, <name>: no entry is named for this agent.` and the warning `W_AGENT_ENTRY_GUESSED`.
  The entry `agent execute` launches signs that agent's
  commits: its `adapter` resolves it (`spec-016`). A hand session signs with the entry whose `name` is
  the agent's own; when no entry has that name, it signs with the first entry and says so in the commit
  body, naming the entry it used.
- **The signing entry declares an email** (`dl-158` Rule 2 (ii)). Every commit an agent co-authors keeps
  its `Co-Authored-By:` line (`dl-117` Q1 (B)); there is no form of it without an address. `dna.yaml`
  refuses an entry that declares an `adapter` but no `email`. A hand session whose signing entry has no
  `email` declares one first (`wingfoil dna update team.agents.<name> --entry-email <address>`, its own
  commit) and only then commits. An entry that signs nothing yet may still omit it (approver ruling F1).
- **Which email** (approver ruling F1, `task-256`; the design gate of 2026-12-21, D3, D4, `task-429`). This project
  traces every agent under one account of its own, the machine account (the service `svc-024`): the address of the
  `team.agents` entry `Claude Code` in `dna.yaml` `team.agents`, read there and never written here. A machine
  account is written in GitHub's id-qualified noreply form `<id>+<login>@users.noreply.github.com`, or is any
  address the project owns. `dna.yaml`
  refuses a bare `<login>@users.noreply.github.com`: an unregistered login can be claimed by anyone, who
  would then be credited with every commit naming it. It also refuses, through the same rule, every
  identity the attribution audit rejects (`bug-261`): an empty or blank `name`, and an `email`
  on an RFC 2606 reserved top-level domain (`.test`, `.example`, `.invalid`, `.localhost`), on one of its
  reserved second-level domains (`example.com`, `example.net`, `example.org`) or a subdomain of one (`bug-193`),
  or carrying git's guessed `.(none)` domain.
- **One signature, by commit kind** (the design gate of 2026-12-21, D4, D5 (b), `task-429`). From the adoption, the
  commit that removed the old entry from `dna.yaml` `team.agents` (the one `config/runner.yaml` `sync_checks`
  names), every agent signs as its tool: every commit descending from it carries this signature, the merge of
  `task-429` into `main` included, while `main`'s commits made in parallel do not descend from it and are not held
  to it; the entry name is held only in `dna.yaml` `team.agents` and `config/runner.yaml` `lines.trunk.agent`, and
  the model only on the `AI-Model:` line.
  - *An agent's commit*, a hand commit or one `wingfoil` writes in an agent's session: authored by the approver or
    by the machine account, it ends with `Co-Authored-By: Claude Code <<its team.agents email>>` and `AI-Model:`.
  - *The script runner's commits*: the records it writes before a launch and its scripted integration are
    authored by the line's agent entry on the machine account and carry no pair; the commits it writes for a step
    after a launch carry the launched agent's pair (above).
  - *The approver's own commits*, written without an agent: authored by the approver, with no pair.
  - *Approvals*, every commit with an `Approver:` line: no agent pair, whoever writes them.
  - Never half a pair, and no co-author but a `team.agents` entry on the machine account.

  `scripts/check-signature.cjs --since <the adoption commit>` checks the rule on the commits descending from it,
  reading the machine account and the approvers from `dna.yaml`, and `config/runner.yaml` `sync_checks` runs it
  before every push `sync.mjs` makes (`wingfoil-cli` §6). The rule is the one the script runner's maintainers sent.
- **Who applies it.** `wingfoil` writes the two lines itself on every commit it writes in an agent's session,
  after `WingFoil-Version:`, and an agent never adds them again to such a commit. Hand sessions — an agent
  writing commits with `git commit` — apply this section
  from `task-256-give-team.agents-an-email-and-state-the-intake-prefix-and-on-main-operations-in-git-conventions`'s
  merge on, in place of the model-named trailer they wrote before. A commit written by `wingfoil`
  keeps its `WingFoil-Version:` trailer and takes these two in the same paragraph (§8). An amend the approver
  writes carries no co-author; an agent's credit, if any, goes in its `Reason:` prose (`spec-018` Process Notes).
- **Past commits are not rewritten.** The policy applies from `dl-117`'s ratification. `agent execute`
  carries this rule to the agents it launches (approver ruling R20, `release-planning-rel-v0.3-plan`).

## 8. Amending a tool-written commit (`bug-236-a-wingfoil-commit-amended-by-hand-with-a-separate-co-authored-by-paragraph-loses-its-wingfoil-version-trailer-and-reads-it-into-the-reason-block`)

A commit written by `wingfoil` ends with a `WingFoil-Version: <semver> (<sha>)` trailer paragraph
(`dl-111-tool-signature-in-commits`). The same paragraph carries the workflow trailers when a step wrote
the commit — the other `WingFoil-*` trailers: `WingFoil-Instance:` and `WingFoil-Step:` on a `memory add
--workflow … --step …`; `WingFoil-Phase:`, `WingFoil-Instance:` and `WingFoil-Element:` or `WingFoil-Item:` on a
`workflow finalize` record; `WingFoil-Instance:`, `WingFoil-Step:` and `WingFoil-Adopted:` on a `workflow adopt`
record; `WingFoil-Instance:`, `WingFoil-Rekey-From:` and `WingFoil-Rekey-To:` on a `workflow rekey` record. To add a trailer to such a
commit by hand — one it lacks: an agent's `Co-Authored-By:` and `AI-Model:` are already there when an agent ran
the command (§7) —, amend with `git commit --amend --no-edit --trailer "<Key>: …"`, which joins the existing trailer paragraph. Never add a new paragraph after it: the trailer paragraph
would no longer be the last one, so a reader of the `Reason:` block (`dl-067-reason-trailer-contract`)
would take the `WingFoil-Version:` line into the reason, and the workflow deduction, which reads only the
final paragraph (`%(trailers:only)`), would lose the element's link to its step or the phase record. Two
limits:

- **Only a commit not yet pushed.** Amending a pushed `wf()` commit rewrites an audit record, which §2
  forbids.
- **Never an approval commit** (`approve`, `reject`, `amend`, a `workflow:` record with an `Approver:` line). §7
  excludes them from AI co-authorship, so there is no trailer to add.

## 9. Checks on pushed commits (`dl-103` §1)

- **CI is the enforcement point.** `.github/workflows/governance.yml` runs
  `scripts/check-governance.cjs` over every range pushed to `main` or to a `release/X.Y` line and every
  pull request into either (`task-267`). The script runs `wingfoil verify` on the code build (`node dist/cli.js
  verify`, `spec-020` §6) for the checks WingFoil ships, and adds this repository's three: `config-version`,
  `plan-retrospective` and `co-author-identity` (`spec-020` §4.12). The shipped checks are §4's subject and
  bracket, `body`, `authority`, `state`, `verb-edge`, `status-outside-wf`, `supersedes-pair`,
  `approval-agent-trailer`, `workflow-record-authority`, `trailer-paragraph`, `carries-content`, `subject-id` and
  `approver-line` (`task-377`). Together they
  check §4's `wf()` subjects and brackets (not its code-commit subjects), the `Reason:`/`Approver:`
  shape (`dl-067`), approval authority (§5, `dl-094`), state legality and the verb each transition
  uses, status changes outside a `wf()` operation (`dl-139`), a deletion of a Memory document included
  (`bug-319`), an approve whose `supersedes:` target is neither `superseded` at `HEAD` nor entered `superseded`
  at the approve or after it (`bug-218`, `bug-319`: a later `deprecate` does not undo a completed pair), a `sync`
  across a reject edge that cites no reject of the synced element or of an element listing it (`bug-319`), a
  `wf()` subject naming a short form of the document's id, or an id no document of the commit has (`subject-id`,
  `spec-008` §7, `bug-458`), and §7's exclusion of approvals from AI co-authorship (`bug-307`,
  widened by `spec-018` §4 to the rule `approval-agent-trailer`), enforced as: a commit with an `Approver:` line —
  `approve`, `reject`, `amend` and every `workflow:` record that has one — carries no `Co-Authored-By:` and no
  `AI-Model:` line at all, anywhere in the message, whoever it names; an `Approver:` line on a `workflow: finalize`, `workflow: adopt` or `workflow: rekey`
  record, when it has one (`bug-444`), held to the same `Approver:` grammar and the same authority as an
  approval; a record that has none is a finding when it is a `workflow: finalize` of a phase that declares
  `approval:` in the workflows committed before it, or a `workflow: rekey`, the records whose command writes one
  (`bug-467`); an `Approver:` line on any other commit — a configuration-scope `wf()` commit, an `agent: record`,
  a code or documentation commit, a merge — held to the same grammar and authority (`approver-line`, `bug-467`);
  and a `WingFoil-*` trailer outside the commit's final paragraph (§8, `bug-391`), on every non-merge commit,
  any key in any letter case, because the workflow deduction reads only that paragraph; and, on every commit, merges
  included, except a non-merge commit with an `Approver:` line (the agent-trailer rule's), the rule `co-author-identity` (`bug-475`, `bug-535`): each `Co-Authored-By:`
  line of the final paragraph is `Name <email>` and names a `team.agents` or `team.members` entry of the
  `.wingfoil/dna.yaml` committed before the commit (its first parent) or, with `--base`, of the one committed at the
  base (`bug-617`: a branch cut before the entry was declared), the name exactly and the email in any letter
  case — so a runtime-injected name such as `Claude Opus …` fails, and a `dna.yaml` change cannot legitimise its own
  commit; an entry declared and used on an older branch inside one unpushed range is still a finding, so push the
  declaration first, or merge the integration branch before signing with it (that merge's first parent does not declare
  the entry, so the merge itself cannot sign with it) — and the paragraph carries no two `Co-Authored-By:` lines naming the same co-author (the name exactly, the email
  in any letter case) and at most one `AI-Model:` line (§7, §8); a merge's lines starting `#` — the `# Conflicts:`
  block a conflicted merge keeps under `--cleanup=whitespace` — are dropped before its final paragraph is read, as
  git's trailer reader does (`bug-540`). With `--base` only (CI passes it), it also checks the version bump of the four versioned
  config files over the range (`bug-249`); a whole-history run has no range and does not judge it. Each rule
  fails only commits after the one that introduced it; older history is reported, never rewritten (§2, §8).
  Beside it, a warn-only lint (`scripts/lint-claims.cjs`, `dl-097` §2 (b)) annotates claims with no command in
  the Execution Notes sections (`## Execution Notes`, `## Triage & Execution Notes`, each alone or followed by
  blanks and then `—` or `(`, as `## Execution Notes — review pass (…)`) of the Memory documents the
  range changed (`bug-319`); a file named to it is read whole.
- **Branch protection makes it binding.** Requiring the `governance` status on `main` is a repository
  setting only the approver changes (`dl-103` §1 (C)), recorded as a `service` element.
- **The pre-push hook is required** (`dl-103` §1 (B) as amended, `dl-190` (a)). Every clone installs it once,
  with `npm ci`, `npm run build` and `npm run setup:hooks` (`CONTRIBUTING.md`): `scripts/install-hooks.cjs` runs
  `git config core.hooksPath .githooks` in the clone's local configuration when no hooks path and no hook of the
  clone's own is set, and otherwise names what is set and changes nothing. `.githooks/pre-push` then runs the same
  check over the commits about to be pushed, and refuses the push when a gated finding is found or when `dist/` is
  not built (`npm run build`), since the check cannot run without it. It checks every pushed ref, whatever `HEAD`
  is (`bug-319`): a ref whose tip is `HEAD` on this checkout, any other in a temporary worktree at its tip with no
  files checked out, removed afterwards; a deletion is skipped. A ref whose local sha names no object in the clone
  refuses the push, and a ref whose object is no commit and peels to none (a tag of a tree or a blob) is skipped,
  having no commit to check; each prints one stderr line naming the ref. Each worktree runs its own checkout's hook and
  script (`core.hooksPath` is the relative `.githooks`), so a push from a worktree of another line runs that
  line's hook, and a ref of another line pushed from a `main`-line worktree is checked with the `main` line's
  script and build. `git push --no-verify` skips it and is never
  used to push past a finding. The hook is per clone, so it never replaces CI. In this repository's worktrees the
  setting is shared configuration: the approver runs `npm run setup:hooks` once in the shared clone, and agents
  never run it.
- **The hook's base** (`dl-185` C3 (i), `bug-417`). For a remote ref that already exists the hook checks from the
  commit it replaces. For a new remote ref it takes its base from the line the branch was cut from (§1): the
  merge-base of the pushed tip nearest to it among the tracking refs of the remote being pushed to — its `main` and each
  of its `release/X.Y` (local tracking refs, no fetch, read only when `git remote` lists the remote, so a push to
  a URL has none; the pushed ref's own tracking ref is skipped; a tie keeps `main`). For a push to `origin` that is
  `origin/main` for a branch of `main`, `origin/release/X.Y` for a branch of a patch line, and `origin/main` for a
  new `release/X.Y` itself. CI has no range on a branch-creating push and checks the whole history; the
  difference is accepted, because CI stays the enforcing check.
- **The tag waits for the required check** (`dl-190` (c)). `release-publishing`'s `tag` step pre-checks
  `governance-check-passed`: `scripts/wait-governance-check.cjs` polls the `governance` check run of the pushed
  integration branch's head (`gh api`) and passes only once it has completed with success.

> Source: `dl-119-a-git-conventions-directive` (Actions 2–4), `dl-117-ai-attribution-policy` (Action 2),
> `dl-158` (Action 2), `dl-159` (Action A1.6, §1–§3, §6), `dl-185` (C1, §1), `dl-206` (Q1 (i), Q2 (i), §1),
> `dl-101-id-allocation-across-refs` (Action 2),
> `dl-103-governance-enforced-outside-the-agent` §1 (§9), `dl-185` C3 (i) (§9, the hook's base), `dl-190` items 2 (a)
> and 2 (c) (§9, the required hook and the tag's wait). Features P3.5, P3.7; REQ-SEC-01 (every state change
> carries a git identity), REQ-SYS-08 (bindings by role).
