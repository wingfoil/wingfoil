/**
 * task-431 (`bug-617`; `spec-020` §4.12, §6.1 step 4, T-53 to T-55; the task's design, D1 (a), D2 (a), D3) —
 * `scripts/check-governance.cjs`'s `co-author-identity` with `--base <rev>`: a `Co-Authored-By:` is accepted when the
 * `.wingfoil/dna.yaml` committed at the commit's first parent, or the one committed at the base, declares it.
 *
 * - AC 1 (red-first): commits on a branch cut before the base declared their co-author give no finding, exit 0; the
 *   email in another letter case; a `team.members` entry; the first parent's `dna.yaml` missing or invalid.
 * - AC 2 (characterization for which commits are findings, red-first for the text with `--base`): a co-author declared
 *   nowhere; the name in another letter case; the commit that adds the entry and signs with it; an entry declared and
 *   used on an older branch inside the range (D3). The malformed-line, repeated-pair and first-parent texts stay.
 * - AC 3 (characterization): the AC 1 fixtures without `--base`, today's text and exit 1.
 * - AC 4 (characterization for the set of findings, red-first for the text): a base with no or an invalid `dna.yaml`.
 * - AC 5 (red-first): the unknown-co-author text of a run with `--base`.
 * - D1 (a) (red-first): an entry the range removes is still accepted from the base.
 *
 * Fixture style of `test/cli/check-governance-co-author-identity.test.ts`: throwaway repositories with no
 * `scripts/check-governance.cjs`, so every commit is gated. Deterministic: fixed text, identities and dates.
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { checkGovernance, exitCodeFor } from '../../scripts/check-governance.cjs';
import type { GovernanceReport } from '../../scripts/check-governance.cjs';
import { fixtureGitEnv, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { spawnCapture } from './helpers/spawn-cli';

const SCRIPT = join(__dirname, '..', '..', 'scripts', 'check-governance.cjs');
const CHECK = 'co-author-identity';
const DNA_PATH = '.wingfoil/dna.yaml';
const DATE = '2026-09-01T10:00:00+00:00';
const AI_MODEL = 'AI-Model: claude-opus-5-5';

const CLAUDE = 'Claude <noreply@anthropic.com>';
const BOT = 'Bot <0+bot@users.noreply.github.com>';
const BOT_EMAIL_CASE = 'Bot <0+BOT@Users.NoReply.GitHub.com>';
const BOT_NAME_CASE = 'bot <0+bot@users.noreply.github.com>';
const NEW_MEMBER = 'Nia Newcomer <0+nia@users.noreply.github.com>';
const MALLORY = 'Mallory <0+mallory@users.noreply.github.com>';

const MEMORY_YAML = `version: 1
types:
  task:
    path: "docs/memory/task/{id}.md"
    amendable: true
    states:
      sequence: [draft, pending, backlog, in-progress, done]
      gates:
        pending: { reject: draft }
`;

/** A valid `dna.yaml`; `extended` adds the agent `Bot` and the member `Nia Newcomer`. */
function dnaYaml(version: string, extended: boolean): string {
  return `version: ${version}
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Ada Approver
      email: approver@example.invalid
      roles: [ approver, developer ]
    - name: Dev Eloper
      email: developer@example.invalid
      roles: [ developer ]
${extended ? '    - name: Nia Newcomer\n      email: 0+nia@users.noreply.github.com\n      roles: [ developer ]\n' : ''}  agents:
    - name: Claude
      email: noreply@anthropic.com
      executes_as: [ developer ]
${extended ? '    - name: Bot\n      email: 0+bot@users.noreply.github.com\n      executes_as: [ developer ]\n' : ''}  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;
}

const DNA = dnaYaml('1.1', false);
const DNA_WITH_BOT = dnaYaml('1.2', true);
/** `team: 1`, which the `dna.yaml` schema refuses. */
const INVALID_DNA = DNA.replace(/team:\n[\s\S]*?(?=paths:)/, 'team: 1\n');

/** The unknown-co-author text of a run without `--base`. */
const unknownWithoutBase = (who: string): string =>
  `the co-author ${who} is neither a team.agents nor a team.members entry of the .wingfoil/dna.yaml committed before this commit (name and email both; git-conventions §7, bug-475)`;
/** The unknown-co-author text of a run with `--base`. */
const unknownWithBase = (who: string): string =>
  `the co-author ${who} is neither a team.agents nor a team.members entry of the .wingfoil/dna.yaml committed before this commit or at --base (name and email both; git-conventions §7, bug-475)`;
const noDna = (who: string): string =>
  `no .wingfoil/dna.yaml is committed before this commit, so the co-author ${who} cannot be matched against team.agents or team.members`;
const invalidDna = (who: string): string => `the .wingfoil/dna.yaml committed before this commit does not validate (<error>), so the co-author ${who} cannot be matched`;
const malformed = (value: string): string => `a Co-Authored-By: line of the final paragraph is not \`Name <email>\` (git-conventions §7): ${value}`;
const repeated = (what: string): string =>
  `the final paragraph repeats the agent attribution: ${what} (one Co-Authored-By: line per co-author and at most one AI-Model: line; git-conventions §7, bug-535)`;

const roots: string[] = [];
afterAll(() => roots.forEach(removeTempDir));

const COMMIT_ENV = fixtureGitEnv({
  GIT_AUTHOR_NAME: 'Dev Eloper',
  GIT_AUTHOR_EMAIL: 'developer@example.invalid',
  GIT_COMMITTER_NAME: 'Dev Eloper',
  GIT_COMMITTER_EMAIL: 'developer@example.invalid',
  GIT_AUTHOR_DATE: DATE,
  GIT_COMMITTER_DATE: DATE,
});

interface Fixture {
  readonly root: string;
  /** Commit `files` (`null` removes one) on the current branch; returns the sha. */
  commit(message: string, files?: Readonly<Record<string, string | null>>): string;
  /** A `docs:` commit whose final paragraph is `Co-Authored-By: <who>` and the model line. */
  signed(label: string, who: string): string;
}

/** A repository whose first commit holds `memory.yaml` and, unless `null`, `dna`. */
function fixture(dna: string | null): Fixture {
  const root = makeTempGitRepo();
  roots.push(root);
  const commit: Fixture['commit'] = (message, files = {}) => {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) git(root, ['rm', '--quiet', path]);
      else writeFixtureFile(root, path, content);
    }
    git(root, ['add', '-A']);
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '--cleanup=whitespace', '-m', message], { cwd: root, encoding: 'utf-8', env: COMMIT_ENV });
    return git(root, ['rev-parse', 'HEAD']).trim();
  };
  commit('chore: configure wingfoil', { '.wingfoil/memory.yaml': MEMORY_YAML, ...(dna === null ? {} : { [DNA_PATH]: dna }) });
  return { root, commit, signed: (label, who) => commit(`docs: ${label}\n\nCo-Authored-By: ${who}\n${AI_MODEL}`) };
}

