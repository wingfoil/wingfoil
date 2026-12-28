/**
 * task-402 AC 7 and AC 8 (`bug-506`, `dl-224`; `spec-001` as amended at the design gate) — this repository's `release`
 * machine gates `planning → in-development`: `.wingfoil/memory.yaml` declares `gates: { planning: { reject: draft } }`
 * and takes `planning` out of `waiting`, so `memory approve` runs the edge `release-planning`'s `commit-backlog` moves,
 * with the approver-role check, the `Reason:` contract and the agent-context refusal.
 *
 * - red-first: `memory approve --reason` on a release in `planning` moves it to `in-development` and writes `Approver:`.
 * - red-first: it is refused without the approver role, and in an agent's session (`E_AGENT_CONTEXT`); nothing written.
 * - red-first: `memory reject` takes the release back to `draft`; `memory submit` from `planning` is refused.
 * - characterization: `draft → planning` is still `memory submit`; `in-development` and `releasing` are still `waiting`.
 * - red-first (AC 8): `commit-backlog`'s text in `release-planning.yaml` says the edge is approved with `memory approve`.
 *
 * The machine is the repository's own, read from `.wingfoil/memory.yaml` and copied into a throwaway repository.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load as loadYaml } from 'js-yaml';

import { CORE_MODULES } from '../../src/core';
import { MemoryYaml } from '../../src/memory/schema';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';

const REPO_ROOT = join(__dirname, '..', '..');
const MEMORY_YAML = readFileSync(join(REPO_ROOT, '.wingfoil', 'memory.yaml'), 'utf-8');
const RELEASE = 'docs/04_memory/planning/rl-v1/minor-v9.9.md';

const DNA = (roles: string): string => `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ ${roles} ]
  roles:
    - name: approver
    - name: developer
    - name: reviewer
paths:
  sources: [ src/ ]
`;

const releaseDoc = (status: string): string =>
  `---\nid: "minor-v9.9"\ntype: release\ntitle: "A release"\nstatus: ${status}\nkind: "minor"\nversion: "v9.9"\npillar: "n/a — fixture"\nrequirements: "n/a — fixture"\nrelease-line: "v1"\nfeatures: []\n---\n\n## Scope\n\nReal content.\n`;

function op(name: string) {
  const found = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!found) throw new Error(`memory.${name} is not registered`);
  return found.fn as (input: Record<string, unknown>) => Promise<{ ok: boolean; value?: unknown; error?: { code: string; message: string } }>;
}
const run = (name: string, root: string, options: Record<string, string> = { reason: 'the backlog is ready' }) =>
  op(name)({ root, positional: 'minor-v9.9', positionals: ['minor-v9.9'], options });

describe('this repository\'s `release` machine gates planning → in-development (AC 7, bug-506)', () => {
  let repo: string;
  const seed = (roles: string): void => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA(roles));
    writeFixtureFile(repo, RELEASE, releaseDoc('planning'));
    commitAll(repo, 'seed');
  };
  afterEach(() => {
    delete process.env.WINGFOIL_AGENT;
    removeTempDir(repo);
  });

  it('red-first: the machine declares `gates: { planning: { reject: draft } }` and `waiting: [in-development, releasing]`', () => {
    const states = MemoryYaml.parse(loadYaml(MEMORY_YAML)).types['release']!.states as unknown as {
      gates?: Record<string, unknown>;
      waiting?: string[];
      sequence: string[];
    };
    expect(states.gates).toEqual({ planning: { reject: 'draft' } });
    expect(states.waiting).toEqual(['in-development', 'releasing']);
    expect(states.sequence).toEqual(['draft', 'planning', 'in-development', 'releasing', 'released']);
  });

  it('red-first: `memory approve --reason` runs planning → in-development and writes the Approver: line and the Reason:', async () => {
    seed('approver, developer');
    const result = await run('memoryApprove', repo);
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ id: 'minor-v9.9', from: 'planning', to: 'in-development' });
    const message = git(repo, ['log', '-1', '--format=%B']);
    expect(message).toContain('wf(release): approve minor-v9.9 [planning → in-development]');
    expect(message).toContain('Approver: WingFoil Test <wf-test@example.invalid> (approver)');
    expect(message).toContain('Reason: the backlog is ready');
  });

  it('red-first: without the approver role the approve is refused, nothing written', async () => {
    seed('reviewer, developer');
    const unchanged = snapshotPersistence(repo);
    const result = await run('memoryApprove', repo);
    expect(result.ok).toBe(false);
    // The refusal is the authority check's (REQ-SEC-03), not "illegal transition": the edge exists.
    expect(result.error?.message).not.toContain('illegal transition');
    expect(result.error?.message).toMatch(/not authorized to approve type 'release'/);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red-first: in an agent\'s session the approve is refused with E_AGENT_CONTEXT, nothing written', async () => {
    seed('approver, developer');
    const unchanged = snapshotPersistence(repo);
    process.env.WINGFOIL_AGENT = 'Claude';
    const result = await run('memoryApprove', repo);
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('E_AGENT_CONTEXT');
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('red-first: `memory reject` takes the release back to `draft`', async () => {
    seed('approver, developer');
    const result = await run('memoryReject', repo, { reason: 'the scope is not settled' });
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ from: 'planning', to: 'draft' });
  });

  it('red-first: `memory submit` from `planning` is refused, nothing written', async () => {
    seed('approver, developer');
    const unchanged = snapshotPersistence(repo);
    const result = await run('memorySubmit', repo, {});
    expect(result.ok).toBe(false);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('characterization: `draft → planning` is still `memory submit`', async () => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/memory.yaml', MEMORY_YAML);
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA('approver, developer'));
    writeFixtureFile(repo, RELEASE, releaseDoc('draft'));
    commitAll(repo, 'seed');
    const result = await run('memorySubmit', repo, {});
    expect(result.error?.message).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ from: 'draft', to: 'planning' });
  });
});

describe('release-planning\'s commit-backlog names the approval (AC 8, bug-506)', () => {
  const text = readFileSync(join(REPO_ROOT, '.wingfoil', 'workflows', 'custom', 'release-planning.yaml'), 'utf-8');
  const phase = text.slice(text.indexOf('name: commit-backlog'));

  it('red-first: the phase says `planning → in-development` is approved with `memory approve`', () => {
    expect(phase).toMatch(/memory approve/);
  });
});
