/**
 * task-422 AC 1–5 (`bug-602`; `dl-248` D3/D4; the approver's design-gate rulings D1–D3 of 2026-12-08) and task-423
 * AC 2–6 (`dl-248`; the approver's design-gate rulings D1–D6 of 2026-12-09) and task-424 AC 2–4, 6, 7 (`dl-248`,
 * `bug-606`; the approver's design-gate rulings D1–D6 of 2026-12-11) — the script runner's own test passes against this
 * repository's configuration, and `config/runner.yaml` declares the keys the script runner reads.
 *
 * - task-422 AC 1 (red-first): the script runner's own test, run with node's test runner and the TAP reporter, exits 0
 *   and reports no `not ok` subtest. The test is spawned once, in a `beforeAll`, and every case that reads its TAP
 *   reads that one result. Its working directory is the repository root (task-423 D3, which drops task-422's
 *   `node_modules/wingfoil-released` workaround): from 1.2.16 the script runner's own test runs its verb-existence
 *   subtest with `config.cli` from the project root, whatever the process's working directory, so `config/runner.yaml`'s
 *   `cli:` (the pinned build) is what it runs. The test file is given by absolute path.
 * - task-422 AC 2–5 (red-first): the limits, the adapters' extra arguments, `permissions.extra` and the trunk line's
 *   weekly token budget.
 * - task-423 AC 2 (red-first): `co_author: agent`; the trunk line's agent is a `dna.yaml` `team.agents` entry whose
 *   name and email compose the `Co-Authored-By:` line (`git-conventions` §7); the 1.2.17 subtest on the trailer and the
 *   directives passes.
 * - task-423 AC 3 (red-first): `permissions.deny` is exactly `Bash(git rebase:*)` and `Bash(git stash:*)`, with no
 *   `deny_by_role`, and `integration.update` stays `merge`; the 1.2.17 subtest on `permissions.deny` passes.
 * - task-423 AC 4 (red-first, D1 (b)): `release-planning.advance-pinned-build` is in neither `launch.allow` nor
 *   `launch.manual`, and `lines.trunk` declares no `release_states`.
 * - task-423 AC 5 (red-first, D4): `run.mjs --check-config` exits 0 and answers `ok` on this repository's
 *   configuration, with no `problem` line (warnings are not pinned: the machine's local file changes them); the 1.2.16
 *   subtest on `--check-config` passes. The own-test part is task-422 AC 1's case. Since task-424 its case reads the
 *   file's one `--check-config` run, spawned in a `beforeAll`; its assertions are unchanged.
 * - task-423 AC 6 (characterization): the directives a 1.2.17 prompt may cite exist under `.wingfoil/directives/`, and
 *   the three a 1.2.13 prompt cited that this repository lacks do not. That the prompt names only present directives
 *   and offers no `memory amend` is the 1.2.17 subtest of AC 2, read from the TAP, not asserted here otherwise.
 * - task-424 AC 2 (red-first): `config/runner.yaml` sets `release_workflows: [release-cycle]`; the 1.2.18 subtest on the
 *   release workflow passes.
 * - task-424 AC 3 (red-first, `bug-606`, D4): `--check-config` lists the manual checks of the launched phases, one
 *   `warning  <workflow>.<phase> <pre|post> check <token>: <kind>` line each; their sorted `<phase> <when> <token>`
 *   triples equal the 45 of AC 5's table as the design gate ruled it (D2), copied from the design's scratch run, so a
 *   change of the count shows as a diff; none is `not bound: it fails the step`; the 1.2.19 subtest on manual checks
 *   passes.
 * - task-424 AC 4 (red-first, D2): `manual_checks` is exactly `{ hold: [<the 9 ruled tokens>] }`, and `--check-config`
 *   marks as held exactly the 11 rows those tokens name, every other row attested by the agent.
 * - task-424 AC 6 (characterization, D3 (a)): task-423 AC 4's two cases, unchanged.
 * - task-424 AC 7 (characterization): task-422 AC 1's and task-423 AC 5's cases, unchanged, and no `--check-config` line
 *   says a key is one the script runner does not read.
 *
 * Black-box (`testing` T3): this suite reads `config/runner.yaml` (through js-yaml and as raw text), `.wingfoil/dna.yaml`
 * and the file names under `.wingfoil/directives/`, and the exit status and output of the spawned runner test and of
 * `run.mjs --check-config`; it opens, reads and imports nothing else of the script runner. The subtest titles pinned
 * below are quoted from the 1.2.17 release, as task-423's design gives them, and from the 1.2.18 and 1.2.19 releases,
 * as task-424's design gives them, with the `--check-config` line forms. `run.mjs --check-config` is spawned once for
 * the file, in a `beforeAll`, and every case that reads it reads that one result. Deterministic: fixed paths and values,
 * no clock, no network. Each child's environment is scrubbed of the agent markers (`spec-018` §6).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

import { withoutAgentMarkers } from '../agent-markers.cjs';
import { spawnCapture, type SpawnedRun } from '../cli/helpers/spawn-cli';

const ROOT = join(__dirname, '..', '..');
const CONFIG_FILE = join(ROOT, 'config', 'runner.yaml');
const DNA_FILE = join(ROOT, '.wingfoil', 'dna.yaml');
const DIRECTIVES_DIR = join(ROOT, '.wingfoil', 'directives');
const RUNNER_TEST = join(ROOT, 'scripts', 'runner', 'runner.test.mjs');
const RUN_MJS = join(ROOT, 'scripts', 'runner', 'run.mjs');
const PINNED_STEP = 'release-planning.advance-pinned-build';

/** The manual checks `manual_checks.hold` names, as task-424's design gate ruled them (D2), in the ruled order. */
const HELD_TOKENS = [
  'stop-the-line.clear',
  'growth.clear',
  'spec-review.passed',
  'waves.declared',
  'phase-branch-merged-to-integration-branch',
  'all tasks where tags=[{release.version}] are status',
  'all bugs where tags=[{release.version}] are status',
  'proposals.disposed',
  'proposals.outcome-chosen',
];

