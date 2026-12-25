# SARD — Part 5: Security & Compliance

**ID prefix:** `REQ-SEC-*`
**Derivation:** access-control and data-integrity constraints implied by the BDD suite.

---

## 5. Security & Compliance

### REQ-SEC-01 — Git identity required for state mutations

* **Description:** No state change is committed without a configured git identity (user.name + user.email).
* **Rationale:** Every change must be attributable.
* **Fit Criterion:** With git identity unset, any state-mutating command fails with
  `"git identity not configured (user.name/user.email)"` and writes nothing.
* **Traceability:** Feature P1.2 (US-0A-02, BDD `p1-memory/P1.2-versioning-audit-trail.feature`).

### REQ-SEC-02 — Complete, attributable audit trail

* **Description:** 100% of state changes are recorded in git with author and ISO-8601 timestamp; approvals/rejections
  also record a reason.
* **Rationale:** Auditability is a core value proposition (Casey, Morgan).
* **Fit Criterion:** `git log` verification over all `.wingfoil/` changes shows author + timestamp for every change with
  **0** "unknown author"; `memory history` lists each transition with author, timestamp, and reason. A commit range in
  which a forged approval or an out-of-band status change exists makes `wingfoil verify` exit `1`.
* **Traceability:** Feature P1.2 (US-0A-02, BDD `p1-memory/P1.2-versioning-audit-trail.feature`); Feature P1.7
  (US-2-10, BDD `p1-memory/P1.7-memory-approve.feature`); Feature P1.8 (US-4-11, BDD `p1-memory/P1.8-memory-reject.feature`);
  Feature P1.10 (US-5-08, BDD `p1-memory/P1.10-memory-history.feature`); Feature P1.14 (US-4-14, BDD
  `p1-memory/P1.14-verify.feature`). The commit-range check is
  `spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range`, added by `cp-003` (2026-11-19).

### REQ-SEC-03 — Role-based approval authority

* **Description:** Only a user holding the required approver role (per DNA), from a session no agent marker marks,
  may exercise an approval gate on a given element type — that is, `approve`, `reject` **or** `amend` — and an agent
  never exercises one.
* **Rationale:** Governance gates. Approval authority is the `approver` role and the session check, and nothing else: no
  check reads who wrote the element, so an approver may approve an element they added and submitted themselves.
  A gate one verb can walk past is not a gate: `reject` sits
  on the same `gates` state and decides the same element, so it answers to the same authority as `approve`, and
  `amend` records a correction under the same `Approver:` line. An agent shares the approver's git identity, so the
  identity alone cannot keep it from an approval: the session it runs in must.
* **Fit Criterion:** An `approve`, `reject` **or** `amend` attempt by a principal lacking the required role is
  rejected with `"user not authorized to approve type '<type>'"` and the state is unchanged. The three verbs share that
  one message, which says *approve* even on a reject or an amend: deliberate, per `dl-063` clause B — one authority
  predicate, one string, so `requireApprovalAuthority` takes no verb parameter for it and an operator learns a single
  message. An attempt from a session an agent marker marks (`spec-018` §1) is rejected first, whoever the git
  identity is, with `"E_AGENT_CONTEXT: '<command>' needs the approver and does not run in an agent's session
  (<markers>): …"` (`spec-018` §3.2), and the state is unchanged. A commit range in which a forged approval or an
  out-of-band status change exists makes `wingfoil verify` exit `1`.
* **Traceability:** Feature P1.7 (US-2-10, BDD `p1-memory/P1.7-memory-approve.feature`); Feature P1.8 (US-4-11,
  BDD `p1-memory/P1.8-memory-reject.feature`); Feature P4.14 (US-4-07,
  BDD `p4-workflow/P4.14-approval-routing.feature`); Feature P1.14 (US-4-14, BDD `p1-memory/P1.14-verify.feature`);
  Feature P5.2.3 (US-2-11, BDD `p5-interaction/P5.2.3-mcp-tools.feature`), whose approver-gated Tools always refuse
  under this requirement (`spec-018` §3.2). Widened from `approve` alone to both approval-gate verbs by
  `dl-063-p1-8-reject-message-and-authority-trace` (2026-09-21, clause B), which also added P1.8's authority
  scenario; `amend` named beside them, as it runs the same check (`dl-108` A2 (i), `bug-395`). The agent-session
  refusal is `dl-212` D1, specified by `spec-018-approval-binding-l0-agent-markers-attribution-trailers-and-the-approver-verb-refusal`.
  The commit-range check and the P1.14 and P5.2.3 links are `cp-003` (2026-11-19), the check specified by
  `spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range`.
  `memory deprecate` stays outside this requirement: it is not an approval gate (no `Approver:` line, no
  authority check), per `dl-027-req-sec-04-deprecate-reason-scope`.
  That the author of an element may approve it is stated since `bug-576` (`task-391`).

