/**
 * task-256 — `git-conventions` states what `dl-152` (Q1 (A), Q2 (a), Q3 (i)) and `bug-240` ruled.
 *
 * Characterization of the directive text (documentation AC, `testing` directive): §1 carries the
 * `intake/` prefix with its fast-forward merge, the closed list of operations committed directly on
 * `main` and the "specific prefix wins" rule; §7 names the `team.agents` entry's `name <email>` as the
 * `Co-Authored-By:` identity and says hand sessions apply it from this task's merge.
 *
 * task-260 — §7 states `dl-158`'s two rulings: Rule 1 (a), which entry signs, and Rule 2 (ii), the signing
 * entry declares an email; the task-256 sentence that dropped `Co-Authored-By:` without an email is gone.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEXT = readFileSync(join(__dirname, '..', '..', '.wingfoil', 'directives', 'custom', 'git-conventions.md'), 'utf-8');

function section(heading: string): string {
  const start = TEXT.indexOf(`\n## ${heading}`);
  if (start < 0) throw new Error(`git-conventions has no section "## ${heading}"`);
  const end = TEXT.indexOf('\n## ', start + 1);
  return TEXT.slice(start, end < 0 ? undefined : end);
}

describe('git-conventions §1 — dl-152', () => {
  const s1 = section('1. Branches');

  it('cites dl-152', () => {
    expect(s1).toContain('dl-152');
  });

  it('lists `intake/` in the closed prefix table, merged by fast-forward', () => {
    expect(s1).toMatch(/\| `intake\/` +\|[^\n]*fast-forward/);
  });

  it('states the closed list of operations committed directly on `main`', () => {
    expect(s1).toContain('Commits made directly on `main`');
    for (const op of ['`approve`', '`reject`', '`assign`', '`sync`', '`amend`', '`docs(plans)`']) expect(s1).toContain(op);
  });

  it('states that the specific prefix wins over `design/`', () => {
    expect(s1).toContain('The specific prefix wins');
  });
});

describe('git-conventions §7 — bug-240', () => {
  const s7 = section('7. AI attribution');

  it("names the team.agents entry's name and email as the Co-Authored-By identity, with an AI-Model trailer", () => {
    expect(s7).toContain('Co-Authored-By: <team.agents name> <<team.agents email>>');
    expect(s7).toContain('AI-Model:');
  });

  // task-429 AC 9 (its design gate of 2026-12-21, D3–D5) replaces the vendor default: every agent signs on the one
  // machine account `dna.yaml` `team.agents` declares, and §7 names no address of its own.
  it('allows an id-qualified machine account and, since task-429 AC 9, names no vendor address (approver ruling F1)', () => {
    expect(s7).not.toContain('noreply@anthropic.com');
    expect(s7).toContain('<id>+<login>@users.noreply.github.com');
  });

  it("applies to hand sessions from task-256's merge", () => {
    expect(s7).toContain('Hand sessions');
    expect(s7).toContain('task-256');
  });
});

describe('git-conventions §7 — dl-158 (task-260)', () => {
  const s7 = section('7. AI attribution');
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  it('cites dl-158 in the heading and in the sources list', () => {
    expect(s7.split('\n')[1]).toContain('`dl-158` Rule 1 (a), Rule 2 (ii)');
    expect(TEXT).toMatch(/^- `dl-158-[^`]+`\n {2}— which `team.agents` entry signs/m);
  });

  it('states Rule 1 (a): agent execute launches the signing entry; a hand session uses its own name, else the first entry, said in the body', () => {
    expect(s7).toContain('**Which entry signs** (`dl-158` Rule 1 (a))');
    expect(s7).toContain('The entry `agent execute` launches signs');
    expect(s7).toContain("the entry whose `name` is\n  the agent's own");
    expect(s7).toContain('it signs with the first entry and says so in the commit\n  body');
  });

  it('states Rule 2 (ii): the signing entry declares an email, dna.yaml refuses an adapter entry without one', () => {
    expect(s7).toContain('**The signing entry declares an email** (`dl-158` Rule 2 (ii))');
    expect(s7).toContain('refuses an entry that declares an `adapter` but no `email`');
    expect(s7).toContain('--entry-email <address>');
  });

  it('drops the task-256 sentences dl-158 replaced', () => {
    expect(s7).not.toContain('omit the `Co-Authored-By:` line');
    expect(s7).not.toContain('it is the entry the running agent executes as');
  });

  it('states the identities the audit rejects that dna.yaml refuses (bug-261)', () => {
    expect(s7).toContain('an empty or blank `name`, and an `email`\n  on an RFC 2606 reserved top-level domain');
    expect(s7).toContain("git's guessed `.(none)` domain");
  });

  it('bumps the directive version to 1.2 or later (1.3 since task-205, §2)', () => {
    const version = /^version: "(\d+)\.(\d+)"/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(1002);
  });
});

/**
 * task-286 — `git-conventions` states `dl-159`'s maintenance line `release/X.Y` (Decision 1–5, Action A1.6):
 * the `release/` prefix, the integration branch, the merge forward (`dl-092` Action 3's parallel-release rule),
 * sync and tags per line, push-the-add on both lines, the release worktree; §9's governance range names
 * `release/X.Y` (approver ruling D3, same class). All red-first (task-286 design D1).
 *
 * Every pin is a substring of whitespace-flattened text, never a raw line (task-276: a phrase pinned across a
 * line break made an absence check pass vacuously); each absence check sits in the same `it` as its positive.
 * Version pins are "≥" plus the version line naming the task (bug-314: task-288 bumps to 1.8). §1's on-branch
 * paragraph quoting `dev-loop.yaml`'s `done` is task-288's and is not pinned here.
 */
