/**
 * task-422 AC 1–5 (`bug-602`; `dl-248` D3/D4; the approver's design-gate rulings D1–D3 of 2026-12-08) — the script
 * runner's own test passes against this repository's configuration, and `config/runner.yaml` declares the keys the
 * script runner reads with no default.
 *
 * - AC 1 (red-first): the script runner's own test, run with node's test runner and the TAP reporter, exits 0 and
 *   reports no `not ok` subtest. Its subtest 31 asserts that `limits.lock_stale_minutes`, `step_timeout_minutes`,
 *   `errors_in_a_row` and `review_rejections` are positive integers and that `lock_stale_minutes` outlives
 *   `step_timeout_minutes`; its subtest 35 asserts that every adapter of a line has an `adapter_extra_args` entry and
 *   that the prompt stays where the CLI reads it. Neither asserts the ruled values, which the checks below pin.
 *   The child runs with its working directory at `node_modules/wingfoil-released`, the test file given by absolute
 *   path: from there `npx wingfoil` resolves the pinned build that `config/runner.yaml`'s `cli:` names, while from the
 *   repository root it resolves this repository's own `dist/cli.js`, which jest's global setup always builds (D1).
 * - AC 2 (red-first): `limits.lock_stale_minutes` 120 and `limits.errors_in_a_row` 3 (D2), `limits.max_load` 0.8, and a
 *   comment citing `bug-602`.
 * - AC 3 (red-first): `adapter_extra_args` holds exactly the two Claude adapters, each `{position: end, args:
 *   [--add-dir, '{checkout}']}`.
 * - AC 4 (red-first): `permissions.extra` lists exactly the three ruled tools (D3: AC 4's "no permissions key" read as
 *   "no `permissions.extra`").
 * - AC 5 (red-first): the line `trunk` declares `weekly_token_budget` 50000000.
 *
 * Black-box (`testing` T3): this suite reads only `config/runner.yaml`, through js-yaml and as raw text, and the exit
 * status and TAP output of the spawned runner test; it opens, reads and imports nothing else of the script runner.
 * Deterministic: fixed paths and values, no clock. The child's environment is scrubbed of the agent markers
 * (`spec-018` §6).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

import { withoutAgentMarkers } from '../agent-markers.cjs';
import { spawnCapture } from '../cli/helpers/spawn-cli';

const ROOT = join(__dirname, '..', '..');
const CONFIG_FILE = join(ROOT, 'config', 'runner.yaml');
const RUNNER_TEST = join(ROOT, 'scripts', 'runner', 'runner.test.mjs');
const PINNED_BUILD_DIR = join(ROOT, 'node_modules', 'wingfoil-released');

/** The parts of `config/runner.yaml` this suite checks, as js-yaml reads them. */
interface RunnerConfig {
  readonly limits?: Record<string, unknown>;
  readonly adapter_extra_args?: unknown;
  readonly permissions?: { readonly extra?: unknown };
  readonly lines?: Record<string, { readonly weekly_token_budget?: unknown } | undefined>;
}

function configText(): string {
  return readFileSync(CONFIG_FILE, 'utf8');
}

function config(): RunnerConfig {
  return load(configText()) as RunnerConfig;
}

describe('task-422 AC 1 — the script runner\'s own test (bug-602, D1)', () => {
  it(
    "the script runner's own test passes against this repository's configuration",
    () => {
      const run = spawnCapture(process.execPath, ['--test', '--test-reporter=tap', RUNNER_TEST], {
        cwd: PINNED_BUILD_DIR,
        env: withoutAgentMarkers(process.env),
        timeout: 280_000,
      });
      const failing = run.stdout.split('\n').filter((line) => /^not ok \d+ - /.test(line));
      expect(failing).toEqual([]);
      expect(run.status).toBe(0);
    },
    300_000,
  );
});

describe('task-422 AC 2 — the limits config/runner.yaml declares (bug-602, D2)', () => {
  it('config/runner.yaml declares limits.lock_stale_minutes: 120', () => {
    expect(config().limits?.lock_stale_minutes).toBe(120);
  });

  it('config/runner.yaml declares limits.errors_in_a_row: 3', () => {
    expect(config().limits?.errors_in_a_row).toBe(3);
  });

  it('config/runner.yaml declares limits.max_load: 0.8', () => {
    expect(config().limits?.max_load).toBe(0.8);
  });

  it('config/runner.yaml has a comment line citing bug-602', () => {
    expect(configText()).toMatch(/^\s*#.*bug-602/m);
  });
});

describe('task-422 AC 3 — the adapters\' extra arguments (bug-602)', () => {
  it('config/runner.yaml gives the two Claude adapters their extra arguments', () => {
    expect(config().adapter_extra_args).toEqual({
      'claude-opus': { position: 'end', args: ['--add-dir', '{checkout}'] },
      'claude-sonnet': { position: 'end', args: ['--add-dir', '{checkout}'] },
    });
  });
});

describe('task-422 AC 4 — the extra tools (bug-602, D3)', () => {
  it('config/runner.yaml lists exactly three extra tools', () => {
    expect(config().permissions?.extra).toEqual(['Bash(npm ci:*)', 'Bash(node --test:*)', 'Bash(node scripts/checks/:*)']);
  });
});

describe('task-422 AC 5 — the trunk line\'s weekly token budget (bug-602)', () => {
  it("config/runner.yaml sets the trunk line's weekly token budget to 50000000", () => {
    expect(config().lines?.trunk?.weekly_token_budget).toBe(50000000);
  });
});
