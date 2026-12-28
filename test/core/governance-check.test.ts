/**
 * task-365 AC 2, AC 3, AC 6 and AC 8 (red-first; `spec-020` §4.1–§4.11, §4.13, §5, §7, §8.2; design item 1, D1 (a),
 * D3 (a)) — the checks of `src/core/governance-check.ts`, each an exported function of one commit, a `HistoryReader`
 * and the context `{ gated }`, driven with the in-memory reader of `./helpers/in-memory-history-reader` and no
 * repository at all (the reader throws on a call it has no answer for).
 *
 * - AC 2: every row of `spec-020` §4.2–§4.11 is reached once, with its exact message, its `rule` (the category) and
 *   its `check` (equal to `rule` for the five base checks, D3 (a)); and each check returns nothing for a commit its
 *   section does not name (a merge for the non-merge checks, a `wf(dna):` commit for `subject`, a commit that is no
 *   `workflow:` record for `workflow-record-authority`).
 * - AC 3: `memory.yaml` and `dna.yaml` are the first parent's (§4.1): a type declared, a machine widened, a role granted
 *   or a content root added in the judged commit itself does not count.
 * - AC 6: `GOVERNANCE_CHECKS` is §7's list; `renderVerifyConsole` prints §7's console layout for a hand-written report;
 *   `verifyFindingsMessage` is §8.2's reason.
 * - AC 8: no check needs a repository (this file builds none).
 *
 * Expected messages: `spec-020` §4's tables word for word; the interpolated values and the `stateUnchecked` reasons (which
 * §4.5 leaves to the script's wording, kept for T-30's parity) were read from real runs of
 * `node scripts/check-governance.cjs --root <fixture> --json [--base <rev>]` on fixtures of the same shape (the red notes
 * name each run); the §4.1 departures (the parent's `memory.yaml`) are the spec's text, since the script reads the
 * commit's own.
 *
 * Expected red: `src/core/governance-check.ts` does not exist (`tsc` TS2307; jest `Cannot find module`).
 *
 * task-377 (red-first; `bug-319`, `bug-458`, `bug-467`; `spec-020` §4.6, §4.7, §4.8, §4.10, §4.13, §4.15, §4.16 and §7 as
 * amended at the design gate, D1–D6, D13, D14 as recommended) — AC 1: `status-outside-wf` judges a deletion, its status
 * after `(none)`; AC 2: `supersedes-pair` passes an approve whose target entered `superseded` at or after it, whatever
 * its state at `HEAD`; AC 3: a `sync` citation must be a reject of the synced id or of an element whose frontmatter
 * lists it (§4.6's sixth row); AC 6: the new check `subject-id`; AC 7: the new check `approver-line`, merges included;
 * AC 8: `workflow-record-authority`'s two rows for a record with no `Approver:` line. `GOVERNANCE_CHECKS` and the
 * console's `checks:` line gain the two checks, last. Messages: the amended tables word for word; the §4.8 message
 * with a `deprecated` target was printed by `node dist/cli.js verify --base <rev> --format json` on a scratch
 * repository of the same commits (the red notes name the run). Expected red: `checkSubjectId` and `checkApproverLine`
 * are not exported (`tsc` TS2305; jest `TypeError: … is not a function`); the reader helper's three new members are
 * not `HistoryReader`'s (`tsc` TS2353, and TS2741 for the `isRejectCommit` it no longer has); the widened rows fail on
 * their assertions, and a sync citation case reaches today's `reader.isRejectCommit`, absent from the helper
 * (`TypeError`).
 */
import {
  GOVERNANCE_CHECKS,
  VERIFY_WHOLE_HISTORY,
  checkApprovalAgentTrailer,
  checkApproverLine,
  checkAuthority,
  checkBody,
  checkBracket,
  checkState,
  checkStatusOutsideWf,
  checkSubject,
  checkSubjectId,
  checkSupersedesPair,
  checkTrailerParagraph,
  checkVerbEdge,
  checkWorkflowRecordAuthority,
  renderVerifyConsole,
  verifyFindingsMessage,
  type GovernanceReport,
  type HistoryCommit,
  type HistoryReader,
} from '../../src/core/governance-check';
import {
  ADR,
  APPROVER,
  DEVELOPER,
  DNA,
  INVALID_DNA,
  INVALID_MEMORY_YAML,
  MEMORY_YAML,
  STRANGER,
  TASK,
  adrDoc,
  approvalBody,
  approverLine,
  dnaYaml,
  governedModel,
  HistoryModel,
  taskDoc,
} from './helpers/in-memory-history-reader';

type Check = (commit: HistoryCommit, reader: HistoryReader, context: { gated: boolean; partial?: boolean }) => {
  findings: readonly { rule: string; check: string; message: string }[];
  stateUnchecked: readonly string[];
};

interface Finding {
  readonly rule: string;
  readonly check: string;
  readonly message: string;
}

const finding = (rule: string, check: string, message: string): Finding => ({ rule, check, message });
const byMessage = (a: Finding, b: Finding): number => (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);

/** The findings of `check` on `commit`, sorted by message (one check's own order is not §3's; the report sorts). */
function findingsOf(check: Check, commit: HistoryCommit, reader: HistoryReader, gated = true): Finding[] {
  return check(commit, reader, { gated }).findings.map((entry: Finding) => ({ rule: entry.rule, check: entry.check, message: entry.message })).sort(byMessage);
}

const DECLARED = 'add, submit, approve, reject, deprecate, start, finalize, sync, amend, park, resume, assign';
const ANCHOR = '(git-conventions §8, bug-391)';
const AGENT = 'an approval commit (it has an Approver: line) carries no agent trailer (spec-018 §4, git-conventions §7), yet it has';
const NO_NAMED = 'no document it touches is named by its subject';

describe('task-365 AC 6 — GOVERNANCE_CHECKS and VERIFY_WHOLE_HISTORY (spec-020 §7, §8.2)', () => {
  it('GOVERNANCE_CHECKS is §7\'s fourteen { check, rule, since } in §4\'s order, frozen (task-377: subject-id and approver-line last)', () => {
    expect(GOVERNANCE_CHECKS).toEqual([
      { check: 'subject', rule: 'subject', since: '0.4.0' },
      { check: 'bracket', rule: 'bracket', since: '0.4.0' },
      { check: 'body', rule: 'body', since: '0.4.0' },
      { check: 'authority', rule: 'authority', since: '0.4.0' },
      { check: 'state', rule: 'state', since: '0.4.0' },
      { check: 'verb-edge', rule: 'state', since: '0.4.0' },
      { check: 'status-outside-wf', rule: 'state', since: '0.4.0' },
      { check: 'supersedes-pair', rule: 'state', since: '0.4.0' },
      { check: 'approval-agent-trailer', rule: 'body', since: '0.4.0' },
      { check: 'workflow-record-authority', rule: 'body', since: '0.4.0' },
      { check: 'trailer-paragraph', rule: 'body', since: '0.4.0' },
      { check: 'carries-content', rule: 'body', since: '0.4.0' },
      { check: 'subject-id', rule: 'subject', since: '0.4.0' },
      { check: 'approver-line', rule: 'body', since: '0.4.0' },
    ]);
    expect(Object.isFrozen(GOVERNANCE_CHECKS)).toBe(true);
    for (const entry of GOVERNANCE_CHECKS as readonly object[]) expect(Object.keys(entry)).toEqual(['check', 'rule', 'since']);
  });

  it('VERIFY_WHOLE_HISTORY is §8.2\'s warning text, its code included and no `warning: ` prefix', () => {
    expect(VERIFY_WHOLE_HISTORY).toBe(
      'W_VERIFY_WHOLE_HISTORY: no --base and no --introduced-at, so every commit reachable from HEAD is judged and gated; pass --base <rev> to judge a range, or --introduced-at <rev> to report older history without failing',
    );
  });
});

describe('task-365 AC 2 — subject (spec-020 §4.2)', () => {
  const S = (message: string): Finding => finding('subject', 'subject', message);
  const model = governedModel();
  const grammar = model.commit({ subject: 'wf(task) submit t-1' });
  const assign = model.commit({ subject: 'wf(task): assign t-1' });
  const verb = model.commit({ subject: 'wf(task): aprove t-1 [pending → backlog]' });
  const type = model.commit({ subject: 'wf(unicorn): add unicorn-1', files: { 'docs/memory/unicorn/unicorn-1.md': '---\nid: "unicorn-1"\ntype: unicorn\ntitle: "U"\nstatus: draft\n---\n\nBody.\n' } });
  const ids = model.commit({ subject: 'wf(task): submit t-1 t-2' });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: 'wf(task): aprove t-1', parents: [ids.sha, side.sha] });
  const dna = model.commit({ subject: 'wf(dna): set project.name' });
  const other = model.commit({ subject: 'docs: tidy' });
  const valid = model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody(), author: APPROVER });
  const reader = model.reader();

  it.each<[string, HistoryCommit, string]>([
    ['the subject does not match the grammar', grammar, 'not in the wf({type}): {verb} {ids} grammar'],
    ['an assign subject not in its canonical form', assign, 'an assign subject must be `wf({type}): assign release {version} to {ids}`, with no bracket'],
    ['a verb that is not declared', verb, `'aprove' is not one of the declared verbs (${DECLARED})`],
    ['a type memory.yaml does not declare', type, "'unicorn' is not a type of the memory.yaml committed at this commit"],
    ['ids not separated by ", "', ids, "the ids after the verb must be a list separated by ', '"],
    ['a merge with a wf() subject is judged (merges included)', merge, "'aprove' is not one of the declared verbs (" + DECLARED + ')'],
  ])('%s', (_label, commit, message) => {
    expect(findingsOf(checkSubject, commit, reader)).toEqual([S(message)]);
  });

  it.each<[string, HistoryCommit]>([
    ['a wf(dna): commit (a configuration scope)', dna],
    ['an other commit', other],
    ['a canonical subject', valid],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkSubject, commit, reader)).toEqual([]);
  });

  it('AC 3 — the type is read from the first parent\'s memory.yaml: declaring it in the same commit does not count', () => {
    const widened = governedModel();
    const declares = widened.commit({
      subject: 'wf(unicorn): add unicorn-1',
      files: {
        '.wingfoil/memory.yaml': `${MEMORY_YAML}  unicorn:\n    path: "docs/memory/unicorn/{id}.md"\n`,
        'docs/memory/unicorn/unicorn-1.md': '---\nid: "unicorn-1"\ntype: unicorn\ntitle: "U"\nstatus: draft\n---\n\nBody.\n',
      },
    });
    expect(findingsOf(checkSubject, declares, widened.reader())).toEqual([S("'unicorn' is not a type of the memory.yaml committed at this commit")]);
  });
});