/** A `--check-config` row's kind: attested by the launched agent, held for the approver, or unbound. */
const ATTESTED = 'manual: the agent confirms it in its answer';
const HELD = 'manual, in manual_checks.hold: the approver confirms it before the launch';
const UNBOUND = 'not bound: it fails the step';

/**
 * The manual checks of the launched phases, `<workflow>.<phase> <pre|post> <token>`, rows 1–45 of task-424's AC 5 table
 * in `--check-config`'s order, copied from the design's scratch run; `held` marks the 11 rows D2 rules held.
 */
const MANUAL_CHECKS: ReadonlyArray<{ readonly row: string; readonly held: boolean }> = [
  { row: 'dev-loop.start pre stop-the-line.clear', held: true },
  { row: 'dev-loop.start pre growth.clear', held: true },
  { row: 'dev-loop.design post frontmatter.required', held: false },
  { row: 'dev-loop.design post tech-spec.approved', held: false },
  { row: 'dev-loop.design post depends_on.acknowledged', held: false },
  { row: 'dev-loop.design post acceptance-criteria.consistent', held: false },
  { row: 'dev-loop.design post pinned-build.reads', held: false },
  { row: 'dev-loop.red post tests.exist', held: false },
  { row: 'dev-loop.red post tests.failing', held: false },
  { row: 'dev-loop.green pre gate.slot-free', held: false },
  { row: 'dev-loop.green post tests.unchanged', held: false },
  { row: 'dev-loop.refactor pre gate.slot-free', held: false },
  { row: 'dev-loop.refactor post tests.unchanged', held: false },
  { row: 'dev-loop.review pre claims.rerun', held: false },
  { row: 'dev-loop.review pre rereview.previous-reject', held: false },
  { row: 'dev-loop.review pre gate.slot-free', held: false },
  { row: 'release-health.measure post every catalogue metric has a value or an explicit not-measurable reason', held: false },
  { row: 'release-health.compare post every regressed metric and every breached floor has a finding', held: false },
  {
    row: "release-health.propose post every finding is tracked by an element or carries an RH proposal in the report's Proposals section",
    held: false,
  },
  { row: 'release-planning.collect-feedback post feedback-notes.recorded', held: false },
  { row: 'release-planning.collect-feedback post feedback-notes.restated', held: false },
  { row: 'release-planning.define-scope post frontmatter.required', held: false },
  { row: 'release-planning.define-scope post change-proposals.swept', held: false },
  { row: 'release-planning.reconcile-governance post ready-decision-logs.covered', held: false },
  { row: 'release-planning.record-adrs pre spec-review.passed', held: true },
  { row: 'release-planning.record-adrs post frontmatter.required', held: false },
  { row: 'release-planning.identify-specs pre spec-review.passed', held: true },
  { row: 'release-planning.identify-specs post frontmatter.required', held: false },
  { row: 'release-planning.build-backlog post frontmatter.required', held: false },
  { row: 'release-planning.build-backlog post acceptance-criteria.consistent', held: false },
  { row: 'release-planning.build-backlog post task.wave.declared', held: false },
  { row: 'release-planning.commit-backlog pre frontmatter.required', held: false },
  { row: 'release-planning.commit-backlog pre waves.declared', held: true },
  { row: 'release-publishing.tag pre phase-branch-merged-to-integration-branch', held: true },
  { row: 'release-submit.pre-release-checks pre all tasks where tags=[{release.version}] are status', held: true },
  { row: 'release-submit.pre-release-checks pre all bugs where tags=[{release.version}] are status', held: true },
  { row: 'retrospective.explore post secondary-sources.listed', held: false },
  { row: 'retrospective.collect-feedback post feedback-notes.recorded', held: false },
  { row: 'retrospective.collect-feedback post feedback-notes.restated', held: false },
  { row: 'retrospective.additional-points pre proposals.disposed', held: true },
  { row: 'retrospective.additional-points pre proposals.outcome-chosen', held: true },
  { row: 'retrospective.capture post frontmatter.required', held: false },
  { row: 'user-docs.check-implementation-complete pre all tasks where tags=[{release.version}] are status', held: true },
  { row: "user-docs.align-user-docs post user-facing docs aligned with the release's shipped CLI/feature surface", held: false },
  { row: 'user-docs.align-user-docs post demo.rendered', held: false },
];

