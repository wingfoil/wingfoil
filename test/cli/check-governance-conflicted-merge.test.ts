/**
 * task-377 AC 9 (red-first; `bug-540`; `spec-020` §6.1 step 4 and T-48, as amended at the design gate, D5 (a)) —
 * `scripts/check-governance.cjs`'s `co-author-identity` reads a merge's final paragraph as git's trailer reader does:
 * the lines starting `#`, git's comment character, are dropped first, so the `# Conflicts:` block that
 * `git commit --no-edit --cleanup=whitespace` keeps after a conflicted merge's trailers does not hide them. A non-merge
 * commit is read as today: a `#` line there is the author's text (`bug-236`).
 *
 * Fixture: `bug-540`'s Steps to Reproduce — a merge that conflicts, resolved, then committed with
 * `git commit --no-edit --cleanup=whitespace --trailer "Co-Authored-By: <value>"` — in a throwaway repository whose
 * `dna.yaml` lists the `team.agents` entry `Claude <noreply@anthropic.com>`, with the check's marker committed before
 * the merges so their findings are gated (the style of `check-governance-co-author-identity.test.ts`). The message
 * shape was reproduced with git 2.43.0 in a scratch repository (`git log -1 --format=%B` ends `# Conflicts:` /
 * `#<TAB>f`; `git log -1 --format='%(trailers:key=Co-Authored-By,valueonly)'` prints the co-author), and the same
 * scratch run of `node scripts/check-governance.cjs --root <scratch> --json` reported no finding on that merge, while a
 * `--no-ff` merge carrying the same trailer as its final paragraph gave the message below (the red notes name the runs).
 *
 * Expected red: today the conflicted merge's final paragraph is the `#` block, so the unknown co-author gives no
 * finding (an empty list where one is expected). The team entry and the non-merge case pass on first run.
 */
import { execFileSync, spawnSync } from 'node:child_process';

import { checkGovernance } from '../../scripts/check-governance.cjs';
import type { GovernanceReport } from '../../scripts/check-governance.cjs';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const MARKER = 'governance-check:co-author-identity';
const CHECK = 'co-author-identity';
const DEVELOPER = { name: 'Dev Eloper', email: 'developer@example.invalid' };

const MEMORY_YAML = `version: 1
types:
  task:
    path: "docs/memory/task/{id}.md"
    states:
      sequence: [draft, pending, backlog, in-progress, done]
`;

const DNA = `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: ${DEVELOPER.name}
      email: ${DEVELOPER.email}
      roles: [ developer ]
  agents:
    - name: Claude
      email: noreply@anthropic.com
      executes_as: [ developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

/** `co-author-identity`'s message 1 (`task-352`), for `<name> <<email>>`. */
const unknownCoAuthor = (value: string): string =>
  `the co-author ${value} is neither a team.agents nor a team.members entry of the .wingfoil/dna.yaml committed before this commit (name and email both; git-conventions §7, bug-475)`;

const roots: string[] = [];
afterAll(() => roots.forEach(removeTempDir));

const env = (): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_AUTHOR_NAME: DEVELOPER.name,
  GIT_AUTHOR_EMAIL: DEVELOPER.email,
  GIT_COMMITTER_NAME: DEVELOPER.name,
  GIT_COMMITTER_EMAIL: DEVELOPER.email,
});

function commit(root: string, message: string, files: Readonly<Record<string, string>> = {}): string {
  for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
  git(root, ['add', '-A']);
  execFileSync('git', ['commit', '--quiet', '--allow-empty', '--cleanup=whitespace', '-m', message], { cwd: root, encoding: 'utf-8', env: env() });
  return git(root, ['rev-parse', 'HEAD']).trim();
}

/** The configured fixture, the check's marker committed, then `bug-540`'s conflicted merge co-authored by `coAuthor`. */
function conflictedMerge(coAuthor: string): { root: string; merge: string } {
  const root = makeTempGitRepo();
  roots.push(root);
  commit(root, 'chore: configure wingfoil', { '.wingfoil/memory.yaml': MEMORY_YAML, '.wingfoil/dna.yaml': DNA, f: 'base\n' });
  commit(root, 'chore: add the rule', { 'scripts/check-governance.cjs': `// placeholder\n// ${MARKER}\n` });
  git(root, ['checkout', '--quiet', '-b', 'side']);
  commit(root, 'docs: side', { f: 'side\n' });
  git(root, ['checkout', '--quiet', 'main']);
  commit(root, 'docs: main', { f: 'main\n' });
  const merging = spawnSync('git', ['merge', '--quiet', 'side'], { cwd: root, encoding: 'utf-8', env: env() });
  if (merging.status === 0) throw new Error('fixture bug: the merge did not conflict');
  writeFixtureFile(root, 'f', 'resolved\n');
  git(root, ['add', 'f']);
  execFileSync('git', ['commit', '--quiet', '--no-edit', '--cleanup=whitespace', '--trailer', `Co-Authored-By: ${coAuthor}`], { cwd: root, encoding: 'utf-8', env: env() });
  return { root, merge: git(root, ['rev-parse', 'HEAD']).trim() };
}

