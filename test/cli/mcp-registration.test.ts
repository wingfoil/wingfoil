/**
 * task-112-a-pinned-released-build-develops-wingfoil (`dl-095` Q1 (a) + Q2 (i), `dl-026`; P5.2.1,
 * P5.2.2, REQ-SYS-09) — WingFoil is managed by a published, pinned build, and the repository's
 * `.mcp.json` registers that build's MCP server.
 *
 * Two surfaces:
 *   - the committed declarations: the `wingfoil-released` alias, the `wingfoil` npm script, and the
 *     `.mcp.json` entry, all naming the alias's own binary path rather than a `wingfoil` bin name —
 *     this package is itself named `wingfoil`, and `npx wingfoil` runs *this* package's `dist/cli.js`
 *     once it is built (measured in this task's Execution Notes);
 *   - `scripts/check-mcp-registration.cjs` (`npm run check:mcp`), the step the `e2e-smoke` workflow
 *     runs to re-verify the registered server's channel set (`dl-026`).
 *
 * Offline and deterministic: the pinned build is the one `npm ci` installed under `node_modules/`, the
 * server is spawned over stdio, and no assertion reads a clock or a temp-directory name.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { load } from 'js-yaml';

import {
  DEV_BUILD_ENTRY,
  EXPECTED_CHANNELS,
  KNOWN_READ_FAILURES,
  channelSet,
  checkMcpRegistration,
  evaluateBuildStamp,
  evaluateDevBuild,
  evaluatePinnedStamp,
  evaluateRegistration,
  isFullSha,
  pinnedVersion,
  readBuildStampFile,
  registrationProblems,
} from '../../scripts/check-mcp-registration.cjs';
import type { BuildStamp, McpConfig, McpServerObservation } from '../../scripts/check-mcp-registration.cjs';

const REPO_ROOT = join(__dirname, '..', '..');
const SCRIPT = join(REPO_ROOT, 'scripts', 'check-mcp-registration.cjs');
const PINNED_BIN = 'node_modules/wingfoil-released/dist/cli.js';

interface Manifest {
  readonly scripts?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8')) as Manifest;

/** The version the committed `package.json` pins, read independently of the script under test. */
function pinFromPackageJson(): string {
  const version = /^npm:wingfoil@(\d+\.\d+\.\d+)$/.exec(pkg.devDependencies?.['wingfoil-released'] ?? '')?.[1];
  if (version === undefined) throw new Error('package.json does not pin wingfoil-released exactly');
  return version;
}

const HEALTHY_CONFIG: McpConfig = { mcpServers: { wingfoil: { command: 'node', args: [PINNED_BIN, 'mcp'] } } };
const HEALTHY_MANIFEST = { devDependencies: { 'wingfoil-released': 'npm:wingfoil@0.2.1' } };
const HEALTHY_OBSERVATION: McpServerObservation = {
  version: '0.2.1',
  channels: ['prompts', 'resources', 'tools'],
  lists: { prompts: 8, resources: 2, tools: 0 },
  resourceReads: { 'wingfoil://dna': true, 'wingfoil://workflows': true },
  promptGets: { 'developer-session': true },
};

describe('the committed declarations (task-112 AC 1, AC 2)', () => {
  it('.mcp.json registers `wingfoil` as the pinned build’s `mcp` command, by path', () => {
    const config = JSON.parse(readFileSync(join(REPO_ROOT, '.mcp.json'), 'utf-8')) as McpConfig;
    expect(config.mcpServers?.wingfoil).toEqual({ command: 'node', args: [PINNED_BIN, 'mcp'] });
  });

  it('the `wingfoil` npm script runs the pinned build by path, never a `wingfoil` bin name', () => {
    expect(pkg.scripts?.wingfoil).toBe(`node ${PINNED_BIN}`);
  });

  it('`npm run check:mcp` is wired to the registration check', () => {
    expect(pkg.scripts?.['check:mcp']).toBe('node scripts/check-mcp-registration.cjs');
  });

  it('the build `npm ci` installed under the alias reports the pinned version', () => {
    const run = spawnSync(process.execPath, [PINNED_BIN, '--version'], { cwd: REPO_ROOT, encoding: 'utf-8' });
    // From 0.3.0 the version carries its build stamp, `X.Y.Z (<sha>)` (dl-111); the semver is the first word.
    expect({ status: run.status, version: run.stdout.trim().split(' ')[0] }).toEqual({ status: 0, version: pinFromPackageJson() });
  });

  it('node_modules/.bin/wingfoil is the alias’s binary (dl-095: confirm before relying on it)', () => {
    expect(realpathSync(join(REPO_ROOT, 'node_modules', '.bin', 'wingfoil'))).toBe(
      realpathSync(join(REPO_ROOT, PINNED_BIN)),
    );
  });
});

