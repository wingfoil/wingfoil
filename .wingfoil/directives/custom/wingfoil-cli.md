---
id: wingfoil-cli
name: "Which WingFoil build runs which command in this repository"
type: directive
kind: custom
title: "Which WingFoil build runs which command in this repository"
tags: [custom, process, cli, determinism]
scope: global
version: "2.3"   # 2.2 §6: the continuous loop of the script runner 1.2.30 — one `--watch` launched by the approver, a halt resumed with `--resume` while the loop stays up, a daily restart under `loop.max_hours: 24`, the push through `sync.mjs` and its `sync_checks` — and the review's reject by the workflow's fallback, closed by the approver's `gate.mjs --element <id> --reject` (the design gate of 2026-12-21, D1, D2 (b), D5 (b), task-429), and `dev-loop.done`'s first run under the agent integration on the first real task taken to approved after the adoption (D6); 2.1 §6: only `dev-loop.done` stays in `launch.manual`, a hand step until a version of the script runner writes its records under the agent integration; `dev-loop.start`, `design` and `review` are back in `launch.allow` with the script runner 1.2.26 (the design gate of 2026-12-16, D1 (b), task-428); 2.0 §6: the launch.manual stopgap for dev-loop.start, design, review and done until the next adoption of the script runner (dl-248's revision of 2026-12-14, task-427); 1.9 §6: the script runner's section, the runner directive its common files cite, with D7's exception to §1 (dl-248 D5, D7, task-385); 1.8 §1: `verify` runs on the code build until the pin has it, and the governance script always runs it on the code build, so it is not a pinned-build read (spec-020 §6.3, OQ-6 (a), task-365); 1.7 §3: the tag is added later only by a memory amend the approver runs from their own terminal, never by an agent; §2: approvals, rejections and amendments are the approver's own, never an agent's (spec-018 §3, task-367); 1.6 §2: a form the pinned build cannot read is used at once and declared before red (dl-205 Q2 (ii), task-348) (prev 1.5 §1: the pin is per line (dl-159 A2 item 5): a line whose pin is 0.3.1 or later runs the workflow reads on the pinned build, a line still pinned at 0.3.0 on the code build; main moved its pin to 0.3.2 at v0.4 planning (release-planning v0.4) (prev 1.4 §1: the pin is 0.3.1, which reads the `manual: true` check binding, so the workflow reads and the `wingfoil://workflows` Resources are back on the pinned build; `workflow adopt` and `rekey` named with the workflow commands that write a commit (release-planning v0.3.2, advance-pinned-build to 0.3.1) (prev 1.3 §1: while the pin is 0.3.0 the workflow reads run on the code build, because 0.3.0 refuses the `manual: true` check binding (`dl-172` (a), task-298), until the pin reaches 0.3.1 (prev 1.2 §1: the workflow reads (`workflow list`, `show`, `next`, `status`) return to the pinned build, which reads this repository's `{ type, path }` produces from 0.3.0; the workflow commands that write a commit (`start`, `finalize`, `end`, `create`, `remove`) stay on the code build with the Memory operations (release-planning v0.3.1, advance-pinned-build to 0.3.0) (prev 1.1 §1: the workflow commands, `workflow list` included, run on the code build (the pinned 0.2.2 refuses this repository's `{ type, path }` produces); a fix reaches the code build of its integration branch, `main` or `release/X.Y` (task-252, dl-159; approver ruling 2026-10-17))))))
ref: [P3.5, P3.7, REQ-SYS-08]
---

# Directive — Which WingFoil build runs which command in this repository

**Date:** 2026-12-21

Custom WingFoil rule. Applies to **every role**: whoever runs a `wingfoil` command in this repository —
a `developer` submitting a task, the `approver` whose approve commit is written by a verb, a
`facilitator` capturing a retrospective, an agent reading through MCP. Bound in `roles.yaml` `global:`
(`dl-163-consumer-projects-feedback-sources-and-the-feedback-loop` S3e).