### REQ-SEC-04 — Mandatory justification on decision verbs

* **Description:** `approve` and `reject` require a `--reason`.
* **Rationale:** Decisions must be explainable in the audit trail.
* **Fit Criterion:** Omitting `--reason` on `approve`/`reject` returns exit code `2` with
  `"missing required argument: --reason"` and makes no change.
* **Traceability:** Feature P1.7 (US-2-10, BDD `p1-memory/P1.7-memory-approve.feature`); Feature P1.8 (US-4-11,
  BDD `p1-memory/P1.8-memory-reject.feature`). Narrowed to the approval gates by
  `dl-027-req-sec-04-deprecate-reason-scope`: `memory deprecate` is not an approval gate (no `Approver:` line,
  no authority check), and `spec-008` §2 / BDD P1.9 / AGENTS.md §5.1 already treat its `--reason` as
  optional-but-encouraged.

### REQ-SEC-05 — Read-only agent read channel

* **Description:** Agents cannot mutate state through the MCP Resources channel; mutations occur only through validated
  MCP Tools.
* **Rationale:** Principle of least privilege per channel (channel-scoped restatement of REQ-INT-01 / REQ-INT-03).
* **Fit Criterion:** A write attempt issued over the MCP Resources channel is refused with `"resources are read-only"`
  and persists nothing; in a channel-enumeration test the only agent write path that successfully mutates state is an
  MCP Tool call, and that call is rejected unless it passes state-machine validation.
* **Traceability:** Feature P5.2.1 (US-1-07, BDD `p5-interaction/P5.2.1-mcp-resources.feature`); Feature P5.2.3
  (US-2-11, BDD `p5-interaction/P5.2.3-mcp-tools.feature`).

### REQ-SEC-06 — Storage confinement

