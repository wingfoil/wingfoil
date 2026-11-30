/**
 * task-371 AC 3 (red-first; `dl-200` (a), `dl-215` Action 2; `spec-008` §1, §11 and §12's `directive show` row as
 * amended at the design gate, `324599e36`; `spec-006` §3's Directives table and §6's baseline table, `136b80383`; design
 * D4 (a)) — `directive show <name>`, in process.
 *
 * The REGISTERED `directive.directiveShow` operation (the singular `directive` module, `mutates: false`, one required
 * positional `name`, no flag and no option) prints the one file that applies for the id — the `directives list --full`
 * entry of that file (`path`, `frontmatter`, `roles`, `global`, `assignment`, `precedence`), then `body` (the file's text
 * after its frontmatter block), then `warnings` (the listing's warnings that name that id: its shadow warning, its
 * `scope`/`roles.yaml` disagreement; empty when none). An id no file defines is `NOT_FOUND`, `unknown directive:
 * <name>` (`directive remove`'s wording), exit 1.
 *
 * The fixture is the one a real run of the code build listed (`node <worktree>/dist/cli.js directives list --format
 * json` on a scratch copy of the same files): its entries' `path`, `frontmatter`, `roles`, `global` and `assignment`
 * and its three warnings are copied from that run; `precedence` (D2 (a)), `body` and the `warnings` subset are written
 * by hand from the amended `spec-008` §12, since `directive show` does not exist yet. `body` follows the file text
 * after its closing `---` line, as `splitFrontmatter` returns it (a runtime probe of the code build on
 * `test/cli/fixtures/wingfoil-root/.wingfoil/directives/custom/sample.md` returned `"\n# Directive — Sample\n"`).
 *
 * Expected red: `directiveShow` is an operation, not an export, so `tsc` is clean; at runtime no `directiveShow` is
 * registered on the `directive` module (the lookup returns `undefined`).
 */
import { buildCliCommands } from '../../src/cli/registrar';
import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreModule, CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

jest.setTimeout(60_000);

/** The registered operation, or `undefined` when it is not registered (today). */
function lookup(): CoreOperation | undefined {
  return CORE_MODULES.find((module) => module.name === 'directive')?.operations['directiveShow'];
}

async function show(root: string, name: string): Promise<CoreResult<unknown>> {
  const operation = lookup();
  // The red's first assertion: the operation is registered (today it is not, `Received: undefined`).
  expect(operation).toBeDefined();
  if (!operation) throw new Error('no `directiveShow` operation registered in the `directive` module');
  return (await operation.fn({ root, positional: name })) as CoreResult<unknown>;
}

async function shown(root: string, name: string): Promise<Record<string, unknown>> {
  const result = await show(root, name);
  if (!result.ok) throw new Error(`expected coreOk, got ${result.error.code}: ${result.error.message}`);
  return result.value as Record<string, unknown>;
}

const SAMPLE_CUSTOM = ['---', 'id: sample', 'name: "Sample"', 'type: directive', 'kind: custom', 'title: "Sample"', 'tags: [ custom ]', 'ref: []', '---', '', '# Directive — Sample', ''].join('\n');
const SAMPLE_BUILTIN = ['---', 'id: sample', 'name: "Sample built-in"', 'type: directive', 'kind: custom', 'title: "Sample built-in"', '---', '', '# Sample built-in', ''].join('\n');
const WIDE = ['---', 'id: wide', 'name: "Wide"', 'type: directive', 'kind: custom', 'title: "Wide"', 'scope: global', '---', '', '# Wide', '', 'Body line.', ''].join('\n');
const ROLES_YAML = 'version: 1.0\nassignments:\n  developer:\n    - sample\n    - ghost\nglobal: []\n';

const SHADOW_WARNING = "directive 'sample' defined in directives/built-in/sample.md, directives/custom/sample.md; using directives/custom/sample.md";
const SCOPE_WARNING = "directive 'wide' declares scope: global in directives/custom/wide.md, but roles.yaml 'global' does not list it; roles.yaml decides: not global";