describe('scripts/check-mcp-registration.cjs — pure parts', () => {
  it('reads the exact pin, and refuses a range or a missing alias', () => {
    expect(pinnedVersion(HEALTHY_MANIFEST)).toBe('0.2.1');
    expect(pinnedVersion({ devDependencies: { 'wingfoil-released': 'npm:wingfoil@^0.2.1' } })).toBeUndefined();
    expect(pinnedVersion({})).toBeUndefined();
  });

  it('lists advertised channels in a fixed order, ignoring capabilities that are not channels', () => {
    expect(channelSet({ resources: { listChanged: true }, logging: {}, prompts: {} })).toEqual(['prompts', 'resources']);
    expect(channelSet({ tools: {}, prompts: {}, resources: {} })).toEqual(['prompts', 'resources', 'tools']);
    expect(channelSet(undefined)).toEqual([]);
  });

  it('expects today’s channel set: Resources (P5.2.1), Prompts (P5.2.2) and the empty tools channel of 0.3.0 (task-174)', () => {
    expect(EXPECTED_CHANNELS).toEqual(['prompts', 'resources', 'tools']);
  });

  it('accepts a registration of the pinned build that answers as declared', () => {
    expect(registrationProblems(HEALTHY_CONFIG)).toEqual([]);
    // No known read failure: the repository's KNOWN_READ_FAILURES belong to the real pin, not this fixture's 0.2.1
    // (task-239; an entry for another version than the pin fails the check, tested below).
    expect(evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, HEALTHY_OBSERVATION, EXPECTED_CHANNELS, []).ok).toBe(true);
  });

  it('refuses a missing server entry', () => {
    expect(registrationProblems({})).toEqual([expect.stringContaining('wingfoil')]);
  });

  it('refuses a registration of the build under development — the same version, so only the path tells', () => {
    const dev: McpConfig = { mcpServers: { wingfoil: { command: 'node', args: ['dist/cli.js', 'mcp'] } } };
    const result = evaluateRegistration(HEALTHY_MANIFEST, dev, HEALTHY_OBSERVATION);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('node_modules/wingfoil-released/');
  });

  it('refuses a registration that does not run the `mcp` command', () => {
    const cli: McpConfig = { mcpServers: { wingfoil: { command: 'node', args: [PINNED_BIN] } } };
    expect(registrationProblems(cli)).toEqual([expect.stringContaining('mcp')]);
  });

  it('refuses a server whose version is not the pin', () => {
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, { ...HEALTHY_OBSERVATION, version: '0.2.2' });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('0.2.2');
  });

  it('refuses a changed channel set, naming both sets — the dl-026 re-verification', () => {
    const shrunk = { ...HEALTHY_OBSERVATION, channels: ['prompts', 'resources'], lists: { prompts: 8, resources: 2 } };
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, shrunk);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('prompts, resources, tools');
    expect(result.message).toContain('[prompts, resources]');
    expect(result.message).toContain('EXPECTED_CHANNELS');
  });

  it('refuses an advertised channel whose list request fails', () => {
    const broken = { ...HEALTHY_OBSERVATION, lists: { prompts: { error: 'Method not found' }, resources: 2 } };
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, broken);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('Method not found');
  });

  it('refuses a server that did not start, with what it said', () => {
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, { error: 'E_NO_GIT_ROOT' });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('E_NO_GIT_ROOT');
  });
});

