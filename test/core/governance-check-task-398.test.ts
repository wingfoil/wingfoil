/**
 * task-398 (`spec-020` §0, §4.6, §4.16 as revised by the design gate; D1 (a), D2 (a), D3 (a)) — the governance check's
 * remaining gaps, black-box from the ACs and the spec:
 *
 * - AC 1 (`bug-564`): `approver-line` judges a merge whose subject is a `workflow: finalize|adopt|rekey` record and that
 *   has an `Approver:` line; a merge with a `wf()` subject stays with §4.4 (`authority`, not `approver-line`). Red-first
 *   for the `workflow:` merges; characterization for the `wf()` merge and the well-formed line.
 * - AC 2 (`bug-565`): the short form of an id is built from the synced type's `id_pattern`, cut after its first `{n}`
 *   token (`us2-7` for `us2-{n}-{slug}`, `7` for `{n}-{slug}`); a pattern with no `{n}` has no short form (D3 (a)).
 * - AC 3 (`bug-566`): only the `bug:` field of the cited reject's documents links a sync citation, read through the git
 *   reader (the in-memory helper's own narrowing would pass with the source unchanged).
 *
 * Expected red: today `approver-line` skips the `workflow:` merges; the short form is a fixed shape; any id-shaped
 * frontmatter value links a citation.
 */
import { execFileSync } from 'node:child_process';

import { checkApproverLine, checkAuthority, checkVerbEdge, createGitHistoryReader, type HistoryCommit, type HistoryReader } from '../../src/core/governance-check';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { APPROVER, DEVELOPER, DNA, MEMORY_YAML, TASK, approvalBody, approverLine, governedModel, taskDoc, type Person } from './helpers/in-memory-history-reader';

const roots: string[] = [];
afterAll(() => roots.forEach(removeTempDir));

interface Found {
  readonly rule: string;
  readonly check: string;
  readonly message: string;
}
type Check = (commit: HistoryCommit, reader: HistoryReader, context: { gated: boolean }) => { findings: readonly Found[] };
const findingsOf = (check: Check, commit: HistoryCommit, reader: HistoryReader): Found[] =>
  check(commit, reader, { gated: true }).findings.map(({ rule, check: id, message }) => ({ rule, check: id, message })).sort((a, b) => (a.message < b.message ? -1 : 1));

describe('task-398 AC 1 — approver-line judges a merge with a workflow: record subject (spec-020 §0, §4.16; bug-564, D1 (a))', () => {
  const MALLORY = 'Approver: Mallory <m@x.invalid> (approver)';
  const model = governedModel();
  const base = model.commit({ subject: 'docs: note', body: 'No approval.' });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merged = (subject: string, body: string, author: Person = DEVELOPER): HistoryCommit => model.commit({ subject, body, author, parents: [base.sha, side.sha] });
  const finalize = merged('workflow: finalize p-1 rc.go', MALLORY);
  const adopt = merged('workflow: adopt p-1 rc.go task:t-1', MALLORY);
  const rekey = merged('workflow: rekey p-1 rc.go rc.stop', MALLORY);
  const wfMerge = merged('wf(task): approve t-1 [pending → backlog]', MALLORY);
  const own = merged('workflow: finalize p-1 rc.go', approverLine(), APPROVER);
  const reader = model.reader();
  const FORGED = [
    { rule: 'authority', check: 'approver-line', message: `the Approver: line names <m@x.invalid>, but <${DEVELOPER.email}> authored the commit (dl-094)` },
    { rule: 'authority', check: 'approver-line', message: `the author <${DEVELOPER.email}> holds no approver role in team.members (dl-094)` },
  ].sort((a, b) => (a.message < b.message ? -1 : 1));

  it.each<[string, HistoryCommit]>([
    ['a workflow: finalize merge', finalize],
    ['a workflow: adopt merge', adopt],
    ['a workflow: rekey merge', rekey],
  ])('red-first: %s with a forged Approver: line gets the two authority rows', (_label, commit) => {
    expect(findingsOf(checkApproverLine, commit, reader)).toEqual(FORGED);
  });

  it('characterization: a wf() merge with a forged Approver: line stays with §4.4 — two authority findings, none from approver-line', () => {
    expect(findingsOf(checkApproverLine, wfMerge, reader)).toEqual([]);
    const rows = findingsOf(checkAuthority, wfMerge, reader);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.rule === 'authority' && row.check !== 'approver-line')).toBe(true);
  });

  it("characterization: the approver's own well-formed line on a workflow: merge is judged by nothing", () => {
    expect(findingsOf(checkApproverLine, own, reader)).toEqual([]);
  });
});

