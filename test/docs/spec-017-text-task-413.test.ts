/**
 * task-413 — the text of `spec-017` and `spec-008` after the approver's `memory amend` at the design gate
 * (`bug-294`, `bug-295`, `bug-315`, `bug-517`, `bug-542`, `bug-589`, `dl-161` (A)). Reads the committed files.
 *
 * - AC 4 (red-first against the text before the amendment, `git show 213296dd6:<spec path>`): §12 states no count of
 *   workflows, phases, warnings or checkpoints, points at the conformance test, and its mid-release paragraph names
 *   the four records of `dev-loop`.
 * - AC 5 / AC 6: the body of `spec-017` cites no `06_features.md`, `initial-design.yaml` or `APPROVER_ROLE` by line
 *   number (the Revision notes, after `## Process Notes`, keep the history as written).
 * - AC 7 (documentation half): `spec-008` §2's `--format` row states the stderr of `workflow list` and `workflow show`.
 * - AC 8 (documentation half): §12 says ADRs and decision-logs are out of `end-of-life`'s scope and which release line
 *   `sunset` resolves.
 * - AC 1 / AC 3: §4.1 states the rule for an action naming several selected types; §4.3 says which evidence can be false.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..');
const SPECS = join(ROOT, 'docs', '04_memory', 'design', 'specs');

function read(name: string): string {
  return readFileSync(join(SPECS, name), 'utf8');
}

const SPEC_017 = read('spec-017-workflow-commands-and-state-deduction.md');
const SPEC_008 = read('spec-008-cli-grammar.md');

/** The text of `spec-017` before its Process Notes: the Revision notes after them keep the older citations. */
const BODY = SPEC_017.slice(0, SPEC_017.indexOf('\n## Process Notes'));

function section12(): string {
  const start = SPEC_017.indexOf('### 12. Conformance of this repository');
  const end = SPEC_017.indexOf('### 13. Open questions');
  return SPEC_017.slice(start, end).replace(/\s+/g, ' ');
}

describe('task-413 AC 4 — spec-017 §12 states no figure and names the four records (bug-315)', () => {
  it('has a section 12 to read', () => {
    expect(section12().length).toBeGreaterThan(200);
  });

  it('states no count of workflows, phases, warnings, checkpoints or approvals, and points at the conformance test', () => {
    const text = section12();
    expect(text).not.toMatch(/\b\d+\s+(workflows|phases|warnings|errors|checkpoints?|approvals)\b/i);
    expect(text).not.toMatch(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen|seventeen)\s+(checkpoint|warning|approval)/i);
    expect(text).toContain('test/core/workflow-repository-conformance.test.ts');
  });

  it('its mid-release paragraph names the four records of dev-loop: design, red, green and refactor', () => {
    const text = section12();
    const paragraph = /Instances started mid-release:\*[^]*?(?= - \*Specification directories)/.exec(text)?.[0] ?? '';
    expect(paragraph).toMatch(/four records/);
    for (const phase of ['design', 'red', 'green', 'refactor']) expect(paragraph).toContain(phase);
  });
});

describe('task-413 AC 8 — spec-017 §12 states how ADRs and decision-logs are retired, and which line sunset closes (dl-161)', () => {
  it('end-of-life retires releases only; an adr by its supersedes, a decision-log by memory deprecate', () => {
    const text = section12();
    expect(text).toMatch(/end-of-life\.deprecate` retires releases only/);
    expect(text).toContain('supersedes:');
    expect(text).toMatch(/decision-log by `memory deprecate`/);
    expect(text).toMatch(/`sunset` resolves `\{release-line\.version\}` to that first line/);
  });
});

describe('task-413 AC 1 / AC 3 — §4.1 and §4.3 state the rules (bug-294, bug-295)', () => {
  it('§4.1: an action names at most one selected type; one naming several is not expanded', () => {
    const text = BODY.replace(/\s+/g, ' ');
    expect(text).toContain('An action names at most one selected type.');
    expect(text).toMatch(/not expanded into pairs/);
  });

  it('§4.3: a typed set_state on created elements is not evidence by itself, and a literal produces proves existence only', () => {
    const text = BODY.replace(/\s+/g, ' ');
    expect(text).toContain('**Evidence that can be false**');
    expect(text).toMatch(/A literal `produces` path proves that the file exists, not that the phase changed it/);
    expect(text).toMatch(/`retro-\{release\.version\}` in `draft` or `in-discussion`/);
  });
});

describe('task-413 AC 5 / AC 6 — spec-017 cites files by symbol, key or heading, not by line number (bug-517, bug-542, dl-075)', () => {
  it('no 06_features.md or initial-design.yaml citation carries a line number', () => {
    expect(BODY).not.toMatch(/(06_features\.md|initial-design\.yaml)`?\s*[:(]\s*:?\d/);
    expect(BODY).not.toMatch(/(06_features\.md|initial-design\.yaml)`?:\d/);
  });

  it('APPROVER_ROLE has no line number beside it, nor does src/core/approval-authority.ts', () => {
    expect(BODY).not.toMatch(/approval-authority\.ts`?:\d/);
    expect(BODY).not.toMatch(/APPROVER_ROLE[^\n]{0,80}:\d/);
  });

  it('no file reference in the body is followed by :<line>', () => {
    const offenders = BODY.split('\n')
      .map((line, i) => ({ line, n: i + 1 }))
      .filter(({ line }) => /\.(md|yaml|ts|cjs|json)`?:\d+/.test(line))
      .map(({ n, line }) => `${n}: ${line.trim().slice(0, 100)}`);
    expect(offenders).toEqual([]);
  });
});

describe('task-413 AC 7 — spec-008 §2 states the stderr of workflow list and workflow show (bug-589)', () => {
  it('the --format row names workflow tree among the readers and gives list and show the same stderr warnings', () => {
    const text = SPEC_008.replace(/\s+/g, ' ');
    expect(text).toMatch(/`workflow next`, `workflow status`, `workflow tree` and `agent list`/);
    expect(text).toMatch(/`workflow list` and `workflow show` write the same warnings on stderr under every format/);
  });
});