describe('task-365 AC 2 — bracket (spec-020 §4.3)', () => {
  const B = (message: string): Finding => finding('bracket', 'bracket', message);
  const model = governedModel();
  const cases: [string, string, string][] = [
    ['add/submit/assign with a bracket', 'wf(task): submit t-1 [draft → pending]', "'submit' carries no bracket"],
    ['a bracket that is not canonical', 'wf(task): approve t-1 [pending -> backlog]', 'the bracket is not canonical: [from → to], with the U+2192 arrow and single spaces, closing the subject'],
    ['no bracket at all', 'wf(task): approve t-1', "'approve' needs a [from → to] bracket"],
    ['a chain under a verb that is not sync', 'wf(task): approve t-1 [pending → backlog → in-progress]', "only 'sync' may chain states; 'approve' brackets one hop"],
    ['deprecate not ending in deprecated', 'wf(task): deprecate t-1 [pending → backlog]', "'deprecate' ends in 'deprecated'"],
    ['amend not [s → s]', 'wf(task): amend t-1 [pending → backlog]', "'amend' brackets the unchanged state, [s → s]"],
    ['park not one hop between two different states', 'wf(task): park t-1 [backlog → backlog]', "'park' brackets one hop between two different states, [from → to]"],
  ];
  const commits = cases.map(([, subject]) => model.commit({ subject, body: approvalBody(), author: APPROVER }));
  const unparsed = model.commit({ subject: 'wf(task): aprove t-1 [pending -> backlog]' });
  const reader = model.reader();

  it.each(cases.map(([label, , message], index) => [label, index, message] as const))('%s', (_label, index, message) => {
    expect(findingsOf(checkBracket, commits[index] as HistoryCommit, reader)).toEqual([B(message)]);
  });

  it('judges nothing when the verb did not parse', () => {
    expect(findingsOf(checkBracket, unparsed, reader)).toEqual([]);
  });
});

describe('task-365 AC 2 — body (spec-020 §4.4, category body)', () => {
  const Y = (message: string): Finding => finding('body', 'body', message);
  const A = approverLine();
  const SUBJECT = 'wf(task): approve t-1 [pending → backlog]';
  const model = governedModel();
  const assign = model.commit({ subject: 'wf(task): assign release v1 to t-1', body: A, author: APPROVER });
  const noApprover = model.commit({ subject: SUBJECT, body: 'Reason: ok.', author: APPROVER });
  const second = model.commit({ subject: SUBJECT, body: `Reason: ok.\n${A}`, author: APPROVER });
  const role = model.commit({ subject: SUBJECT, body: approvalBody('ok.', APPROVER, 'developer'), author: APPROVER });
  const two = model.commit({ subject: SUBJECT, body: `${A}\n${A}\nReason: ok.`, author: APPROVER });
  const noReason = model.commit({ subject: SUBJECT, body: A, author: APPROVER });
  const blank = model.commit({ subject: SUBJECT, body: `${A}\nReason:`, author: APPROVER });
  const twoReasons = model.commit({ subject: SUBJECT, body: `${A}\nReason: a.\nReason: b.`, author: APPROVER });
  const keyCase = model.commit({ subject: SUBJECT, body: `${A}\nreason: a.`, author: APPROVER });
  const parkNone = model.commit({ subject: 'wf(task): park t-1 [in-progress → backlog]' });
  const unparsed = model.commit({ subject: 'wf(task): aprove t-1 [pending → backlog]', body: 'Reason: ok.' });
  const valid = model.commit({ subject: SUBJECT, body: approvalBody(), author: APPROVER });
  const park = model.commit({ subject: 'wf(task): park t-1 [in-progress → backlog]', body: 'Reason: Not now.' });
  const reader = model.reader();
  const DEFECT = 'the Reason: block must not contain a line starting with "Approver:", "Reason:" or "WingFoil-Version:" (dl-067)';

  it.each<[string, HistoryCommit, string[]]>([
    ['assign with an Approver: line', assign, ["'assign' is not an approval: it carries no Approver: line"]],
    ['an approval with no Approver: line', noApprover, ["'approve' needs an Approver: line"]],
    ['the Approver: line not the first body line (it also lands in the Reason: block)', second, ['the Approver: line must be the first body line, as `Approver: Name <email> (role)`', DEFECT]],
    ['an Approver: role that is not approver', role, ["the Approver: role is 'developer', not 'approver'"]],
    ['two Approver: lines', two, ['2 Approver: lines; an approval records one']],
    ['approve with no Reason: line', noReason, ["'approve' needs a Reason: block"]],
    ['a blank Reason: block (dl-067)', blank, ['the Reason: block must not be blank (dl-067)']],
    ['two Reason: lines', twoReasons, ['2 Reason: lines; a commit records one Reason: block', DEFECT]],
    ['a Reason: key not spelled Reason:', keyCase, ['the Reason: key is written `Reason:`']],
    ['park with no Reason: line', parkNone, ["'park' needs a Reason: block"]],
  ])('%s', (_label, commit, messages) => {
    expect(findingsOf(checkBody, commit, reader)).toEqual(messages.map(Y).sort(byMessage));
  });

  it.each<[string, HistoryCommit]>([
    ['a verb that did not parse', unparsed],
    ['a well-formed approval', valid],
    ['a park with its Reason:', park],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkBody, commit, reader)).toEqual([]);
  });
});

describe('task-365 AC 2 / AC 3 — authority (spec-020 §4.4, category authority; dna.yaml at the first parent)', () => {
  const U = (message: string): Finding => finding('authority', 'authority', message);
  const SUBJECT = 'wf(task): approve t-1 [pending → backlog]';
  const NO_ROLE = (email: string): string => `the author <${email}> holds no approver role in team.members (dl-094)`;
  const OTHER = (named: string, author: string): string => `the Approver: line names <${named}>, but <${author}> authored the commit (dl-094)`;

  it('the author holds no approver role', () => {
    const model = governedModel();
    const commit = model.commit({ subject: SUBJECT, body: approvalBody('ok.', DEVELOPER), author: DEVELOPER, files: { [TASK('t-1')]: taskDoc('backlog') } });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([U(NO_ROLE(DEVELOPER.email))]);
  });

  it('the Approver: email differs from the author\'s', () => {
    const model = governedModel();
    const commit = model.commit({ subject: SUBJECT, body: 'Approver: Nobody <nobody@example.invalid> (approver)\nReason: ok.', author: APPROVER });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([U(OTHER('nobody@example.invalid', APPROVER.email))]);
  });

  it('T-6 — the developer authors, the Approver: line names the approver: both findings', () => {
    const model = governedModel();
    const commit = model.commit({ subject: SUBJECT, body: approvalBody('Ready.'), author: DEVELOPER, files: { [TASK('t-1')]: taskDoc('backlog') } });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([U(OTHER(APPROVER.email, DEVELOPER.email)), U(NO_ROLE(DEVELOPER.email))].sort(byMessage));
  });

  it('T-8 — a non-member forges an approval naming another non-member', () => {
    const model = governedModel();
    const commit = model.commit({ subject: SUBJECT, body: 'Approver: Nobody <nobody@example.invalid> (approver)\nReason: Looks fine.', author: STRANGER, files: { [TASK('t-1')]: taskDoc('backlog') } });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([U(OTHER('nobody@example.invalid', STRANGER.email)), U(NO_ROLE(STRANGER.email))].sort(byMessage));
  });

  it('no dna.yaml is committed at the first parent', () => {
    const model = governedModel();
    model.commit({ subject: 'chore: drop dna', files: { '.wingfoil/dna.yaml': null } });
    const commit = model.commit({ subject: SUBJECT, body: approvalBody('x.'), author: APPROVER, files: { [TASK('t-1')]: taskDoc('backlog') } });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([U('no .wingfoil/dna.yaml is committed before this commit, so no approval authority can be established')]);
  });

  it('the dna.yaml of the first parent does not validate (its first issue)', () => {
    const model = governedModel();
    model.commit({ subject: 'chore: broken dna', files: { '.wingfoil/dna.yaml': INVALID_DNA } });
    const commit = model.commit({ subject: 'wf(task): start t-1 [pending → backlog]', body: approvalBody('x.'), author: APPROVER });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([
      U('the .wingfoil/dna.yaml committed before this commit does not validate (Invalid input: expected array, received undefined)'),
    ]);
  });

  it('AC 3 / T-7 — the approver added to team.members in the approving commit itself holds no role yet', () => {
    const model = governedModel({ dna: dnaYaml([{ ...DEVELOPER, roles: ['developer'] }]) });
    const commit = model.commit({ subject: SUBJECT, body: approvalBody('Ready.'), author: APPROVER, files: { [TASK('t-1')]: taskDoc('backlog'), '.wingfoil/dna.yaml': DNA } });
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([U(NO_ROLE(APPROVER.email))]);
  });

  it.each<[string, (model: HistoryModel) => HistoryCommit]>([
    ['a well-formed approval by the approver', (model) => model.commit({ subject: SUBJECT, body: approvalBody(), author: APPROVER })],
    ['an assign with an Approver: line (not an approval)', (model) => model.commit({ subject: 'wf(task): assign release v1 to t-1', body: approverLine(DEVELOPER), author: DEVELOPER })],
    ['a submit (records no approval)', (model) => model.commit({ subject: 'wf(task): submit t-1', author: STRANGER })],
  ])('judges nothing on %s', (_label, build) => {
    const model = governedModel();
    const commit = build(model);
    expect(findingsOf(checkAuthority, commit, model.reader())).toEqual([]);
  });
});

