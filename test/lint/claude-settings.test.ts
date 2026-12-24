/**
 * task-429 AC 7 (`dl-248`; the approver's design-gate rulings of 2026-12-21, D7: commit `.claude/settings.json`) — the
 * sessions' permissions are committed in `.claude/settings.json`, and `.gitignore` keeps the rest of `.claude/` out.
 *
 * - red-first: `.claude/settings.json` is tracked by git and parses as JSON; `git check-ignore --no-index` does not
 *   ignore it. characterization: it still ignores `.claude/settings.local.json` and any other file under `.claude/`.
 * - red-first: the file holds every rule of the common software base the script runner's maintainers sent. The base is
 *   copied below rule by rule (43 allow, 13 ask, 44 deny, pinned on the copy), because the suite reads nothing outside
 *   this repository: every base `allow` rule is in `permissions.allow`, every base `deny` rule in `permissions.deny`,
 *   and every base `ask` rule in `permissions.ask` or, stricter, in `permissions.deny` (the push forms, below).
 * - red-first: this repository's extras: `git push` denied in all four forms (`git push`, `git push *`,
 *   `git -C * push`, `git -C * push *`) and allowed in none; `workflow end` asked, the code build's form
 *   (`node dist/cli.js workflow end *`) included; `--no-index` denied for `git diff` and `git grep`; the code build
 *   allowed (`node dist/cli.js *`) with its `memory approve` and `memory reject` denied.
 * - red-first: no rule names an identity variable or a `GIT_*` prefix, no rule or key names a path outside this
 *   repository (`/home/`, `~/`, an absolute path), and no top-level key is a note (`_…`): the base's note named other
 *   projects and is dropped.
 *
 * Every read is lazy and checks the file exists first, so before green each case fails on its own assertion. Reads this repository's
 * working tree and index. Deterministic: fixed paths and rules, no clock.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { spawnCapture } from '../cli/helpers/spawn-cli';

const ROOT = join(__dirname, '..', '..');
const SETTINGS = '.claude/settings.json';

/** The common software base's rules, as the script runner's maintainers sent them (its note left out). */
const BASE_ALLOW = [
  'Bash(npm run -s wingfoil -- *)',
  'Bash(npm run wingfoil -- *)',
  'Bash(npx --no-install wingfoil *)',
  'Bash(git status)',
  'Bash(git status *)',
  'Bash(git log *)',
  'Bash(git show *)',
  'Bash(git diff *)',
  'Bash(git rev-parse *)',
  'Bash(git rev-list *)',
  'Bash(git merge-base *)',
  'Bash(git ls-files *)',
  'Bash(git ls-tree *)',
  'Bash(git grep *)',
  'Bash(git branch --show-current)',
  'Bash(git worktree list *)',
  'Bash(git fetch)',
  'Bash(git fetch *)',
  'Bash(git ls-remote *)',
  'Bash(git add *)',
  'Bash(git commit *)',
  'Bash(npm run -s build*)',
  'Bash(npm run build*)',
  'Bash(npm run -s test*)',
  'Bash(npm run test*)',
  'Bash(npm test*)',
  'Bash(npm run -s lint*)',
  'Bash(npm run lint*)',
  'Bash(npm run -s typecheck*)',
  'Bash(npm run typecheck*)',
  'Bash(npm ci --ignore-scripts*)',
  'Bash(npm view *)',
  'Bash(npm audit*)',
  'Bash(node --test *)',
  'Bash(node scripts/checks/*)',
  'Bash(gh run list *)',
  'Bash(gh run view *)',
  'Bash(gh run watch *)',
  'Bash(ls)',
  'Bash(ls *)',
  'Bash(date)',
  'Bash(date *)',
  'Bash(wc *)',
];
const BASE_ASK = [
  'Bash(git commit --amend *)',
  'Bash(git rebase *)',
  'Bash(git stash)',
  'Bash(git stash *)',
  'Bash(git push)',
  'Bash(git push *)',
  'Bash(npm audit fix*)',
  'Bash(npm run -s wingfoil -- workflow end *)',
  'Bash(npm run wingfoil -- workflow end *)',
  'Bash(npx --no-install wingfoil workflow end *)',
  'Bash(npx wingfoil workflow end *)',
  'Bash(git -C * push)',
  'Bash(git -C * push *)',
];
const BASE_DENY = [
  'Bash(npm run -s wingfoil -- memory approve *)',
  'Bash(npm run -s wingfoil -- memory reject *)',
  'Bash(npm run -s wingfoil -- memory deprecate *)',
  'Bash(npm run wingfoil -- memory approve *)',
  'Bash(npm run wingfoil -- memory reject *)',
  'Bash(npm run wingfoil -- memory deprecate *)',
  'Bash(npx --no-install wingfoil memory approve *)',
  'Bash(npx --no-install wingfoil memory reject *)',
  'Bash(npx --no-install wingfoil memory deprecate *)',
  'Bash(npx wingfoil memory approve *)',
  'Bash(npx wingfoil memory reject *)',
  'Bash(npx wingfoil memory deprecate *)',
  'Bash(git reset --hard *)',
  'Bash(git clean *)',
  'Bash(npm publish*)',
  'Bash(npm run -s publish*)',
  'Bash(npm run publish*)',
  'Bash(gh release create *)',
  'Bash(gh release delete *)',
  'Bash(node scripts/runner/run.mjs)',
  'Bash(node scripts/runner/run.mjs *)',
  'Bash(node scripts/runner/gate.mjs *)',
  'Bash(node scripts/runner/sync.mjs *)',
  'Edit(scripts/runner/**)',
  'Write(scripts/runner/**)',
  'Bash(npm run -s wingfoil -- workflow rekey *)',
  'Bash(npm run wingfoil -- workflow rekey *)',
  'Bash(npx --no-install wingfoil workflow rekey *)',
  'Bash(npx wingfoil workflow rekey *)',
  'Bash(npm run -s wingfoil -- memory amend *)',
  'Bash(npm run wingfoil -- memory amend *)',
  'Bash(npx --no-install wingfoil memory amend *)',
  'Bash(npx wingfoil memory amend *)',
  'Bash(node scripts/runner/gate.mjs)',
  'Bash(node scripts/runner/sync.mjs)',
  'Bash(scripts/runner/run.mjs*)',
  'Bash(scripts/runner/gate.mjs*)',
  'Bash(scripts/runner/sync.mjs*)',
  'Bash(./scripts/runner/*)',
  'Read(**/runner.local.yaml)',
  'Bash(git diff --no-index*)',
  'Bash(git diff * --no-index*)',
  'Bash(git grep --no-index*)',
  'Bash(git grep * --no-index*)',
];

