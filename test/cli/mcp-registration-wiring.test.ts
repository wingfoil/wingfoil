/**
 * task-368 (bug-351 step 1, design D6 and its addendum's "Wiring"; the independent review's should-fix 2) — how
 * `checkMcpRegistration` joins the two build-stamp verdicts to its own, on a real repository:
 *
 * - a `note` of the build under development (`HEAD-dirty`) is one more `  - <message>` line of a passing verdict;
 * - a `refuse` of the build under development (another commit, a build input changed since) fails the check under a
 *   header that does not say the build fails to serve what it lists, since it serves all of it;
 * - a `refuse` of the pinned build's stamp (`-dirty`) turns an otherwise passing registration into the failing one.
 *
 * The repository is a local clone of this one's `HEAD`, with `dist/` copied (the jest global setup built it), a
 * `node_modules/` of links to this repository's packages and a copy of the pinned build, whose stamp each case
 * rewrites. One commit added in the clone touches `src/`, so "a build input changed since" names exactly that path.
 * Both servers are real processes over stdio, as `npm run check:mcp` starts them. Deterministic: no assertion reads a
 * clock or a temporary path; the shas are read from the clone.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkMcpRegistration, readBuildStampFile } from '../../scripts/check-mcp-registration.cjs';
import { removeTempDir } from '../storage/helpers/git-fixture';

const REPO_ROOT = join(__dirname, '..', '..');
const PINNED = 'wingfoil-released';
const DEV_STAMP = join('dist', 'build-info.json');
const PINNED_STAMP = join('node_modules', PINNED, 'dist', 'build-info.json');
const LABEL = 'the build under development (dist/cli.js)';

/** Each case starts two real server processes; under a full parallel suite that can exceed jest's 5 s. */
const SERVER_TIMEOUT_MS = 60_000;

function git(dir: string, ...args: string[]): string {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf-8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr}`);
  return run.stdout.trim();
}

function writeStamp(dir: string, file: string, version: string, commit: string): void {
  writeFileSync(join(dir, file), `${JSON.stringify({ version, commit }, null, 2)}\n`);
}

let dir: string;
let base: string;
let head: string;
let pinVersion: string;
let pinCommit: string;

beforeAll(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'wf-mcpreg-wiring-')), 'repo');
  expect(spawnSync('git', ['clone', '-q', '--local', REPO_ROOT, dir]).status).toBe(0);
  git(dir, 'config', 'user.name', 'Check Mcp');
  git(dir, 'config', 'user.email', 'check-mcp@example.invalid');
  base = git(dir, 'rev-parse', 'HEAD');
  writeFileSync(join(dir, 'src', 'wiring-fixture.ts'), 'export const WIRING_FIXTURE = 1;\n');
  git(dir, 'add', 'src/wiring-fixture.ts');
  git(dir, 'commit', '-q', '--no-verify', '-m', 'test: a change to a build input');
  head = git(dir, 'rev-parse', 'HEAD');
  cpSync(join(REPO_ROOT, 'dist'), join(dir, 'dist'), { recursive: true });
  mkdirSync(join(dir, 'node_modules'));
  for (const entry of readdirSync(join(REPO_ROOT, 'node_modules'))) {
    if (entry !== PINNED) symlinkSync(join(REPO_ROOT, 'node_modules', entry), join(dir, 'node_modules', entry));
  }
  cpSync(join(REPO_ROOT, 'node_modules', PINNED), join(dir, 'node_modules', PINNED), { recursive: true });
  const pinned = readBuildStampFile(join(dir, PINNED_STAMP));
  if (pinned === undefined) throw new Error(`${PINNED_STAMP} is missing or unreadable in this repository`);
  pinVersion = pinned.version;
  pinCommit = pinned.commit;
});

afterAll(() => {
  if (dir !== undefined) removeTempDir(join(dir, '..'));
});

beforeEach(() => {
  writeStamp(dir, PINNED_STAMP, pinVersion, pinCommit);
});

describe('checkMcpRegistration — the build stamps in its verdict (task-368, bug-351 step 1, review should-fix 2)', () => {
  it('passes with no stamp line when dist/ names HEAD and the pinned stamp is clean', async () => {
    writeStamp(dir, DEV_STAMP, pinVersion, head);
    const result = await checkMcpRegistration(dir);
    expect(result.ok).toBe(true);
    expect(result.message).not.toContain('dist/ was built from');
  }, SERVER_TIMEOUT_MS);

  it('passes with the note as the last line when dist/ was built from HEAD with uncommitted build inputs', async () => {
    writeStamp(dir, DEV_STAMP, pinVersion, `${head}-dirty`);
    const result = await checkMcpRegistration(dir);
    expect(result.ok).toBe(true);
    expect(result.message.split('\n').at(-1)).toBe(`  - dist/ was built from HEAD ${head} with uncommitted changes to its build inputs`);
  }, SERVER_TIMEOUT_MS);

  it('fails when dist/ was built from another commit with a build input changed since, under a stamp-only header', async () => {
    writeStamp(dir, DEV_STAMP, pinVersion, base);
    const result = await checkMcpRegistration(dir);
    expect(result).toEqual({
      ok: false,
      message: [
        'The build under development cannot be shown to be built from this checkout:',
        '',
        `  - ${LABEL}: dist/ was built from ${base}, but HEAD is ${head} and src/wiring-fixture.ts changed since: run npm run build`,
      ].join('\n'),
    });
    expect(result.message).not.toContain('does not serve what it lists');
  }, SERVER_TIMEOUT_MS);

  it('fails an otherwise passing registration when the pinned stamp is -dirty', async () => {
    writeStamp(dir, DEV_STAMP, pinVersion, head);
    writeStamp(dir, PINNED_STAMP, pinVersion, `${pinCommit}-dirty`);
    const result = await checkMcpRegistration(dir);
    expect(result).toEqual({
      ok: false,
      message: [
        'The registered MCP server is not the one this repository declares:',
        '',
        `  - the pinned build's stamp names no clean commit (commit: ${pinCommit}-dirty), so it is no published build`,
      ].join('\n'),
    });
  }, SERVER_TIMEOUT_MS);
});

describe('readBuildStampFile — parsed JSON that is not an object (review should-fix 2)', () => {
  it('returns undefined for `null` and for a number', () => {
    writeFileSync(join(dir, 'null-stamp.json'), 'null\n');
    writeFileSync(join(dir, 'number-stamp.json'), '42\n');
    expect(readBuildStampFile(join(dir, 'null-stamp.json'))).toBeUndefined();
    expect(readBuildStampFile(join(dir, 'number-stamp.json'))).toBeUndefined();
  });
});