/** The parts of `config/runner.yaml` this suite checks, as js-yaml reads them. */
interface RunnerConfig {
  readonly co_author?: unknown;
  readonly release_workflows?: unknown;
  readonly manual_checks?: unknown;
  readonly limits?: Record<string, unknown>;
  readonly adapter_extra_args?: unknown;
  readonly permissions?: { readonly extra?: unknown; readonly deny?: unknown; readonly deny_by_role?: unknown };
  readonly integration?: { readonly update?: unknown };
  readonly launch?: { readonly allow?: unknown; readonly manual?: unknown };
  readonly lines?: Record<
    string,
    { readonly weekly_token_budget?: unknown; readonly agent?: unknown; readonly release_states?: unknown } | undefined
  >;
}

/** The part of `.wingfoil/dna.yaml` this suite checks. */
interface Dna {
  readonly team?: { readonly agents?: ReadonlyArray<{ readonly name?: unknown; readonly email?: unknown }> };
}

function configText(): string {
  return readFileSync(CONFIG_FILE, 'utf8');
}

function config(): RunnerConfig {
  return load(configText()) as RunnerConfig;
}

/** The `.md` file names under `dir`, at any depth, without the extension. */
function directiveNames(dir: string): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) names.push(...directiveNames(join(dir, entry.name)));
    else if (entry.name.endsWith('.md')) names.push(entry.name.slice(0, -'.md'.length));
  }
  return names.sort();
}

/** The one run of the script runner's own test, or the error that kept it from ending with an exit status. */
let runnerTest: SpawnedRun | Error;

beforeAll(() => {
  try {
    runnerTest = spawnCapture(process.execPath, ['--test', '--test-reporter=tap', RUNNER_TEST], {
      cwd: ROOT,
      env: withoutAgentMarkers(process.env),
      timeout: 280_000,
    });
  } catch (error) {
    runnerTest = error instanceof Error ? error : new Error(String(error));
  }
}, 300_000);

/** The run of the script runner's own test; rethrows what kept it from an exit status. */
function ownTest(): SpawnedRun {
  if (runnerTest instanceof Error) throw runnerTest;
  return runnerTest;
}

/** The one run of `run.mjs --check-config` for this file, or the error that kept it from ending with an exit status. */
let checkConfigRun: SpawnedRun | Error;

