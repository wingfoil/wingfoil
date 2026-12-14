/**
 * task-385 AC 8 (`dl-248` D5, D7; approver rulings at the design gate, 2026-12-03) — the `wingfoil-cli` directive 1.9
 * has a section `## 6. The script runner`: the `runner` directive the script runner's common files cite, what the line
 * runs (`dl-248` D4), what a launched agent may do, the bans and their limits (D3, D13), how the approver rules, how a
 * new version arrives (D1, D2), and the build the script runner runs, the exception to §1 (D7).
 *
 * Live-directive suite (documentation AC, `testing` T1, red-first): every pin is a phrase the design marks ⟨pin⟩ in its
 * §6 text, matched with `prose()` (a run of spaces also matches a line break, so re-wrapping cannot fail a test), inside
 * `section(6)`; the helpers are those of `test/directives/wingfoil-cli.test.ts`, whose pin that the directive names no
 * bug id stays there. The version pin is "≥" plus the newest clause naming the task, the text before the first `(prev `
 * (`bug-314`), keeping the clauses `test/directives/wingfoil-cli-dl-205.test.ts` and `test/core/dev-loop-v2-6.test.ts`
 * read. Reads this repository's working tree.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const TEXT = readFileSync(join(ROOT, '.wingfoil', 'directives', 'custom', 'wingfoil-cli.md'), 'utf-8');

function section(number: number): string {
  const start = TEXT.search(new RegExp(`\\n## ${number}\\. `));
  if (start < 0) throw new Error(`wingfoil-cli has no section "## ${number}."`);
  const end = TEXT.indexOf('\n## ', start + 1);
  return TEXT.slice(start, end < 0 ? undefined : end);
}

/** `phrase` as a pattern in which every run of spaces also matches a line break, so re-wrapping the prose cannot fail a test. */
function prose(phrase: string): RegExp {
  return new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '\\s+'));
}

/** `major.minor` of a version value as one comparable number. */
function versionNumber(raw: string): number {
  const match = /^"?(\d+)\.(\d+)"?/.exec(raw);
  if (!match) throw new Error(`not a version: ${raw}`);
  return Number(match[1]) * 1000 + Number(match[2]);
}

describe('task-385 AC 8 — wingfoil-cli §6: the script runner (dl-248 D5, D7)', () => {
  it('red-first: a section "## 6. The script runner" exists', () => {
    expect(TEXT).toMatch(/\n## 6\. The script runner/);
  });

  it.each([
    ['it is the runner directive the common files cite', 'This section is the `runner` directive'],
    ['the local paths file is never committed', '`config/runner.local.yaml`, never committed'],
    ['each phase is launched, gated or excluded (D4)', "Each phase of `release-cycle`'s sub-workflows is launched, gated or excluded"],
    ['the excluded phases are listed under launch.manual', '`launch.manual`'],
    ['the launched and gated phases are listed under launch.allow', '`launch.allow`'],
    ['a launched agent never approves, rejects, amends or rules a gate', 'It never approves, rejects, amends or rules a gate'],
    ['push is off', '`push` is off'],
    ['a read ban is best effort, not a boundary', 'A read ban is best effort, not a boundary'],
    ['testing T3 stays a rule the reviewer checks', '`testing` T3 stays a rule the reviewer checks'],
    ['the rules limit mistakes, not a deliberate or injected action', 'these rules limit mistakes, not a deliberate or injected action'],
    ['the approver rules from the runner home with its gate.mjs', 'Gates, decisions and notices are ruled from `<runner home>` with its `gate.mjs`'],
    ["never the CLI of the line's checkout", "never the CLI of the line's checkout, which agents can modify"],
    ['the common files are never edited, reformatted or linted into shape', 'are never edited, reformatted or linted into shape here'],
    ["a defect in them goes to the runner's maintainers", "a defect in them goes to the runner's maintainers"],
    ["a new version arrives only as the maintainers' patch, applied by the approver", "A new version arrives only as the runner's maintainers' patch, applied by the approver"],
    ['the build the script runner runs is the exception to §1 (D7)', 'The build the script runner runs: the exception to §1'],
    ['config/runner.yaml cli: names the pinned build', '`node_modules/wingfoil-released/dist/cli.js`'],
    ['a fix reaches the steps only when the pin advances', "A fix merged into `main` reaches the script runner's steps only when the pin advances"],
  ])('red-first: §6 says %s', (_label, phrase) => {
    expect(section(6)).toMatch(prose(phrase));
  });

  it('red-first: `version:` is "1.9" or later, its newest clause names task-385 and dl-248 D5, and the comment keeps task-348, task-367 and `prev 1.5`', () => {
    const line = /^version:\s*"?([0-9.]+)"?[^#\n]*#(.*)$/m.exec(TEXT);
    expect(line).not.toBeNull();
    expect(versionNumber(line![1] ?? '')).toBeGreaterThanOrEqual(1009);
    const comment = line![2] ?? '';
    const cut = comment.indexOf('(prev ');
    const head = cut < 0 ? comment : comment.slice(0, cut);
    expect(head).toContain('task-385');
    expect(head).toContain('dl-248 D5');
    expect(comment).toContain('task-348');
    expect(comment).toContain('task-367');
    expect(comment).toContain('prev 1.5');
  });
});

/**
 * task-427, the approver's design-gate ruling D2 (a) (`dl-248`'s revision of 2026-12-14): §6's "What the line runs"
 * states the stopgap in one sentence, the design's own, and the directive's version is 2.0 or later with a newest clause,
 * the comment text before the 1.9 clause (`1.9 §6`), that names task-427. Green prepends that clause before the 1.9 one,
 * so the task-385 version case above keeps reading its clauses.
 */
describe("task-427 D2 (a) — wingfoil-cli §6 states the launch.manual stopgap (dl-248's revision of 2026-12-14)", () => {
  it('red-first: §6 says that until the next adoption of the script runner, dev-loop.start, design, review and done are in launch.manual and run by hand', () => {
    expect(section(6)).toMatch(
      prose(
        "Until the next adoption of the script runner, `dev-loop.start`, `design`, `review` and `done` are in `launch.manual` and run by hand (`dl-248`'s revision of 2026-12-14)",
      ),
    );
  });

  it('red-first: `version:` is "2.0" or later, and its newest clause, before the 1.9 clause, names task-427', () => {
    const line = /^version:\s*"?([0-9.]+)"?[^#\n]*#(.*)$/m.exec(TEXT);
    expect(line).not.toBeNull();
    expect(versionNumber(line![1] ?? '')).toBeGreaterThanOrEqual(2000);
    const comment = line![2] ?? '';
    const cut = comment.indexOf('1.9 §6');
    const head = cut < 0 ? comment : comment.slice(0, cut);
    expect(head).toContain('task-427');
  });
});
