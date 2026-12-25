/**
 * task-397 AC 3 (`bug-424`; `spec-017` §7.12; `spec-008` §2 `--dry-run`) — `workflow rekey` of the workflow form on the
 * compiled CLI (`dist/cli.js`): `--dry-run --format json` previews the record the real run writes, byte for byte —
 * subject, body and trailers (`WingFoil-Version:` included) — and writes nothing; for the instance's own workflow and
 * for a renamed sub-workflow. Characterization: the form already exists, so these pass at red.
 */
import { git, removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { buildRekeyRepo, MORGAN, renameWorkflow } from '../core/helpers/rekey-fixture';
import { buildSubRepo, renameSub } from '../core/helpers/rekey-sub-fixture';
import { CLI_ENTRY, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

const MORGAN_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: MORGAN.name,
  GIT_AUTHOR_EMAIL: MORGAN.email,
  GIT_COMMITTER_NAME: MORGAN.name,
  GIT_COMMITTER_EMAIL: MORGAN.email,
};

const cli = (repo: string, args: readonly string[]): SpawnedRun => spawnCapture('node', [CLI_ENTRY, ...args], { cwd: repo, env: MORGAN_ENV });

interface Plan {
  readonly dryRun: boolean;
  readonly subject: string;
  readonly message: string;
  readonly paths: readonly string[];
  readonly diff: string;
}

/** The dry run's plan, then the real run's commit: the same subject, the same whole message, and no file. */
function expectPreviewMatchesRecord(repo: string, args: readonly string[], subject: string): void {
  const unchanged = snapshotPersistence(repo);
  const dry = cli(repo, [...args, '--dry-run', '--format', 'json']);
  expect([dry.status, dry.stderr]).toEqual([0, '']);
  assertPersistenceUnchanged(repo, unchanged, 'rekey --dry-run');
  const plan = JSON.parse(dry.stdout) as Plan;
  expect(plan).toMatchObject({ dryRun: true, subject, paths: [], diff: '' });

  const real = cli(repo, args);
  expect([real.status, real.stderr]).toEqual([0, '']);
  expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe(subject);
  expect(git(repo, ['log', '-1', '--format=%B']).trim()).toBe(plan.message.trim());
  expect(git(repo, ['show', '--stat', '--format=', 'HEAD']).trim()).toBe('');
}

describe('task-397 AC 3 — rekey --dry-run previews the record the real run writes (characterization)', () => {
  let repo: string;
  afterEach(() => removeTempDir(repo));

  it('the instance’s own workflow: life → course', async () => {
    repo = await buildRekeyRepo({ rename: false, legacy: true });
    renameWorkflow(repo, 'course');
    expectPreviewMatchesRecord(repo, ['workflow', 'rekey', 'life-1-plan', '--from', 'life', '--to', 'course', '--reason', 'workflow renamed'], 'workflow: rekey life-1-plan life course');
  });

  it('a renamed sub-workflow: sub → subb', async () => {
    repo = await buildSubRepo();
    renameSub(repo);
    expectPreviewMatchesRecord(repo, ['workflow', 'rekey', 'life-1-plan', '--from', 'sub', '--to', 'subb', '--reason', 'sub-workflow renamed'], 'workflow: rekey life-1-plan sub subb');
  });
});
