/**
 * task-228 — `wingfoil agent execute` launches the agent (`spec-016-agent-execution` §3.3 steps 13–18,
 * §3.4, §2.6, §4.4; REQ-INT-07 as amended by `adr-012`), on the compiled CLI with the fake adapter
 * (`test/fixtures/agents/`, task-200), no real agent and no terminal: under Jest the child's stdin and
 * stdout are pipes, and the fake's manifest declares `terminal: optional`.
 *
 * What is asserted:
 * - AC 1 — REQ-INT-07's four fit-criterion assertions on the full adhoc run: the fake receives exactly
 *   the argv its manifest renders, with no shell (the bootstrap's quotes arrive byte for byte); one
 *   record is appended, `fresh` / `n/a` / `adhoc` / `n/a`, with the fake's session, model and tokens;
 *   exactly one new commit, `agent: record <run-id>`, holding only the run log; exit `0`; empty stdout;
 * - AC 2 — an agent exit `3`, a forwarded `SIGTERM`, an ignored `SIGINT`: each run still recorded;
 * - AC 3 — the assigned session id is spec-016 §2.6's UUID v5, different per run (task-338 AC 4: of the clone's
 *   session salt and the run id, never of the root); a failed lookup records `not-reported` with a `warning:` line
 *   and the run succeeds;
 * - AC 4 — `--format json`: every stderr message one JSON document, stdout empty;
 * - AC 7 — the bootstrap carries the attribution line naming the selected `team.agents` entry (task-338 AC 1, AC 3:
 *   the CLI line naming the compiled build, and `spec-018` Consequences' attribution text);
 * - the B3 handover: a `dna.yaml` unknown-field warning is printed once, labelled `HEAD:`.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { git, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { DNA_YAML, seed, TASK_ID, TASK_REF } from '../agent/helpers/agent-execute-fixture';
import { distBuildStamp } from './helpers/dist-stamp';
import { CLI_ENTRY, spawnCapture } from './helpers/spawn-cli';

const scratch: string[] = [];
const repos: string[] = [];

afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
  for (const repo of repos) removeTempDir(repo);
});

function fixture(tweak?: (repo: string) => void): string {
  const repo = seed(tweak);
  repos.push(repo);
  return repo;
}

function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

/** What the fake wrote for one invocation (task-200's record line). */
interface FakeEntry {
  readonly argv: string[];
  readonly env: string[];
}

interface Run {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly leftInTmp: string[];
  readonly fake: FakeEntry[];
}

/** The environment of one run: a private `TMPDIR`, the fake's record file, the test's variables. */
function runEnv(env: Record<string, string>): { env: NodeJS.ProcessEnv; tmp: string; recordFile: string } {
  const tmp = scratchDir('wf-launch-tmp-');
  const recordFile = join(scratchDir('wf-launch-rec-'), 'fake.jsonl');
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_(AUTHOR|COMMITTER)_|WINGFOIL_FAKE_AGENT_)/.test(name)));
  return { env: { ...inherited, TMPDIR: tmp, TMP: tmp, TEMP: tmp, WINGFOIL_FAKE_AGENT_RECORD: recordFile, ...env }, tmp, recordFile };
}

