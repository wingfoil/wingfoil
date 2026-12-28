/**
 * task-384 AC 1 (`dl-242` Q1 (a), Q2 (b), Q3 (i), Q4 (iii); approver rulings D1–D7 at the design gate, 2026-12-02) —
 * `git-conventions` §1 says that a `dev-loop` task's Memory and workflow records are committed on its integration
 * branch (the line: `main` for a minor, `release/X.Y` for a patch), never on `task/<task-id>`; that the task branch
 * carries code, tests and the task's body and never changes the task file's frontmatter; that the approve names the
 * reviewed head's full sha, that exact head is merged `--no-ff`, and `finalize` follows the merge. Item 1 of the
 * closed list of commits made directly on `main`, its `release/X.Y` counterpart and the *No task commit in the shared
 * working tree* bullet follow; §2 gains `dl-242` Q4 (iii)'s sentence; D3 adds the clause on a frontmatter change a
 * design needs.
 *
 * Live-directive suite (documentation AC, `testing` directive T1, red-first): every pin is a quoted phrase of the
 * design's AC block (P1–P7 and the phrases around them), matched over whitespace-folded text, never a whole paragraph
 * or a line number; each absence check sits in the same `it` as its positive; the version pin is "≥" plus the newest
 * clause naming the task and the `(prev …)` it keeps (`bug-314`). Reads this repository's working tree, as
 * `test/directives/dev-loop-done-order.test.ts` and `test/directives/dev-loop-practice.test.ts` do.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const GIT = readFileSync(join(ROOT, '.wingfoil', 'directives', 'custom', 'git-conventions.md'), 'utf-8');

const DL_242 = 'dl-242-a-dev-loop-task-s-memory-verbs-are-committed-on-its-integration-branch-not-on-its-task-branch';

/** Collapse every run of whitespace to one space. */
function flat(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** The body of the `## <heading>…` section of `text`, up to the next `## ` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}`);
  if (start < 0) throw new Error(`no section "## ${heading}"`);
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
}

/** The bullet (`- …` up to the next bullet or blank line at its indentation) that contains `marker`. */
function bullet(text: string, marker: string): string {
  const at = text.indexOf(marker);
  if (at < 0) throw new Error(`no bullet containing "${marker}"`);
  const start = text.lastIndexOf('\n- ', at) + 1;
  const next = /\n(- |\n)/g;
  next.lastIndex = at;
  const end = next.exec(text);
  return text.slice(start, end ? end.index : undefined);
}

/** `major.minor` of a `version:` value as one comparable number. */
function versionNumber(raw: string): number {
  const match = /^"?(\d+)\.(\d+)"?/.exec(raw);
  if (!match) throw new Error(`not a version: ${raw}`);
  return Number(match[1]) * 1000 + Number(match[2]);
}

/** The frontmatter block (between the opening `---` and the closing one). */
function frontmatter(text: string): string {
  return text.slice(0, text.indexOf('\n---', 4));
}

describe('task-384 AC 1 — git-conventions §1: a dev-loop task\'s records are committed on its integration branch (dl-242)', () => {
  const s1 = (): string => flat(section(GIT, '1. Branches'));

  it('P1: the records — start, submit, approve, reject, park, finalize, the bugs\' sync, the phase records — are committed on the line, never on task/<task-id>', () => {
    expect(s1()).toContain(
      "A `dev-loop` task's Memory and workflow records — `start`, `submit`, `approve`, `reject`, `park`, `finalize`, the `sync` of each bug its `bug:` list names, and the `workflow:` records and `memory add --workflow` commits of its phases — are committed on its integration branch, in that line's checkout, never on `task/<task-id>`",
    );
    expect(s1()).not.toContain('are committed on `task/<task-id>`, before the merge');
  });

  it('P2: the task branch carries code, tests and the task\'s body, and never changes the task file\'s frontmatter', () => {
    expect(s1()).toContain(
      "the task branch carries the code, the tests and the task's body (Execution Notes, Retrospective) and never changes the task file's frontmatter",
    );
  });

  it('P3: the approve names the reviewed head\'s full sha, that sha is merged --no-ff, finalize follows the merge; the merge no longer "carries" the records', () => {
    expect(s1()).toContain(
      "The approver's `approve` names the full sha of the reviewed `task/<task-id>` head; that sha is merged with `git merge --no-ff`, and `finalize` follows the merge (`dl-242`)",
    );
    expect(s1()).not.toContain('the merge carries them into its integration branch');
    expect(s1()).not.toContain('they are ancestors of that branch, not on its first-parent line');
  });

  it("P4: `dev-loop.yaml`'s `done` order is quoted — the merge of the approved head, then set_state(done) and the sync on the line, then the worktree removal", () => {
    expect(s1()).toContain(
      "`dev-loop.yaml`'s `done` declares the same order: `git.merge(to: integration_branch, ff: false)` of the approved head, then `element.set_state(done)` and `bug.sync_state(for_each: task.bug)` on the integration branch, then `git.remove_worktree`",
    );
    expect(s1()).not.toContain('are therefore on `task/<task-id>` too');
  });

  it("P5: the line's first-parent log carries the task records (dl-242 Q2 (b))", () => {
    expect(s1()).toContain(
      "The line's first-parent log therefore carries the task records, and `git log --first-parent --merges` lists its units of work (`dl-242` Q2 (b))",
    );
  });

  it('P6: a task started before this rule finishes under the old one (dl-242 The switch)', () => {
    expect(s1()).toContain(
      'A task started before this rule finishes under the old one, its records on its branch (`dl-242` *The switch*)',
    );
  });

  it('P7: the release/X.Y counterpart — a patch\'s dev-loop task commits its records on release/X.Y', () => {
    expect(s1()).toContain(
      "A patch's `dev-loop` task commits its records on `release/X.Y`, in the release worktree, and they reach `main` by the merge forward (`dl-242`)",
    );
  });

  it('D3: a frontmatter change a design needs is the approver\'s memory amend on the integration branch at the design gate', () => {
    expect(s1()).toContain(
      "a change to the task file's frontmatter that a design needs (`depends_on`, `bug:`) is the approver's `memory amend` on the integration branch at the design gate",
    );
  });

  it('keeps the sentence that `finalize` is a declared verb (dl-079 (A), spec-008 §2)', () => {
    expect(s1()).toContain(
      '`finalize` is a declared verb (`dl-079-wf-commit-verbs-outside-the-declared-grammar` option (A), `spec-008-cli-grammar` §2)',
    );
  });
});

describe('task-384 AC 1 — the closed list of commits made directly on main, and the shared working tree', () => {
  const list = (): string => {
    const s1 = section(GIT, '1. Branches');
    return s1.slice(s1.indexOf('**Commits made directly on `main`**'));
  };

  it("item 1 adds every record of a dev-loop task's run, keeps the three examples, and no longer excludes the task's run", () => {
    const item1 = /\n {2}1\. ([\s\S]*?)\n {2}2\. /.exec(list());
    expect(item1).not.toBeNull();
    const text = flat(item1![1] ?? '');
    expect(text).toContain("and every record of a `dev-loop` task's run (the paragraph below, `dl-242`)");
    expect(text).toContain('`[open → triaged]`');
    expect(text).toContain('`[pending → backlog]`');
    expect(text).toContain("a decision-log's ratification");
    expect(text).not.toContain("that are not part of a `dev-loop` task's run");
  });

  it('the shared-working-tree bullet: no task code, tests or notes in it; a task\'s records on main are made there; the branch check names either', () => {
    const rule = flat(bullet(section(GIT, '1. Branches'), '**No task commit in the shared working tree**'));
    expect(rule).toContain("no task's code, tests or notes are committed in it");
    expect(rule).toContain("a `dev-loop` task's records on `main` are made there, by the runner or the approver (`dl-242`)");
    expect(rule).toContain("it must name the task branch for code, tests and notes, and the integration branch for a task's record");
    expect(rule).toContain('`git branch --show-current`');
    expect(rule).toContain('before every commit');
    expect(rule).toContain('`dev-loop-rel-v0.2.2-plan` §1 *Per-task contract*');
  });
});

describe('task-384 AC 1 — §2 Staying current: the line itself (dl-242 Q4 (iii))', () => {
  it('the line is brought level with its remote only by a fast-forward, a refused push is merged, never rebased; the rebase rule stays', () => {
    const s2 = flat(section(GIT, '2. Staying current'));
    expect(s2).toContain('The line itself is brought level with its remote only by `git merge --ff-only`');
    expect(s2).toContain('a refused push of the line is integrated by a merge, never by `git pull --rebase`');
    expect(s2).toContain('(`dl-242` Q4 (iii))');
    expect(s2).toContain('**Never rebase a branch that carries `wf()` commits**');
  });
});

describe('task-384 AC 1 — the directive cites dl-242 and records one bump', () => {
  it('the preamble lists dl-242 among the decision-logs, and the §1 heading line names it', () => {
    const preamble = GIT.slice(0, GIT.indexOf('\n## 1. '));
    expect(preamble.split('\n').some((line) => line.startsWith(`- \`${DL_242}\``))).toBe(true);
    const heading = GIT.split('\n').find((line) => line.startsWith('## 1. Branches'));
    expect(heading).toBeDefined();
    expect(heading).toContain('`dl-242`');
  });

  it('`version:` is "3.2" or later, its newest clause names task-384 and dl-242, and the comment keeps `prev 3.1`', () => {
    const version = /^version: "(\d+\.\d+)"(.*)$/m.exec(frontmatter(GIT));
    expect(version).not.toBeNull();
    expect(versionNumber(version![1] ?? '')).toBeGreaterThanOrEqual(3002);
    const comment = version![2] ?? '';
    const cut = comment.indexOf('(prev ');
    const newest = cut < 0 ? comment : comment.slice(0, cut);
    expect(newest).toContain('task-384');
    expect(newest).toContain('dl-242');
    expect(comment).toContain('prev 3.1');
  });

  it('`**Date:**` is 2026-12-02 or later', () => {
    const date = /^\*\*Date:\*\* (\d{4}-\d{2}-\d{2})\s*$/m.exec(GIT);
    expect(date).not.toBeNull();
    expect(Date.parse(`${date![1]}T00:00:00Z`)).toBeGreaterThanOrEqual(Date.parse('2026-12-02T00:00:00Z'));
  });
});