describe('git-conventions §1–§3, §6 — dl-159 (task-286)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const s1 = section('1. Branches');
  const f1 = flat(s1);
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  it('AC 1: §1 cites dl-159 and the closed prefix table gains the `release/` row, cut lazily, long-lived', () => {
    expect(s1.split('\n')[1]).toContain('`dl-159`');
    const row = /^\s*\| `release\/` +\|.*$/m.exec(s1);
    expect(row).not.toBeNull();
    const fr = flat(row![0]);
    for (const p of ['`release/X.Y`', 'cut lazily', "closes the minor's retrospective", '`vX.Y.0`', 'never deleted while the line is supported']) {
      expect(fr).toContain(p);
    }
    const prefixes = [...s1.matchAll(/^\s*\| `([^`]+)` +\|/gm)].map((m) => m[1]).sort();
    expect(prefixes).toEqual(['backlog/', 'design/', 'docs/', 'fix/', 'ingest/', 'intake/', 'qa/', 'release/', 'task/']);
  });

  it('AC 1: §1 states the integration branch; task and phase branches are cut from and merge --no-ff into it', () => {
    expect(f1).toContain('`release/X.Y` for work on a patch of the released minor `X.Y`, `main` otherwise');
    expect(f1).toContain('`task/<task-id>`, cut from its integration branch');
    expect(f1).toContain('merge into their integration branch with `git merge --no-ff`');
    expect(f1).not.toContain('`task/<task-id>`, cut from `main`');
    expect(f1).not.toContain('Both merge into `main` with');
  });

  it("AC 2: §1 states the merge-forward rule as dl-092 Action 3's parallel-release rule, dl-159 superseding option (a)", () => {
    expect(f1).toContain('the parallel-release rule `dl-092` Action 3 asked for');
    expect(f1).toContain("`dl-159` supersedes `dl-092`'s option (a)");
    expect(f1).toContain('lands on the oldest affected line first');
    expect(f1).toContain('merged into `main` with `git merge --no-ff`');
  });

  it('AC 2: §1 states the prohibitions between lines', () => {
    expect(f1).toContain('Never cherry-pick or rebase between lines');
    expect(f1).toContain('`main` is never merged into `release/X.Y`');
    expect(f1).toContain('changes state only on the line that owns its fix');
  });

  it("AC 2: §1 names the version-bearing files of the merge-forward conflict and keeps main's values", () => {
    for (const p of ['`package.json` `version`', '`server.json`', '`CHANGELOG.md`', 'the `dl-095` pin']) expect(f1).toContain(p);
    expect(f1).toContain("keeps `main`'s values");
    expect(f1).toContain('recorded in the merge commit');
  });

  it('AC 3: §2 syncs with the integration branch, never with the other line; the rebase ban stays', () => {
    const f2 = flat(section('2. Staying current'));
    expect(f2).toContain('`git merge --no-edit <integration branch>`');
    expect(f2).toContain('`release/X.Y` on the maintenance line');
    expect(f2).toContain('never from the other line');
    expect(f2).toContain('merges its integration branch at two points');
    expect(f2).toContain('Never rebase a branch that carries');
    expect(f2).not.toContain('`git merge --no-edit main`');
  });

  it('AC 4: §3 puts a minor tag on pushed main and a patch tag on pushed release/X.Y, never on a phase branch', () => {
    const f3 = flat(section('3. Tags'));
    expect(f3).toContain('A minor tag `vX.Y.0` is created on `main`');
    expect(f3).toContain('after `main` has been pushed to `origin`');
    expect(f3).toContain('A patch tag `vX.Y.Z` (Z ≥ 1) is created on `release/X.Y`');
    expect(f3).toContain('after `release/X.Y` has been pushed to `origin`');
    expect(f3).toContain('never created on a phase branch');
    for (const c of ['`dl-074', '`dl-159`', '`task-267`', '`spec-015` §4']) expect(f3).toContain(c);
    expect(f3).not.toContain('A version tag is created on `main`');
  });

  it('AC 5: §6.2 makes pushing the add commit mandatory on both lines', () => {
    const f6 = flat(section('6. '));
    expect(f6).toContain('Push the `add` commit at once');
    expect(f6).toContain('mandatory on both lines');
    expect(f6).toContain('`dl-159`');
  });

  it('AC 5: §1 states the layout — one clone, a long-lived worktree for the maintenance line, never a second clone', () => {
    expect(f1).toContain('long-lived worktree');
    expect(f1).toContain('`.wf2-wt/release-0.3`');
    expect(f1).toContain('never a second clone');
  });

  it('D3: §9 names release/X.Y in the governance range and keeps its §4 scope', () => {
    const f9 = flat(section('9. '));
    expect(f9).toContain('`release/X.Y`');
    expect(f9).toContain("§4's `wf()` subjects and brackets");
  });

  it('AC 7: the version is 1.7 or later, its line names task-286 and dl-159, the Date is the edit date or later', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(1007);
    expect(version![3]).toContain('task-286');
    expect(version![3]).toContain('dl-159');
    const date = /\*\*Date:\*\* (\d{4}-\d\d-\d\d)/.exec(TEXT);
    expect(date).not.toBeNull();
    expect(date?.[1]).toBeDefined();
    expect((date?.[1] ?? '') >= '2026-10-16').toBe(true);
  });
});

