/**
 * task-429 AC 9 (`dl-248`; the approver's design-gate rulings of 2026-12-21, D4 and D5 (b)) — the signature check,
 * `scripts/check-signature.cjs`, the shared rule as the script runner's maintainers sent it, run on the commits from the
 * adoption date.
 *
 * The command-line contract this suite pins (red-first; the design fixes the rule, not the command line):
 * - `node scripts/check-signature.cjs --since <rev>`, run with the repository to check as the working directory. It
 *   checks every commit reachable from `HEAD` and not from `<rev>` (`git rev-list <rev>..HEAD`), so `<rev>` itself, the
 *   commit before the adoption, is not checked.
 * - It reads the addresses from that repository's `.wingfoil/dna.yaml`: the machine account is the `team.agents` entry
 *   `Claude Code`, the approver every `team.members` entry with the `approver` role. No address is written in the script:
 *   this suite's fixture declares addresses of its own, and the real machine account is not one of them.
 * - Every commit conforms, then it prints nothing and exits 0. Otherwise it prints, for each non-conforming commit, a
 *   line holding the commit's sha (its first 7 characters at least) and the reason, and exits 1. Without `--since` it
 *   exits 2 and prints nothing on stdout.
 *
 * The rule, one fixture commit per clause: the author is the approver or the machine account; no half pair (a
 * `Co-Authored-By:` without `AI-Model:`, or the reverse); the co-author is the `Claude Code` entry on the machine
 * account, by name and address; an approval commit (one with an `Approver:` line) carries no agent pair. A record of the
 * script runner without a pair, authored by the machine account, conforms. The reason's wording is not pinned beyond a
 * word naming the clause (`author`; `AI-Model`, `Co-Authored-By` or `pair`; `co-author`; `pair`, `Co-Authored-By`,
 * `AI-Model` or `agent` on an approval), matched on the line with the sha taken out. The non-conforming commits' subjects
 * hold none of those words, so a line that only repeats the subject does not pass.
 *
 * The fixture is a throwaway git repository in the temp directory: its `.wingfoil/dna.yaml` is this repository's, as
 * js-yaml reads it, with `team.members` and `team.agents` replaced by the fixture's. Every commit has a fixed author and
 * committer date, so the history is the same on every run. Each case first asserts the script exists, so before green it
 * fails on that assertion, not on node's missing-module error.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dump, load } from 'js-yaml';

import { spawnCapture, type SpawnedRun } from './helpers/spawn-cli';
import { fixtureGitEnv, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const ROOT = join(__dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'check-signature.cjs');

/** The fixture's identities: none of them is this repository's. */
const APPROVER = { name: 'Ada Approver', email: 'approver@fixture-mail.net' };
const DEVELOPER = { name: 'Dev Member', email: 'developer@fixture-mail.net' };
const STRANGER = { name: 'Eve Stranger', email: 'eve@fixture-mail.net' };
const MACHINE = { name: 'Claude Code', email: '1+fixture-machine@users.noreply.github.com' };

/** The real machine account's address (task-429 AC 8): a co-author on it is wrong in the fixture, whose dna.yaml names another. */
const REAL_MACHINE_EMAIL = '352896614+wingfoil-dev@users.noreply.github.com';

const PAIR = `Co-Authored-By: ${MACHINE.name} <${MACHINE.email}>\nAI-Model: claude-opus-5-5`;
const APPROVER_LINE = `Approver: ${APPROVER.name} <${APPROVER.email}> (approver)`;

/** The fixed date of the n-th fixture commit. */
function dateOf(n: number): string {
  return `2026-12-21T10:${String(n).padStart(2, '0')}:00+01:00`;
}

let commits = 0;

/** Commit an empty change with `message`, authored and committed by `who` at a fixed date; returns its full sha. */
function commit(repo: string, who: { name: string; email: string }, message: string): string {
  commits += 1;
  execFileSync('git', ['commit', '--quiet', '--allow-empty', '--cleanup=whitespace', '-F', '-'], {
    cwd: repo,
    input: message,
    encoding: 'utf-8',
    env: fixtureGitEnv({
      GIT_AUTHOR_NAME: who.name,
      GIT_AUTHOR_EMAIL: who.email,
      GIT_AUTHOR_DATE: dateOf(commits),
      GIT_COMMITTER_NAME: who.name,
      GIT_COMMITTER_EMAIL: who.email,
      GIT_COMMITTER_DATE: dateOf(commits),
    }),
  });
  return git(repo, ['rev-parse', 'HEAD']).trim();
}

/** This repository's dna.yaml with the fixture's team.members and team.agents. */
function fixtureDna(): string {
  const dna = load(readFileSync(join(ROOT, '.wingfoil', 'dna.yaml'), 'utf-8')) as { team: Record<string, unknown> };
  dna.team['members'] = [
    { ...APPROVER, roles: ['approver', 'developer'] },
    { ...DEVELOPER, roles: ['developer'] },
  ];
  dna.team['agents'] = [
    {
      ...MACHINE,
      executes_as: ['developer', 'reviewer', 'qa', 'architect', 'facilitator', 'coordinator', 'tester'],
      approval_authority: false,
      adapter: 'claude-code',
    },
  ];
  return dump(dna);
}

/** Run the check in `repo`. */
function check(repo: string, args: readonly string[]): SpawnedRun {
  expect(existsSync(SCRIPT)).toBe(true);
  return spawnCapture(process.execPath, [SCRIPT, ...args], { cwd: repo, env: fixtureGitEnv() });
}

