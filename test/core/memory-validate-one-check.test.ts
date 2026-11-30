/**
 * task-372 AC 4 (red-first; W1-R5; `dl-200` (a); `spec-006` §3's Memory table, `7dbf0e014`: "It and `memorySubmit` call
 * one check function, `checkMemorySubmit`, and neither holds a second copy of a check it runs"; `spec-008` §12's
 * `memory validate` row, `bce2918c6`; design "The one function (W1-R5, AC 4)" and D3 (a), as ruled at `9871bc8d7`) —
 * `memory validate` and `memory submit` call one check function, with no second copy.
 *
 * Structural, as `memory-transition-preamble.test.ts` is: each operation's compiled source is read with
 * `Function.prototype.toString`, the same text the CLI and the MCP Tool dispatch to.
 *
 * - `memory.memorySubmit` and `memory.memoryValidate` each call `checkMemorySubmit`, and neither calls
 *   `requireRequiredFields`, `checkMemoryTransition` or `renderSubmitDocument` itself (rows 6–7 of the design's table
 *   live in the one function);
 * - `checkMemorySubmit` (exported from `src/core`) calls `requireRequiredFields` and `checkMemoryTransition`;
 * - `memory.memoryValidate` locates the document through `prepareMemoryTransition` (row 5, the call `memory submit`
 *   reaches through `beginMemoryTransition`) and reads no git identity (`requireGitIdentity`, D3 (a));
 * - and the differential: on identical copies of one project, `checkMemorySubmit` on the prepared `submit` transition,
 *   `memory.memorySubmit` and `memory.memoryValidate` give one refusal — the same code, the same message — and on a
 *   clean document `checkMemorySubmit` returns the rendering `memory submit` writes.
 *
 * Expected red: `checkMemorySubmit` is not exported by `src/core` — `tsc` TS2305; under jest (`isolatedModules`) the
 * import is `undefined` and a call on it is a `TypeError`. The source assertions on `memorySubmit` fail on today's
 * source, and `memoryValidate` is not registered (`Received: undefined`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkMemorySubmit, CORE_MODULES } from '../../src/core';
import { prepareMemoryTransition } from '../../src/core/memory-transition';
import type { CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { removeTempDir } from '../storage/helpers/git-fixture';
import {
  BLANK_TITLE_ID,
  CLEAN_ID,
  CLEAN_PATH,
  REFUSED_CASES,
  SUBMIT_REFUSALS,
  copyProject,
  memoryValidateFixture,
} from './helpers/memory-validate-fixture';

jest.setTimeout(120_000);

function memoryOperation(name: string): CoreOperation | undefined {
  return CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
}

/**
 * The compiled source of a registered `memory` operation; the red's first assertion is that it is registered. The
 * assertions below compare booleans, not the source, so a failure names the pattern and never prints the source.
 */
function sourceOf(name: string): string {
  const operation = memoryOperation(name);
  expect(operation).toBeDefined();
  return operation?.fn.toString() ?? '';
}

describe('task-372 AC 4 — memory validate and memory submit call one check function (W1-R5)', () => {
  it.each([['memorySubmit'], ['memoryValidate']])('%s calls checkMemorySubmit', (name) => {
    expect({ name, checkMemorySubmit: /\bcheckMemorySubmit\b/.test(sourceOf(name)) }).toEqual({ name, checkMemorySubmit: true });
  });

  it.each([['memorySubmit'], ['memoryValidate']])('%s holds no second copy of the checks: no requireRequiredFields, checkMemoryTransition or renderSubmitDocument of its own', (name) => {
    const source = sourceOf(name);
    expect({
      name,
      requireRequiredFields: /\brequireRequiredFields\b/.test(source),
      checkMemoryTransition: /\bcheckMemoryTransition\b/.test(source),
      renderSubmitDocument: /\brenderSubmitDocument\b/.test(source),
    }).toEqual({ name, requireRequiredFields: false, checkMemoryTransition: false, renderSubmitDocument: false });
  });

  it('checkMemorySubmit is the one place the required-field and transition checks are called', () => {
    const source = checkMemorySubmit.toString();
    expect({ requireRequiredFields: /\brequireRequiredFields\b/.test(source), checkMemoryTransition: /\bcheckMemoryTransition\b/.test(source) }).toEqual({
      requireRequiredFields: true,
      checkMemoryTransition: true,
    });
  });

  it('memoryValidate locates the document through prepareMemoryTransition and reads no git identity', () => {
    const source = sourceOf('memoryValidate');
    expect({ prepareMemoryTransition: /\bprepareMemoryTransition\b/.test(source), requireGitIdentity: /\brequireGitIdentity\b/.test(source) }).toEqual({
      prepareMemoryTransition: true,
      requireGitIdentity: false,
    });
  });
});