/**
 * task-291 (`dl-185` C3 (i)) — §9 documents the pre-push hook's base rule (the line the branch was cut from) and
 * says the hook is a local convenience while CI stays the enforcing check. Prose pinned as substrings of
 * whitespace-flattened text (task-276), the absence beside its positive; the version pin is "≥ 2.0" plus the
 * version line naming task-291 (bug-314), robust to the re-bump after task-290's merge (design D-B).
 * Red-first: the base rule, the `dl-185` citation and "CI stays the enforcing check"; characterization: the two
 * sentences §9 already carries ("local convenience", "CI is the enforcement point").
 */
describe('git-conventions §9 — dl-185 C3 (task-291)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const f9 = flat(section('9. Checks on pushed commits'));
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  // task-366 AC 5 (dl-190 (a)) replaces this characterization: it asserted the text that AC removes.
  it('AC 2, as task-366 AC 5 replaces it: the hook is required and CI is the enforcement point', () => {
    expect(f9).toContain('The pre-push hook is required');
    expect(f9).not.toContain('The pre-push hook is a local convenience');
    expect(f9).toContain('CI is the enforcement point');
  });

  it('AC 2 (red-first): §9 states the base rule — the line the branch was cut from — citing dl-185 C3 (i)', () => {
    expect(f9).toContain('`dl-185` C3 (i)');
    expect(f9).toContain('the line the branch was cut from');
    expect(f9).toContain(
      '`origin/main` for a branch of `main`, `origin/release/X.Y` for a branch of a patch line, and `origin/main` for a new `release/X.Y` itself',
    );
    expect(f9).not.toContain('merge-base HEAD origin/main');
  });

  it('AC 2 (red-first): §9 says CI stays the enforcing check', () => {
    expect(f9).toContain('CI stays the enforcing check');
  });

  it('AC 2: the version is 2.0 or later and its line names task-291', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(2000);
    expect(version![3]).toContain('task-291');
  });
});

