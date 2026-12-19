#!/usr/bin/env node
/**
 * dl-023 fresh-init + CLI end-to-end smoke — the executable form of
 * `.wingfoil/workflows/custom/e2e-smoke.yaml`, reused verbatim as spec-015 §3 stage 3 and run by
 * `.github/workflows/ci.yml`'s `e2e-smoke` job against the packed tarball (`dl-099` §4 (c)).
 *
 * Black-box: it only spawns `wingfoil` (and `git`) and reads exit codes, stdout and stderr. For each
 * supported template it creates a throwaway git repository, runs `wingfoil init --template <T>`, and drives
 * the scaffolded project through a use scenario (`dl-099` §3, task-207):
 *
 * - every step declares the exit code it must end with (spec-005 §1). A step that must fail also has to
 *   carry spec-005 §3's error on stderr (`error: <reason>`, or `{"error": …}` under `--format json`), and
 *   its reason is asserted (`bug-132`). The scenario holds exit-2 steps (an unknown option, a missing
 *   operand) and exit-1 steps (an `approve` before an approver is bound, REQ-SEC-03; a `submit` past the
 *   last state);
 * - one task per verb of the scaffold's one machine shape (`defaults`: `draft → pending → approved`, the
 *   `pending` gate rejecting to `draft`): `add → submit → approve`, `add → submit → reject`,
 *   `add → deprecate`. The smoke's git identity is bound as an `approver` (`dna add team.members`) between
 *   the refused and the accepted `approve`;
 * - after the last writer, every artifact a command wrote is re-loaded through its own reader and its
 *   content asserted, not only its exit: `dna show` (the `dna set` value, the bound approver),
 *   `memory search` and `memory history` per task, `directives list`, then `paths` and `workflow list`
 *   (`bug-133`);
 * - then `workflow start sw-life-cycle`, its two checkpoints recorded with `workflow finalize`, and the
 *   `workflow adopt <instance> --plan` probe (task-294, design D9): exit 0 and one blocked step, since the scaffold's
 *   delivery `plan` step reads its `produces` only from the instance's own run;
 * - the working tree must be clean after EVERY step: each mutation is its own commit, and a refusal
 *   writes nothing.
 *
 * After each template's scenario, the agent run (task-243, `spec-016` §2.7 last bullet) runs in its own fresh
 * `init` project: the fake adapter `custom/fake` and its script are copied from the checkout's
 * `test/fixtures/agents/` and committed, a `team.agents` entry points at it, and one adhoc `agent execute`
 * runs with the fake switched on. Its outcomes are asserted beyond exit 0: exactly one `agent: record`
 * commit holding only the run log, `agent show` and `agent list --past` re-loading the record, and the
 * fake's own record proving it read the session Resource from the `wingfoil` server of the build under test.
 *
 * After each template's agent run, the Journey 4 run (task-242, `bug-328`): the self-checking example
 * `docs/examples/06-workflow-approval/run.sh`, run by `bash` from the checkout with a `wingfoil` shim of the build
 * under test on `PATH`, in its own fresh `init` project. It creates and starts a workflow, reads `workflow next`
 * and `workflow status` (the "human needed" line), adds a task with `memory add --workflow`, submits and approves
 * it, records a checkpoint with `workflow finalize` and ends the instance with `workflow end`, checking each
 * command's exit code and the commit it writes; the smoke requires its exit 0, its `OK:` line, and those commands
 * in its transcript ({@link JOURNEY_COMMANDS}).
 *
 * Before the templates, with `--repository <path>` (task-327, `bug-404`; `--candidate` defaults it to this checkout),
 * the workflow reads run in that repository with the build under test: `workflow list --all`, `workflow show` for
 * every workflow it names, and `workflow status`, each `--format json`. Each is a check — a non-zero exit, a stdout
 * that is not JSON or an error diagnostic fails the smoke — and the report states their counts in its own section.
 *
 * `--report <path>` writes the run as Markdown (`bug-134`: the report `e2e-smoke.yaml`'s gate declares
 * under `produces:`), on a failure too.
 *
 * Deterministic: fixed step list and template order, fixed throwaway git identity, nothing from a clock or
 * randomness in what is asserted or reported (the temp directory name is never compared or written).
 *
 * Usage:
 *   node scripts/e2e-smoke.cjs --candidate [--report PATH]   # the packed candidate, its stamp bound (task-219)
 *   node scripts/e2e-smoke.cjs [--expect-version X.Y.Z [--expect-commit SHA]] [--report PATH]   # `wingfoil` on PATH
 *   node scripts/e2e-smoke.cjs [...] -- node "$PWD/dist/cli.js"
 *   node scripts/e2e-smoke.cjs --repository "$PWD" [...]   # also read this repository's workflows (task-327)
 * Every step runs inside a throwaway directory, so a script path after `--` must be absolute.
 * `--expect-version` alone pins the semver of the build stamp and accepts any commit in it;
 * `--expect-commit` (task-254, `bug-235`) requires the whole stamp, `X.Y.Z (SHA)`, which is how the
 * staging stage proves the tarball was built from the released commit (`dl-111`). `--candidate` (task-219,
 * the `e2e-smoke-passed` binding) packs the checked-out commit, installs it into a throwaway prefix and
 * smokes that bin with `--expect-version` = `package.json`'s version and `--expect-commit` = `HEAD`
 * (`dl-099` §1: the candidate's packed tarball, not the working tree). It refuses only a change under the
 * pack inputs (`PACK_INPUTS`, `scripts/write-build-info.cjs`: an untracked note elsewhere is no reason), and
 * removes the checkout's `dist/` before packing, so `prepack` rebuilds it whole and no module of a deleted
 * source is packed (task-282, `bug-310`). Do not run it while another build or jest uses this checkout's `dist/`.
 * Exit codes: 0 every check passed, 1 a check failed, 2 a bad argument.
 */
'use strict';

const { spawnSync } = require('node:child_process');
const { accessSync, chmodSync, constants: fsConstants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, dirname, isAbsolute, join, resolve } = require('node:path');

const { PACK_INPUTS, inputStatus } = require('./write-build-info.cjs');

/**
 * The `spec-018` §1 environment markers (task-333 design D14), spelled here because the smoke runs from a copy of
 * `scripts/` where neither `test/` nor `dist/` exists; `test/cli/e2e-smoke-agent-markers.test.ts` holds the list
 * equal to `test/agent-markers.cjs`'s, and that one to `AGENT_MARKERS` (`src/core/agent-context.ts`).
 */
const AGENT_ENV_MARKERS = Object.freeze(['WINGFOIL_AGENT', 'CLAUDE_CODE_CHILD_SESSION', 'CODEX_SANDBOX']);

/** `env` without the {@link AGENT_ENV_MARKERS}, every other variable kept. */
function withoutAgentMarkers(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !AGENT_ENV_MARKERS.includes(key)));
}

/**
 * A commit an expected stamp may name: a full hex object name, SHA-1 (40) or SHA-256 (64) — the shape
 * `scripts/write-build-info.cjs` records for a clean build (`git rev-parse HEAD`). An abbreviated sha
 * could never equal a real stamp, so it is refused as an argument rather than failing every run; and
 * `unknown` and `<sha>-dirty` are stamps the check must refuse, so they can never be what it expects.
 */
const COMMIT_NAME_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Every template `wingfoil init` supports, in the order they are smoked. */
const SMOKE_TEMPLATES = Object.freeze(['Scrum', 'Kanban']);

/** The throwaway repository's git identity — bound as the scenario's approver. */
const SMOKE_NAME = 'WingFoil Smoke';
const SMOKE_EMAIL = 'smoke@wingfoil.invalid';

/** The `--format json` flag pair, appended to every step whose payload is asserted. */
const JSON_FORMAT = Object.freeze(['--format', 'json']);

/**
 * The checkout's agent fixtures (task-243), the source of every copy step: the fake adapter
 * `custom/fake.yaml` and the script it launches, `fake-agent.cjs` (`spec-016` §2.7). The tarball does not
 * ship `test/`; the smoke always runs from a checkout (the `ci.yml` job, `--candidate`, the staging rehearsal).
 */
const AGENT_FIXTURES = join(__dirname, '..', 'test', 'fixtures', 'agents');

/**
 * The Journey 4 example (task-242, `bug-328`), run per template after the agent run. Resolved from the checkout,
 * as {@link AGENT_FIXTURES} is: the tarball does not ship `docs/examples/`.
 */
const JOURNEY_SCRIPT = join(__dirname, '..', 'docs', 'examples', '06-workflow-approval', 'run.sh');

