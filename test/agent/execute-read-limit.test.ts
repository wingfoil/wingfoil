/**
 * task-369 AC 4 (b)–(d) (red-first, `bug-374`; `spec-016` §2.2 `mcp.max_read_bytes` and §3.3 step 8 as amended at
 * `094da06c7`; design item 3, D5 (a)) — `agent execute` warns when the largest page of the session context the
 * bootstrap names is larger than the read limit the adapter declares, and refuses nothing:
 *
 * - (b) limit `100`, a one-page context of `L` bytes (`L` = the byte length of `assembleExecutionContext(...).payload`
 *   at `HEAD`, a context of one page being its payload unchanged): exactly one warning, the step 8 text, after the
 *   context's warnings; the launch is reached and the result is the one a run without the field gets;
 * - (c) the same on a dry run: the warning, then the plan, exit `0` (in process, and on the compiled CLI);
 * - (d) a limit equal to `L`, and the field absent: no such warning (characterization once (a) and (b) pass; red
 *   today only for the key).
 *
 * In process through `agentExecutePipeline` with `withWarningSink`, as `test/agent/execute-mcp-conflict.test.ts` does,
 * on the `agent execute` fixture (`test/agent/helpers/agent-execute-fixture.ts`) whose fake adapter gains
 * `mcp.max_read_bytes`. Today the key is unknown to the strict schema: the adapter is refused at load (`VALIDATION`).
 */
