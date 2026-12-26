/**
 * task-397 AC 3, AC 6 (`bug-426`; `spec-017` §7.11 `--plan`, `--apply`, §7.13 `tree`, §8; design D3 (a), D4 (a), "The
 * design: `adopt --plan`" 4 and 5) — a step with a candidate that an adoption alone would not complete, on the
 * compiled CLI (`dist/cli.js`), on the fixture of `test/core/helpers/adopt-fixture.ts` with `rl-v1` left in `draft`
 * (the step `seed` adds a release-line and submits it, so `created` would still be missing):
 *
 * - the console line of `workflow adopt --plan`, for one candidate and for several;
 * - `--plan --apply` writes no commit for such a step, and the single form then adopts the candidate;
 * - `workflow tree` lists the same step with the same `missing` field and the same text.
 *
 * Characterization: the behaviour already exists, so these pass at red.
 */
import { buildLifeRepo, element, INSTANCE, RL_V1_PATH, SUBJECT_RL_V1 } from '../core/helpers/adopt-fixture';
import { git, removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { CLI_ENTRY, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

const MORGAN_ENV = { GIT_AUTHOR_NAME: 'Morgan', GIT_AUTHOR_EMAIL: 'morgan@example.invalid', GIT_COMMITTER_NAME: 'Morgan', GIT_COMMITTER_EMAIL: 'morgan@example.invalid' };

function wingfoil(cwd: string, args: readonly string[], env: Record<string, string> = {}): SpawnedRun {
  return spawnCapture('node', [CLI_ENTRY, ...args], { cwd, env: { ...process.env, ...env } });
}

function step(cwd: string, ...args: string[]): SpawnedRun {
  const run = wingfoil(cwd, args);
  if (run.status !== 0) throw new Error(`fixture bug: wingfoil ${args.join(' ')} exited ${run.status}: ${run.stderr}`);
  return run;
}

const ONE_LINE = 'step life.seed: 1 candidate release-line:rl-v1, not applied: created would still be missing; adopt it with --step life.seed --element release-line:rl-v1';
const SEVERAL_LINE =
  'step life.seed: 2 candidates release-line:rl-v1, release-line:rl-v2, not applied: created would still be missing after the first; adopt one with --step life.seed --element <type>:<id>';

describe('task-397 AC 3, AC 6 — a candidate that an adoption alone would not complete, on dist/cli.js (characterization)', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));

  function started(ids: readonly string[]): string {
    const documents: Record<string, string> = { [RL_V1_PATH]: element('release-line', 'rl-v1', 'draft', { version: 'v1' }) };
    for (const id of ids.slice(1)) documents[`docs/planning/${id}.md`] = element('release-line', id, 'draft', { version: 'v1' });
    const root = buildLifeRepo({ documents });
    roots.push(root);
    step(root, 'workflow', 'start', 'life');
    return root;
  }

  describe('workflow adopt --plan', () => {
    it('one candidate: the line names the candidate, what would still be missing and the single-form command', () => {
      const root = started(['rl-v1']);
      const run = wingfoil(root, ['workflow', 'adopt', INSTANCE, '--plan']);
      expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({ status: 0, stdout: `workflow: life (${INSTANCE})\n${ONE_LINE}\n`, stderr: '' });
    });

    it('several candidates: the line counts them and prints the command with the placeholder <type>:<id>', () => {
      const root = started(['rl-v1', 'rl-v2']);
      const run = wingfoil(root, ['workflow', 'adopt', INSTANCE, '--plan']);
      expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({ status: 0, stdout: `workflow: life (${INSTANCE})\n${SEVERAL_LINE}\n`, stderr: '' });
    });

    it('--format json: the entry carries missing ["created"]', () => {
      const root = started(['rl-v1']);
      const run = wingfoil(root, ['workflow', 'adopt', INSTANCE, '--plan', '--format', 'json']);
      expect(run.status).toBe(0);
      const value = JSON.parse(run.stdout) as { steps: { step: string; missing?: string[] }[] };
      expect(value.steps.map((entry) => [entry.step, entry.missing])).toEqual([['life.seed', ['created']]]);
    });
  });

  describe('workflow adopt --plan --apply, then the single form', () => {
    it.each([['one candidate', ['rl-v1']], ['several candidates', ['rl-v1', 'rl-v2']]] as const)('%s: --apply writes no commit for the step', (_label, ids) => {
      const root = started(ids);
      const head = git(root, ['rev-parse', 'HEAD']).trim();
      const before = snapshotPersistence(root);
      const run = wingfoil(root, ['workflow', 'adopt', INSTANCE, '--plan', '--apply', '--reason', 'adopt what completes'], MORGAN_ENV);
      expect(run.status).toBe(0);
      expect(git(root, ['rev-parse', 'HEAD']).trim()).toBe(head);
      assertPersistenceUnchanged(root, before, 'adopt --plan --apply of a step with missing');
    });

    it('the single form then adopts the candidate the line named', () => {
      const root = started(['rl-v1']);
      const apply = wingfoil(root, ['workflow', 'adopt', INSTANCE, '--plan', '--apply', '--reason', 'adopt what completes'], MORGAN_ENV);
      expect(apply.status).toBe(0);
      const run = wingfoil(root, ['workflow', 'adopt', INSTANCE, '--step', 'life.seed', '--element', 'release-line:rl-v1', '--reason', 'named adoption'], MORGAN_ENV);
      expect(run.status).toBe(0);
      expect(git(root, ['log', '-1', '--format=%s']).trim()).toBe(SUBJECT_RL_V1);
    });
  });

  describe('workflow tree', () => {
    it('--format json: the adoptions entry carries the same missing field', () => {
      const root = started(['rl-v1']);
      const run = wingfoil(root, ['workflow', 'tree', INSTANCE, '--format', 'json']);
      expect(run.status).toBe(0);
      const value = JSON.parse(run.stdout) as { adoptions: { step: string; candidates: { id: string }[]; missing?: string[] }[] };
      expect(value.adoptions.map((entry) => [entry.step, entry.candidates.map((c) => c.id), entry.missing])).toEqual([['life.seed', ['rl-v1'], ['created']]]);
    });

    it('--format console, one candidate: the same sentence as workflow adopt --plan', () => {
      const root = started(['rl-v1']);
      const run = wingfoil(root, ['workflow', 'tree', INSTANCE]);
      expect(run.status).toBe(0);
      expect(run.stdout.split('\n')).toContain(`  - ${ONE_LINE}`);
    });

    it('--format console, several candidates: the same sentence as workflow adopt --plan', () => {
      const root = started(['rl-v1', 'rl-v2']);
      const run = wingfoil(root, ['workflow', 'tree', INSTANCE]);
      expect(run.status).toBe(0);
      expect(run.stdout.split('\n')).toContain(`  - ${SEVERAL_LINE}`);
    });
  });
});
