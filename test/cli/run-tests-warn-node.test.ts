/**
 * task-419 AC 4 (red-first; `bug-596`; design gate ruling D3 (a) and the approver's note: the warning keys on a heavy run,
 * `isHeavyRun` of `scripts/run-tests.cjs`, not on `isFullRun`) — `runTests` takes an optional `warnNode: () => void`,
 * called once before the gate of a heavy run (no suite filter, a coverage run included) and never for a targeted run.
 * The exit status never changes. `main`'s own wiring (print `warning: ` and the message on stderr, nothing when the versions
 * match, `.nvmrc` is unreadable or `CI=true`) runs jest itself and is not asserted here.
 *
 * Expected red until the green: `RunTestsOptions` has no `warnNode`.
 */
import { runTests } from '../../scripts/run-tests.cjs';
import type { RunTestsOptions } from '../../scripts/run-tests.cjs';

type Env = Record<string, string | undefined>;

/** Fakes recording the order of the warning, the hold and the spawns. */
function fakes(status = 0) {
  const events: string[] = [];
  const gate = async (_options: Record<string, unknown>, run: (childEnv: Env) => unknown): Promise<number | null> => {
    events.push('gate');
    const result = await run({ WINGFOIL_GATE_HOLDER: '4242' });
    return typeof result === 'number' ? result : null;
  };
  const spawn = (): number => {
    events.push('spawn');
    return status;
  };
  const warnNode = (): void => {
    events.push('warn');
  };
  return { events, gate: gate as unknown as RunTestsOptions['gate'], spawn: spawn as unknown as RunTestsOptions['spawn'], warnNode };
}

describe('task-419 AC 4 — runTests calls warnNode once for a heavy run, before its gate, and never for a targeted one', () => {
  it.each([[[]], [['--coverage']], [['--coverage', '--json', '--outputFile=coverage/jest-results.json']], [['-t', 'x']]])(
    'heavy %j: one warning, before the hold and the spawn',
    async (args: string[]) => {
      const f = fakes();
      await expect(runTests({ args, env: {}, spawn: f.spawn, gate: f.gate, warnNode: f.warnNode })).resolves.toBe(0);
      expect(f.events).toEqual(['warn', 'gate', 'spawn']);
    },
  );

  it('with WINGFOIL_LATENCY=1 (two planned runs) the warning is still one', async () => {
    const f = fakes();
    await runTests({ args: [], env: { WINGFOIL_LATENCY: '1' }, spawn: f.spawn, gate: f.gate, warnNode: f.warnNode });
    expect(f.events.filter((event) => event === 'warn')).toHaveLength(1);
    expect(f.events).toEqual(['warn', 'gate', 'spawn', 'spawn']);
  });

  it.each([[['test/core/foo.test.ts']], [['./test/x.test.ts', '-t', 'y']], [['--testPathPattern=core']]])('targeted %j: no warning, no hold', async (args: string[]) => {
    const f = fakes();
    await expect(runTests({ args, env: {}, spawn: f.spawn, gate: f.gate, warnNode: f.warnNode })).resolves.toBe(0);
    expect(f.events).toEqual(['spawn']);
  });

  it.each([[0], [1]])('the exit status is the spawn\'s, with or without a warning (status %i)', async (status: number) => {
    const withWarning = fakes(status);
    const without = fakes(status);
    const a = await runTests({ args: [], env: {}, spawn: withWarning.spawn, gate: withWarning.gate, warnNode: withWarning.warnNode });
    const b = await runTests({ args: [], env: {}, spawn: without.spawn, gate: without.gate });
    expect({ a, b }).toEqual({ a: status, b: status });
    expect(without.events).toEqual(['gate', 'spawn']);
  });
});