import { assembleExecutionContext } from '../../src/core';
import { agentExecutePipeline, type AgentExecuteHost } from '../../src/agent';
import { coreOk, type CoreResult } from '../../src/core/types';
import { withNoticeSink, withWarningSink } from '../../src/validation/warning';
import { execute as cliExecute, removeRunScratch, warningLines } from '../cli/helpers/agent-execute-cli';
import { CLI_ENTRY } from '../cli/helpers/spawn-cli';
import { commitAll, git, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { manifest, ROLES_YAML, seed, TASK_ID, TASK_REF } from './helpers/agent-execute-fixture';

const HOST: AgentExecuteHost = {
  mcpServer: { command: process.execPath, args: [CLI_ENTRY, 'mcp'] },
  isTerminal: () => true,
  lookupTimeoutMs: 1000,
};

const DANGLING_WARNING = "directive 'dangling' bound to role 'developer' has no directive file";

/** The `spec-016` §3.3 step 8 warning, exactly. */
function readLimitWarning(limit: number, largest: number): string {
  return `adapter 'fake' declares its agent reads at most ${limit} bytes of one MCP read whole (mcp.max_read_bytes), and a page of the session context is ${largest} bytes: the agent may read it cut`;
}

const isReadLimitWarning = (warning: string): boolean => warning.includes('(mcp.max_read_bytes)');

const repos: string[] = [];
afterAll(() => {
  for (const repo of repos) removeTempDir(repo);
  removeRunScratch();
});

/** The fake adapter, with `mcp.max_read_bytes: <limit>` when `limit` is given. */
function fakeManifest(limit: number | undefined): string {
  return manifest('fake', (text) => (limit === undefined ? text : text.replace('\nmcp:\n', `\nmcp:\n  max_read_bytes: ${limit}\n`)));
}

/** The fixture project with the fake adapter declaring `limit`; `dangling` also binds a directive with no file. */
function fixture(limit: number | undefined, dangling = false): string {
  const repo = seed((root) => {
    writeFixtureFile(root, '.wingfoil/agents/custom/fake.yaml', fakeManifest(limit));
    if (dangling) writeFixtureFile(root, '.wingfoil/roles.yaml', ROLES_YAML.replace('    - testing', '    - testing\n    - dangling'));
  });
  repos.push(repo);
  return repo;
}

const headOf = (repo: string): string => git(repo, ['rev-parse', 'HEAD']).trim();

/** `L`: the byte length of the context the bootstrap names, at `HEAD` (one page: its payload unchanged). */
function contextBytes(repo: string): number {
  const built = assembleExecutionContext(repo, { role: 'developer', element: { type: 'task', id: TASK_ID }, stateRef: headOf(repo) });
  if (!built.ok) throw new Error(`fixture: expected a context, got ${built.error.code}: ${built.error.message}`);
  return Buffer.byteLength(built.value.payload, 'utf8');
}

interface Outcome {
  readonly result: CoreResult<unknown>;
  readonly launched: boolean;
  readonly warnings: string[];
}

async function run(repo: string, dryRun = false): Promise<Outcome> {
  let launched = false;
  const warnings: string[] = [];
  const result = await withNoticeSink(
    () => undefined,
    () =>
      withWarningSink(
        (warning) => warnings.push(warning),
        () =>
          agentExecutePipeline(repo, { element: { type: 'task', id: TASK_ID }, role: 'developer', dryRun }, HOST, async () => {
            launched = true;
            return coreOk(undefined);
          }),
      ),
  );
  return { result, launched, warnings };
}

describe('task-369 AC 4 (b) — a page larger than mcp.max_read_bytes: one warning, nothing refused (spec-016 §3.3 step 8)', () => {
  it('limit 100, a one-page context of L bytes: exactly the step 8 warning; the launch runs, with the result of a run without the field', async () => {
    const repo = fixture(100);
    const L = contextBytes(repo);
    expect(L).toBeGreaterThan(100);
    expect(L).toBeLessThanOrEqual(32768);

    const outcome = await run(repo);
    const without = await run(fixture(undefined));

    expect(outcome.warnings.filter(isReadLimitWarning)).toEqual([readLimitWarning(100, L)]);
    expect(outcome.launched).toBe(true);
    expect(outcome.result).toEqual(without.result);
    expect(outcome.result).toEqual({ ok: true, value: undefined });
  }, 120000);

  it('the warning comes after the context’s warnings (a bound directive with no file)', async () => {
    const repo = fixture(100, true);
    const L = contextBytes(repo);

    const { warnings, launched } = await run(repo);

    const dangling = warnings.findIndex((warning) => warning.includes(DANGLING_WARNING));
    const limit = warnings.findIndex(isReadLimitWarning);
    expect(warnings.filter(isReadLimitWarning)).toEqual([readLimitWarning(100, L)]);
    expect(dangling).toBeGreaterThanOrEqual(0);
    expect(limit).toBeGreaterThan(warnings.map((warning) => warning.includes(DANGLING_WARNING)).lastIndexOf(true));
    expect(launched).toBe(true);
  }, 120000);
});

describe('task-369 AC 4 (c) — a dry run prints the warning too', () => {
  it('in process: --dry-run, limit 100 → the one warning, and the pipeline succeeds', async () => {
    const repo = fixture(100);
    const L = contextBytes(repo);
    const { result, warnings } = await run(repo, true);
    expect(warnings.filter(isReadLimitWarning)).toEqual([readLimitWarning(100, L)]);
    expect(result.ok).toBe(true);
  }, 120000);

  it('the compiled CLI: agent execute --dry-run → the warning line on stderr, the plan on stdout, exit 0', () => {
    const repo = fixture(100);
    const L = contextBytes(repo);
    const before = headOf(repo);

    const cli = cliExecute(repo, ['--element', TASK_REF, '--role', 'developer', '--dry-run']);

    expect(warningLines(cli.stderr).filter(isReadLimitWarning)).toEqual([`warning: ${readLimitWarning(100, L)}`]);
    expect(cli.status).toBe(0);
    expect(JSON.parse(cli.stdout)).toMatchObject({ dryRun: true });
    expect(headOf(repo)).toBe(before);
  }, 120000);
});

describe('task-369 AC 4 (d) — no warning when the largest page fits, or when nothing is declared', () => {
  it('limit equal to L: no read-limit warning, the launch runs', async () => {
    const repo = fixture(100);
    const L = contextBytes(repo);
    writeFixtureFile(repo, '.wingfoil/agents/custom/fake.yaml', fakeManifest(L));
    commitAll(repo, 'declare the read limit equal to the context');
    expect(contextBytes(repo)).toBe(L);

    const { warnings, launched, result } = await run(repo);

    expect(warnings.filter(isReadLimitWarning)).toEqual([]);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(launched).toBe(true);
  }, 120000);

  it('the field absent: no read-limit warning; the context’s own warnings still reach the sink', async () => {
    const repo = fixture(undefined, true);
    const { warnings, launched } = await run(repo);
    expect(warnings.filter(isReadLimitWarning)).toEqual([]);
    expect(warnings.some((warning) => warning.includes(DANGLING_WARNING))).toBe(true);
    expect(launched).toBe(true);
  }, 120000);
});
