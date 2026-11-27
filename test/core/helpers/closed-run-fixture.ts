/**
 * task-383 (`bug-485`; `spec-017` §7.13, §8 `TreeResult`) — the fixture of a CLOSED workflow run: a self-creating
 * main `bug-ingest` (`kind: main`, mirroring this repository's `.wingfoil/workflows/custom/bug-ingest.yaml`) whose
 * `capture` adds and submits one bug, whose `triage` approves it and whose checkpoint `close-out` is completed by a
 * `workflow finalize` record; then the instance plan is ended, and after the end the bug moves on to `closed`, so the
 * status at `HEAD` differs from the one at the end commit's first parent.
 *
 * Every commit is a hand commit in the shape the verbs write (`AGENTS.md` §5.1, `spec-017` §3.1, §7.9): no gated verb
 * is driven, so no agent marker is scrubbed. In order:
 *
 * 1. the configuration;
 * 2. `wf(plan): add bug-ingest-1-plan`, its final paragraph `WingFoil-Start: bug-ingest` (the start marker), `draft`;
 * 3. `wf(plan): submit bug-ingest-1-plan` (`active`);
 * 4. `wf(bug): add bug-1-crash`, trailers `WingFoil-Instance: bug-ingest-1-plan` / `WingFoil-Step: bug-ingest.capture`;
 * 5. `wf(bug): submit bug-1-crash` (`open`);
 * 6. `end: 'finalize'` only — `wf(bug): approve bug-1-crash [open → triaged]` with `Approver:` and `Reason:`; then the
 *    empty record `workflow: finalize bug-ingest-1-plan bug-ingest.close-out@bug:bug-1-crash` with the trailers
 *    `WingFoil-Phase: bug-ingest.close-out completed`, `WingFoil-Instance:` and `WingFoil-Element: bug:bug-1-crash`;
 * 7. the end commit: `wf(plan): finalize bug-ingest-1-plan [active → done]`, or (`end: 'deprecate'`, written after
 *    step 5) `wf(plan): deprecate bug-ingest-1-plan [active → deprecated]`;
 * 8. after the end, `wf(bug): finalize bug-1-crash [<its status> → closed]`.
 *
 * The workflow operation under test is reached through the registered `CORE_MODULES` entry
 * ({@link workflowTreeFn}), never by importing the module that implements it, so a suite fails per test
 * (`workflow.workflowTree is not registered`) until it is registered.
 *
 * Not a `.test.ts` file, so Jest never collects it as a suite.
 */
import { CORE_MODULES, enumerateOperations } from '../../../src/core';
import type { CoreFn } from '../../../src/core/registry';
import type { CoreResult } from '../../../src/core/types';
import { commitAll, git, writeFixtureFile } from '../../storage/helpers/git-fixture';

/** The one instance the fixture opens and ends. */
export const CLOSED_INSTANCE = 'bug-ingest-1-plan';

/** The bug its `capture` phase creates. */
export const CLOSED_BUG = 'bug-1-crash';

/** The one team member: every role the workflow names. */
export const CLOSED_MEMBER = { name: 'WingFoil Test', email: 'wf-test@example.invalid' } as const;

const MEMORY_YAML = `version: 1.0
types:
  bug:
    path: "docs/bugs/{id}.md"
    states:
      sequence: [ draft, open, triaged, closed ]
      gates:
        open: { reject: closed }
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: ${CLOSED_MEMBER.name}
      email: ${CLOSED_MEMBER.email}
      roles: [ approver, developer, tech-lead ]
  roles:
    - name: approver
    - name: developer
    - name: tech-lead
paths:
  sources: [ src/ ]
`;

/** The main, as this repository's `bug-ingest` (capture, triage) plus a checkpoint completed by a record. */
const BUG_INGEST = `name: bug-ingest
kind: main
phases:
  - name: capture
    role: developer
    actions:
      - 'memory.add(type: bug)'
      - memory.submit
    produces:
      - { type: bug, path: "docs/bugs/{id}.md" }
  - name: triage
    role: tech-lead
    actions:
      - memory.approve
    approval: { by_role: approver }
  - name: close-out
    role: developer
`;

function element(type: string, id: string, status: string, extra = ''): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;
}

const PLAN_PATH = `docs/plans/${CLOSED_INSTANCE}.md`;
const BUG_PATH = `docs/bugs/${CLOSED_BUG}.md`;

function writePlan(root: string, status: string): void {
  writeFixtureFile(root, PLAN_PATH, element('plan', CLOSED_INSTANCE, status, 'workflow: "bug-ingest"\nphase: ""\nelement: ""\nparent: ""\n'));
}

function writeBug(root: string, status: string): void {
  writeFixtureFile(root, BUG_PATH, element('bug', CLOSED_BUG, status));
}

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();