/** The journey check's label path: fixed, so the report never depends on where the checkout lies. */
const JOURNEY_LABEL = 'bash docs/examples/06-workflow-approval/run.sh';

/**
 * The `wingfoil` commands the journey's transcript must hold, in this order, each followed by `[exit 0]`
 * (lib.sh's `expect_exit`). An entry `<a> … <b>` matches a command that starts with `<a>` and contains `<b>`.
 */
const JOURNEY_COMMANDS = Object.freeze([
  'workflow start',
  'workflow next',
  'memory add … --workflow',
  'memory submit',
  'workflow status',
  'memory approve',
  'workflow next',
  'workflow finalize',
  'workflow end',
]);

/** The prefix of every environment variable the fake agent reads; stripped from what the agent run inherits. */
const FAKE_AGENT_ENV_PREFIX = 'WINGFOIL_FAKE_AGENT_';

/** The prefix of the commit `agent execute` writes for a run (`spec-016` §4.4). */
const RECORD_SUBJECT = 'agent: record ';

/** The run log folder `wingfoil init` declares (`paths.runs`), where each run lands in `<element-id>.jsonl`. */
const SMOKE_RUNS_DIR = 'docs/runs/';

/**
 * The per-template use scenario, `init` first. Every step declares `exit` (0, 1 or 2). `json: true` means
 * stdout must parse as JSON. `capture: '<name>'` keeps a step's parsed JSON stdout under `<name>`; a later
 * arg or `expect` value `'{<name>.<field>}'` is replaced by that field. `expect` maps dotted paths
 * (`matches.0.id`, `entries.length`) to the value they must hold: in the JSON stdout of a step that exits
 * 0, in the parsed spec-005 §3 error (`{ error, hint }`) of one that does not.
 * @param {string} template
 * @returns {ReadonlyArray<{ args: readonly string[], exit: 0 | 1 | 2, json?: boolean, capture?: string,
 *                           expect?: Readonly<Record<string, string | number>> }>}
 */
function smokeSteps(template) {
  const task = (title, capture) => ({
    args: ['memory', 'add', '--type', 'task', '--title', title, ...JSON_FORMAT],
    exit: 0,
    json: true,
    capture,
    expect: { path: `docs/memory/task/{${capture}.id}.md` },
  });
  const edge = (verb, name, from, to, reason) => ({
    args: ['memory', verb, `{${name}.id}`, ...(reason === undefined ? [] : ['--reason', reason]), ...JSON_FORMAT],
    exit: 0,
    json: true,
    expect: { id: `{${name}.id}`, from, to },
  });
  const search = (name, status) => ({
    args: ['memory', 'search', `{${name}.id}`, '--status', status, ...JSON_FORMAT],
    exit: 0,
    json: true,
    expect: { 'matches.length': 1, 'matches.0.id': `{${name}.id}`, 'matches.0.status': status },
  });
  const history = (name, operations, last) => ({
    args: ['memory', 'history', `{${name}.id}`, ...JSON_FORMAT],
    exit: 0,
    json: true,
    expect: {
      'entries.length': operations.length,
      ...Object.fromEntries(operations.map((operation, i) => [`entries.${i}.operation`, operation])),
      ...Object.fromEntries(Object.entries(last).map(([field, value]) => [`entries.${operations.length - 1}.${field}`, value])),
    },
  });
  return [
    { args: ['init', '--template', template], exit: 0 },
    { args: ['dna', 'show', ...JSON_FORMAT], exit: 0, json: true, expect: { 'project.methodology': template } },
    // spec-005 §1 exit 2: an unknown option, and a missing operand — each refused with §3's error.
    { args: ['dna', 'show', '--no-such-option'], exit: 2, expect: { error: "unknown option '--no-such-option'" } },
    { args: ['memory', 'approve', ...JSON_FORMAT], exit: 2, expect: { error: 'missing required argument: <id>' } },
    { args: ['dna', 'set', 'project.name', '--value', 'WingFoil smoke'], exit: 0 },
    task('Approved task', 'approved'),
    edge('submit', 'approved', 'draft', 'pending'),
    // spec-005 §1 exit 1: no approver is bound yet (REQ-SEC-03), so the approve is refused and writes nothing; the
    // refusal's hint names the `dna add` the next step runs (dl-071 (B), spec-008 §6, task-375).
    {
      args: ['memory', 'approve', '{approved.id}', '--reason', 'smoke: no approver bound', ...JSON_FORMAT],
      exit: 1,
      expect: {
        error: "user not authorized to approve type 'task'",
        hint:
          "no team member holds the 'approver' role yet: add one with " +
          `'wingfoil dna add team.members --value "${SMOKE_NAME}" --entry-email ${SMOKE_EMAIL} --entry-roles approver', then retry`,
      },
    },
    {
      args: ['dna', 'add', 'team.members', '--value', SMOKE_NAME, '--entry-email', SMOKE_EMAIL, '--entry-roles', 'approver'],
      exit: 0,
    },
    edge('approve', 'approved', 'pending', 'approved', 'smoke: approve'),
    // spec-005 §1 exit 1: `approved` is the last state of the sequence, so there is no forward edge.
    {
      args: ['memory', 'submit', '{approved.id}', ...JSON_FORMAT],
      exit: 1,
      expect: { error: "illegal transition approved -> (none) for type 'task'" },
    },
    task('Rejected task', 'rejected'),
    edge('submit', 'rejected', 'draft', 'pending'),
    edge('reject', 'rejected', 'pending', 'draft', 'smoke: reject'),
    task('Deprecated task', 'deprecated'),
    edge('deprecate', 'deprecated', 'draft', 'deprecated', 'smoke: deprecate'),
    // The last writer is above. Every artifact written is re-loaded through its own reader (bug-133).
    {
      args: ['dna', 'show', ...JSON_FORMAT],
      exit: 0,
      json: true,
      expect: {
        'project.name': 'WingFoil smoke',
        'team.members.length': 1,
        'team.members.0.email': SMOKE_EMAIL,
        'team.members.0.roles.0': 'approver',
      },
    },
    search('approved', 'approved'),
    history('approved', ['add', 'submit', 'approve'], { approver: `${SMOKE_NAME} <${SMOKE_EMAIL}> (approver)`, reason: 'smoke: approve' }),
    search('rejected', 'draft'),
    history('rejected', ['add', 'submit', 'reject'], { to: 'draft', reason: 'smoke: reject' }),
    search('deprecated', 'deprecated'),
    history('deprecated', ['add', 'deprecate'], { to: 'deprecated', reason: 'smoke: deprecate' }),
    { args: ['directives', 'list', ...JSON_FORMAT], exit: 0, json: true, expect: { 'entries.length': 10 } },
    { args: ['paths', 'config', '--list', ...JSON_FORMAT], exit: 0, json: true },
    { args: ['workflow', 'list', ...JSON_FORMAT], exit: 0, json: true },
    // `workflow adopt --plan` (task-294, design D9): the scaffold's `sw-life-cycle`, past its two checkpoints, stops on
    // `<slug>-delivery.plan`, whose `produces` the tasks above no longer complete: they were added outside this
    // instance's run, and an instance reads evidence only from its own (task-390, AC 3) — so that one step is blocked
    // on a creation. The probe writes nothing (the tree stays clean).
    { args: ['workflow', 'start', 'sw-life-cycle', ...JSON_FORMAT], exit: 0, json: true, capture: 'life' },
    { args: ['workflow', 'finalize', '{life.instance.id}', ...JSON_FORMAT], exit: 0, json: true },
    { args: ['workflow', 'finalize', '{life.instance.id}', ...JSON_FORMAT], exit: 0, json: true },
    {
      args: ['workflow', 'adopt', '{life.instance.id}', '--plan', ...JSON_FORMAT],
      exit: 0,
      json: true,
      expect: { 'steps.length': 1, 'orphans.length': 0, 'applied.length': 0 },
    },
  ];
}

/**
 * The agent run's scenario for `template` (task-243, `spec-016` §2.7), `init` first. Three kinds of step,
 * told apart by their key: a CLI step (`args`, as in {@link smokeSteps}; `fakeAgent: true` runs it with the
 * fake switched on), a copy step (`copy` + `commit`: fixture files copied into the project and committed),
 * and a probe (`probe`: a check on what `agent execute` left, not a CLI call). `agent execute` is the last
 * writer; the probes and the readers `agent show` and `agent list --past` follow it (`bug-133`). The run id
 * is derived, `<element-id>/adhoc/1` (`spec-016` §4.3: no step, the first record of a fresh project).
 * @param {string} template
 */