beforeAll(() => {
  try {
    checkConfigRun = spawnCapture(process.execPath, [RUN_MJS, '--check-config'], {
      cwd: ROOT,
      env: withoutAgentMarkers(process.env),
      timeout: 60_000,
    });
  } catch (error) {
    checkConfigRun = error instanceof Error ? error : new Error(String(error));
  }
}, 70_000);

/** The run of `run.mjs --check-config`; rethrows what kept it from an exit status. */
function checkConfig(): SpawnedRun {
  if (checkConfigRun instanceof Error) throw checkConfigRun;
  return checkConfigRun;
}

/** The manual-check rows `--check-config` printed: `<workflow>.<phase> <pre|post> <token>` and the row's kind. */
function checkRows(): Array<{ readonly row: string; readonly kind: string }> {
  const rows: Array<{ row: string; kind: string }> = [];
  for (const line of checkConfig().stdout.split('\n')) {
    const match =
      /^warning {2}(\S+) (pre|post) check (.+): (manual: the agent confirms it in its answer|manual, in manual_checks\.hold: the approver confirms it before the launch|not bound: it fails the step)$/.exec(
        line,
      );
    if (match !== null) rows.push({ row: `${match[1]} ${match[2]} ${match[3]}`, kind: String(match[4]) });
  }
  return rows;
}

/** The TAP result lines (`ok …` / `not ok …`) of the own test's top-level subtest titled exactly `title`. */
function subtestResults(title: string): string[] {
  return ownTest()
    .stdout.split('\n')
    .filter((line) => /^(not )?ok \d+ - /.test(line) && line.replace(/^(not )?ok \d+ - /, '') === title);
}

