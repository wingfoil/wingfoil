/**
 * task-372 (`dl-200` (a), W1-R5; `spec-008` §6 and §12's `memory validate` rows, as amended at the design gate,
 * `bce2918c6`) — the project `memory validate` is run on, and the copy `memory submit` is run on beside it. Not a
 * `.test.ts` file.
 *
 * The project is the REAL `wingfoil init` Scrum scaffold ({@link initWingfoilProject}, the function `wingfoil init
 * --template Scrum` runs) with one type appended to its `memory.yaml`, `card`, whose `active` state holds one element at
 * most (`limits: { active: 1 }`), and these documents:
 *
 * - committed: {@link CLEAN_ID} (byte for byte the file a real `memory add --type task --title "Probe task"` wrote, part
 *   1's `PROBE_TASK_TEXT`), {@link BLANK_TITLE_ID}, {@link PENDING_ID} (`status: pending`, a `gates` state: no `submit`
 *   edge leaves it), {@link HOLDER_ID} (`active`, the one slot) and {@link WAITING_ID} (`draft`, whose `submit` enters
 *   `active`), and a `README.md`;
 * - in the working tree only: {@link BLANK_TITLE_ID}'s `title` blanked, and {@link UNCOMMITTED_ID}, a document `HEAD`
 *   does not record.
 *
 * The same project was built by hand in a scratch repository outside the worktree (`node <worktree>/dist/cli.js init
 * --template Scrum`, the `card` type appended, the same files written and committed, the same two working-tree edits),
 * copied before any verb ran, and `memory submit <x> --format json` run on a fresh copy for each document: the refusal
 * messages {@link SUBMIT_REFUSALS} are what those runs printed as the `error` of their error document. The suites also
 * run `memory submit` on a copy of their own project and compare (the differential), so the literals and the live
 * refusal must agree.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';

import { initWingfoilProject } from '../../../src/core';
import { commitAll, fixtureDirPrefix, makeTempGitRepo, writeFixtureFile } from '../../storage/helpers/git-fixture';
import { PROBE_TASK_TEXT } from './memory-read-fixture';

export const CLEAN_ID = 'task-001-probe-task';
export const CLEAN_PATH = 'docs/memory/task/task-001-probe-task.md';
export const CLEAN_TEXT = PROBE_TASK_TEXT;

export const BLANK_TITLE_ID = 'task-002-blank-title';
export const BLANK_TITLE_PATH = 'docs/memory/task/task-002-blank-title.md';

export const PENDING_ID = 'task-003-already-pending';
export const PENDING_PATH = 'docs/memory/task/task-003-already-pending.md';

export const UNCOMMITTED_ID = 'task-004-uncommitted';
export const UNCOMMITTED_PATH = 'docs/memory/task/task-004-uncommitted.md';

export const HOLDER_ID = 'card-001-holder';
export const HOLDER_PATH = 'docs/memory/card/card-001-holder.md';
export const WAITING_ID = 'card-002-waiting';
export const WAITING_PATH = 'docs/memory/card/card-002-waiting.md';

export const MISSING_ID = 'task-999-x';

/** The type appended to the Scrum scaffold's `memory.yaml`: one slot in `active`. */
export const CARD_TYPE_YAML = `  card:
    path: docs/memory/card/{id}.md
    id_pattern: "card-{n}-{slug}"
    states:
      sequence: [ draft, active, done ]
      limits: { active: 1 }
`;

/** A minimal document of the fixture. */
export function fixtureDoc(id: string, type: string, title: string, status: string): string {
  return `---\nid: ${id}\ntype: ${type}\ntitle: "${title}"\nstatus: ${status}\n---\n\nBody of ${id}.\n`;
}

/**
 * The `error` of `memory submit <id> --format json`'s error document, for each document that refuses, as the real runs
 * on the scratch copy printed it (exit 1 each).
 */
