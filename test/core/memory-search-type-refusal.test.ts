/**
 * task-371 AC 5 (red-first; `bug-451`; `spec-008` §12's `memory search --type` row as amended at the design gate,
 * `324599e36`, and §10's `invalid flag value:` form; design D5) — `memory search --type` refuses a type the working
 * tree's `memory.yaml` does not declare, the empty value included: a usage error decided after `memory.yaml` is read and
 * before any document is, exit 2,
 * `invalid flag value: --type '<type>' is not a type memory.yaml declares (declared: <types>)`, `<types>` the declared
 * names in `memory.yaml`'s order joined by `, `. A declared type is unchanged.
 *
 * In process the registered `memory.memorySearch` operation rejects with a `UsageError` carrying that message
 * (`exitCodeForThrow` → 2, D5); on the CLI, stdout is empty and stderr holds the one `error:` line (one
 * `{"error": …}` line under `--format json`) and none of the `W_MEMORY_UNREADABLE` warnings the fixture's unreadable
 * files raise on a search that reads them — the evidence that no document was read.
 *
 * The fixture's `memory.yaml` declares `release-line`, `release`, `task`, `adr`, `bug`, in that order (the same five as
 * `memory-search-type-warnings.test.ts`), plus one unreadable `bug` file. The messages are written by hand from D5 and
 * the amended row, since the refusal does not exist yet.
 *
 * Expected red: today an undeclared type is a filter that matches nothing — the op resolves `coreOk` (jest: the
 * `rejects` expectation receives a resolved promise) and the CLI exits 0 with `no documents matched the query`
 * (jest: `Expected: 2`, `Received: 0`).
 */
import { CORE_MODULES } from '../../src/core';
import { exitCodeForThrow } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import { UsageError } from '../../src/core/usage-error';
import { runCliEntry } from '../cli/helpers/spawn-cli';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

jest.setTimeout(120_000);

const MEMORY_YAML = `
version: 1
types:
  release-line:
    path: "docs/04_memory/planning/{id}.md"
  release:
    path: "docs/04_memory/planning/rl-{release-line}/{id}.md"
  task:
    path: "docs/04_memory/{release}/{id}.md"
  adr:
    path: "docs/04_memory/design/adrs/{id}.md"
  bug:
    path: "docs/04_memory/bugs/{id}.md"
`;

const DECLARED = 'release-line, release, task, adr, bug';
const refusal = (type: string): string => `invalid flag value: --type '${type}' is not a type memory.yaml declares (declared: ${DECLARED})`;

function op(name: string): CoreFn<unknown, unknown> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${name}" is not registered`);
  return operation.fn;
}

let root: string;

beforeAll(() => {
  root = makeTempGitRepo();
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, 'docs/04_memory/bugs/bug-001-valid.md', ['---', 'id: bug-001-valid', 'type: bug', 'title: "bug-001-valid"', 'status: open', '---', '', 'Body.', ''].join('\n'));
  writeFixtureFile(root, 'docs/04_memory/bugs/bug-002-broken.md', ['---', 'id: bug-002-broken', 'type: bug', 'title: [unclosed', '---', '', 'Broken.', ''].join('\n'));
  commitAll(root, 'seed task-371 memory search --type refusal fixture');
});
afterAll(() => removeTempDir(root));

describe('task-371 AC 5 — memorySearch refuses an undeclared --type with a UsageError (bug-451)', () => {
  it.each([['nosuch'], ['']])("--type '%s': rejects with UsageError, the declared types named in memory.yaml's order, exit 2", async (type) => {
    let thrown: unknown;
    const settled = await op('memorySearch')({ root, options: { type } }).then(
      () => 'resolved',
      (error: unknown) => {
        thrown = error;
        return 'rejected';
      },
    );
    expect(settled).toBe('rejected');
    expect(thrown).toBeInstanceOf(UsageError);
    expect((thrown as Error).message).toBe(refusal(type));
    expect(exitCodeForThrow(thrown).exitCode).toBe(2);
  });

  it('(characterization) a declared type is unchanged: --type bug resolves with the bug match', async () => {
    const result = (await op('memorySearch')({ root, options: { type: 'bug' } })) as { ok: boolean; value?: { matches: { id: string }[] } };
    expect(result.ok).toBe(true);
    expect(result.value?.matches.map((match) => match.id)).toEqual(['bug-001-valid']);
  });
});

describe('task-371 AC 5 — wingfoil memory search --type on the CLI (bug-451)', () => {
  it.each([['nosuch'], ['']])("--type '%s': exit 2, stdout empty, one error line on stderr, no document read", (type) => {
    const run = runCliEntry(root, ['memory', 'search', '--type', type]);
    expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({ status: 2, stdout: '', stderr: `error: ${refusal(type)}\n` });
  });

  it("--type nosuch --format json: exit 2, stdout empty, one {\"error\": …} line on stderr", () => {
    const run = runCliEntry(root, ['memory', 'search', '--type', 'nosuch', '--format', 'json']);
    expect({ status: run.status, stdout: run.stdout, stderr: run.stderr }).toEqual({ status: 2, stdout: '', stderr: `${JSON.stringify({ error: refusal('nosuch') })}\n` });
  });

  it('(characterization) a declared type is unchanged: --type bug exits 0 with its match', () => {
    const run = runCliEntry(root, ['memory', 'search', '--type', 'bug', '--format', 'json']);
    expect(run.status).toBe(0);
    expect((JSON.parse(run.stdout) as { matches: { id: string }[] }).matches.map((match) => match.id)).toEqual(['bug-001-valid']);
  });
});