function agentRunSteps(template) {
  const run = '{agent.id}/adhoc/1';
  return [
    { args: ['init', '--template', template], exit: 0 },
    {
      args: ['memory', 'add', '--type', 'task', '--title', 'Agent run', ...JSON_FORMAT],
      exit: 0,
      json: true,
      capture: 'agent',
      expect: { path: 'docs/memory/task/{agent.id}.md' },
    },
    {
      copy: [
        ['custom/fake.yaml', '.wingfoil/agents/custom/fake.yaml'],
        ['fake-agent.cjs', 'test/fixtures/agents/fake-agent.cjs'],
      ],
      commit: 'smoke: the fake adapter custom/fake (spec-016 §2.7)',
    },
    {
      // RFC 2606 domains are refused for an agent's email (bug-261, bug-193), so the agent is not the smoke's own identity.
      args: ['dna', 'add', 'team.agents', '--value', 'Fake Agent', '--entry-email', '0+fake-agent@users.noreply.github.com', '--entry-executes_as', 'developer', '--entry-adapter', 'fake'],
      exit: 0,
    },
    { args: ['agent', 'execute', '--element', 'task:{agent.id}', '--role', 'developer'], exit: 0, fakeAgent: true },
    { probe: 'record-commit', run },
    {
      args: ['agent', 'show', run, ...JSON_FORMAT],
      exit: 0,
      json: true,
      expect: {
        'run.id': run,
        'run.element': 'task:{agent.id}',
        'run.role': 'developer',
        'run.agent': 'Fake Agent',
        'run.adapter': 'custom/fake',
        'run.exit_status': 0,
      },
    },
    {
      // `--full`: the run record's `adapter` is not a field of the compact record `agent list` prints by default
      // (task-371, `dl-215` (A)).
      args: ['agent', 'list', '--past', '--full', ...JSON_FORMAT],
      exit: 0,
      json: true,
      expect: { 'past.length': 1, 'past.0.id': run, 'past.0.adapter': 'custom/fake', 'diagnostics.length': 0 },
    },
    { probe: 'fake-read', run, role: 'developer' },
  ];
}

/** Spawn a command synchronously and capture its exit code and output. */
function spawn(command, args, cwd, env) {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf-8' });
  return {
    status: result.error ? null : result.status,
    stdout: result.stdout ?? '',
    stderr: result.error ? String(result.error.message) : (result.stderr ?? ''),
  };
}

/**
 * spec-005 §3's error on stderr, as `{ error, hint }`: the one JSON object a structured refusal writes,
 * or the console `error: <reason>` line and its optional `hint: ` line. `null` when stderr carries neither.
 */
function parseError(stderr) {
  const text = stderr.trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && typeof parsed.error === 'string') return parsed;
  } catch {
    // not the structured form: try the console one
  }
  const lines = text.split('\n');
  if (!lines[0]?.startsWith('error: ')) return null;
  const hint = lines.find((line) => line.startsWith('hint: '));
  return { error: lines[0].slice('error: '.length), ...(hint === undefined ? {} : { hint: hint.slice('hint: '.length) }) };
}

/** The value at a dotted path (`matches.0.id`; `length` of an array), or `undefined`. */
function valueAt(value, path) {
  return path.split('.').reduce((at, key) => (at === null || at === undefined ? undefined : at[key]), value);
}

/**
 * Replace a `'{<name>.<field>}'` placeholder with that field of the JSON captured under `<name>`; `<field>` may be a
 * dotted path (`{life.instance.id}`, task-294). Returns `{ value }`, or `{ unresolved }` naming the placeholder when
 * the capture or the field is missing.
 */
function resolveValue(value, captured) {
  const ref = typeof value === 'string' ? /^(.*)\{(\w+)\.([\w.]+)\}(.*)$/.exec(value) : null;
  if (!ref) return { value };
  const field = valueAt(captured.get(ref[2]), ref[3]);
  if (typeof field !== 'string' || field === '') return { unresolved: `{${ref[2]}.${ref[3]}}` };
  return { value: `${ref[1]}${field}${ref[4]}` };
}

/** Resolve every arg of a step; `{ unresolved }` on the first one that cannot be. */
function resolveArgs(args, captured) {
  const resolved = [];
  for (const arg of args) {
    const one = resolveValue(arg, captured);
    if (one.unresolved !== undefined) return one;
    resolved.push(one.value);
  }
  return { args: resolved };
}

/**
 * Judge one step's run: the exit it declares; for exit 0, parseable JSON when asked; for a non-zero exit,
 * spec-005 §3's error on stderr; then every `expect` path in that JSON or error. `parsed` carries the
 * JSON for a later `capture`. An `expect` value's placeholder may name this step's own capture.
 */
function stepCheck(label, run, step, captured) {
  const firstLine = run.stderr.trim().split('\n')[0] ?? '';
  if (run.status !== step.exit) {
    return { label, ok: false, detail: `expected exit ${step.exit}, got exit ${run.status ?? 'spawn-error'}: ${firstLine}` };
  }
  let parsed;
  if (step.exit !== 0) {
    parsed = parseError(run.stderr);
    if (parsed === null) return { label, ok: false, detail: `exit ${run.status} with no spec-005 §3 error on stderr` };
  } else if (step.json) {
    try {
      parsed = JSON.parse(run.stdout);
    } catch {
      return { label, ok: false, detail: 'stdout is not valid JSON' };
    }
  }
  const scope = step.capture === undefined ? captured : new Map([...captured, [step.capture, parsed]]);
  const mismatches = [];
  for (const [path, declared] of Object.entries(step.expect ?? {})) {
    const resolved = resolveValue(declared, scope);
    const actual = valueAt(parsed, path);
    if (resolved.unresolved !== undefined) mismatches.push(`expected ${path}=${declared}, but ${resolved.unresolved} is not in any output`);
    else if (actual !== resolved.value) mismatches.push(`expected ${path}=${resolved.value}, got ${path}=${String(actual)}`);
  }
  if (mismatches.length > 0) return { label, ok: false, detail: mismatches.join('; ') };
  return { label, ok: true, detail: `exit ${run.status}`, parsed };
}

/**
 * Make `repo` a git repository with the smoke's identity. `null` when every command passed, else the one
 * failing check, labelled `<prefix> git <command>`.
 */
function setUpRepo(git, prefix) {
  for (const args of [
    ['init', '--quiet', '--initial-branch=main'],
    ['config', 'user.name', SMOKE_NAME],
    ['config', 'user.email', SMOKE_EMAIL],
    ['config', 'commit.gpgsign', 'false'],
  ]) {
    const run = git(args);
    if (run.status !== 0) return { label: `${prefix} git ${args[0]}`, ok: false, detail: `exit ${run.status}: ${run.stderr.trim()}` };
  }
  return null;
}

/** Fail a passing `check` when the working tree is not clean after its step; else append `, tree clean`. */
function requireCleanTree(check, git) {
  if (!check.ok) return check;
  const status = git(['status', '--porcelain']);
  const dirty = status.status === 0 ? status.stdout.trim() : status.stderr.trim();
  if (status.status !== 0 || dirty !== '') {
    return { ...check, ok: false, detail: `${check.detail}; working tree not clean after the step: ${dirty.split('\n').join(', ')}` };
  }
  return { ...check, detail: `${check.detail}, tree clean` };
}

/**
 * Run one CLI step in `repo`: resolve its placeholders, invoke it, judge it ({@link stepCheck}), require
 * a clean tree. Returns the check and the parsed JSON a `capture` keeps.
 */
function runCliStep(prefix, step, captured, invoke, repo, git, env) {
  const resolved = resolveArgs(step.args, captured);
  if (resolved.unresolved !== undefined) {
    const detail = `${resolved.unresolved} not found in an earlier step's JSON output`;
    return { check: { label: `${prefix} wingfoil ${step.args.join(' ')}`, ok: false, detail } };
  }
  const label = `${prefix} wingfoil ${resolved.args.join(' ')}`;
  const run = env === undefined ? invoke(resolved.args, repo) : invoke(resolved.args, repo, env);
  const { parsed, ...check } = stepCheck(label, run, step, captured);
  return { check: requireCleanTree(check, git), parsed };
}

/**
 * Run `steps` (default: the template's scenario) in a fresh throwaway git repository; returns one check
 * per step, each also requiring a clean working tree after it. Stops at the first failing check.
 */
