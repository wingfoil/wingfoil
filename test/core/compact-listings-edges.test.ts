/**
 * task-371 (refactor; `dl-215` (A), `dl-200` (a), `spec-008` §12) — the edges the red's suites leave to the code:
 *
 * - `directive.directiveShow` called with no `<name>`, or a blank one, past the registrar's required positional: a
 *   `UsageError` (exit 2), `missing required argument: <name>`, as `directive remove` refuses it;
 * - `directive show` on a root with no `.wingfoil/`: the not-initialized refusal `directives list` gives;
 * - `directive show` over an invalid `roles.yaml`: `VALIDATION` (exit 1), as `directives list`;
 * - `agent list --active` alone, compact: only the active section, no `past` and no `waiting` key, the same keys as
 *   under `--full`.
 *
 * Characterization of the green's code (task-371's refactor; no red precedes it): every case passes on its first run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { CORE_MODULES, WINGFOIL_NOT_INITIALIZED } from '../../src/core';
import { exitCodeForResult, exitCodeForThrow } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { UsageError } from '../../src/core/usage-error';
import { makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { writeProject } from './helpers/agent-list-fixture';

jest.setTimeout(60_000);

function op(module: string, name: string): CoreFn<unknown, unknown> {
  const operation = CORE_MODULES.find((entry) => entry.name === module)?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${module}.${name}" is not registered`);
  return operation.fn;
}

const SAMPLE = ['---', 'id: sample', 'name: "Sample"', 'type: directive', 'kind: custom', 'title: "Sample"', '---', '', '# Sample', ''].join('\n');

describe('task-371 — directive show, the refusals the registrar does not reach', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, '.wingfoil/directives/custom/sample.md', SAMPLE);
  });
  afterAll(() => removeTempDir(repo));

  it.each([[undefined], [''], ['   ']])('no <name> (%p): a UsageError, `missing required argument: <name>`, exit 2', async (positional) => {
    let thrown: unknown;
    await op('directive', 'directiveShow')({ root: repo, ...(positional === undefined ? {} : { positional }) }).catch((error: unknown) => {
      thrown = error;
    });
    expect(thrown).toBeInstanceOf(UsageError);
    expect((thrown as Error).message).toBe('missing required argument: <name>');
    expect(exitCodeForThrow(thrown).exitCode).toBe(2);
  });

  it('an invalid roles.yaml: VALIDATION, exit 1, as directives list', async () => {
    writeFixtureFile(repo, '.wingfoil/roles.yaml', 'version: 1.0\nassignments: [ not, a, mapping ]\n');
    const shown = (await op('directive', 'directiveShow')({ root: repo, positional: 'sample' })) as CoreResult<unknown>;
    const listed = (await op('directives', 'directivesList')({ root: repo, options: {} })) as CoreResult<unknown>;
    expect(shown.ok).toBe(false);
    if (shown.ok || listed.ok) throw new Error('expected both refused');
    expect(shown.error.code).toBe('VALIDATION');
    expect(shown.error.code).toBe(listed.error.code);
    expect(exitCodeForResult(shown)).toBe(1);
  });
});

describe('task-371 — directive show on a root with no .wingfoil/', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
  });
  afterAll(() => removeTempDir(repo));

  it('is refused as not initialized, exit 1', async () => {
    const result = (await op('directive', 'directiveShow')({ root: repo, positional: 'sample' })) as CoreResult<unknown>;
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toBe(WINGFOIL_NOT_INITIALIZED);
    expect(exitCodeForResult(result)).toBe(1);
  });
});

describe('task-371 — agent list --active alone, compact', () => {
  let repo: string;
  beforeAll(() => {
    repo = makeTempGitRepo();
    writeProject(repo);
    const entry = { id: 'task-a/red/1', pid: process.pid, workflow: 'dev-loop', phase: 'red', element: 'task:task-a', role: 'developer', agent: 'Zed', session: 'not-reported', started_ms: 1794817800000 };
    const path = join(repo, '.wingfoil', 'run', `${entry.id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(entry)}\n`);
  });
  afterAll(() => removeTempDir(repo));

  it('carries only the active section, its compact record, and the keys --full carries', async () => {
    const compact = (await op('agent', 'agentList')({ root: repo, options: {}, active: true })) as CoreResult<Record<string, unknown>>;
    const whole = (await op('agent', 'agentList')({ root: repo, options: {}, active: true, full: true })) as CoreResult<Record<string, unknown>>;
    if (!compact.ok || !whole.ok) throw new Error('expected both listed');
    expect(Object.keys(compact.value)).toEqual(['baseline', 'active', 'diagnostics']);
    expect(Object.keys(compact.value)).toEqual(Object.keys(whole.value));
    expect(compact.value['active']).toEqual([{ id: 'task-a/red/1', role: 'developer', agent: 'Zed', pid: process.pid, started_ms: 1794817800000 }]);
  });
});