/**
 * task-290 — `git-conventions` §1 states `dl-185` C1 (a)–(d), the merge forward of a release line: rule 5's two
 * classes of colliding file and the bump in the merge commit (C1 (a) (i)); who runs it, when and where (C1 (b) (i),
 * "a detached worktree at `main`'s head" per the approver's design-gate ruling D3 (b), no command text pinned);
 * `dl-152`'s direct-commit list gains its `release/X.Y` counterpart (C1 (c) (i), no capture sentence: D4 not taken);
 * the merge commit's bump satisfies the version-bump gate with no tool change (C1 (d) (ii)). All red-first (design
 * D1, approver-accepted); AC 4's gate behaviour is the characterization case (11) in `test/lint/version-bump.test.ts`.
 *
 * Pins are substrings of whitespace-flattened §1 (task-276); each absence check sits in the same `it` as its
 * positive. Version pins are "≥" plus the version line naming the task (bug-314: task-291 re-bumps).
 */
describe('git-conventions §1 — dl-185 C1 (task-290)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const s1 = section('1. Branches');
  const f1 = flat(s1);
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  it("AC 1: rule 5 states C1 (a) (i) — two kinds of colliding file, every versioned file both lines changed resolves to main's version: and Date: and is bumped once more in the merge commit", () => {
    expect(f1).toContain('`dl-185` C1 (a)');
    expect(f1).toContain('conflicts on two kinds of file');
    expect(f1).toContain('every versioned file both lines changed');
    expect(f1).toContain("the `version:` and `**Date:**` resolve to `main`'s");
    expect(f1).toContain('is bumped once more on `main`, in the merge commit itself');
    for (const p of ['`package.json` `version`', '`server.json`', '`CHANGELOG.md`', 'the `dl-095` pin']) expect(f1).toContain(p);
    expect(f1).toContain("keeps `main`'s values");
    expect(f1).toContain('recorded in the merge commit');
    expect(f1).not.toContain('conflicts on the version-bearing files —');
  });

  it("AC 2: §1 states C1 (b) (i) — once per patch, by the coordinator of the patch's release-publishing, its last step after the patch tag, in a detached worktree at main's head; a non-trivial conflict goes to a developer", () => {
    expect(f1).toContain('`dl-185` C1 (b)');
    expect(f1).toContain('once per patch');
    expect(f1).toContain("by the coordinator of the patch's `release-publishing`");
    expect(f1).toContain("as that phase's last step, after the patch tag");
    expect(f1).toContain('in a worktree of its own on `main`');
    expect(f1).toContain("a detached worktree at `main`'s head");
    expect(f1).toContain('resolved by a developer, as §2 does for syncs');
  });

  it('AC 3: §1 states C1 (c) (i) — the release/X.Y counterpart of the direct-commit list, never on main for those elements; the owning-line triage on an ingest/ or backlog/ branch cut from that line', () => {
    expect(f1).toContain('`dl-185` C1 (c)');
    expect(f1).toContain('The counterpart on `release/X.Y`');
    expect(f1).toContain('for the elements that line owns');
    expect(f1).toContain('never committed on `main` for them');
    // task-305 (design D2, approver-accepted): the owning-line sentence is replaced by dl-206 Q2 (i)'s triage rule.
    expect(f1).toContain('a triage whose `release` is a patch of `X.Y` is committed on `release/X.Y`');
    expect(f1).toContain('Commits made directly on `main`');
    for (const op of ['`approve`', '`reject`', '`assign`', '`sync`', '`amend`', '`docs(plans)`']) expect(f1).toContain(op);
  });

  it('AC 4: §1 states C1 (d) (ii) — the merge commit bump satisfies the version-bump gate with no change; heading cites dl-185; version ≥ 1.10-equivalent naming task-290 and dl-185; Date ≥ the edit date', () => {
    expect(f1).toContain('`test/lint/version-bump.test.ts`');
    expect(f1).toContain('with no change to either');
    expect(f1).toContain('`dl-185` C1 (d) (ii)');
    expect(s1.split('\n')[1]).toContain('`dl-185`');
    expect(s1.split('\n')[1]).toContain('`dl-159`');
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(1010);
    expect(version![3]).toContain('task-290');
    expect(version![3]).toContain('dl-185');
    const date = /\*\*Date:\*\* (\d{4}-\d\d-\d\d)/.exec(TEXT);
    expect(date).not.toBeNull();
    expect((date?.[1] ?? '') >= '2026-10-22').toBe(true);
  });
});