/**
 * bug-617's shape: the branch `old` is cut at the first commit and `onOld` commits there; `main` then changes
 * `dna.yaml` to `baseDna` (`null` removes it), which is the base; `old` is merged into `main` with `--no-ff`.
 */
function oldBranch<T>(firstDna: string | null, baseDna: string | null, onOld: (f: Fixture) => T): { root: string; base: string; shas: T } {
  const f = fixture(firstDna);
  git(f.root, ['checkout', '--quiet', '-b', 'old']);
  const shas = onOld(f);
  git(f.root, ['checkout', '--quiet', 'main']);
  const base = f.commit('chore: change the dna', { [DNA_PATH]: baseDna });
  execFileSync('git', ['merge', '--quiet', '--no-ff', '--cleanup=whitespace', '-m', "Merge branch 'old' into main", 'old'], { cwd: f.root, encoding: 'utf-8', env: COMMIT_ENV });
  return { root: f.root, base, shas };
}

type Line = { sha: string; rule: string; message: string; gated: boolean; check: string | undefined };

/** Every finding of the report, whatever its check; the validator's own text is replaced by `<error>`. */
const allFindings = (report: GovernanceReport): Line[] =>
  report.findings.map(({ sha, rule, message, gated, check }) => ({ sha, rule, message: message.replace(/does not validate \(.+\), so/, 'does not validate (<error>), so'), gated, check }));
const finding = (sha: string, message: string): Line => ({ sha, rule: 'body', message, gated: true, check: CHECK });
const messagesOf = (report: GovernanceReport, sha: string): string[] => allFindings(report).filter((line) => line.sha === sha).map((line) => line.message);
/** The commits with a finding, each once, sorted. */
const reportedShas = (report: GovernanceReport): string[] => [...new Set(report.findings.map((line) => line.sha))].sort();

