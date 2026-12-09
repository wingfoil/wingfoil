/**
 * task-382 AC 6 — the DNA Resource addresses the paths `dna show` reads (`bug-111`; approver ruling D5 of 2026-12-09,
 * `spec-004` §2.1–§2.2): `wingfoil://dna/{section}` keeps its template, and its variable is percent-decoded as
 * `task-364`'s templates decode a variable, then read as `dna show` reads a path. A miss or a path that does not parse
 * is `resource not found: dna/<decoded path>`; a variable that is not valid percent-encoding is
 * `invalid argument: section must be percent-encoded`.
 *
 * Fixture: task-382 AC 1's scratch project — `wingfoil init --template Scrum`, `Node.js` added as a runtime, its
 * version set to `22.14+` (through the REAL compiled `dist/cli.js`) — read through `connectReadOnlyClient`. Each served
 * text is compared with `dna show <path> --format json`'s stdout, so the two channels agree by construction of the test,
 * not by a value computed with the code under test.
 *
 * Red-first: today a dotted variable is "resource not found" (measured in task-382 `### design`). `tech_stack` is left
 * out: D2 keeps it a first-segment alias of the `dna show` command alone. Deterministic (REQ-SYS-07).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';

import { runCliEntry, type SpawnedRun } from '../cli/helpers/spawn-cli';
import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';

import { connectReadOnlyClient } from './helpers/channel-enumeration';

const NODE_VERSION = 'stacks.technologies."Node.js".version';

/** AC 1's success paths (`tech_stack` aside, see above). */
const PATHS = [NODE_VERSION, 'stacks.technologies."Node.js"', 'stacks.technologies', 'project.methodology', 'team.roles', 'team'] as const;

function ok(cwd: string, ...args: readonly string[]): SpawnedRun {
  const run = runCliEntry(cwd, args);
  expect({ args, status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ args, status: 0, stderr: '' });
  return run;
}

/** The served text of `uri`, parsed, or the read's error message. */
async function readJson(client: Client, uri: string): Promise<{ uri: string; value?: unknown; error?: string }> {
  try {
    const result = await client.readResource({ uri });
    const content = result.contents[0]!;
    return { uri, value: 'text' in content ? (JSON.parse(content.text) as unknown) : undefined };
  } catch (error) {
    return { uri, error: error instanceof Error ? error.message : String(error) };
  }
}

describe('task-382 AC 6 — wingfoil://dna/{section} reads the dotted paths dna show reads (D5)', () => {
  let root: string;
  let client: Client;

  beforeAll(async () => {
    root = makeTempGitRepo();
    ok(root, 'init', '--template', 'Scrum');
    ok(root, 'dna', 'add', 'stacks.technologies', '--value', 'Node.js', '--entry-category', 'runtime');
    ok(root, 'dna', 'update', NODE_VERSION, '--value', '22.14+');
    ({ client } = await connectReadOnlyClient(root));
  });

  afterAll(() => removeTempDir(root));

  it('red-first: the percent-encoded quoted path serves the scalar 22.14+', async () => {
    const uri = 'wingfoil://dna/stacks.technologies.%22Node.js%22.version';
    expect(await readJson(client, uri)).toEqual({ uri, value: '22.14+' });
  });

  it('red-first: every AC 1 success path serves what dna show --format json prints (team unchanged)', async () => {
    const served: unknown[] = [];
    const shown: unknown[] = [];
    for (const path of PATHS) {
      const uri = `wingfoil://dna/${encodeURIComponent(path)}`;
      served.push(await readJson(client, uri));
      const run = runCliEntry(root, ['dna', 'show', path, '--format', 'json']);
      shown.push(run.status === 0 ? { uri, value: JSON.parse(run.stdout) as unknown } : { uri, error: `dna show exit ${run.status}: ${run.stdout}${run.stderr}` });
    }
    expect(served).toEqual(shown);
  });

  it('red-first: refusals — a miss and a path that does not parse are "resource not found" with the decoded path; bad encoding is an invalid argument', async () => {
    const outcomes = [
      await readJson(client, 'wingfoil://dna/project.license'),
      await readJson(client, 'wingfoil://dna/stacks.%22technologies'),
      await readJson(client, 'wingfoil://dna/%E0%A4%A'),
    ];
    expect(outcomes).toEqual([
      { uri: 'wingfoil://dna/project.license', error: expect.stringContaining('resource not found: dna/project.license') },
      { uri: 'wingfoil://dna/stacks.%22technologies', error: expect.stringContaining('resource not found: dna/stacks."technologies') },
      { uri: 'wingfoil://dna/%E0%A4%A', error: expect.stringContaining('invalid argument: section must be percent-encoded') },
    ]);
  });
});
