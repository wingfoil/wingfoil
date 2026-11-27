/**
 * task-368 AC 3 (`dl-181`; `spec-016` §3.2 step 7, §3.7, §7 as amended; `spec-018` §1.2; approver rulings D1, D2) —
 * `agentExecuteFn` in process, inside and outside the invocation the MCP registrar runs a Tool call in
 * (`withAgentInvocation({ env: {}, surface: 'mcp' }, …)`, the MCP Tools channel marker).
 *
 * - inside it, `headless: true` under `runAsDryRun` plans a headless launch; with no kind option the run resolves
 *   `interactive` and is refused at step 7 with `VALIDATION`, `MCP_INTERACTIVE` and its hint `MCP_INTERACTIVE_HINT`
 *   (D1 (B), D2);
 * - outside it (the CLI never carries the surface) the same call plans an `interactive` launch: the CLI's launch-kind
 *   resolution is unchanged.
 *
 * Fixture: the fake-adapter repository `seed()` of `test/agent/helpers/agent-execute-fixture.ts`, whose `fake`
 * adapter declares both kinds (`terminal: optional`); the host is the one `test/core/agent-execute.test.ts` passes.
 * Only dry runs: nothing is launched. Red until green: `MCP_INTERACTIVE` / `MCP_INTERACTIVE_HINT` are not exported
 * (TS2305 under `tsc`, `undefined` under jest) and the surface-`mcp` call without a kind plans an interactive launch.
 */
import type { AgentExecuteHost, AgentLaunchPlan } from '../../src/agent';
import { MCP_INTERACTIVE, MCP_INTERACTIVE_HINT } from '../../src/agent/execute';
import { withAgentInvocation } from '../../src/core/agent-context';
import { agentExecuteFn } from '../../src/core/agent-execute';
import { runAsDryRun } from '../../src/core/dry-run';
import type { CoreResult } from '../../src/core/types';
import { withNoticeSink, withWarningSink } from '../../src/validation/warning';
import { seed, TASK_REF } from '../agent/helpers/agent-execute-fixture';
import { CLI_ENTRY } from '../cli/helpers/spawn-cli';
import { removeTempDir } from '../storage/helpers/git-fixture';

const HOST: AgentExecuteHost = { mcpServer: { command: process.execPath, args: [CLI_ENTRY, 'mcp'] }, isTerminal: () => false };
const TIMEOUT_MS = 60_000;

const repos: string[] = [];
afterAll(() => repos.splice(0).forEach(removeTempDir));
function fixture(): string {
  const repo = seed();
  repos.push(repo);
  return repo;
}

interface Outcome {
  readonly result: CoreResult<unknown>;
  readonly warnings: string[];
}

/** A dry run of `agentExecuteFn` with the kind `flags`, inside the MCP invocation when `mcp`, collecting warnings. */
async function dryRun(root: string, flags: { headless?: boolean; interactive?: boolean }, mcp: boolean): Promise<Outcome> {
  const warnings: string[] = [];
  const call = (): Promise<CoreResult<unknown>> =>
    runAsDryRun(() => agentExecuteFn({ root, ...flags, options: { element: TASK_REF, role: 'developer' }, host: HOST } as Parameters<typeof agentExecuteFn>[0]));
  const inSurface = (): Promise<CoreResult<unknown>> =>
    (mcp ? withAgentInvocation({ env: {}, surface: 'mcp' } as never, call) : call()) as Promise<CoreResult<unknown>>;
  const result = await withNoticeSink(
    () => undefined,
    () => withWarningSink((text) => warnings.push(text), inSurface),
  );
  return { result, warnings };
}

describe('task-368 AC 3 — agentExecuteFn inside the MCP invocation (surface: mcp)', () => {
  it('headless: true under runAsDryRun → the launch plan, launch.kind headless', async () => {
    const outcome = await dryRun(fixture(), { headless: true }, true);
    expect(outcome.result.ok ? (outcome.result.value as AgentLaunchPlan & { launch?: { kind?: string } }).launch?.kind : outcome.result.error.message).toBe('headless');
  }, TIMEOUT_MS);

  it('no kind option → the run resolves interactive and is refused: VALIDATION, MCP_INTERACTIVE, its hint', async () => {
    const outcome = await dryRun(fixture(), {}, true);
    expect(outcome.result.ok ? { ok: true } : outcome.result.error).toMatchObject({ code: 'VALIDATION', message: MCP_INTERACTIVE, hint: MCP_INTERACTIVE_HINT });
    expect(MCP_INTERACTIVE).toBe('agent execute over MCP launches a headless work run only: an MCP caller has no terminal');
  }, TIMEOUT_MS);

  it('interactive: true → the same refusal', async () => {
    const outcome = await dryRun(fixture(), { interactive: true }, true);
    expect(outcome.result.ok ? { ok: true } : outcome.result.error).toMatchObject({ code: 'VALIDATION', message: MCP_INTERACTIVE, hint: MCP_INTERACTIVE_HINT });
  }, TIMEOUT_MS);
});

describe('task-368 AC 3 — the CLI (no surface) is unchanged', () => {
  it('no kind option outside the invocation → the launch plan, launch.kind interactive', async () => {
    const outcome = await dryRun(fixture(), {}, false);
    expect(outcome.result.ok ? (outcome.result.value as AgentLaunchPlan & { launch?: { kind?: string } }).launch?.kind : outcome.result.error.message).toBe('interactive');
  }, TIMEOUT_MS);
});