describe('task-431 AC 1 — a branch cut before the base declared its co-author (bug-617, T-53)', () => {
  const { root, base, shas } = oldBranch(DNA, DNA_WITH_BOT, (f) => ({
    agent: f.signed('the agent entry', BOT),
    emailCase: f.signed('the agent entry, email in another case', BOT_EMAIL_CASE),
    member: f.signed('the member entry', NEW_MEMBER),
  }));
  git(root, ['tag', 'published', base]);
  const withBase = checkGovernance(root, { base });
  const withoutBase = checkGovernance(root);

  it.each([
    ['the team.agents entry', shas.agent],
    ['the same entry, its email in another letter case', shas.emailCase],
    ['the team.members entry', shas.member],
  ] as const)('AC 1: with --base declaring it, %s gives no finding', (_label, sha) => {
    expect(messagesOf(withBase, sha)).toEqual([]);
  });

  it('AC 1: the range has no finding at all and exits 0', () => {
    expect(allFindings(withBase)).toEqual([]);
    expect(exitCodeFor(withBase)).toBe(0);
  });

  it('AC 1: the command with --base given as a tag name exits 0 with no finding', () => {
    const run = spawnCapture('node', [SCRIPT, '--root', root, '--base', 'published', '--json'], { cwd: root });
    expect((JSON.parse(run.stdout) as GovernanceReport).findings).toEqual([]);
    expect(run.status).toBe(0);
  });

  it('AC 3: without --base the first parent alone decides: the three findings, their text unchanged, exit 1', () => {
    const lines = allFindings(withoutBase);
    expect(lines).toHaveLength(3);
    expect(lines).toEqual(
      expect.arrayContaining([
        finding(shas.agent, unknownWithoutBase(BOT)),
        finding(shas.emailCase, unknownWithoutBase(BOT_EMAIL_CASE)),
        finding(shas.member, unknownWithoutBase(NEW_MEMBER)),
      ]),
    );
    expect(exitCodeFor(withoutBase)).toBe(1);
  });
});

describe.each([
  ['missing', null, noDna],
  ['invalid', INVALID_DNA, invalidDna],
] as const)("task-431 AC 1, AC 2, AC 3 — the first parent's dna.yaml is %s and the base declares Bot", (_label, firstDna, message) => {
  const { root, base, shas } = oldBranch(firstDna, DNA_WITH_BOT, (f) => ({ declared: f.signed('declared at the base', BOT), unknown: f.signed('declared nowhere', MALLORY) }));
  const withBase = checkGovernance(root, { base });
  const withoutBase = checkGovernance(root);

  it('AC 1: the co-author the base declares gives no finding', () => {
    expect(messagesOf(withBase, shas.declared)).toEqual([]);
  });

  it("AC 2: the co-author the base does not declare keeps the first parent's finding, its text unchanged", () => {
    expect(messagesOf(withBase, shas.unknown)).toEqual([message(MALLORY)]);
    expect(exitCodeFor(withBase)).toBe(1);
  });

  it("AC 3: without --base both commits give the first parent's finding, its text unchanged", () => {
    expect(messagesOf(withoutBase, shas.declared)).toEqual([message(BOT)]);
    expect(messagesOf(withoutBase, shas.unknown)).toEqual([message(MALLORY)]);
  });
});

describe('task-431 AC 2, AC 5 — with a base that declares Bot, what stays a finding', () => {
  const { root, base, shas } = oldBranch(DNA, DNA_WITH_BOT, (f) => ({
    unknown: f.signed('declared nowhere', MALLORY),
    nameCase: f.signed('the name in another case', BOT_NAME_CASE),
    knownEmail: f.signed('a declared email under another name', 'Mallory <0+bot@users.noreply.github.com>'),
    malformed: f.signed('no angle brackets', 'Bot 0+bot@users.noreply.github.com'),
    twoPairs: f.commit(`docs: two pairs\n\nCo-Authored-By: ${CLAUDE}\n${AI_MODEL}\nCo-Authored-By: ${CLAUDE}\n${AI_MODEL}`),
    twoModels: f.commit(`docs: two model lines\n\nCo-Authored-By: ${CLAUDE}\n${AI_MODEL}\nAI-Model: claude-sonnet-5`),
    twoBots: f.commit(`docs: two lines of the entry the base declares\n\nCo-Authored-By: ${BOT}\nCo-Authored-By: ${BOT_EMAIL_CASE}\n${AI_MODEL}`),
  }));
  const report = checkGovernance(root, { base });

  it('AC 2: every one of the seven commits is reported, and the run exits 1', () => {
    expect(reportedShas(report)).toEqual(Object.values(shas).sort());
    expect(exitCodeFor(report)).toBe(1);
  });

  it.each([
    ['a co-author neither place declares', shas.unknown, MALLORY],
    ['the declared name in another letter case', shas.nameCase, BOT_NAME_CASE],
    ['the declared email under another name', shas.knownEmail, 'Mallory <0+bot@users.noreply.github.com>'],
  ] as const)('AC 5: %s gives one gated finding whose text names --base', (_label, sha, who) => {
    expect(allFindings(report).filter((line) => line.sha === sha)).toEqual([finding(sha, unknownWithBase(who))]);
  });

  it('AC 2: the malformed line keeps its finding and text', () => {
    expect(messagesOf(report, shas.malformed)).toEqual([malformed('Bot 0+bot@users.noreply.github.com')]);
  });

  it('AC 2: the repeated pair keeps its finding and text', () => {
    expect(messagesOf(report, shas.twoPairs)).toEqual([repeated(`2 Co-Authored-By: ${CLAUDE} lines, 2 AI-Model: lines`)]);
  });

  it('AC 2: two AI-Model: lines keep their finding and text', () => {
    expect(messagesOf(report, shas.twoModels)).toEqual([repeated('2 AI-Model: lines')]);
  });

  it('AC 1, AC 2: a repeated co-author only the base declares gives the repeated-pair finding alone', () => {
    expect(messagesOf(report, shas.twoBots)).toEqual([repeated(`2 Co-Authored-By: ${BOT} lines`)]);
  });
});