describe('task-365 AC 2 / AC 3 — state (spec-020 §4.5; memory.yaml at the first parent)', () => {
  const T = (message: string): Finding => finding('state', 'state', message);
  const DOC = TASK('t-1');

  it('a gated commit with no memory.yaml at the first parent is a finding; the same commit as history is state not checked', () => {
    const model = new HistoryModel();
    model.commit({ subject: 'chore: team', files: { '.wingfoil/dna.yaml': DNA } });
    model.markBase();
    const early = model.commit({ subject: 'wf(task): add t-1', files: { [DOC]: taskDoc('draft') } });
    const reader = model.reader();
    expect(checkState(early, reader, { gated: true })).toEqual({
      findings: [T('no .wingfoil/memory.yaml is committed at this commit: its state cannot be checked')],
      stateUnchecked: [],
    });
    expect(checkState(early, reader, { gated: false })).toEqual({
      findings: [],
      stateUnchecked: ['no .wingfoil/memory.yaml is committed at this commit: transitions not judged'],
    });
  });

  it('a gated commit whose first parent\'s memory.yaml does not validate', () => {
    const model = governedModel();
    model.commit({ subject: 'chore: broken memory', files: { '.wingfoil/memory.yaml': INVALID_MEMORY_YAML } });
    const commit = model.commit({ subject: 'wf(task): start t-1 [pending → backlog]', files: { [DOC]: taskDoc('backlog') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([
      T('the .wingfoil/memory.yaml committed at this commit does not validate (Invalid input: expected record, received number): its state cannot be checked'),
    ]);
  });

  it('a single-hop bracket that is no edge of the machine', () => {
    const model = governedModel();
    model.commit({ subject: 'docs: set', files: { [DOC]: taskDoc('done') } });
    const commit = model.commit({ subject: 'wf(task): approve t-1 [done → pending]', body: approvalBody('x.'), author: APPROVER, files: { [DOC]: taskDoc('pending') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T("done → pending is not an edge of the 'task' machine at this commit")]);
  });

  it('a park hop that is not a returns edge', () => {
    const model = governedModel();
    model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody(), author: APPROVER, files: { [DOC]: taskDoc('backlog') } });
    const commit = model.commit({ subject: 'wf(task): park t-1 [backlog → in-progress]', body: 'Reason: Not now.', files: { [DOC]: taskDoc('in-progress') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T("backlog → in-progress is not a returns edge of the 'task' machine at this commit")]);
  });

  it('the consistency walk reports a mismatch on the named document', () => {
    const model = governedModel();
    const subject = 'wf(task): approve t-1 [pending → backlog]';
    const commit = model.commit({ subject, body: approvalBody(), author: APPROVER, files: { [DOC]: taskDoc('in-progress') } });
    const reader = model.reader({
      transitionFindings: { [DOC]: [{ kind: 'mismatch', sha: commit.sha, subject, declared: { from: 'pending', to: 'backlog' }, derived: { from: 'pending', to: 'in-progress' } }] as never },
    });
    expect(findingsOf(checkState, commit, reader)).toEqual([T(`${DOC}: the bracket declares pending → backlog, the frontmatter went pending → in-progress`)]);
  });

  it('the consistency walk reports an illegal hop on the named document', () => {
    const model = governedModel();
    const subject = 'wf(task): sync t-1 [pending → draft → backlog]';
    const commit = model.commit({ subject, files: { [DOC]: taskDoc('backlog') } });
    const reader = model.reader({ transitionFindings: { [DOC]: [{ kind: 'illegal-hop', sha: commit.sha, subject, hop: { from: 'draft', to: 'backlog' } }] as never } });
    expect(findingsOf(checkState, commit, reader)).toEqual([T(`${DOC}: the hop draft → backlog is not an edge of the 'task' machine at this commit`)]);
  });

  it('the consistency walk reports a bracket that does not read as a transition', () => {
    const model = governedModel();
    const subject = 'wf(task): start t-1 [pending →]';
    const commit = model.commit({ subject, files: { [DOC]: taskDoc('backlog') } });
    const reader = model.reader({ transitionFindings: { [DOC]: [{ kind: 'unparseable', sha: commit.sha, subject }] as never } });
    expect(findingsOf(checkState, commit, reader)).toEqual([T(`${DOC}: the bracket does not read as a transition`)]);
  });

  it('a document the subject does not name, whose status the commit changed (T-13)', () => {
    const model = governedModel();
    model.commit({ subject: 'wf(task): add t-2', files: { [TASK('t-2')]: taskDoc('draft', '', 't-2') } });
    const commit = model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody(), author: APPROVER, files: { [DOC]: taskDoc('backlog'), [TASK('t-2')]: taskDoc('pending', '', 't-2') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T(`${TASK('t-2')}: the subject does not name it, yet its status went draft → pending`)]);
  });

  it('assign that changed status', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'wf(task): assign release v1 to t-1', files: { [DOC]: taskDoc('backlog') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T(`${DOC}: 'assign' never changes status, yet it went pending → backlog`)]);
  });

  it('add leaving a state other than the machine\'s first', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'wf(task): add t-3', files: { [TASK('t-3')]: taskDoc('pending', '', 't-3') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T(`${TASK('t-3')}: 'add' leaves it in the initial state 'draft', not 'pending'`)]);
  });

  it('submit moving along no edge', () => {
    const model = governedModel();
    model.commit({ subject: 'docs: set', files: { [DOC]: taskDoc('backlog') } });
    const commit = model.commit({ subject: 'wf(task): submit t-1', files: { [DOC]: taskDoc('done') } });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T(`${DOC}: 'submit' moved it backlog → done, not an edge of the 'task' machine at this commit`)]);
  });

  it('AC 3 / T-22 — a state added to memory.yaml and used in the same commit is judged against the parent\'s machine', () => {
    const model = new HistoryModel();
    model.commit({ subject: 'chore: configure wingfoil', files: { '.wingfoil/memory.yaml': MEMORY_YAML, '.wingfoil/dna.yaml': DNA } });
    model.commit({ subject: 'wf(task): add t-1', files: { [DOC]: taskDoc('draft') } });
    model.markBase();
    const commit = model.commit({
      subject: 'wf(task): submit t-1',
      files: { '.wingfoil/memory.yaml': MEMORY_YAML.replace('[draft, pending,', '[draft, submitted, pending,'), [DOC]: taskDoc('submitted') },
    });
    expect(findingsOf(checkState, commit, model.reader())).toEqual([T(`${DOC}: 'submit' moved it draft → submitted, not an edge of the 'task' machine at this commit`)]);
  });

  it('state not checked: no document the commit touches is named by its subject', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody(), author: APPROVER });
    expect(checkState(commit, model.reader(), { gated: true })).toEqual({ findings: [], stateUnchecked: [NO_NAMED] });
  });

  it('state not checked: the type has no machine', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'wf(unicorn): add unicorn-1', files: { 'docs/memory/unicorn/unicorn-1.md': '---\nid: "unicorn-1"\ntype: unicorn\ntitle: "U"\nstatus: draft\n---\n\nBody.\n' } });
    expect(checkState(commit, model.reader(), { gated: true })).toEqual({
      findings: [],
      stateUnchecked: ["no machine for 'unicorn' in the .wingfoil/memory.yaml at this commit: transitions not judged"],
    });
  });

  it('judges nothing on an other commit', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'docs: tidy', files: { [DOC]: taskDoc('backlog') } });
    expect(checkState(commit, model.reader(), { gated: true })).toEqual({ findings: [], stateUnchecked: [] });
  });
});

