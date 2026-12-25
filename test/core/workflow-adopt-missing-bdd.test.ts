/**
 * task-397 AC 6 (`bug-426`; `spec-017` §7.11 `--plan`, §8; design D3 (a), D4 (a), D2 (a)) — the BDD binding of
 * `docs/02_requirements/02_bdd/features/p4-workflow/P4.21-element-provenance.feature`, scenario "Propose a candidate
 * that an adoption alone would not complete", in process through the registered `CORE_MODULES` operations
 * `workflowAdopt` / `workflowStart`, on the fixture of `./helpers/adopt-fixture.ts` (the scenario's
 * `sw-life-cycle-1-plan` / `seed-first-release-line` are `life-1-plan` / `life.seed`; `seed` adds a release-line and
 * submits it).
 *
 * - The scenario text is already in the feature (characterization: it passes at red).
 * - The binding (characterization: `adopt --plan` already lists the step with its candidate and `missing`, and
 *   `--apply` already writes nothing for it; the case is bound, not red).
 * - red-first (`bug-426` at `planAdoptions`): a step whose phase adds two types, one candidate each, carries `missing`
 *   on every entry that has a candidate, and `--plan --apply` writes nothing for the step (`spec-017` §7.11).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { exitCodeForResult } from '../../src/core/exit-code';
import { removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { adopt, as, buildLifeRepo, commitCount, element, head, INSTANCE, MORGAN, ok, RL_V1_PATH, start, subjectOf, type ElementRefView } from './helpers/adopt-fixture';

const FEATURE = readFileSync(join(__dirname, '..', '..', 'docs', '02_requirements', '02_bdd', 'features', 'p4-workflow', 'P4.21-element-provenance.feature'), 'utf-8');

interface PlanEntry {
  readonly step: string;
  readonly type: string;
  readonly candidates: readonly ElementRefView[];
  readonly recorded: boolean;
  readonly missing?: readonly string[];
}
interface PlanView {
  readonly steps: readonly PlanEntry[];
  readonly applied: readonly unknown[];
}

const RL_DRAFT: ElementRefView = { type: 'release-line', id: 'rl-v1', status: 'draft' };

describe('task-397 AC 6 — the P4.21 feature carries the scenario (characterization)', () => {
  it('"Propose a candidate that an adoption alone would not complete", with its Given, When and Then lines', () => {
    expect(FEATURE).toContain('  Scenario: Propose a candidate that an adoption alone would not complete\n');
    expect(FEATURE).toContain(`    Given the only candidate of the instance's next step is still "draft" and the step also submits it\n`);
    expect(FEATURE).toContain('    When I run "wingfoil workflow adopt sw-life-cycle-1-plan --plan"\n');
    expect(FEATURE).toContain('    Then the step is listed with that candidate, what would still be missing and the command that adopts it\n');
    expect(FEATURE).toContain('    And "--plan --apply" writes no commit for it\n');
  });
});

describe('task-397 AC 6 — Propose a candidate that an adoption alone would not complete (bound in process, characterization)', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));
  const repo = (options: Parameters<typeof buildLifeRepo>[0]): string => {
    const root = buildLifeRepo(options);
    roots.push(root);
    return root;
  };

  it('the step is listed with the draft candidate and missing ["created"]; --plan --apply writes no commit; the single form adopts it', async () => {
    // Given the only candidate of the next step is still "draft" and the step also submits it
    const root = repo({ documents: { [RL_V1_PATH]: element('release-line', 'rl-v1', 'draft', { version: 'v1' }) } });
    await start(root);

    // When I run "wingfoil workflow adopt life-1-plan --plan"
    const value = ok<PlanView>(await adopt(root, { positional: INSTANCE, flags: { plan: true } }));

    // Then the step is listed with that candidate and what would still be missing
    expect(value.steps).toEqual([{ step: 'life.seed', type: 'release-line', candidates: [RL_DRAFT], recorded: false, missing: ['created'] }]);

    // And "--plan --apply" writes no commit for it
    const before = commitCount(root);
    const snapshot = snapshotPersistence(root);
    const applied = await as(MORGAN, () => adopt(root, { positional: INSTANCE, flags: { plan: true, apply: true }, options: { reason: 'adopt what completes' } }));
    expect(ok<PlanView>(applied).applied).toEqual([]);
    expect(exitCodeForResult(applied)).toBe(0);
    expect(commitCount(root)).toBe(before);
    assertPersistenceUnchanged(root, snapshot, 'adopt --plan --apply of a step with missing');

    // And the command it names, the single form, adopts the candidate
    const single = await as(MORGAN, () => adopt(root, { positional: INSTANCE, options: { step: 'life.seed', element: 'release-line:rl-v1', reason: 'named adoption' } }));
    ok(single);
    expect(commitCount(root)).toBe(before + 1);
    expect(subjectOf(root)).toBe(`workflow: adopt ${INSTANCE} life.seed release-line:rl-v1`);
    expect(head(root)).not.toBe('');
  });
});

describe('task-397 AC 6 — a step whose phase adds two types, one candidate each (red-first)', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));

  const BOTH = `name: life
startable: true
phases:
  - name: both
    role: developer
    actions:
      - 'memory.add(type: release-line, version: "v1")'
      - 'memory.add(type: adr)'
  - name: close
    role: developer
`;

  it('every entry of the step that has a candidate carries missing, and --plan --apply writes nothing for the step', async () => {
    const root = buildLifeRepo({ workflows: { life: BOTH }, documents: { 'docs/adrs/adr-1.md': element('adr', 'adr-1', 'accepted') } });
    roots.push(root);
    await start(root);

    const value = ok<PlanView>(await adopt(root, { positional: INSTANCE, flags: { plan: true } }));
    const entries = [...value.steps].sort((a, b) => a.type.localeCompare(b.type));
    expect(entries.map((entry) => [entry.step, entry.type, entry.candidates.length, entry.missing])).toEqual([
      ['life.both', 'adr', 1, ['created']],
      ['life.both', 'release-line', 1, ['created']],
    ]);

    const before = commitCount(root);
    const snapshot = snapshotPersistence(root);
    const applied = await as(MORGAN, () => adopt(root, { positional: INSTANCE, flags: { plan: true, apply: true }, options: { reason: 'adopt what completes' } }));
    expect(ok<PlanView>(applied).applied).toEqual([]);
    expect(commitCount(root)).toBe(before);
    assertPersistenceUnchanged(root, snapshot, 'adopt --plan --apply of a two-type step');
  });
});
