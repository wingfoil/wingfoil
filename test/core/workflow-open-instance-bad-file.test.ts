/**
 * task-407 Risk 3 of the design (reject of 2026-12-26, point 5; `bug-482`, `task-396`'s `spec-017` §4.8 "The instance's
 * configuration") — an open instance reads the workflows of its start commit. When one file of that commit declares
 * neither `startable` nor `includable`, the reads deduce the instance against its own workflows, not HEAD's, and report no
 * `W_INSTANCE_CONFIGURATION_UNREADABLE`: the file is the one error `bug-482` lets a read answer through.
 *
 * Fixture: `life-1-plan` is written at a commit whose manifest also includes `draft.yaml` (neither flag) — the start is
 * re-committed on a history where `draft.yaml` is already there, with the message `workflow start` wrote — then adopted at
 * `life.seed`; a later commit inserts a first phase `intake` into `life` and makes `draft` includable, so HEAD loads
 * strictly. Black-box: the registered `workflow.status` operation and `deduceWorkflowStateAtHead`.
 *
 * Red-first: today the load of the start commit is strict, the instance falls back to HEAD's workflows and the frontier is
 * `life.intake`.
 */
import { deduceWorkflowStateAtHead } from '../../src/core';
import { commitAll, git, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

import { adoptByHand, asIdentity, buildRekeyRepo, call, DEVELOPER, LIFE_FILE, ok, planPath } from './helpers/rekey-fixture';

const DRAFT_FILE = '.wingfoil/workflows/custom/draft.yaml';
const MANIFEST = '.wingfoil/workflows.yaml';
const WITH_DRAFT = 'version: 1.0\ninclude:\n  - workflows/custom/life.yaml\n  - workflows/custom/draft.yaml\n';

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

interface StatusView {
  readonly open: readonly { readonly instance: { readonly id: string; readonly configuration?: string }; readonly frontier: readonly { readonly key: string }[] }[];
}

/** `life-1-plan` started on a commit that also holds the bad `draft.yaml`, adopted at `life.seed`, then `life` restructured at HEAD. */
async function build(): Promise<{ root: string; start: string }> {
  const root = await buildRekeyRepo({ rename: false });
  const plan = planPath(root, 'life-1-plan');
  const started = git(root, ['log', '--diff-filter=A', '--format=%H', '--', plan]).trim();
  const message = git(root, ['log', '-1', '--format=%B', started]);
  const fixture = git(root, ['rev-parse', `${started}~1`]).trim();
  const planText = git(root, ['show', `${started}:${plan}`]);
  git(root, ['reset', '--hard', '--quiet', fixture]);
  writeFixtureFile(root, DRAFT_FILE, 'name: draft\nphases:\n  - name: idle\n');
  writeFixtureFile(root, MANIFEST, WITH_DRAFT);
  commitAll(root, 'a workflow file neither startable nor includable');
  writeFixtureFile(root, plan, planText);
  git(root, ['add', '-A']);
  await asIdentity(DEVELOPER, async () => {
    git(root, ['commit', '--quiet', '--cleanup=whitespace', '-m', message]);
  });
  const start = git(root, ['rev-parse', 'HEAD']).trim();
  adoptByHand(root, 'life-1-plan', 'life.seed', 'release-line:rl-v1');
  writeFixtureFile(root, LIFE_FILE, INSERTED);
  writeFixtureFile(root, DRAFT_FILE, 'name: draft\nincludable: true\nphases:\n  - name: idle\n');
  commitAll(root, 'insert life.intake and make draft includable');
  return { root, start };
}

describe('task-407 Risk 3 — an open instance whose start commit holds a file neither startable nor includable', () => {
  let root: string;
  let start: string;
  beforeEach(async () => {
    ({ root, start } = await build());
  });
  afterEach(() => removeTempDir(root));

  it('the reads deduce it against its own workflows, not HEAD\'s: frontier life.close, configuration the start commit', async () => {
    const status = ok<StatusView>(await call('workflowStatus', root));
    const entry = status.open.find((candidate) => candidate.instance.id === 'life-1-plan');
    expect(entry?.frontier.map((step) => step.key.replace(/@.*$/, ''))).toEqual(['life.close']);
    expect(entry?.instance.configuration).toBe(start);
  });

  it('and reports no W_INSTANCE_CONFIGURATION_UNREADABLE nor W_INSTANCE_WORKFLOW_UNKNOWN', () => {
    const codes = deduceWorkflowStateAtHead(root).diagnostics.map((diagnostic) => diagnostic.code);
    expect(codes).not.toContain('W_INSTANCE_CONFIGURATION_UNREADABLE');
    expect(codes).not.toContain('W_INSTANCE_WORKFLOW_UNKNOWN');
  });
});
