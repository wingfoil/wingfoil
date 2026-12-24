/**
 * task-377 (refactor; developer's own cases, beside the red suites) — the edges of the reader members and checks green
 * added, through git and through the in-memory model: `rejectCitation` on documents whose frontmatter is absent, does
 * not parse, is no mapping, or holds non-string values, a deleted named document and a subject whose ids do not
 * parse (its documents still named by §4.5's tokens); `supersededSince` on a walk with an unparseable revision; `approvalPhaseAt` at a revision without
 * `.wingfoil`, on a registry that does not load, and with a `workflow: finalize` record in the range; `subject-id`
 * on ids that do not parse; `approver-line` on a root commit. Characterization of the green code (spec-020 §4.6,
 * §4.8, §4.10, §4.15, §4.16 as amended); each value is what the rule states for that input.
 *
 * Fixtures: `test/storage/helpers/git-fixture.ts` repositories with fixed commit dates, the `MEMORY_YAML` / `DNA` /
 * `taskDoc` / `adrDoc` of `./helpers/in-memory-history-reader`.
 */
import { execFileSync } from 'node:child_process';

import { checkApproverLine, checkSubjectId, createGitHistoryReader } from '../../src/core/governance-check';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { ADR, APPROVER, DEVELOPER, DNA, MEMORY_YAML, TASK, adrDoc, approvalBody, approverLine, governedModel, taskDoc, type Person } from './helpers/in-memory-history-reader';

const roots: string[] = [];
afterAll(() => roots.forEach(removeTempDir));

/** A repository whose commits carry fixed, increasing dates and the given author. */
class Repo {
  readonly root = makeTempGitRepo();
  private minute = 0;

  constructor() {
    roots.push(this.root);
  }