/** The four forms of `git push` this repository denies (AC 7). */
const PUSH_FORMS = ['Bash(git push)', 'Bash(git push *)', 'Bash(git -C * push)', 'Bash(git -C * push *)'];

/** The `--no-index` forms of `git diff` and `git grep` (AC 7). */
const NO_INDEX_FORMS = ['Bash(git diff --no-index*)', 'Bash(git diff * --no-index*)', 'Bash(git grep --no-index*)', 'Bash(git grep * --no-index*)'];

/** The settings' parts this suite reads. */
interface Settings {
  readonly permissions?: { readonly allow?: readonly string[]; readonly ask?: readonly string[]; readonly deny?: readonly string[] };
  readonly [key: string]: unknown;
}

/** The file's text; before green, the missing file fails the case as an assertion, not as ENOENT. */
function settingsText(): string {
  const path = join(ROOT, SETTINGS);
  expect(existsSync(path)).toBe(true);
  return readFileSync(path, 'utf-8');
}

function settings(): Settings {
  return JSON.parse(settingsText()) as Settings;
}

function rules(kind: 'allow' | 'ask' | 'deny'): readonly string[] {
  return settings().permissions?.[kind] ?? [];
}

/** Every rule of the file, allow, ask and deny. */
function allRules(): string[] {
  return [...rules('allow'), ...rules('ask'), ...rules('deny')];
}

/** `git check-ignore --quiet --no-index <path>`: its exit status (0 ignored, 1 not ignored). */
function checkIgnore(path: string): number | null {
  return spawnCapture('git', ['-C', ROOT, 'check-ignore', '--quiet', '--no-index', path]).status;
}

