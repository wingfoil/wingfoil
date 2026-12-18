/**
 * task-389 (tester, red): control characters in the console text outside the generic rendering (`bug-569`, AC 1, D4),
 * and a block-list item that starts with a line break (`bug-598`, AC 2, D2 (a)); `spec-008` §2 rules 2 and 7 and the
 * revision that task-389 records there, `spec-020` §7, `spec-016` §6.
 *
 * Black-box: the renderers are called through their exported entry points, and the governance script as a command.
 */
import { execFileSync } from 'node:child_process';

import { renderGenericConsole, renderSuccess } from '../../src/cli/output';
import { CORE_MODULES } from '../../src/core';
import { GOVERNANCE_CHECKS, renderVerifyConsole } from '../../src/core/governance-check';
import type { GovernanceReport } from '../../src/core/governance-check';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { spawnCapture } from './helpers/spawn-cli';

const hex = (char: string): string => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0');

/** Each: [name, the character]. Line feed is covered apart (it is escaped in a one-field-per-line text). */
const CONTROLS: ReadonlyArray<readonly [string, string]> = [
  ['ESC', '\u001b'],
  ['BEL', '\u0007'],
  ['tab', '\t'],
  ['DEL', '\u007f'],
  ['C1 CSI (U+009B)', '\u009b'],
  ['U+2028', '\u2028'],
  ['U+2029', '\u2029'],
  ['RLO (U+202E)', '\u202e'],
  ['LRI (U+2066)', '\u2066'],
  ['a lone surrogate', '\ud800'],
];

/** The characters JSON.stringify leaves raw (so `renderSuccess` has to escape them itself). */
const JSON_RAW = CONTROLS.filter(([name]) => !['ESC', 'BEL', 'tab', 'a lone surrogate'].includes(name));

function report(subject: string, message: string): GovernanceReport {
  return {
    head: 'a'.repeat(40),
    base: null,
    introducedAt: null,
    checks: GOVERNANCE_CHECKS.map((entry: { check: string; rule: string; since: string }) => ({ ...entry })),
    commits: { range: 1, memory: 1, other: 0, gated: 1 },
    findings: [{ sha: 'b'.repeat(40), subject, rule: 'authority', check: 'authority', message, gated: true }],
    stateUnchecked: [],
    verdict: 'fail',
  } as unknown as GovernanceReport;
}

describe('task-389 AC 1 — renderVerifyConsole escapes a finding\'s message and subject (spec-020 §7)', () => {
  it.each(CONTROLS)('%s prints as \\u and four hexadecimal digits, in both fields', (_name, char) => {
    const out = renderVerifyConsole(report(`s${char}s`, `m${char}m`));
    expect(out).not.toContain(char);
    expect(out).toContain(`s${hex(char)}s`);
    expect(out).toContain(`m${hex(char)}m`);
  });

  it('a line feed and a carriage return in the message or subject print as \\u000a and \\u000d: a commit cannot forge a line', () => {
    const out = renderVerifyConsole(report('one\ntwo', 'x\r\ny'));
    expect(out).toContain('one\\u000atwo');
    expect(out).toContain('x\\u000d\\u000ay');
    expect(out).not.toContain('two\n      ');
  });

  it('characterization: text with no control character prints as before', () => {
    const out = renderVerifyConsole(report('wf(task): submit t-1', 'plain message'));
    expect(out).toContain(`  ${'b'.repeat(40)} authority/authority: plain message\n      wf(task): submit t-1\n`);
  });
});

describe('task-389 AC 1 — agent show\'s console escapes every run-record value (spec-016 §6)', () => {
  const agentShow = (): { renderConsole?: (value: unknown) => string } => {
    const operation = CORE_MODULES.find((module) => module.name === 'agent')?.operations.agentShow;
    if (!operation) throw new Error('"agentShow" is not registered');
    return operation as { renderConsole?: (value: unknown) => string };
  };
  const value = (id: string, commit = 'c'.repeat(40)): unknown => ({
    baseline: { rev: 'HEAD', commit: 'd'.repeat(40) },
    run: {
      id,
      element: 'task:t-1',
      workflow: 'dev-loop',
      phase: 'design',
      role: 'architect',
      mode: 'fresh',
      agent: 'claude',
      adapter: 'custom/fake',
      agent_version: '1.2.3',
      model: 'not-reported',
      session: 'not-reported',
      tokens: { input: 1, output: 2, cache_read: 'not-reported', cache_write: 0 },
      wingfoil: '0.3.0 (unknown)',
      state_ref: 'a'.repeat(40),
      duration_ms: 5120,
      exit_status: 0,
      result: 'n/a',
      notes: 'none',
      agent_version_after: '1.2.4',
    },
    commit,
  });
  const render = (v: unknown): string => {
    const fn = agentShow().renderConsole;
    if (!fn) throw new Error('agentShow has no renderConsole');
    return fn(v);
  };

  it.each(CONTROLS)('%s in a string field prints as \\u and four hexadecimal digits', (_name, char) => {
    const out = render(value(`t-1/design/1${char}x`));
    expect(out).not.toContain(char);
    expect(out).toContain(`id: t-1/design/1${hex(char)}x\n`);
  });

  it('the commit value is escaped too', () => {
    const out = render(value('t-1/design/1', 'c\u001bc'));
    expect(out).not.toContain('\u001b');
    expect(out).toContain('commit: c\\u001bc\n');
  });

  it('a line feed in a value prints as \\u000a: a value cannot forge a field line', () => {
    const out = render(value('t-1/design/1\nrole: root'));
    expect(out).toContain('id: t-1/design/1\\u000arole: root\n');
    expect(out.split('\n').filter((line) => line.startsWith('role: '))).toEqual(['role: architect']);
  });
});