/** A throwaway repository whose commits carry fixed, increasing dates and the given author. */
class Repo {
  readonly root = makeTempGitRepo();
  private minute = 0;

  constructor() {
    roots.push(this.root);
  }

  commit(message: string, files: Record<string, string> = {}, author: Person = DEVELOPER): string {
    for (const [path, content] of Object.entries(files)) writeFixtureFile(this.root, path, content);
    git(this.root, ['add', '-A']);
    const date = `2026-01-01T09:${String(this.minute).padStart(2, '0')}:00Z`;
    this.minute += 1;
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', message], {
      cwd: this.root,
      encoding: 'utf-8',
      env: { ...process.env, GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
    return git(this.root, ['rev-parse', 'HEAD']).trim();
  }
}

const bugMachine = (idPattern: string | null): string => `  bug:
    path: "docs/memory/bug/{id}.md"
${idPattern === null ? '' : `    id_pattern: "${idPattern}"\n`}    states:
      sequence: [draft, open, in-progress, in-review, closed]
      gates:
        in-review: { reject: in-progress }
`;
const linked = (id: string, status: string, fields: Record<string, string>): string =>
  ['---', `id: "${id}"`, 'type: task', `title: "Task ${id}"`, `status: ${status}`, ...Object.entries(fields).map(([key, value]) => `${key}: ${value}`), '---', '', 'Body.', ''].join('\n');
const SIXTH = (id: string): string =>
  `in-review → in-progress is a reject edge of the 'bug' machine: no reject commit the body cites is of ${id} or of an element that lists it (dl-061 B.1, bug-319)`;

/** One repository: `t-1` in review, its reject listing `fields`, then a `sync` of `syncId` citing the reject; returns the sync's findings. */
function syncFindings(idPattern: string | null, syncId: string, fields: Record<string, string>): string[] {
  const repo = new Repo();
  repo.commit('chore: configure wingfoil', { '.wingfoil/memory.yaml': MEMORY_YAML + bugMachine(idPattern), '.wingfoil/dna.yaml': DNA, [TASK('t-1')]: taskDoc('in-review') });
  const base = repo.commit('docs: seed', { 'notes.md': 'x\n' });
  const reject = repo.commit(`wf(task): reject t-1 [in-review → in-progress]\n\n${approvalBody('Fix it.')}`, { [TASK('t-1')]: linked('t-1', 'in-progress', fields) }, APPROVER);
  const sync = repo.commit(`wf(bug): sync ${syncId} [in-review → in-progress]\n\nFollows the reject ${reject.slice(0, 12)} of t-1.`);
  const reader = createGitHistoryReader(repo.root, { head: sync, base });
  const commit = reader.commits().find((entry) => entry.sha === sync) as HistoryCommit;
  return checkVerbEdge(commit, reader, { gated: true }).findings.map((entry) => entry.message);
}

describe("task-398 AC 2 — the short form of an id comes from the type's id_pattern (spec-020 §4.6; bug-565, D3 (a))", () => {
  it.each<[string, string, string, string]>([
    ['us2-{n}-{slug}', 'us2-7-login', 'us2-7', 'a prefix that holds a digit'],
    ['{n}-{slug}', '7-login', '7', 'no prefix'],
  ])('red-first: pattern %s — the reject lists %s\'s short form (%s, %s): no finding', (pattern, syncId, short) => {
    expect(syncFindings(pattern, syncId, { bug: `[${short}]` })).toEqual([]);
  });

  it.each<[string, string, string]>([
    ['us2-{n}-{slug}', 'us2-7', 'us2-7-login'],
    ['{n}-{slug}', '7', '7-login'],
  ])('red-first: pattern %s — the sync names the short form %s and the reject lists the full id %s: no finding', (pattern, syncId, full) => {
    expect(syncFindings(pattern, syncId, { bug: `[${full}]` })).toEqual([]);
  });

  it.each<[string, string, string]>([
    ['us2-{n}-{slug}', 'us2-7-login', 'us2'],
    ['us2-{n}-{slug}', 'us2-7-login', 'us2-8'],
    ['bug-{n}-{slug}', 'bug-1-one', 'bug'],
    ['bug-{n}-{slug}', 'bug-12-one', 'bug-1'],
  ])('characterization: pattern %s — %s is not named by %s: the sixth row', (pattern, syncId, listed) => {
    expect(syncFindings(pattern, syncId, { bug: `[${listed}]` })).toEqual([SIXTH(syncId)]);
  });

  it('characterization: no id_pattern keeps the fixed shape — b-1 names b-1-slug', () => {
    expect(syncFindings(null, 'b-1-slug', { bug: '[b-1]' })).toEqual([]);
  });

  it('red-first: a pattern with no {n} gives no short form — note-1 does not name note-1-a, equality only', () => {
    expect(syncFindings('note-{slug}', 'note-1-a', { bug: '[note-1]' })).toEqual([SIXTH('note-1-a')]);
    expect(syncFindings('note-{slug}', 'note-1-a', { bug: '[note-1-a]' })).toEqual([]);
  });

  it('red-first: a value such as `type: task` never counts as a short form', () => {
    expect(syncFindings('{n}-{slug}', '7-login', { bug: '[task]' })).toEqual([SIXTH('7-login')]);
  });
});

describe('task-398 AC 3 — only the bug: field of the cited reject\'s document links a citation, through the git reader (spec-020 §4.6; bug-566, D2 (a))', () => {
  it.each(['depends_on: [b-1]', 'ref: b-1', 'supersedes: b-1'])('red-first: %s alone gives the sixth row', (field) => {
    const [key, value] = field.split(': ') as [string, string];
    expect(syncFindings(null, 'b-1', { [key]: value })).toEqual([SIXTH('b-1')]);
  });

  it.each(['bug: [b-1]', 'bug: b-1', 'bug: [b-0, b-1]'])('characterization: %s links it — no finding', (field) => {
    const [key, value] = field.split(': ') as [string, string];
    expect(syncFindings(null, 'b-1', { [key]: value })).toEqual([]);
  });

  it('characterization: the element\'s own reject links it, whatever the document lists', () => {
    const repo = new Repo();
    repo.commit('chore: configure wingfoil', { '.wingfoil/memory.yaml': MEMORY_YAML + bugMachine(null), '.wingfoil/dna.yaml': DNA, 'docs/memory/bug/b-1.md': linked('b-1', 'in-review', {}) });
    const base = repo.commit('docs: seed', { 'notes.md': 'x\n' });
    const reject = repo.commit(`wf(bug): reject b-1 [in-review → in-progress]\n\n${approvalBody('Fix it.')}`, { 'docs/memory/bug/b-1.md': linked('b-1', 'in-progress', {}) }, APPROVER);
    const sync = repo.commit(`wf(bug): sync b-1 [in-review → in-progress]\n\nFollows the reject ${reject.slice(0, 12)} of b-1.`);
    const reader = createGitHistoryReader(repo.root, { head: sync, base });
    const commit = reader.commits().find((entry) => entry.sha === sync) as HistoryCommit;
    expect(checkVerbEdge(commit, reader, { gated: true }).findings).toEqual([]);
  });
});

describe("task-398 AC 7 (test-only; bug-562) — the in-memory reader names a reject's document by its basename only, as the git reader does (spec-020 §4.5)", () => {
  const OTHER_NAME = 'docs/memory/task/t-9-other.md';
  const rejectSubject = 'wf(task): reject t-1 [in-review → in-progress]';

  it('a document whose frontmatter id is t-1 but whose file is t-9-other.md is not named by a reject of t-1: both readers give no value', () => {
    const doc = linked('t-1', 'in-progress', { bug: '[b-1]' });
    const repo = new Repo();
    repo.commit('chore: configure wingfoil', { '.wingfoil/memory.yaml': MEMORY_YAML, '.wingfoil/dna.yaml': DNA });
    const base = repo.commit('docs: seed', { [OTHER_NAME]: linked('t-1', 'in-review', { bug: '[b-1]' }) });
    const gitReject = repo.commit(`${rejectSubject}\n\n${approvalBody('Fix it.')}`, { [OTHER_NAME]: doc }, APPROVER);
    const fromGit = createGitHistoryReader(repo.root, { head: gitReject, base }).rejectCitation(gitReject.slice(0, 12));

    const model = governedModel();
    model.commit({ subject: 'docs: seed', files: { [OTHER_NAME]: linked('t-1', 'in-review', { bug: '[b-1]' }) } });
    const modelReject = model.commit({ subject: rejectSubject, body: approvalBody('Fix it.'), author: APPROVER, files: { [OTHER_NAME]: doc } });
    const fromModel = model.reader().rejectCitation(modelReject.sha.slice(0, 12));

    expect(fromGit).toEqual({ ids: ['t-1'], values: [] });
    expect(fromModel).toEqual(fromGit);
  });
});