const KEYS = ['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence', 'body', 'warnings'];

describe('task-371 AC 3 — directive.directiveShow is registered as a read on the singular directive module', () => {
  it('is registered on `directive`, not on the plural `directives`, and is `mutates: false`', () => {
    expect(lookup()?.mutates).toBe(false);
    expect(CORE_MODULES.find((module) => module.name === 'directives')?.operations['directiveShow']).toBeUndefined();
  });

  it('derives the CLI command `directive show` with one required positional, `name`, and no flag or option', () => {
    const commands = buildCliCommands(CORE_MODULES as CoreModule[], { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const command = commands.find((candidate) => candidate.noun === 'directive' && candidate.verb === 'show');
    expect({
      found: command !== undefined,
      mutates: command?.mutates,
      positional: command?.positional?.name,
      required: command?.positional?.required,
      flags: command?.flags ?? [],
      options: command?.options ?? [],
    }).toEqual({ found: true, mutates: false, positional: 'name', required: true, flags: [], options: [] });
  });
});

describe('task-371 AC 3 — directive show <name> prints the one file that applies for the id', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/custom/sample.md', SAMPLE_CUSTOM);
    writeFixtureFile(repo, '.wingfoil/directives/built-in/sample.md', SAMPLE_BUILTIN);
    writeFixtureFile(repo, '.wingfoil/directives/custom/wide.md', WIDE);
    writeFixtureFile(repo, '.wingfoil/roles.yaml', ROLES_YAML);
  });
  afterAll(() => removeTempDir(repo));

  it('a shadowed id: the custom/ file that applies, its whole entry, its body and its shadow warning, in that key order', async () => {
    const value = await shown(repo, 'sample');
    expect(value).toEqual({
      path: 'directives/custom/sample.md',
      frontmatter: { id: 'sample', name: 'Sample', type: 'directive', kind: 'custom', title: 'Sample', tags: ['custom'], ref: [] },
      roles: ['developer'],
      global: false,
      assignment: 'developer',
      precedence: 'applies',
      body: '\n# Directive — Sample\n',
      warnings: [SHADOW_WARNING],
    });
    expect(Object.keys(value)).toEqual(KEYS);
  });

  it('a unique id: its entry, its body, and only the warnings that name it (its scope disagreement, not another id\'s)', async () => {
    const value = await shown(repo, 'wide');
    expect(value).toEqual({
      path: 'directives/custom/wide.md',
      frontmatter: { id: 'wide', name: 'Wide', type: 'directive', kind: 'custom', title: 'Wide', scope: 'global' },
      roles: [],
      global: false,
      assignment: 'unassigned',
      precedence: 'applies',
      body: '\n# Wide\n\nBody line.\n',
      warnings: [SCOPE_WARNING],
    });
    expect(Object.keys(value)).toEqual(KEYS);
  });

  it('an id no file defines (even one roles.yaml binds) is NOT_FOUND, `unknown directive: <name>`, exit 1', async () => {
    const result = await show(repo, 'ghost');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect({ code: result.error.code, message: result.error.message }).toEqual({ code: 'NOT_FOUND', message: 'unknown directive: ghost' });
    expect(exitCodeForResult(result)).toBe(1);
  });
});

describe('task-371 AC 3 — an id with no warning carries an empty warnings list', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/custom/sample.md', SAMPLE_CUSTOM);
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments: {}\nglobal: []\n');
  });
  afterAll(() => removeTempDir(repo));

  it('`warnings` is `[]`, the record otherwise the listing\'s whole entry plus `body`', async () => {
    expect(await shown(repo, 'sample')).toEqual({
      path: 'directives/custom/sample.md',
      frontmatter: { id: 'sample', name: 'Sample', type: 'directive', kind: 'custom', title: 'Sample', tags: ['custom'], ref: [] },
      roles: [],
      global: false,
      assignment: 'unassigned',
      precedence: 'applies',
      body: '\n# Directive — Sample\n',
      warnings: [],
    });
  });
});
