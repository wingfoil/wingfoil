/**
 * task-396 (bug-388, US-6-E2; `spec-017` §1.2, §4.8; review reject of 2026-12-23, findings 1 and 2) — black-box, on the
 * fixture of `./helpers/rekey-fixture` (`life`: `seed`, `close`; `life-1-plan` started, `seed` adopted):
 *
 * - finding 1 (red-first): an uncommitted file that matches a `produces:` pattern only an instance's older
 *   workflows declare is `W_UNCOMMITTED_INPUTS`, as it is for a pattern HEAD declares;
 * - finding 2 (characterization): evidence added to a phase already complete (a `produces:` on `life.seed`) leaves
 *   every open instance's frontier unchanged and names no unknown workflow; a later instance follows the new version.
 */
import { deduceWorkflowStateAtHead } from '../../src/core';
import { commitAll, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { asIdentity, buildRekeyRepo, call, DEVELOPER, LIFE_FILE, ok } from './helpers/rekey-fixture';

interface OpenEntry {
  readonly instance: { readonly id: string };
  readonly frontier: readonly { readonly key: string }[];
}
interface StatusView {
  readonly open: readonly OpenEntry[];
  readonly diagnostics: readonly { readonly code: string; readonly file: string }[];
}

const status = async (root: string): Promise<StatusView> => ok<StatusView>(await call('workflowStatus', root));
const frontierOf = async (root: string, id: string): Promise<string[]> => {
  const entry = (await status(root)).open.find((candidate) => candidate.instance.id === id);
  if (entry === undefined) throw new Error(`${id} is not open`);
  return entry.frontier.map((step) => step.key.replace(/@.*$/, ''));
};
const codes = (root: string): string[] => deduceWorkflowStateAtHead(root).diagnostics.map((diagnostic) => diagnostic.code);

const SEED_ACTION = `      - 'memory.add(type: release-line, version: "v1")'\n`;

/** `life` as the instances start under it: its `close` phase produces `notes/old.md`. */
const WITH_PRODUCES = `name: life
startable: true
phases:
  - name: seed
    role: developer
    actions:
${SEED_ACTION}  - name: close
    role: approver
    produces: [ "notes/old.md" ]
`;

/** HEAD's `life`: a new first phase, and `close` no longer produces `notes/old.md`. */
const RESTRUCTURED = `name: life
startable: true
phases:
  - name: intake
    role: developer
  - name: seed
    role: developer
    actions:
${SEED_ACTION}  - name: close
    role: approver
`;

describe('task-396 finding 1 — uncommitted inputs are matched against every configuration an instance reads', () => {
  let root: string;
  beforeEach(async () => {
    root = await buildRekeyRepo({ rename: false, life: WITH_PRODUCES });
    writeFixtureFile(root, LIFE_FILE, RESTRUCTURED);
    commitAll(root, 'restructure life, dropping close.produces');
  });
  afterEach(() => removeTempDir(root));

  const uncommittedFiles = (): string[] =>
    deduceWorkflowStateAtHead(root)
      .diagnostics.filter((diagnostic) => diagnostic.code === 'W_UNCOMMITTED_INPUTS')
      .map((diagnostic) => diagnostic.file);

  it('a dirty file matching a produces pattern only the instance\'s older version declares is one W_UNCOMMITTED_INPUTS', () => {
    expect(uncommittedFiles()).toEqual([]);
    writeFixtureFile(root, 'notes/old.md', 'draft\n');
    expect(uncommittedFiles()).toEqual(['notes/old.md']);
  });

  it('control (characterization): a dirty file matching a pattern HEAD declares is reported the same way', () => {
    writeFixtureFile(root, LIFE_FILE, RESTRUCTURED.replace('    role: approver\n', '    role: approver\n    produces: [ "notes/new.md" ]\n'));
    commitAll(root, 'close produces notes/new.md');
    writeFixtureFile(root, 'notes/new.md', 'draft\n');
    expect(uncommittedFiles()).toEqual(['notes/new.md']);
  });

  it('control (characterization): a dirty file no configuration declares is not reported', () => {
    writeFixtureFile(root, 'notes/unrelated.md', 'draft\n');
    expect(uncommittedFiles()).toEqual([]);
  });

  it('the same through workflow status: the warning is in its diagnostics', async () => {
    writeFixtureFile(root, 'notes/old.md', 'draft\n');
    const found = (await status(root)).diagnostics.filter((diagnostic) => diagnostic.code === 'W_UNCOMMITTED_INPUTS');
    expect(found.map((diagnostic) => diagnostic.file)).toEqual(['notes/old.md']);
  });
});

describe('task-396 finding 2 (AC 2, AC 3) — evidence added to a completed phase', () => {
  let root: string;
  beforeEach(async () => {
    root = await buildRekeyRepo({ secondInstance: true, rename: false });
  });
  afterEach(() => removeTempDir(root));

  /** HEAD's `life.seed`, complete on both open instances, gains a `produces:` file none of them has. */
  const addEvidence = (): void => {
    writeFixtureFile(root, LIFE_FILE, RESTRUCTURED.replace(SEED_ACTION, `${SEED_ACTION}    produces: [ "out/seed-report.md" ]\n`));
    commitAll(root, 'add produces to life.seed');
  };

  it('leaves both open instances\' frontiers unchanged and names no unknown workflow', async () => {
    const before = [await frontierOf(root, 'life-1-plan'), await frontierOf(root, 'life-2-plan')];
    expect(before[0]).toEqual(['life.close']);
    addEvidence();
    expect([await frontierOf(root, 'life-1-plan'), await frontierOf(root, 'life-2-plan')]).toEqual(before);
    expect(codes(root)).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
  });

  it('an instance started after the commit follows the new version; the one before keeps the old', async () => {
    addEvidence();
    const third = ok<{ instance: { id: string } }>(await asIdentity(DEVELOPER, () => call('workflowStart', root, 'life', { set: ['phase=3'] }))).instance.id;
    expect(await frontierOf(root, third)).toEqual(['life.intake']);
    expect(await frontierOf(root, 'life-1-plan')).toEqual(['life.close']);
  });
});
