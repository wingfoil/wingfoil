/**
 * The allowlist of `name-resolvability.test.ts` (`task-151`, `dl-116` Q1 (B)): every backticked name
 * in a spec, ADR or requirement document that does not resolve in the repository, with the reason it
 * does not.
 *
 * An entry is keyed by document, class and name — never by line (`dl-075`) — and the list is sorted
 * by that key (the test enforces the order, the uniqueness and a non-empty reason). Reasons, by kind:
 *
 * - `retired on purpose`, `counterexample`, `example`, `example id`, `external`, `historical` — the
 *   name is quoted deliberately and should stay listed;
 * - `ADR_RECORD` — an ADR keeps the names of its time, because an ADR is not amended;
 * - `PLANNED` with `plannedBy` — the name occurs, literally, in the listed tasks, none of them `done`
 *   when the entry was written. Which of them implements it was not verified. Once every cited task is
 *   `done` and the name still does not resolve, the test reports the entry (warn) or fails (from v0.4);
 *   when the name ships, the entry goes stale and is reported;
 * - {@link scheduledIn} — the name is in the `features:` of a release that has no task for it yet
 *   (`release-planning` creates one when that release is planned); the entry is re-checked then;
 * - {@link deferred} — the feature is in tier 2, which `minor-v0.4` moves to `v1.0`, with no task yet;
 * - `UNTRIAGED` — a first-run finding nobody has looked at yet. Since v0.4 (`task-419`, `bug-286`) the gate
 *   runs in `fail` mode and no entry may carry it; the constant stays because the check looks for it.
 *
 * **Owner** (`task-419`, `bug-286`): the task whose change makes an entry stale, or adds a finding, fixes it on its own
 * branch, where the suite fails; a `planned` entry belongs to the tasks it cites, each of which removes it, or gives it
 * another reason, before its review.
 *
 * The first run's entries were generated from the findings at the task's base commit and classified
 * by the rule recorded in `task-151`'s Execution Notes. A new entry is written by hand, with its own
 * reason; `UNTRIAGED` is not a reason a new entry may use.
 */
import type { AllowlistEntry } from './support/name-resolvability';

/** An ADR is not amended (a change is a new ADR), so it keeps the names current or planned when it was accepted. */
export const ADR_RECORD =
  'ADR record: an ADR is not amended (a change is a new ADR), so it keeps the names current or planned when it was accepted';

/** Named in the entry's `plannedBy` tasks; spent once all of them are `done`. */
export const PLANNED =
  'planned: named in the non-done task(s) listed in plannedBy (literal match when the entry was written; the implementing task was not verified)';

/**
 * The reason of a name scheduled by a release's `features:` list with no task yet: `release` is the
 * release element id, `feature` the feature id that carries the name.
 */
export function scheduledIn(release: string, feature: string): string {
  return `scheduled: ${feature} is in ${release}'s features: list, which has no task for it yet; re-check when ${release} is planned`;
}

/**
 * The reason of a name whose feature is in tier 2, which `minor-v0.4` moves to `v1.0`, and which no task builds yet
 * (`task-419`, `bug-286`). `scheduledIn` would be false: `minor-v1.0`'s `features:` does not list the id.
 */
export function deferred(feature: string): string {
  return `deferred: ${feature} is in tier 2, which minor-v0.4 moves to v1.0, and no task builds it yet; re-check when a release schedules it`;
}

/** A name of a spec's refusal table: the spec's own label for a row (its section says so), not a code symbol. */
export const REFUSAL_ROW =
  "historical: the spec's own name for a row of its refusal table (the spec says the rows are labels, not code)";

/** A name of a split the specs record as dropped. */
export const DROPPED_SPLIT = 'historical: a split of the operation that the specs record as dropped; the code never had it';

/** A first-run finding not yet fixed or justified; nothing may carry it since v0.4 (`task-419`, `bug-286`), and the check looks for it. */
export const UNTRIAGED =
  'first run (task-151), untriaged: stale or not built yet; fix it by amending the document, or replace this reason with why the name is quoted on purpose';