function smokeTemplate(template, invoke, env, steps = smokeSteps(template)) {
  const checks = [];
  const repo = mkdtempSync(join(tmpdir(), 'wingfoil-smoke-'));
  try {
    const git = (args) => spawn('git', args, repo, env);
    const failed = setUpRepo(git, `[${template}]`);
    if (failed !== null) return [failed];
    const captured = new Map();
    for (const step of steps) {
      const { check, parsed } = runCliStep(`[${template}]`, step, captured, invoke, repo, git);
      checks.push(check);
      if (!check.ok) return checks;
      if (step.capture !== undefined) captured.set(step.capture, parsed);
    }
    return checks;
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

/** A copy step: each `[from, to]` copied byte for byte from `fixtures` into `repo`, then committed. */
function runCopyStep(prefix, step, repo, git, fixtures) {
  const targets = step.copy.map(([, to]) => to);
  const label = `${prefix} commit ${targets.join(', ')}`;
  try {
    for (const [from, to] of step.copy) {
      mkdirSync(dirname(join(repo, to)), { recursive: true });
      copyFileSync(join(fixtures, from), join(repo, to));
    }
  } catch (error) {
    return { label, ok: false, detail: `copy failed: ${error.message}` };
  }
  for (const args of [['add', '--', ...targets], ['commit', '--quiet', '-m', step.commit]]) {
    const run = git(args);
    if (run.status !== 0) return { label, ok: false, detail: `git ${args[0]} exited ${run.status}: ${run.stderr.trim()}` };
  }
  return requireCleanTree({ label, ok: true, detail: 'commit ok' }, git);
}

/** The commits whose subject starts with {@link RECORD_SUBJECT}, as `{ sha, subject }`, newest first. */
function recordCommits(git) {
  // `--no-show-signature`: with `log.showSignature` set, signature lines would be read as commits (bug-291).
  const log = git(['log', '--no-show-signature', '--format=%H%x09%s']);
  if (log.status !== 0) return { error: `git log exited ${log.status}: ${log.stderr.trim()}` };
  const commits = log.stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const tab = line.indexOf('\t');
      return { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
    })
    .filter((commit) => commit.subject.startsWith(RECORD_SUBJECT));
  return { commits };
}

/**
 * The `record-commit` probe: exactly one `agent: record` commit, `agent: record <run>`, changing only the
 * run log `docs/runs/<element-id>.jsonl` (`spec-016` §4.4).
 */
function probeRecordCommit(run, git) {
  const found = recordCommits(git);
  if (found.error !== undefined) return { ok: false, detail: found.error };
  if (found.commits.length !== 1) return { ok: false, detail: `expected exactly one "agent: record" commit, found ${found.commits.length}` };
  const [commit] = found.commits;
  if (commit.subject !== `${RECORD_SUBJECT}${run}`) return { ok: false, detail: `expected subject "${RECORD_SUBJECT}${run}", got "${commit.subject}"` };
  const runLog = `${SMOKE_RUNS_DIR}${run.split('/')[0]}.jsonl`;
  // `diff-tree`, not `show` of a commit: plumbing, which prints no signature (bug-291).
  const changed = git(['diff-tree', '--no-commit-id', '--name-only', '-r', commit.sha]);
  const paths = changed.stdout.split('\n').filter((line) => line !== '');
  if (changed.status !== 0 || paths.length !== 1 || paths[0] !== runLog) {
    return { ok: false, detail: `expected the commit to change only ${runLog}, got ${paths.join(', ') || changed.stderr.trim()}` };
  }
  // No sha in a passing detail: a commit name depends on the clock, and the report must not (bug-134).
  return { ok: true, detail: `the only one, changing only ${runLog}` };
}

/** The lines the fake agent recorded, parsed, each with its 1-based line number; `[]` when it wrote none. */
function fakeRecord(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf-8')
    .split('\n')
    .map((line, index) => ({ number: index + 1, line }))
    .filter(({ line }) => line !== '')
    .map(({ number, line }) => ({ number, record: JSON.parse(line) }));
}

/**
 * The `fake-read` probe: the fake recorded exactly one launch (not its `--version`, `--lookup` or
 * `--summary` calls), which connected to the `wingfoil` server and read, with no error, the session Resource
 * the bootstrap names — `wingfoil://session/<role>/task:<element-id>/<state>`, `<state>` being the commit the
 * run started from, the parent of its record commit — and the text it got is that element's context.
 */
function probeFakeRead(run, role, git, recordFile) {
  let numbered;
  try {
    numbered = fakeRecord(recordFile);
  } catch (error) {
    return { ok: false, detail: `the fake agent's record is not JSON lines: ${error.message}` };
  }
  // task-282 (task-243 review, handover 3): a line without an `argv` array fails the probe with a reason
  // instead of throwing out of `runSmoke`.
  const malformed = numbered.find(({ record }) => record === null || typeof record !== 'object' || !Array.isArray(record.argv));
  if (malformed !== undefined) return { ok: false, detail: `line ${malformed.number} of the fake agent's record has no argv` };
  const lines = numbered.map(({ record }) => record);
  const launches = lines.filter((line) => !['--version', '--lookup', '--summary'].some((flag) => line.argv.includes(flag)));
  if (launches.length === 0) return { ok: false, detail: 'the fake agent recorded no launch' };
  if (launches.length !== 1) return { ok: false, detail: `expected one launch of the fake agent, found ${launches.length}` };
  const [launch] = launches;
  if (launch.failure !== undefined) return { ok: false, detail: `the fake agent failed: ${launch.failure}` };
  const mcp = launch.mcp;
  if (mcp === null || mcp === undefined) return { ok: false, detail: 'the fake agent did not connect to an MCP server' };
  if (mcp.server?.name !== 'wingfoil') return { ok: false, detail: `expected the "wingfoil" server, got "${mcp.server?.name}"` };
  if (mcp.error !== undefined) return { ok: false, detail: `the server answered an error: ${mcp.error.message}` };
  const found = recordCommits(git);
  if (found.error !== undefined) return { ok: false, detail: found.error };
  const commit = found.commits.find((c) => c.subject === `${RECORD_SUBJECT}${run}`);
  if (commit === undefined) return { ok: false, detail: `no "${RECORD_SUBJECT}${run}" commit` };
  const parent = git(['rev-parse', `${commit.sha}^`]);
  if (parent.status !== 0) return { ok: false, detail: `git rev-parse exited ${parent.status}: ${parent.stderr.trim()}` };
  const state = parent.stdout.trim();
  const element = `task:${run.split('/')[0]}`;
  const uri = `wingfoil://session/${role}/${element}/${state}`;
  if (mcp.resource?.uri !== uri) return { ok: false, detail: `expected the Resource ${uri}, got ${mcp.resource?.uri}` };
  const header = `<!-- format: 1 | role: ${role} | element: ${element} | state: ${state} -->`;
  if (typeof mcp.text !== 'string' || !mcp.text.includes(header)) return { ok: false, detail: `the Resource text lacks "${header}"` };
  return { ok: true, detail: `read wingfoil://session/${role}/${element}/<the run's state_ref> from the wingfoil server` };
}

/**
 * The agent run (task-243, `spec-016` §2.7): run `steps` (default {@link agentRunSteps}) in its own fresh
 * throwaway git repository; every check is labelled `[<template>/agent] …`, a CLI or copy step requires a
 * clean tree after it, and the run stops at the first failing check. Each CLI step gets its environment
 * as `invoke`'s third argument: `env` without any `WINGFOIL_FAKE_AGENT_*` variable, plus
 * `WINGFOIL_FAKE_AGENT_CONNECT=1` and `WINGFOIL_FAKE_AGENT_RECORD=<a file outside the project>` on a
 * `fakeAgent` step — so the fake's behaviour is the smoke's, never inherited.
 * @returns {Array<{ label: string, ok: boolean, detail: string }>}
 */
function smokeAgentRun(template, invoke, env, steps = agentRunSteps(template), fixtures = AGENT_FIXTURES) {
  const prefix = `[${template}/agent]`;
  const checks = [];
  const repo = mkdtempSync(join(tmpdir(), 'wingfoil-smoke-agent-'));
  const outside = mkdtempSync(join(tmpdir(), 'wingfoil-smoke-fake-'));
  const recordFile = join(outside, 'fake-agent.jsonl');
  const base = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith(FAKE_AGENT_ENV_PREFIX)));
  const fake = { ...base, [`${FAKE_AGENT_ENV_PREFIX}CONNECT`]: '1', [`${FAKE_AGENT_ENV_PREFIX}RECORD`]: recordFile };
  try {
    const git = (args) => spawn('git', args, repo, base);
    const failed = setUpRepo(git, prefix);
    if (failed !== null) return [failed];
    const captured = new Map();
    for (const step of steps) {
      if ('args' in step) {
        const { check, parsed } = runCliStep(prefix, step, captured, invoke, repo, git, step.fakeAgent === true ? fake : base);
        checks.push(check);
        if (!check.ok) return checks;
        if (step.capture !== undefined) captured.set(step.capture, parsed);
      } else if ('copy' in step) {
        const check = runCopyStep(prefix, step, repo, git, fixtures);
        checks.push(check);
        if (!check.ok) return checks;
      } else {
        const resolved = resolveValue(step.run, captured);
        const run = resolved.unresolved === undefined ? resolved.value : step.run;
        const label =
          step.probe === 'record-commit'
            ? `${prefix} one agent: record commit for ${run}`
            : `${prefix} the fake agent read the session Resource for ${run}`;
        const result =
          resolved.unresolved !== undefined
            ? { ok: false, detail: `${resolved.unresolved} not found in an earlier step's JSON output` }
            : step.probe === 'record-commit'
              ? probeRecordCommit(run, git)
              : probeFakeRead(run, step.role ?? 'developer', git, recordFile);
        checks.push({ label, ...result });
        if (!result.ok) return checks;
      }
    }
    return checks;
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
}