/**
 * task-239 (`bug-292`): the check reads every static Resource and gets every Prompt the server lists, so a
 * server that lists what it cannot serve fails it; a failure the pinned build is known to have is declared in
 * `KNOWN_READ_FAILURES`, keyed by version, reported on success, and fails the check once it no longer applies.
 * The build under development (`dist/cli.js mcp`) is observed the same way, with no known failure allowed.
 */
describe('scripts/check-mcp-registration.cjs — every Resource is read, every Prompt got (task-239, bug-292)', () => {
  it('refuses a listed Resource whose read fails, naming the URI and the error', () => {
    const broken = { ...HEALTHY_OBSERVATION, resourceReads: { 'wingfoil://dna': true, 'wingfoil://workflows': { error: 'MCP error -32603: E_VALIDATION' } } } as const;
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, broken, EXPECTED_CHANNELS, []);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('wingfoil://workflows');
    expect(result.message).toContain('MCP error -32603: E_VALIDATION');
  });

  it('refuses a listed Prompt whose get fails, naming the Prompt', () => {
    const broken = { ...HEALTHY_OBSERVATION, promptGets: { 'developer-session': { error: 'Invalid arguments' } } } as const;
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, broken, EXPECTED_CHANNELS, []);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('developer-session');
    expect(result.message).toContain('Invalid arguments');
  });

  it('accepts a declared known failure of the pinned version, and names it in the verdict', () => {
    // task-368 (bug-351 step 2, design D7): an entry carries the error its read fails with, matched for equality.
    const known = [{ version: '0.2.1', uri: 'wingfoil://workflows', error: 'MCP error -32603', reason: 'bug-292: the pin cannot read this configuration' }];
    const failing = { ...HEALTHY_OBSERVATION, resourceReads: { 'wingfoil://dna': true, 'wingfoil://workflows': { error: 'MCP error -32603' } } } as const;
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, failing, EXPECTED_CHANNELS, known);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('known failure');
    expect(result.message).toContain('wingfoil://workflows');
    expect(result.message).toContain('bug-292');
  });

  it('refuses a known failure that no longer fails, or that names another version than the pin', () => {
    const known = [{ version: '0.2.1', uri: 'wingfoil://workflows', error: 'MCP error -32603', reason: 'bug-292' }];
    const healed = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, HEALTHY_OBSERVATION, EXPECTED_CHANNELS, known);
    expect(healed.ok).toBe(false);
    expect(healed.message).toContain('KNOWN_READ_FAILURES');
    const otherPin = [{ version: '0.2.0', uri: 'wingfoil://workflows', error: 'MCP error -32603', reason: 'bug-292' }];
    const moved = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, HEALTHY_OBSERVATION, EXPECTED_CHANNELS, otherPin);
    expect(moved.ok).toBe(false);
    expect(moved.message).toContain('0.2.0');
  });

  it('task-368 (bug-351 step 2, D7): refuses a declared URI whose read fails with another error than the declared one, naming both', () => {
    const known = [{ version: '0.2.1', uri: 'wingfoil://workflows', error: 'MCP error -32603', reason: 'bug-292' }];
    const other = { ...HEALTHY_OBSERVATION, resourceReads: { 'wingfoil://dna': true, 'wingfoil://workflows': { error: 'MCP error -32602: E_NOT_FOUND' } } } as const;
    const result = evaluateRegistration(HEALTHY_MANIFEST, HEALTHY_CONFIG, other, EXPECTED_CHANNELS, known);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('wingfoil://workflows');
    expect(result.message).toContain('MCP error -32602: E_NOT_FOUND');
    expect(result.message).toContain('MCP error -32603');
  });

  it('declares no known failure for the pinned 0.3.1 build: the 0.3.0 entries ended with the pin advance (bug-414)', () => {
    // 0.3.0 refused the manual check binding (task-298, dl-172 (a)); 0.3.1 reads it, so its three workflow entries went.
    expect(KNOWN_READ_FAILURES).toEqual([]);
  });

  it('observes the build under development as `node dist/cli.js mcp`', () => {
    expect(DEV_BUILD_ENTRY).toEqual({ command: 'node', args: ['dist/cli.js', 'mcp'] });
  });

  it('judges the build under development: every read must answer, with no known failure', () => {
    const dev = { ...HEALTHY_OBSERVATION, lists: { prompts: 8, resources: 4 }, resourceReads: { 'wingfoil://dna': true, 'wingfoil://workflows/-/next': true } } as const;
    expect(evaluateDevBuild(dev)).toEqual({ problems: [], summary: expect.stringContaining('resources: 4') });
    const failing = { ...dev, resourceReads: { 'wingfoil://dna': true, 'wingfoil://workflows/-/next': { error: 'boom' } } } as const;
    expect(evaluateDevBuild(failing).problems).toEqual([expect.stringContaining('wingfoil://workflows/-/next')]);
    expect(evaluateDevBuild({ error: 'dist/cli.js is not built' }).problems).toEqual([expect.stringContaining('dist/cli.js is not built')]);
  });
});

