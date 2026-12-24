/**
 * task-398 AC 8 (`bug-560`) — a `git log` of one path that does not mean to follow renames passes `--no-follow`, so a
 * user's `log.follow=true` neither follows renames nor drops merges from it. Pinned through two readers:
 * `workflow tree` on a run ended by a merge that itself changes the plan, and `auditAttribution` on the plan's path.
 * The `--follow` readers of `src/memory/history.ts` keep following: `reconstructMemoryTransitions` of a moved element
 * gives the same entries with the setting on and off (characterization).
 *
 * Expected red: under `log.follow=true` the merge ending the run is dropped, so `workflow tree` reports
 * `workflow run never opened: bug-ingest-1-plan` and `auditAttribution` lists fewer commits. The `log.follow=false` cases
 * and the moved-element case pass on first run.
 */
import { auditAttribution, reconstructMemoryTransitions } from '../../src/memory/audit';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { callTree, CLOSED_INSTANCE, treeValue } from './helpers/closed-run-fixture';

const roots: string[] = [];
afterAll(() => roots.forEach(removeTempDir));

const PLAN_PATH = `docs/plans/${CLOSED_INSTANCE}.md`;
const plan = (status: string, note: string): string =>
  `---\nid: "${CLOSED_INSTANCE}"\ntype: plan\ntitle: "${CLOSED_INSTANCE}"\nstatus: ${status}\nworkflow: "bug-ingest"\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Body\n\n${note}\n`;

/**
 * A repository with the closed-run configuration, the marked add and the submit of the plan, then two branches that
 * edit the plan's note differently, and a merge that resolves the conflict and ends the run (`active → done`): the
 * merge differs from both parents on the plan, so it is in the path's history unless `log.follow` drops it.
 */
function mergeEndedRun(logFollow: boolean): string {
  const root = makeTempGitRepo();
  roots.push(root);
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/bug-ingest.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/bug-ingest.yaml', 'name: bug-ingest\nkind: main\nphases:\n  - name: capture\n    role: developer\n');
  writeFixtureFile(root, '.wingfoil/memory.yaml', 'version: 1.0\ntypes:\n  plan:\n    path: "docs/plans/{id}.md"\n    states:\n      sequence: [ draft, active, done ]\n      waiting: [ active ]\n');
  writeFixtureFile(root, '.wingfoil/dna.yaml', 'version: 1.0\nmodules:\n  - name: core\n    path: src/core\nstacks:\n  technologies:\n    - name: TypeScript\n      category: language\nteam:\n  members:\n    - name: WingFoil Test\n      email: wf-test@example.invalid\n      roles: [ approver, developer ]\n  roles:\n    - name: approver\n    - name: developer\npaths:\n  sources: [ src/ ]\n');
  commitAll(root, 'fixture configuration');
  writeFixtureFile(root, PLAN_PATH, plan('draft', 'base'));
  commitAll(root, `wf(plan): add ${CLOSED_INSTANCE}\n\nWingFoil-Start: bug-ingest`);
  writeFixtureFile(root, PLAN_PATH, plan('active', 'base'));
  commitAll(root, `wf(plan): submit ${CLOSED_INSTANCE}`);
  git(root, ['checkout', '--quiet', '-b', 'side']);
  writeFixtureFile(root, PLAN_PATH, plan('active', 'side'));
  commitAll(root, 'docs: side note');
  git(root, ['checkout', '--quiet', '-']);
  writeFixtureFile(root, PLAN_PATH, plan('active', 'main'));
  commitAll(root, 'docs: main note');
  try {
    git(root, ['merge', '--no-commit', '--no-ff', 'side']);
  } catch {
    // the conflict is the point: the resolution below is the merge's own change
  }
  writeFixtureFile(root, PLAN_PATH, plan('done', 'merged'));
  git(root, ['add', '-A']);
  git(root, ['commit', '--quiet', '-m', `wf(plan): finalize ${CLOSED_INSTANCE} [active → done]`]);
  git(root, ['config', 'log.follow', logFollow ? 'true' : 'false']);
  return root;
}

describe('task-398 AC 8 — single-path git log readers are immune to log.follow (bug-560)', () => {
  it('characterization: workflow tree on a merge-ended run finds the run with log.follow=false', async () => {
    const root = mergeEndedRun(false);
    const result = await callTree(root, { positional: CLOSED_INSTANCE });
    expect(result.ok).toBe(true);
  });

  it('red-first: workflow tree on a merge-ended run answers the same under log.follow=true', async () => {
    // The two repositories are built apart, so their shas and dates differ: compare the value with both masked.
    const masked = (value: unknown): string =>
      JSON.stringify(value).replace(/\b[0-9a-f]{40}\b/g, '<sha>').replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})/g, '<date>');
    const off = masked(treeValue(await callTree(mergeEndedRun(false), { positional: CLOSED_INSTANCE })));
    const on = masked(treeValue(await callTree(mergeEndedRun(true), { positional: CLOSED_INSTANCE })));
    expect(on).toEqual(off);
  });

  it('red-first: auditAttribution on the plan path lists the same commits under log.follow=true as under false', () => {
    const off = auditAttribution(mergeEndedRun(false), [PLAN_PATH]);
    const on = auditAttribution(mergeEndedRun(true), [PLAN_PATH]);
    expect(off.length).toBeGreaterThan(0);
    // Shas differ between the two repositories built apart: compare the subjects, in order.
    expect(on.map((entry) => entry.subject)).toEqual(off.map((entry) => entry.subject));
  });
});

describe('task-398 AC 8 — the --follow readers keep following renames (characterization)', () => {
  it('reconstructMemoryTransitions of a moved element gives the same entries with log.follow on and off', () => {
    const run = (logFollow: boolean): unknown => {
      const root = makeTempGitRepo();
      roots.push(root);
      git(root, ['config', 'log.follow', logFollow ? 'true' : 'false']);
      writeFixtureFile(root, 'docs/a/t-1.md', '---\nid: "t-1"\ntype: task\ntitle: "t-1"\nstatus: draft\n---\n\nBody of the task t-1, long enough to be a rename.\nSecond line.\nThird line.\n');
      commitAll(root, 'wf(task): add t-1');
      writeFixtureFile(root, 'docs/a/t-1.md', '---\nid: "t-1"\ntype: task\ntitle: "t-1"\nstatus: pending\n---\n\nBody of the task t-1, long enough to be a rename.\nSecond line.\nThird line.\n');
      commitAll(root, 'wf(task): submit t-1');
      git(root, ['mv', 'docs/a/t-1.md', 'docs/b-t-1.md']);
      commitAll(root, 'docs: move t-1');
      return reconstructMemoryTransitions(root, 'docs/b-t-1.md');
    };
    // Built apart, so shas and dates differ: compare the entries with both masked.
    const masked = (value: unknown): string =>
      JSON.stringify(value).replace(/\b[0-9a-f]{40}\b/g, '<sha>').replace(/\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})/g, '<date>');
    const off = run(false) as unknown[];
    const on = run(true) as unknown[];
    expect(off.length).toBeGreaterThan(0);
    expect(masked(on)).toEqual(masked(off));
  });
});
