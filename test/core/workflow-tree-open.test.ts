/**
 * task-383 AC 2 (red-first, `bug-485`; `spec-017` §7.13 "An open run", §8 `RunTree` / `PhaseNode` / `PhaseEvidence`)
 * — `wingfoil workflow tree <open ref>` returns an open instance's nested tree: per included workflow and iteration
 * element, each phase's state and its evidence.
 *
 * Through the registered `CORE_MODULES` operation `workflow.workflowTree` (`./helpers/closed-run-fixture.ts`'s
 * lookup: until it is registered each case fails at runtime with `workflow.workflowTree is not registered`), on the
 * held fixture (`./helpers/held-ungated-fixture.ts`, as it is): one marked `sw-life-cycle` instance whose `delivery`
 * iterates the release lines, `rl-1`'s `releases` iterating `release-1` and `release-2` through `sprint`.
 *
 * The states, counts, step keys and evidence kinds are the code build's own answers on the same project (`node
 * dist/cli.js workflow status --format json` and `workflow show sw-life-cycle --format json`), recorded in the
 * task's red notes. Every status there is set by one hand commit with no `wf()` subject, so no bracketed transition
 * names one: every `state` evidence carries `commit: null` (D3 (b)). The console bytes are
 * `test/cli/workflow-tree.integration.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES, type StatusResult } from '../../src/core';
import type { CoreResult } from '../../src/core/types';
import { git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { callTree, treeValue } from './helpers/closed-run-fixture';
import { HELD_FRONTIER, HELD_INSTANCE, HELD_TREE, writeHeldUngatedProject } from './helpers/held-ungated-fixture';

const FEATURES = join(__dirname, '..', '..', 'docs', '02_requirements', '02_bdd', 'features', 'p4-workflow');
const P4_5 = readFileSync(join(FEATURES, 'P4.5-workflow-status.feature'), 'utf-8');

type Json = Record<string, unknown>;
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;

const statusOp = CORE_MODULES.find((module) => module.name === 'workflow')?.operations['workflowStatus'];

async function status(root: string, ref: string): Promise<StatusResult> {
  if (statusOp === undefined) throw new Error('no workflowStatus operation in CORE_MODULES');
  const value = await statusOp.fn({ root, positional: ref });
  const result = (typeof value === 'object' && value !== null && 'ok' in value ? value : { ok: true, value }) as CoreResult<StatusResult>;
  if (!result.ok) throw new Error(`workflow status refused: ${result.error.message}`);
  return result.value;
}

describe('task-383 BDD — P4.5 "Read an open run\'s nested tree"', () => {
  it('the feature file carries the scenario', () => {
    expect(P4_5.split('\n')).toContain("  Scenario: Read an open run's nested tree");
  });
});

describe('task-383 AC 2 (bug-485) — workflow tree <open ref>: the nested tree with its evidence', () => {
  let repo: string;
  let byInstance: Json;
  let byName: Json;
  let statusValue: StatusResult;
  beforeAll(async () => {
    repo = makeTempGitRepo();
    writeHeldUngatedProject(repo);
    statusValue = await status(repo, HELD_INSTANCE);
    byInstance = asJson(treeValue(await callTree(repo, { positional: HELD_INSTANCE })));
    byName = asJson(treeValue(await callTree(repo, { positional: 'sw-life-cycle' })));
  });
  afterAll(() => removeTempDir(repo));

  it("Read an open run's nested tree — the tree per included workflow and iteration element, each phase's state and evidence", () => {
    expect(byInstance['tree']).toEqual(HELD_TREE);
  });

  it('the workflow name and the open instance id select the same run and give the same value', () => {
    expect(byName).toEqual(byInstance);
  });

  it('run: the instance workflow status reports, open, plan draft, start = the marked add, no end, deduced at HEAD; preview false', () => {
    const headSha = git(repo, ['rev-parse', 'HEAD']).trim();
    const addSha = git(repo, ['rev-parse', 'HEAD^1']).trim();
    expect(byInstance['baseline']).toEqual({ rev: 'HEAD', commit: headSha });
    expect(byInstance['run']).toEqual({
      instance: asJson(statusValue.open[0]!.instance),
      open: true,
      planStatus: 'draft',
      startCommit: addSha,
      endCommit: null,
      deducedAt: headSha,
    });
    expect(byInstance['preview']).toBe(false);
  });

  it('frontier: the steps workflow status builds for the instance (the same builder), in frontier order; adoptions []; diagnostics []', () => {
    expect(byInstance['frontier']).toEqual(asJson(statusValue.open[0]!.frontier));
    expect((byInstance['frontier'] as { key: string }[]).map((step) => step.key)).toEqual(HELD_FRONTIER);
    expect(byInstance['adoptions']).toEqual([]);
    expect(byInstance['diagnostics']).toEqual([]);
  });

  it('a pending phase node carries exactly phase and state: deduction does not evaluate it', () => {
    const phases = (byInstance['tree'] as { phases: Json[] }).phases;
    expect(Object.keys(phases[3]!)).toEqual(['phase', 'state']);
  });
});
