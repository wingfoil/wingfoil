/**
 * task-405 (red, second pass; `spec-022` §2; `spec-006` §3's Memory table and `dl-200` (a): `memory validate` and
 * `memory submit` call one check function, `checkMemorySubmit`, with no second copy of a check) — the secret scan is
 * one of the checks `checkMemorySubmit` runs, as its last, so `memory validate` reports what `memory submit` refuses.
 *
 * - a document with a blocking finding: `memory validate` reports the finding `memory submit` refuses with — the same
 *   code, the same message, word for word — fails (exit 1) and writes nothing; `checkMemorySubmit` itself refuses it;
 * - a document with a warning finding: `memory validate` exits 0 and reports the same warning line as `memory submit`,
 *   once;
 * - a document that also breaks an existing check (a required field left empty) gets that check's refusal, not the
 *   scan's: every existing refusal wins over the scan;
 * - no message holds the matched text;
 * - structural, beside `memory-validate-one-check.test.ts`: `memorySubmit` and `memoryValidate` do not call
 *   `scanDocumentForSecrets` themselves, and `checkMemorySubmit` does.
 *
 * Every secret-shaped value is assembled at runtime from pieces (`security-secrets` S1, `dl-122`).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkMemorySubmit, CORE_MODULES } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import { prepareMemoryTransition } from '../../src/core/memory-transition';
import type { CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { removeTempDir } from '../storage/helpers/git-fixture';
import { FAKE_API_KEY_ASSIGNMENT } from '../validation/helpers/secret-fixtures';
import { BLANK_TITLE_ID, BLANK_TITLE_PATH, CLEAN_ID, CLEAN_PATH, CLEAN_TEXT, copyProject, fixtureDoc, gitState, memoryValidateFixture } from './helpers/memory-validate-fixture';

jest.setTimeout(120_000);

type Result = CoreResult<unknown> & { failed?: { message: string }; warnings?: readonly string[] };

/** The credential's value inside {@link FAKE_API_KEY_ASSIGNMENT}: it must never reach a message. */
const CREDENTIAL_VALUE = ['sk_live_', 'fake1234567890abcdef'].join('');
/** A warning-level line: `generic-high-entropy-string`. */
const WARN_LINE = ['auth: fakeFAKEfake', 'FAKEfakeFAKEfakeFAKE1234'].join('');

function memoryOperation(name: string): CoreOperation | undefined {
  return CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
}

async function run(name: string, root: string, id: string): Promise<Result> {
  const operation = memoryOperation(name);
  expect(operation).toBeDefined();
  if (!operation) throw new Error(`no \`${name}\` operation registered in the \`memory\` module`);
  return (await operation.fn({ root, positional: id, positionals: [id] })) as Result;
}

function lineOf(text: string, needle: string): number {
  const index = text.split('\n').findIndex((line) => line.includes(needle));
  if (index === -1) throw new Error(`fixture bug: ${needle} not in the document`);
  return index + 1;
}

/** The clean fixture task with `extra` appended to its body, written to the working tree only. */
function withBody(root: string, extra: string): string {
  const text = `${CLEAN_TEXT}\n${extra}\n`;
  writeFileSync(join(root, CLEAN_PATH), text, 'utf-8');
  return text;
}

