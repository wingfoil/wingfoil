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
 *   passes. Under task-427 (`dl-248`'s revision of 2026-12-14, the approver's design-gate ruling D1 (a)) the count is
 *   35: `dev-loop.start`, `design`, `review` and `done` leave `launch.allow`, so `--check-config` no longer lists the 10
 *   rows of `start`, `design` and `review`; the next adoption of the script runner brings the 10 rows back.
 * - task-424 AC 4 (red-first, D2): `manual_checks` is exactly `{ hold: [<the 9 ruled tokens>] }`, and `--check-config`
 *   marks as held exactly the rows those tokens name (11 under task-424, 9 under task-427: the two `dev-loop.start`
 *   rows are among the 10 gone), every other row attested by the agent.
 * - task-424 AC 6 (characterization, D3 (a)): task-423 AC 4's two cases, unchanged.
 * - task-424 AC 7 (characterization): task-422 AC 1's and task-423 AC 5's cases, unchanged, and no `--check-config` line
 *   says a key is one the script runner does not read.
 * - task-427 AC 1 (red-first, `dl-248`'s revision of 2026-12-14, approver ruling D5): `limits.step_timeout_phases` is
 *   exactly `{ dev-loop.green: 90, dev-loop.refactor: 90, dev-loop.review: 90 }`, `limits.step_timeout_minutes` stays 45,
 *   and every value of the mapping is below `limits.lock_stale_minutes`, read from the file.
 * - task-427 AC 2 (red-first, ruling B2): `launch.manual` contains `dev-loop.start`, `design`, `review` and `done`,
 *   `launch.allow` none of them, and `dev-loop.red`, `green` and `refactor` stay in `launch.allow`.
 * - task-427 AC 3 (red-first): the run of comment lines directly above `  step_timeout_phases:` cites `dl-248`'s
 *   revision of 2026-12-14, and the run of comment lines between `  manual:` and `    - dev-loop.start` cites it and
 *   says the four entries are a stopgap that the next adoption of the script runner removes.
 * - task-427 AC 4 (characterization): task-422 AC 1's and task-423 AC 5's cases, unchanged.
 * - task-428 AC 2 (red-first, `dl-248`, `dl-255`; the approver's design-gate rulings D1 (b), D2 (b), D5 of 2026-12-16):
 *   `hand_records` deep-equals the block task-428's design proposes, as js-yaml reads it: start's bug sync
 *   `planned → in-progress` alone (D5), red's sync after a reject with its body, done's chains and the finalize body
 *   (declared, written by 1.2.26 only under the scripted integration, D1 (b)), and no sync at `review` (D2 (b)).
 * - task-428 AC 3 (red-first): `co_author` is `{ mode: agent, runner_commits: true }`; task-423 AC 2's `co_author: agent`
 *   case is widened to it (1.2.25 reads `co_author` as `{ mode, runner_commits }`).
 * - task-428 AC 4 (red-first, D1 (b)): `dev-loop.start`, `design` and `review` are back in `launch.allow` and out of
 *   `launch.manual`; `dev-loop.done` stays in `launch.manual`, with a comment citing the design gate of 2026-12-16 and
 *   task-428. task-427 AC 2's and AC 3's cases are inverted for the three steps; task-427 AC 1's 90-minute cases stay.
 *   task-424 AC 3's rows are 45 again (the 10 rows of `start`, `design` and `review` come back) and AC 4's held rows 11
 *   (the two `dev-loop.start` rows), `HELD_TOKENS` unchanged.
 * - task-428 AC 6 (characterization): task-422 AC 1's case, unchanged, on the script runner 1.2.26.
 * - task-429 AC 2 (characterization, its design gate of 2026-12-21): task-422 AC 1's and task-423 AC 5's cases,
 *   unchanged, on the script runner 1.2.30; the two 1.2.30 subtests on the loop and on the review's reject pass.
 * - task-429 AC 3 (red-first, D1): `loop` is exactly `{ stop_on: line, on_halt: wait, on_failure: wait, max_hours: 24 }`
 *   and `manual_checks` is `{ hold: <the 9 ruled tokens>, reask: change }`: task-424 AC 4's case is widened to it.
 * - task-429 AC 4 (red-first, D2 (b)): `review.reject_route` is `fallback`; characterization: `task`'s `returns` in
 *   `.wingfoil/memory.yaml` stays exactly `{ in-progress: backlog }`, `in-review`'s reject lands on `in-progress`, and
 *   `dev-loop.review`'s `fallback:` is `{ step: red, set_state: in-progress }`, so the approver's reject of the
 *   `review-reject-…` notice takes the task back to `red`. That the script runner submits the task and opens the notice
 *   is the 1.2.30 subtest of AC 2, read from the TAP.
 * - task-429 AC 8 (red-first, D3, D4): `lines.trunk.agent` is `Claude Code`, a `dna.yaml` `team.agents` entry on the
 *   machine account's address, so the trailer reads `Co-Authored-By: Claude Code <that address>`; task-423 AC 2's
 *   characterization of the `Claude` trailer is replaced by it. `co_author` stays `{ mode: agent, runner_commits: true }`
 *   and has no `emails`. The `team.agents` entry itself is pinned in `test/dna/agent-identity.test.ts`.
 * - task-429 AC 9 (red-first, D5 (b)): `sync_checks` holds a command `node scripts/check-signature.cjs …`; the script's
 *   behaviour is pinned in `test/cli/check-signature.test.ts`.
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

/** The machine account's address the `Claude Code` entry signs with (task-429 AC 8, the service svc-024). */
const MACHINE_EMAIL = '352896614+wingfoil-dev@users.noreply.github.com';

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
 * The manual checks of the launched phases, `<workflow>.<phase> <pre|post> <token>`: rows 1–45 of task-424's AC 5
 * table, copied from task-424's design's scratch run. task-427 took out the 10 rows of `dev-loop.start`,
 * `dev-loop.design` and `dev-loop.review` (35 rows, `dl-248`'s revision of 2026-12-14, the approver's design-gate ruling
 * D1 (a)); task-428 brings them back with the three steps (D1 (b) of its design gate, 2026-12-16; its design's scratch
 * `--check-config` run with the proposed keys: 45 rows, 11 held), copied from the list task-427's comment here named:
 * `dev-loop.start pre stop-the-line.clear` and `pre growth.clear` (both held), `dev-loop.design post
 * frontmatter.required`, `post tech-spec.approved`, `post depends_on.acknowledged`, `post acceptance-criteria.consistent`
 * and `post pinned-build.reads`, `dev-loop.review pre claims.rerun`, `pre rereview.previous-reject` and
 * `pre gate.slot-free`. `held` marks the 11 rows D2's tokens name. The comparison is on sorted rows.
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
  readonly loop?: unknown;
  readonly review?: { readonly reject_route?: unknown };
  readonly sync_checks?: unknown;
  readonly hand_records?: unknown;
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
  it("config/runner.yaml declares limits.lock_stale_minutes: 360 (dl-248's revision of 2026-12-29)", () => {
    expect(config().limits?.lock_stale_minutes).toBe(360);
  });

  it("config/runner.yaml declares limits.check_timeout_minutes: 90 (dl-248's revision of 2026-12-29)", () => {
    expect(config().limits?.check_timeout_minutes).toBe(90);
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
  it("config/runner.yaml sets the trunk line's weekly token budget to 80000000", () => {
    expect(config().lines?.trunk?.weekly_token_budget).toBe(80000000);
  });
});

describe('task-423 AC 2 — the co-author line of a launched step (R2, dl-248)', () => {
  it('red-first (widened by task-428 AC 3): config/runner.yaml sets co_author to { mode: agent, runner_commits: true }', () => {
    expect(config().co_author).toEqual({ mode: 'agent', runner_commits: true });
  });

  it(`red-first (task-429 AC 8, replacing the Claude trailer): the trunk line's agent is the dna.yaml team.agents entry Claude Code on the machine account, so its trailer reads Co-Authored-By: Claude Code <${MACHINE_EMAIL}>`, () => {
    const agent = config().lines?.trunk?.agent;
    expect(agent).toBe('Claude Code');
    const entry = ((load(readFileSync(DNA_FILE, 'utf8')) as Dna).team?.agents ?? []).find((a) => a.name === agent);
    expect(entry?.email).toBe(MACHINE_EMAIL);
    expect(`Co-Authored-By: ${String(entry?.name)} <${String(entry?.email)}>`).toBe(`Co-Authored-By: Claude Code <${MACHINE_EMAIL}>`);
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
  it('red-first: --check-config lists the 45 manual checks of the launched phases (task-428 brings back the 10 rows task-427 took out), and no unbound check', () => {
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
  it('red-first (widened by task-429 AC 3): config/runner.yaml holds exactly the manual checks the design gate ruled held, and re-asks a rejected one on a change', () => {
    expect(config().manual_checks).toEqual({ hold: HELD_TOKENS, reask: 'change' });
  });

  it('red-first: --check-config marks exactly those rows as held, 11 under task-428 (the 2 dev-loop.start rows back), and attests every other row', () => {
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

/** The three `dev-loop` steps task-427 held in `launch.manual` and task-428 launches again (D1 (b) of its design gate). */
const RELAUNCHED_DEV_LOOP_STEPS = ['dev-loop.start', 'dev-loop.design', 'dev-loop.review'];

/** The `dev-loop` step that stays a hand step in `launch.manual` (task-428 D1 (b)). */
const HAND_DEV_LOOP_STEP = 'dev-loop.done';

/** The three `dev-loop` steps that stay launched. */
const LAUNCHED_DEV_LOOP_STEPS = ['dev-loop.red', 'dev-loop.green', 'dev-loop.refactor'];

/** A run of comment lines as one string: each line's `#` and surrounding spaces dropped, the lines joined by one space. */
function commentText(lines: readonly string[]): string {
  return lines.map((line) => line.replace(/^\s*#\s?/, '').trim()).join(' ');
}

/** The run of comment lines directly above the first line of `config/runner.yaml` that `target` matches. */
function commentsAbove(target: RegExp): string[] {
  const lines = configText().split('\n');
  const at = lines.findIndex((line) => target.test(line));
  if (at < 0) return [];
  const run: string[] = [];
  for (let i = at - 1; i >= 0 && /^\s*#/.test(lines[i] ?? ''); i -= 1) run.unshift(lines[i] ?? '');
  return run;
}

describe("task-427 AC 1 — 90 minutes for green, refactor and review (dl-248's revision of 2026-12-14, D5)", () => {
  it('red-first: config/runner.yaml declares limits.step_timeout_phases as exactly dev-loop.green, dev-loop.refactor and dev-loop.review at 90', () => {
    expect(config().limits?.step_timeout_phases).toEqual({
      'dev-loop.green': 90,
      'dev-loop.refactor': 90,
      'dev-loop.review': 90,
    });
  });

  it('characterization: config/runner.yaml keeps limits.step_timeout_minutes: 45', () => {
    expect(config().limits?.step_timeout_minutes).toBe(45);
  });

  it('red-first: every value of limits.step_timeout_phases is below limits.lock_stale_minutes', () => {
    const limits = config().limits;
    const stale = limits?.lock_stale_minutes;
    expect(typeof stale).toBe('number');
    const phases = limits?.step_timeout_phases;
    expect(phases).toEqual(expect.any(Object));
    const values = Object.values((phases ?? {}) as Record<string, unknown>);
    expect(values.length).toBeGreaterThan(0);
    for (const minutes of values) expect(minutes).toBeLessThan(stale as number);
  });
});

describe("task-427 AC 2, inverted by task-428 AC 4 — start, design and review launched again, done held in launch.manual (D1 (b))", () => {
  it('red-first: launch.allow contains dev-loop.start, dev-loop.design and dev-loop.review again', () => {
    expect(config().launch?.allow).toEqual(expect.arrayContaining(RELAUNCHED_DEV_LOOP_STEPS));
  });

  it('red-first: launch.manual contains none of dev-loop.start, dev-loop.design and dev-loop.review', () => {
    const manual = config().launch?.manual as readonly unknown[] | undefined;
    expect(Array.isArray(manual)).toBe(true);
    expect((manual ?? []).filter((step) => RELAUNCHED_DEV_LOOP_STEPS.includes(String(step)))).toEqual([]);
  });

  it('characterization: dev-loop.done stays in launch.manual and out of launch.allow', () => {
    expect(config().launch?.manual).toContain(HAND_DEV_LOOP_STEP);
    expect(config().launch?.allow).not.toContain(HAND_DEV_LOOP_STEP);
  });

  it('characterization: dev-loop.red, dev-loop.green and dev-loop.refactor stay in launch.allow', () => {
    expect(config().launch?.allow).toEqual(expect.arrayContaining(LAUNCHED_DEV_LOOP_STEPS));
  });
});

describe("task-427 AC 3, the manual entry corrected by task-428 AC 4 — the comments next to the changes", () => {
  it("red-first: the comment lines directly above `  step_timeout_phases:` cite dl-248's revision of 2026-12-14", () => {
    const run = commentsAbove(/^ {2}step_timeout_phases:\s*$/);
    expect(commentText(run)).toContain("dl-248's revision of 2026-12-14");
  });

  it("red-first (task-428 AC 4): the comment run directly above, or beside, `    - dev-loop.done` under `  manual:` cites the design gate of 2026-12-16 and task-428", () => {
    const lines = configText().split('\n');
    const manual = lines.findIndex((line) => /^ {2}manual:\s*$/.test(line));
    expect(manual).toBeGreaterThanOrEqual(0);
    const done = lines.findIndex((line, i) => i > manual && /^ {4}- dev-loop\.done(\s|$)/.test(line));
    expect(done).toBeGreaterThan(manual);
    const above: string[] = [];
    for (let i = done - 1; i > manual && /^\s*#/.test(lines[i] ?? ''); i -= 1) above.unshift(lines[i] ?? '');
    const beside = /\s#\s?(.*)$/.exec(lines[done] ?? '');
    const text = [commentText(above), beside === null ? '' : String(beside[1])].join(' ');
    expect(text).toContain('2026-12-16');
    expect(text).toContain('task-428');
  });
});

/**
 * task-428 AC 2: the `hand_records` block of task-428's design ("The proposed keys"), copied verbatim, as js-yaml reads
 * it. The approver's design-gate rulings of 2026-12-16 keep it as proposed: start's edges `{ planned: in-progress }`
 * alone (D5), no `phases.review` (D2 (b)), and done's chains and the finalize body declared though 1.2.26 writes them
 * only under the scripted integration (D1 (b)).
 */
const DESIGN_HAND_RECORDS = `
hand_records:
  set_state: true
  sync_state:
    field: bug
    hold_before: closed
    done_states: [done, deprecated]
    phases:
      start: { edges: { planned: in-progress } }
      red: { edges: { in-review: in-progress }, body: "Follows the reject {reject} of {element}; red's first action (dl-061 A.1, B.1)." }
      done: { edges: { in-progress: [in-review, resolved, closed], in-review: [resolved, closed] } }
  bodies:
    finalize: "The approved head {approved} is merged into {branch} by {merge} (dl-242)."
`;

/** The `hand_records` part this suite reads, as js-yaml reads it. */
interface HandRecords {
  readonly sync_state?: { readonly phases?: Record<string, { readonly body?: unknown } | undefined> };
  readonly bodies?: { readonly finalize?: unknown };
}

function handRecords(): HandRecords | undefined {
  return config().hand_records as HandRecords | undefined;
}

describe('task-428 AC 2 — the records the script runner writes (hand_records; D1 (b), D2 (b), D5)', () => {
  it("red-first: config/runner.yaml's hand_records equals the block of task-428's design", () => {
    expect(config().hand_records).toEqual((load(DESIGN_HAND_RECORDS) as { hand_records: unknown }).hand_records);
  });

  it("red-first: start's bug sync is planned → in-progress alone, and no phase syncs at review (D5, D2 (b))", () => {
    const phases = handRecords()?.sync_state?.phases;
    expect(phases).toEqual(expect.objectContaining({ start: { edges: { planned: 'in-progress' } } }));
    expect(Object.keys(phases ?? {})).not.toContain('review');
  });

  it("red-first: red's sync body cites the reject ({reject}) and dl-061 A.1, B.1", () => {
    const body = handRecords()?.sync_state?.phases?.red?.body;
    expect(body).toEqual(expect.stringContaining('{reject}'));
    expect(body).toEqual(expect.stringContaining('dl-061 A.1, B.1'));
  });

  it('red-first: the finalize body cites the approved head ({approved}), the merge ({merge}) and dl-242', () => {
    const body = handRecords()?.bodies?.finalize;
    expect(body).toEqual(expect.stringContaining('{approved}'));
    expect(body).toEqual(expect.stringContaining('{merge}'));
    expect(body).toEqual(expect.stringContaining('dl-242'));
  });
});

/** The parts of `.wingfoil/memory.yaml` and of the `dev-loop` workflow task-429 AC 4 reads. */
interface MemoryYaml {
  readonly types?: Record<string, { readonly states?: { readonly gates?: Record<string, { readonly reject?: unknown }>; readonly returns?: unknown } }>;
}
interface Workflow {
  readonly phases?: ReadonlyArray<{ readonly name?: unknown; readonly fallback?: unknown }>;
}

describe('task-429 AC 2 — the script runner 1.2.30\'s own subtests on the loop and the review\'s reject (characterization)', () => {
  it.each([
    ['1.2.30: a halt pauses the line and a failure sleeps or holds one step (loop.on_halt, loop.on_failure)'],
    ['1.2.30: a rejected confirmation waits for a change; a step that cannot launch is not asked; the review rejects by the fallback'],
  ])('characterization: the subtest "%s" passes', (title) => {
    expect(subtestResults(title)).toEqual([expect.stringMatching(/^ok \d+ - /)]);
  });
});

describe('task-429 AC 3 — the continuous loop (D1)', () => {
  it('red-first: loop is exactly { stop_on: line, on_halt: wait, on_failure: wait, max_hours: 24 }', () => {
    expect(config().loop).toEqual({ stop_on: 'line', on_halt: 'wait', on_failure: 'wait', max_hours: 24 });
  });

  it('red-first: manual_checks.reask is change', () => {
    expect((config().manual_checks as { reask?: unknown } | undefined)?.reask).toBe('change');
  });
});

describe('task-429 AC 4 — the review\'s reject through the workflow\'s fallback (D2 (b))', () => {
  it('red-first: review.reject_route is fallback', () => {
    expect(config().review?.reject_route).toBe('fallback');
  });

  it("characterization: task's returns in .wingfoil/memory.yaml stays exactly { in-progress: backlog }", () => {
    const memory = load(readFileSync(join(ROOT, '.wingfoil', 'memory.yaml'), 'utf8')) as MemoryYaml;
    expect(memory.types?.['task']?.states?.returns).toEqual({ 'in-progress': 'backlog' });
  });

  it("characterization: the approver's reject at in-review lands on in-progress, and dev-loop.review's fallback takes the task to red", () => {
    const memory = load(readFileSync(join(ROOT, '.wingfoil', 'memory.yaml'), 'utf8')) as MemoryYaml;
    expect(memory.types?.['task']?.states?.gates?.['in-review']).toEqual({ reject: 'in-progress' });
    const devLoop = load(readFileSync(join(ROOT, '.wingfoil', 'workflows', 'custom', 'dev-loop.yaml'), 'utf8')) as Workflow;
    const review = (devLoop.phases ?? []).find((phase) => phase.name === 'review');
    expect(review?.fallback).toEqual({ step: 'red', set_state: 'in-progress' });
  });
});

describe('task-429 AC 8 — the line signs as Claude Code (D3, D4)', () => {
  it("red-first: lines.trunk.agent is Claude Code", () => {
    expect(config().lines?.trunk?.agent).toBe('Claude Code');
  });

  it('characterization: co_author stays { mode: agent, runner_commits: true }, with no co_author.emails', () => {
    expect(config().co_author).toEqual({ mode: 'agent', runner_commits: true });
    expect((config().co_author as { emails?: unknown } | undefined)?.emails).toBeUndefined();
  });
});

describe('task-429 AC 9 — the signature check runs before every push (D5 (b))', () => {
  it('red-first: sync_checks holds a command that runs node scripts/check-signature.cjs', () => {
    const checks = config().sync_checks;
    expect(Array.isArray(checks)).toBe(true);
    const signature = ((checks ?? []) as unknown[]).filter(
      (command) => Array.isArray(command) && command[0] === 'node' && command[1] === 'scripts/check-signature.cjs',
    );
    expect(signature).toHaveLength(1);
  });
});