/**
 * task-305 — `git-conventions` §1 states `dl-206` Q1 (i) and Q2 (i): item 1 of the direct-on-`main` list covers only
 * triages whose `release` is a `main` release; the `release/X.Y` counterpart says a triage whose `release` is a
 * patch of `X.Y` is committed on the line (directly or on an `ingest/`/`backlog/` branch cut from it), states the
 * eligibility test `git log --no-merges release/X.Y..main -- <file>` (`--no-merges` per release-planning v0.3.2 R8,
 * design D5 (a)), the re-capture of an element that exists only on `main`, and `task-290` D4 (a)'s sentence for new
 * captures; the owning-line sentence it replaces is gone (design D2). Red-first (design D1, approver-accepted).
 *
 * Pins are substrings of whitespace-flattened text (task-276), each absence in the same `it` as its positive; item 1
 * is read with `test/directives/dev-loop-practice.test.ts`'s raw regex. Version pins are "≥" plus the version line
 * naming the task (bug-314: task-306 and task-328 re-bump after this task).
 */
describe('git-conventions §1 — dl-206 Q1 (i), Q2 (i) (task-305)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const s1 = section('1. Branches');
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));
  const list = s1.slice(s1.indexOf('**Commits made directly on `main`**'));
  const counterpartAt = s1.indexOf('**The counterpart on `release/X.Y`**');
  const counterpart = flat(counterpartAt < 0 ? '' : s1.slice(counterpartAt, s1.indexOf('\n\n', counterpartAt)));

  it("AC 1: item 1 of the direct-on-main list covers only triages whose release is a main release (a minor, or none yet)", () => {
    const item1 = /\n {2}1\. ([\s\S]*?)\n {2}2\. /.exec(list);
    expect(item1).not.toBeNull();
    const text = flat(item1![1] ?? '');
    expect(text).toContain("whose `release` is a `main` release (a minor, or none yet)");
    expect(text).toContain('`dl-206` Q2 (i)');
    expect(text).toContain('`[open → triaged]`');
  });

  it('AC 1: the counterpart paragraph keys a patch triage on the line, directly or on an ingest/ or backlog/ branch of it (dl-206 Q2 (i))', () => {
    expect(counterpart).toContain('`dl-206` Q2 (i)');
    expect(counterpart).toContain('a triage whose `release` is a patch of `X.Y` is committed on `release/X.Y`');
    expect(counterpart).toContain('directly or on an `ingest/` or `backlog/` branch cut from that line');
    expect(counterpart).not.toContain(
      "triage that decides an element's owning line is made on an `ingest/` or `backlog/` branch cut from that line",
    );
  });

  it('AC 1: the counterpart paragraph states the eligibility test with --no-merges', () => {
    expect(counterpart).toContain('`git log --no-merges release/X.Y..main -- <file>`');
    expect(counterpart).toContain('prints nothing');
    expect(counterpart).not.toContain('`git log release/X.Y..main -- <file>`');
  });

  it("AC 1: the counterpart paragraph states the Q1 (i) re-capture and task-290's D4 (a) sentence for new captures", () => {
    expect(counterpart).toContain('`dl-206` Q1 (i)');
    expect(counterpart).toContain('is captured again on the line');
    expect(counterpart).toContain('on an `ingest/` branch cut from `release/X.Y`');
    expect(counterpart).toContain('citing its id');
    expect(counterpart).toContain('the copy on `main` is deprecated');
    expect(counterpart).toContain('on a branch of `main`');
    expect(counterpart).toContain('names the new id');
    expect(counterpart).toContain('is captured on a branch cut from it too');
  });

  it('AC 1: the §1 heading cites dl-206 beside dl-185; the sources list carries the full dl-206 id', () => {
    expect(s1.split('\n')[1]).toContain('`dl-206`');
    expect(s1.split('\n')[1]).toContain('`dl-185`');
    expect(TEXT.slice(0, TEXT.indexOf('\n## 1. Branches'))).toContain(
      'dl-206-where-an-element-filed-or-triaged-on-main-is-captured-and-triaged-when-a-patch-on-release-x.y-takes-its-fix',
    );
  });

  it('AC 1: the version is 2.4 or later, its line names task-305 and dl-206, the Date is the edit date or later', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(2004);
    expect(version![3]).toContain('task-305');
    expect(version![3]).toContain('dl-206');
    const date = /\*\*Date:\*\* (\d{4}-\d\d-\d\d)/.exec(TEXT);
    expect(date).not.toBeNull();
    expect((date?.[1] ?? '') >= '2026-10-28').toBe(true);
  });
});