/**
 * task-385 (approver rulings at the design gate, 2026-12-03: D4 accepted, D2 (a) with `dl-252` ratified; the design
 * addendum) — `git-conventions` 3.3: §1 gains `dl-252` (a)'s two additions, verbatim (item 1 of the closed list, and the
 * sentence after the design-gate `memory amend` of the records paragraph), and §2 names `tester` as `red`'s actor in its
 * three places (D4). Same helpers and conventions as the suites above: whitespace-folded phrases, each absence beside its
 * positive, the version pin "≥" plus the newest clause naming the task. Every pin above stays as it is.
 */
describe('task-385 — git-conventions §1: dl-252 (a), and §2: red is tester\'s (D4)', () => {
  const s1 = (): string => flat(section(GIT, '1. Branches'));

  it("item 1 of the closed list adds the approver's memory amend at the design gate and the submit and approve of an element a phase adds (dl-252 (a))", () => {
    const s1raw = section(GIT, '1. Branches');
    const item1 = /\n {2}1\. ([\s\S]*?)\n {2}2\. /.exec(s1raw.slice(s1raw.indexOf('**Commits made directly on `main`**')));
    expect(item1).not.toBeNull();
    expect(flat(item1![1] ?? '')).toContain(
      "and every record of a `dev-loop` task's run (the paragraph below, `dl-242`), the approver's `memory amend` of an existing element at the task's design gate and the `submit` and `approve` of an element a phase adds included (`dl-252` (a))",
    );
  });

  it("the records paragraph: after the design-gate memory amend, the run's records also include dl-252 (a)'s, and the task branch takes the line before red", () => {
    expect(s1()).toContain(
      "is the approver's `memory amend` on the integration branch at the design gate. By `dl-252` (a), the run's records also include the approver's `memory amend` of an existing element at the task's design gate, its prepared edit copied into the line's checkout and the task branch's copy dropped, and the `submit` and the approver's `approve` of an element a phase adds with `memory add --workflow`; the task branch then takes the line before `red`.",
    );
  });

  it('§1 names dl-252', () => {
    expect(s1()).toContain('`dl-252`');
  });

  it('§2 names tester as red\'s actor in its three places, and no longer qa', () => {
    const s2 = flat(section(GIT, '2. Staying current'));
    expect(s2).toContain('before `tester` writes a test');
    expect(s2).toContain('`tester` never resolves a conflict');
    expect(s2).toContain('before `tester` starts');
    expect(s2).not.toContain('`qa`');
  });

  it('`version:` is "3.3" or later and its newest clause names task-385', () => {
    const version = /^version: "(\d+\.\d+)"(.*)$/m.exec(frontmatter(GIT));
    expect(version).not.toBeNull();
    expect(versionNumber(version![1] ?? '')).toBeGreaterThanOrEqual(3003);
    const comment = version![2] ?? '';
    const cut = comment.indexOf('(prev ');
    expect(cut < 0 ? comment : comment.slice(0, cut)).toContain('task-385');
  });
});