/**
 * The `$ wingfoil …` commands of a journey transcript, each with the `[exit N]` lib.sh printed after it
 * (`null` when none followed).
 * @param {string} stdout
 * @returns {Array<{ command: string, exit: number | null }>}
 */
function journeyTranscript(stdout) {
  const entries = [];
  for (const line of stdout.split('\n')) {
    if (line.startsWith('$ wingfoil ')) {
      entries.push({ command: line.slice('$ wingfoil '.length), exit: null });
      continue;
    }
    const exit = /^\[exit (\d+)\]$/.exec(line);
    const last = entries[entries.length - 1];
    if (exit !== null && last !== undefined && last.exit === null) last.exit = Number(exit[1]);
  }
  return entries;
}

/** The first of {@link JOURNEY_COMMANDS} not found, in order, among the transcript's exit-0 commands; else `null`. */
function missingJourneyCommand(entries) {
  let at = 0;
  for (const expected of JOURNEY_COMMANDS) {
    const [head, tail] = expected.split(' … ');
    const found = entries.findIndex(
      (entry, i) => i >= at && entry.exit === 0 && entry.command.startsWith(head) && (tail === undefined || entry.command.includes(tail)),
    );
    if (found === -1) return expected;
    at = found + 1;
  }
  return null;
}

/**
 * How long one Journey 4 run may take before its check fails (task-242): about 9 s on an idle machine, so the
 * bound only stops a run that would otherwise never end, and `bash` is killed with the check failed.
 */
const JOURNEY_TIMEOUT_MS = 600_000;

/**
 * `command` as an absolute path for the journey's shim (task-242 fix): a name with a `/` resolved against the
 * working directory; a bare name looked up on `pathValue` as a shell would (the first executable regular file),
 * skipping `exclude` — the shim's own directory, so a shim for `wingfoil` can never exec itself. `null` when no
 * directory holds it.
 * @param {string} command
 * @param {string} pathValue
 * @param {string} exclude
 * @returns {string | null}
 */
function resolveCommand(command, pathValue, exclude) {
  if (command.includes('/')) return isAbsolute(command) ? command : resolve(command);
  for (const dir of pathValue.split(delimiter)) {
    if (dir === '' || resolve(dir) === resolve(exclude)) continue;
    const candidate = join(resolve(dir), command);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // not there, or not executable: the next directory
    }
  }
  return null;
}

/** `text` quoted for a POSIX shell: single quotes, each embedded one closed, escaped and reopened. */
function shellQuote(text) {
  return `'${String(text).replace(/'/g, "'\\''")}'`;
}

/**
 * The Journey 4 run (task-242, `bug-328`): `bash <script>` with a `wingfoil` shim that execs `argv` (the CLI
 * under test, program first, resolved to an absolute path first: {@link resolveCommand}) on `PATH`, and `WINGFOIL=wingfoil` and `WINGFOIL_EXAMPLE_TEMPLATE=<template>` set
 * over `env`, so neither is ever inherited; the shim on `PATH` keeps a path with spaces out of lib.sh's
 * word-split `$WINGFOIL`. The script makes and deletes its own project, and is killed after `timeoutMs`
 * ({@link JOURNEY_TIMEOUT_MS}). One check, never a throw.
 * @param {string} template
 * @param {readonly string[]} argv
 * @param {NodeJS.ProcessEnv} env
 * @param {string} [script]
 * @param {number} [timeoutMs]
 * @returns {{ label: string, ok: boolean, detail: string }}
 */
function smokeJourney(template, argv, env, script = JOURNEY_SCRIPT, timeoutMs = JOURNEY_TIMEOUT_MS) {
  const label = `[${template}/journey] ${JOURNEY_LABEL}`;
  let shimDir;
  try {
    shimDir = mkdtempSync(join(tmpdir(), 'wingfoil-smoke-journey-'));
    const program = argv[0] === undefined ? null : resolveCommand(argv[0], env.PATH ?? '', shimDir);
    if (program === null) return { label, ok: false, detail: `could not find ${argv[0] ?? '(no command)'} on PATH` };
    const shim = join(shimDir, 'wingfoil');
    writeFileSync(shim, `#!/bin/sh\nexec ${[program, ...argv.slice(1)].map(shellQuote).join(' ')} "$@"\n`);
    chmodSync(shim, 0o755);
    const runEnv = {
      ...env,
      PATH: `${shimDir}${delimiter}${env.PATH ?? ''}`,
      WINGFOIL: 'wingfoil',
      WINGFOIL_EXAMPLE_TEMPLATE: template,
    };
    const run = spawnSync('bash', [script], { cwd: shimDir, env: runEnv, encoding: 'utf-8', timeout: timeoutMs, killSignal: 'SIGKILL' });
    if (run.error?.code === 'ETIMEDOUT') return { label, ok: false, detail: `timed out after ${timeoutMs / 1000} s` };
    if (run.error) return { label, ok: false, detail: `could not run bash: ${run.error.message}` };
    const stdout = run.stdout ?? '';
    if (run.status !== 0) {
      const errLines = (run.stderr ?? '').split('\n').map((line) => line.trim()).filter((line) => line !== '');
      const failLines = errLines.filter((line) => line.startsWith('FAIL: '));
      const reason = failLines[failLines.length - 1] ?? errLines[errLines.length - 1] ?? 'no output on stderr';
      return { label, ok: false, detail: `exit ${run.status ?? run.signal}: ${reason}` };
    }
    const lines = stdout.split('\n').map((line) => line.trim()).filter((line) => line !== '');
    const okLine = lines[lines.length - 1];
    if (okLine === undefined || !okLine.startsWith('OK: ')) return { label, ok: false, detail: 'exit 0, but no "OK: " line ends its output' };
    const entries = journeyTranscript(stdout);
    const missing = missingJourneyCommand(entries);
    if (missing !== null) return { label, ok: false, detail: `the transcript lacks: ${missing}` };
    return { label, ok: true, detail: `exit 0, ${entries.length} wingfoil commands, ${okLine}` };
  } catch (error) {
    return { label, ok: false, detail: `could not run the journey: ${error.message}` };
  } finally {
    if (shimDir !== undefined) rmSync(shimDir, { recursive: true, force: true });
  }
}

/**
 * Throw unless `commit` is a commit name an expected stamp may carry ({@link COMMIT_NAME_RE}).
 * @param {string} commit
 */
function assertCommitName(commit) {
  if (!COMMIT_NAME_RE.test(commit)) {
    throw new Error(`expected commit "${commit}" is not a commit name (a full sha: 40 or 64 lowercase hex digits)`);
  }
}

/**
 * The `--version` check: the stamp `<semver> (<sha>)` (task-192, `dl-111` Action 3). With an expected
 * commit the whole stamp must match exactly (task-254, `bug-235`); without one only its semver is
 * pinned, and a bare `<semver>` — what builds before 0.3 print — is accepted too.
 */
function versionCheck(run, expectedVersion, expectedCommit) {
  const expected = expectedCommit === undefined ? expectedVersion : `${expectedVersion} (${expectedCommit})`;
  const actual = run.stdout.trim();
  const matches =
    expectedCommit === undefined
      ? actual === expectedVersion || versionOfStamp(actual) === expectedVersion
      : actual === expected;
  const ok = run.status === 0 && matches;
  return {
    label: `wingfoil --version = ${expected}`,
    ok,
    detail: ok ? 'match' : `expected "${expected}", got "${actual}" (exit ${run.status})`,
  };
}

/** `1 workflow`, `2 workflows`: the singular for exactly one. */
function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** `first line of stderr` as the `stepCheck` details write it. */
function refusal(run) {
  return `expected exit 0, got exit ${run.status ?? 'spawn-error'}: ${run.stderr.trim().split('\n')[0] ?? ''}`;
}

