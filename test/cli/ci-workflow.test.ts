/**
 * task-140-run-packaging-gate-push-pull-request-separate (`dl-076` option (D), REQ-SYS-09) — the packaging
 * gate runs on every push and pull request, in a workflow of its own.
 *
 * `dl-076` E4: until this task the only executable `npm ci` in the repository was `publish.yml`'s `gate`
 * job, reachable only by a `vX.Y.Z` tag push, so the pipeline's environment was entered once per release.
 * `.github/workflows/ci.yml` enters it on every push: the same `npm ci` + `prepublishOnly` (build + test +
 * lint), on the same runner image, at the same Node. `publish.yml`'s own trigger is untouched (Q4: no
 * `adr-009` amendment) — `publish-pipeline.test.ts` keeps pinning it to the tag alone.
 *
 * Asserted offline, as `publish-pipeline.test.ts` does for `publish.yml`: both files are parsed from the
 * working tree. Nothing here runs the workflow — its first real run is the task's AC 3, a push.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load as yamlLoad } from 'js-yaml';

const REPO_ROOT = join(__dirname, '..', '..');
const CI_PATH = join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
const PUBLISH_PATH = join(REPO_ROOT, '.github', 'workflows', 'publish.yml');

interface WorkflowStep {
  readonly name?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly id?: string;
  readonly if?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly 'continue-on-error'?: unknown;
}

interface WorkflowJob {
  readonly 'runs-on'?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly 'continue-on-error'?: unknown;
  readonly steps: readonly WorkflowStep[];
}

interface Workflow {
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly concurrency?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, string>>;
  readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

function read(path: string): { readonly raw: string; readonly parsed: Workflow } {
  const raw = readFileSync(path, 'utf-8');
  return { raw, parsed: yamlLoad(raw) as Workflow };
}

/** The comment header of a workflow file: everything before its `name:` line. */
function headerOf(raw: string, name: string): string {
  const at = raw.indexOf(`\nname: ${name}`);
  expect(at).toBeGreaterThan(0);
  return raw.slice(0, at);
}

/**
 * The header paragraph whose first line starts with `start`, up to (excluding) the next bare `#` line.
 * Fails the test when no line starts with `start`.
 */
