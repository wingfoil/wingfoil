/**
 * task-397 AC 3 (`bug-424`; `spec-017` §4.8, §7.12 "The workflow form"; design "What it maps") — a renamed
 * sub-workflow: `--from` is not the instance's own workflow. The instance's workflow `life` includes `sub`, which is
 * renamed `subb`; a phase record names `sub.moved`. `rekey --from sub --to subb` writes the record, the instance
 * stays `life`, and the earlier record is read under the new name (`subb.moved`). Characterization: the operation
 * already does it, so these pass at red.
 */
import { deduceWorkflowStateAtHead } from '../../src/core';
import { git, removeTempDir } from '../storage/helpers/git-fixture';
import { asMorgan, call, ok } from './helpers/rekey-fixture';
import { buildSubRepo, renameSub } from './helpers/rekey-sub-fixture';

interface RekeyView {
  readonly instance: { readonly id: string; readonly workflow: string };
  readonly from: string;
  readonly to: string;
  readonly remapped: number;
  readonly commit: string | null;
  readonly next: { readonly key: string } | null;
}

const orphans = (root: string): string[] => deduceWorkflowStateAtHead(root).diagnostics.filter((d) => d.code === 'W_PROVENANCE_ORPHAN').map((d) => d.message);

describe('task-397 AC 3 — a renamed sub-workflow (characterization)', () => {
  let root: string;
  beforeEach(async () => {
    root = await buildSubRepo();
  });
  afterEach(() => removeTempDir(root));

  it('premise: before the rename the record of sub.moved is no orphan', () => {
    expect(orphans(root)).toEqual([]);
  });

  it('--from sub --to subb: the record is written, the instance stays life, and the earlier record counts as subb.moved', async () => {
    renameSub(root);
    expect(orphans(root).join('\n')).toContain('sub.moved');

    const before = Number(git(root, ['rev-list', '--count', 'HEAD']).trim());
    const value = ok<RekeyView>(await asMorgan(() => call('workflowRekey', root, 'life-1-plan', { from: 'sub', to: 'subb', reason: 'sub-workflow renamed' })));

    expect(Number(git(root, ['rev-list', '--count', 'HEAD']).trim())).toBe(before + 1);
    expect(git(root, ['log', '-1', '--format=%s']).trim()).toBe('workflow: rekey life-1-plan sub subb');
    expect(value).toMatchObject({ from: 'sub', to: 'subb', remapped: 1, commit: git(root, ['rev-parse', 'HEAD']).trim() });
    expect(value.instance).toMatchObject({ id: 'life-1-plan', workflow: 'life' });
    expect(orphans(root)).toEqual([]);
    // The phase `first` is complete under the new name: the checkpoint after it is next.
    expect(value.next?.key).toMatch(/^life\.close(@|$)/);
  });

  it('the same mapping recorded again writes nothing', async () => {
    renameSub(root);
    ok(await asMorgan(() => call('workflowRekey', root, 'life-1-plan', { from: 'sub', to: 'subb', reason: 'sub-workflow renamed' })));
    const before = Number(git(root, ['rev-list', '--count', 'HEAD']).trim());
    const again = ok<RekeyView>(await asMorgan(() => call('workflowRekey', root, 'life-1-plan', { from: 'sub', to: 'subb', reason: 'sub-workflow renamed' })));
    expect(again).toMatchObject({ remapped: 0, commit: null });
    expect(Number(git(root, ['rev-list', '--count', 'HEAD']).trim())).toBe(before);
  });
});
