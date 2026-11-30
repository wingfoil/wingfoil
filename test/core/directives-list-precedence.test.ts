/**
 * task-371 AC 4 (red-first; `bug-412`; `dl-042` (A); `spec-008` §12's `--full` row as amended at the design gate,
 * `324599e36`; design D2 (a)) — every `directives list` entry carries `precedence`, after `assignment`, in the compact
 * record and in the whole one: `applies` for the file context assembly keeps for its id (`spec-012` §5 as amended by
 * `dl-037` A.1: a `custom/` file over any other, then the smallest path), `shadowed` for every other file of that id; a
 * file whose id no other file defines `applies`. The field is the same under `--role`, and the shadow warning keeps its
 * text.
 *
 * BDD: `P3.4-directives-list.feature`, "Edge - two files share an id: one applies, the other is shadowed", one test
 * titled with the scenario's name, through the REAL compiled CLI.
 *
 * Driven through the REGISTERED `directives.directivesList` operation (`{ root, options, full? }`, the flag at the top
 * level of the params as the CLI builds it), through `buildDirectiveListing(loadDirectives(root), loadRolesYaml(root))`
 * (the builder that keeps returning the whole record, design D13 G1), and through the CLI.
 *
 * Expected red: no entry carries `precedence` today (jest: `undefined` where `applies` / `shadowed` is expected); the
 * compact default is today's whole record; the CLI refuses `--full` with `error: unknown option '--full'`, exit 2.
 */
