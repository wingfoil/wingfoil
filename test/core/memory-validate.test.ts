/**
 * task-372 AC 3 (red-first; `dl-200` (a), W1-R5; `spec-008` §1, §5's fourth case, §6, §11 and §12's `memory validate`
 * row as amended at the design gate, `bce2918c6`; `spec-006` §2's `failed` and §3's Memory table, `7dbf0e014`;
 * `spec-005` §1, `70bbf2237`; design D3 (a) and D4 (a), as ruled at `9871bc8d7`) — `memory validate <document>`, in
 * process.
 *
 * The REGISTERED `memory.memoryValidate` operation (`mutates: false`, one required positional `document`, no flag and no
 * option) runs the checks `memory submit` runs on the document and writes nothing. Its value is the report `{target, id,
 * path, type, from, to, findings}` — `id` … `to` only when the checks located the document; on a clean document
 * `findings` is empty and the result carries no `failed` (exit 0); otherwise `findings` holds one `{code, message}`, the
 * refusal `memory submit` returns — its `CoreError` code and message, word for word — and the result carries `failed:
 * { message: 'memory submit would refuse <id>: <message>' }` (exit 1), `<id>` the full id, or the operand as given when
 * the checks refused before locating a document. A path operand (it holds a `/` or ends in `.md`) gives the id form's
 * report with `target` the path; the path refusals (outside the root, through a symbolic link, no pattern produces it,
 * missing, another file than `HEAD`'s) are `CoreError`s at exit 1, with no report. No git identity is needed. An absent
 * or blank `<document>` is a `UsageError`, `missing required argument: <document>`.
 *
 * The expected `{code, message}` of each finding is the `CoreError` the registered `memory.memorySubmit` returns on an
 * identical copy of the project, made before either operation runs (the differential); the messages are also pinned
 * literally, from the real `memory submit <x> --format json` runs `./helpers/memory-validate-fixture` names. The path
 * refusals' words are `spec-008` §6's row (the command does not exist yet).
 *
 * Expected red: `memoryValidate` is an operation, not an export, so `tsc` is clean; at runtime no `memoryValidate` is
 * registered on the `memory` module (the lookup returns `undefined`).
 */
import { execFileSync } from 'node:child_process';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildCliCommands } from '../../src/cli/registrar';
import { CORE_MODULES } from '../../src/core';
import { exitCodeForResult, exitCodeForThrow } from '../../src/core/exit-code';
import type { CoreModule, CoreOperation } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { UsageError } from '../../src/core/usage-error';
import { removeTempDir } from '../storage/helpers/git-fixture';
import { assertPersistenceUnchanged, snapshotPersistence } from '../storage/helpers/persistence-snapshot';
import {
  BLANK_TITLE_ID,
  BLANK_TITLE_PATH,
  CLEAN_ID,
  CLEAN_PATH,
  CLEAN_TEXT,
  REFUSED_CASES,
  SUBMIT_REFUSALS,
  copyProject,
  gitState,
  memoryValidateFixture,
} from './helpers/memory-validate-fixture';

jest.setTimeout(120_000);

interface Finding {
  readonly code: string;
  readonly message: string;
}

interface Report {
  readonly target: string;
  readonly id?: string;
  readonly path?: string;
  readonly type?: string;
  readonly from?: string;
  readonly to?: string;
  readonly findings: readonly Finding[];
}

type ValidateResult = CoreResult<unknown> & { failed?: { message: string }; warnings?: readonly string[] };

/** The registered operation, or `undefined` when it is not registered (today). */
function lookup(): CoreOperation | undefined {
  return CORE_MODULES.find((module) => module.name === 'memory')?.operations['memoryValidate'];
}

async function validate(root: string, positional?: string): Promise<ValidateResult> {
  const operation = lookup();
  // The red's first assertion: the operation is registered (today it is not, `Received: undefined`).
  expect(operation).toBeDefined();
  if (!operation) throw new Error('no `memoryValidate` operation registered in the `memory` module');
  return (await operation.fn({ root, ...(positional === undefined ? {} : { positional, positionals: [positional] }) })) as ValidateResult;
}

async function reported(root: string, target: string): Promise<{ report: Report; result: ValidateResult }> {
  const result = await validate(root, target);
  if (!result.ok) throw new Error(`expected coreOk (a report), got ${result.error.code}: ${result.error.message}`);
  return { report: result.value as Report, result };
}

