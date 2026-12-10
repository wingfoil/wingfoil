/**
 * task-382 — the DNA Resource's refusal carries the CLI's message as `error.data.details` (`spec-004` §2.1, as amended by
 * task-382's design gate: "A path that reaches nothing, or does not parse, is "resource not found" (§2.2),
 * `resource not found: dna/<path>` with the decoded path, and the CLI's refusal message as its `error.data.details`
 * (§4.3 item 4)"). The developer's own test, added at the review fixes by the approver's ruling of 2026-12-10; not one of
 * red's files (`test/mcp/dna-resource-paths.test.ts` pins the "resource not found" message, this file its details).
 *
 * Both cases are characterizations: the behaviour shipped with green (`adcadb723`) and the review's hand read showed it.
 * The percent-encoding refusal (`invalid argument: section must be percent-encoded`) is not pinned here: §2.1 names no
 * details for it.
 *
 * Fixture: a `wingfoil init --template Scrum` scratch project through the REAL compiled `dist/cli.js`, read through
 * `connectReadOnlyClient`'s in-memory transport, as `test/mcp/dna-resource-paths.test.ts` does. No approver-gated verb
 * runs, so no agent marker needs scrubbing beyond what `test/global-setup.cjs` does through `test/agent-markers.cjs`.
 * Deterministic (REQ-SYS-07).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { runCliEntry } from '../cli/helpers/spawn-cli';
import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';

import { connectReadOnlyClient } from './helpers/channel-enumeration';

/** The read's refusal, as the client sees it: its message and its `error.data`. */
async function refusalOf(client: Client, uri: string): Promise<{ message: string; data: unknown }> {
  try {
    await client.readResource({ uri });
  } catch (error) {
    const { message, data } = error as { message: string; data?: unknown };
    return { message, data };
  }
  throw new Error(`expected ${uri} to be refused`);
}

describe('task-382 — wingfoil://dna/{section} refusals carry the CLI message as error.data.details (spec-004 §2.1)', () => {
  let root: string;
  let client: Client;

  beforeAll(async () => {
    root = makeTempGitRepo();
    const init = runCliEntry(root, ['init', '--template', 'Scrum']);
    expect({ status: init.status, stderr: init.status === 0 ? '' : init.stderr }).toEqual({ status: 0, stderr: '' });
    ({ client } = await connectReadOnlyClient(root));
  });

  afterAll(() => removeTempDir(root));

  it('characterization: a path that reaches nothing — tech_stack, the dna show alias the Resource does not take', async () => {
    expect(await refusalOf(client, 'wingfoil://dna/tech_stack')).toEqual({
      message: expect.stringContaining('resource not found: dna/tech_stack'),
      data: { details: [{ detail: "no DNA key named 'tech_stack'" }] },
    });
  });

  it('characterization: a path that does not parse — its details are the message dna show prints for that path', async () => {
    const path = 'stacks."technologies';
    const shown = runCliEntry(root, ['dna', 'show', path, '--format', 'json']);
    expect(shown.status).toBe(1);
    // `--format json` writes the refusal on stderr as `{"error": …}`, one JSON object per line (a warning line may precede it).
    const errorLine = shown.stderr.split('\n').find((line) => line.startsWith('{"error"'));
    expect(errorLine).toBeDefined();
    const cliMessage = (JSON.parse(errorLine!) as { error: string }).error;

    expect(await refusalOf(client, `wingfoil://dna/${encodeURIComponent(path)}`)).toEqual({
      message: expect.stringContaining(`resource not found: dna/${path}`),
      data: { details: [{ detail: cliMessage }] },
    });
  });
});