describe('task-389 AC 1 — renderSuccess\'s console branch escapes what JSON leaves raw (spec-008 §2)', () => {
  it.each(JSON_RAW)('%s prints as \\u and four hexadecimal digits, and the text still parses to the value', (_name, char) => {
    const input = { text: `a${char}b`, list: [`x${char}`] };
    const out = renderSuccess(input, 'console');
    expect(out).not.toContain(char);
    expect(out).toContain(`a${hex(char)}b`);
    expect(JSON.parse(out)).toEqual(input);
  });

  it('keeps JSON\'s own notation for the C0 controls (tab is \\t) and the layout\'s line feeds', () => {
    const out = renderSuccess({ t: 'a\tb\u001bc', k: 1 }, 'console');
    expect(out).toBe('{\n  "t": "a\\tb\\u001bc",\n  "k": 1\n}\n');
  });

  it('characterization: json and yaml are unchanged for a value holding DEL', () => {
    expect(renderSuccess({ t: 'a\u007fb' }, 'json')).toBe(JSON.stringify({ t: 'a\u007fb' }) + '\n');
    expect(renderSuccess({ t: 'a\u007fb' }, 'yaml')).not.toContain('\\u007f');
  });
});

describe('task-389 AC 1 (D4) — scripts/check-governance.cjs prints a finding\'s text escaped', () => {
  let root: string;
  afterEach(() => removeTempDir(root));

  it('a commit subject holding ESC and a bidirectional control reaches stdout as \\u escapes', () => {
    root = makeTempGitRepo();
    writeFixtureFile(root, '.wingfoil/memory.yaml', 'version: 1\ntypes:\n  task:\n    path: "docs/memory/task/{id}.md"\n    states:\n      sequence: [draft, pending]\n');
    writeFixtureFile(root, '.wingfoil/dna.yaml', 'version: 1.1\nmodules:\n  - name: core\n    path: src/core\nstacks:\n  technologies:\n    - name: TypeScript\n      category: language\nteam:\n  members:\n    - name: Dev\n      email: dev@example.invalid\n      roles: [ developer ]\n  roles:\n    - name: developer\npaths:\n  sources: [ src/ ]\n');
    git(root, ['add', '-A']);
    execFileSync('git', ['commit', '--quiet', '-m', 'chore: configure'], { cwd: root });
    writeFixtureFile(root, 'README.md', 'x\n');
    git(root, ['add', '-A']);
    execFileSync('git', ['commit', '--quiet', '-m', 'wf(task): schedule t-1 \u001b[31mred\u202e'], { cwd: root });
    const run = spawnCapture('node', ['scripts/check-governance.cjs', '--root', root]);
    expect(run.stdout).toContain('schedule t-1');
    expect(run.stdout).not.toContain('\u001b');
    expect(run.stdout).not.toContain('\u202e');
    expect(run.stdout).toContain('\\u001b[31mred\\u202e');
  });
});

describe('task-389 AC 2 — a block-list item that starts with a line break (spec-008 §2 rule 7, D2 (a))', () => {
  const plain = (value: unknown): string => renderGenericConsole(value, { color: false });
  const lines = (...all: readonly string[]): string => all.join('\n') + '\n';

  it('the leading line break is not printed: the first visible line follows the dash', () => {
    expect(plain({ items: ['\nabc', 'x'] })).toBe(lines('items:', '  - abc', '  - x'));
  });

  it('several leading empty lines are dropped, the lines after the first visible one hang as before', () => {
    expect(plain({ items: ['\n\nabc\nd', 'x'] })).toBe(lines('items:', '  - abc', '    d', '  - x'));
  });

  it('a leading blank line (spaces) is dropped as well', () => {
    expect(plain({ items: [' \nabc', 'x'] })).toBe(lines('items:', '  - abc', '  - x'));
  });

  it('a warning item follows the same rule', () => {
    expect(plain({ warnings: ['\nabc'] })).toBe(lines('warnings:', '  ⚠ - abc'));
  });

  it('characterization: an item of line breaks only is `- ""`, a string under a key keeps its leading empty line, an inner empty line stays', () => {
    expect(plain({ items: ['\n', 'x'] })).toBe(lines('items:', '  - ""', '  - x'));
    expect(plain({ k: '\nabc' })).toBe('k:\n\n  abc\n');
    expect(plain({ issues: ['a\n\nb'] })).toBe(lines('issues:', '  ⚠ - a', '', '      b'));
  });
});