/**
 * Judge one workflow read (task-327, `bug-404`): its exit, and — for an exit 0 — whether stdout is a JSON
 * object and how many of its `diagnostics` there are, how many with severity `error`, and grouped by code and
 * severity (sorted by code, then severity). `json` is the parsed answer, `null` when there is none.
 */
function judgeRead(run) {
  const nothing = { exit: run.status, json: null, notObject: false, diagnostics: null, errors: null, codes: [] };
  if (run.status !== 0) return nothing;
  let json;
  try {
    json = JSON.parse(run.stdout);
  } catch {
    return nothing;
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return { ...nothing, notObject: true };
  const diagnostics = Array.isArray(json.diagnostics) ? json.diagnostics : [];
  const groups = new Map();
  for (const d of diagnostics) {
    const key = JSON.stringify([String(d?.code), String(d?.severity)]);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const codes = [...groups]
    .map(([key, count]) => ({ code: JSON.parse(key)[0], severity: JSON.parse(key)[1], count }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.severity < b.severity ? -1 : a.severity > b.severity ? 1 : 0));
  return { exit: 0, json, diagnostics: diagnostics.length, errors: diagnostics.filter((d) => d?.severity === 'error').length, codes };
}

/** `{ notObject: true }` for an exit-0 answer that is JSON but no object, else nothing (the report words it). */
const notObjectOf = (judged) => (judged.notObject ? { notObject: true } : {});

/** The `<E> errors: <code> <count>, …` detail of a read that parsed but carries error diagnostics. */
function errorsDetail(judged) {
  const errorCodes = judged.codes.filter((c) => c.severity === 'error').map((c) => `${c.code} ${c.count}`);
  return `${plural(judged.errors, 'error')}: ${errorCodes.join(', ')}`;
}

/** The failing detail of a judged read (`null` when it passed): refusal, not JSON, or error diagnostics. */
function failureOf(run, judged) {
  if (run.status !== 0) return refusal(run);
  if (judged.notObject) return 'stdout is not a JSON object';
  if (judged.json === null) return 'stdout is not valid JSON';
  return judged.errors > 0 ? errorsDetail(judged) : null;
}

/** An array length, or `0` when the answer has no such array (a JSON answer without it counts 0). */
const lengthOf = (json, key) => (Array.isArray(json?.[key]) ? json[key].length : 0);

/**
 * task-327 (`bug-404`): the three workflow reads on a repository, run with the build under test — `workflow
 * list --all`, `workflow show <name>` for every workflow the list names (in its order, all run, judged as one
 * check) and `workflow status`, each `--format json`. One check each, labelled `[repository] wingfoil …`; a read
 * runs only when the one before it passed, so the first failure ends the list. Returns the checks and the counts
 * the report states (a read not run is absent from `reads`). Never throws: an `invoke` that throws is a spawn error.
 *
 * @param {(args: readonly string[], cwd: string) => { status: number | null, stdout: string, stderr: string }} invoke
 * @param {string} root the repository the reads run in
 * @returns {{ checks: Array<{ label: string, ok: boolean, detail: string }>, reads: object }}
 */
function workflowReads(invoke, root) {
  const run = (args) => {
    try {
      return invoke([...args, '--format', 'json'], root);
    } catch (error) {
      return { status: null, stdout: '', stderr: String(error?.message ?? error) };
    }
  };
  const checks = [];
  const reads = {};

  const listRun = run(['workflow', 'list', '--all']);
  const list = judgeRead(listRun);
  const workflows = list.json === null ? null : (Array.isArray(list.json.workflows) ? list.json.workflows : []);
  reads.list = { exit: list.exit, workflows: workflows === null ? null : workflows.length, diagnostics: list.diagnostics, errors: list.errors, codes: list.codes, ...notObjectOf(list) };
  const listFailure = failureOf(listRun, list);
  checks.push({
    label: '[repository] wingfoil workflow list --all --format json',
    ok: listFailure === null,
    detail: listFailure ?? `exit 0, ${plural(workflows.length, 'workflow')}, ${plural(list.diagnostics, 'diagnostic')}, ${plural(list.errors, 'error')}`,
  });
  if (listFailure !== null) return { checks, reads };
  if (workflows.length === 0) {
    // A candidate repository always declares workflows: an empty list would pass show and status vacuously.
    checks[0] = { ...checks[0], ok: false, detail: 'exit 0, 0 workflows: a candidate repository always has workflows' };
    return { checks, reads };
  }

  const names = workflows.map((w) => String(w?.name));
  const shows = names.map((name) => {
    const showRun = run(['workflow', 'show', name]);
    return { name, run: showRun, judged: judgeRead(showRun) };
  });
  reads.show = shows.map((s) => ({ name: s.name, exit: s.judged.exit, diagnostics: s.judged.diagnostics, errors: s.judged.errors, ...notObjectOf(s.judged) }));
  const showLabel = `[repository] wingfoil workflow show <name> --format json, each of the ${names.length}`;
  const firstBad = shows.map((s) => ({ s, failure: failureOf(s.run, s.judged) })).find((x) => x.failure !== null);
  checks.push(
    firstBad === undefined
      ? { label: showLabel, ok: true, detail: `exit 0 (${names.length}/${names.length}), 0 errors` }
      : { label: showLabel, ok: false, detail: `${firstBad.s.name}: ${firstBad.failure}` },
  );
  if (firstBad !== undefined) return { checks, reads };

  const statusRun = run(['workflow', 'status']);
  const status = judgeRead(statusRun);
  const count = (key) => (status.json === null ? null : lengthOf(status.json, key));
  reads.status = {
    exit: status.exit,
    diagnostics: status.diagnostics,
    errors: status.errors,
    open: count('open'),
    pendingApprovals: count('pendingApprovals'),
    ungated: count('ungated'),
    ungatedRoutedTo: count('ungatedRoutedTo'),
    ...notObjectOf(status),
  };
  const statusFailure = failureOf(statusRun, status);
  checks.push({
    label: '[repository] wingfoil workflow status --format json',
    ok: statusFailure === null,
    detail:
      statusFailure ??
      `exit 0, open ${reads.status.open}, pendingApprovals ${reads.status.pendingApprovals}, ungated ${reads.status.ungated}, ${plural(status.errors, 'error')}`,
  });
  return { checks, reads };
}

/**
 * Run the whole smoke: per template, its scenario ({@link smokeTemplate}), its agent run
 * ({@link smokeAgentRun}, task-243), then its Journey 4 run ({@link smokeJourney}, task-242). Stops at the
 * first failing check. With `repository` (task-327, `bug-404`) the workflow reads of {@link workflowReads} run
 * in it right after `--help` and `--version`, before the first template, and the result carries `workflowReads`.
 * @param {{ command: string, commandArgs?: readonly string[], env?: NodeJS.ProcessEnv,
 *           expectedVersion?: string, expectedCommit?: string, repository?: string,
 *           log?: (line: string) => void }} options
 * @returns {{ ok: boolean, checks: ReadonlyArray<{ label: string, ok: boolean, detail: string }>, workflowReads?: object }}
 */
function runSmoke(options) {
  if (options.expectedCommit !== undefined) {
    if (options.expectedVersion === undefined) throw new Error('expectedCommit requires expectedVersion');
    assertCommitName(options.expectedCommit);
  }
  // The smoke's throwaway repository plays the approver on purpose, so its base environment carries no `spec-018`
  // §1 agent marker: run by an agent (`wave-checks`, the `e2e-smoke` phase), its approvals would be refused for the
  // runner's reason (task-333 design D14).
  const env = withoutAgentMarkers(options.env ?? process.env);
  const prefix = options.commandArgs ?? [];
  const log = options.log ?? (() => undefined);
  // A step may carry its own environment (the agent run's fake switches, task-243); every other step gets `env`.
  const invoke = (args, cwd, stepEnv = env) => spawn(options.command, [...prefix, ...args], cwd, stepEnv);
  const checks = [];
  const record = (check) => {
    checks.push(check);
    log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.label} — ${check.detail}`);
    return check.ok;
  };
  let reads;
  const done = () => ({ ok: checks.every((c) => c.ok), checks, ...(reads === undefined ? {} : { workflowReads: reads }) });

  const help = invoke(['--help'], tmpdir());
  const helpCheck =
    help.status !== 0
      ? { label: 'wingfoil --help', ok: false, detail: `exit ${help.status ?? 'spawn-error'}: ${help.stderr.trim().split('\n')[0] ?? ''}` }
      : help.stdout.includes('Usage: wingfoil')
        ? { label: 'wingfoil --help', ok: true, detail: 'exit 0' }
        : { label: 'wingfoil --help', ok: false, detail: 'stdout does not contain "Usage: wingfoil"' };
  if (!record(helpCheck)) return done();

  if (options.expectedVersion !== undefined) {
    const check = versionCheck(invoke(['--version'], tmpdir()), options.expectedVersion, options.expectedCommit);
    if (!record(check)) return done();
  }

  if (options.repository !== undefined) {
    const read = workflowReads(invoke, options.repository);
    reads = read.reads;
    for (const check of read.checks) {
      if (!record(check)) return done();
    }
  }

  for (const template of SMOKE_TEMPLATES) {
    for (const check of smokeTemplate(template, invoke, env)) {
      if (!record(check)) return done();
    }
    for (const check of smokeAgentRun(template, invoke, env)) {
      if (!record(check)) return done();
    }
    if (!record(smokeJourney(template, [options.command, ...prefix], env))) return done();
  }
  return done();
}

/** A table cell: no newline, and `|` escaped so it cannot end the cell. */
function cell(text) {
  return String(text).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

/**
 * The Markdown report `--report` writes (`bug-134`): what was driven, the verdict, and every check in run
 * order. Nothing in it comes from a clock, so the same run gives the same bytes.
 * With `report.workflowReads` (task-327) a section after the checks table states the reads (see
 * {@link workflowReadsSection}); without it the report is unchanged.
 * @param {{ ok: boolean, checks: ReadonlyArray<{ label: string, ok: boolean, detail: string }>, workflowReads?: object }} report
 * @param {{ command: readonly string[], expectedVersion?: string, expectedCommit?: string }} meta
 * @returns {string}
 */
function formatReport(report, meta) {
  const passed = report.checks.filter((c) => c.ok).length;
  const failed = report.checks.find((c) => !c.ok);
  const verdict = report.ok
    ? `**PASS** (${passed}/${report.checks.length} checks ok)`
    : `**FAIL** (${passed}/${report.checks.length} checks ok; stopped at: ${cell(failed?.label ?? '')})`;
  return [
    '# e2e-smoke report',
    '',
    'Written by `scripts/e2e-smoke.cjs --report` — the executable form of `.wingfoil/workflows/custom/e2e-smoke.yaml`',
    '(`dl-023`, `dl-099` §3). The gate hard-rejects: a FAIL blocks `release-submit`.',
    '',
    `- Command: \`${meta.command.join(' ')}\``,
    `- Expected version: ${meta.expectedVersion === undefined ? 'not checked' : `\`${meta.expectedVersion}\``}`,
    `- Expected commit: ${meta.expectedCommit === undefined ? 'not checked' : `\`${meta.expectedCommit}\``}`,
    `- Templates: ${SMOKE_TEMPLATES.join(', ')}`,
    '- Agent run: `agent execute` through the fake adapter `custom/fake` in a fresh project per template (spec-016 §2.7)',
    '- Journey 4: `docs/examples/06-workflow-approval/run.sh` in a fresh project per template (task-242)',
    '',
    `Result: ${verdict}`,
    '',
    '| # | Result | Check | Detail |',
    '|---|--------|-------|--------|',
    ...report.checks.map((c, i) => `| ${i + 1} | ${c.ok ? 'ok' : 'FAIL'} | ${cell(c.label)} | ${cell(c.detail)} |`),
    '',
    ...(report.workflowReads === undefined ? [] : [...workflowReadsSection(report.workflowReads), '']),
  ].join('\n');
}

const NOT_RUN = ['—', 'not run: the smoke stopped at an earlier check'];

/** `` `CODE` n (severity), … `` for a list row. */
function codesText(codes) {
  return codes.map((c) => `\`${c.code}\` ${c.count} (${c.severity})`).join(', ');
}