function fakeEntries(recordFile: string): FakeEntry[] {
  if (!existsSync(recordFile)) return [];
  return readFileSync(recordFile, 'utf-8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as FakeEntry);
}

/**
 * Run `agent execute` to completion. `spawnCapture` throws on a child that ends on a signal, so a run
 * returned here always ended on an exit: its `signal` is `null`.
 */
function execute(repo: string, args: readonly string[], env: Record<string, string> = {}): Run {
  const setup = runEnv(env);
  const run = spawnCapture(process.execPath, [CLI_ENTRY, 'agent', 'execute', ...args], { cwd: repo, env: setup.env });
  return {
    status: run.status,
    signal: null,
    stdout: run.stdout,
    stderr: run.stderr,
    leftInTmp: readdirSync(setup.tmp),
    fake: fakeEntries(setup.recordFile),
  };
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Start `agent execute` with the fake waiting for a signal, wait until the fake has recorded its launch,
 * then hand the running child to `act`; resolve when the command has exited.
 */
async function executeWaiting(repo: string, args: readonly string[], act: (pid: number, alive: () => boolean) => Promise<void>): Promise<Run> {
  const setup = runEnv({ WINGFOIL_FAKE_AGENT_WAIT: 'signal' });
  const child = spawn(process.execPath, [CLI_ENTRY, 'agent', 'execute', ...args], { cwd: repo, env: setup.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf-8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding('utf-8').on('data', (chunk: string) => (stderr += chunk));
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
  let exited = false;
  void closed.then(() => (exited = true));
  // task-337 (`spec-016` §2.6 as amended at `2d193b318`): version_args runs before the launch, so the first record line
  // may be `--version`; wait for the launch's own line.
  const launched = (): boolean => fakeEntries(setup.recordFile).some((entry) => !entry.argv.includes('--version') && !entry.argv.includes('--lookup'));
  for (let attempt = 0; attempt < 1200 && !launched() && !exited; attempt += 1) await pause(50);
  if (!launched()) throw new Error(`the fake never launched: ${stderr}`);
  await act(child.pid!, () => !exited);
  const { code, signal } = await closed;
  return { status: code, signal, stdout, stderr, leftInTmp: readdirSync(setup.tmp), fake: fakeEntries(setup.recordFile) };
}

const head = (repo: string): string => git(repo, ['rev-parse', 'HEAD']).trim();
const toplevel = (repo: string): string => git(repo, ['rev-parse', '--show-toplevel']).trim();
const LOG = `docs/runs/${TASK_ID}.jsonl`;
const RUN_1 = `${TASK_ID}/adhoc/1`;

/** The run log as `HEAD` holds it, one parsed record per line. */
function recordsAtHead(repo: string): Record<string, unknown>[] {
  return git(repo, ['show', `HEAD:${LOG}`])
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** RFC 4122 v5, written independently of `src/agent` (see `test/agent/launch.test.ts`). */
function uuidV5(namespace: string, name: string): string {
  const hash = createHash('sha1').update(Buffer.concat([Buffer.from(namespace.replace(/-/g, ''), 'hex'), Buffer.from(name, 'utf-8')])).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const SESSION_NAMESPACE = uuidV5('6ba7b811-9dad-11d1-80b4-00c04fd430c8', 'wingfoil:spec-016:session');

/**
 * task-338 AC 4 (`spec-016` §2.6 as amended, `dl-168` Q1 (b)): the clone's session salt, the 64 hexadecimal digits of
 * `<git common dir>/wingfoil/session-salt` without the line feed; a placeholder that no salt can equal when the file
 * is absent, so a missing salt fails the assertion that uses it, not the helper.
 */
function saltOf(repo: string): string {
  const file = join(git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim(), 'wingfoil', 'session-salt');
  return existsSync(file) ? readFileSync(file, 'utf-8').replace(/\n$/, '') : '<no session salt>';
}
const sessionOf = (repo: string, runId: string): string => uuidV5(SESSION_NAMESPACE, `${saltOf(repo)}\n${runId}`);
/** The pre-task-338 session id, which hashed the repository root: no run may use it any more. */
const rootSessionOf = (repo: string, runId: string): string => uuidV5(SESSION_NAMESPACE, `${toplevel(repo)}\n${runId}`);

/** `spec-016` §2.4's bootstrap (as task-338 amends it) for the fixture's task and `Fake Agent`, written out by hand. */
function bootstrapOf(runId: string, stateRef: string, agent = 'Fake Agent <0+fake-agent@users.noreply.github.com>'): string {
  return [
    `WingFoil run ${runId}: act as role "developer" on element ${TASK_REF}.`,
    `Your context is assembled at commit ${stateRef} and served by the "wingfoil" MCP server`,
    `registered for this session. Load it before any other action: Read the MCP resource "wingfoil://session/developer/${TASK_REF}/${stateRef}".`,
    `Run WingFoil commands as "wingfoil <command>": the build that launched you is first on your PATH, and "wingfoil --version" prints "${distBuildStamp()}"; if it prints anything else, run "$WINGFOIL_CLI" in place of "wingfoil".`,
    'Record your handoff in the element\'s "## Execution Notes" section.',
    `Commits wingfoil writes for you already end with "Co-Authored-By: ${agent}" and an "AI-Model:" trailer: pass --ai-model <your model identifier> to each wingfoil command that writes a commit, or that trailer records "AI-Model: not-reported"; end a commit you write yourself with git commit with the trailer paragraph "Co-Authored-By: ${agent}" and "AI-Model: <your model identifier>"; never run memory approve, memory reject or memory amend, which refuse in your session (git-conventions §7).`,
    '',
  ].join('\n');
}

const FULL = ['--element', TASK_REF, '--role', 'developer'];

describe('task-228 AC 1 — the full adhoc run with the terminal: optional fake (REQ-INT-07 fit criterion)', () => {
  let repo: string;
  let before: string;
  let run: Run;
  beforeAll(() => {
    repo = fixture();
    before = head(repo);
    run = execute(repo, FULL);
  }, 120000);

  it('exits 0 with nothing on stdout, and the temporary files are gone', () => {
    expect(run.stderr).not.toMatch(/^error: /m);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('');
    expect(run.leftInTmp).toEqual([]);
  });

  it('the fake receives exactly the argv its manifest renders, with no shell', () => {
    // task-337 (`spec-016` §2.6 as amended at `2d193b318`): version_args runs before the launch, so the launch is the
    // second invocation.
    const launch = run.fake[1]!;
    // The fake records the argv after `node <script>`: launch.interactive.args[1..] + session.assign_args.
    expect(launch.argv).toEqual(['--mcp-config', expect.any(String), '--prompt', bootstrapOf(RUN_1, before), '--session-id', sessionOf(repo, RUN_1)]);
    expect(launch.argv[1]).toMatch(/wingfoil-run-[^/]+\/mcp-config\.json$/);
    // Before the launch (task-337, §2.6): version_args. Post-run (§3.3 step 16): version_args again, then
    // usage.lookup_args with the assigned session id.
    expect(run.fake[0]!.argv).toEqual(['--version']);
    expect(run.fake.slice(2).map((entry) => entry.argv)).toEqual([['--version'], ['--lookup', sessionOf(repo, RUN_1)]]);
  });

  it('one record is appended: fresh, n/a, adhoc, n/a, with the fake\'s session, model and tokens', () => {
    const records = recordsAtHead(repo);
    expect(records).toHaveLength(1);
    expect(records[0]).toEqual({
      id: RUN_1,
      element: TASK_REF,
      workflow: 'n/a',
      phase: 'adhoc',
      role: 'developer',
      mode: 'fresh',
      agent: 'Fake Agent',
      adapter: 'custom/fake',
      agent_version: 'fake-agent 1.0.0',
      model: 'fake-model',
      session: sessionOf(repo, RUN_1),
      tokens: { input: 120, output: 45, cache_read: 10, cache_write: 5 },
      wingfoil: distBuildStamp(),
      state_ref: before,
      duration_ms: expect.any(Number),
      exit_status: 0,
      result: 'n/a',
      notes: 'none',
      // task-337: spec-016 §4.2 key 19, read after the run (the fake's version does not change here).
      agent_version_after: 'fake-agent 1.0.0',
    });
  });

  it('exactly one new commit, `agent: record <run-id>`, holding only the run log', () => {
    expect(git(repo, ['rev-list', '--count', `${before}..HEAD`]).trim()).toBe('1');
    expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe(`agent: record ${RUN_1}`);
    expect(git(repo, ['show', '--name-only', '--format=', 'HEAD']).trim()).toBe(LOG);
    expect(git(repo, ['status', '--porcelain']).trim()).toBe('');
  });

  it('stderr: the launch banner before the spawn, the post-run summary after it', () => {
    const sha7 = head(repo).slice(0, 7);
    const lines = run.stderr.split('\n').filter((line) => line !== '');
    expect(lines[0]).toBe(`run ${RUN_1}: launching Fake Agent (custom/fake) as developer on ${TASK_REF}`);
    expect(lines[lines.length - 1]).toMatch(new RegExp(`^run ${RUN_1}: agent exited 0 after \\d+\\.\\d s \\(recorded in ${sha7}\\)$`));
  });
});

describe('task-228 AC 2 — the agent\'s exit and signals; every run is recorded', () => {
  it('agent exit 3 → exit_status 3 recorded, exit 1, `agent exited 3; run <id> recorded`', () => {
    const repo = fixture();
    const before = head(repo);
    const run = execute(repo, FULL, { WINGFOIL_FAKE_AGENT_EXIT: '3' });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toContain(`error: agent exited 3; run ${RUN_1} recorded\n`);
    expect(recordsAtHead(repo)[0]).toMatchObject({ id: RUN_1, exit_status: 3 });
    expect(git(repo, ['rev-list', '--count', `${before}..HEAD`]).trim()).toBe('1');
  }, 120000);

  it('SIGTERM sent to agent execute reaches the agent → exit_status "signal:SIGTERM", recorded, exit 1', async () => {
    const repo = fixture();
    const run = await executeWaiting(repo, FULL, async (pid) => {
      process.kill(pid, 'SIGTERM');
    });
    expect(run.signal).toBeNull();
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`error: agent exited signal:SIGTERM; run ${RUN_1} recorded\n`);
    expect(recordsAtHead(repo)[0]).toMatchObject({ id: RUN_1, exit_status: 'signal:SIGTERM' });
    expect(run.leftInTmp).toEqual([]);
  }, 120000);

  it('SIGINT sent to agent execute does not kill it; the run is still recorded', async () => {
    const repo = fixture();
    const run = await executeWaiting(repo, FULL, async (pid, alive) => {
      process.kill(pid, 'SIGINT');
      await pause(1500);
      expect(alive()).toBe(true);
      process.kill(pid, 'SIGTERM');
    });
    expect(run.signal).toBeNull();
    expect(run.status).toBe(1);
    expect(recordsAtHead(repo)).toHaveLength(1);
    expect(recordsAtHead(repo)[0]).toMatchObject({ exit_status: 'signal:SIGTERM' });
  }, 120000);
});

describe('task-228 AC 3 — the assigned session id, and a lookup that fails', () => {
  it('task-338 AC 4 — session.id: assign passes the UUID v5 of `<session salt>\\n<run id>`, not of the root: a second run gets its own', () => {
    const repo = fixture();
    const first = execute(repo, FULL);
    const second = execute(repo, FULL);
    expect([first.status, second.status]).toEqual([0, 0]);
    const runTwo = `${TASK_ID}/adhoc/2`;
    // task-337: the launch is the invocation after the pre-launch version_args.
    expect(second.fake[1]!.argv.slice(-2)).toEqual(['--session-id', sessionOf(repo, runTwo)]);
    expect(recordsAtHead(repo).map((record) => record['session'])).toEqual([sessionOf(repo, RUN_1), sessionOf(repo, runTwo)]);
    expect(sessionOf(repo, RUN_1)).not.toBe(sessionOf(repo, runTwo));
    expect(recordsAtHead(repo).map((record) => record['session'])).not.toContain(rootSessionOf(repo, RUN_1));
  }, 180000);

  it('a lookup that fails → model and tokens not-reported, a warning line, and the run succeeds', () => {
    const repo = fixture();
    const run = execute(repo, FULL, { WINGFOIL_FAKE_AGENT_LOOKUP: 'fail' });
    expect(run.status).toBe(0);
    expect(run.stderr).toContain("warning: adapter 'fake': the usage lookup failed (exited 1): model and tokens not read from it\n");
    expect(recordsAtHead(repo)[0]).toMatchObject({
      model: 'not-reported',
      tokens: { input: 'not-reported', output: 'not-reported', cache_read: 'not-reported', cache_write: 'not-reported' },
      session: sessionOf(repo, RUN_1),
      agent_version: 'fake-agent 1.0.0',
    });
  }, 120000);
});

describe('task-228 AC 4 — --format json: each stderr message one JSON document, stdout empty', () => {
  it('success: {warning}, {notice}, then {run: <record>}', () => {
    const repo = fixture();
    const run = execute(repo, ['--element', TASK_REF, '--format', 'json']);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('');
    const documents = run.stderr.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(documents.map((document) => Object.keys(document))).toEqual([['warning'], ['notice'], ['run']]);
    expect(documents[2]!['run']).toEqual(recordsAtHead(repo)[0]);
  }, 120000);

  it('agent exit 3: {notice}, then {error, details}', () => {
    const repo = fixture();
    const run = execute(repo, [...FULL, '--format', 'json'], { WINGFOIL_FAKE_AGENT_EXIT: '3' });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    const documents = run.stderr.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(documents.map((document) => Object.keys(document)[0])).toEqual(['notice', 'error']);
    expect(documents[1]!['error']).toBe(`agent exited 3; run ${RUN_1} recorded`);
  }, 120000);

  it('yaml: every message a YAML document of its own', () => {
    const repo = fixture();
    const run = execute(repo, [...FULL, '--format', 'yaml']);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe('');
    expect(run.stderr.startsWith('---\nnotice: ')).toBe(true);
    expect(run.stderr).toContain('...\n---\nrun:\n');
  }, 120000);
});

describe('task-228 AC 7 — the bootstrap carries the attribution rule for the selected entry (dl-117 Action 4)', () => {
  it('--agent selects another entry: the dry-run plan\'s bootstrap names it', () => {
    const repo = fixture((root) =>
      writeFixtureFile(
        root,
        '.wingfoil/dna.yaml',
        DNA_YAML.replace(
          '    - name: Plain Agent\n',
          '    - name: Second Agent\n      email: 0+second-agent@users.noreply.github.com\n      executes_as: [ developer ]\n      approval_authority: false\n      adapter: fake\n    - name: Plain Agent\n',
        ),
      ),
    );
    const run = execute(repo, [...FULL, '--agent', 'Second Agent', '--dry-run', '--format', 'json']);
    expect(run.status).toBe(0);
    const plan = JSON.parse(run.stdout) as { bootstrap: string };
    expect(plan.bootstrap).toBe(bootstrapOf(RUN_1, head(repo), 'Second Agent <0+second-agent@users.noreply.github.com>'));
  }, 120000);
});

describe('task-228 — the B3 handover: a dna.yaml unknown-field warning is printed once, labelled HEAD:', () => {
  it('one warning line, not two, with no sha in its label', () => {
    const repo = fixture((root) => writeFixtureFile(root, '.wingfoil/dna.yaml', `${DNA_YAML}mystery: 1\n`));
    const run = execute(repo, [...FULL, '--dry-run']);
    expect(run.status).toBe(0);
    expect(run.stderr).toBe('warning: HEAD:.wingfoil/dna.yaml: unknown field(s) kept but not used: mystery\n');
  }, 120000);
});
