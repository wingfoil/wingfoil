/**
 * task-416 (`bug-296`), AC 2 — `workflow next` fills `{step.instance}` and `{step.key}` in a check binding's `run`
 * (`spec-017` §6.1: "A check's `run` is printed with the token's arguments, `{step.instance}` and `{step.key}` filled";
 * `spec-003` Layer 3: the two are the instance id and the full key of the step whose check runs, in a check binding's `run`
 * only, and they win over a Memory type named `step`). Each case is a fixture committed at `HEAD`, read through the
 * `workflowNext` operation; `workflow show` is read through `workflowShowAtHead` and keeps the placeholders as written.
 *
 * Red-first: today only the token's own arguments (`{fields}`) are filled, so the two step placeholders come back as written.
 * Characterization (passes on its first run): `{fields}`, an action binding's placeholders, and `workflow show`.
 * `{element.path}` and `{element.<field>}` are not filled in v0.4 (`spec-003`, revision of 2026-11-11) and stay as written.
 */
import { CORE_MODULES, type NextResult, type Step } from '../../src/core';
import type { CoreResult } from '../../src/core/types';
import { workflowShowAtHead } from '../../src/core/workflow-list-show';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MEMORY_YAML = `version: 1.0
types:
  release:
    path: "docs/releases/{id}.md"
    states:
      sequence: [ draft, planning, in-development, released ]
  step:
    path: "docs/steps/{id}.md"
    states:
      sequence: [ draft, open, closed ]
  plan:
    path: "docs/plans/{id}.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Alex
      email: alex@example.invalid
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;

/** A step with a scope element (`release:minor-1`): a pre check, a post check and an action bound to a run. */
const SCOPED = `name: scoped
startable: true
element: release
phases:
  - name: gate
    role: developer
    actions:
      - 'ops.act(word: hello)'
    checks:
      pre: [ "frontmatter.required(fields: [title, kind])" ]
      post: [ "frontmatter.required(fields: [title, release, kind])" ]
`;

/** A step with no scope element: its key is the bare \`<workflow>.<phase>\`. */
const UNSCOPED = `name: unscoped
startable: true
phases:
  - name: gate
    role: developer
    checks:
      pre: [ "frontmatter.required(fields: [title])" ]
      post: [ "frontmatter.required(fields: [title, scope])" ]
`;

/** A phase whose \`awaits\` evidence is a check token bound the same way. */
const WAITING = `name: waiting
startable: true
phases:
  - name: vendor
    role: developer
    awaits: { party: "a vendor", evidence: "frontmatter.required(fields: [title])" }
`;

/** The Memory type \`step\` is declared and selected: the two placeholders still win over it (\`spec-003\`). */
const TYPED = `name: typed
startable: true
phases:
  - name: gate
    role: developer
    where: { type: [ step ], status: [ open ] }
    checks:
      post: [ "frontmatter.required(fields: [title])" ]
`;

/** A binding that also names the scope's own placeholders, to pin that they stay as written in v0.4. */
const ELEMENT = `name: element
startable: true
element: release
phases:
  - name: gate
    role: developer
    checks:
      post: [ "scope.ok" ]
`;

const RUN = ['wingfoil', 'memory', 'validate', '--workflow', '{step.instance}', '--step', '{step.key}', '--require', '{fields}'];

const BINDINGS_YAML = `version: 1.0
checks:
  frontmatter.required: { run: [${RUN.map((word) => JSON.stringify(word)).join(', ')}], args: { fields: '^\\[[a-z0-9_-]+(, [a-z0-9_-]+)*\\]$' } }
  scope.ok: { run: [node, check.cjs, "{element.path}", "{step.key}"] }
actions:
  ops.act: { run: [emit, "{step.instance}", "{step.key}", "{word}"] }
`;

function element(type: string, id: string, status: string, extra = ''): string {
  return `---\nid: "${id}"\ntype: ${type}\ntitle: "${id}"\nstatus: ${status}\n${extra}---\n\n## Body\n`;
}

function plan(id: string, workflow: string, elementId = ''): string {
  return element('plan', id, 'active', `workflow: "${workflow}"\nphase: "x"\nelement: "${elementId}"\n`);
}

function commit(root: string, files: Record<string, string>, subject: string): void {
  for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
  git(root, ['add', '-A']);
  git(root, ['commit', '--allow-empty', '--quiet', '-m', subject]);
}

const op = CORE_MODULES.find((module) => module.name === 'workflow')!.operations['workflowNext']!;

async function next(root: string, ref: string): Promise<NextResult> {
  const value = (await op.fn({ root, positional: ref })) as CoreResult<NextResult> | NextResult;
  if ('ok' in value) {
    if (!value.ok) throw new Error(value.error.message);
    return value.value;
  }
  return value;
}

const argvOf = (entry: { binding: { kind: string } }): readonly string[] => (entry.binding as unknown as { argv: string[] }).argv;

const run = (instance: string, key: string, fields: string): string[] => ['wingfoil', 'memory', 'validate', '--workflow', instance, '--step', key, '--require', fields];

