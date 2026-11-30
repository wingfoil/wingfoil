/**
 * task-371 AC 4 (red-first, `bug-412`) — each `directives list` entry says whether its file applies or is shadowed, as
 * the field `precedence` of the JSON contract (`spec-008` §12's `--full` row as amended at task-371's design gate,
 * `324599e36`; design D2 (a)): `applies` for the file `selectDirectivesById` keeps for its `id` (`spec-012` §5 as
 * amended by `dl-037` A.1: a `custom/` file over any other, then the smallest path), `shadowed` for every other file of
 * that `id`, `applies` for an `id` no other file defines. The field sits after `assignment`, in the compact and the
 * whole entry alike; under `--role` it is unchanged; the shadow warning's text is unchanged.
 *
 * BDD: `P3.4-directives-list.feature`, "Edge - two files share an id: one applies, the other is shadowed" (task-371's
 * red), one test titled with the scenario's name.
 *
 * Driven through `buildDirectiveListing` (the core builder, which keeps returning the whole entry, design D13 G1) and
 * the registered `directives.directivesList` operation, as `test/core/directives-list.test.ts` drives them, with its
 * fixture shapes.
 *
 * Expected red: no entry carries `precedence` today, so every assertion on it fails on `undefined`.
 */
import { buildDirectiveListing, CORE_MODULES } from '../../src/core';
import { loadDirectives, loadRolesYaml } from '../../src/core/loaders';
import type { CoreResult } from '../../src/core/types';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

interface Entry {
  readonly [key: string]: unknown;
}
interface Listing {
  readonly entries: readonly Entry[];
  readonly warnings: readonly string[];
}

function directiveDoc(id: string, name: string): string {
  return [`---`, `id: ${id}`, `name: "${name}"`, `type: directive`, `kind: custom`, `title: "${name}"`, `---`, ``, `# ${name}`, ``].join('\n');
}

const ROLES_YAML = `version: 1.0
assignments:
  developer:
    - testing
global:
  - security-secrets
`;

const SHADOW_WARNING =
  "directive 'testing' defined in directives/built-in/testing.md, directives/custom/testing.md; using directives/custom/testing.md";

async function listing(root: string, input: Record<string, unknown> = {}): Promise<Listing> {
  const operation = CORE_MODULES.find((module) => module.name === 'directives')?.operations['directivesList'];
  if (operation === undefined) throw new Error('directives.directivesList is not registered in CORE_MODULES');
  const result = (await operation.fn({ root, ...input })) as CoreResult<Listing>;
  if (!result.ok) throw new Error(`directives list refused: ${result.error.code}: ${result.error.message}`);
  return result.value;
}

describe('task-371 AC 4 — a built-in and a custom file share an id (bug-412)', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/built-in/testing.md', directiveDoc('testing', 'Testing (built-in)'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/testing.md', directiveDoc('testing', 'Testing (custom)'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/security-secrets.md', directiveDoc('security-secrets', 'Security & secrets'));
    writeFixtureFile(repo, '.wingfoil/roles.yaml', ROLES_YAML);
  });
  afterAll(() => removeTempDir(repo));

  it('Edge - two files share an id: one applies, the other is shadowed', async () => {
    const whole = await listing(repo, { full: true });
    expect(whole.entries.map((entry) => [entry['path'], entry['precedence']])).toEqual([
      ['directives/built-in/testing.md', 'shadowed'],
      ['directives/custom/security-secrets.md', 'applies'],
      ['directives/custom/testing.md', 'applies'],
    ]);
    expect(whole.warnings).toContain(SHADOW_WARNING);
  });

  it('buildDirectiveListing: the custom entry applies, the built-in one is shadowed, a unique id applies', () => {
    const built = buildDirectiveListing(loadDirectives(repo), loadRolesYaml(repo));
    expect(built.entries.map((entry) => [entry.path, (entry as unknown as Entry)['precedence']])).toEqual([
      ['directives/built-in/testing.md', 'shadowed'],
      ['directives/custom/security-secrets.md', 'applies'],
      ['directives/custom/testing.md', 'applies'],
    ]);
  });

  it('the field follows assignment in the whole entry', async () => {
    const whole = await listing(repo, { full: true });
    expect(whole.entries.map((entry) => Object.keys(entry))).toEqual([
      ['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence'],
      ['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence'],
      ['path', 'frontmatter', 'roles', 'global', 'assignment', 'precedence'],
    ]);
  });

  it('the compact default carries it too, the two entries of one id told apart by title and precedence', async () => {
    const compact = await listing(repo);
    expect(compact.entries).toEqual([
      { id: 'testing', title: 'Testing (built-in)', assignment: 'developer', precedence: 'shadowed' },
      { id: 'security-secrets', title: 'Security & secrets', assignment: 'global (all roles)', precedence: 'applies' },
      { id: 'testing', title: 'Testing (custom)', assignment: 'developer', precedence: 'applies' },
    ]);
  });

  it('under --role the field is unchanged, and so is the shadow warning', async () => {
    const filtered = await listing(repo, { options: { role: 'developer' }, full: true });
    expect(filtered.entries.map((entry) => [entry['path'], entry['precedence']])).toEqual([
      ['directives/built-in/testing.md', 'shadowed'],
      ['directives/custom/security-secrets.md', 'applies'],
      ['directives/custom/testing.md', 'applies'],
    ]);
    expect(filtered.warnings).toContain(SHADOW_WARNING);
  });
});

describe('task-371 AC 4 — two custom files share an id: the smaller path applies (dl-037 A.1)', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/custom/z/testing.md', directiveDoc('testing', 'Z'));
    writeFixtureFile(repo, '.wingfoil/directives/custom/a/testing.md', directiveDoc('testing', 'A'));
    writeFixtureFile(repo, '.wingfoil/roles.yaml', ROLES_YAML);
  });
  afterAll(() => removeTempDir(repo));

  it('directives/custom/a/testing.md applies, directives/custom/z/testing.md is shadowed', async () => {
    const whole = await listing(repo, { full: true });
    expect(whole.entries.map((entry) => [entry['path'], entry['precedence']])).toEqual([
      ['directives/custom/a/testing.md', 'applies'],
      ['directives/custom/z/testing.md', 'shadowed'],
    ]);
  });
});