describe('task-405 — memory validate runs the secret scan memory submit runs (spec-022 §2, dl-200 (a))', () => {
  let base: string;
  beforeAll(() => {
    base = memoryValidateFixture();
  });
  afterAll(() => removeTempDir(base));

  it('a blocking finding: validate reports memory submit\'s refusal word for word, fails (exit 1) and writes nothing', async () => {
    const repo = copyProject(base);
    const copy = copyProject(base);
    try {
      const text = withBody(repo, FAKE_API_KEY_ASSIGNMENT);
      withBody(copy, FAKE_API_KEY_ASSIGNMENT);
      const before = gitState(repo);

      const validated = await run('memoryValidate', repo, CLEAN_ID);
      const refused = await run('memorySubmit', copy, CLEAN_ID);

      expect(refused.ok).toBe(false);
      expect(validated.ok).toBe(true);
      if (refused.ok || !validated.ok) return;
      expect(refused.error.code).toBe('VALIDATION');
      expect(refused.error.message).toContain(`${CLEAN_PATH}:${lineOf(text, FAKE_API_KEY_ASSIGNMENT)}: secret pattern generic-api-key-assignment (spec-007)`);
      const findings = (validated.value as { findings: unknown }).findings;
      expect(findings).toEqual([{ code: refused.error.code, message: refused.error.message }]);
      expect(validated.failed).toEqual({ message: `memory submit would refuse ${CLEAN_ID}: ${refused.error.message}` });
      expect(exitCodeForResult(validated)).toBe(1);
      expect(JSON.stringify(validated)).not.toContain(CREDENTIAL_VALUE);
      expect(gitState(repo)).toEqual(before);
    } finally {
      removeTempDir(repo);
      removeTempDir(copy);
    }
  });

  it('a warning finding: validate exits 0 and reports the same warning line memory submit does, once', async () => {
    const repo = copyProject(base);
    const copy = copyProject(base);
    try {
      const text = withBody(repo, WARN_LINE);
      withBody(copy, WARN_LINE);
      const before = gitState(repo);

      const validated = await run('memoryValidate', repo, CLEAN_ID);
      const submitted = await run('memorySubmit', copy, CLEAN_ID);

      expect(submitted.ok).toBe(true);
      expect(validated.ok).toBe(true);
      if (!submitted.ok || !validated.ok) return;
      const line = `${CLEAN_PATH}:${lineOf(text, WARN_LINE)}: secret pattern generic-high-entropy-string (spec-007, warn)`;
      expect(submitted.warnings).toEqual([line]);
      expect(validated.warnings).toEqual([line]);
      expect(validated.failed).toBeUndefined();
      expect((validated.value as { findings: unknown }).findings).toEqual([]);
      expect(exitCodeForResult(validated)).toBe(0);
      expect(gitState(repo)).toEqual(before);
    } finally {
      removeTempDir(repo);
      removeTempDir(copy);
    }
  });

  it('checkMemorySubmit itself refuses the blocking document, without the matched text, and returns the warning with `rendered` on a warning one', async () => {
    const repo = copyProject(base);
    try {
      withBody(repo, FAKE_API_KEY_ASSIGNMENT);
      const prepared = prepareMemoryTransition(repo, CLEAN_ID, 'submit');
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      const checked = (await checkMemorySubmit(repo, prepared.value)) as CoreResult<{ rendered: string; warnings?: readonly string[] }>;
      expect(checked.ok).toBe(false);
      if (checked.ok) return;
      expect(checked.error.code).toBe('VALIDATION');
      expect(checked.error.message).toContain('secret pattern generic-api-key-assignment (spec-007)');
      expect(checked.error.message).not.toContain(CREDENTIAL_VALUE);

      const text = withBody(repo, WARN_LINE);
      const again = prepareMemoryTransition(repo, CLEAN_ID, 'submit');
      expect(again.ok).toBe(true);
      if (!again.ok) return;
      const warned = (await checkMemorySubmit(repo, again.value)) as CoreResult<{ rendered: string; warnings?: readonly string[] }>;
      expect(warned.ok).toBe(true);
      if (!warned.ok) return;
      expect(warned.value.warnings).toEqual([`${CLEAN_PATH}:${lineOf(text, WARN_LINE)}: secret pattern generic-high-entropy-string (spec-007, warn)`]);
      expect(warned.value.rendered).toContain('status: pending');
    } finally {
      removeTempDir(repo);
    }
  });

  it('a document that also breaks an existing check (an empty required field): that check\'s refusal wins, in validate and in checkMemorySubmit', async () => {
    const repo = copyProject(base);
    const copy = copyProject(base);
    try {
      const doc = `${fixtureDoc(BLANK_TITLE_ID, 'task', '', 'draft')}\n${FAKE_API_KEY_ASSIGNMENT}\n`;
      writeFileSync(join(repo, BLANK_TITLE_PATH), doc, 'utf-8');
      writeFileSync(join(copy, BLANK_TITLE_PATH), doc, 'utf-8');

      const validated = await run('memoryValidate', repo, BLANK_TITLE_ID);
      const refused = await run('memorySubmit', copy, BLANK_TITLE_ID);
      expect(refused.ok).toBe(false);
      expect(validated.ok).toBe(true);
      if (refused.ok || !validated.ok) return;
      expect(refused.error.message).toBe('missing required field on submit: title');
      expect((validated.value as { findings: unknown }).findings).toEqual([{ code: refused.error.code, message: refused.error.message }]);
      expect(JSON.stringify(validated)).not.toContain(CREDENTIAL_VALUE);

      const prepared = prepareMemoryTransition(repo, BLANK_TITLE_ID, 'submit');
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) return;
      const checked = (await checkMemorySubmit(repo, prepared.value)) as CoreResult<unknown>;
      expect(checked.ok).toBe(false);
      if (checked.ok) return;
      expect(checked.error.message).toBe('missing required field on submit: title');
    } finally {
      removeTempDir(repo);
      removeTempDir(copy);
    }
  });
});

describe('task-405 — the scan is called in the one check function, not in the verbs (structural)', () => {
  function sourceOf(name: string): string {
    const operation = memoryOperation(name);
    expect(operation).toBeDefined();
    return operation?.fn.toString() ?? '';
  }

  it.each([['memorySubmit'], ['memoryValidate']])('%s does not call scanDocumentForSecrets itself', (name) => {
    expect({ name, scanDocumentForSecrets: /\bscanDocumentForSecrets\b/.test(sourceOf(name)) }).toEqual({ name, scanDocumentForSecrets: false });
  });

  it('checkMemorySubmit calls scanDocumentForSecrets', () => {
    expect(/\bscanDocumentForSecrets\b/.test(checkMemorySubmit.toString())).toBe(true);
  });

  it('memoryAmend keeps its own call (it has no validate counterpart)', () => {
    expect(/\bscanDocumentForSecrets\b/.test(sourceOf('memoryAmend'))).toBe(true);
  });
});
