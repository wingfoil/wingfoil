/**
 * task-402 AC 4 (`dl-224` (a)) — the scaffold's `plan` declares `parked` as a side state, in every template (Kanban
 * included), so a freshly `init`'d project can park a run and resume it.
 *
 * - red-first: the scaffolded `.wingfoil/memory.yaml` of each template loads and its `plan` machine declares
 *   `side: { parked: { from: active } }`, a `sequence` that is still `[draft, active, done]`, and `waiting: [active]`.
 * - red-first: in an `init`'d Kanban project a plan `active` is parked and resumed with the real verbs, and
 *   `memory history` lists both.
 *
 * Black-box: the scaffold's output (`templateScaffold`) and the registered `CORE_MODULES` operations.
 */
import { load as loadYaml } from 'js-yaml';

import { CORE_MODULES } from '../../src/core';
import { initWingfoilProject } from '../../src/core/init';
import { MemoryYaml } from '../../src/memory/schema';
import { TEMPLATES, templateScaffold } from '../../src/storage/templates';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

function memoryOp(name: string) {
  const op = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!op) throw new Error(`memory.${name} is not registered`);
  return op.fn as (input: Record<string, unknown>) => Promise<{ ok: boolean; value?: unknown; error?: { message: string } }>;
}

describe('the scaffold declares the side state of `plan` (AC 4)', () => {
  it.each(TEMPLATES.map((def) => [def.name, def] as const))('%s: the `plan` machine has `side: { parked: { from: active } }`', (_name, def) => {
    const text = templateScaffold(def).find((file) => file.path === '.wingfoil/memory.yaml')!.content;
    const parsed = MemoryYaml.parse(loadYaml(text));
    const states = parsed.types['plan']!.states as unknown as { sequence: string[]; waiting?: string[]; side?: unknown };
    expect(states.sequence).toEqual(['draft', 'active', 'done']);
    expect(states.waiting).toEqual(['active']);
    expect(states.side).toEqual({ parked: { from: 'active' } });
  });

  it('the scaffolded comment names the two verbs', () => {
    const text = templateScaffold(TEMPLATES.find((def) => def.name === 'Kanban')!).find((file) => file.path === '.wingfoil/memory.yaml')!.content;
    expect(text).toContain('memory park');
    expect(text).toContain('memory resume');
  });
});

describe('an init\'d Kanban project parks and resumes a run (AC 4)', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
    initWingfoilProject(repo, 'Kanban');
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: park `active → parked`, resume `parked → active`, both read back by `memory history`', async () => {
    const memory = MemoryYaml.parse(loadYaml(templateScaffold(TEMPLATES.find((def) => def.name === 'Kanban')!).find((file) => file.path === '.wingfoil/memory.yaml')!.content));
    const path = memory.types['plan']!.path.replace('{scope}', 'run').replace('{id}', 'run-1-plan');
    writeFixtureFile(repo, path, `---\nid: "run-1-plan"\ntype: plan\ntitle: "run"\nstatus: active\nworkflow: "x"\nphase: "1"\nelement: ""\nparent: ""\n---\n\n## Steps\n`);
    commitAll(repo, 'a started run');

    const parked = await memoryOp('memoryPark')({ root: repo, positional: 'run-1-plan', positionals: ['run-1-plan'], options: { reason: 'later' } });
    expect(parked.ok).toBe(true);
    expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe('wf(plan): park run-1-plan [active → parked]');
    const resumed = await memoryOp('memoryResume')({ root: repo, positional: 'run-1-plan', positionals: ['run-1-plan'], options: { reason: 'now' } });
    expect(resumed.ok).toBe(true);
    expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe('wf(plan): resume run-1-plan [parked → active]');

    const history = (await memoryOp('memoryHistory')({ root: repo, positional: 'run-1-plan', positionals: ['run-1-plan'] })).value as { entries: { operation: string | null }[] };
    expect(history.entries.map((entry) => entry.operation).filter((op) => op === 'park' || op === 'resume')).toEqual(['park', 'resume']);
  });
});