describe('task-422 AC 1 — the script runner\'s own test (bug-602, D1; task-423 D3)', () => {
  it("the script runner's own test passes against this repository's configuration", () => {
    const run = ownTest();
    const failing = run.stdout.split('\n').filter((line) => /^not ok \d+ - /.test(line));
    expect(failing).toEqual([]);
    expect(run.status).toBe(0);
  });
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

describe('task-423 AC 2 — the co-author line of a launched step (R2, dl-248)', () => {
  it('red-first: config/runner.yaml sets co_author: agent', () => {
    expect(config().co_author).toBe('agent');
  });

  it("characterization: the trunk line's agent is a dna.yaml team.agents entry with an email, so its trailer reads Co-Authored-By: Claude <noreply@anthropic.com>", () => {
    const agent = config().lines?.trunk?.agent;
    const entry = ((load(readFileSync(DNA_FILE, 'utf8')) as Dna).team?.agents ?? []).find((a) => a.name === agent);
    expect(entry?.email).toBe('noreply@anthropic.com');
    expect(`Co-Authored-By: ${String(entry?.name)} <${String(entry?.email)}>`).toBe('Co-Authored-By: Claude <noreply@anthropic.com>');
  });

  it("red-first: the 1.2.17 runner test's trailer subtest passes", () => {
    expect(subtestResults('1.2.17: the agent name in the trailer, and directives named only when the project has them')).toEqual([
      expect.stringMatching(/^ok \d+ - /),
    ]);
  });
});

describe('task-423 AC 3 — the denied git commands (R3, dl-248)', () => {
  it('red-first: config/runner.yaml denies exactly git rebase and git stash', () => {
    expect(config().permissions?.deny).toEqual(['Bash(git rebase:*)', 'Bash(git stash:*)']);
  });

  it('characterization: config/runner.yaml sets no permissions.deny_by_role, and integration.update stays merge', () => {
    expect(config().permissions?.deny_by_role).toBeUndefined();
    expect(config().integration?.update).toBe('merge');
  });

  it("red-first: the 1.2.17 runner test's deny subtest passes", () => {
    expect(subtestResults('1.2.17: permissions.deny takes base tools away, and the integration follows integration.update')).toEqual([
      expect.stringMatching(/^ok \d+ - /),
    ]);
  });
});

describe('task-423 AC 4 — the pinned-build step left out of the line (R1, D1 (b), bug-486)', () => {
  it('red-first: release-planning.advance-pinned-build is outside launch.allow and launch.manual', () => {
    expect(config().launch?.allow).not.toContain(PINNED_STEP);
    expect(config().launch?.manual).not.toContain(PINNED_STEP);
  });

  it('characterization: lines.trunk declares no release_states', () => {
    expect(config().lines?.trunk).toBeDefined();
    expect(config().lines?.trunk?.release_states).toBeUndefined();
  });
});

describe('task-423 AC 5 — --check-config on this repository\'s configuration (D4)', () => {
  it("red-first: run.mjs --check-config answers ok on this repository's configuration", () => {
    const run = checkConfig();
    // The whole run is the received value, so a failure shows its stdout and stderr beside the status.
    expect(run).toEqual(expect.objectContaining({ status: 0 }));
    expect(run.stdout).toMatch(/^runner: .*config\/runner\.yaml: ok\b/m);
    expect(run.stdout.split('\n').filter((line) => /^problem\b/.test(line))).toEqual([]);
  });

  it("red-first: the 1.2.16 runner test's --check-config subtest passes", () => {
    expect(subtestResults('1.2.16: --check-config checks the configuration with no home, checkout or network')).toEqual([
      expect.stringMatching(/^ok \d+ - /),
    ]);
  });
});

describe('task-423 AC 6 — the directives a launched step may cite (R4)', () => {
  it('characterization: the directives a 1.2.17 prompt may cite: git-conventions, code-review and claim-evidence exist, runner, agent-branches and cli-only-writes do not', () => {
    const names = directiveNames(DIRECTIVES_DIR);
    expect(names).toEqual(expect.arrayContaining(['git-conventions', 'code-review', 'claim-evidence']));
    for (const absent of ['runner', 'agent-branches', 'cli-only-writes']) expect(names).not.toContain(absent);
  });
});

describe('task-424 AC 2 — the release workflow the line owns (dl-248, 1.2.18)', () => {
  it('red-first: config/runner.yaml sets release_workflows: [release-cycle]', () => {
    expect(config().release_workflows).toEqual(['release-cycle']);
  });

  it("red-first: the 1.2.18 runner test's release-workflow subtest passes", () => {
    expect(
      subtestResults('1.2.18: a release-line declared by version, a trailing comment, and the release workflow by config'),
    ).toEqual([expect.stringMatching(/^ok \d+ - /)]);
  });
});

describe('task-424 AC 3 — --check-config lists the manual checks of the launched phases (bug-606, D4)', () => {
  it('red-first: --check-config lists the 45 manual checks of the launched phases, and no unbound check', () => {
    const run = checkConfig();
    expect(run).toEqual(expect.objectContaining({ status: 0 }));
    const rows = checkRows();
    expect(rows.map((r) => r.row).sort()).toEqual(MANUAL_CHECKS.map((c) => c.row).sort());
    expect(rows.filter((r) => r.kind === UNBOUND)).toEqual([]);
  });

  it("red-first: the 1.2.19 runner test's manual-check subtest passes", () => {
    expect(
      subtestResults('1.2.19: a manual check is a binding: the agent confirms it, or the approver when manual_checks.hold names it'),
    ).toEqual([expect.stringMatching(/^ok \d+ - /)]);
  });
});

describe('task-424 AC 4 — the manual checks held for the approver (D2)', () => {
  it('red-first: config/runner.yaml holds exactly the manual checks the design gate ruled held', () => {
    expect(config().manual_checks).toEqual({ hold: HELD_TOKENS });
  });

  it('red-first: --check-config marks exactly those rows as held, and attests every other row', () => {
    const rows = checkRows();
    expect(rows.filter((r) => r.kind === HELD).map((r) => r.row).sort()).toEqual(
      MANUAL_CHECKS.filter((c) => c.held).map((c) => c.row).sort(),
    );
    expect(rows.filter((r) => r.kind === ATTESTED).map((r) => r.row).sort()).toEqual(
      MANUAL_CHECKS.filter((c) => !c.held).map((c) => c.row).sort(),
    );
  });
});

describe('task-424 AC 7 — no key the script runner does not read', () => {
  it('characterization: --check-config prints no warning about a key the script runner does not read', () => {
    const run = checkConfig();
    expect(run).toEqual(expect.objectContaining({ status: 0 }));
    expect(run.stdout.split('\n').filter((line) => /is a key the runner does not read/.test(line))).toEqual([]);
  });
});