Ratified as `dl-163` S3e (`ready`), which makes a directive of the `dev-loop-rel-v0.3-plan` ruling of
2026-09-30 ("Which build runs the Memory operations") and builds on
`dl-095-which-wingfoil-build-develops-wingfoil` (the pin, and Q3's procedure). This directive is where
they are met; the decision-logs are where they are argued. Do not re-open a choice here — if you
believe a rule is wrong for your case, file a `decision-log`, do not deviate.

## Who this reaches

This directive reaches an agent executing under any role of **this repository's own**
`.wingfoil/roles.yaml` — `wingfoil/wingfoil`, the repository WingFoil is developed in — which
auto-loads it (P3.6). It reaches nobody else, by design: this repository is the only one that can
run WingFoil from its own source, so the rule has no meaning in a project scaffolded by
`wingfoil init`, and it is not a candidate built-in directive.

## 1. Two builds, each for its own job

| Job | Build | How it is run, from the repository root |
|-----|-------|------------------------------------------|
| **Memory operations** — `memory add`, `submit`, `approve`, `reject`, `deprecate`, `amend`, `park`, `resume`, and every other verb that writes a `wf()` commit — and the **workflow commands that write a commit** (`workflow start`, `finalize`, `end`, `adopt`, `rekey`, `create`, `remove`) | the **code build**, compiled from this checkout | `npm run build`, then `node dist/cli.js <command>` |
| **Read commands** — `dna show`, `paths`, `directives list`, `memory search`, `memory history`, `workflow list`, `show`, `next`, `status` — and **MCP** | the **pinned build**, the devDependency `wingfoil-released` | `npm run -s wingfoil -- <command>`; the MCP server `.mcp.json` registers (`npm run check:mcp`) |

- **Why the code build for Memory operations.** This repository is the only one that can run WingFoil
  from its own source, so a fix merged into the integration branch (`main`, or `release/X.Y` on a
  maintenance line, `git-conventions` §1) is used for the Memory operations of that line as soon as it lands.
  Run it from the worktree you are working in, after `npm run build`, so the build is the code of that
  worktree.
- **The workflow commands split as the Memory operations do.** Those that write a commit (`start`,
  `finalize`, `end`, `adopt`, `rekey`, and `create` / `remove`, which write `wf(workflow)` configuration commits) run on the
  code build, for the reason above; those that only read (`list`, `show`, `next`, `status`) run on the
  pinned build, for the reason below. Until the pin reached 0.3.0 every workflow command ran on the code
  build, because the pinned build could not load this repository's `{ type, path }` produces (`dl-104` D3);
  the `pinned-build` search of §3 lists the closed bug that recorded it. The same exception held while the pin
  was 0.3.0, which refuses the `manual: true` check binding (`dl-172` (a)): on a line whose pin is 0.3.1
  or later the reads are back on the pinned build and `npm run check:mcp` declares no known read failure;
  a line still pinned at 0.3.0 runs them on the code build.
- **Why the pinned build for the reads and MCP.** They answer as the build WingFoil's users have
  (`dl-095` Q1 (a), Q2 (i)), so the pinned build's surprises surface here, where they can be filed.
- **Which version is pinned** is what `package.json` declares for `wingfoil-released`
  (`grep -n wingfoil-released package.json`), and `npm run -s wingfoil -- --version` prints it. This
  directive names no version: it would go stale at the next pin advance.
- **The pin is per line** (`dl-159` A2 item 5, `release-planning`'s `advance-pinned-build`): `release/X.Y`
  pins a published `X.Y.z`, `main` the newest published version of the release-line, and a merge forward
  keeps `main`'s pin (`git-conventions` §1 rule 5). Two lines can therefore pin different builds at once —
  `release/0.3` moved to 0.3.1 while `main` stayed at 0.3.0 until v0.4's planning — so read the pin of
  the branch you are on, never another line's, before choosing the build for a read.
- **`verify` is not a pinned-build read.** `wingfoil verify` (`spec-020`) only reads, but it runs on the **code
  build** until the pin has it (it first ships in 0.4.0), and `scripts/check-governance.cjs` — CI, the pre-push hook,
  `npm run check:governance` — always runs it on the code build, `dist/cli.js` of the checkout, after the pin advances
  too (`spec-020` §6.3, OQ-6 (a) for v0.4, open again at the first pin advance past 0.4.0): the build that writes the
  Memory operations judges them, and a check and its writer change in the same task.
- **Never `npx wingfoil`.** Once `dist/` is built it runs this checkout's own CLI, so the command no
  longer says which build it is.

## 2. Verb or hand procedure

- **Where the build in use has the verb, the verb is used.** A step is not done by hand because doing it
  by hand is quicker.
- **Where it has none, the declared hand procedure is followed:** the `wf()` commit, one operation and
  one element type per commit, in the format the verbs write — subject per `git-conventions` §4, the
  `Reason:` block per `dl-067-reason-trailer-contract`. Approvals, rejections and amendments are the
  approver's own, run from their own terminal; an agent never writes one, by verb or by hand (spec-018 §3).
- **A defect that blocks a step** follows `dl-095` Q3: move the pin forward to a published build that
  fixes it; if none exists, do the step by hand for that occurrence, record the workaround in the active
  plan's Execution Notes, and file the defect through `bug-ingest`.
- **A read the pinned build cannot run** is run with the code build only when a `pinned-build` bug (§3)
  records that it cannot, and the note that reports the read names that bug.
- **A form the pinned build cannot read** is used at once, declared (`dl-205` Q2 (ii)): a task that gives a
  `.wingfoil/` file a form the pinned build does not load, and uses it in this repository's configuration,
  declares the break at `dev-loop`'s `design`, before `red` — a `pinned-build` bug filed through
  `bug-ingest`, the `KNOWN_READ_FAILURES` entries of `scripts/check-mcp-registration.cjs` and the §1
  exception — and the pin advance that reaches a build reading the form removes all three.

## 3. The pinned build's surprises live in bugs tagged `pinned-build`

- Every behaviour of the pinned build that a session here would not expect — a refusal, a wrong answer,
  a file it cannot read — is a `bug` whose `tags:` carry `pinned-build`. The tag is added when the bug is
  filed, or later by a `memory amend` the approver runs from their own terminal: an agent may prepare the
  edit, never run the verb.
- **This directive points to the tag; it does not list the surprises.** Each surprise has one record,
  closed by the element that fixes it. Read them with
  `npm run -s wingfoil -- memory search --type bug --tag pinned-build`.
- A surprise stops applying when the pin reaches a published build that ships its fix — the release the
  bug's fix is delivered in — not when the bug is closed: a fix merged into its integration branch reaches
  the code build of that line at once and the pinned build only at the next pin advance.

## 4. Re-checked at every pin advance

`release-planning`'s `advance-pinned-build` phase re-checks this directive whenever it moves the pin:
it reads the `pinned-build` bugs against the new pinned build, notes which surprises the new build no
longer shows, and confirms the table in §1 still holds — a read that §2's last clause sent to the code
build goes back to the pinned build once the surprise is gone. A change to this directive is its own
commit, after the switch commit, which changes only `package.json` and `package-lock.json`.

## 5. No inbox here

Consumer projects keep their notes about WingFoil in a versioned inbox (`dl-163` R1). This repository
keeps none: a WingFoil defect found here goes straight to `bug-ingest`, reproduced in this repository
as every bug is.

## 6. The script runner

This section is the `runner` directive the script runner's common files cite (`dl-248` D5). It holds the rules
this repository sets for the script runner, which drives `release-cycle` on one line, `trunk` (`main`, `rl-v1`),
in series. Its settings are `config/runner.yaml`; this machine's paths are `config/runner.local.yaml`, never
committed, whose shape `config/runner.local.example.yaml` holds with placeholders. Committed text names a local
folder only by a placeholder (`<runner home>`, `<line checkout>`, `<worktree>`), and the runner only as "the
script runner".

- **What the line runs** (`dl-248` D4). Each phase of `release-cycle`'s sub-workflows is launched, gated or
  excluded. A launched phase is run by an agent the script runner starts. A gated phase is held for the approver,
  because it declares `approval: { by_role: approver }` or because no agent executes its role; the approver rules
  it at the script runner's gate, and it is never kept manual. An excluded phase is run by the approver outside
  the script runner and recorded. The excluded phases are `wave.wave-checks`, `e2e-smoke`'s `fresh-init`,
  `drive-cli` and `gate`, and `release-publishing`'s `staging-rehearsal` and `publish`; `config/runner.yaml`
  lists them under `launch.manual`, every launched or gated phase under `launch.allow`. `dev-loop.done` is also
  in `launch.manual` and run by hand (the design gate of 2026-12-16, `task-428`). The script runner writes its
  records under the agent integration from 1.2.27; its first run there is made on the first real task the approver
  takes to `approved` after the adoption: for that round the approver moves `dev-loop.done` to `launch.allow`,
  watches it, and pushes only after checking (the design gate of 2026-12-21, AC 6 as amended, `task-429`). An excluded phase moves to launched
  or gated only by a change to `config/runner.yaml`, through this repository's workflow.
- **What a launched agent may do.** It works in its step's worktree under its role's directives. It never
  approves, rejects, amends or rules a gate (the verbs refuse its session, `spec-018` §3), never pushes (`push` is
  off: a tag or a branch reaches `origin` only by the approver's push from `<runner home>`), never edits the
  common files, and never edits `docs/notices.md`, which the script runner alone writes between its markers.
- **The bans and their limits** (`dl-248` D3, D13). `permissions.sources_read_only` names `reviewer`, `qa` and
  `tester`: a step of these roles that changes a file under `src/` fails. `role_scope` lets `reviewer` write only
  under `docs/`, and `qa` and `tester` only `test/`, `tests/`, `docs/`, `package.json` and `package-lock.json`; a
  step that writes elsewhere fails. `permissions.read_deny.tester` denies `tester` reading `src/`, `scripts/` and
  `dist/`. A read ban is best effort, not a boundary: the commands a role may run still read (`git show`,
  `git grep`, `git diff`, `git log -p`, `npm run`), so `testing` T3 stays a rule the reviewer checks. The script
  runner's own red amendment step runs as `qa`, without `tester`'s read ban. The agents run as the approver's own
  system user: these rules limit mistakes, not a deliberate or injected action. Heavy gates keep the lock of
  `scripts/heavy-gate.cjs`.
- **How the approver rules.** Gates, decisions and notices are ruled from `<runner home>` with its `gate.mjs`,
  which runs the CLI of `<runner home>`, never the CLI of the line's checkout, which agents can modify.
- **The continuous loop** (the design gate of 2026-12-21, D1, `task-429`). The approver launches one loop for the
  line from `<runner home>` and leaves it up:

  ```
  node scripts/runner/run.mjs --line trunk --watch
  ```

  It runs until the approver stops it, so it takes no `--until-idle`, `--stop-on-notice` or `--max-steps`.
  `config/runner.yaml` `loop` keeps `stop_on: line` and sets `on_halt: wait`: a halt pauses the line, the loop stays
  up, and the approver resumes the line with `node scripts/runner/run.mjs --line trunk --resume` once the halt is
  ruled (it may exit 3 while a round holds the lock: run it again). `on_failure: wait` keeps a failure of the script
  runner as one notice while the loop sleeps, until a clean round closes it. `manual_checks.reask: change` asks a
  rejected confirmation again only once its element changes. The approver otherwise acts only through `gate.mjs` and
  `sync.mjs`.
- **The daily restart.** `loop.max_hours: 24` is the loop's safety limit. This repository ships no scheduled restart,
  so the approver restarts the loop once a day: they stop it with `node scripts/runner/run.mjs --line trunk --stop` and
  launch the same `--watch` again.
- **The review's reject** (D2 (b)). With `review.reject_route: fallback`, a reviewer who rejects answers `rejected`
  without moving the task; the script runner submits it to `in-review` and opens a `review-reject-…` notice. The
  approver closes it with `gate.mjs --element <id> --reject`, which writes their `memory reject`, and
  `dev-loop.review`'s `fallback:` takes the task back to `red`. `task`'s `returns:` stays `{ in-progress: backlog }`.
- **The push** (D5 (b)). A branch or a tag reaches `origin` only by the approver's `node scripts/runner/sync.mjs --line trunk`
  from `<runner home>`. Before it asks, it runs `config/runner.yaml` `sync_checks` in the line's checkout, among
  them `scripts/check-signature.cjs`, the signature check of `git-conventions` §7, and pushes nothing when one fails.
- **How a new version arrives** (`dl-248` D1, D2). The common files (`scripts/runner/`, `scripts/checks/`,
  `scripts/lib/`, pinned by `scripts/runner/MANIFEST.sha256` and its digest) are never edited, reformatted or
  linted into shape here; a defect in them goes to the runner's maintainers. A new version arrives only as the
  runner's maintainers' patch, applied by the approver (`run.mjs --update … --digest …`, or by hand), and goes
  through this repository's workflow like any other change.
- **The build the script runner runs: the exception to §1** (`dl-248` D7). `config/runner.yaml` `cli:` names the
  pinned build, `node_modules/wingfoil-released/dist/cli.js`, for every command a step runs, Memory operations
  included. A fix merged into `main` reaches the script runner's steps only when the pin advances
  (`release-planning.advance-pinned-build`). Outside the script runner, §1 holds.

> Rationale: the Determinism Index needs two sessions to run the same build for the same job. Naming
> the build per job, and keeping each surprise in one closable record, makes that a declared fact of
> the repository rather than a habit of whoever ran the last session.