/**
 * The lines of the "Repository checks on the candidate (workflow reads)" section (task-327, `bug-404`): a
 * heading, one sentence, and a table with one row per read — the exit and what it counted. A read not run is
 * a row saying so. Nothing in it comes from a clock, a path or a commit, so the same run gives the same bytes.
 * @param {{ list?: object, show?: object[], status?: object }} reads
 * @returns {string[]}
 */
function workflowReadsSection(reads) {
  const exitCell = (exit) => (exit === null ? 'spawn-error' : String(exit));
  const row = (command, exit, result, suffix = '') => `| \`${command}\`${suffix} | ${cell(exit)} | ${cell(result)} |`;
  const notRun = (command) => row(command, ...NOT_RUN);
  const refused = (read) => (read.exit !== 0 ? 'refused: the command did not exit 0' : read.notObject ? 'stdout is not a JSON object' : 'stdout is not valid JSON');

  const listCommand = 'wingfoil workflow list --all --format json';
  const showCommand = 'wingfoil workflow show <name> --format json';
  const statusCommand = 'wingfoil workflow status --format json';

  const rows = [];
  const list = reads.list;
  if (list === undefined) rows.push(notRun(listCommand));
  else if (list.workflows === null) rows.push(row(listCommand, exitCell(list.exit), refused(list)));
  else {
    const head = `${plural(list.workflows, 'workflow')}; ${plural(list.diagnostics, 'diagnostic')}, **${plural(list.errors, 'error')}**`;
    const empty = `${plural(list.workflows, 'workflow')}: a candidate repository always has workflows`;
    rows.push(row(listCommand, exitCell(list.exit), list.workflows === 0 ? empty : list.diagnostics === 0 ? head : `${head}: ${codesText(list.codes)}`));
  }

  const shows = reads.show;
  if (shows === undefined) rows.push(notRun(showCommand));
  else {
    const total = shows.length;
    const ran = shows.filter((s) => s.exit === 0).length;
    const parsed = shows.filter((s) => s.diagnostics !== null);
    const refusedNames = shows.filter((s) => s.exit !== 0).map((s) => s.name);
    const unparsedNames = shows.filter((s) => s.exit === 0 && s.diagnostics === null && !s.notObject).map((s) => s.name);
    const notObjectNames = shows.filter((s) => s.notObject).map((s) => s.name);
    const parts = [];
    if (parsed.length > 0) {
      const withErrors = parsed.filter((s) => s.errors > 0);
      const errorTotal = withErrors.reduce((sum, s) => sum + s.errors, 0);
      parts.push(
        errorTotal === 0
          ? '**0 errors** each'
          : `**${plural(errorTotal, 'error')}**: ${withErrors.map((s) => `${s.name} ${s.errors}`).join(', ')}`,
      );
      const counts = parsed.map((s) => s.diagnostics);
      const min = Math.min(...counts);
      const max = Math.max(...counts);
      parts.push(min === max ? `${plural(min, 'diagnostic')} each` : `${min}–${max} diagnostics`);
    }
    if (unparsedNames.length > 0) parts.push(`stdout not valid JSON: ${unparsedNames.join(', ')}`);
    if (notObjectNames.length > 0) parts.push(`stdout not a JSON object: ${notObjectNames.join(', ')}`);
    if (refusedNames.length > 0) parts.push(`refused: ${refusedNames.join(', ')}`);
    if (parts.length === 0) parts.push('no workflow was read');
    rows.push(row(showCommand, ran === total ? `0 (${total}/${total})` : `${ran}/${total} exit 0`, parts.join('; '), `, each of the ${total}`));
  }

  const status = reads.status;
  if (status === undefined) rows.push(notRun(statusCommand));
  else if (status.open === null) rows.push(row(statusCommand, exitCell(status.exit), refused(status)));
  else {
    rows.push(
      row(
        statusCommand,
        exitCell(status.exit),
        `\`open\` ${status.open}, \`pendingApprovals\` ${status.pendingApprovals}, \`ungated\` ${status.ungated}, \`ungatedRoutedTo\` ${status.ungatedRoutedTo}, \`diagnostics\` ${status.diagnostics}, **${plural(status.errors, 'error')}**`,
      ),
    );
  }

  return [
    '## Repository checks on the candidate (workflow reads)',
    '',
    'Written by `scripts/e2e-smoke.cjs` (`bug-404`): the build under test runs each read in the repository the smoke was given (`--repository`; the checkout under `--candidate`).',
    '',
    '| Command | Exit | Result |',
    '|---|---|---|',
    ...rows,
  ];
}

/**
 * The `<semver>` of a `--version` stamp `<semver> (<sha>)`, or `null` when `stamp` has another shape.
 *
 * @param {string} stamp
 * @returns {string | null}
 */
function versionOfStamp(stamp) {
  const match = /^(\S+) \((?:[0-9a-f]{7,64}(?:-dirty)?|unknown)\)$/.exec(stamp);
  return match ? match[1] : null;
}