describe('task-429 AC 7 — .claude/settings.json is committed, the rest of .claude/ is not (D7)', () => {
  it('red-first: .claude/settings.json is tracked by git and parses as JSON', () => {
    const run = spawnCapture('git', ['-C', ROOT, 'ls-files', '--', SETTINGS]);
    expect(run.stdout.split('\n').filter((line) => line.length > 0)).toEqual([SETTINGS]);
    expect(existsSync(join(ROOT, SETTINGS))).toBe(true);
    expect(() => settings()).not.toThrow();
  });

  it('red-first: .gitignore does not ignore .claude/settings.json', () => {
    expect(checkIgnore(SETTINGS)).toBe(1);
  });

  it('characterization: .gitignore still ignores .claude/settings.local.json and any other file under .claude/', () => {
    expect(checkIgnore('.claude/settings.local.json')).toBe(0);
    expect(checkIgnore('.claude/another-file.json')).toBe(0);
  });
});

describe('task-429 AC 7 — the common software base, every rule (D7)', () => {
  it('the copy of the base holds 43 allow, 13 ask and 44 deny rules', () => {
    expect([BASE_ALLOW.length, BASE_ASK.length, BASE_DENY.length]).toEqual([43, 13, 44]);
  });

  it('red-first: every allow rule of the base is in permissions.allow', () => {
    const allow = new Set(rules('allow'));
    expect(BASE_ALLOW.filter((rule) => !allow.has(rule))).toEqual([]);
  });

  it('red-first: every ask rule of the base is in permissions.ask, or stricter in permissions.deny', () => {
    const held = new Set([...rules('ask'), ...rules('deny')]);
    expect(BASE_ASK.filter((rule) => !held.has(rule))).toEqual([]);
  });

  it('red-first: every deny rule of the base is in permissions.deny', () => {
    const deny = new Set(rules('deny'));
    expect(BASE_DENY.filter((rule) => !deny.has(rule))).toEqual([]);
  });
});

describe("task-429 AC 7 — this repository's extras (D7)", () => {
  it('red-first: git push is denied in all four forms, and allowed in none', () => {
    expect(rules('deny')).toEqual(expect.arrayContaining(PUSH_FORMS));
    expect(rules('allow').filter((rule) => PUSH_FORMS.includes(rule))).toEqual([]);
  });

  it("red-first: workflow end is asked, the code build's form included", () => {
    expect(rules('ask')).toEqual(
      expect.arrayContaining(['Bash(npm run -s wingfoil -- workflow end *)', 'Bash(node dist/cli.js workflow end *)']),
    );
  });

  it('red-first: --no-index is denied for git diff and git grep', () => {
    expect(rules('deny')).toEqual(expect.arrayContaining(NO_INDEX_FORMS));
  });

  it('red-first: the code build is allowed, and its memory approve and memory reject are denied', () => {
    expect(rules('allow')).toContain('Bash(node dist/cli.js *)');
    expect(rules('deny')).toEqual(
      expect.arrayContaining(['Bash(node dist/cli.js memory approve *)', 'Bash(node dist/cli.js memory reject *)']),
    );
  });
});

describe('task-429 AC 7 — nothing outside this repository, no identity in a command (D7)', () => {
  it('red-first: no rule names an identity variable or a GIT_* prefix', () => {
    const rulesNow = allRules();
    expect(rulesNow.length).toBeGreaterThan(0);
    expect(rulesNow.filter((rule) => /GIT_|WINGFOIL_AGENT|CLAUDE_CODE_CHILD_SESSION|CODEX_SANDBOX|user\.name|user\.email/.test(rule))).toEqual([]);
  });

  it('red-first: no rule or key names /home/, ~/ or an absolute path', () => {
    const text = settingsText();
    expect(text).not.toContain('/home/');
    expect(text).not.toContain('~/');
    expect(allRules().filter((rule) => /\(\s*\//.test(rule) || /\s\/[A-Za-z]/.test(rule))).toEqual([]);
  });

  it("red-first: no top-level key is a note (the base's note is dropped)", () => {
    expect(Object.keys(settings()).filter((key) => key.startsWith('_'))).toEqual([]);
  });
});