* **Description:** Every operation that writes or deletes the project's state acts only inside the **project root**
  — the root of the git repository WingFoil runs in — judged on the filesystem, after symbolic links are resolved,
  and before anything on disk changes. The rule covers every pillar's writers: the Memory writers (`wingfoil memory
  add`, every state-transition verb and `wingfoil memory amend`) and the configuration writers (`wingfoil dna set`/
  `add`/`update`/`remove` on `.wingfoil/dna.yaml`, `wingfoil directive create`, `wingfoil directive assign` on
  `.wingfoil/roles.yaml`, and the `wingfoil init` scaffold), and the configuration delete `wingfoil directive remove`.
  A write also refuses a target that is itself a symbolic link, wherever the link points, because the write would
  follow it; a delete does not, because it acts on the link and leaves its target alone.
  Inside the project root, some locations are off-limits to a target that comes from configuration (a Memory type's
  `path` in `memory.yaml`, `paths.runs` in `dna.yaml`): a `.git/` directory at any depth, the `built-in/` directories
  of REQ-SEC-07, and `.wingfoil/run/`, the git-ignored registry of running agents. The refusal comes at the write,
  once the token values and symbolic links on the way are known.
* **Rationale:** Prevent state leakage outside the managed, versioned store: what WingFoil writes is project truth
  only while it lands in the repository that versions it (REQ-SYS-01).
* **Fit Criterion:** An attempt to write a Memory entry or a configuration file, or to delete a configuration file,
  at a path that resolves outside the project root — through `../` traversal or through a symlinked directory on the
  way — is refused at exit `1`, and nothing is written, deleted or committed. The refusal names the path as given and
  the path it resolves to. Each quote is the refusal's leading clause; the message continues with a remedy:
  * a Memory entry (`E_PATH_ESCAPES_ROOT`):
    `"Memory entries must reside within the project root: '<path>' resolves to '<real path>', outside the project root"`;
  * a configuration file, or a Memory document a transition verb rewrites (`<action>` is `write`), and a directive
    `wingfoil directive remove` deletes (`<action>` is `remove`):
    `"cannot <action> '<path>': it resolves to '<real path>', outside the project root"`;
  * a write target that is itself a symbolic link, on any of the writers (not on `wingfoil directive remove`):
    `"cannot <action> '<path>': the target is itself a symbolic link."`;
  * a Memory document or a run log whose target lies in an off-limits location, textually or once symbolic links are
    resolved, on `memory add`, every transition verb, `memory amend` and `agent execute` (exit `1`, nothing written;
    `<location>` is `.git/`, `.wingfoil/agents/built-in/`, `.wingfoil/directives/built-in/`,
    `.wingfoil/workflows/built-in/` or `.wingfoil/run/`; `<key>` is `memory.yaml types.<type>.path` or
    `dna.yaml paths.runs`):
    `"cannot write '<path>': it lies in '<location>', which is off-limits to Memory documents and the run log. Nothing has been written; change <key>."`
* **Traceability:** Feature P1.11 (US-0A-03, BDD `p1-memory/P1.11-memory-entries.feature`), and the writers' features
  P1.3, P1.6–P1.9, P2.1, P3.1, P3.2, P3.3 and P5.1.1. The boundary is the project root since `task-017` (its
  acceptance criterion corrected by the approver from the narrower Memory-store boundary); `task-102` decided it on
  the filesystem for `wingfoil directive remove` (`bug-044`), `task-105` for the Memory store, with the
  symlinked-target refusal from `task-106`; `task-172` extended it to the configuration writers. Brought to the
  implemented boundary by `task-258` (`bug-244`), which `dl-022` had noted as stale text. The off-limits in-root
  locations come from `task-399` (`bug-279`).

### REQ-SEC-07 — Immutable built-in assets

* **Description:** Built-in directives, built-in workflow templates and built-in agent adapters cannot be removed;
  custom assets can be removed only when unreferenced. What is built-in is decided by location: a file under
  `.wingfoil/{directives,workflows,agents}/built-in/`.
* **Rationale:** Protect the baseline; prevent dangling references. An installed built-in adapter also pins the launch
  argv in the project's history, so two clones launch the same agent the same way (REQ-SYS-07).
* **Fit Criterion:** `directive remove` / `workflow remove` on a built-in is rejected ("built-in … cannot be removed");
  removal of a still-referenced custom asset is rejected naming the referrer. A directive's referrers are the
  `roles.yaml` bindings alone (a role, or `global`): a workflow step reaches directives only through its `role`, so
  phases are covered through the role that runs them (`dl-066` option 1, `spec-003` `Phase.role`). A workflow's
  referrers are the phases of other workflows that `include:` it, and its open instances (`spec-017` §7.8,
  `dl-030`). No command removes or rewrites a built-in
  agent adapter: 0 operations in the command surface do (`npx jest test/core/builtin-adapter-writers.test.ts`),
  and a future one is held to the same refusal. No Memory document and no run log is written there either (REQ-SEC-06).
* **Traceability:** Feature P3.3 (US-6-07, BDD `p3-directives/P3.3-directive-remove.feature`); Feature P4.9 (US-6-11,
  BDD `p4-workflow/P4.9-workflow-remove.feature`). Built-in agent adapters added by `task-196` per
  `spec-016-agent-execution` §2.1 and Consequences (Features P5.1.1, P5.3.1).

### REQ-SEC-08 — Secret/credential hygiene

* **Description:** Credentials and secrets are handled per the built-in Security directive and are never persisted into
  Memory, DNA, or Directives.
* **Rationale:** Avoid committing secrets to the git-backed store.
* **Fit Criterion:** After `init`, the built-in `security` directive is present; a scan of committed `.wingfoil/`
  content matches **0** known secret patterns (e.g., API keys, private-key headers).
* **Traceability:** Feature P3.8 (US-0A-09, BDD `p3-directives/P3.8-builtin-directive-templates.feature`);
  `06_features.md` (built-in Security directive).

### REQ-SEC-09 — Human approval before inferred writes

* **Description:** Inference flows (`init --mode infer`, `dna infer`) present every inferred section for human approval
  before persisting it.
* **Rationale:** Inference is imperfect; humans stay in control of recorded truth.
* **Fit Criterion:** No inferred DNA/config is written until explicitly approved; aborting the flow persists nothing.
* **Traceability:** Feature P2.3 (US-0B-03, BDD `p2-dna/P2.3-dna-infer.feature`); Feature P5.1.2 (US-0B-02,
  BDD `p5-interaction/P5.1.2-init-infer.feature`).

### REQ-SEC-10 — Schema checks on built-in templates

* **Description:** Built-in directive and workflow templates, and built-in agent adapter manifests, are schema-checked
  before installation during `init`.
* **Rationale:** A corrupted baseline must not partially install.
* **Fit Criterion:** A corrupted or schema-invalid built-in template aborts `init` before writing partial assets, with a
  message naming the failing template.
* **Traceability:** Feature P3.8 (US-0A-09, BDD `p3-directives/P3.8-builtin-directive-templates.feature`); Feature P4.17
  (US-0A-21, BDD `p4-workflow/P4.17-builtin-workflow-templates.feature`). Scoped to schema validation by
  `dl-031-req-sec-10-integrity-depth`: the threat addressed is accidental corruption, not post-install
  tampering — distribution-channel assurance lives in `adr-009`/`spec-015` (npm provenance). Built-in agent adapter
  manifests (`spec-016-agent-execution` §2.1–§2.2) joined by `task-196`, checked against the adapter manifest schema.

### REQ-SEC-11 — Notification routing authority by role / decision-type

* **Description:** Each notification is routed only to the roles or persons configured for its decision-type in
  `dna.yaml`. Routing authority is declarative and role-based; no notification reaches a role that the configuration
  does not authorize for that decision-type.
* **Rationale:** Notification routing is a governance control: approval and decision prompts must reach exactly the
  accountable roles, and must not leak to unconfigured recipients (least-privilege over the notification surface).
* **Fit Criterion:** `A notification is routed to exactly the roles/persons configured for its decision-type in dna.yaml;
  0 notifications routed to unconfigured roles — asserted over a routing fixture.`
* **Traceability:** Feature X1.2 (US-2-03, BDD `x1-notification/X1.2-notification-routing.feature`); Feature X1.1
  (US-2-02, BDD `x1-notification/X1.1-human-needed-notifications.feature`).

### REQ-SEC-12 — Workflow token arguments reach a command as argv only

* **Description:** When a workflow `actions:` or `checks:` token runs the command its binding declares
  (the token-binding file, `spec-003-workflows-yaml-schema` Layer 3), the command is an argument vector, never a shell string. An interpolated value
  (`{<key>}` for a token argument, `{element.field}` / `{<type>.field}` for the scope) fills one **whole** argument and
  never part of one, and must match `spec-009-validation-strategy`'s ID character class or the pattern the binding
  declares for that argument (`args`). No shell is involved at any point, so a separator inside a value is data.
* **Rationale:** Interpolated values come from Memory frontmatter, which outside contributors write (`dl-020`). A
  frontmatter value spliced into a shell string is a command-injection path; argv-only interpolation with a declared
  value pattern removes it, and is checked where the binding is loaded rather than trusted at run time.
* **Fit Criterion:** A binding whose `run` element interpolates part of an argument is refused at load
  (`E_BINDING_PARTIAL_INTERPOLATION`, exit 1); over a fixture of interpolated values containing `;`, `|`, `$(…)`,
  whitespace and quotes, **0** commands are executed through a shell, and every value outside the ID class or its
  declared pattern is refused before the command starts.
* **Traceability:** `dl-090-which-command-each-workflow-token-binds` Q3 (a) and Action 2;
  `spec-003-workflows-yaml-schema` Layer 3 and § "Action expressions". Features P4.1 (workflow configuration), P4.10
  (atomic step execution, v1.0) and P4.12 (checks, v1.0); no BDD scenario yet — the run-time half of the criterion is
  the acceptance contract of the engine that executes bindings.