/** What the registered `memory.memorySubmit` returns for `id` on `root`. */
async function submit(root: string, id: string): Promise<CoreResult<unknown>> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations['memorySubmit'];
  if (!operation) throw new Error('fixture bug: "memorySubmit" operation not registered on the memory module');
  return (await operation.fn({ root, positional: id, positionals: [id] })) as CoreResult<unknown>;
}

describe('task-372 AC 3 — memory.memoryValidate is registered as a read on the memory module', () => {
  it('is registered on `memory` and is `mutates: false`', () => {
    expect(lookup()?.mutates).toBe(false);
  });

  it('derives the CLI command `memory validate` with one optional positional, `document`, and the step form\'s three options (no --dry-run, no --full; task-416 D1 (a))', () => {
    const commands = buildCliCommands(CORE_MODULES as CoreModule[], { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const command = commands.find((candidate) => candidate.noun === 'memory' && candidate.verb === 'validate');
    expect({
      found: command !== undefined,
      mutates: command?.mutates,
      positional: command?.positional?.name,
      required: command?.positional?.required,
      flags: command?.flags ?? [],
      options: (command?.options ?? []).map((option) => option.name),
    }).toEqual({ found: true, mutates: false, positional: 'document', required: undefined, flags: [], options: ['workflow', 'step', 'require'] });
  });
});

describe('task-372 AC 3 — memory validate runs memory submit\'s checks and writes nothing', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
  });
  afterAll(() => removeTempDir(repo));

  it('a clean draft task: the report with no finding, the transition submit would make, no `failed` (exit 0)', async () => {
    const { report, result } = await reported(repo, CLEAN_ID);
    expect(report).toEqual({ target: CLEAN_ID, id: CLEAN_ID, path: CLEAN_PATH, type: 'task', from: 'draft', to: 'pending', findings: [] });
    expect(Object.keys(report)).toEqual(['target', 'id', 'path', 'type', 'from', 'to', 'findings']);
    expect(result.failed).toBeUndefined();
    expect(exitCodeForResult(result)).toBe(0);
  });

  it.each(REFUSED_CASES.map((c) => [c.id, c]))('`%s`: one finding, memory submit\'s refusal on an identical copy word for word, `failed` and exit 1', async (_id, c) => {
    // The copy is made before either operation runs.
    const copy = copyProject(repo);
    try {
      const { report, result } = await reported(repo, c.id);
      const refused = await submit(copy, c.id);
      expect(refused.ok).toBe(false);
      if (refused.ok) return;
      expect(refused.error.message).toBe(SUBMIT_REFUSALS[c.id]);
      expect(report.findings).toEqual([{ code: refused.error.code, message: refused.error.message }]);
      expect(Object.keys(report.findings[0] ?? {})).toEqual(['code', 'message']);
      // `<id>` is the full id, or the operand as given when the checks refused before locating a document: here the
      // operand is the full id either way.
      expect(result.failed).toEqual({ message: `memory submit would refuse ${c.id}: ${refused.error.message}` });
      expect(exitCodeForResult(result)).toBe(1);
      if (c.located) {
        const located: Record<string, string> = { target: c.id, id: c.id, path: c.path ?? '', type: c.type ?? '', from: c.from ?? '' };
        if (c.to !== undefined) located['to'] = c.to;
        expect(report).toMatchObject(located);
        expect(Object.keys(report)[0]).toBe('target');
        expect(Object.keys(report).at(-1)).toBe('findings');
      } else {
        expect(report).toEqual({ target: c.id, findings: [{ code: refused.error.code, message: refused.error.message }] });
        expect(Object.keys(report)).toEqual(['target', 'findings']);
      }
    } finally {
      removeTempDir(copy);
    }
  });

  it('writes nothing: the working tree, `HEAD`, the index and every ref are unchanged after a run of every case', async () => {
    const before = gitState(repo);
    const unchanged = snapshotPersistence(repo, [BLANK_TITLE_PATH, CLEAN_PATH]);
    for (const target of [CLEAN_ID, ...REFUSED_CASES.map((c) => c.id), CLEAN_PATH, BLANK_TITLE_PATH]) await validate(repo, target);
    expect(gitState(repo)).toEqual(before);
    assertPersistenceUnchanged(repo, unchanged);
  });

  it('the path form gives the id form\'s report, with `target` the path as given', async () => {
    const byId = await reported(repo, CLEAN_ID);
    const byPath = await reported(repo, CLEAN_PATH);
    expect(byPath.report).toEqual({ ...byId.report, target: CLEAN_PATH });
    expect(Object.keys(byPath.report)).toEqual(Object.keys(byId.report));
    expect(exitCodeForResult(byPath.result)).toBe(0);

    const blankById = await reported(repo, BLANK_TITLE_ID);
    const blankByPath = await reported(repo, BLANK_TITLE_PATH);
    expect(blankByPath.report).toEqual({ ...blankById.report, target: BLANK_TITLE_PATH });
    expect(blankByPath.result.failed).toEqual({ message: `memory submit would refuse ${BLANK_TITLE_ID}: ${SUBMIT_REFUSALS[BLANK_TITLE_ID]}` });
    expect(exitCodeForResult(blankByPath.result)).toBe(1);
  });

  it('a short reference (`task-1`) validates the element its full id names, `target` the reference as given', async () => {
    const byId = await reported(repo, CLEAN_ID);
    const byReference = await reported(repo, 'task-1');
    expect(byReference.report).toEqual({ ...byId.report, target: 'task-1' });
  });

  it.each([[undefined], [''], ['   ']])('no <document> (%p): a UsageError, `missing required argument: <document>`, exit 2', async (positional) => {
    // The registration first, so today's red is the lookup's assertion, not a call on `undefined`.
    expect(lookup()).toBeDefined();
    let thrown: unknown;
    await validate(repo, positional).catch((error: unknown) => {
      thrown = error;
    });
    expect(thrown).toBeInstanceOf(UsageError);
    expect((thrown as Error).message).toBe('missing required argument: <document>');
    expect(exitCodeForThrow(thrown).exitCode).toBe(2);
  });
});

