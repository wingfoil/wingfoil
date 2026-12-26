/**
 * task-396 (bug-388, US-6-E2, P4.13; `spec-017` §4.8 "The instance's configuration", §7.12 `--move`, §2
 * `W_INSTANCE_CONFIGURATION_UNREADABLE`; design D1–D6 as ruled at the design gate) — an open instance is deduced
 * against the workflows it started under until the approver moves it. Black-box: the registered `CORE_MODULES`
 * operations on the fixture of `./helpers/rekey-fixture` (`life`: `seed`, `close`; `life-1-plan` started, `seed`
 * adopted, so its frontier is `life.close`), with `deduceWorkflowStateAtHead` for the diagnostics.
 *
 * - AC 1 (documentation, characterization: passes at red): the two scenarios are in the P4.13 feature, `US-6-E2` in the index.
 * - AC 2 and AC 3 (red-first): a restructuring commit leaves each open instance's frontier unchanged and names no
 *   unknown workflow; a later instance follows the new version; `rekey --move` moves, once, only by an approver's record.
 * - D5, D6 (red-first): the unreadable-configuration warning and `Instance.configuration` in `workflow status`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { deduceWorkflowStateAtHead } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import { commitAll, git, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { asIdentity, asMorgan, buildRekeyRepo, call, DEVELOPER, LIFE_FILE, ok, planPath } from './helpers/rekey-fixture';

const DOCS = join(__dirname, '..', '..', 'docs', '02_requirements', '02_bdd');
const FEATURE = readFileSync(join(DOCS, 'features', 'p4-workflow', 'P4.13-state-deduction.feature'), 'utf-8');
const INDEX = readFileSync(join(DOCS, '00_index.md'), 'utf-8');

interface OpenEntry {
  readonly instance: { readonly id: string; readonly configuration?: string };
  readonly frontier: readonly { readonly key: string }[];
}
interface StatusView {
  readonly open: readonly OpenEntry[];
}
interface RekeyView {
  readonly commit: string | null;
  readonly next: { readonly key: string } | null;
}

async function status(root: string): Promise<StatusView> {
  return ok<StatusView>(await call('workflowStatus', root));
}
const frontierOf = async (root: string, id: string): Promise<string[]> => {
  const entry = (await status(root)).open.find((candidate) => candidate.instance.id === id);
  if (entry === undefined) throw new Error(`${id} is not open`);
  return entry.frontier.map((step) => step.key.replace(/@.*$/, ''));
};
const configurationOf = async (root: string, id: string): Promise<string | undefined> => (await status(root)).open.find((entry) => entry.instance.id === id)?.instance.configuration;
const codes = (root: string): string[] => deduceWorkflowStateAtHead(root).diagnostics.map((diagnostic) => diagnostic.code);
const count = (root: string): number => Number(git(root, ['rev-list', '--count', 'HEAD']).trim());

/** `life` with a new first phase `intake` (developer, no evidence: a checkpoint) before `seed`. */
const INSERTED = `name: life
startable: true
phases:
  - name: intake
    role: developer
  - name: seed
    role: developer
    actions:
      - 'memory.add(type: release-line, version: "v1")'
  - name: close
    role: approver
`;

function restructure(root: string): void {
  writeFixtureFile(root, LIFE_FILE, INSERTED);
  commitAll(root, 'insert life.intake before life.seed');
}

describe('task-396 AC 1 — US-6-E2 is stated (characterization)', () => {
  it('the P4.13 feature carries the two scenarios and the index names US-6-E2 on the P4.13 row', () => {
    expect(FEATURE).toContain('  Scenario: In-flight work keeps the workflow version it started with\n');
    expect(FEATURE).toContain('    Then "wingfoil workflow status" reports the same current steps as before the commit\n');
    expect(FEATURE).toContain('    And no open workflow is reported as naming an unknown workflow\n');
    expect(FEATURE).toContain('    And each workflow started after the commit follows the new version\n');
    expect(FEATURE).toContain("  Scenario: In-flight work moves to the new workflow version only by an approver's record\n");
    expect(FEATURE).toContain(`    When I run "wingfoil workflow rekey <instance> --move --reason '<why>'" as the approver\n`);
    expect(FEATURE).toContain('    Then one commit with no file change, subject "workflow: rekey <instance>", records the move\n');
    expect(FEATURE).toContain('    And "wingfoil workflow status" reports its progress against the workflows at HEAD');
    const row = INDEX.split('\n').find((line) => line.startsWith('| P4.13 '));
    expect(row).toContain('US-6-E2');
  });
});