function coAuthorFindings(report: GovernanceReport, sha: string): { rule: string; message: string; gated: boolean }[] {
  return report.findings
    .filter((finding) => finding.sha === sha && (finding.check as string | undefined) === CHECK)
    .map((finding) => ({ rule: finding.rule, message: finding.message, gated: finding.gated }));
}

describe("task-377 AC 9 — co-author-identity reads a conflicted merge's trailers as git does (bug-540, spec-020 §6.1 step 4, T-48)", () => {
  it("the fixture is bug-540's shape: the merge's final paragraph is git's # Conflicts: block, and git's trailer reader still finds the co-author", () => {
    const { root, merge } = conflictedMerge('Claude Opus 5.5 <noreply@anthropic.com>');
    expect(git(root, ['rev-list', '--parents', '-n', '1', merge]).trim().split(' ')).toHaveLength(3);
    const paragraphs = git(root, ['log', '-1', '--format=%B', merge]).trimEnd().split('\n\n');
    expect(paragraphs[paragraphs.length - 2]).toBe('Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>');
    expect(paragraphs[paragraphs.length - 1]).toBe('# Conflicts:\n#\tf');
    expect(git(root, ['log', '-1', '--format=%(trailers:key=Co-Authored-By,valueonly)', merge]).trim()).toBe('Claude Opus 5.5 <noreply@anthropic.com>');
  });

  it('T-48 — the co-author above the # block names no team entry: one gated co-author-identity finding, message 1', () => {
    const { root, merge } = conflictedMerge('Claude Opus 5.5 <noreply@anthropic.com>');
    expect(coAuthorFindings(checkGovernance(root), merge)).toEqual([{ rule: 'body', message: unknownCoAuthor('Claude Opus 5.5 <noreply@anthropic.com>'), gated: true }]);
  });

  it('T-48 — the co-author above the # block is the team.agents entry: no finding (passes before green)', () => {
    const { root, merge } = conflictedMerge('Claude <noreply@anthropic.com>');
    expect(coAuthorFindings(checkGovernance(root), merge)).toEqual([]);
  });

  it('a non-merge commit whose final paragraph is a # block, its co-author above it, is read as today: its # lines kept, no finding (characterization)', () => {
    const { root } = conflictedMerge('Claude <noreply@anthropic.com>');
    const plain = commit(root, 'docs: a comment paragraph last\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n\n# Conflicts:\n#\tf', { g: 'g\n' });
    expect(git(root, ['log', '-1', '--format=%B', plain]).trimEnd().split('\n\n').pop()).toBe('# Conflicts:\n#\tf');
    expect(coAuthorFindings(checkGovernance(root), plain)).toEqual([]);
  });
});