/**
 * task-368 (bug-351 step 1, D6 and its design addendum): the build stamps `check:mcp` judges. `H` is `HEAD`, `S`
 * another commit; both are fixed full shas, so no case runs git. The messages are the addendum's item 3, word for word.
 */
const H = '0123456789abcdef0123456789abcdef01234567';
const S = 'fedcba9876543210fedcba9876543210fedcba98';
const H64 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const stampOf = (commit: string): BuildStamp => ({ version: '0.3.2', commit });

describe('scripts/check-mcp-registration.cjs — the build under development’s stamp (task-368, bug-351 step 1)', () => {
  it('refuses when git cannot name HEAD, before any other case', () => {
    const refusal = { verdict: 'refuse', message: 'git cannot name HEAD, so dist/ cannot be compared with it' };
    expect(evaluateBuildStamp(stampOf(H), null, [])).toEqual(refusal);
    expect(evaluateBuildStamp(undefined, null, [])).toEqual(refusal);
  });

  it('refuses a missing or unreadable stamp', () => {
    expect(evaluateBuildStamp(undefined, H, [])).toEqual({
      verdict: 'refuse',
      message: 'dist/build-info.json is missing or unreadable: run npm run build',
    });
  });

  it('refuses a stamp that names no commit: `unknown`, an abbreviated sha, an upper-case sha', () => {
    for (const commit of ['unknown', '0123456', H.toUpperCase()]) {
      expect(evaluateBuildStamp(stampOf(commit), H, [])).toEqual({
        verdict: 'refuse',
        message: `dist/build-info.json names no commit dist/ was built from (commit: ${commit}): run npm run build`,
      });
    }
  });

  it('says nothing of a build of HEAD, a 64-hex HEAD included', () => {
    expect(evaluateBuildStamp(stampOf(H), H, [])).toEqual({ verdict: 'ok', message: '' });
    expect(evaluateBuildStamp(stampOf(H64), H64, [])).toEqual({ verdict: 'ok', message: '' });
  });

  it('notes a build of HEAD with uncommitted changes to its build inputs', () => {
    expect(evaluateBuildStamp(stampOf(`${H}-dirty`), H, [])).toEqual({
      verdict: 'note',
      message: `dist/ was built from HEAD ${H} with uncommitted changes to its build inputs`,
    });
  });

  it('notes a build of another commit when no build input changed since', () => {
    expect(evaluateBuildStamp(stampOf(S), H, [])).toEqual({
      verdict: 'note',
      message: `dist/ was built from ${S}, not HEAD ${H}, and no build input changed since`,
    });
  });

  it('refuses a build of another commit when build inputs changed since, naming them', () => {
    expect(evaluateBuildStamp(stampOf(S), H, ['package.json', 'src/x.ts'])).toEqual({
      verdict: 'refuse',
      message: `dist/ was built from ${S}, but HEAD is ${H} and package.json, src/x.ts changed since: run npm run build`,
    });
  });

  it('refuses a build of a commit git does not know (`changedInputs` null)', () => {
    expect(evaluateBuildStamp(stampOf(S), H, null)).toEqual({
      verdict: 'refuse',
      message: `dist/ was built from ${S}, a commit this repository does not have (HEAD is ${H}): run npm run build`,
    });
  });

  it('refuses a dirty build of another commit, whatever `changedInputs` says, `[]` included', () => {
    for (const changed of [[], ['package.json'], null]) {
      expect(evaluateBuildStamp(stampOf(`${S}-dirty`), H, changed)).toEqual({
        verdict: 'refuse',
        message: `dist/ was built from ${S} with uncommitted changes, but HEAD is ${H}: run npm run build`,
      });
    }
  });
});