export const SUBMIT_REFUSALS = {
  [BLANK_TITLE_ID]: 'missing required field on submit: title',
  [PENDING_ID]: "illegal transition pending -> (none) for type 'task'",
  [MISSING_ID]: 'document not found: task-999-x',
  [UNCOMMITTED_ID]:
    'document not found: task-004-uncommitted — docs/memory/task/task-004-uncommitted.md is not committed at HEAD, though it carries that id in the working tree. A transition is decided by the status the repository records (spec-006 §6 item 1, dl-080), so it acts only on a committed element; register a new element with `memory add`, then retry.',
  [WAITING_ID]:
    "WIP limit reached for 'active' on type 'card' (limit 1): held by card-001-holder. Move one of them out of 'active', then retry. The holders are counted at HEAD and on every local and remote-tracking branch that changed them since it forked from HEAD, so the count depends on which refs were last fetched; a holder another branch records is moved out on that branch.",
} as const;

/** The documents `memory submit` refuses, and whether the checks located the document before refusing. */
export const REFUSED_CASES: readonly { id: keyof typeof SUBMIT_REFUSALS; located: boolean; path?: string; type?: string; from?: string; to?: string }[] = [
  { id: BLANK_TITLE_ID, located: true, path: BLANK_TITLE_PATH, type: 'task', from: 'draft', to: 'pending' },
  // Located, but no `submit` edge leaves `pending`: the transition's target is not pinned (see the red notes).
  { id: PENDING_ID, located: true, path: PENDING_PATH, type: 'task', from: 'pending' },
  { id: MISSING_ID, located: false },
  { id: UNCOMMITTED_ID, located: false },
  { id: WAITING_ID, located: true, path: WAITING_PATH, type: 'card', from: 'draft', to: 'active' },
];

/** The project described above, in a temp repository. */
export function memoryValidateFixture(): string {
  const repo = makeTempGitRepo();
  const init = initWingfoilProject(repo, 'Scrum');
  if (!init.ok) throw new Error(`fixture bug: wingfoil init failed — ${init.error.message}`);
  appendFileSync(join(repo, '.wingfoil', 'memory.yaml'), CARD_TYPE_YAML, 'utf-8');
  writeFixtureFile(repo, CLEAN_PATH, CLEAN_TEXT);
  writeFixtureFile(repo, BLANK_TITLE_PATH, fixtureDoc(BLANK_TITLE_ID, 'task', 'Blank title', 'draft'));
  writeFixtureFile(repo, PENDING_PATH, fixtureDoc(PENDING_ID, 'task', 'Already pending', 'pending'));
  writeFixtureFile(repo, HOLDER_PATH, fixtureDoc(HOLDER_ID, 'card', 'Holder', 'active'));
  writeFixtureFile(repo, WAITING_PATH, fixtureDoc(WAITING_ID, 'card', 'Waiting', 'draft'));
  writeFixtureFile(repo, 'README.md', '# Fixture\n');
  commitAll(repo, 'seed task-372 memory validate fixture');
  writeFixtureFile(repo, BLANK_TITLE_PATH, fixtureDoc(BLANK_TITLE_ID, 'task', '', 'draft'));
  writeFixtureFile(repo, UNCOMMITTED_PATH, fixtureDoc(UNCOMMITTED_ID, 'task', 'Uncommitted', 'draft'));
  return repo;
}

/** An identical copy of `repo` — working tree, index and `.git` — in a new temp directory. */
export function copyProject(repo: string): string {
  const dest = mkdtempSync(fixtureDirPrefix());
  cpSync(repo, dest, { recursive: true });
  return dest;
}

/** What "writes nothing" compares: the working tree's status, `HEAD` and the index. */
export function gitState(repo: string): { status: string; head: string; index: string } {
  const out = (args: string[]): string => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf-8' });
  return {
    status: out(['status', '--porcelain', '--untracked-files=all']),
    head: out(['rev-parse', 'HEAD']),
    index: out(['ls-files', '-s']),
  };
}
