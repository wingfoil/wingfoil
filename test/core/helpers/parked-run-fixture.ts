/**
 * task-402 (`dl-224`, `spec-017` §3.2, §7.4, §10 as amended at the design gate) — the fixture of a PARKED run: a
 * startable main `report-bug` whose one phase completes from the committed `README.md`, a `plan` machine that declares
 * `side: { parked: { from: active } }`, a `bug` type for `memory add --workflow`, and one started, submitted and parked
 * instance `report-bug-1-plan`, written by the real verbs (`workflow start`, `memory submit`, `memory park`).
 *
 * Not a `.test.ts` file, so Jest never collects it as a suite.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES, enumerateOperations } from '../../../src/core';
import type { CoreResult } from '../../../src/core/types';
import { commitAll, git, writeFixtureFile } from '../../storage/helpers/git-fixture';

/** The one instance the fixture starts. */
export const PARKED_RUN = 'report-bug-1-plan';
export const PARKED_PATH = `docs/plans/report-bug/${PARKED_RUN}.md`;

const MEMORY_YAML = `version: 1.0
types:
  bug:
    path: "docs/bugs/{id}.md"
    id_pattern: "bug-{n}-{slug}"
    template:
      frontmatter:
        required: [ title ]
      file: "memory/templates/bug.md"
    states:
      sequence: [ draft, open, closed ]
  plan:
    path: "docs/plans/{scope}/{id}.md"
    id_pattern: "{workflow}-{phase}-plan"
    template:
      frontmatter:
        required: [ title, workflow, phase ]
      file: "memory/templates/plan.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
      side:
        parked: { from: active }
`;

const PLAN_TEMPLATE = `---
id: ""
type: plan
title: ""
status: draft
workflow: ""
phase: ""
element: ""
parent: ""
---

## Steps

<!-- placeholder -->
`;

const BUG_TEMPLATE = `---
id: ""
type: bug
title: ""
status: draft
---

## Description

<!-- placeholder -->
`;

const DNA_YAML =`version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ developer, approver ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
`;

const REPORT_BUG = `name: report-bug
startable: true
description: "Report a bug"
phases:
  - name: triage
    role: developer
    produces: [ "README.md" ]
`;

/** Call a registered operation by module and name. */
export function call(root: string, module: string, name: string, input: Record<string, unknown> = {}): Promise<CoreResult<unknown>> {
  const found = enumerateOperations(CORE_MODULES).find((entry) => entry.module.name === module && entry.operation.name === name);
  if (found === undefined) throw new Error(`${module}.${name} is not registered`);
  return found.operation.fn({ root, ...input }) as Promise<CoreResult<unknown>>;
}

/** The ok value, or a loud failure naming the refusal. */
export function ok(result: CoreResult<unknown>, what: string): unknown {
  if (!result.ok) throw new Error(`${what}: expected ok, got ${result.error.code}: ${result.error.message}`);
  return result.value;
}

export const memoryAt = (root: string, name: string, id: string, reason?: string): Promise<CoreResult<unknown>> =>
  call(root, 'memory', name, { positional: id, positionals: [id], ...(reason === undefined ? {} : { options: { reason } }) });

/** Write the project (no run), committed. */
export function writeParkedProject(root: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/report-bug.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/report-bug.yaml', REPORT_BUG);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/memory/templates/plan.md', PLAN_TEMPLATE);
  writeFixtureFile(root, '.wingfoil/memory/templates/bug.md', BUG_TEMPLATE);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(root, 'README.md', '# Fixture\n');
  commitAll(root, 'fixture');
}

/** Start `report-bug`, write a body line into its plan and submit it: the run is open (`active`). */
export async function startActiveRun(root: string): Promise<string> {
  ok(await call(root, 'workflow', 'workflowStart', { positional: 'report-bug', options: {} }), 'workflow start');
  appendFileSync(join(root, PARKED_PATH), '\nThe plan of this run.\n');
  ok(await memoryAt(root, 'memorySubmit', PARKED_RUN), 'memory submit');
  return git(root, ['rev-parse', 'HEAD']).trim();
}

/** The fixture project with one run started, submitted and parked; returns the park commit. */
export async function writeParkedRun(root: string): Promise<string> {
  writeParkedProject(root);
  await startActiveRun(root);
  ok(await memoryAt(root, 'memoryPark', PARKED_RUN, 'waiting for the approver'), 'memory park');
  return git(root, ['rev-parse', 'HEAD']).trim();
}

export const statusOf = (root: string, path: string): string | undefined => /^status: (\S+)/m.exec(readFileSync(join(root, path), 'utf-8'))?.[1];