/**
 * task-428 (the approver's design-gate ruling D3 (a), 2026-12-16; Implementation Notes) — `git-conventions` §7 declares
 * the commits the script runner leaves without the agent pair on purpose, recognised by the line the script runner writes
 * at the end of its own records, `Written by the runner (directive runner).`, quoted from task-428's design, or by the
 * gate's commit forms. Pinned: §7 contains that line, still names `Co-Authored-By`, and the version is 3.4 or later with a
 * newest clause, the comment text before the 3.3 clause (`3.3 §1`), that names task-428, the 3.3 clause kept; the
 * task-384 and task-385 version cases above keep passing when the 3.4 clause is prepended before the 3.3 one.
 */
describe("task-428 D3 (a) — git-conventions §7: the script runner's records carry no agent pair", () => {
  const s7 = (): string => flat(section(GIT, '7. AI attribution'));

  it("§7 contains the script runner's own marker line and names Co-Authored-By", () => {
    expect(s7()).toContain('Written by the runner (directive runner).');
    expect(s7()).toContain('Co-Authored-By');
  });

  it('`version:` is "3.4" or later, its newest clause, before the 3.3 clause, names task-428, and the 3.3 clause is kept', () => {
    const version = /^version: "(\d+\.\d+)"(.*)$/m.exec(frontmatter(GIT));
    expect(version).not.toBeNull();
    expect(versionNumber(version![1] ?? '')).toBeGreaterThanOrEqual(3004);
    const comment = version![2] ?? '';
    const cut = comment.indexOf('3.3 §1');
    expect(cut).toBeGreaterThan(0);
    expect(comment.slice(0, cut)).toContain('task-428');
    expect(comment).toMatch(/(?:\(prev |; )3\.3 §1/);
  });
});

/** An e-mail address literal: a local part, `@`, and a dotted domain. A placeholder such as `<login>@…` is not one. */
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/**
 * task-429 AC 9 (the approver's design-gate rulings of 2026-12-21, D3–D5) — the signature is stated without an address
 * of its own: `git-conventions` §7 and `AGENTS.md` §5.1 contain no e-mail address literal, and both point to `dna.yaml`
 * `team.agents` for it. The version of `git-conventions` is 3.5 or later with a newest clause, the comment text before
 * the 3.4 clause (`3.4 §7`), that names task-429, the 3.4 clause kept; the task-384, task-385 and task-428 version cases
 * above keep passing when the 3.5 clause is prepended. That the signature is stated by commit kind is not pinned
 * (no wording is fixed by the design); the check that enforces it is `test/cli/check-signature.test.ts`.
 */
describe('task-429 AC 9 — git-conventions §7 and AGENTS.md §5.1 name no address and read it from dna.yaml', () => {
  const s7 = (): string => section(GIT, '7. AI attribution');
  const agentsS51 = (): string => section(readFileSync(join(ROOT, 'AGENTS.md'), 'utf-8'), '5.1. ');

  it('red-first: §7 contains no e-mail address literal', () => {
    expect(s7().match(ADDRESS) ?? []).toEqual([]);
  });

  it('characterization: §7 points to dna.yaml team.agents', () => {
    expect(flat(s7())).toMatch(/`dna\.yaml` `team\.agents`/);
  });

  it('characterization: AGENTS.md §5.1 contains no e-mail address literal and points to dna.yaml team.agents', () => {
    expect(agentsS51().match(ADDRESS) ?? []).toEqual([]);
    expect(flat(agentsS51())).toMatch(/`dna\.yaml` `team\.agents`/);
  });

  it('red-first: `version:` is "3.5" or later, its newest clause, before the 3.4 clause, names task-429, and the 3.4 clause is kept', () => {
    const version = /^version: "(\d+\.\d+)"(.*)$/m.exec(frontmatter(GIT));
    expect(version).not.toBeNull();
    expect(versionNumber(version![1] ?? '')).toBeGreaterThanOrEqual(3005);
    const comment = version![2] ?? '';
    const cut = comment.indexOf('3.4 §7');
    expect(cut).toBeGreaterThan(0);
    expect(comment.slice(0, cut)).toContain('task-429');
    expect(comment).toMatch(/(?:\(prev |; )3\.4 §7/);
  });
});