let repo = '';
let base = '';
const good: Record<string, string> = {};
const bad: Record<string, { sha: string; reason: RegExp }> = {};
let cleanRun: SpawnedRun | undefined;
let fullRun: SpawnedRun | undefined;

beforeAll(() => {
  repo = makeTempGitRepo();
  writeFixtureFile(repo, '.wingfoil/dna.yaml', fixtureDna());
  git(repo, ['add', '-A']);
  // The commit before the adoption, by an identity the rule refuses: --since leaves it out.
  base = commit(repo, STRANGER, 'chore: the history before the adoption');

  good['a plain commit of the approver'] = commit(repo, APPROVER, 'docs: a change the approver wrote alone');
  good["an agent's hand commit, authored by the approver, with the pair"] = commit(repo, APPROVER, `feat: an agent's change\n\nThe body.\n\n${PAIR}`);
  good['a commit the script runner writes after a launch, authored by the machine account, with the pair'] = commit(
    repo,
    MACHINE,
    `wf(task): submit t-1\n\nWingFoil-Version: 0.3.2 (abc1234)\n${PAIR}`,
  );
  good["a record of the script runner without a pair, authored by the machine account"] = commit(
    repo,
    MACHINE,
    'wf(task): start t-1 [backlog → in-progress]\n\nWritten by the runner (directive runner).',
  );
  good['an approval commit of the approver, without a pair'] = commit(
    repo,
    APPROVER,
    `wf(task): approve t-1 [in-review → approved]\n\n${APPROVER_LINE}\nReason: The review passed.`,
  );

  // Every commit above conforms: the clean run.
  if (existsSync(SCRIPT)) cleanRun = spawnCapture(process.execPath, [SCRIPT, '--since', base], { cwd: repo, env: fixtureGitEnv() });

  bad['an author outside dna.yaml'] = { sha: commit(repo, STRANGER, 'fix: change 1'), reason: /author/i };
  bad['a member without the approver role as author'] = { sha: commit(repo, DEVELOPER, 'fix: change 2'), reason: /author/i };
  bad['a Co-Authored-By without AI-Model'] = {
    sha: commit(repo, APPROVER, `fix: change 3\n\nCo-Authored-By: ${MACHINE.name} <${MACHINE.email}>`),
    reason: /AI-Model|pair/i,
  };
  bad['an AI-Model without Co-Authored-By'] = {
    sha: commit(repo, APPROVER, 'fix: change 4\n\nAI-Model: claude-opus-5-5'),
    reason: /Co-Authored-By|pair/i,
  };
  bad['a co-author that is not a team.agents entry'] = {
    sha: commit(repo, APPROVER, 'fix: change 5\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nAI-Model: claude-opus-5-5'),
    reason: /co-author/i,
  };
  bad['the Claude Code name on another address'] = {
    sha: commit(repo, APPROVER, `fix: change 6\n\nCo-Authored-By: Claude Code <${REAL_MACHINE_EMAIL}>\nAI-Model: claude-opus-5-5`),
    reason: /co-author/i,
  };
  bad['an approval commit with the agent pair'] = {
    sha: commit(repo, APPROVER, `wf(task): approve t-2 [in-review → approved]\n\n${APPROVER_LINE}\nReason: Fine.\n\n${PAIR}`),
    reason: /pair|Co-Authored-By|AI-Model|agent/i,
  };

  if (existsSync(SCRIPT)) fullRun = spawnCapture(process.execPath, [SCRIPT, '--since', base], { cwd: repo, env: fixtureGitEnv() });
});

afterAll(() => {
  if (repo !== '') removeTempDir(repo);
});

/** The run's output lines that name the commit `sha` by its first 7 characters. */
function linesNaming(run: SpawnedRun, sha: string): string[] {
  return run.stdout.split('\n').filter((line) => line.includes(sha.slice(0, 7)));
}

describe('task-429 AC 9 — scripts/check-signature.cjs (D5 (b))', () => {
  it('red-first: the script exists', () => {
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it('red-first: on a history where every commit conforms, it prints nothing and exits 0', () => {
    expect(existsSync(SCRIPT)).toBe(true);
    expect(cleanRun).toEqual(expect.objectContaining({ status: 0, stdout: '' }));
  });

  it('red-first: on a history with non-conforming commits, it exits 1', () => {
    expect(existsSync(SCRIPT)).toBe(true);
    expect(fullRun?.status).toBe(1);
  });

  it.each([
    ['an author outside dna.yaml'],
    ['a member without the approver role as author'],
    ['a Co-Authored-By without AI-Model'],
    ['an AI-Model without Co-Authored-By'],
    ['a co-author that is not a team.agents entry'],
    ['the Claude Code name on another address'],
    ['an approval commit with the agent pair'],
  ])('red-first: it prints the commit with %s, and its reason', (label) => {
    expect(existsSync(SCRIPT)).toBe(true);
    const finding = bad[label]!;
    const lines = linesNaming(fullRun!, finding.sha);
    expect(lines).not.toEqual([]);
    expect(lines.filter((line) => finding.reason.test(line.replace(finding.sha, '').replace(finding.sha.slice(0, 7), '')))).not.toEqual([]);
  });

  it('red-first: it prints none of the conforming commits, nor the commit --since names', () => {
    expect(existsSync(SCRIPT)).toBe(true);
    const named = [...Object.values(good), base].filter((sha) => linesNaming(fullRun!, sha).length > 0);
    expect(named).toEqual([]);
  });

  it('red-first: without --since it exits 2 and prints nothing on stdout', () => {
    const run = check(repo, []);
    expect(run).toEqual(expect.objectContaining({ status: 2, stdout: '' }));
  });
});