describe('task-396 AC 2, AC 3 — In-flight work keeps the workflow version it started with', () => {
  let root: string;
  beforeEach(async () => {
    root = await buildRekeyRepo({ secondInstance: true, rename: false });
  });
  afterEach(() => removeTempDir(root));

  it('an inserted phase before the current step leaves both open instances\' frontiers unchanged', async () => {
    const before = [await frontierOf(root, 'life-1-plan'), await frontierOf(root, 'life-2-plan')];
    expect(before[0]).toEqual(['life.close']);
    restructure(root);
    expect([await frontierOf(root, 'life-1-plan'), await frontierOf(root, 'life-2-plan')]).toEqual(before);
    expect(codes(root)).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
  });

  it('a renamed workflow leaves every open instance deduced, none W_INSTANCE_WORKFLOW_UNKNOWN', async () => {
    const before = await frontierOf(root, 'life-1-plan');
    writeFixtureFile(root, LIFE_FILE, INSERTED.replace('name: life\n', 'name: life-renamed\n'));
    commitAll(root, 'rename workflow life to life-renamed');
    expect(await frontierOf(root, 'life-1-plan')).toEqual(before);
    expect(codes(root)).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
  });

  it('a phase changed to another role leaves the frontier unchanged', async () => {
    const before = await frontierOf(root, 'life-1-plan');
    writeFixtureFile(root, LIFE_FILE, INSERTED.replace('  - name: close\n    role: approver\n', '  - name: close\n    role: developer\n'));
    commitAll(root, 'life.close to developer');
    expect(await frontierOf(root, 'life-1-plan')).toEqual(before);
  });

  it('an instance started after the commit follows the new version; the one before keeps the old', async () => {
    restructure(root);
    const third = ok<{ instance: { id: string } }>(await asIdentity(DEVELOPER, () => call('workflowStart', root, 'life', { set: ['phase=3'] }))).instance.id;
    expect(third).toBe('life-3-plan');
    expect(await frontierOf(root, 'life-3-plan')).toEqual(['life.intake']);
    expect(await frontierOf(root, 'life-1-plan')).toEqual(['life.close']);
  });

  it('workflow status shows the configuration commit only for an instance that reads other workflows than HEAD\'s (D6)', async () => {
    expect(await configurationOf(root, 'life-1-plan')).toBeUndefined();
    restructure(root);
    const start = git(root, ['log', '--diff-filter=A', '--format=%H', '--', planPath(root, 'life-1-plan')]).trim();
    expect(await configurationOf(root, 'life-1-plan')).toBe(start);
    expect(await configurationOf(root, 'life-1-plan')).toMatch(/^[0-9a-f]{40}$/);
    const third = ok<{ instance: { id: string } }>(await asIdentity(DEVELOPER, () => call('workflowStart', root, 'life', { set: ['phase=3'] }))).instance.id;
    expect(await configurationOf(root, third)).toBeUndefined();
  });
});

describe('task-396 D5 — a start configuration that does not load', () => {
  it('is replaced by HEAD\'s workflows, with W_INSTANCE_CONFIGURATION_UNREADABLE as a warning on the plan', async () => {
    const root = await buildRekeyRepo({ rename: false });
    try {
      // HEAD drops the release-line type the start's `seed` adds, and its workflow stops using it.
      writeFixtureFile(root, '.wingfoil/memory.yaml', readFileSync(join(root, '.wingfoil/memory.yaml'), 'utf-8').split('  release-line:')[0]!);
      writeFixtureFile(root, LIFE_FILE, 'name: life\nstartable: true\nphases:\n  - name: seed\n    role: developer\n  - name: close\n    role: approver\n');
      commitAll(root, 'drop release-line and its use');
      const found = deduceWorkflowStateAtHead(root).diagnostics.filter((diagnostic) => diagnostic.code === 'W_INSTANCE_CONFIGURATION_UNREADABLE');
      expect(found).toHaveLength(1);
      expect(found[0]!.message).toContain('the workflows instance life-1-plan reads, at ');
      expect(found[0]!.message).toContain("do not load");
      expect(found[0]!.message).toContain("; it is deduced against HEAD's");
      expect(codes(root)).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
      expect(await frontierOf(root, 'life-1-plan')).toEqual(['life.seed']);
    } finally {
      removeTempDir(root);
    }
  });
});