/** The fixture's variants: how the run ends. */
export interface ClosedRunOptions {
  readonly end: 'finalize' | 'deprecate';
}

/** The shas of the fixture's commits a suite pins (`null`: not written by this variant). */
export interface ClosedRunCommits {
  /** The marked add of the instance plan: the run's start commit. */
  readonly add: string;
  /** The submit of the bug (`open`): the end commit's first parent under `end: 'deprecate'`. */
  readonly bugSubmit: string;
  /** The approve of the bug (`open → triaged`). */
  readonly approve: string | null;
  /** The `workflow finalize` record of `close-out`: the end commit's first parent under `end: 'finalize'`. */
  readonly record: string | null;
  /** The end commit: the plan's `finalize` or `deprecate`. */
  readonly end: string;
  /** The commit after the end that moves the bug to `closed` (`HEAD`). */
  readonly closeBug: string;
}

/** Write and commit the fixture project at `root` (a fresh repository from `makeTempGitRepo`). */
export function writeClosedRunProject(root: string, options: ClosedRunOptions): ClosedRunCommits {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/bug-ingest.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/bug-ingest.yaml', BUG_INGEST);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  commitAll(root, 'fixture configuration');

  writePlan(root, 'draft');
  commitAll(root, `wf(plan): add ${CLOSED_INSTANCE}\n\nWingFoil-Start: bug-ingest`);
  const add = head(root);
  writePlan(root, 'active');
  commitAll(root, `wf(plan): submit ${CLOSED_INSTANCE}`);

  writeBug(root, 'draft');
  commitAll(root, `wf(bug): add ${CLOSED_BUG}\n\nWingFoil-Instance: ${CLOSED_INSTANCE}\nWingFoil-Step: bug-ingest.capture`);
  writeBug(root, 'open');
  commitAll(root, `wf(bug): submit ${CLOSED_BUG}`);
  const bugSubmit = head(root);

  let approve: string | null = null;
  let record: string | null = null;
  let bugStatus = 'open';
  if (options.end === 'finalize') {
    writeBug(root, 'triaged');
    commitAll(
      root,
      `wf(bug): approve ${CLOSED_BUG} [open → triaged]\n\nApprover: ${CLOSED_MEMBER.name} <${CLOSED_MEMBER.email}> (approver)\nReason: Accept the crash for work.`,
    );
    approve = head(root);
    bugStatus = 'triaged';
    git(root, [
      'commit',
      '--quiet',
      '--allow-empty',
      '-m',
      `workflow: finalize ${CLOSED_INSTANCE} bug-ingest.close-out@bug:${CLOSED_BUG}`,
      '-m',
      `WingFoil-Phase: bug-ingest.close-out completed\nWingFoil-Instance: ${CLOSED_INSTANCE}\nWingFoil-Element: bug:${CLOSED_BUG}`,
    ]);
    record = head(root);
    writePlan(root, 'done');
    commitAll(root, `wf(plan): finalize ${CLOSED_INSTANCE} [active → done]`);
  } else {
    writePlan(root, 'deprecated');
    commitAll(root, `wf(plan): deprecate ${CLOSED_INSTANCE} [active → deprecated]\n\nReason: Abandon the capture run.`);
  }
  const end = head(root);

  writeBug(root, 'closed');
  commitAll(root, `wf(bug): finalize ${CLOSED_BUG} [${bugStatus} → closed]`);
  return { add, bugSubmit, approve, record, end, closeBug: head(root) };
}

/** The invocation the CLI adapter hands a registered operation. */
export interface TreeInvocation {
  readonly positional?: string;
  readonly flags?: Readonly<Record<string, boolean>>;
  readonly options?: Readonly<Record<string, string>>;
}

/** The registered `workflow.workflowTree` operation's fn; throws `workflow.workflowTree is not registered` when it is not. */
export function workflowTreeFn(): CoreFn<unknown, unknown> {
  const found = enumerateOperations(CORE_MODULES).find((entry) => entry.module.name === 'workflow' && entry.operation.name === 'workflowTree');
  if (found === undefined) throw new Error('workflow.workflowTree is not registered');
  return found.operation.fn;
}

/** Call `workflow.workflowTree` in-process, as the CLI adapter calls it. */
export async function callTree(root: string, invocation: TreeInvocation = {}): Promise<CoreResult<unknown>> {
  const fn = workflowTreeFn();
  return (await fn({
    root,
    ...(invocation.positional === undefined ? {} : { positional: invocation.positional }),
    flags: invocation.flags ?? {},
    options: invocation.options ?? {},
  })) as CoreResult<unknown>;
}

/** The value of an accepted call; throws with the refusal's code and message otherwise. */
export function treeValue<T>(result: CoreResult<unknown>): T {
  if (!result.ok) throw new Error(`workflow tree refused: ${result.error.code}: ${result.error.message}`);
  return result.value as T;
}
