/**
 * task-372 refactor (characterization; W1-R5, design AC 3's rows 6–7) — which refusal wins when two of
 * `checkMemorySubmit`'s checks apply to one document, for `memory submit` and `memory validate` alike.
 *
 * Green 2 moved `memorySubmitFn`'s `Carries content:` wording (`describeSubmitContent`, `storesAsBlob`, which refuse
 * nothing, design row 7's note) after the pre-write checks, which used to run inside the commit step. This pins the
 * order the green already has: the required fields first, then the pre-write checks (here the divergent stage), and
 * the same message from both commands. It passes against the green's code (`334d4cb8d`); no behaviour is added.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES } from '../../src/core';
import type { CoreResult } from '../../src/core/types';
import { removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { BLANK_TITLE_ID, BLANK_TITLE_PATH, CLEAN_ID, CLEAN_PATH, CLEAN_TEXT, copyProject, fixtureDoc, memoryValidateFixture } from './helpers/memory-validate-fixture';

jest.setTimeout(120_000);

async function run(name: 'memorySubmit' | 'memoryValidate', root: string, id: string): Promise<CoreResult<unknown> & { failed?: { message: string } }> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: no \`${name}\` operation`);
  return (await operation.fn({ root, positional: id, positionals: [id] })) as CoreResult<unknown> & { failed?: { message: string } };
}

/** Stage a version of `path` that differs from both `HEAD` and the working tree, keeping the working tree's content. */
function stageDivergentCopy(repo: string, path: string, staged: string): void {
  const workingTree = readFileSync(join(repo, path), 'utf-8');
  writeFixtureFile(repo, path, staged);
  execFileSync('git', ['-C', repo, 'add', '--', path]);
  writeFixtureFile(repo, path, workingTree);
}

/** Both commands' messages on two identical copies of `repo`. */
async function bothMessages(repo: string, id: string): Promise<{ submit: string; validate: string }> {
  const forSubmit = copyProject(repo);
  try {
    const submitted = await run('memorySubmit', forSubmit, id);
    const validated = await run('memoryValidate', repo, id);
    if (submitted.ok) throw new Error('expected memory submit to refuse');
    if (!validated.ok) throw new Error('expected memory validate to report');
    return { submit: submitted.error.message, validate: (validated.value as { findings: { message: string }[] }).findings[0]?.message ?? '' };
  } finally {
    removeTempDir(forSubmit);
  }
}

describe('task-372 refactor — the refusal that wins when two of checkMemorySubmit\'s checks apply (characterization)', () => {
  let repo: string;
  beforeEach(() => {
    repo = memoryValidateFixture();
  });
  afterEach(() => removeTempDir(repo));

  it('a divergent staged copy alone: both commands refuse on the stage', async () => {
    stageDivergentCopy(repo, CLEAN_PATH, `${CLEAN_TEXT}\nStaged only.\n`);
    const { submit, validate } = await bothMessages(repo, CLEAN_ID);
    expect(submit).toMatch(/^refusing to commit docs\/memory\/task\/task-001-probe-task\.md: the index holds a staged version/);
    expect(validate).toBe(submit);
  });

  it('a blank required field and a divergent staged copy: the required field wins, in both commands', async () => {
    stageDivergentCopy(repo, BLANK_TITLE_PATH, fixtureDoc(BLANK_TITLE_ID, 'task', 'Staged title', 'draft'));
    const { submit, validate } = await bothMessages(repo, BLANK_TITLE_ID);
    expect(submit).toBe('missing required field on submit: title');
    expect(validate).toBe(submit);
  });
});
