/**
 * `src/cli`'s registrar — the thin, Commander-independent adapter that derives one
 * `wingfoil <noun> <verb>` command descriptor per operation from a `CoreModule[]` registry
 * (spec-006 §2/§4, spec-005 exit-code/format/error contract, spec-008 grammar). No business logic
 * here beyond dispatch: these tests only exercise parse-format -> call-core-fn -> render-CoreResult,
 * never a real domain operation. The actual `commander` wiring over this model — a thin, mechanical
 * pass-through — is covered by `./program.test.ts` (in-process: task-065-fix-commander-esm-jest-harness
 * lifted the ESM barrier `bug-007` describes) and by `./program.integration.test.ts` (out-of-process,
 * against the compiled `dist/`).
 */
import { AI_MODEL_OPTION, CO_AUTHOR_OPTION } from '../../src/core/agent-context';
import type { CoreModule } from '../../src/core/registry';
import { coreErr, coreFailed, coreOk } from '../../src/core/types';
import type { CoreErrorCode, CoreResult } from '../../src/core/types';
import { buildCliCommands, listRegisteredCliCommands, type CliCommand } from '../../src/cli/registrar';
import { UsageError } from '../../src/core/usage-error';
import { StorageError, E_NO_GIT_ROOT } from '../../src/storage/errors';
import { reportNotice, reportWarning } from '../../src/validation/warning';

const FIXTURE_MODULES: CoreModule[] = [
  {
    name: 'dna',
    operations: {
      dnaShow: { name: 'dnaShow', mutates: false, fn: async () => coreOk({ hello: 'world' }) },
      dnaSet: {
        name: 'dnaSet',
        mutates: true,
        fn: async () => coreOk({ committed: true }, { sha: 'abc123', message: 'wf(dna): set' }),
      },
    },
  },
  {
    name: 'memory',
    operations: {
      memoryApprove: {
        name: 'memoryApprove',
        mutates: true,
        fn: async () => coreErr({ code: 'INVALID_TRANSITION', message: 'illegal transition: draft to approved' }),
      },
    },
  },
];

function buildTestCommands(): CliCommand[] {
  return buildCliCommands(FIXTURE_MODULES, {
    resolveRoot: () => '/fixture-root',
    buildParams: () => ({}),
  });
}

function findCommand(commands: readonly CliCommand[], noun: string, verb: string): CliCommand {
  const found = commands.find((c) => c.noun === noun && c.verb === verb);
  if (!found) throw new Error(`fixture bug: ${noun} ${verb} not derived`);
  return found;
}

describe('buildCliCommands — command derivation (spec-006 §4: CLI exposes every operation)', () => {
  it('derives one `wingfoil <noun> <verb>` command per operation, regardless of `mutates`', () => {
    expect(listRegisteredCliCommands(buildTestCommands())).toEqual(['dna set', 'dna show', 'memory approve']);
  });

  it('tags each derived command with the operation\'s own `mutates` flag', () => {
    const commands = buildTestCommands();
    expect(findCommand(commands, 'dna', 'show').mutates).toBe(false);
    expect(findCommand(commands, 'dna', 'set').mutates).toBe(true);
    expect(findCommand(commands, 'memory', 'approve').mutates).toBe(true);
  });
});