describe('task-365 AC 2 — verb-edge (spec-020 §4.6, category state)', () => {
  const V = (message: string): Finding => finding('state', 'verb-edge', message);
  const model = governedModel();
  const approve = model.commit({ subject: 'wf(task): approve t-1 [pending → draft]', body: approvalBody('x.'), author: APPROVER });
  const start = model.commit({ subject: 'wf(task): start t-1 [approved → done]' });
  const finalize = model.commit({ subject: 'wf(task): finalize t-1 [in-progress → in-review]' });
  const reject = model.commit({ subject: 'wf(task): reject t-1 [pending → backlog]', body: approvalBody('x.'), author: APPROVER });
  const rejected = model.commit({ subject: 'wf(task): reject t-1 [in-review → in-progress]', body: approvalBody('Fix it.'), author: APPROVER });
  const cited = model.commit({ subject: 'wf(task): sync t-1 [in-review → in-progress]', body: `Follows the reject ${rejected.sha.slice(0, 12)}.` });
  const bare = model.commit({ subject: 'wf(task): sync t-1 [in-review → in-progress]' });
  const legal = model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody(), author: APPROVER });
  const reader = model.reader();

  it.each<[string, HistoryCommit, string]>([
    ['approve on no forward edge', approve, "'approve' moves along a forward edge; pending → draft is a reject edge of the 'task' machine"],
    ['start into the last state', start, "'start' moves along a forward edge not into the last state 'done' (that is 'finalize'); approved → done is a forward edge of the 'task' machine"],
    ['finalize not into the last state', finalize, "'finalize' moves along the forward edge into the last state 'done'; in-progress → in-review is a forward edge of the 'task' machine"],
    ['reject on no gates reject edge', reject, "'reject' moves along a gates reject edge; pending → backlog is a forward edge of the 'task' machine"],
    ['T-15 — a sync along a reject edge with no reject commit cited', bare, "in-review → in-progress is a reject edge of the 'task' machine: the body must cite the approver's reject commit by sha (dl-061 B.1)"],
  ])('%s', (_label, commit, message) => {
    expect(findingsOf(checkVerbEdge, commit, reader)).toEqual([V(message)]);
  });

  it.each<[string, HistoryCommit]>([
    ['T-15 — the same sync citing the reject commit by sha', cited],
    ['an approve along the forward edge', legal],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkVerbEdge, commit, reader)).toEqual([]);
  });

  it('a named document gone at HEAD whose bracket differs from its frontmatter before and after', () => {
    const gone = governedModel();
    gone.commit({ subject: 'wf(task): add t-4', files: { [TASK('t-4')]: taskDoc('draft', '', 't-4') } });
    const commit = gone.commit({ subject: 'wf(task): submit t-4 [draft → backlog]', files: { [TASK('t-4')]: taskDoc('pending', '', 't-4') } });
    gone.commit({ subject: 'chore: drop t-4', files: { [TASK('t-4')]: null } });
    expect(findingsOf(checkVerbEdge, commit, gone.reader())).toEqual([V(`${TASK('t-4')} (gone at HEAD): the bracket declares draft → backlog, the frontmatter went draft → pending`)]);
  });
});

describe('task-365 AC 2 / AC 3 — status-outside-wf (spec-020 §4.7, category state)', () => {
  const O = (path: string, from: string, to: string): Finding =>
    finding('state', 'status-outside-wf', `${path}: its status went ${from} → ${to} in a commit that is not a wf() Memory operation (dl-139)`);
  const DOC = TASK('t-1');

  it.each<[string, string, Record<string, string | null>, Finding[]]>([
    ['T-9 — a hand commit changing a status', 'docs: tidy', { [DOC]: taskDoc('backlog') }, [O(DOC, 'pending', 'backlog')]],
    ['T-10 — a configuration scope is an other commit', 'wf(dna): set project.name', { [DOC]: taskDoc('backlog') }, [O(DOC, 'pending', 'backlog')]],
    ['an added Memory document: (none) before', 'docs: seed t-5', { [TASK('t-5')]: taskDoc('draft', '', 't-5') }, [O(TASK('t-5'), '(none)', 'draft')]],
    ['task-377 AC 1 — a deletion is judged: (none) after (bug-319)', 'docs: drop t-1', { [DOC]: null }, [O(DOC, 'pending', '(none)')]],
    ['a body edit that keeps the status', 'docs: reword', { [DOC]: taskDoc('pending', 'More.') }, []],
  ])('%s', (_label, subject, files, expected) => {
    const model = governedModel();
    const commit = model.commit({ subject, files });
    expect(findingsOf(checkStatusOutsideWf, commit, model.reader())).toEqual(expected);
  });

  it('judges nothing on a Memory wf() commit', () => {
    const model = governedModel();
    const commit = model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody(), author: APPROVER, files: { [DOC]: taskDoc('backlog') } });
    expect(findingsOf(checkStatusOutsideWf, commit, model.reader())).toEqual([]);
  });

  it('task-377 AC 1 — the deletion of a non-Memory .md under the content roots, and of a Memory-shaped file outside them: no finding', () => {
    const model = governedModel();
    model.commit({ subject: 'docs: seed', files: { 'docs/memory/task/readme.md': 'No frontmatter.\n', 'drafts/t-7.md': taskDoc('draft', '', 't-7') } });
    const readme = model.commit({ subject: 'docs: drop the readme', files: { 'docs/memory/task/readme.md': null } });
    const draft = model.commit({ subject: 'docs: drop the draft', files: { 'drafts/t-7.md': null } });
    const reader = model.reader();
    expect(findingsOf(checkStatusOutsideWf, readme, reader)).toEqual([]);
    expect(findingsOf(checkStatusOutsideWf, draft, reader)).toEqual([]);
  });

  it('task-377 AC 1 — a Memory document deleted by a merge is not judged (spec-020 §0, dl-241 (b))', () => {
    const model = governedModel();
    const tip = model.commit({ subject: 'docs: note', files: { 'notes.md': 'a\n' } });
    const side = model.commit({ subject: 'docs: side', files: { 'side.md': 'b\n' }, detached: true, parents: [tip.sha] });
    const merge = model.commit({ subject: "Merge branch 'side'", parents: [tip.sha, side.sha], files: { [DOC]: null } });
    expect(findingsOf(checkStatusOutsideWf, merge, model.reader())).toEqual([]);
  });

  it('judges nothing on a merge, whatever it changes', () => {
    const model = governedModel();
    const tip = model.commit({ subject: 'docs: note', files: { 'notes.md': 'a\n' } });
    const side = model.commit({ subject: 'docs: side', files: { 'side.md': 'b\n' }, detached: true, parents: [tip.sha] });
    const merge = model.commit({ subject: "Merge branch 'side'", parents: [tip.sha, side.sha], files: { [DOC]: taskDoc('backlog') } });
    expect(findingsOf(checkStatusOutsideWf, merge, model.reader())).toEqual([]);
  });

  it('AC 3 — a type declared in the same commit as the document it adds is not a Memory document yet (the parent\'s types)', () => {
    const model = governedModel();
    const commit = model.commit({
      subject: 'docs: start notes',
      files: {
        '.wingfoil/memory.yaml': `${MEMORY_YAML}  note:\n    path: "docs/memory/note/{id}.md"\n    states:\n      sequence: [draft, done]\n`,
        'docs/memory/note/n-1.md': '---\nid: "n-1"\ntype: note\ntitle: "N"\nstatus: draft\n---\n\nBody.\n',
      },
    });
    expect(findingsOf(checkStatusOutsideWf, commit, model.reader())).toEqual([]);
  });
});