describe('task-372 AC 3 — the refusals of a path operand: a CoreError at exit 1, no report, nothing written', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
    // A symbolic link to the clean task inside the `task` type's directory.
    symlinkSync('task-001-probe-task.md', join(repo, 'docs/memory/task/task-005-link.md'));
    // A copy of the clean task's file at another path the `task` pattern produces.
    writeFileSync(join(repo, 'docs/memory/task/copy.md'), CLEAN_TEXT, 'utf-8');
  });
  afterAll(() => removeTempDir(repo));

  async function refusal(target: string): Promise<string> {
    const before = gitState(repo);
    const unchanged = snapshotPersistence(repo);
    const result = await validate(repo, target);
    expect(result.ok).toBe(false);
    expect(gitState(repo)).toEqual(before);
    assertPersistenceUnchanged(repo, unchanged);
    if (result.ok) return '';
    expect(exitCodeForResult(result)).toBe(1);
    return result.error.message;
  }

  it('a path outside the project root: the confinement guard\'s refusal, naming the boundary', async () => {
    const message = await refusal('../outside.md');
    expect(message).toContain('outside the project root');
  });

  it('a path that is a symbolic link: refused, naming the symbolic link', async () => {
    const message = await refusal('docs/memory/task/task-005-link.md');
    expect(message).toContain('docs/memory/task/task-005-link.md');
    expect(message).toContain('symbolic link');
  });

  it('`README.md`: no declared type\'s path pattern produces it', async () => {
    expect(await refusal('README.md')).toBe('not a Memory document path: README.md (no type memory.yaml declares has a path pattern that produces it)');
  });

  it('a missing file a pattern produces: `no such file: <path>`', async () => {
    expect(await refusal('docs/memory/task/nope.md')).toBe('no such file: docs/memory/task/nope.md');
  });

  it('a copy of a task file at another path: it declares an id HEAD resolves to another file', async () => {
    expect(await refusal('docs/memory/task/copy.md')).toBe(`docs/memory/task/copy.md declares id '${CLEAN_ID}', which HEAD resolves to ${CLEAN_PATH}`);
  });
});

describe('task-372 AC 3 — memory validate is a read: no git identity is needed', () => {
  let repo: string;
  beforeAll(() => {
    repo = memoryValidateFixture();
    execFileSync('git', ['-C', repo, 'config', '--unset', 'user.name']);
    execFileSync('git', ['-C', repo, 'config', '--unset', 'user.email']);
  });
  afterAll(() => removeTempDir(repo));

  it('with no user.name / user.email configured, a clean document still validates clean (exit 0)', async () => {
    const { report, result } = await reported(repo, CLEAN_ID);
    expect(report).toEqual({ target: CLEAN_ID, id: CLEAN_ID, path: CLEAN_PATH, type: 'task', from: 'draft', to: 'pending', findings: [] });
    expect(exitCodeForResult(result)).toBe(0);
  });
});