describe('task-372 AC 4 — one check, two verbs, one message (the differential of AC 3)', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
  });
  afterAll(() => removeTempDir(repo));

  async function run(name: string, root: string, id: string): Promise<CoreResult<unknown>> {
    const operation = memoryOperation(name);
    expect(operation).toBeDefined();
    if (!operation) throw new Error(`no \`${name}\` operation registered in the \`memory\` module`);
    return (await operation.fn({ root, positional: id, positionals: [id] })) as CoreResult<unknown>;
  }

  it.each(REFUSED_CASES.map((c) => [c.id]))('`%s`: memory submit\'s refusal is the finding memory validate reports', async (id) => {
    const copy = copyProject(repo);
    try {
      const refused = await run('memorySubmit', copy, id);
      const validated = await run('memoryValidate', repo, id);
      expect(refused.ok).toBe(false);
      expect(validated.ok).toBe(true);
      if (refused.ok || !validated.ok) return;
      expect(refused.error.message).toBe(SUBMIT_REFUSALS[id as keyof typeof SUBMIT_REFUSALS]);
      expect((validated.value as { findings: unknown }).findings).toEqual([{ code: refused.error.code, message: refused.error.message }]);
    } finally {
      removeTempDir(copy);
    }
  });

  it('a blank working-tree title: checkMemorySubmit on the prepared submit refuses as memory submit does', async () => {
    const copy = copyProject(repo);
    try {
      const prepared = prepareMemoryTransition(repo, BLANK_TITLE_ID, 'submit');
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      const checked = (await checkMemorySubmit(repo, prepared.value)) as CoreResult<{ rendered: string }>;
      const refused = await run('memorySubmit', copy, BLANK_TITLE_ID);
      expect(checked.ok).toBe(false);
      expect(refused.ok).toBe(false);
      if (checked.ok || refused.ok) return;
      expect({ code: checked.error.code, message: checked.error.message }).toEqual({ code: refused.error.code, message: refused.error.message });
      expect(checked.error.message).toBe(SUBMIT_REFUSALS[BLANK_TITLE_ID]);
    } finally {
      removeTempDir(copy);
    }
  });

  it('a clean draft: checkMemorySubmit returns the rendering memory submit commits (only the status moves)', async () => {
    const copy = copyProject(repo);
    try {
      const prepared = prepareMemoryTransition(repo, CLEAN_ID, 'submit');
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      const checked = (await checkMemorySubmit(repo, prepared.value)) as CoreResult<{ rendered: string }>;
      expect(checked.ok).toBe(true);
      if (!checked.ok) return;
      const submitted = await run('memorySubmit', copy, CLEAN_ID);
      expect(submitted.ok).toBe(true);
      expect(checked.value.rendered).toBe(readFileSync(join(copy, CLEAN_PATH), 'utf-8'));
      expect(checked.value.rendered).toBe(readFileSync(join(repo, CLEAN_PATH), 'utf-8').replace('status: draft', 'status: pending'));
    } finally {
      removeTempDir(copy);
    }
  });
});