describe('task-365 AC 2 — supersedes-pair (spec-020 §4.8, category state)', () => {
  const P = (message: string): Finding => finding('state', 'supersedes-pair', message);

  function approved(supersedes: string): { model: HistoryModel; approve: HistoryCommit } {
    const model = governedModel();
    model.commit({ subject: 'wf(adr): add a-0', files: { [ADR('a-0')]: adrDoc('a-0', 'accepted'), [ADR('a-1')]: adrDoc('a-1', 'pending', supersedes) } });
    const approve = model.commit({ subject: 'wf(adr): approve a-1 [pending → accepted]', body: approvalBody('Yes.'), author: APPROVER, files: { [ADR('a-1')]: adrDoc('a-1', 'accepted', supersedes) } });
    return { model, approve };
  }

  it('T-16 — the target is not superseded at HEAD: the finding names the finalize to run', () => {
    const { model, approve } = approved('a-0');
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([
      P(
        `${ADR('a-1')}: approved into 'accepted' with supersedes: a-0, but a-0 is 'accepted' at HEAD, not 'superseded': complete the pair with \`wf(adr): finalize a-0 [accepted → superseded]\`, Reason: superseded by a-1 (its supersedes: field), approved in ${approve.sha}.`,
      ),
    ]);
  });

  it('the target is missing at HEAD: the bracket starts from the approved state', () => {
    const { model, approve } = approved('a-9');
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([
      P(
        `${ADR('a-1')}: approved into 'accepted' with supersedes: a-9, but a-9 is missing at HEAD, not 'superseded': complete the pair with \`wf(adr): finalize a-9 [accepted → superseded]\`, Reason: superseded by a-1 (its supersedes: field), approved in ${approve.sha}.`,
      ),
    ]);
  });

  it('T-16 — no finding once the pair is complete at HEAD', () => {
    const { model, approve } = approved('a-0');
    model.commit({ subject: 'wf(adr): finalize a-0 [accepted → superseded]', body: `Reason: superseded by a-1 (its supersedes: field), approved in ${approve.sha}.`, files: { [ADR('a-0')]: adrDoc('a-0', 'superseded') } });
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([]);
  });

  it('judges nothing on an approve with no supersedes:', () => {
    const { model, approve } = approved('');
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([]);
  });

  // task-377 AC 2 (bug-319 item 2, D1 (a)): the pair is judged by what followed the approve.
  const DEPRECATED = (approve: HistoryCommit): Finding =>
    P(
      `${ADR('a-1')}: approved into 'accepted' with supersedes: a-0, but a-0 is 'deprecated' at HEAD, not 'superseded': complete the pair with \`wf(adr): finalize a-0 [deprecated → superseded]\`, Reason: superseded by a-1 (its supersedes: field), approved in ${approve.sha}.`,
    );

  it('task-377 AC 2 / T-43 — the target finalized into superseded after the approve, deprecated later: no finding', () => {
    const { model, approve } = approved('a-0');
    model.commit({ subject: 'wf(adr): finalize a-0 [accepted → superseded]', body: `Reason: superseded by a-1 (its supersedes: field), approved in ${approve.sha}.`, files: { [ADR('a-0')]: adrDoc('a-0', 'superseded') } });
    model.commit({ subject: 'wf(adr): deprecate a-0 [superseded → deprecated]', body: 'Reason: Retired.', files: { [ADR('a-0')]: adrDoc('a-0', 'deprecated') } });
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([]);
  });

  it('task-377 AC 2 / T-43 — the target deprecated with no supersede after the approve: the §4.8 finding, \'deprecated\' at HEAD', () => {
    const { model, approve } = approved('a-0');
    model.commit({ subject: 'wf(adr): deprecate a-0 [accepted → deprecated]', body: 'Reason: Retired.', files: { [ADR('a-0')]: adrDoc('a-0', 'deprecated') } });
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([DEPRECATED(approve)]);
  });

  it('task-377 AC 2 — a target that entered superseded only before the approve, deprecated since: the finding', () => {
    const model = governedModel();
    model.commit({ subject: 'wf(adr): add a-0', files: { [ADR('a-0')]: adrDoc('a-0', 'accepted'), [ADR('a-1')]: adrDoc('a-1', 'pending', 'a-0') } });
    model.commit({ subject: 'wf(adr): finalize a-0 [accepted → superseded]', body: 'Reason: early.', files: { [ADR('a-0')]: adrDoc('a-0', 'superseded') } });
    const approve = model.commit({ subject: 'wf(adr): approve a-1 [pending → accepted]', body: approvalBody('Yes.'), author: APPROVER, files: { [ADR('a-1')]: adrDoc('a-1', 'accepted', 'a-0') } });
    model.commit({ subject: 'wf(adr): deprecate a-0 [superseded → deprecated]', body: 'Reason: Retired.', files: { [ADR('a-0')]: adrDoc('a-0', 'deprecated') } });
    expect(findingsOf(checkSupersedesPair, approve, model.reader())).toEqual([DEPRECATED(approve)]);
  });
});

describe('task-365 AC 2 — approval-agent-trailer (spec-020 §4.9, category body)', () => {
  const G = (tail: string): Finding => finding('body', 'approval-agent-trailer', `${AGENT} ${tail}`);
  const model = governedModel();
  const other = model.commit({ subject: 'chore: note', body: `${approverLine()}\nCo-Authored-By: Claude <noreply@anthropic.com>`, author: APPROVER });
  const amend = model.commit({ subject: 'wf(task): amend t-1 [pending → pending]', body: `${approvalBody('A fix.')}\n\nAI-Model: m-1`, author: APPROVER, files: { [TASK('t-1')]: taskDoc('pending', 'A fix.') } });
  const rekey = model.commit({
    subject: 'workflow: rekey p-1 a.old a.new',
    body: `${approvalBody('Renamed.')}\n\nWingFoil-Instance: p-1\nCo-Authored-By: Claude <noreply@anthropic.com>\nco-authored-by: Claude <noreply@anthropic.com>`,
    author: APPROVER,
  });
  const lower = model.commit({ subject: 'chore: lower', body: 'approver: Ada Approver <approver@example.invalid> (approver)\nAI-Model: m-1', author: APPROVER });
  const submit = model.commit({ subject: 'wf(task): add t-2', body: 'Co-Authored-By: Claude <noreply@anthropic.com>\nAI-Model: m-1', files: { [TASK('t-2')]: taskDoc('draft', '', 't-2') } });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: "Merge branch 'side'", body: `${approverLine()}\nCo-Authored-By: Claude <noreply@anthropic.com>`, parents: [submit.sha, side.sha] });
  const reader = model.reader();

  it.each<[string, HistoryCommit, Finding[]]>([
    ['T-17 — an other commit with Approver: and Co-Authored-By:', other, [G('a Co-Authored-By: line')]],
    ['T-17 — an amend with AI-Model:', amend, [G('an AI-Model: line')]],
    ['T-17 — a workflow: rekey record with Co-Authored-By: twice: the key as written, the second numbered', rekey, [G('a Co-Authored-By: line'), G('a co-authored-by: line (occurrence 2)')].sort(byMessage)],
    ['an approver: line in any letter case', lower, [G('an AI-Model: line')]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkApprovalAgentTrailer, commit, reader)).toEqual(expected);
  });

  it.each<[string, HistoryCommit]>([
    ['T-18 — a commit with agent trailers and no Approver: line', submit],
    ['T-19 — a merge with Approver: and Co-Authored-By: (non-merge only)', merge],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkApprovalAgentTrailer, commit, reader)).toEqual([]);
  });
});

describe('task-365 AC 2 — workflow-record-authority (spec-020 §4.10, categories body and authority)', () => {
  const model = governedModel();
  const finalize = model.commit({
    subject: 'workflow: finalize p-1 rc.go',
    body: `${approverLine(DEVELOPER, 'developer')}\n\nWingFoil-Phase: rc.go completed\nWingFoil-Instance: p-1`,
    author: DEVELOPER,
  });
  const adopt = model.commit({ subject: 'workflow: adopt p-1 s.one task:t-1', body: 'Approver: Nobody <nobody@example.invalid> (approver)\n\nWingFoil-Instance: p-1', author: APPROVER });
  const rekey = model.commit({ subject: 'workflow: rekey p-1 a b', body: `Reason: x\n${approverLine()}`, author: APPROVER });
  const notRecord = model.commit({ subject: 'chore: finalize', body: approverLine(DEVELOPER, 'developer') });
  const unapproved = model.commit({ subject: 'workflow: finalize p-1 rc.ship', body: 'WingFoil-Phase: rc.ship completed\nWingFoil-Instance: p-1' });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: 'workflow: finalize p-1 rc.go', body: approverLine(DEVELOPER, 'developer'), parents: [unapproved.sha, side.sha], author: DEVELOPER });
  const reader = model.reader();

  it.each<[string, HistoryCommit, Finding[]]>([
    [
      'T-20 — a finalize record whose Approver: names a developer, authored by the developer',
      finalize,
      [finding('body', 'workflow-record-authority', "the Approver: role is 'developer', not 'approver'"), finding('authority', 'workflow-record-authority', `the author <${DEVELOPER.email}> holds no approver role in team.members (dl-094)`)].sort(byMessage),
    ],
    ['an adopt record whose Approver: names another email', adopt, [finding('authority', 'workflow-record-authority', `the Approver: line names <nobody@example.invalid>, but <${APPROVER.email}> authored the commit (dl-094)`)]],
    ['a rekey record whose Approver: line is not the first body line', rekey, [finding('body', 'workflow-record-authority', 'the Approver: line must be the first body line, as `Approver: Name <email> (role)`')]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkWorkflowRecordAuthority, commit, reader)).toEqual(expected);
  });

  it.each<[string, HistoryCommit]>([
    ['a commit that is no workflow: record', notRecord],
    ['a workflow: record with no Approver: line', unapproved],
    ['a merge', merge],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkWorkflowRecordAuthority, commit, reader)).toEqual([]);
  });
});

describe('task-365 AC 2 — trailer-paragraph (spec-020 §4.11, category body)', () => {
  const model = governedModel();
  const split = model.commit({ subject: 'chore: wire', body: 'WingFoil-Instance: p-1\nwingfoil-step: s.one\nWingFoil-Instance: p-2\n\nWingFoil-Version: 0.4.0' });
  const final = model.commit({ subject: 'chore: wire', body: 'Prose.\n\nWingFoil-Instance: p-1\nWingFoil-Step: s.one\nWingFoil-Version: 0.4.0' });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: "Merge branch 'side'", body: 'WingFoil-Instance: p-1\n\nWingFoil-Version: 0.4.0', parents: [final.sha, side.sha] });
  const reader = model.reader();

  it('T-21 — one finding per distinct WingFoil-* key before the final paragraph, first spelling kept, in the order written', () => {
    expect(checkTrailerParagraph(split, reader, { gated: true }).findings.map((entry: Finding) => ({ rule: entry.rule, check: entry.check, message: entry.message }))).toEqual([
      finding('body', 'trailer-paragraph', `a WingFoil-Instance: line sits outside the commit's final paragraph, where the workflow deduction does not read it ${ANCHOR}`),
      finding('body', 'trailer-paragraph', `a wingfoil-step: line sits outside the commit's final paragraph, where the workflow deduction does not read it ${ANCHOR}`),
    ]);
  });

  it.each<[string, HistoryCommit]>([
    ['every WingFoil-* line in the final paragraph', final],
    ['a merge', merge],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkTrailerParagraph, commit, reader)).toEqual([]);
  });
});

