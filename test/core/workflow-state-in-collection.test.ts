/**
 * task-390 AC 5 (`bug-347`; `spec-003` "Diagnostics" `E_PHASE_STATE_IN_COLLECTION`, `spec-017` §4.6 *Limit*; design
 * ruling D5 (a)) — a release-bound sub-workflow included, directly or through plain includes, inside an
 * `iterate_over: element:<field>` iteration is refused by the loader when one of its phases declares `state`
 * evidence (an action that moves its bound element), because inside the iteration the innermost frame is the
 * collection entry and the state evidence has no element to read.
 *
 * - red-first: the refusal, with the code, severity (error), the file and path of the offending phase, and the
 *   message of the design (item 5); the sub reached through one more plain include is refused too.
 * - red-first: the refusal makes the load throw (every workflow command exits 1).
 * - characterization: the same sub with no state-moving action loads; a state-moving sub included outside an
 *   `element:` iteration loads.
 *
 * Black-box: `loadWorkflowRegistryAtRev` through the `src/core` barrel, as `workflow-core-checks.test.ts` does.
 */
import { loadWorkflowRegistryAtRev } from '../../src/core';
import { ValidationError } from '../../src/validation';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

interface Diag {
  code: string;
  severity: string;
  file: string;
  path: string;
  message: string;
}

const CODE = 'E_PHASE_STATE_IN_COLLECTION';

const MEMORY_YAML = `version: 1.0
types:
  release:
    path: "docs/releases/{id}.md"
    states:
      sequence: [ draft, planning, in-development, released ]
      gates:
        planning: { reject: draft }
`;

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Roberto
      email: roberto@example.invalid
      roles: [ approver ]
  roles:
    - name: developer
    - name: approver
paths:
  sources: [ src/ ]
`;

const MAIN = 'workflows/custom/cycle.yaml';
const WAVE = 'workflows/custom/wave.yaml';
const RELEASE_SUB = 'workflows/custom/release-sub.yaml';
const MIDDLE = 'workflows/custom/middle.yaml';

const cycle = (iterate: string): string =>
  `name: cycle\nkind: main\nelement: release\nphases:\n  - name: implementation\n    include: wave\n${iterate}`;

const waveIncluding = (target: string): string => `name: wave\nkind: sub\nelement: release\nphases:\n  - name: ship\n    include: ${target}\n`;

const releaseSub = (actions: string): string => `name: release-sub\nkind: sub\nelement: release\nphases:\n  - name: mark\n${actions}`;

const MOVES = "    actions:\n      - 'release.set_state(released)'\n";
// an action that moves nothing: it declares no state evidence on the bound element
const READS = '    actions:\n      - agent.execute\n';
const moving = (action: string): string => `    actions:\n      - '${action}'\n`;

function writeProject(root: string, files: Record<string, string>): void {
  const include = Object.keys(files)
    .map((file) => `  - ${file}\n`)
    .join('');
  writeFixtureFile(root, '.wingfoil/workflows.yaml', `version: 1.0\ninclude:\n${include}`);
  for (const [file, body] of Object.entries(files)) writeFixtureFile(root, `.wingfoil/${file}`, body);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  commitAll(root, 'fixture');
}

function diagnostics(root: string): Diag[] {
  try {
    return [...(loadWorkflowRegistryAtRev(root, 'HEAD').diagnostics as Diag[])];
  } catch (err) {
    expect(err).toBeInstanceOf(ValidationError);
    return [...(err as { diagnostics: Diag[] }).diagnostics];
  }
}

const found = (root: string): Diag[] => diagnostics(root).filter((d) => d.code === CODE);

const ITERATE_WAVES = '    iterate_over: element:waves\n';

describe('task-390 AC 5 (bug-347; D5 (a)) — a state-moving release-bound sub inside an element: iteration is refused', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  it('red-first: the sub included by the iterated workflow is refused, naming its phase, its file and the iteration', () => {
    writeProject(repo, { [MAIN]: cycle(ITERATE_WAVES), [WAVE]: waveIncluding('release-sub'), [RELEASE_SUB]: releaseSub(MOVES) });
    const diags = found(repo);
    expect(diags).toHaveLength(1);
    expect(diags[0]).toMatchObject({ code: CODE, severity: 'error' });
    expect(diags[0]!.file).toContain('release-sub.yaml');
    expect(diags[0]!.message).toContain("phase 'release-sub.mark' moves its bound release");
    expect(diags[0]!.message).toContain("it runs inside the iteration over '");
    expect(diags[0]!.message).toContain("of 'cycle.implementation'");
    expect(diags[0]!.message).toContain('its state evidence could never be satisfied');
  });

  it('red-first: a sub reached through one more plain include is refused too', () => {
    writeProject(repo, {
      [MAIN]: cycle(ITERATE_WAVES),
      [WAVE]: waveIncluding('middle'),
      [MIDDLE]: 'name: middle\nkind: sub\nelement: release\nphases:\n  - name: deeper\n    include: release-sub\n',
      [RELEASE_SUB]: releaseSub(MOVES),
    });
    expect(found(repo).map((d) => d.code)).toEqual([CODE]);
  });

  // the loader and the deduction share one rule (`declaresState`): element.set_state, memory.submit and memory.approve
  // on the bound element give state evidence too, so a release-bound sub declaring them is refused (spec-017 §4.2, §4.3, §4.6)
  it.each(['element.set_state(released)', 'memory.submit', 'memory.approve'])(
    'red-first: a sub whose phase declares %s is refused too, at the path of that phase',
    (action) => {
      writeProject(repo, { [MAIN]: cycle(ITERATE_WAVES), [WAVE]: waveIncluding('release-sub'), [RELEASE_SUB]: releaseSub(moving(action)) });
      const diags = found(repo);
      expect(diags).toHaveLength(1);
      expect(diags[0]!.file).toContain('release-sub.yaml');
      expect(diags[0]!.path).toMatch(/^phases\[0\]/);
    },
  );

  it('red-first: the refusal is an error, so the load throws', () => {
    writeProject(repo, { [MAIN]: cycle(ITERATE_WAVES), [WAVE]: waveIncluding('release-sub'), [RELEASE_SUB]: releaseSub(MOVES) });
    expect(() => loadWorkflowRegistryAtRev(repo, 'HEAD')).toThrow(ValidationError);
  });

  it('characterization: the same sub with no state-moving action loads without the refusal', () => {
    writeProject(repo, { [MAIN]: cycle(ITERATE_WAVES), [WAVE]: waveIncluding('release-sub'), [RELEASE_SUB]: releaseSub(READS) });
    expect(found(repo)).toEqual([]);
  });

  it('characterization: a state-moving sub included outside an element: iteration loads without the refusal', () => {
    writeProject(repo, { [MAIN]: cycle(''), [WAVE]: waveIncluding('release-sub'), [RELEASE_SUB]: releaseSub(MOVES) });
    expect(found(repo)).toEqual([]);
  });
});
