/**
 * task-406 (dl-196, spec-021 §5, item 2 of the design gate's note): `retrospective.approve` has a selection, and
 * the selection acts on the `retrospective` type. Black-box, through the workflow deduction at HEAD: the phase
 * is lifted verbatim from the repository's own `retrospective.yaml` into a one-phase main, over the repository's
 * own `memory.yaml` and `dna.yaml`, so an approve that still selects a `decision-log` (finds nothing, counts as
 * complete before the approval) fails here.
 *
 * - `retro-<v>` in `draft` or `in-discussion`: the phase is not complete, it is the frontier;
 * - `retro-<v>` in `ready`: the phase is complete.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { dump, load } from 'js-yaml';

import { deduceWorkflowStateAtHead, type InstanceDeduction } from '../../src/core';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

interface Phase {
  readonly name: string;
  readonly [key: string]: unknown;
}

/** The repository's own `approve` phase, in a main of its own bound to a release. */
function approveOnlyMain(): string {
  const retrospective = load(read('.wingfoil/workflows/custom/retrospective.yaml')) as { phases: Phase[] };
  const approve = retrospective.phases.find((phase) => phase.name === 'approve');
  if (approve === undefined) throw new Error('retrospective.yaml has no approve phase');
  return dump({ name: 'retro-approve-only', kind: 'main', element: 'release', phases: [approve] });
}

function element(type: string, id: string, status: string, extra = ''): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;
}

const frontier = (instance: InstanceDeduction): string[] => instance.frontier.map((step) => step.key);

describe('retrospective.approve selection (spec-021 §5)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/retro-approve-only.yaml\n');
    writeFixtureFile(repo, '.wingfoil/workflows/custom/retro-approve-only.yaml', approveOnlyMain());
    writeFixtureFile(repo, '.wingfoil/memory.yaml', read('.wingfoil/memory.yaml'));
    writeFixtureFile(repo, '.wingfoil/dna.yaml', read('.wingfoil/dna.yaml'));
    writeFixtureFile(repo, 'README.md', '# fixture\n');
    commitAll(repo, 'fixture configuration');
  });
  afterEach(() => removeTempDir(repo));

  function deduce(retroStatus: string): InstanceDeduction {
    writeFixtureFile(repo, 'docs/04_memory/planning/rl-v1/rel-v0.9.md', element('release', 'rel-v0.9', 'in-development', 'version: v0.9\n'));
    writeFixtureFile(repo, 'docs/04_memory/design/dls/retro-v0.9.md', element('retrospective', 'retro-v0.9', retroStatus, 'version: v0.9\n'));
    writeFixtureFile(
      repo,
      'docs/05_plans/plan-r.md',
      element('plan', 'plan-r', 'active', 'workflow: "retro-approve-only"\nphase: "approve"\nelement: "rel-v0.9"\n'),
    );
    commitAll(repo, `retro-v0.9 ${retroStatus}`);
    const found = deduceWorkflowStateAtHead(repo).instances.find((entry) => entry.instance.id === 'plan-r');
    if (found === undefined) throw new Error('no instance plan-r');
    return found;
  }

  it.each([['draft'], ['in-discussion']])('with retro-<v> in %s the approve phase is not complete', (status) => {
    const instance = deduce(status);
    expect(frontier(instance)).toEqual(['retro-approve-only.approve@release:rel-v0.9']);
    expect(instance.complete).toBe(false);
  });

  it('with retro-<v> in ready the approve phase is complete', () => {
    const instance = deduce('ready');
    expect(frontier(instance)).toEqual([]);
    expect(instance.complete).toBe(true);
  });
});