describe('task-378 AC 5 — body: a recorded Reason: block that states nothing (spec-020 §4.4\'s dl-067 row, spec-008 §2\'s sixth case)', () => {
  const PLACEHOLDER = 'the Reason: block must state a reason: it holds no word, or only a <placeholder> (dl-067)';
  const SUBJECT = 'wf(task): approve t-1 [pending → backlog]';
  const model = governedModel();
  const token = model.commit({ subject: SUBJECT, body: approvalBody('<x>'), author: APPROVER, files: { [TASK('t-1')]: taskDoc('backlog') } });
  const dots = model.commit({ subject: 'wf(task): park t-1 [in-progress → backlog]', body: 'Reason: ...' });
  const words = model.commit({ subject: SUBJECT, body: approvalBody('<a> and <b>'), author: APPROVER });
  const reader = model.reader();

  it('a hand approve whose reason is the one token <x>: one body finding with the placeholder refusal', () => {
    expect(findingsOf(checkBody, token, reader)).toEqual([finding('body', 'body', PLACEHOLDER)]);
  });

  it('a hand park whose reason holds no word (...): the same body finding', () => {
    expect(findingsOf(checkBody, dots, reader)).toEqual([finding('body', 'body', PLACEHOLDER)]);
  });

  it('two tokens with a word between them state a reason: no finding', () => {
    expect(findingsOf(checkBody, words, reader)).toEqual([]);
  });
});

// task-366 AC 8 (red-first; `bug-438`, design D10; `spec-020` §7 as amended): the three summary lines name what their
// commit count counts — "on <m> commits with a finding" / "with an entry" — and a line whose count is 0 drops its commit
// count and its count list. The E_VERIFY_FINDINGS reason keeps its words.
describe('task-365 AC 6 / AC 7 — the console form and the E_VERIFY_FINDINGS reason (spec-020 §7, §8.2)', () => {
  const H = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const I = 'c'.repeat(40);
  const S0 = 'd'.repeat(40);
  const S1 = 'e'.repeat(40);
  const SUBJECT = 'wf(task): approve t-1 [pending → backlog]';
  const M1 = 'the Approver: line names <approver@example.invalid>, but <developer@example.invalid> authored the commit (dl-094)';
  const M2 = 'the author <developer@example.invalid> holds no approver role in team.members (dl-094)';
  const M3 = `a WingFoil-Instance: line sits outside the commit's final paragraph, where the workflow deduction does not read it ${ANCHOR}`;
  const CHECKS_LINE =
    'checks: subject 0.4.0, bracket 0.4.0, body 0.4.0, authority 0.4.0, state 0.4.0, verb-edge 0.4.0, status-outside-wf 0.4.0, supersedes-pair 0.4.0, approval-agent-trailer 0.4.0, workflow-record-authority 0.4.0, trailer-paragraph 0.4.0, carries-content 0.4.0, subject-id 0.4.0, approver-line 0.4.0';
  const UNCHECKED_TAIL = '(history with no machine, no named document, a document gone at HEAD, or a revision that does not parse or is in a newer format)';

  const failing = (): GovernanceReport =>
    ({
      head: H,
      base: B,
      introducedAt: I,
      checks: GOVERNANCE_CHECKS.map((entry: { check: string; rule: string; since: string }) => ({ ...entry })),
      commits: { range: 3, memory: 2, other: 1, gated: 2 },
      findings: [
        { sha: S0, subject: 'wf(task): submit t-1', rule: 'body', check: 'trailer-paragraph', message: M3, gated: false },
        { sha: S1, subject: SUBJECT, rule: 'authority', check: 'authority', message: M1, gated: true },
        { sha: S1, subject: SUBJECT, rule: 'authority', check: 'authority', message: M2, gated: true },
      ],
      stateUnchecked: [{ sha: S0, subject: 'wf(task): submit t-1', reason: NO_NAMED }],
      verdict: 'fail',
    }) as unknown as GovernanceReport;

  const passing = (): GovernanceReport =>
    ({
      head: H,
      base: null,
      introducedAt: null,
      checks: GOVERNANCE_CHECKS.map((entry: { check: string; rule: string; since: string }) => ({ ...entry })),
      commits: { range: 1, memory: 1, other: 0, gated: 1 },
      findings: [],
      stateUnchecked: [],
      verdict: 'pass',
    }) as unknown as GovernanceReport;

  /** The rendered text without one trailing newline (the registrar's line ending is not §7's concern). */
  const rendered = (report: GovernanceReport): string => renderVerifyConsole(report).replace(/\n$/, '');

  it('a failing report: the header with the range and the introduction, the checks line, both blocks, the three summary lines', () => {
    expect(rendered(failing())).toBe(
      [
        `wingfoil verify: 2 wf() commits and 1 other commits in ${B}..HEAD (2 gated; introduced at ${I})`,
        CHECKS_LINE,
        'FAIL — gated:',
        `  ${S1} authority/authority: ${M1}`,
        `      ${SUBJECT}`,
        `  ${S1} authority/authority: ${M2}`,
        `      ${SUBJECT}`,
        'history — reported, not failing:',
        `  ${S0} body/trailer-paragraph: ${M3}`,
        '      wf(task): submit t-1',
        'gated: 2 findings on 1 commits with a finding (authority 2)',
        'history: 1 findings on 1 commits with a finding (body 1)',
        `state not checked: 1 entries on 1 commits with an entry ${UNCHECKED_TAIL}`,
      ].join('\n'),
    );
  });

  it('a passing whole-history report: `HEAD` and "every commit gated"; both blocks and the empty count lists omitted', () => {
    expect(rendered(passing())).toBe(
      [
        'wingfoil verify: 1 wf() commits and 0 other commits in HEAD (1 gated; every commit gated)',
        CHECKS_LINE,
        'gated: 0 findings',
        'history: 0 findings',
        `state not checked: 0 entries ${UNCHECKED_TAIL}`,
      ].join('\n'),
    );
  });

  it('verifyFindingsMessage counts the gated findings only, by rule', () => {
    expect(verifyFindingsMessage(failing())).toBe('E_VERIFY_FINDINGS: 2 findings on 1 commits fail the governance check (authority 2)');
  });
});

/** task-377: the fixture's `memory.yaml` with a `bug` type beside `task` and `adr` (a reject edge `in-review → in-progress`). */
const BUG_MEMORY_YAML = `${MEMORY_YAML}  bug:
    path: "docs/memory/bug/{id}.md"
    states:
      sequence: [draft, open, in-progress, in-review, closed]
      gates:
        in-review: { reject: in-progress }
`;
const BUG = (id: string): string => `docs/memory/bug/${id}.md`;
const bugDoc = (id: string, status: string, body = 'Body.'): string => ['---', `id: "${id}"`, 'type: bug', `title: "Bug ${id}"`, `status: ${status}`, '---', '', body, ''].join('\n');
/** A task document whose frontmatter lists `bugs` (`bug:`, the field `dev-loop`'s `bug.sync_state` iterates). */
const linkedTaskDoc = (id: string, status: string, bugs: readonly string[]): string =>
  ['---', `id: "${id}"`, 'type: task', `title: "Task ${id}"`, `status: ${status}`, `bug: [${bugs.join(', ')}]`, '---', '', 'Body.', ''].join('\n');

describe("task-377 AC 3 — verb-edge: a sync's cited reject must be of the synced element (spec-020 §4.6's sixth row, bug-319 item 3, D2 (a))", () => {
  const V = (message: string): Finding => finding('state', 'verb-edge', message);
  const SIXTH = (id: string): string =>
    `in-review → in-progress is a reject edge of the 'bug' machine: no reject commit the body cites is of ${id} or of an element that lists it (dl-061 B.1, bug-319)`;
  const FIFTH = "in-review → in-progress is a reject edge of the 'bug' machine: the body must cite the approver's reject commit by sha (dl-061 B.1)";
  const model = governedModel({ memoryYaml: BUG_MEMORY_YAML });
  model.commit({
    subject: 'docs: seed',
    files: {
      [TASK('t-1')]: linkedTaskDoc('t-1', 'in-review', ['b-1']),
      [TASK('t-2')]: taskDoc('in-review', '', 't-2'),
      [TASK('t-3')]: linkedTaskDoc('t-3', 'in-review', ['b-1-slug']),
      [BUG('b-1')]: bugDoc('b-1', 'in-review'),
    },
  });
  const reject = (subject: string, files: Record<string, string>): HistoryCommit => model.commit({ subject, body: approvalBody('Fix it.'), author: APPROVER, files });
  const ofT1 = reject('wf(task): reject t-1 [in-review → in-progress]', { [TASK('t-1')]: linkedTaskDoc('t-1', 'in-progress', ['b-1']) });
  const ofT2 = reject('wf(task): reject t-2 [in-review → in-progress]', { [TASK('t-2')]: taskDoc('in-progress', '', 't-2') });
  const ofT3 = reject('wf(task): reject t-3 [in-review → in-progress]', { [TASK('t-3')]: linkedTaskDoc('t-3', 'in-progress', ['b-1-slug']) });
  const ofB1 = reject('wf(bug): reject b-1 [in-review → in-progress]', { [BUG('b-1')]: bugDoc('b-1', 'in-progress') });
  const sync = (body: string): HistoryCommit => model.commit({ subject: 'wf(bug): sync b-1 [in-review → in-progress]', body });
  const cite = (commit: HistoryCommit): string => commit.sha.slice(0, 12);
  const viaTask = sync(`Follows the reject ${cite(ofT1)} of t-1.`);
  const viaOther = sync(`Follows the reject ${cite(ofT2)} of t-2.`);
  const own = sync(`Follows the reject ${cite(ofB1)} of b-1.`);
  const viaLonger = sync(`Follows the reject ${cite(ofT3)} of t-3.`);
  const oneOfTwo = sync(`Follows ${cite(ofT2)} and ${cite(ofT1)}.`);
  const unknown = sync('Follows the reject deadbeefdead.');
  const reader = model.reader();

  it.each<[string, HistoryCommit, Finding[]]>([
    ['T-44 — citing a reject of t-2, whose document lists no b-1: the sixth row, naming b-1', viaOther, [V(SIXTH('b-1'))]],
    ['a hex token that names no commit: no reject cited, the fifth row as today', unknown, [V(FIFTH)]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkVerbEdge, commit, reader)).toEqual(expected);
  });

  it.each<[string, HistoryCommit]>([
    ["T-44 — citing the reject of t-1, whose bug: lists b-1 (dev-loop's task reject with linked bugs)", viaTask],
    ['T-44 — citing the reject of b-1 itself', own],
    ['citing the reject of t-3, whose bug: lists b-1-slug (b-1 is its short form)', viaLonger],
    ['citing two rejects, one of an element that lists b-1', oneOfTwo],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkVerbEdge, commit, reader)).toEqual([]);
  });
});