  commit(message: string, files: Record<string, string | null> = {}, author: Person = DEVELOPER): string {
    for (const [path, content] of Object.entries(files)) {
      if (content === null) git(this.root, ['rm', '--quiet', path]);
      else writeFixtureFile(this.root, path, content);
    }
    git(this.root, ['add', '-A']);
    const date = `2026-01-01T09:${String(this.minute).padStart(2, '0')}:00Z`;
    this.minute += 1;
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', message], {
      cwd: this.root,
      encoding: 'utf-8',
      env: { ...process.env, GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
    return this.head();
  }

  head(): string {
    return git(this.root, ['rev-parse', 'HEAD']).trim();
  }
}

const CONFIG = { '.wingfoil/memory.yaml': MEMORY_YAML, '.wingfoil/dna.yaml': DNA };
const REJECT = (ids: string): string => `wf(task): reject ${ids} [pending → draft]\n\n${approvalBody('Rework.')}`;

describe('task-377 — rejectCitation on the frontmatter shapes of the documents a reject names (spec-020 §4.6)', () => {
  const repo = new Repo();
  repo.commit('chore: configure wingfoil', { ...CONFIG, [TASK('t-5')]: taskDoc('pending', '', 't-5') });
  const plain = repo.commit(REJECT('t-1, t-2, t-3, t-4'), {
    [TASK('t-1')]: 'No frontmatter here.\n',
    [TASK('t-2')]: '---\nid: [unclosed\n---\n\nBody.\n',
    [TASK('t-3')]: '---\njust a scalar\n---\n\nBody.\n',
    [TASK('t-4')]: '---\nid: "t-4"\nstatus: draft\npriority: 3\nbug: [b-1, 7, b-2, 1.5, true]\n---\n\nBody.\n',
  }, APPROVER);
  const deleted = repo.commit(REJECT('t-5'), { [TASK('t-5')]: null }, APPROVER);
  const unparsed = repo.commit(REJECT('t-4,t-5'), { [TASK('t-4')]: '---\nid: "t-4"\nstatus: draft\n---\n\nMore.\n' }, APPROVER);
  const reader = createGitHistoryReader(repo.root, { head: repo.head() });

  it('no frontmatter, one that does not parse, and one that is no mapping give no value; a non-negative integer counts as its digits (a bare counter id, T-51), a non-integer number and a boolean are left out', () => {
    expect(reader.rejectCitation(plain.slice(0, 12))).toEqual({ ids: ['t-1', 't-2', 't-3', 't-4'], values: ['b-1', '7', 'b-2'] });
  });

  it('a named document the reject deletes has no blob at the reject: its ids, no value', () => {
    expect(reader.rejectCitation(deleted.slice(0, 12))).toEqual({ ids: ['t-5'], values: [] });
  });

  it('a reject subject whose ids do not parse lists no id, yet names the document a token of it names (§4.5)', () => {
    expect(reader.rejectCitation(unparsed.slice(0, 12))).toEqual({ ids: [], values: [] });
  });
});

describe('task-377 — supersededSince on a walk that does not read (spec-020 §4.8)', () => {
  it('a revision of the target whose frontmatter does not parse answers false', () => {
    const repo = new Repo();
    repo.commit('chore: configure wingfoil', { ...CONFIG, [ADR('a-0')]: adrDoc('a-0', 'accepted') });
    const approve = repo.commit(`wf(adr): approve a-1 [pending → accepted]\n\n${approvalBody('Yes.')}`, { [ADR('a-1')]: adrDoc('a-1', 'accepted', 'a-0') }, APPROVER);
    repo.commit('docs: break a-0', { [ADR('a-0')]: '---\nid: "a-0"\nstatus: [unclosed\n---\n\nBody.\n' });
    repo.commit('wf(adr): finalize a-0 [accepted → superseded]', { [ADR('a-0')]: adrDoc('a-0', 'superseded') });
    const reader = createGitHistoryReader(repo.root, { head: repo.head() });
    expect(reader.supersededSince('a-0', approve)).toBe(false);
  });
});

describe('task-377 — approvalPhaseAt beyond the red cases (spec-020 §4.10)', () => {
  const RELEASE_CYCLE = 'name: release-cycle\nstartable: true\nphases:\n  - name: go\n    role: developer\n    approval: { by_role: approver }\n';
  const MANIFEST = 'version: 1.0\ninclude:\n  - workflows/custom/release-cycle.yaml\n';

  it('a revision with no .wingfoil tree, and a registry that does not load, answer null; a finalize record of the range is located with the others', () => {
    const repo = new Repo();
    const bare = repo.commit('docs: before wingfoil', { 'README.md': 'x\n' });
    const registered = repo.commit('chore: configure wingfoil', {
      ...CONFIG,
      '.wingfoil/workflows.yaml': MANIFEST,
      '.wingfoil/workflows/custom/release-cycle.yaml': RELEASE_CYCLE,
    });
    repo.commit('workflow: finalize i-1 release-cycle.go', {}, APPROVER);
    const broken = repo.commit('chore: break the workflows', { '.wingfoil/workflows/custom/release-cycle.yaml': 'name: release-cycle\nphases: 3\n' });
    const reader = createGitHistoryReader(repo.root, { head: repo.head() });
    expect(reader.approvalPhaseAt(bare, 'release-cycle.go')).toBeNull();
    expect(reader.approvalPhaseAt(registered, 'release-cycle.go')).toBe(true);
    expect(reader.approvalPhaseAt(broken, 'release-cycle.go')).toBeNull();
    expect(reader.approvalPhaseAt(broken, 'release-cycle.go')).toBeNull();
  });
});

describe('task-377 — subject-id and approver-line on the remaining shapes (spec-020 §4.15, §4.16)', () => {
  it('subject-id judges nothing when the subject\'s ids do not parse (the subject check reports the list)', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'wf(task): submit t-1,t-2', files: { [TASK('t-1')]: taskDoc('pending', 'More.') } });
    expect(checkSubjectId(commit, model.reader(), { gated: true }).findings).toEqual([]);
  });

  it('approver-line on a root commit: no dna.yaml before it, so no authority can be established', () => {
    const model = governedModel();
    const root = model.commit({ subject: 'docs: root note', body: approverLine(), author: APPROVER, parents: [], detached: true });
    expect(checkApproverLine(root, model.reader(), { gated: true }).findings.map(({ rule, check, message }) => ({ rule, check, message }))).toEqual([
      { rule: 'authority', check: 'approver-line', message: 'no .wingfoil/dna.yaml is committed before this commit, so no approval authority can be established' },
    ]);
  });
});