/** Every allowed unresolved name, sorted by `document|class|name`. */
export const NAME_ALLOWLIST: readonly AllowlistEntry[] = [
  { document: 'docs/02_requirements/03_sard/01_architecture.md', nameClass: 'path', name: '.wingfoil/run/', reason: 'process cache: the active run registry is git-ignored by design (spec-011 .gitignore policy, spec-016 section 7), so no tracked file ever holds the path' },
  { document: 'docs/02_requirements/03_sard/01_architecture.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/02_requirements/03_sard/03_state-context.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/02_requirements/03_sard/05_security-compliance.md', nameClass: 'path', name: '.wingfoil/run/', reason: 'process cache: the active run registry is git-ignored by design (spec-011 .gitignore policy, spec-016 section 7), so no tracked file ever holds the path; REQ-SEC-06 names it as off-limits' },
  { document: 'docs/04_memory/design/adrs/adr-001-git-backed-storage.md', nameClass: 'config', name: 'tech_stack.storage', reason: ADR_RECORD },
  { document: 'docs/04_memory/design/adrs/adr-001-git-backed-storage.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/04_memory/design/adrs/adr-004-mcp-over-stdio.md', nameClass: 'config', name: 'tech_stack.mcp', reason: ADR_RECORD },
  { document: 'docs/04_memory/design/adrs/adr-007-stateless-state-derivation.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/04_memory/design/adrs/adr-008-per-type-state-machines.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/04_memory/design/adrs/adr-010-node-22-runtime-floor.md', nameClass: 'symbol', name: 'stripVTControlCharacters', reason: 'external: a Node.js `node:util` API, not a WingFoil symbol' },
  { document: 'docs/04_memory/design/adrs/adr-012-agent-execution-through-the-agent-cli.md', nameClass: 'config', name: 'gate.report', reason: ADR_RECORD },
  { document: 'docs/04_memory/design/specs/spec-001-memory-yaml-schema.md', nameClass: 'config', name: 'defaults.amendable', reason: 'retired on purpose: the spec names the key to say it does not exist' },
  { document: 'docs/04_memory/design/specs/spec-001-memory-yaml-schema.md', nameClass: 'path', name: '.wingfoil/run/', reason: 'process cache: the active run registry is git-ignored by design (spec-011 .gitignore policy, spec-016 section 7), so no tracked file ever holds the path' },
  { document: 'docs/04_memory/design/specs/spec-002-dna-yaml-schema.md', nameClass: 'path', name: 'docs/self/.wingfoil/dna.yaml', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-003-workflows-yaml-schema.md', nameClass: 'path', name: 'docs/self/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-003-workflows-yaml-schema.md', nameClass: 'symbol', name: 'E_APPROVAL_ROUTING_CANNOT_DECIDE', reason: PLANNED, plannedBy: ['task-411'] },
  { document: 'docs/04_memory/design/specs/spec-004-mcp-surface-contract.md', nameClass: 'element', name: 'task-042-foo', reason: 'example id: an illustrative element id, not a real element' },
  { document: 'docs/04_memory/design/specs/spec-004-mcp-surface-contract.md', nameClass: 'symbol', name: 'contractTarget', reason: 'historical: the 2026-09-21 Revision note quotes the function that computed the canonical-edge `<to>`; task-181 removed it (bug-165, dl-154) and the 2026-10-06 Revision note records the change' },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'command', name: 'wingfoil audit', reason: deferred('P5.1.3') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'command', name: 'wingfoil dna infer', reason: deferred('P2.3') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'command', name: 'wingfoil memory import', reason: deferred('P1.4') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'config', name: 'dna.infer', reason: deferred('P2.3') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'config', name: 'memory.import', reason: deferred('P1.4') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'path', name: '.wingfoil/run/', reason: 'process cache: the active run registry is git-ignored by design (spec-011 .gitignore policy, spec-016 section 7), so no tracked file ever holds the path' },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'symbol', name: 'agentAdvanceStep', reason: DROPPED_SPLIT },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'symbol', name: 'agentResolveNext', reason: DROPPED_SPLIT },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'symbol', name: 'dnaInfer', reason: deferred('P2.3') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'symbol', name: 'memoryImport', reason: deferred('P1.4') },
  { document: 'docs/04_memory/design/specs/spec-006-core-domain-api.md', nameClass: 'symbol', name: 'pathsQuery', reason: 'historical: the 2026-09-17 Revision note quotes the function name §3 carried before task-165 renamed the row to the registered op `paths` (dl-046 C)' },
  { document: 'docs/04_memory/design/specs/spec-007-secret-hygiene-patterns.md', nameClass: 'command', name: 'wingfoil audit', reason: deferred('P5.1.3') },
  { document: 'docs/04_memory/design/specs/spec-007-secret-hygiene-patterns.md', nameClass: 'path', name: 'docs/self/.wingfoil/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-007-secret-hygiene-patterns.md', nameClass: 'path', name: 'docs/self/docs/04_memory/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'command', name: 'wingfoil dna add --field stacks.technologies --value Go --version 1.22', reason: 'historical: a dated Revision note quoting a pre-dl-082 invocation and what it printed' },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'command', name: 'wingfoil memroy add', reason: 'counterexample: a deliberately misspelt noun, quoted to show the unknown-command error' },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'command', name: 'wingfoil nosuchnoun', reason: 'counterexample: an unknown noun, quoted to show the unknown-command error' },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'config', name: 'deprecate.by_role', reason: PLANNED, plannedBy: ['task-409'] },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'config', name: 'tech_stack.cli', reason: 'historical: the Process Notes record the dna.yaml key the spec was cross-checked against, before spec-002 replaced `tech_stack` with `stacks`' },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'symbol', name: 'E_BODY_CHANGED_AFTER_SUBMIT', reason: PLANNED, plannedBy: ['task-403'] },
  { document: 'docs/04_memory/design/specs/spec-008-cli-grammar.md', nameClass: 'symbol', name: 'noInteractive', reason: 'counterexample: spec-008 names the property to forbid inventing it (Commander derives `color`/`interactive` from the `--no-*` flags)' },
  { document: 'docs/04_memory/design/specs/spec-009-validation-strategy.md', nameClass: 'config', name: 'states.values', reason: 'retired on purpose: a key of the values/initial/transitions encoding spec-001 retired, named in a Revision note that records its removal' },
  { document: 'docs/04_memory/design/specs/spec-010-memory-frontmatter-schema.md', nameClass: 'config', name: 'states.initial', reason: 'retired on purpose: a key of the values/initial/transitions encoding spec-001 retired, named in a Revision note that records its removal' },
  { document: 'docs/04_memory/design/specs/spec-010-memory-frontmatter-schema.md', nameClass: 'config', name: 'states.values', reason: 'retired on purpose: a key of the values/initial/transitions encoding spec-001 retired, named in a Revision note that records its removal' },
  { document: 'docs/04_memory/design/specs/spec-010-memory-frontmatter-schema.md', nameClass: 'element', name: 'task-042-implement-cli-grammar', reason: 'example id: an illustrative element id, not a real element' },
  { document: 'docs/04_memory/design/specs/spec-010-memory-frontmatter-schema.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/04_memory/design/specs/spec-010-memory-frontmatter-schema.md', nameClass: 'path', name: 'F-04-frontmatter-schema.md', reason: 'retired on purpose: the prior-art draft the spec says it departs from' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: '.assignments.yaml', reason: 'retired on purpose: the spec names the file to say `.wingfoil/` does not contain it' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: '.wingfoil/run/', reason: 'process cache: the active run registry is git-ignored by design (spec-011 .gitignore policy, spec-016 section 7), so no tracked file ever holds the path' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: 'agents.yaml', reason: 'retired on purpose: the spec names the file to say `.wingfoil/` does not contain it' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: 'docs/self/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: 'docs/self/.wingfoil/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: 'docs/self/.wingfoil/directives/custom/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-011-storage-layout.md', nameClass: 'path', name: 'docs/self/docs/04_memory/', reason: 'historical: the pre-task-111 location, named where the document records that task-111 moved it (a dated Revision or Process note, or a "moved from" clause)' },
  { document: 'docs/04_memory/design/specs/spec-012-context-loader-relevance-filtering.md', nameClass: 'symbol', name: 'assertEqual', reason: 'example: generic test pseudo-code, not a WingFoil symbol' },
  { document: 'docs/04_memory/design/specs/spec-015-packaging-publishing.md', nameClass: 'path', name: 'docs/user-docs-v0.2', reason: 'historical: a git branch, not a path' },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'config', name: 'gate.report', reason: 'provisional name: the MCP Tool of the v1.0 verification run (P4.12), not built yet' },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'path', name: '.wingfoil/agents.yaml', reason: 'retired on purpose: a rejected alternative, named in the spec\'s settled questions' },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'path', name: '.wingfoil/run/', reason: 'process cache: the active run registry is git-ignored by design (spec-011 .gitignore policy, spec-016 section 7), so no tracked file ever holds the path' },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'AGENT_NOT_FOUND', reason: REFUSAL_ROW },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'INVALID_CONTEXT', reason: REFUSAL_ROW },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'NO_AGENT', reason: REFUSAL_ROW },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'NO_TERMINAL', reason: REFUSAL_ROW },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'START_UP_HINT', reason: 'spec label: the row label of spec-016 section 3.7 for the start-up hint (task-353, bug-500), naming a condition, not a symbol: the run keeps the error and exit code of the row above, and the code carries the hint as START_UP_HINT_NOTES and a warning line' },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'agentAdvanceStep', reason: DROPPED_SPLIT },
  { document: 'docs/04_memory/design/specs/spec-016-agent-execution.md', nameClass: 'symbol', name: 'agentResolveNext', reason: DROPPED_SPLIT },
  { document: 'docs/04_memory/design/specs/spec-017-workflow-commands-and-state-deduction.md', nameClass: 'config', name: 'workflow.next', reason: "retired on purpose: spec-017's Consequences name spec-004 §4.1's former Tool row to say it moves to v1.0 step advancement; task-239 removed the row" },
  { document: 'docs/04_memory/design/specs/spec-017-workflow-commands-and-state-deduction.md', nameClass: 'path', name: '.wingfoil/state/', reason: 'retired on purpose: REQ-SYS-03 forbids a state index, and the document names the path to say there is none' },
  { document: 'docs/04_memory/design/specs/spec-017-workflow-commands-and-state-deduction.md', nameClass: 'symbol', name: 'E_APPROVAL_ROUTING_CANNOT_DECIDE', reason: PLANNED, plannedBy: ['task-411'] },
  { document: 'docs/04_memory/design/specs/spec-018-approval-binding-l0-agent-markers-attribution-trailers-and-the-approver-verb-refusal.md', nameClass: 'config', name: 'deprecate.by_role', reason: PLANNED, plannedBy: ['task-409'] },
  { document: 'docs/04_memory/design/specs/spec-018-approval-binding-l0-agent-markers-attribution-trailers-and-the-approver-verb-refusal.md', nameClass: 'config', name: 'memory.decide', reason: PLANNED, plannedBy: ['task-408'] },
  { document: 'docs/04_memory/design/specs/spec-018-approval-binding-l0-agent-markers-attribution-trailers-and-the-approver-verb-refusal.md', nameClass: 'symbol', name: 'DECISION_VERBS', reason: "retired on purpose: spec-018's Context quotes the verb list of the governance script's former approval-ai-trailer rule (approve and reject only), which task-333 removed when approval-agent-trailer replaced the rule (spec-018 §4, design D6)" },
  { document: 'docs/04_memory/design/specs/spec-018-approval-binding-l0-agent-markers-attribution-trailers-and-the-approver-verb-refusal.md', nameClass: 'symbol', name: 'JEST_AGENT_ENV_VARS', reason: 'specified by spec-018 §6 for the test helper that scrubs the agent markers from the test environment; built by task-333, whose criteria name the helper by its role, not by this identifier' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'command', name: 'wingfoil [global-flags] capabilities', reason: 'grammar notation: spec-008 section 1 writes the command with its [global-flags] placeholder, which no command line spells literally' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'command', name: 'wingfoil capabilities --dry-run', reason: 'counterexample: an invocation spec-019\'s test cases expect refused at exit 2; the command itself is specified for v0.4\'s wave w1' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'command', name: 'wingfoil migrate', reason: 'proposal named as out of scope: dl-149 Action 3 keeps a migration command a separate proposal, with no task' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'command', name: 'wingfoil schema', reason: 'proposal named as out of scope: dl-228 (v1.0) proposes a read command for the schemas, with no task yet' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'config', name: 'wingfoil.commit', reason: 'output key path: a field of the capabilities document wingfoil capabilities prints, not a key of a configuration file' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'symbol', name: 'LC_ALL', reason: 'external name: the POSIX locale environment variable, which spec-019 names to say the document does not depend on the locale' },
  { document: 'docs/04_memory/design/specs/spec-019-the-capabilities-query-the-formats-a-build-reads-and-the-capabilities-it-provides.md', nameClass: 'symbol', name: 'plannedBy', reason: 'external to the scanned documents: the field of this allowlist\'s entries (test/docs/support/name-resolvability.ts), which the spec\'s Amendments owed name' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'command', name: 'wingfoil check governance', reason: 'alternative name weighed by spec-020\'s open question OQ-1 (dl-222 gave `wingfoil check governance` as an example); built only if the approver rules for it' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'command', name: 'wingfoil check …', reason: 'alternative name weighed by spec-020\'s open question OQ-1 (dl-222 gave `wingfoil check governance` as an example); built only if the approver rules for it' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'command', name: 'wingfoil governance', reason: 'alternative name weighed by spec-020\'s open question OQ-1 (dl-222 gave `wingfoil check governance` as an example); built only if the approver rules for it' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'command', name: 'wingfoil memory verify', reason: 'alternative name weighed by spec-020\'s open question OQ-1 (dl-222 gave `wingfoil check governance` as an example); built only if the approver rules for it' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'config', name: 'commits.gated', reason: 'a key of the wingfoil verify report or of its error details, not a configuration key: no configuration file holds it' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'config', name: 'deprecate.by_role', reason: PLANNED, plannedBy: ['task-409'] },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'config', name: 'details.flag', reason: 'a key of the wingfoil verify report or of its error details, not a configuration key: no configuration file holds it' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'AGENT_TRAILER_RE', reason: "historical: spec-020's Context table and sections 4.4, 4.6 and 4.9 cite the predicates of scripts/check-governance.cjs by name and line as read at fa9d5d6e2, and its 2026-11-26 Revision names them to record that they are history; task-366 removed them when the script became the extension of wingfoil verify (spec-020 section 6.1, AC-9)" },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'E_NO_COMMIT', reason: 'retired on purpose: spec-020 names the code of its first draft to record that it was dropped (an unborn HEAD is resolveRevision\'s NOT_FOUND)' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'approverGrammarFindings', reason: "historical: spec-020's Context table and sections 4.4, 4.6 and 4.9 cite the predicates of scripts/check-governance.cjs by name and line as read at fa9d5d6e2, and its 2026-11-26 Revision names them to record that they are history; task-366 removed them when the script became the extension of wingfoil verify (spec-020 section 6.1, AC-9)" },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'authorityFindings', reason: "historical: spec-020's Context table and sections 4.4, 4.6 and 4.9 cite the predicates of scripts/check-governance.cjs by name and line as read at fa9d5d6e2, and its 2026-11-26 Revision names them to record that they are history; task-366 removed them when the script became the extension of wingfoil verify (spec-020 section 6.1, AC-9)" },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'checkBodyAndAuthority', reason: "historical: spec-020's Context table and sections 4.4, 4.6 and 4.9 cite the predicates of scripts/check-governance.cjs by name and line as read at fa9d5d6e2, and its 2026-11-26 Revision names them to record that they are history; task-366 removed them when the script became the extension of wingfoil verify (spec-020 section 6.1, AC-9)" },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'checkSubjectAndBracket', reason: "historical: spec-020's Context table and sections 4.4, 4.6 and 4.9 cite the predicates of scripts/check-governance.cjs by name and line as read at fa9d5d6e2, and its 2026-11-26 Revision names them to record that they are history; task-366 removed them when the script became the extension of wingfoil verify (spec-020 section 6.1, AC-9)" },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'plannedBy', reason: 'external to the scanned documents: the field of this allowlist\'s entries (test/docs/support/name-resolvability.ts), which the spec\'s Amendments owed name' },
  { document: 'docs/04_memory/design/specs/spec-020-the-governance-check-verb-the-authority-and-state-rules-over-a-commit-range.md', nameClass: 'symbol', name: 'verbEdgeFinding', reason: "historical: spec-020's Context table and sections 4.4, 4.6 and 4.9 cite the predicates of scripts/check-governance.cjs by name and line as read at fa9d5d6e2, and its 2026-11-26 Revision names them to record that they are history; task-366 removed them when the script became the extension of wingfoil verify (spec-020 section 6.1, AC-9)" },
  { document: 'docs/04_memory/design/specs/spec-021-the-retrospective-memory-type-retro-version-its-template-and-the-disposition-table-the-health-compare-reads.md', nameClass: 'path', name: 'docs/04_memory/design/dls/retro-v0.9.md', reason: 'illustrative: the path the type resolves for the example version v0.9 that the spec uses to show `memory add --set version=v0.9` (spec-021 section 1); no such release exists, so the file never does (task-406)' },
];