/**
 * task-306 — `git-conventions` §1 rule 6 names the phase that runs the merge forward, `release-publishing`'s
 * `merge-forward` (`bug-428`, `release-planning-rel-v0.3.2-plan` R8), and the sequence it runs: the merge in a
 * detached worktree at `origin/main`, the version-bump test and the governance check there, `git push origin
 * HEAD:main`, then `git merge --ff-only origin/main` in the shared working tree; a minor records the phase with
 * `workflow finalize`. "Until a workflow declares the step" is gone. Red-first (design D1, approver-accepted).
 *
 * Pins are substrings of whitespace-flattened §1 (task-276), each absence in the same `it` as its positive; the
 * seven `task-290` rule-6 phrases are re-asserted beside the new text. Version pins are "≥" plus the version line
 * naming the task (bug-314).
 */
describe('git-conventions §1 rule 6 — the merge-forward phase (task-306)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const f1 = flat(section('1. Branches'));
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  it("AC 2: rule 6 names release-publishing's merge-forward phase and its commands in order, no longer 'run by hand'; task-290's rule-6 phrases stay", () => {
    expect(f1).toContain("`release-publishing`'s `merge-forward` phase");
    const commands = [
      '`git worktree add --detach <path> origin/main`',
      '`git merge --no-ff --no-commit origin/release/X.Y`',
      '`npx jest test/lint/version-bump.test.ts`',
      '`node scripts/check-governance.cjs --base origin/main`',
      '`git push origin HEAD:main`',
      '`git merge --ff-only origin/main`',
    ];
    for (const command of commands) expect([command, f1.includes(command)]).toEqual([command, true]);
    const at = (s: string): number => f1.indexOf(s);
    expect(at('`git worktree add --detach <path> origin/main`')).toBeLessThan(at('`git merge --no-ff --no-commit origin/release/X.Y`'));
    expect(at('`git merge --no-ff --no-commit origin/release/X.Y`')).toBeLessThan(at('`git push origin HEAD:main`'));
    expect(at('`git push origin HEAD:main`')).toBeLessThan(at('`git merge --ff-only origin/main`'));
    expect(f1).toContain('A minor has no merge forward');
    expect(f1).toContain('`workflow finalize`');
    expect(f1).not.toContain('Until a workflow declares the step');
    // task-290 AC 2's phrases (C1 (b) (i)), kept verbatim.
    expect(f1).toContain('`dl-185` C1 (b)');
    expect(f1).toContain('once per patch');
    expect(f1).toContain("by the coordinator of the patch's `release-publishing`");
    expect(f1).toContain("as that phase's last step, after the patch tag");
    expect(f1).toContain('in a worktree of its own on `main`');
    expect(f1).toContain("a detached worktree at `main`'s head");
    expect(f1).toContain('resolved by a developer, as §2 does for syncs');
  });

  it('AC 2: the version is 2.5 or later, its 2.5 entry names task-306 and bug-428 and keeps (prev 2.4; the Date is the edit date or later', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(2005);
    const rest = version![3] ?? '';
    const prev24 = rest.indexOf('(prev 2.4');
    expect(prev24).toBeGreaterThan(0);
    const entry = rest.slice(0, prev24);
    expect(entry).toContain('2.5');
    expect(entry).toContain('task-306');
    expect(entry).toContain('bug-428');
    const date = /\*\*Date:\*\* (\d{4}-\d\d-\d\d)/.exec(TEXT);
    expect(date).not.toBeNull();
    expect((date?.[1] ?? '') >= '2026-10-28').toBe(true);
  });
});

/**
 * task-328 (`bug-444`, `bug-391`) — §9 names the two checks the governance script gains: an `Approver:` line on the
 * three `workflow:` record subjects, and a `WingFoil-*` trailer outside the final paragraph. Red-first (the text is
 * new, design D5): substrings of whitespace-flattened §9, and a version of 2.6 or later whose line names the task and
 * both bugs (robust to a later re-bump).
 */