describe('task-416 AC 2 — workflow next fills {step.instance} and {step.key} in a check binding run (spec-017 §6.1)', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    const names = ['scoped', 'unscoped', 'waiting', 'typed', 'element'];
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', `version: 1.0\ninclude:\n${names.map((name) => `  - workflows/custom/${name}.yaml\n`).join('')}`);
    const sources: Record<string, string> = { scoped: SCOPED, unscoped: UNSCOPED, waiting: WAITING, typed: TYPED, element: ELEMENT };
    for (const name of names) writeFixtureFile(repo, `.wingfoil/workflows/custom/${name}.yaml`, sources[name]!);
    writeFixtureFile(repo, '.wingfoil/workflows/bindings.yaml', BINDINGS_YAML);
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    commitAll(repo, 'fixture configuration');
    commit(
      repo,
      {
        'docs/releases/minor-1.md': element('release', 'minor-1', 'in-development', 'version: "v1"\n'),
        'docs/steps/st-1.md': element('step', 'st-1', 'open', 'key: "not-the-step-key"\ninstance: "not-the-instance"\n'),
      },
      'seed elements',
    );
    commit(repo, { 'docs/plans/sc-1.md': plan('sc-1', 'scoped', 'minor-1') }, 'wf(plan): add sc-1');
    commit(repo, { 'docs/plans/un-1.md': plan('un-1', 'unscoped') }, 'wf(plan): add un-1');
    commit(repo, { 'docs/plans/wa-1.md': plan('wa-1', 'waiting') }, 'wf(plan): add wa-1');
    commit(repo, { 'docs/plans/ty-1.md': plan('ty-1', 'typed') }, 'wf(plan): add ty-1');
    commit(repo, { 'docs/plans/el-1.md': plan('el-1', 'element', 'minor-1') }, 'wf(plan): add el-1');
  });
  afterAll(() => removeTempDir(repo));

  it('a step with a scope element: the pre and the post check print the instance id, the full step key and the token list', async () => {
    const step = (await next(repo, 'sc-1')).next!;
    expect(step.key).toBe('scoped.gate@release:minor-1');
    expect(step.checks.pre.map(argvOf)).toEqual([run('sc-1', 'scoped.gate@release:minor-1', '[title, kind]')]);
    expect(step.checks.post.map(argvOf)).toEqual([run('sc-1', 'scoped.gate@release:minor-1', '[title, release, kind]')]);
  });

  it('a step with no scope element: the key is as printed elsewhere, `<workflow>.<phase>`', async () => {
    const step = (await next(repo, 'un-1')).next!;
    expect(step.key).toBe('unscoped.gate');
    expect(step.checks.pre.map(argvOf)).toEqual([run('un-1', 'unscoped.gate', '[title]')]);
    expect(step.checks.post.map(argvOf)).toEqual([run('un-1', 'unscoped.gate', '[title, scope]')]);
  });

  it('the key printed in a check is the step key the view carries, the instance the reference given', async () => {
    for (const [ref, workflow] of [['sc-1', 'scoped'], ['un-1', 'unscoped'], ['ty-1', 'typed']] as const) {
      const step = (await next(repo, ref)).next!;
      const argv = [...step.checks.pre, ...step.checks.post].map(argvOf)[0]!;
      expect(argv[argv.indexOf('--workflow') + 1]).toBe(ref);
      expect(argv[argv.indexOf('--step') + 1]).toBe(step.key);
      expect(step.key.startsWith(`${workflow}.`)).toBe(true);
    }
  });

  it('an awaits evidence bound the same way is filled too', async () => {
    const step = (await next(repo, 'wa-1')).next!;
    expect(step.key).toBe('waiting.vendor');
    expect(step.awaiting).toMatchObject({ kind: 'party', party: 'a vendor' });
    const evidence = (step.awaiting as { evidence: Step['checks']['pre'][number] }).evidence;
    expect(argvOf(evidence)).toEqual(run('wa-1', 'waiting.vendor', '[title]'));
  });

  it('the two step placeholders win over a Memory type named `step`, whose selected element has the fields key and instance', async () => {
    const step = (await next(repo, 'ty-1')).next!;
    expect(step.key).toBe('typed.gate');
    expect(step.checks.post.map(argvOf)).toEqual([run('ty-1', 'typed.gate', '[title]')]);
  });

  it('an action binding is not filled: the two placeholders belong to a check run only', async () => {
    const step = (await next(repo, 'sc-1')).next!;
    const act = step.actions.find((entry) => entry.token === 'ops.act(word: hello)')!;
    expect(argvOf(act)).toEqual(['emit', '{step.instance}', '{step.key}', 'hello']);
  });

  it('{element.path} is not filled in v0.4 and stays as written, while {step.key} beside it is', async () => {
    const step = (await next(repo, 'el-1')).next!;
    expect(step.checks.post.map(argvOf)).toEqual([['node', 'check.cjs', '{element.path}', 'element.gate@release:minor-1']]);
  });

  it('(characterization) workflow show keeps the placeholders as written', () => {
    const shown = workflowShowAtHead(repo, 'scoped');
    if (!shown.ok) throw new Error(shown.error.message);
    const text = JSON.stringify(shown.value);
    expect(text).toContain('{step.instance}');
    expect(text).toContain('{step.key}');
    expect(text).not.toContain('sc-1');
    expect(text).not.toContain('scoped.gate@release');
  });
});