import { buildDirectiveListing, CORE_MODULES } from '../../src/core';
import { loadDirectives, loadRolesYaml } from '../../src/core/loaders';
import type { CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { runCliEntry } from '../cli/helpers/spawn-cli';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

jest.setTimeout(120_000);

/** One entry as this suite reads it, declared structurally: the compact keys and the whole record's. */
interface Entry {
  readonly id?: string;
  readonly title?: string;
  readonly path?: string;
  readonly frontmatter?: { readonly id: string };
  readonly assignment: string;
  readonly precedence?: string;
}

interface Listing {
  readonly entries: readonly Entry[];
  readonly warnings: readonly string[];
}

function directivesList(): CoreOperation {
  const operation = CORE_MODULES.find((entry) => entry.name === 'directives')?.operations['directivesList'];
  if (!operation) throw new Error('no `directivesList` operation registered in the `directives` module');
  return operation;
}

async function listing(root: string, request: { readonly role?: string; readonly full?: true } = {}): Promise<Listing> {
  const options = request.role === undefined ? {} : { role: request.role };
  const result = (await directivesList().fn({ root, options, ...(request.full ? { full: true } : {}) })) as CoreResult<unknown>;
  if (!result.ok) throw new Error(`expected coreOk, got ${result.error.code}: ${result.error.message}`);
  return result.value as Listing;
}

function directiveDoc(id: string, title: string): string {
  return ['---', `id: ${id}`, `name: "${title}"`, 'type: directive', 'kind: custom', `title: "${title}"`, '---', '', `# ${title}`, ''].join('\n');
}

const ROLES_YAML = `version: 1.0
assignments:
  developer:
    - testing
    - dup
global:
  - security-secrets
`;

const SHADOW_WARNING =
  "directive 'testing' defined in directives/built-in/testing.md, directives/custom/testing.md; using directives/custom/testing.md";

/** A built-in and a custom `testing`, two `custom/` files of id `dup`, and two ids no other file defines. */
function seed(root: string): void {
  writeFixtureFile(root, '.wingfoil/directives/built-in/testing.md', directiveDoc('testing', 'Testing (built-in)'));
  writeFixtureFile(root, '.wingfoil/directives/custom/testing.md', directiveDoc('testing', 'Testing (custom)'));
  writeFixtureFile(root, '.wingfoil/directives/custom/dup-alpha.md', directiveDoc('dup', 'Dup (alpha)'));
  writeFixtureFile(root, '.wingfoil/directives/custom/dup-zeta.md', directiveDoc('dup', 'Dup (zeta)'));
  writeFixtureFile(root, '.wingfoil/directives/built-in/architecture.md', directiveDoc('architecture', 'Architecture'));
  writeFixtureFile(root, '.wingfoil/directives/custom/security-secrets.md', directiveDoc('security-secrets', 'Security & secrets'));
  writeFixtureFile(root, '.wingfoil/roles.yaml', ROLES_YAML);
}

/** The whole record's path, with its precedence: the value pairs this suite compares. */
const byPath = (entries: readonly Entry[]): (readonly [string | undefined, string | undefined])[] =>
  entries.map((entry) => [entry.path, entry.precedence] as const);

/** The four files, in the listing's order (the order `loadDirectives` returns, unchanged by this task). */
const EXPECTED_FULL: readonly (readonly [string, string])[] = [
  ['directives/built-in/architecture.md', 'applies'],
  ['directives/built-in/testing.md', 'shadowed'],
  ['directives/custom/dup-alpha.md', 'applies'],
  ['directives/custom/dup-zeta.md', 'shadowed'],
  ['directives/custom/security-secrets.md', 'applies'],
  ['directives/custom/testing.md', 'applies'],
];

describe('task-371 AC 4 — every directives list entry says whether it applies or is shadowed (bug-412)', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    seed(repo);
  });
  afterAll(() => removeTempDir(repo));

  it('full: a built-in and a custom file of one id — the custom one applies, the built-in one is shadowed; two custom files — the smaller path applies; a unique id applies', async () => {
    expect(byPath((await listing(repo, { full: true })).entries)).toEqual(EXPECTED_FULL);
  });

  it('full: `precedence` follows `assignment`, the last key of the whole entry', async () => {
    const entries = (await listing(repo, { full: true })).entries;
    expect(entries.map((entry) => Object.keys(entry))).toEqual(EXPECTED_FULL.map(() => ['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence']));
  });

  it('the compact default: the same precedence per entry, in the same order, beside the id and the title', async () => {
    const entries = (await listing(repo)).entries;
    expect(entries.map((entry) => [entry.id, entry.title, entry.precedence])).toEqual([
      ['architecture', 'Architecture', 'applies'],
      ['testing', 'Testing (built-in)', 'shadowed'],
      ['dup', 'Dup (alpha)', 'applies'],
      ['dup', 'Dup (zeta)', 'shadowed'],
      ['security-secrets', 'Security & secrets', 'applies'],
      ['testing', 'Testing (custom)', 'applies'],
    ]);
  });

  it('under --role the field is unchanged: it says which file is in force for the id, not whether the role is bound', async () => {
    const entries = (await listing(repo, { role: 'developer', full: true })).entries;
    expect(byPath(entries)).toEqual([
      ['directives/built-in/testing.md', 'shadowed'],
      ['directives/custom/dup-alpha.md', 'applies'],
      ['directives/custom/dup-zeta.md', 'shadowed'],
      ['directives/custom/security-secrets.md', 'applies'],
      ['directives/custom/testing.md', 'applies'],
    ]);
    const compact = (await listing(repo, { role: 'developer' })).entries;
    expect(compact.map((entry) => [entry.id, entry.precedence])).toEqual([
      ['testing', 'shadowed'],
      ['dup', 'applies'],
      ['dup', 'shadowed'],
      ['security-secrets', 'applies'],
      ['testing', 'applies'],
    ]);
  });

  it('the shadow warnings keep their text, with or without full', async () => {
    const dupWarning = "directive 'dup' defined in directives/custom/dup-alpha.md, directives/custom/dup-zeta.md; using directives/custom/dup-alpha.md";
    for (const request of [{}, { full: true }] as const) {
      const { warnings } = await listing(repo, request);
      expect(warnings).toEqual(expect.arrayContaining([SHADOW_WARNING, dupWarning]));
    }
  });

  it('buildDirectiveListing — the builder the operation and the Resources share — sets precedence on every entry', () => {
    const entries = buildDirectiveListing(loadDirectives(repo), loadRolesYaml(repo)).entries as unknown as readonly Entry[];
    expect(byPath(entries)).toEqual(EXPECTED_FULL);
  });
});

describe('task-371 — P3.4-directives-list.feature', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/built-in/testing.md', directiveDoc('testing', 'Testing (built-in)'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/testing.md', directiveDoc('testing', 'Testing (custom)'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/no-direct-db-access.md', directiveDoc('no-direct-db-access', 'No direct DB access'));
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer:\n    - testing\n    - no-direct-db-access\nglobal: []\n');
  });
  afterAll(() => removeTempDir(repo));

  it('Edge - two files share an id: one applies, the other is shadowed', () => {
    const full = runCliEntry(repo, ['directives', 'list', '--full', '--format', 'json']);
    expect([full.status, full.stderr]).toEqual([0, '']);
    const whole = JSON.parse(full.stdout) as Listing;
    expect(byPath(whole.entries)).toEqual([
      ['directives/built-in/testing.md', 'shadowed'],
      ['directives/custom/no-direct-db-access.md', 'applies'],
      ['directives/custom/testing.md', 'applies'],
    ]);
    expect(whole.warnings).toEqual([SHADOW_WARNING]);
    const compact = runCliEntry(repo, ['directives', 'list', '--format', 'json']);
    expect([compact.status, compact.stderr]).toEqual([0, '']);
    expect((JSON.parse(compact.stdout) as Listing).entries.map((entry) => entry.precedence)).toEqual(['shadowed', 'applies', 'applies']);
  });
});