/**
 * The repository the workflow reads run in (task-327): `--repository` when given, else the checkout `root` under
 * `--candidate`, else `undefined` (no reads).
 * @param {{ repository?: string }} parsed
 * @param {boolean | undefined} candidate
 * @param {string} root
 * @returns {string | undefined}
 */
function readsRepository(parsed, candidate, root) {
  return parsed.repository ?? (candidate ? root : undefined);
}

/** Parse `[--candidate | --expect-version X [--expect-commit SHA]] [--repository PATH] [--report PATH] [-- command args...]`. */
function parseSmokeArgs(argv) {
  const separator = argv.indexOf('--');
  const own = separator === -1 ? argv : argv.slice(0, separator);
  const command = separator === -1 ? ['wingfoil'] : argv.slice(separator + 1);
  const options = { command: command[0] ?? 'wingfoil', commandArgs: command.slice(1) };
  for (let i = 0; i < own.length; i += 1) {
    if (own[i] === '--expect-version' && own[i + 1]) {
      options.expectedVersion = own[i + 1];
      i += 1;
    } else if (own[i] === '--expect-commit' && own[i + 1]) {
      assertCommitName(own[i + 1]);
      options.expectedCommit = own[i + 1];
      i += 1;
    } else if (own[i] === '--candidate') {
      options.candidate = true;
    } else if (own[i] === '--repository' && own[i + 1]) {
      options.repository = resolve(own[i + 1]);
      i += 1;
    } else if (own[i] === '--report' && own[i + 1]) {
      options.reportPath = own[i + 1];
      i += 1;
    } else {
      throw new Error(`unknown or incomplete argument: ${own[i]}`);
    }
  }
  if (options.expectedCommit !== undefined && options.expectedVersion === undefined) {
    throw new Error('--expect-commit requires --expect-version');
  }
  if (options.candidate && (options.expectedVersion !== undefined || separator !== -1)) {
    throw new Error('--candidate takes the stamp and the command from the candidate: no --expect-version, --expect-commit or -- <command>');
  }
  return options;
}

/**
 * `--candidate` (task-219, `dl-099` §1; the `task-207` review handover): smoke the release candidate — the
 * checked-out commit — as a user installs it, with its build stamp bound. When no pack input has a change
 * (`status`, {@link candidateStatus}: a change there would make the tarball differ from the commit; task-282,
 * `bug-310`), remove the checkout's `dist/` (`removeBuild`, so the pack rebuilds it from the commit alone),
 * pack the commit (`npm pack`: its `prepack` builds `dist/` and the stamp) into a throwaway directory,
 * install that tarball into a throwaway prefix there, and return the smoke's options: the installed bin — an
 * absolute path, as the throwaway step directories need — and the stamp it must print, `package.json`'s
 * version and `HEAD`. `cleanup` removes the directory; a failed removal, pack or install removes it before
 * rethrowing.
 *
 * @param {{ status: () => string, head: () => string, version: () => string, makeDir: () => string,
 *           removeBuild: () => void, pack: (destination: string) => string,
 *           install: (tarball: string, prefix: string) => void, removeDir: (dir: string) => void }} effects
 * @returns {{ command: string, commandArgs: string[], expectedVersion: string, expectedCommit: string, cleanup: () => void }}
 */
function prepareCandidate(effects) {
  const dirty = effects.status().trim();
  if (dirty !== '') {
    throw new Error(`--candidate: a pack input has uncommitted changes, so the packed build would not be the candidate commit: ${dirty.split('\n').join(', ')}`);
  }
  const expectedCommit = effects.head();
  assertCommitName(expectedCommit);
  const expectedVersion = effects.version();
  const dir = effects.makeDir();
  const cleanup = () => effects.removeDir(dir);
  try {
    const prefix = join(dir, 'prefix');
    effects.removeBuild();
    effects.install(effects.pack(join(dir, 'pack')), prefix);
    return { command: join(prefix, 'bin', 'wingfoil'), commandArgs: [], expectedVersion, expectedCommit, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * The porcelain status of the pack inputs ({@link PACK_INPUTS}) in `root` — `''` when none has a change,
 * tracked or untracked (task-282, `bug-310`, task-219 D4 (c)). Throws when git cannot answer.
 *
 * @param {string} root
 * @returns {string}
 */
function candidateStatus(root) {
  const status = inputStatus(root, PACK_INPUTS);
  if (status === null) throw new Error('--candidate: git could not report the status of the pack inputs');
  return status;
}

/**
 * Remove `<root>/dist` (task-282, `bug-310`): `tsc` never deletes the module of a removed source, so a pack
 * that starts from an existing `dist/` would ship it. A no-op when there is none.
 *
 * @param {string} root
 */
function removeBuildOutput(root) {
  rmSync(join(root, 'dist'), { recursive: true, force: true });
}

/* istanbul ignore next -- the real git/npm effects of `--candidate`; prepareCandidate is tested with fakes. */
/**
 * The real effects of {@link prepareCandidate}, in `repoRoot`: git for the tree and `HEAD`, `npm pack` and
 * `npm install --global --prefix` (the same two steps as `ci.yml`'s `e2e-smoke` job).
 * @param {string} repoRoot
 */
function realCandidateEffects(repoRoot) {
  const must = (command, args, cwd) => {
    const run = spawnSync(command, args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (run.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${run.status ?? run.error?.message}`);
    return run.stdout;
  };
  return {
    status: () => candidateStatus(repoRoot),
    head: () => must('git', ['rev-parse', 'HEAD'], repoRoot).trim(),
    version: () => JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf-8')).version,
    makeDir: () => mkdtempSync(join(tmpdir(), 'wingfoil-candidate-')),
    removeBuild: () => removeBuildOutput(repoRoot),
    pack: (destination) => {
      mkdirSync(destination, { recursive: true });
      const name = must('npm', ['pack', '--silent', '--pack-destination', destination], repoRoot).trim().split('\n').pop();
      return join(destination, name);
    },
    install: (tarball, prefix) => {
      must('npm', ['install', '--global', '--prefix', prefix, tarball], repoRoot);
    },
    removeDir: (dir) => rmSync(dir, { recursive: true, force: true }),
  };
}

if (require.main === module) {
  let parsedArgs;
  try {
    parsedArgs = parseSmokeArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = 2;
  }
  if (parsedArgs !== undefined) {
    const { reportPath, candidate, ...parsed } = parsedArgs;
    let prepared;
    try {
      prepared = candidate ? prepareCandidate(realCandidateEffects(dirname(__dirname))) : undefined;
    } catch (error) {
      // A candidate that cannot be packed or installed is a failed check (exit 1), not a bad argument.
      process.stderr.write(`error: ${error.message}\n`);
      process.exitCode = 1;
    }
    if (!candidate || prepared !== undefined) {
      const { cleanup, ...options } = prepared ?? { ...parsed, cleanup: () => undefined };
      try {
        // task-327 (`bug-404`): `--candidate` reads the checkout it packed, unless `--repository` names another.
        const repository = readsRepository(parsed, candidate, dirname(__dirname));
        const report = runSmoke({ ...options, ...(repository === undefined ? {} : { repository }), log: (line) => process.stdout.write(`${line}\n`) });
        if (reportPath !== undefined) {
          // `--candidate`'s bin lives in a throwaway directory: the report names the candidate, not that path,
          // so the same run still gives the same bytes.
          const command = candidate ? ['wingfoil (the packed candidate, installed into a throwaway prefix)'] : [options.command, ...options.commandArgs];
          mkdirSync(dirname(reportPath), { recursive: true });
          writeFileSync(reportPath, formatReport(report, { ...options, command }));
        }
        process.exitCode = report.ok ? 0 : 1;
      } catch (error) {
        // The header's contract: 1 = a check failed, 2 = anything else (a bad argument, a report that cannot
        // be written) — reported as one `error:` line, never a stack trace (task-219 review fix 5).
        process.stderr.write(`error: ${error.message}\n`);
        process.exitCode = 2;
      } finally {
        cleanup();
      }
    }
  }
}

module.exports = {
  AGENT_ENV_MARKERS,
  AGENT_FIXTURES,
  JOURNEY_COMMANDS,
  JOURNEY_SCRIPT,
  SMOKE_TEMPLATES,
  agentRunSteps,
  assertCommitName,
  candidateStatus,
  formatReport,
  parseSmokeArgs,
  prepareCandidate,
  probeFakeRead,
  readsRepository,
  removeBuildOutput,
  runSmoke,
  smokeAgentRun,
  smokeJourney,
  smokeSteps,
  smokeTemplate,
  workflowReads,
};
