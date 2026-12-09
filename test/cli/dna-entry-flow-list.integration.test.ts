/**
 * task-382 AC 5 (`bug-544`) end to end through the REAL compiled `dist/cli.js`, in a REAL `wingfoil init --template
 * Scrum` throwaway project (as `test/cli/config-version-raise.integration.test.ts` does): an entry field holding a flow
 * list keeps the bracket spacing of the line it replaces.
 *
 * The rule (task-382 `### design`, AC 5): an entry field written as a flow list keeps the line's spacing — spaced when
 * the old value matches `/\[\s/`, so `[]` gives the unspaced form and `[ ]` the spaced one — exactly as
 * `dna update <entry>.<field> --value` already does. A field with no line to replace is written in `js-yaml`'s form
 * (`test/cli/dna-force.integration.test.ts` pins that, unchanged).
 *
 * The four flow lists are a committed hand fixture (the CLI cannot write their shapes). One `it` drives all four and
 * compares them in one assertion, so a failure prints every line: red-first, the two spaced lines lose their spacing
 * today (measured: `[ developer, reviewer ]` → `[developer, reviewer, qa]`). Deterministic (REQ-SYS-07).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

const DNA = '.wingfoil/dna.yaml';

/** The four agents, in order: the `executes_as` line each one starts with, and the line the update must leave. */
const CASES: ReadonlyArray<{ name: string; before: string; after: string }> = [
  { name: 'agent-spaced', before: '      executes_as: [ developer, reviewer ]', after: '      executes_as: [ developer, reviewer, qa ]' },
  { name: 'agent-tight', before: '      executes_as: [developer]', after: '      executes_as: [developer, reviewer, qa]' },
  { name: 'agent-empty', before: '      executes_as: []', after: '      executes_as: [developer, reviewer, qa]' },
  { name: 'agent-empty-spaced', before: '      executes_as: [ ]', after: '      executes_as: [ developer, reviewer, qa ]' },
];

/** The newest commit's changed lines of `path`, `version:` lines apart (`--unified=0`, headers dropped). */
function changesOf(repo: string, path: string): { removed: string[]; added: string[]; versionChanged: boolean } {
  const lines = git(repo, ['diff', '--unified=0', '--no-color', 'HEAD~1', 'HEAD', '--', path]).split('\n');
  const removed = lines.filter((line) => line.startsWith('-') && !line.startsWith('---')).map((line) => line.slice(1));
  const added = lines.filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1));
  const isVersion = (line: string): boolean => /^version:/.test(line);
  return {
    removed: removed.filter((line) => !isVersion(line)),
    added: added.filter((line) => !isVersion(line)),
    versionChanged: removed.some(isVersion) && added.some(isVersion),
  };
}

describe('task-382 AC 5 — an entry field holding a flow list keeps the bracket spacing of its line (bug-544)', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    const init = runCliEntry(repo, ['init', '--template', 'Scrum']);
    expect({ status: init.status, stderr: init.status === 0 ? '' : init.stderr }).toEqual({ status: 0, stderr: '' });

    const text = readFileSync(join(repo, DNA), 'utf-8');
    const agents = ['  agents:', ...CASES.flatMap(({ name, before }) => [`    - name: ${name}`, before])].join('\n');
    const edited = text.replace(/^ {2}agents: \[\]$/m, agents);
    if (edited === text) throw new Error('fixture bug: the scaffold no longer says `  agents: []`');
    writeFileSync(join(repo, DNA), edited, 'utf-8');
    git(repo, ['add', DNA]);
    git(repo, ['commit', '--quiet', '-m', 'fixture: four agents with hand-written flow lists']);
  });

  afterEach(() => removeTempDir(repo));

  it('red-first: dna update --entry-executes_as keeps each line\'s spacing — [ a, b ] and [ ] spaced, [a] and [] tight — and changes nothing else but version:', () => {
    const stderrs: string[] = [];
    const outcomes = CASES.map(({ name }) => {
      const run = runCliEntry(repo, ['dna', 'update', `team.agents.${name}`, '--entry-executes_as', 'developer,reviewer,qa']);
      stderrs.push(run.stderr);
      return { name, status: run.status, ...changesOf(repo, DNA) };
    });

    expect(stderrs).toEqual(CASES.map(() => ''));
    expect(outcomes).toEqual(CASES.map(({ name, before, after }) => ({ name, status: 0, removed: [before], added: [after], versionChanged: true })));
  });
});
