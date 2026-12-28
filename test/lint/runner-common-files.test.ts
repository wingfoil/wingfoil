/**
 * task-385 AC 1–3 (`dl-248` D1–D4, D6; approver ruling D6 at the design gate, 2026-12-03) — the script runner's common
 * files, its configuration and its notices are in this repository, and stay as copied.
 *
 * - AC 1 (red-first, D6; re-pinned by task-423 AC 1, then by task-424 AC 1, then by task-428 AC 1, then by task-429
 *   AC 1, characterization once the approver's update commit to 1.2.30 is merged): the manifest check of the common
 *   files, `runner-1.2.30`, exits 0 for the digest the release announced and prints `ok: runner 1.2.30` and
 *   `ok: manifest sha256 <that digest>`; the
 *   manifest file itself hashes to that digest; and none of the machine files (`systemd/`, `setup/`) is tracked. The
 *   status is asserted, not a bare `ok`: the check prints `ok` lines on a digest mismatch too and only its exit status
 *   tells. The digest pin is the standing guard of AC 11's "the common files are unchanged": a later version changes it
 *   in its own task (`dl-248` D2), as task-423 did for 1.2.17, task-424 for 1.2.23 (D1 (b) of its design gate) and
 *   task-428 for 1.2.26 (D6 of its design gate, 2026-12-16) and task-429 does for 1.2.30 (its design gate of
 *   2026-12-21). task-429 AC 1 (red-first): `AGENTS.md` §2 names `runner-1.2.30` as the version of the common files,
 *   and no longer `runner-1.2.26`.
 * - AC 2 (red-first, D6): `config/runner.local.yaml` is ignored by git and never tracked; `config/runner.yaml` and the
 *   local example are tracked, and the example holds only placeholders (no absolute path, no `~/`). The keys of
 *   `config/runner.yaml` against D3/D4 are verification (green's notes): no key of the script runner's own schema is
 *   pinned here.
 * - AC 3 (red-first, D6): `docs/notices.md` holds both markers, and the two adapters are tracked under
 *   `.wingfoil/agents/custom/`. The pinned build's `workflow list` with no error diagnostic is verification (green's
 *   notes).
 *
 * Black-box (`testing` T3): the common files are read only through the manifest check this suite spawns and the hash of
 * the manifest file; nothing here depends on their content otherwise. Reads this repository's working tree and index.
 * Deterministic: fixed paths, a fixed digest, no clock.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { spawnCapture } from '../cli/helpers/spawn-cli';

const ROOT = join(__dirname, '..', '..');
const DIGEST_HEX = '771c425b95483dabce44bb4d8d86c7268219d91366d97623cfeb339120dcd18a';
const DIGEST = `sha256:${DIGEST_HEX}`;
const MANIFEST = join('scripts', 'runner', 'manifest.mjs');
const MANIFEST_FILE = join('scripts', 'runner', 'MANIFEST.sha256');
const EXAMPLE = 'config/runner.local.example.yaml';

/** The paths `git ls-files` lists under `paths`, in the index of this repository. */
function tracked(...paths: readonly string[]): string[] {
  const run = spawnCapture('git', ['-C', ROOT, 'ls-files', '--', ...paths]);
  expect(run.status).toBe(0);
  return run.stdout.split('\n').filter((line) => line.length > 0);
}

describe('task-385 AC 1, task-423 AC 1, task-424 AC 1, task-428 AC 1, task-429 AC 1 — the common files of runner-1.2.30 are present and unchanged (dl-248 D1, D2, D6)', () => {
  it("characterization (task-429): the manifest check answers ok for runner 1.2.30's digest (exit 0)", () => {
    const run = spawnCapture(process.execPath, [MANIFEST, '--check', '--digest', DIGEST], { cwd: ROOT });
    // The whole run is the received value, so a failure shows the check's stderr (the digest it read) beside the status.
    expect(run).toEqual(expect.objectContaining({ status: 0 }));
    expect(run.stdout).toContain('ok: runner 1.2.30');
    expect(run.stdout).toContain(`ok: manifest sha256 ${DIGEST_HEX}`);
  });

  it("characterization (task-429): the manifest file hashes to runner 1.2.30's digest", () => {
    const path = join(ROOT, MANIFEST_FILE);
    expect(existsSync(path)).toBe(true);
    expect(`sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`).toBe(DIGEST);
  });

  it('none of the machine files is tracked: no systemd/ under the runner, no setup/', () => {
    expect(tracked('scripts/runner/systemd', 'scripts/setup')).toEqual([]);
  });

  it('red-first (task-429 AC 1): AGENTS.md §2 names runner-1.2.30 as the common files\' version, and no longer runner-1.2.26', () => {
    const agents = readFileSync(join(ROOT, 'AGENTS.md'), 'utf-8');
    const start = agents.indexOf('\n## 2. ');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = agents.indexOf('\n## ', start + 1);
    const s2 = agents.slice(start, end < 0 ? undefined : end);
    expect(s2).toContain('`runner-1.2.30`');
    expect(s2).not.toContain('runner-1.2.26');
  });
});

describe('task-385 AC 2 — the configuration: committed settings, a local file never committed (dl-248 D2–D4, D6)', () => {
  it('red-first: git ignores config/runner.local.yaml, and it is not tracked', () => {
    const run = spawnCapture('git', ['-C', ROOT, 'check-ignore', '--quiet', 'config/runner.local.yaml']);
    expect(run.status).toBe(0);
    expect(tracked('config/runner.local.yaml')).toEqual([]);
  });

  it('red-first: config/runner.yaml and the local example are tracked', () => {
    expect(tracked('config/runner.yaml', EXAMPLE).sort()).toEqual(['config/runner.local.example.yaml', 'config/runner.yaml']);
  });

  it('red-first: the local example holds only placeholders — no absolute path, no ~/, and the three placeholders', () => {
    const path = join(ROOT, EXAMPLE);
    expect(existsSync(path)).toBe(true);
    const text = readFileSync(path, 'utf-8');
    const absolute = text.split('\n').filter((line) => /(^|[\s:'"])\/(home|Users|tmp|root)\//.test(line) || line.includes('~/'));
    expect(absolute).toEqual([]);
    for (const placeholder of ['<runner home>', '<line checkout>', '<worktree>']) expect(text).toContain(placeholder);
  });
});

describe('task-385 AC 3 — the notices file and the two adapters (dl-248 D2, D6)', () => {
  it('red-first: docs/notices.md holds the runner:open and runner:closed markers', () => {
    const path = join(ROOT, 'docs', 'notices.md');
    expect(existsSync(path)).toBe(true);
    const text = readFileSync(path, 'utf-8');
    expect(text).toContain('<!-- runner:open -->');
    expect(text).toContain('<!-- runner:closed -->');
  });

  it('red-first: claude-opus.yaml and claude-sonnet.yaml are tracked under .wingfoil/agents/custom/', () => {
    expect(tracked('.wingfoil/agents/custom/claude-opus.yaml', '.wingfoil/agents/custom/claude-sonnet.yaml').sort()).toEqual([
      '.wingfoil/agents/custom/claude-opus.yaml',
      '.wingfoil/agents/custom/claude-sonnet.yaml',
    ]);
  });
});
