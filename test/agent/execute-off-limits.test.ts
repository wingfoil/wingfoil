/**
 * `task-399` (`bug-279`, AC 1–2) — a whole `agent execute` launch, with `dna.yaml` `paths.runs` in an off-limits
 * in-root location (REQ-SEC-06), is refused by the pipeline before the spawn (`spec-016` §3.7, step 6): `VALIDATION`,
 * exit `1`, the full message naming `dna.yaml paths.runs`, no agent launched and nothing written. Black-box:
 * `agentExecutePipeline`, with a launch callback that records that it was reached.
 */
import { execFileSync } from 'node:child_process';

import { agentExecutePipeline, type AgentExecuteHost } from '../../src/agent';
import { exitCodeForResult } from '../../src/core/exit-code';
import { coreOk, type CoreResult } from '../../src/core/types';
import { withNoticeSink, withWarningSink } from '../../src/validation/warning';
import { CLI_ENTRY } from '../cli/helpers/spawn-cli';
import { removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import { DNA_YAML, seed, TASK_ID } from './helpers/agent-execute-fixture';

const HOST: AgentExecuteHost = { mcpServer: { command: process.execPath, args: [CLI_ENTRY, 'mcp'] }, isTerminal: () => true };

const OFF_LIMITS: Array<[string, string]> = [
  ['.git/', '.git/'],
  ['.wingfoil/agents/built-in/', '.wingfoil/agents/built-in/'],
  ['.wingfoil/workflows/built-in/', '.wingfoil/workflows/built-in/'],
  ['.wingfoil/directives/built-in/', '.wingfoil/directives/built-in/'],
  ['.wingfoil/run/', '.wingfoil/run/'],
  ['sub/.git/', '.git/'],
];

const repos: string[] = [];
afterAll(() => {
  for (const repo of repos) removeTempDir(repo);
});

async function launch(root: string, dryRun: boolean): Promise<{ result: CoreResult<undefined>; launched: boolean }> {
  let launched = false;
  const result = await withNoticeSink(
    () => undefined,
    () =>
      withWarningSink(
        () => undefined,
        () =>
          agentExecutePipeline(root, { element: { type: 'task', id: TASK_ID }, role: 'developer', dryRun }, HOST, async () => {
            launched = true;
            return coreOk(undefined);
          }),
      ),
  );
  return { result, launched };
}

describe('agent execute — paths.runs in an off-limits location (REQ-SEC-06, bug-279)', () => {
  it.each(OFF_LIMITS)('paths.runs %s: refused with the full message, nothing launched, nothing written', async (runs, location) => {
    const repo = seed((root) => {
      expect(DNA_YAML).toContain('  runs: [ docs/runs/ ]');
      writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML.replace('  runs: [ docs/runs/ ]', `  runs: [ ${runs} ]`));
    });
    repos.push(repo);
    const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf-8' });
    const unchanged = snapshotPersistence(repo);

    const { result, launched } = await launch(repo, false);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(exitCodeForResult(result)).toBe(1);
    expect(result.error.message).toBe(
      `cannot write '${runs}${TASK_ID}.jsonl': it lies in '${location}', which is off-limits to Memory documents and the run log. Nothing has been written; change dna.yaml paths.runs.`,
    );
    expect(launched).toBe(false);
    expect(execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf-8' })).toBe(head);
    assertPersistenceUnchanged(repo, unchanged);
  }, 60000);
});