describe('task-396 D3 — workflow rekey --move moves an instance to HEAD\'s workflows, by an approver\'s record', () => {
  let root: string;
  beforeEach(async () => {
    root = await buildRekeyRepo({ rename: false });
    restructure(root);
  });
  afterEach(() => removeTempDir(root));

  const move = (reason = 'adopt the intake phase'): ReturnType<typeof call> => asMorgan(() => call('workflowRekey', root, 'life-1-plan', { reason }, { move: true }));

  it('writes one empty commit "workflow: rekey <id>" with Approver, Reason and WingFoil-Move; status then follows HEAD', async () => {
    const before = count(root);
    expect(await frontierOf(root, 'life-1-plan')).toEqual(['life.close']);
    const result = await move();
    const value = ok<RekeyView>(result);
    expect(exitCodeForResult(result)).toBe(0);
    expect(count(root)).toBe(before + 1);
    expect(value.commit).toBe(git(root, ['rev-parse', 'HEAD']).trim());
    expect(git(root, ['show', '--stat', '--format=', 'HEAD']).trim()).toBe('');
    const message = git(root, ['log', '-1', '--format=%B']).trim();
    expect(message.startsWith('workflow: rekey life-1-plan\n\n')).toBe(true);
    expect(message).toContain('Approver: Morgan <morgan@example.invalid> (approver)');
    expect(message).toContain('Reason: adopt the intake phase');
    const trailers = message.split('\n\n').pop()!.split('\n');
    expect(trailers).toEqual(expect.arrayContaining(['WingFoil-Instance: life-1-plan', 'WingFoil-Move: life']));
    expect(trailers.some((line) => line.startsWith('WingFoil-Rekey-From'))).toBe(false);
    expect(await frontierOf(root, 'life-1-plan')).toEqual(['life.intake']);
    expect(await configurationOf(root, 'life-1-plan')).toBeUndefined();
  });

  it('a later change to the workflows does not reach the moved instance', async () => {
    ok(await move());
    const moved = await frontierOf(root, 'life-1-plan');
    writeFixtureFile(root, LIFE_FILE, INSERTED.replace('  - name: intake\n    role: developer\n', '  - name: intake\n    role: developer\n  - name: extra\n    role: developer\n'));
    commitAll(root, 'insert life.extra');
    expect(await frontierOf(root, 'life-1-plan')).toEqual(moved);
    expect(await configurationOf(root, 'life-1-plan')).toMatch(/^[0-9a-f]{40}$/);
  });

  it('repeated on an instance that already reads HEAD\'s workflows: nothing written, commit null, exit 0', async () => {
    ok(await move());
    const before = count(root);
    const result = await move();
    expect(ok<RekeyView>(result).commit).toBeNull();
    expect(exitCodeForResult(result)).toBe(0);
    expect(count(root)).toBe(before);
  });

  it('--move with --from or --to is a usage error: "invalid flag value: --move takes no --from or --to"', async () => {
    const before = count(root);
    await asMorgan(async () => {
      await expect(call('workflowRekey', root, 'life-1-plan', { from: 'life.seed', reason: 'r' }, { move: true })).rejects.toThrow('invalid flag value: --move takes no --from or --to');
      await expect(call('workflowRekey', root, 'life-1-plan', { to: 'life.seed', reason: 'r' }, { move: true })).rejects.toThrow('invalid flag value: --move takes no --from or --to');
    });
    expect(count(root)).toBe(before);
  });

  it("--move when HEAD does not load the workflow as startable: CONFLICT \"cannot move <id>: HEAD does not load workflow '<workflow>' as startable\"", async () => {
    writeFixtureFile(root, LIFE_FILE, INSERTED.replace('name: life\n', 'name: life-renamed\n'));
    commitAll(root, 'rename workflow life');
    const before = count(root);
    const result = await move();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('CONFLICT');
    expect(result.error.message).toBe("cannot move life-1-plan: HEAD does not load workflow 'life' as startable");
    expect(exitCodeForResult(result)).toBe(1);
    expect(count(root)).toBe(before);
  });
});