describe('task-431 AC 2, AC 5 — an entry added inside the range, the base not declaring it (T-54, D3)', () => {
  const f = fixture(DNA);
  const base = git(f.root, ['rev-parse', 'HEAD']).trim();
  git(f.root, ['checkout', '--quiet', '-b', 'old']);
  const onOlderBranch = f.signed('on a branch cut before the entry', BOT);
  git(f.root, ['checkout', '--quiet', 'main']);
  const adds = f.commit(`chore: declare Bot\n\nCo-Authored-By: ${BOT}\n${AI_MODEL}`, { [DNA_PATH]: DNA_WITH_BOT });
  f.signed('after the entry', BOT);
  execFileSync('git', ['merge', '--quiet', '--no-ff', '--cleanup=whitespace', '-m', "Merge branch 'old' into main", 'old'], { cwd: f.root, encoding: 'utf-8', env: COMMIT_ENV });
  const report = checkGovernance(f.root, { base });

  it('AC 2: the commit that adds the entry and signs with it, and the older branch, are the only findings; exit 1', () => {
    expect(reportedShas(report)).toEqual([adds, onOlderBranch].sort());
    expect(exitCodeFor(report)).toBe(1);
  });

  it.each([
    ['the commit that adds the entry and signs with it', adds],
    ['the commit on the older branch', onOlderBranch],
  ] as const)('AC 5: %s gives one gated finding whose text names --base', (_label, sha) => {
    expect(allFindings(report).filter((line) => line.sha === sha)).toEqual([finding(sha, unknownWithBase(BOT))]);
  });
});

describe.each([
  ['has no dna.yaml', null],
  ['has a dna.yaml that does not validate', INVALID_DNA],
] as const)('task-431 AC 4, AC 5 — a base that %s (T-55)', (_label, baseDna) => {
  const { root, base, shas } = oldBranch(DNA, baseDna, (f) => ({ known: f.signed('declared at the first parent', CLAUDE), unknown: f.signed('declared nowhere', MALLORY) }));
  const report = checkGovernance(root, { base });

  it('AC 4: the co-author the first parent declares gives no finding', () => {
    expect(messagesOf(report, shas.known)).toEqual([]);
  });

  it('AC 4: the unknown co-author is the only finding of the range, none about the base; exit 1', () => {
    expect(allFindings(report).map((line) => [line.sha, line.check])).toEqual([[shas.unknown, CHECK]]);
    expect(exitCodeFor(report)).toBe(1);
  });

  it('AC 5: its text names --base', () => {
    expect(messagesOf(report, shas.unknown)).toEqual([unknownWithBase(MALLORY)]);
  });
});

describe('task-431 D1 (a) — an entry the range itself removes (T-53)', () => {
  const f = fixture(DNA_WITH_BOT);
  const base = git(f.root, ['rev-parse', 'HEAD']).trim();
  f.commit('chore: remove Bot', { [DNA_PATH]: dnaYaml('1.3', false) });
  const after = f.signed('after the removal', BOT);

  it('with --base declaring it, a later commit signed with it gives no finding, exit 0', () => {
    const report = checkGovernance(f.root, { base });
    expect(allFindings(report)).toEqual([]);
    expect(exitCodeFor(report)).toBe(0);
  });

  it('AC 3: without --base the same commit is a finding, its text unchanged', () => {
    expect(allFindings(checkGovernance(f.root))).toEqual([finding(after, unknownWithoutBase(BOT))]);
  });
});