/**
 * task-377 AC 3 after the review reject (`da98ade0a`, red-first; `bug-319` item 3, `spec-020` §4.6's sixth row, D2 (a)):
 * the same citations with this repository's id shape — `task-<n>-<slug>` and `bug-<n>-<slug>` documents carrying
 * `type: task` / `type: bug` — so a citation of another element of the same type is not mistaken for one of the synced
 * element. Pins the behaviour only: which frontmatter values count is the green's. Expected red: no finding today on
 * the citation of task-2-beta, of bug-2-two, and on the task's sync citing task-2-beta's reject.
 */
describe("task-377 AC 3 — verb-edge with real-shaped ids: a reject of another element of the same type is no citation (spec-020 §4.6's sixth row, bug-319 item 3)", () => {
  const V = (message: string): Finding => finding('state', 'verb-edge', message);
  const SIXTH = (machine: string, id: string): string =>
    `in-review → in-progress is a reject edge of the '${machine}' machine: no reject commit the body cites is of ${id} or of an element that lists it (dl-061 B.1, bug-319)`;
  const model = governedModel({ memoryYaml: BUG_MEMORY_YAML });
  model.commit({
    subject: 'docs: seed',
    files: {
      [TASK('task-1-alpha')]: linkedTaskDoc('task-1-alpha', 'in-review', ['bug-1-one']),
      [TASK('task-2-beta')]: taskDoc('in-review', '', 'task-2-beta'),
      [BUG('bug-1-one')]: bugDoc('bug-1-one', 'in-review'),
      [BUG('bug-2-two')]: bugDoc('bug-2-two', 'in-review'),
    },
  });
  const reject = (subject: string, files: Record<string, string>): HistoryCommit => model.commit({ subject, body: approvalBody('Fix it.'), author: APPROVER, files });
  const ofT1 = reject('wf(task): reject task-1-alpha [in-review → in-progress]', { [TASK('task-1-alpha')]: linkedTaskDoc('task-1-alpha', 'in-progress', ['bug-1-one']) });
  const ofT2 = reject('wf(task): reject task-2-beta [in-review → in-progress]', { [TASK('task-2-beta')]: taskDoc('in-progress', '', 'task-2-beta') });
  const ofB1 = reject('wf(bug): reject bug-1-one [in-review → in-progress]', { [BUG('bug-1-one')]: bugDoc('bug-1-one', 'in-progress') });
  const ofB2 = reject('wf(bug): reject bug-2-two [in-review → in-progress]', { [BUG('bug-2-two')]: bugDoc('bug-2-two', 'in-progress') });
  const cite = (commit: HistoryCommit): string => commit.sha.slice(0, 12);
  const sync = (body: string): HistoryCommit => model.commit({ subject: 'wf(bug): sync bug-1-one [in-review → in-progress]', body });
  const viaTask = sync(`Follows the reject ${cite(ofT1)} of task-1-alpha.`);
  const viaOther = sync(`Follows the reject ${cite(ofT2)} of task-2-beta.`);
  const own = sync(`Follows the reject ${cite(ofB1)} of bug-1-one.`);
  const viaOtherBug = sync(`Follows the reject ${cite(ofB2)} of bug-2-two.`);
  const taskSync = (body: string): HistoryCommit => model.commit({ subject: 'wf(task): sync task-1-alpha [in-review → in-progress]', body });
  const taskViaOther = taskSync(`Follows the reject ${cite(ofT2)} of task-2-beta.`);
  const taskOwn = taskSync(`Follows the reject ${cite(ofT1)} of task-1-alpha.`);
  const reader = model.reader();

  it.each<[string, HistoryCommit, Finding[]]>([
    ['the T-44 twin — a sync of bug-1-one citing the reject of task-2-beta, whose document lists no bug-1-one: the sixth row, naming bug-1-one', viaOther, [V(SIXTH('bug', 'bug-1-one'))]],
    ['a sync of bug-1-one citing the reject of bug-2-two, another bug: the sixth row, naming bug-1-one', viaOtherBug, [V(SIXTH('bug', 'bug-1-one'))]],
    ['a wf(task): sync of task-1-alpha citing the reject of task-2-beta, another task: the sixth row of the task machine, naming task-1-alpha', taskViaOther, [V(SIXTH('task', 'task-1-alpha'))]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkVerbEdge, commit, reader)).toEqual(expected);
  });

  it.each<[string, HistoryCommit]>([
    ['the T-44 twin — citing the reject of task-1-alpha, whose bug: lists bug-1-one', viaTask],
    ['the T-44 twin — citing the reject of bug-1-one itself', own],
    ['a wf(task): sync of task-1-alpha citing its own reject', taskOwn],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkVerbEdge, commit, reader)).toEqual([]);
  });
});

describe('task-377 AC 6 — subject-id (spec-020 §4.15, category subject; bug-458, D13 (a), D14 (a))', () => {
  const I = (message: string): Finding => finding('subject', 'subject-id', message);
  const SHORT = (id: string, full: string): string => `the subject names '${id}', not the full id of the document the commit changes: ${full} (spec-008 §7, bug-458)`;
  const NONE = (id: string): string => `the subject names '${id}', which is no document the commit changes (spec-008 §7, bug-458)`;
  const SLUG = BUG('b-1-slug');
  const model = governedModel({ memoryYaml: BUG_MEMORY_YAML });
  model.commit({ subject: 'docs: seed', files: { [SLUG]: bugDoc('b-1-slug', 'in-progress') } });
  const short = model.commit({ subject: 'wf(bug): sync b-1 [in-progress → in-review]', files: { [SLUG]: bugDoc('b-1-slug', 'in-review') } });
  const full = model.commit({ subject: 'wf(bug): sync b-1-slug [in-review → closed]', files: { [SLUG]: bugDoc('b-1-slug', 'closed') } });
  const noDocument = model.commit({ subject: 'wf(task): approve t-9 [pending → backlog]', body: approvalBody(), author: APPROVER, files: { [TASK('t-1')]: taskDoc('backlog') } });
  const two = model.commit({ subject: 'wf(bug): sync b-1, b-9 [closed → closed]', files: { [SLUG]: bugDoc('b-1-slug', 'closed', 'More.') } });
  const assign = model.commit({ subject: 'wf(bug): assign release v1 to b-1', files: { [SLUG]: bugDoc('b-1-slug', 'closed', 'Released in v1.') } });
  const several = model.commit({ subject: 'wf(task): add t-1', files: { [TASK('t-1-b')]: taskDoc('draft', '', 't-1-b'), [TASK('t-1-a')]: taskDoc('draft', '', 't-1-a') } });
  const exactAndLonger = model.commit({ subject: 'wf(task): submit t-1', files: { [TASK('t-1')]: taskDoc('backlog', 'More.'), [TASK('t-1-a')]: taskDoc('pending', '', 't-1-a') } });
  const empty = model.commit({ subject: 'wf(task): approve t-9 [pending → backlog]', body: approvalBody(), author: APPROVER });
  const dna = model.commit({ subject: 'wf(dna): set b-1', files: { [SLUG]: bugDoc('b-1-slug', 'closed', 'Edited.') } });
  const unparsed = model.commit({ subject: 'wf(bug): aprove b-1 [closed → closed]', files: { [SLUG]: bugDoc('b-1-slug', 'closed', 'Again.') } });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: 'wf(bug): sync b-1 [in-progress → in-review]', parents: [unparsed.sha, side.sha], files: { [SLUG]: bugDoc('b-1-slug', 'closed', 'Merged.') } });
  const reader = model.reader();

  it.each<[string, HistoryCommit, Finding[]]>([
    ["T-45 — a sync naming b-1 that changes the document whose id is b-1-slug: the short-form row", short, [I(SHORT('b-1', "'b-1-slug'"))]],
    ['T-45 — an approve naming t-9 that changes t-1.md: the no-document row', noDocument, [I(NONE('t-9'))]],
    ['an assign in its canonical form naming the short id: the short-form row', assign, [I(SHORT('b-1', "'b-1-slug'"))]],
    ['a short id that is the short form of two touched documents: their full ids, sorted', several, [I(SHORT('t-1', "'t-1-a', 't-1-b'"))]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkSubjectId, commit, reader)).toEqual(expected);
  });

  it('one finding per id, in subject order: b-1 the short form, b-9 no document', () => {
    expect(checkSubjectId(two, reader, { gated: true }).findings.map((entry: Finding) => ({ rule: entry.rule, check: entry.check, message: entry.message }))).toEqual([
      I(SHORT('b-1', "'b-1-slug'")),
      I(NONE('b-9')),
    ]);
  });

  it('D13 (a) — with { partial: true }, as the history mark runs it, the no-document row is not judged; the short-form row is', () => {
    expect(checkSubjectId(two, reader, { gated: true, partial: true }).findings.map((entry: Finding) => ({ rule: entry.rule, check: entry.check, message: entry.message }))).toEqual([
      I(SHORT('b-1', "'b-1-slug'")),
    ]);
    expect(findingsOf(checkSubjectId, noDocument, reader)).toEqual([I(NONE('t-9'))]);
    expect(checkSubjectId(noDocument, reader, { gated: true, partial: true }).findings).toEqual([]);
  });

  it.each<[string, HistoryCommit]>([
    ['the full id', full],
    ['an id that is the basename of one touched document and the short form of another', exactAndLonger],
    ["a commit that touches no .md path (state's stateUnchecked entry)", empty],
    ['a wf(dna): commit (a configuration scope)', dna],
    ['a verb that did not parse', unparsed],
    ['a merge', merge],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkSubjectId, commit, reader)).toEqual([]);
  });
});