describe('git-conventions §9 — workflow records and trailer paragraph (task-328)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const f9 = flat(section('9. Checks on pushed commits'));
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  it('AC 3: §9 names the Approver: check on a workflow: finalize, adopt or rekey record and cites bug-444', () => {
    expect(f9).toContain('an `Approver:` line on a `workflow: finalize`, `workflow: adopt` or `workflow: rekey` record, when it has one');
    expect(f9).toContain('`bug-444`');
  });

  it('AC 3: §9 names the WingFoil-* trailer outside the final paragraph and cites §8 and bug-391', () => {
    expect(f9).toContain("a `WingFoil-*` trailer outside the commit's final paragraph (§8, `bug-391`)");
  });

  it('AC 3: the version is 2.6 or later, its line names task-328, bug-444 and bug-391, the Date is 2026-10-31 or later', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(2006);
    for (const id of ['task-328', 'bug-444', 'bug-391']) expect(version![3]).toContain(id);
    const date = /\*\*Date:\*\* (\d{4}-\d\d-\d\d)/.exec(TEXT);
    expect(date).not.toBeNull();
    expect((date?.[1] ?? '') >= '2026-10-31').toBe(true);
  });
});

/**
 * task-366 (`dl-190` (a), `bug-448`; design item 7, D6, D11, D14) — red-first, the texts are new:
 * - AC 5: §9 requires the pre-push hook, installed by `npm run setup:hooks` (`dl-190` (a));
 * - AC 9: §1 rule 6 says how a gated finding the approver accepted before is carried at the merge forward (`bug-448`):
 *   named in the `--reason` of the `merge-forward` phase's `workflow finalize`, the check still run, any other gated
 *   finding aborting the merge forward; rule 6's commands keep their order (task-306's pins, re-asserted here);
 * - the version is 3.0 or later, its entry naming `task-366` and `bug-448` and keeping `(prev 2.9`; the Date is
 *   2026-11-24 or later.
 * Substrings of whitespace-flattened text (task-276), each absence beside its positive; version pins "≥" plus the
 * entry naming the task (bug-314).
 */
describe('git-conventions §1 rule 6 and §9 — dl-190 (a), bug-448 (task-366)', () => {
  const flat = (s: string): string => s.replace(/\s+/g, ' ');
  const f1 = flat(section('1. Branches'));
  const f9 = flat(section('9. Checks on pushed commits'));
  const header = TEXT.slice(0, TEXT.indexOf('\n---', 4));

  it('AC 5: §9 requires the pre-push hook, installed with npm run setup:hooks, citing dl-190 (a)', () => {
    expect(f9).toContain('The pre-push hook is required');
    expect(f9).toContain('`npm run setup:hooks`');
    expect(f9).toContain('`dl-190` (a)');
  });

  it('AC 9: rule 6 states how a finding the approver accepted is carried at the merge forward, citing bug-448', () => {
    expect(f1).toContain('unless the approver accepted it before');
    expect(f1).toContain('`bug-448`');
    expect(f1).toContain("the `--reason` of the `merge-forward` phase's `workflow finalize`");
    expect(f1).toContain('aborts the merge forward');
  });

  it("AC 9: rule 6's commands are still there, in order", () => {
    const commands = [
      '`git worktree add --detach <path> origin/main`',
      '`git merge --no-ff --no-commit origin/release/X.Y`',
      '`npx jest test/lint/version-bump.test.ts`',
      '`node scripts/check-governance.cjs --base origin/main`',
      '`git push origin HEAD:main`',
      '`git merge --ff-only origin/main`',
    ];
    const at = commands.map((command) => f1.indexOf(command));
    for (const [i, command] of commands.entries()) expect([command, (at[i] ?? -1) >= 0]).toEqual([command, true]);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it('the version is 3.0 or later, its entry names task-366 and bug-448 and keeps (prev 2.9; the Date is 2026-11-24 or later', () => {
    const version = /^version: "(\d+)\.(\d+)"(.*)$/m.exec(header);
    expect(version).not.toBeNull();
    expect(Number(version![1]) * 1000 + Number(version![2])).toBeGreaterThanOrEqual(3000);
    const rest = version![3] ?? '';
    const prev29 = rest.indexOf('(prev 2.9');
    expect(prev29).toBeGreaterThan(0);
    const entry = rest.slice(0, prev29);
    expect(entry).toContain('task-366');
    expect(entry).toContain('bug-448');
    const date = /\*\*Date:\*\* (\d{4}-\d\d-\d\d)/.exec(TEXT);
    expect(date).not.toBeNull();
    expect((date?.[1] ?? '') >= '2026-11-24').toBe(true);
  });
});
