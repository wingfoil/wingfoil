/**
 * task-397 AC 1–2 (P4.21, `bug-424`; `spec-017` §4.8, §7.12) — the BDD binding of
 * `docs/02_requirements/02_bdd/features/p4-workflow/P4.21-element-provenance.feature`, scenario "Rekey an instance
 * whose workflow was renamed", in process through the registered `CORE_MODULES` operations, on the fixture of
 * `./helpers/rekey-fixture` (the scenario's `sw-life-cycle` → `product-life-cycle` is `life` → `course`; its
 * `seed-first-release-line` is `seed`; the adoption of the Background is written by hand).
 *
 * - The scenario text is already in the feature (characterization: it passes at red).
 * - The binding (characterization: the operation already records the workflow form): one empty commit with the
 *   subject, the `Approver:` / `Reason:` body and the three trailers before `WingFoil-Version:`; `workflow status`
 *   reports the instance as open and of `course`; `workflow next` does not report `course.seed`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { deduceWorkflowStateAtHead } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import { git, removeTempDir } from '../storage/helpers/git-fixture';
import { asMorgan, buildRekeyRepo, call, ok, renameWorkflow } from './helpers/rekey-fixture';

const FEATURE = readFileSync(join(__dirname, '..', '..', 'docs', '02_requirements', '02_bdd', 'features', 'p4-workflow', 'P4.21-element-provenance.feature'), 'utf-8');

interface NextView {
  readonly next: { readonly key: string } | null;
}

describe('task-397 AC 1 — the P4.21 feature carries the workflow rekey scenario (characterization)', () => {
  it('"Rekey an instance whose workflow was renamed", with its Given, When and Then lines', () => {
    expect(FEATURE).toContain('  Scenario: Rekey an instance whose workflow was renamed\n');
    expect(FEATURE).toContain('    And the workflow "sw-life-cycle" was renamed "product-life-cycle"\n');
    expect(FEATURE).toContain(
      `    When I run "wingfoil workflow rekey sw-life-cycle-1-plan --from sw-life-cycle --to product-life-cycle --reason 'workflow renamed'" as the approver\n`,
    );
    expect(FEATURE).toContain('    Then one empty commit is written with the subject "workflow: rekey sw-life-cycle-1-plan sw-life-cycle product-life-cycle"\n');
    expect(FEATURE).toContain('    And "wingfoil workflow status" reports "sw-life-cycle-1-plan" as an open instance of "product-life-cycle"\n');
    expect(FEATURE).toContain('    And "wingfoil workflow next sw-life-cycle-1-plan" does not report "product-life-cycle.seed-first-release-line"\n');
  });
});

describe('task-397 AC 1–2 — Rekey an instance whose workflow was renamed (bound in process, characterization)', () => {
  let root: string;
  beforeEach(async () => {
    // Given "release-line:rl-v1" was adopted into "life.seed" (the fixture), and the workflow "life" was renamed "course"
    root = await buildRekeyRepo({ rename: false, legacy: true });
    renameWorkflow(root, 'course');
  });
  afterEach(() => removeTempDir(root));

  it('one empty commit with the subject and the mapping; status reports the instance of course; next does not report course.seed; exit 0', async () => {
    const before = Number(git(root, ['rev-list', '--count', 'HEAD']).trim());

    // When I run "wingfoil workflow rekey life-1-plan --from life --to course --reason 'workflow renamed'" as the approver
    const result = await asMorgan(() => call('workflowRekey', root, 'life-1-plan', { from: 'life', to: 'course', reason: 'workflow renamed' }));

    // And the command exits with code 0
    ok(result);
    expect(exitCodeForResult(result)).toBe(0);

    // Then one empty commit is written with the subject "workflow: rekey life-1-plan life course"
    expect(Number(git(root, ['rev-list', '--count', 'HEAD']).trim())).toBe(before + 1);
    expect(git(root, ['show', '--stat', '--format=', 'HEAD']).trim()).toBe('');
    const message = git(root, ['log', '-1', '--format=%B']).trim();
    const prefix =
      'workflow: rekey life-1-plan life course\n\n' +
      'Approver: Morgan <morgan@example.invalid> (approver)\nReason: workflow renamed\n\n' +
      'WingFoil-Instance: life-1-plan\nWingFoil-Rekey-From: life\nWingFoil-Rekey-To: course\nWingFoil-Version: ';
    expect(message.startsWith(prefix)).toBe(true);
    expect(message.slice(prefix.length)).toMatch(/^[^\n]+$/);

    // And "wingfoil workflow status" reports "life-1-plan" as an open instance of "course"
    const state = deduceWorkflowStateAtHead(root);
    expect(state.instances.map((entry) => [entry.instance.id, entry.instance.workflow])).toEqual([['life-1-plan', 'course']]);
    expect(state.diagnostics.map((d) => d.code)).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
    const status = JSON.stringify(ok(await call('workflowStatus', root)));
    expect(status).toContain('life-1-plan');
    expect(status).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');

    // And "wingfoil workflow next life-1-plan" does not report "course.seed" (the adopted release-line completes it)
    const next = ok<NextView>(await call('workflowNext', root, 'life-1-plan')).next?.key;
    expect(next).not.toBe('course.seed');
    expect(next).toMatch(/^course\.close(@|$)/);
  });
});