describe('scripts/check-mcp-registration.cjs — the pinned build’s stamp (task-368, bug-351 step 1)', () => {
  it('says nothing of a clean stamp of the pinned version', () => {
    expect(evaluatePinnedStamp(stampOf(S), '0.3.2')).toEqual({ verdict: 'ok', message: '' });
  });

  it('refuses a missing stamp, before looking at the pin', () => {
    const refusal = {
      verdict: 'refuse',
      message: 'node_modules/wingfoil-released/dist/build-info.json is missing or unreadable: run npm ci',
    };
    expect(evaluatePinnedStamp(undefined, '0.3.2')).toEqual(refusal);
    expect(evaluatePinnedStamp(undefined, undefined)).toEqual(refusal);
  });

  it('refuses a stamp of another version than the pin', () => {
    expect(evaluatePinnedStamp({ version: '0.3.1', commit: S }, '0.3.2')).toEqual({
      verdict: 'refuse',
      message: "the pinned build's stamp names version 0.3.1, but package.json pins 0.3.2: run npm ci",
    });
  });

  it('refuses a stamp that names no clean commit: `-dirty` and `unknown`', () => {
    for (const commit of [`${S}-dirty`, 'unknown']) {
      expect(evaluatePinnedStamp(stampOf(commit), '0.3.2')).toEqual({
        verdict: 'refuse',
        message: `the pinned build's stamp names no clean commit (commit: ${commit}), so it is no published build`,
      });
    }
  });

  it('says nothing when there is no pin: that problem is evaluateRegistration’s, reported once', () => {
    expect(evaluatePinnedStamp(stampOf(S), undefined)).toEqual({ verdict: 'ok', message: '' });
  });
});

describe('scripts/check-mcp-registration.cjs — isFullSha and readBuildStampFile (task-368, bug-351 step 1)', () => {
  it('accepts a full SHA-1 or SHA-256 hex name, and nothing else', () => {
    expect([H, H64].map(isFullSha)).toEqual([true, true]);
    expect([H.slice(0, 39), H.toUpperCase(), `${H}-dirty`, 'unknown'].map(isFullSha)).toEqual([false, false, false, false]);
  });

  describe('readBuildStampFile', () => {
    let dir: string;
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'wf-build-stamp-'));
    });
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('returns the stamp a valid file holds', () => {
      const file = join(dir, 'valid.json');
      writeFileSync(file, `${JSON.stringify({ version: '0.3.2', commit: S }, null, 2)}\n`);
      expect(readBuildStampFile(file)).toEqual({ version: '0.3.2', commit: S });
    });

    it('returns undefined for an absent file, a file that is not JSON, and a non-string `commit` or `version`', () => {
      expect(readBuildStampFile(join(dir, 'absent.json'))).toBeUndefined();
      const notJson = join(dir, 'not-json.json');
      writeFileSync(notJson, 'version: 0.3.2\n');
      expect(readBuildStampFile(notJson)).toBeUndefined();
      const numericCommit = join(dir, 'numeric-commit.json');
      writeFileSync(numericCommit, JSON.stringify({ version: '0.3.2', commit: 42 }));
      expect(readBuildStampFile(numericCommit)).toBeUndefined();
      const noVersion = join(dir, 'no-version.json');
      writeFileSync(noVersion, JSON.stringify({ commit: S }));
      expect(readBuildStampFile(noVersion)).toBeUndefined();
    });
  });
});

/** Each case below starts a real server process; under a full parallel suite that can exceed jest's 5 s. */
const SERVER_TIMEOUT_MS = 60_000;