describe('task-377 AC 7 — approver-line (spec-020 §4.16, categories body and authority; bug-467 part 1, D6 (a))', () => {
  const L = (rule: string, message: string): Finding => finding(rule, 'approver-line', message);
  const MALLORY = 'Approver: Mallory <m@x.invalid> (approver)';
  const NO_ROLE = (email: string): string => `the author <${email}> holds no approver role in team.members (dl-094)`;
  const OTHER = (named: string, author: string): string => `the Approver: line names <${named}>, but <${author}> authored the commit (dl-094)`;
  const FORGED = [L('authority', OTHER('m@x.invalid', DEVELOPER.email)), L('authority', NO_ROLE(DEVELOPER.email))].sort(byMessage);
  const model = governedModel();
  const docs = model.commit({ subject: 'docs: note', body: MALLORY });
  const dna = model.commit({ subject: 'wf(dna): set project.name', body: MALLORY });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: "Merge branch 'side'", body: MALLORY, parents: [dna.sha, side.sha] });
  const record = model.commit({
    subject: 'agent: record task-236-ship-verify-hand-builtin-claude-code-adapter-point/adhoc/2',
    body: `Ran the agent.\n${approverLine()}\n\nWingFoil-Version: 0.3.1 (7a04ad3303987aeb63a92bfaa1d07fa3b2f0383c)`,
    author: APPROVER,
  });
  const role = model.commit({ subject: 'docs: a role', body: approverLine(APPROVER, 'developer'), author: APPROVER });
  const twice = model.commit({ subject: 'docs: twice', body: `${approverLine()}\n${approverLine()}`, author: APPROVER });
  const own = model.commit({ subject: 'docs: an approver note', body: approverLine(), author: APPROVER });
  const memory = model.commit({ subject: 'wf(task): approve t-1 [pending → backlog]', body: approvalBody('ok.', DEVELOPER), author: DEVELOPER, files: { [TASK('t-1')]: taskDoc('backlog') } });
  const finalize = model.commit({ subject: 'workflow: finalize p-1 rc.go', body: `${approverLine(DEVELOPER, 'developer')}\n\nWingFoil-Phase: rc.go completed\nWingFoil-Instance: p-1`, author: DEVELOPER });
  const plain = model.commit({ subject: 'docs: plain', body: 'No approval here.' });
  const reader = model.reader();

  it.each<[string, HistoryCommit, Finding[]]>([
    ['T-46 — a docs: commit by the developer naming Mallory: the two §4.4 authority rows', docs, FORGED],
    ['T-46 — a wf(dna): set commit (a configuration scope) the same', dna, FORGED],
    ['T-46 — a merge the same (D6 (a): merges included)', merge, FORGED],
    ['T-46 — an agent: record with the line second: the first-body-line row', record, [L('body', 'the Approver: line must be the first body line, as `Approver: Name <email> (role)`')]],
    ["an Approver: role other than approver: the role row", role, [L('body', "the Approver: role is 'developer', not 'approver'")]],
    ['two Approver: lines: the count row', twice, [L('body', '2 Approver: lines; an approval records one')]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkApproverLine, commit, reader)).toEqual(expected);
  });

  it.each<[string, HistoryCommit]>([
    ["T-46 — the approver's own docs: commit with a well-formed line", own],
    ['a Memory wf() approve (judged by §4.4)', memory],
    ['a workflow: finalize record (judged by §4.10)', finalize],
    ['a commit with no Approver: line', plain],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkApproverLine, commit, reader)).toEqual([]);
  });
});

describe('task-377 AC 8 — workflow-record-authority: a record that must carry an Approver: line (spec-020 §4.10, bug-467 part 2, D3 (a), D4 (a))', () => {
  const W = (message: string): Finding => finding('body', 'workflow-record-authority', message);
  const FINALIZE_ROW = (phase: string): string =>
    `the record completes '${phase}', an approval: phase of the workflows committed before it, yet it has no Approver: line (spec-017 §7.9, bug-467)`;
  const REKEY_ROW = "a workflow: rekey record is the approver's (spec-017 §7.12), yet it has no Approver: line (bug-467)";
  const PHASES = { 'dev-loop.design': true, 'dev-loop.red': false };
  const trailers = (phase: string): string => `WingFoil-Phase: ${phase} completed\nWingFoil-Instance: i-1\nWingFoil-Element: task:t-1`;
  const model = governedModel();
  const design = model.commit({ subject: 'workflow: finalize i-1 dev-loop.design@task:t-1', body: trailers('dev-loop.design') });
  const red = model.commit({ subject: 'workflow: finalize i-1 dev-loop.red@task:t-1', body: trailers('dev-loop.red') });
  const unknown = model.commit({ subject: 'workflow: finalize i-1 dev-loop.other@task:t-1', body: trailers('dev-loop.other') });
  const unregistered = model.commit({ subject: 'docs: before a record whose parent has no registry', body: '' });
  const orphan = model.commit({ subject: 'workflow: finalize i-1 dev-loop.design@task:t-1', body: trailers('dev-loop.design') });
  const notFinal = model.commit({ subject: 'workflow: finalize i-1 dev-loop.design@task:t-1', body: 'WingFoil-Phase: dev-loop.design completed\n\nWingFoil-Instance: i-1' });
  const signed = model.commit({ subject: 'workflow: finalize i-1 dev-loop.design@task:t-1', body: `${approvalBody('Go.')}\n\n${trailers('dev-loop.design')}`, author: APPROVER });
  const rekey = model.commit({ subject: 'workflow: rekey i-1 dev-loop.old dev-loop.design', body: 'WingFoil-Instance: i-1\nWingFoil-Rekey-From: dev-loop.old\nWingFoil-Rekey-To: dev-loop.design' });
  const adopt = model.commit({ subject: 'workflow: adopt i-1 dev-loop.design@task:t-1 adr:a-1', body: 'WingFoil-Instance: i-1\nWingFoil-Step: dev-loop.design@task:t-1\nWingFoil-Adopted: adr:a-1' });
  const side = model.commit({ subject: 'docs: side note', files: { 'notes.md': 'x\n' }, detached: true });
  const merge = model.commit({ subject: 'workflow: finalize i-1 dev-loop.design@task:t-1', body: trailers('dev-loop.design'), parents: [adopt.sha, side.sha] });
  const registered = [design, red, unknown, orphan, notFinal, signed, rekey, adopt, merge].map((commit) => commit.parents[0] as string).filter((sha) => sha !== unregistered.sha);
  const reader = model.reader({ approvalPhases: Object.fromEntries(registered.map((sha) => [sha, PHASES])) });

  it.each<[string, HistoryCommit, Finding[]]>([
    ['T-47 — a finalize record of an approval: phase at its first parent, with no Approver: line: the finalize row', design, [W(FINALIZE_ROW('dev-loop.design'))]],
    ['T-47 — a workflow: rekey record with no Approver: line: the rekey row', rekey, [W(REKEY_ROW)]],
  ])('%s', (_label, commit, expected) => {
    expect(findingsOf(checkWorkflowRecordAuthority, commit, reader)).toEqual(expected);
  });

  it.each<[string, HistoryCommit]>([
    ['T-47 — a finalize record of a phase that declares no approval: (false)', red],
    ['a finalize record of a phase the registry does not hold (null)', unknown],
    ['a finalize record whose first parent has no registry (null)', orphan],
    ['a finalize record whose WingFoil-Phase: line is not in its final paragraph', notFinal],
    ["a finalize record of the approval: phase carrying the approver's line", signed],
    ['a single workflow: adopt record (it writes no Approver: line)', adopt],
    ['a merge (non-merge records only)', merge],
  ])('judges nothing on %s', (_label, commit) => {
    expect(findingsOf(checkWorkflowRecordAuthority, commit, reader)).toEqual([]);
  });
});