describe('buildCliCommands — flat (no-verb) commands (spec-008-cli-grammar §1, task-028: `wingfoil paths [category]`)', () => {
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  // Unified seam (reconciled onto task-026's merged `ParamsContext.positional?: string`): `paths` is a
  // flat, self-named op that declares only a `--list` flag; its `category` rides the SAME generic
  // single bare positional `dna show`'s `section` does (no per-op positional metadata).
  const FLAT_MODULES: CoreModule[] = [
    {
      name: 'paths',
      operations: {
        paths: {
          name: 'paths',
          mutates: false,
          // Declared, so the registrar lets one operand through (task-129 refuses a surplus).
          positional: { name: 'category', description: 'a path category' },
          flags: [{ name: 'list' }],
          fn: async () => coreOk({ category: 'sources', paths: ['src/'] }),
        },
      },
    },
  ];

  it('a "self-named" operation (module name === operation name) derives an empty verb, not a subcommand', () => {
    const commands = buildCliCommands(FLAT_MODULES, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const flat = findCommand(commands, 'paths', '');
    expect(flat.verb).toBe('');
    expect(flat.flags).toEqual([{ name: 'list' }]);
  });

  it('`listRegisteredCliCommands` renders a flat command as the bare noun, not "noun " with a trailing space', () => {
    const commands = buildCliCommands(FLAT_MODULES, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    expect(listRegisteredCliCommands(commands)).toEqual(['paths']);
  });

  it('`run` forwards the single positional value and the parsed flags into `buildParams` via `ParamsContext`', async () => {
    let seenPositional: unknown;
    let seenFlags: unknown;
    const commands = buildCliCommands(FLAT_MODULES, {
      resolveRoot: () => '/fixture-root',
      buildParams: (ctx) => {
        seenPositional = ctx.positional;
        seenFlags = ctx.flags;
        return { root: ctx.root, positional: ctx.positional, ...(ctx.flags ?? {}) };
      },
    });
    const flat = findCommand(commands, 'paths', '');
    await flat.run('json', ['sources'], { list: true });
    expect(seenPositional).toBe('sources');
    expect(seenFlags).toEqual({ list: true });
    expect(stdoutSpy).toHaveBeenCalledWith(JSON.stringify({ category: 'sources', paths: ['src/'] }) + '\n');
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('`run` still works with no positional/flags supplied (backward compatible with the 1-arg call shape)', async () => {
    const commands = buildCliCommands(FLAT_MODULES, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const flat = findCommand(commands, 'paths', '');
    await expect(flat.run('console')).resolves.toBeUndefined();
  });
});

describe('CliCommand.run — dispatch behavior', () => {
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  // task-370 AC 1 / AC 3 (red-first; `spec-008` §2 "The console rendering", rules 2 and 4, as amended at `dd9e79a63`):
  // a `mutates: false` operation with no `renderConsole` prints through the generic renderer under `console`.
  it('task-370 — a successful read-only call renders the CoreResult value through the generic renderer on stdout and exits 0', async () => {
    await findCommand(buildTestCommands(), 'dna', 'show').run('console');
    expect(stdoutSpy.mock.calls.map((call) => call[0])).toEqual(['hello: world\n']);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  // task-370, the boundary of the design gate's ruling D1 (b) (characterization; `spec-008` §2's `--format` row): an
  // operation registered `mutates: true` keeps the payload indented by two spaces under `console`.
  it('task-370 — a successful mutating call under console still prints the payload as indented JSON', async () => {
    await findCommand(buildTestCommands(), 'dna', 'set').run('console');
    expect(stdoutSpy.mock.calls.map((call) => call[0])).toEqual([JSON.stringify({ committed: true }, null, 2) + '\n']);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('--format json renders a compact single JSON value on stdout', async () => {
    await findCommand(buildTestCommands(), 'dna', 'show').run('json');
    expect(stdoutSpy).toHaveBeenCalledWith(JSON.stringify({ hello: 'world' }) + '\n');
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('--format yaml renders the same value as YAML on stdout', async () => {
    await findCommand(buildTestCommands(), 'dna', 'show').run('yaml');
    const written = stdoutSpy.mock.calls[0][0] as string;
    expect(written).toContain('hello: world');
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('an invalid --format value exits 2 with a usage error on stderr, and never calls the core fn', async () => {
    await findCommand(buildTestCommands(), 'dna', 'show').run('xml');
    expect(stderrSpy).toHaveBeenCalledWith(
      'error: invalid --format value "xml", expected one of: console, json, yaml\n',
    );
    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(stdoutSpy).not.toHaveBeenCalled();
  });

  it('a CoreResult.error from a mutating op emits `error: <reason>` on stderr and exits 1', async () => {
    await findCommand(buildTestCommands(), 'memory', 'approve').run('console');
    expect(stderrSpy).toHaveBeenCalledWith('error: illegal transition: draft to approved\n');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('--format json renders a single JSON error object on stderr and exits 1', async () => {
    await findCommand(buildTestCommands(), 'memory', 'approve').run('json');
    expect(stderrSpy).toHaveBeenCalledWith(JSON.stringify({ error: 'illegal transition: draft to approved' }) + '\n');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('--format yaml renders a CoreResult.error as YAML on stderr and exits 1', async () => {
    await findCommand(buildTestCommands(), 'memory', 'approve').run('yaml');
    const written = stderrSpy.mock.calls[0][0] as string;
    expect(written).toContain('illegal transition: draft to approved');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('a successful mutating call still exits 0 and renders the value (commit metadata is not part of the payload)', async () => {
    await findCommand(buildTestCommands(), 'dna', 'set').run('json');
    expect(stdoutSpy).toHaveBeenCalledWith(JSON.stringify({ committed: true }) + '\n');
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('an uncaught exception from the core fn is still reported through emitError/exitWith(1), never a bare crash', async () => {
    const commands = buildCliCommands(
      [{ name: 'x', operations: { xBoom: { name: 'xBoom', mutates: false, fn: async () => { throw new Error('boom'); } } } }],
      { resolveRoot: () => '/fixture-root', buildParams: () => ({}) },
    );
    await findCommand(commands, 'x', 'boom').run('console');
    expect(stderrSpy).toHaveBeenCalledWith('error: boom\n');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('a resolveRoot() failure (no git root) is reported via emitError/exitWith(1), not an escaped throw (bug-002)', async () => {
    const commands = buildCliCommands(FIXTURE_MODULES, {
      resolveRoot: () => {
        throw new StorageError(E_NO_GIT_ROOT, 'not inside a WingFoil project (no .git found)');
      },
      buildParams: (ctx) => ({ root: ctx.root }),
    });
    await findCommand(commands, 'dna', 'show').run('console');
    expect(stderrSpy).toHaveBeenCalledWith('error: E_NO_GIT_ROOT: not inside a WingFoil project (no .git found)\n');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(stdoutSpy).not.toHaveBeenCalled();
  });

  it('an uncaught non-Error throw (e.g. a plain string) is still stringified and reported the same way', async () => {
    const commands = buildCliCommands(
      [{ name: 'x', operations: { xBoom: { name: 'xBoom', mutates: false, fn: async () => { throw 'boom-string'; } } } }],
      { resolveRoot: () => '/fixture-root', buildParams: () => ({}) },
    );
    await findCommand(commands, 'x', 'boom').run('console');
    expect(stderrSpy).toHaveBeenCalledWith('error: boom-string\n');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});

describe('positional argument threading (task-026-implement-dna-show — generic seam reused by task-025/028)', () => {
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  /** A one-operation module whose core fn just echoes back whatever params it received. */
  function echoCommand(): CliCommand {
    const commands = buildCliCommands(
      [
        {
          name: 'x',
          operations: {
            // Declares its positional: the registrar refuses an undeclared operand (task-129).
            xEcho: { name: 'xEcho', mutates: false, positional: { name: 'section', description: 's' }, fn: async (params) => coreOk(params) },
          },
        },
      ],
      {
        resolveRoot: () => '/fixture-root',
        buildParams: (ctx) => ({ root: ctx.root, positional: ctx.positional }),
      },
    );
    return findCommand(commands, 'x', 'echo');
  }

  it('`CliCommand.run`\'s optional positional list reaches `buildParams` as `ctx.positional` (first element), generically (not dna-specific)', async () => {
    await echoCommand().run('json', ['some-section']);
    expect(stdoutSpy).toHaveBeenCalledWith(JSON.stringify({ root: '/fixture-root', positional: 'some-section' }) + '\n');
  });

  it('an omitted positional list is threaded through as `undefined` (first element of an empty/absent list)', async () => {
    await echoCommand().run('json');
    expect(stdoutSpy).toHaveBeenCalledWith(JSON.stringify({ root: '/fixture-root' }) + '\n');
  });
});

describe('value-bearing option threading (task-020-implement-memory-add — `--type`/`--title`/`--tags` seam reused by task-021)', () => {
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  /** A one-op module declaring value options; its fn echoes back the params it received. */
  const OPTION_MODULES: CoreModule[] = [
    {
      name: 'memory',
      operations: {
        memoryAdd: {
          name: 'memoryAdd',
          mutates: true,
          options: [
            { name: 'type', required: true },
            { name: 'title', required: true },
            { name: 'tags' },
          ],
          fn: async (params) => coreOk(params),
        },
      },
    },
  ];

  it('copies `CoreOperation.options` onto the derived `CliCommand` (so program.ts can register `--<name> <value>`)', () => {
    const commands = buildCliCommands(OPTION_MODULES, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const add = findCommand(commands, 'memory', 'add');
    // A mutating operation also gets the registrar's own `--co-author` (task-333, `spec-018` §1, design D4) and
    // `--ai-model` (task-334, `spec-018` §2.4, design D7), last.
    expect(add.options).toEqual([{ name: 'type', required: true }, { name: 'title', required: true }, { name: 'tags' }, CO_AUTHOR_OPTION, AI_MODEL_OPTION]);
  });

  it('`run` threads the parsed value options into `buildParams` as `ctx.options`', async () => {
    let seenOptions: unknown;
    const commands = buildCliCommands(OPTION_MODULES, {
      resolveRoot: () => '/fixture-root',
      buildParams: (ctx) => {
        seenOptions = ctx.options;
        return { root: ctx.root, options: ctx.options };
      },
    });
    const add = findCommand(commands, 'memory', 'add');
    await add.run('json', [], undefined, { type: 'decision', title: 'Use PostgreSQL' });
    expect(seenOptions).toEqual({ type: 'decision', title: 'Use PostgreSQL' });
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('the option seam is additive: a command that reads no options is unaffected (dna show still 0-arg)', async () => {
    await findCommand(buildTestCommands(), 'dna', 'show').run('json');
    expect(stdoutSpy).toHaveBeenCalledWith(JSON.stringify({ hello: 'world' }) + '\n');
    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});

describe('exit-code matrix (REQ-INT-04, task-012) — dispatch routes 0/1/2 through core selection', () => {
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  /** A one-operation module whose single op returns the given CoreResult, for driving `.run`. */
  function commandReturning(result: CoreResult<unknown>): CliCommand {
    const commands = buildCliCommands(
      [{ name: 'x', operations: { xDo: { name: 'xDo', mutates: false, fn: async () => result } } }],
      { resolveRoot: () => '/fixture-root', buildParams: () => ({}) },
    );
    return findCommand(commands, 'x', 'do');
  }

  it('success → exit 0', async () => {
    await commandReturning(coreOk({ ok: true })).run('console');
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  const LOGIC_ERROR_CODES: readonly CoreErrorCode[] = [
    'NOT_FOUND',
    'INVALID_TRANSITION',
    'VALIDATION',
    'CONFLICT',
    'IO',
  ];

  it.each(LOGIC_ERROR_CODES)('a %s CoreResult.error → exit 1 (logic error)', async (code) => {
    await commandReturning(coreErr({ code, message: `boom: ${code}` })).run('console');
    expect(exitSpy).toHaveBeenLastCalledWith(1);
    expect(stderrSpy).toHaveBeenCalledWith(`error: boom: ${code}\n`);
  });

  it('an invalid --format value → exit 2 (usage error, decided pre-core by the CLI)', async () => {
    await commandReturning(coreOk({ ok: true })).run('xml');
    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(stdoutSpy).not.toHaveBeenCalled();
  });
});

describe('an operation\'s own console rendering and a core hint (task-220, spec-016 §6, spec-005 §3.1)', () => {
  const MODULES: CoreModule[] = [
    {
      name: 'agent',
      operations: {
        agentShow: {
          name: 'agentShow',
          mutates: false,
          fn: async () => coreOk({ id: 'x/red/1' }),
          renderConsole: (value) => `id: ${(value as { id: string }).id}\n`,
        },
        agentHint: {
          name: 'agentHint',
          mutates: false,
          fn: async () => coreErr({ code: 'NOT_FOUND', message: 'run not found: x/red/2', hint: 'commit the run log' }),
        },
      },
    },
  ];
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;
  const written = (spy: jest.SpyInstance): string => spy.mock.calls.map(([chunk]) => String(chunk)).join('');
  const command = (verb: string): CliCommand =>
    findCommand(buildCliCommands(MODULES, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) }), 'agent', verb);

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  it('console prints renderConsole\'s text', async () => {
    await command('show').run('console');
    expect(written(stdoutSpy)).toBe('id: x/red/1\n');
  });

  it('json ignores renderConsole and prints the payload', async () => {
    await command('show').run('json');
    expect(written(stdoutSpy)).toBe('{"id":"x/red/1"}\n');
  });

  it('a CoreError hint is the hint: line under the error, and the exit code stays 1', async () => {
    await command('hint').run('console');
    expect(written(stderrSpy)).toBe('error: run not found: x/red/2\nhint: commit the run log\n');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});

describe('the warning sink (task-218, bug-202) — a warning an operation raises is rendered at once, in the active format', () => {
  const RAISING: CoreModule[] = [
    {
      name: 'demo',
      operations: {
        demoRaise: {
          name: 'demoRaise',
          mutates: false,
          fn: async () => {
            reportWarning('raised mid-run');
            return coreErr({ code: 'VALIDATION', message: 'refused after the warning' });
          },
        },
      },
    },
  ];
  let exitSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;
  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => {
    exitSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  it.each([
    ['console', 'warning: raised mid-run\n', 'error: refused after the warning\n'],
    ['json', `${JSON.stringify({ warning: 'raised mid-run' })}\n`, `${JSON.stringify({ error: 'refused after the warning' })}\n`],
  ])('%s: the warning, then the error', async (format, warning, error) => {
    const commands = buildCliCommands(RAISING, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    await findCommand(commands, 'demo', 'raise').run(format);
    expect(stderrSpy.mock.calls.map((call) => call[0])).toEqual([warning, error]);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});

describe('a notice, and a success reported on stderr (task-228, spec-016 §3.4) — nothing on stdout', () => {
  const REPORTING: CoreModule[] = [
    {
      name: 'demo',
      operations: {
        demoLaunch: {
          name: 'demoLaunch',
          mutates: false,
          fn: async () => {
            reportNotice('launching');
            return coreOk({ run: { id: 'r/adhoc/1' } });
          },
          renderToStderr: (value: unknown) => ({ document: value as Record<string, unknown>, console: 'summary line' }),
        },
        demoPlan: {
          name: 'demoPlan',
          mutates: false,
          fn: async () => coreOk({ dryRun: true }),
          renderToStderr: () => undefined,
        },
      },
    },
  ];
  let exitSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });
  afterEach(() => {
    exitSpy.mockRestore();
    stderrSpy.mockRestore();
    stdoutSpy.mockRestore();
  });

  it.each([
    ['console', ['launching\n', 'summary line\n']],
    ['json', [`${JSON.stringify({ notice: 'launching' })}\n`, `${JSON.stringify({ run: { id: 'r/adhoc/1' } })}\n`]],
    ['yaml', ['---\nnotice: launching\n...\n', '---\nrun:\n  id: r/adhoc/1\n...\n']],
  ])('%s: the notice, then the report, both on stderr; exit 0', async (format, lines) => {
    const commands = buildCliCommands(REPORTING, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    await findCommand(commands, 'demo', 'launch').run(format);
    expect(stderrSpy.mock.calls.map((call) => call[0])).toEqual(lines);
    expect(stdoutSpy).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('a value the operation does not report on stderr is the ordinary stdout payload', async () => {
    const commands = buildCliCommands(REPORTING, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    await findCommand(commands, 'demo', 'plan').run('json');
    expect(stdoutSpy.mock.calls.map((call) => call[0])).toEqual([`${JSON.stringify({ dryRun: true })}\n`]);
    expect(stderrSpy).not.toHaveBeenCalled();
  });
});

describe('task-362 AC 2 — an operation that declares readsProject: false resolves no root (spec-019 §1, spec-006 §2)', () => {
  // `x` is a flat, self-named read operation; `readsProject: false` is the field `spec-019` §1 adds to `CoreOperation`.
  const noProject = (): CoreModule[] => [
    { name: 'x', operations: { x: { name: 'x', mutates: false, readsProject: false, fn: async () => coreOk({ built: true }) } } },
  ];
  const readsProject = (): CoreModule[] => [{ name: 'x', operations: { x: { name: 'x', mutates: false, fn: async () => coreOk({ built: true }) } } }];
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  it('resolveRoot is never called, and buildParams receives a context with no `root` key; exit 0', async () => {
    const resolveRoot = jest.fn(() => '/fixture-root');
    const contexts: object[] = [];
    const commands = buildCliCommands(noProject(), {
      resolveRoot,
      buildParams: (ctx) => {
        contexts.push(ctx);
        return {};
      },
    });
    await findCommand(commands, 'x', '').run('json');
    expect(resolveRoot).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(1);
    expect('root' in contexts[0]!).toBe(false);
    expect(stdoutSpy).toHaveBeenCalledWith(`${JSON.stringify({ built: true })}\n`);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('checkProject runs in place of the root step: called once, and resolveRoot is not', async () => {
    const resolveRoot = jest.fn(() => '/fixture-root');
    const checkProject = jest.fn();
    const commands = buildCliCommands(noProject(), { resolveRoot, buildParams: () => ({}), checkProject });
    await findCommand(commands, 'x', '').run('json');
    expect(checkProject).toHaveBeenCalledTimes(1);
    expect(resolveRoot).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('a UsageError from checkProject (the blank --project refusal) exits 2 with its line, and the operation does not run', async () => {
    const fn = jest.fn(async () => coreOk({ built: true }));
    const commands = buildCliCommands([{ name: 'x', operations: { x: { name: 'x', mutates: false, readsProject: false, fn } } }], {
      resolveRoot: () => '/fixture-root',
      buildParams: () => ({}),
      checkProject: () => {
        throw new UsageError('invalid flag value: --project must not be blank');
      },
    });
    await findCommand(commands, 'x', '').run('console');
    expect(stderrSpy).toHaveBeenCalledWith('error: invalid flag value: --project must not be blank\n');
    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(fn).not.toHaveBeenCalled();
    expect(stdoutSpy).not.toHaveBeenCalled();
  });

  it('the same operation without the field resolves the root once (every other operation is unchanged)', async () => {
    const resolveRoot = jest.fn(() => '/fixture-root');
    const contexts: { root?: string }[] = [];
    const commands = buildCliCommands(readsProject(), {
      resolveRoot,
      buildParams: (ctx) => {
        contexts.push(ctx);
        return {};
      },
    });
    await findCommand(commands, 'x', '').run('json');
    expect(resolveRoot).toHaveBeenCalledTimes(1);
    expect(contexts.map((ctx) => ctx.root)).toEqual(['/fixture-root']);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });
});

/**
 * task-365 AC 7 (red-first; `spec-020` §8.1, `spec-005` §1 and `spec-006` §2 as amended; design item 6): a success that
 * carries `failed` prints its payload on stdout as any success does, then the `failed` message as the error line on
 * stderr, and exits 1. No operation name is printed (`spec-006` §4.2). Expected red: `coreFailed` is not exported by
 * `src/core/types` (`tsc` TS2305; jest `TypeError: … is not a function`).
 */
describe('task-365 AC 7 — a success that carries `failed`: payload, then the error line, exit 1 (spec-020 §8.1)', () => {
  const FAILING: CoreModule[] = [
    {
      name: 'x',
      operations: {
        x: { name: 'x', mutates: false, fn: async () => coreFailed({ verdict: 'fail' }, 'm') },
      },
    },
  ];
  let exitSpy: jest.SpyInstance;
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;
  beforeEach(() => {
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => {
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  const command = (): CliCommand => findCommand(buildCliCommands(FAILING, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) }), 'x', '');

  // task-370 AC 3 (red-first): the payload of a `mutates: false` operation prints through the generic renderer
  // (`spec-008` §2 "The console rendering", rule 2), the error line on stderr unchanged.
  it('console: stdout the payload through the generic renderer (task-370), stderr `error: m`, exit 1', async () => {
    await command().run('console');
    expect(stdoutSpy.mock.calls.map((call) => call[0])).toEqual(['verdict: fail\n']);
    expect(stderrSpy.mock.calls.map((call) => call[0])).toEqual(['error: m\n']);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('json: stdout the compact payload, stderr the one {"error":"m"} document, exit 1', async () => {
    await command().run('json');
    expect(stdoutSpy.mock.calls.map((call) => call[0])).toEqual([`${JSON.stringify({ verdict: 'fail' })}\n`]);
    expect(stderrSpy.mock.calls.map((call) => call[0])).toEqual([`${JSON.stringify({ error: 'm' })}\n`]);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('the payload is written before the error line', async () => {
    const order: string[] = [];
    stdoutSpy.mockImplementation(() => {
      order.push('stdout');
      return true;
    });
    stderrSpy.mockImplementation(() => {
      order.push('stderr');
      return true;
    });
    await command().run('json');
    expect(order).toEqual(['stdout', 'stderr']);
  });
});