describe('scripts/check-mcp-registration.cjs — against the real pinned build', () => {
  it('passes on this repository: the registered server is the pin and advertises the expected set', async () => {
    const result = await checkMcpRegistration(REPO_ROOT);
    expect(result).toEqual({ ok: true, message: expect.stringContaining(pinFromPackageJson()) });
  }, SERVER_TIMEOUT_MS);

  it('task-239 (bug-292): on this repository it also reads every Resource of the build under development, the two workflow-state Resources included', async () => {
    const result = await checkMcpRegistration(REPO_ROOT);
    expect(result.ok).toBe(true);
    // `wingfoil://capabilities` (task-362), `wingfoil://dna`, `wingfoil://workflows`, `wingfoil://workflows/-/next`,
    // `wingfoil://workflows/-/status`; and the nine listed role Resources `wingfoil://session/<role>`, one per role of
    // this repository's `.wingfoil/roles.yaml` (`task-369`).
    expect(result.message).toMatch(/build under development \(dist\/cli\.js\) .*resources: 14/);
  }, SERVER_TIMEOUT_MS);

  it('exits 0 as `npm run check:mcp` would run it', () => {
    const run = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: 'utf-8' });
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(run.stdout).toContain('prompts, resources');
  }, SERVER_TIMEOUT_MS);

  it('exits 1 when the pin and the registered server disagree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wf-mcpreg-'));
    try {
      expect(spawnSync('git', ['init', '-q', dir]).status).toBe(0);
      // From 0.3.0 the server refuses a repository with no `.wingfoil/` (bug-154): scaffold one, so it starts and
      // reports a version to compare with the pin.
      expect(spawnSync('git', ['-C', dir, 'config', 'user.name', 'Check Mcp']).status).toBe(0);
      expect(spawnSync('git', ['-C', dir, 'config', 'user.email', 'check-mcp@example.invalid']).status).toBe(0);
      expect(spawnSync(process.execPath, [join(REPO_ROOT, PINNED_BIN), 'init', '--template', 'Scrum'], { cwd: dir, encoding: 'utf-8' }).status).toBe(0);
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ devDependencies: { 'wingfoil-released': 'npm:wingfoil@9.9.9' } }));
      writeFileSync(
        join(dir, '.mcp.json'),
        JSON.stringify({ mcpServers: { wingfoil: { command: 'node', args: [join(REPO_ROOT, PINNED_BIN), 'mcp'] } } }),
      );
      const run = spawnSync(process.execPath, [SCRIPT, dir], { cwd: REPO_ROOT, encoding: 'utf-8' });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('9.9.9');
      expect(run.stdout).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, SERVER_TIMEOUT_MS);
});

/**
 * task-112 AC 3 and AC 4 — the two workflow steps that use the commands above. Guard tests written
 * after the configuration change (classified configuration in the Execution Notes), not a red.
 */
describe('the workflow steps that run these checks (task-112 AC 3, AC 4)', () => {
  interface Phase {
    readonly name: string;
    readonly actions?: readonly string[];
    readonly checks?: { readonly pre?: readonly string[] };
  }
  function phases(workflow: string): readonly Phase[] {
    const path = join(REPO_ROOT, '.wingfoil', 'workflows', 'custom', `${workflow}.yaml`);
    return (load(readFileSync(path, 'utf-8')) as { phases: readonly Phase[] }).phases;
  }

  it('e2e-smoke re-verifies the registered server with `npm run check:mcp`, before its gate (dl-026)', () => {
    const names = phases('e2e-smoke').map((phase) => phase.name);
    expect(names.indexOf('mcp-registration')).toBe(names.indexOf('gate') - 1);
    expect(phases('e2e-smoke').find((phase) => phase.name === 'mcp-registration')?.actions).toEqual([
      'cli.run(command: "npm run check:mcp")', // key: value form since task-199 (spec-003 open question 6)
    ]);
  });

  it('release-planning opens with the pin-advance precondition step (dl-095 Q3 (B))', () => {
    const first = phases('release-planning')[0];
    expect(first?.name).toBe('advance-pinned-build');
    expect(first?.checks?.pre?.join(' ')).toContain('npm run -s wingfoil -- --version');
  });
});