function headerParagraph(header: string, start: string): string {
  const lines = header.split('\n');
  const first = lines.findIndex((line) => line.startsWith(start));
  expect({ start, found: first >= 0 }).toEqual({ start, found: true });
  const rest = lines.slice(first);
  const end = rest.findIndex((line) => line.trim() === '#');
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

/** The `uses:` lines of a workflow, trimmed — the unit the SHA pins are compared on. */
function usesLines(raw: string): string[] {
  return raw
    .split('\n')
    .filter((line) => /^\s*-?\s*uses:/.test(line))
    .map((line) => line.trim());
}

describe('ci workflow (task-140) — dl-076 (D): the packaging gate on every push and pull request', () => {
  it('exists at .github/workflows/ci.yml, beside publish.yml', () => {
    expect(existsSync(CI_PATH)).toBe(true);
    expect(existsSync(PUBLISH_PATH)).toBe(true);
  });

  it('triggers on a push to any branch and on a pull request to main or to a release/** line — and on nothing else (task-267 AC 1, dl-159 A1.3)', () => {
    const { parsed } = read(CI_PATH);
    expect(Object.keys(parsed.on).sort()).toEqual(['pull_request', 'push']);
    // `branches` alone, no `tags`: a tag push is publish.yml's, and does not run this gate a second time.
    expect(parsed.on.push).toEqual({ branches: ['**'] });
    // dl-159: a maintenance line `release/X.Y` receives pull requests too, and its patches are cut from it.
    expect(parsed.on.pull_request).toEqual({ branches: ['main', 'release/**'] });
  });

  it('is read-only: `permissions: contents: read`, and no job widens it', () => {
    const { parsed } = read(CI_PATH);
    expect(parsed.permissions).toEqual({ contents: 'read' });
    for (const job of Object.values(parsed.jobs)) expect(job.permissions).toBeUndefined();
  });

  it('runs two jobs, the packaging gate and the e2e smoke (task-207), on ubuntu-24.04, the runner publish.yml’s gate uses', () => {
    const ci = read(CI_PATH).parsed;
    const publish = read(PUBLISH_PATH).parsed;
    expect(Object.keys(ci.jobs)).toEqual(['packaging-gate', 'e2e-smoke']);
    for (const job of Object.values(ci.jobs)) {
      expect(job['runs-on']).toBe('ubuntu-24.04');
      expect(job['runs-on']).toBe(publish.jobs.gate?.['runs-on']);
    }
  });

  it('pins the same Node as publish.yml — equal `env.NODE_VERSION`, fed to setup-node, no cache', () => {
    const ci = read(CI_PATH).parsed;
    const publish = read(PUBLISH_PATH).parsed;
    expect(ci.env?.NODE_VERSION).toBeDefined();
    expect(ci.env?.NODE_VERSION).toBe(publish.env?.NODE_VERSION);
    const setup = ci.jobs['packaging-gate']?.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
    expect(setup?.with?.['node-version']).toBe('${{ env.NODE_VERSION }}');
    expect(setup?.with?.['package-manager-cache']).toBe(false);
  });

  it('runs exactly `npm ci`, `npm run prepublishOnly`, `npm run typecheck`, `npm run check:mcp`, then `npm run check:audit` — publish.yml’s gate commands plus three', () => {
    // task-250 (bug-223) added `check:audit` after the two: it needs the registry's advisory database,
    // so it is a ci.yml step and not part of `prepublishOnly`, which publish.yml's tag gate also runs.
    // It is last so a new advisory never hides the build/test/lint verdict of the push.
    // task-173 (dl-044) added `typecheck` before it: `typecheck.clean` as a step of its own, so a red
    // typecheck is named in the run's step list rather than found inside the test log.
    const job = read(CI_PATH).parsed.jobs['packaging-gate'];
    const runSteps = (job?.steps ?? []).filter((s) => s.run !== undefined).map((s) => s.run?.trim());
    // task-368 (bug-351 step 3, design D8): `check:mcp` after `typecheck`, before `check:audit` — the registered
    // server and the build `prepublishOnly` made from this checkout, beside the other packaging checks.
    expect(runSteps).toEqual(['npm ci', 'npm run prepublishOnly', 'npm run typecheck', 'npm run check:mcp', 'npm run check:audit']);
    // task-244 (ruling D1 (a)): publish.yml's gate runs prepublishOnly's three commands as three steps, the
    // test one as `test:report` (the same suite, with coverage and Jest JSON for the release's reports).
    const publishGate = (read(PUBLISH_PATH).parsed.jobs.gate?.steps ?? []).map((s) => s.run?.trim());
    expect(publishGate).toEqual(expect.arrayContaining(['npm ci', 'npm run build', 'npm run test:report', 'npm run lint']));
  });

  it('runs `check:audit` under `!cancelled()`, and `typecheck` only after a successful install (task-173, task-250)', () => {
    // typecheck needs the installed `tsc`: after a failed `npm ci` it could only add a second,
    // misleading red. After a red `prepublishOnly` it still runs, so neither verdict hides the other.
    const steps = read(CI_PATH).parsed.jobs['packaging-gate']?.steps ?? [];
    const install = steps.find((s) => s.run?.trim() === 'npm ci');
    expect(install?.id).toBe('install');
    expect(steps.find((s) => s.run?.trim() === 'npm run typecheck')?.if).toBe(
      "${{ !cancelled() && steps.install.outcome == 'success' }}",
    );
    expect(steps.find((s) => s.run?.trim() === 'npm run check:audit')?.if).toBe('${{ !cancelled() }}');
  });

  it('task-368 (bug-351, D8): runs `check:mcp` under typecheck\'s condition — after a successful install, not after a cancel', () => {
    const steps = read(CI_PATH).parsed.jobs['packaging-gate']?.steps ?? [];
    const typecheck = steps.find((s) => s.run?.trim() === 'npm run typecheck');
    const mcp = steps.find((s) => s.run?.trim() === 'npm run check:mcp');
    expect(mcp).toBeDefined();
    expect(mcp?.if).toBe(typecheck?.if);
    expect(mcp?.if).toBe("${{ !cancelled() && steps.install.outcome == 'success' }}");
  });

  it('fails the run on a red gate — no `continue-on-error` anywhere (dl-076 Q2)', () => {
    const { parsed } = read(CI_PATH);
    for (const job of Object.values(parsed.jobs)) {
      expect(job['continue-on-error']).toBeUndefined();
      for (const step of job.steps) expect(step['continue-on-error']).toBeUndefined();
    }
  });

  it('pins every action by full SHA, to exactly the line publish.yml uses for it', () => {
    const ciUses = usesLines(read(CI_PATH).raw);
    const publishUses = new Set(usesLines(read(PUBLISH_PATH).raw));
    expect(ciUses.length).toBeGreaterThan(0);
    for (const line of ciUses) {
      expect(line).toMatch(/^- uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      expect(publishUses.has(line)).toBe(true);
    }
  });

  it('checks out the same full history as publish.yml’s gate (`fetch-depth: 0`)', () => {
    const checkoutOf = (wf: Workflow, job: string): WorkflowStep | undefined =>
      wf.jobs[job]?.steps.find((s) => s.uses?.startsWith('actions/checkout@'));
    const ci = checkoutOf(read(CI_PATH).parsed, 'packaging-gate');
    const gate = checkoutOf(read(PUBLISH_PATH).parsed, 'gate');
    expect(ci?.with?.['fetch-depth']).toBe(0);
    expect(ci?.with?.['fetch-depth']).toBe(gate?.with?.['fetch-depth']);
  });

  it('cancels superseded runs per branch or PR, but never a run on main or on a release/* line (one group per commit there; task-267 AC 2)', () => {
    const { parsed } = read(CI_PATH);
    // Parenthesised: `&&` binds tighter than `||` in GitHub expressions (task-267 design D1).
    expect(parsed.concurrency).toEqual({
      group: "ci-${{ (github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/release/')) && github.sha || github.ref }}",
      'cancel-in-progress': true,
    });
  });

  it('names both lines, main and release/X.Y, in the header’s Trigger and Concurrency paragraphs, citing dl-159 (task-267 AC 3)', () => {
    const header = headerOf(read(CI_PATH).raw, 'ci');
    const trigger = headerParagraph(header, '# Trigger.');
    expect(trigger).toContain('release/X.Y');
    expect(trigger).toContain('main');
    expect(trigger).toContain('dl-159');
    expect(trigger).not.toContain('the one branch releases are cut from');
    const concurrency = headerParagraph(header, '# Concurrency:');
    expect(concurrency).toContain('release/X.Y');
    expect(concurrency).toContain('dl-159');
  });

  it('checks out without persisting credentials, and carries no registry credential', () => {
    const { raw, parsed } = read(CI_PATH);
    for (const job of Object.values(parsed.jobs)) {
      const checkout = job.steps.find((s) => s.uses?.startsWith('actions/checkout@'));
      expect(checkout?.with?.['persist-credentials']).toBe(false);
    }
    for (const secret of ['secrets.', 'NPM_TOKEN', 'NODE_AUTH_TOKEN', '_authToken', 'id-token']) {
      expect(raw).not.toContain(secret);
    }
  });

  /**
   * task-207 (`dl-099` §4 (c), smoke part): the e2e smoke runs on every push and pull request, against
   * the tarball `npm pack` makes — what a user installs — not the working tree. The staging rehearsal
   * (`publish:staging`, a local registry) stays out of CI. The job inherits the workflow's `on:` and
   * names no branch of its own (`dl-159`: `release/X.Y` lines run it too once `task-267` widens `on:`).
   */
  describe('the e2e-smoke job (task-207)', () => {
    const job = () => read(CI_PATH).parsed.jobs['e2e-smoke'];
    const runs = () => (job()?.steps ?? []).filter((s) => s.run !== undefined).map((s) => s.run!.trim());

    it('packs the candidate, installs that tarball into a throwaway prefix, and smokes the installed bin', () => {
      expect(runs()).toEqual([
        'npm ci',
        'mkdir -p "$RUNNER_TEMP/pack"\nnpm pack --pack-destination "$RUNNER_TEMP/pack"',
        'npm install --global --prefix "$RUNNER_TEMP/wingfoil" "$RUNNER_TEMP"/pack/wingfoil-*.tgz',
        'node scripts/e2e-smoke.cjs --expect-version "$(node -p "require(\'./package.json\').version")" --expect-commit "$GITHUB_SHA" -- "$RUNNER_TEMP/wingfoil/bin/wingfoil"',
      ]);
    });

    it('sets up the same Node as the packaging gate, without a cache', () => {
      const setup = job()?.steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
      expect(setup?.with?.['node-version']).toBe('${{ env.NODE_VERSION }}');
      expect(setup?.with?.['package-manager-cache']).toBe(false);
    });

    it('declares no trigger, condition or dependency of its own, names no branch, and never stages', () => {
      const smoke = job() as unknown as Record<string, unknown>;
      expect(smoke.if).toBeUndefined();
      expect(smoke.needs).toBeUndefined();
      for (const step of job()?.steps ?? []) expect(step.if).toBeUndefined();
      const text = JSON.stringify(smoke);
      expect(text).not.toMatch(/\bmain\b/);
      // task-267 AC 3: the job inherits `on:` (now with `release/**`) and names no line of its own.
      expect(text).not.toMatch(/release/);
      expect(text).not.toContain('publish:staging');
      expect(text).not.toContain('verdaccio');
    });
  });
});
