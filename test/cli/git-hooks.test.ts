/**
 * task-208 (`dl-103` §1 (B)) — a tracked hook directory, `.githooks/`, opted into per clone with
 * `git config core.hooksPath .githooks` (documented in `git-conventions`), runs the same governance
 * check before a push. A local convenience: `--no-verify` skips it, CI (`governance.yml`) is binding.
 *
 * task-366 (`dl-190` (a), `bug-417`, `spec-020` §6.4; design items 4, D7, D9) — the hook becomes required
 * (`npm run setup:hooks`, `git-conventions` §9), its header says it runs the script, which runs `wingfoil verify`
 * (AC 4, red-first, D14), it refuses a push when `dist/` is not built (D7, red-first), and its base candidates come
 * from the tracking refs of the remote it pushes to, `$1` (AC 7, D9).
 *
 * task-377 AC 4 (`bug-319` item 4, design item 7, D7 (a)): every pushed ref is checked at its own tip, whatever `HEAD`
 * is (the describe of that name, below).
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  cloneTempRepo,
  commitAllAs,
  fixtureDirPrefix,
  git,
  removeTempDir,
  writeFixtureFile,
} from '../storage/helpers/git-fixture';

const REPO_ROOT = join(__dirname, '..', '..');
const HOOK = '.githooks/pre-push';

describe('tracked git hooks (task-208, dl-103 §1 (B))', () => {
  it('tracks .githooks/pre-push as an executable file', () => {
    const entry = execFileSync('git', ['ls-files', '--stage', '--', HOOK], { cwd: REPO_ROOT, encoding: 'utf-8' });
    expect(entry).toMatch(/^100755 /);
  });

  it('runs the same script the CI runs, against the remote commit being replaced', () => {
    const text = readFileSync(join(REPO_ROOT, HOOK), 'utf-8');
    expect(text).toContain('scripts/check-governance.cjs');
    expect(text).toContain('--base');
  });

  it('is valid POSIX sh', () => {
    expect(spawnSync('sh', ['-n', join(REPO_ROOT, HOOK)]).status).toBe(0);
  });

  it('passes a push that adds no commit (remote already at HEAD), running the check', () => {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf-8' }).trim();
    const run = spawnSync('sh', [join(REPO_ROOT, HOOK), 'origin', 'https://example.invalid/repo.git'], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
      input: `refs/heads/x ${head} refs/heads/x ${head}\n`,
    });
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(run.stdout).toMatch(/governance check: 0 wf\(\) commits/);
  });

  it('task-366 AC 4 (red-first): the header names wingfoil verify, npm run setup:hooks and git-conventions §9, and no longer says "Opt in once per clone"', () => {
    const lines = readFileSync(join(REPO_ROOT, HOOK), 'utf-8').split('\n');
    const end = lines.findIndex((line) => !line.startsWith('#'));
    const header = (end < 0 ? lines : lines.slice(0, end))
      .map((line) => line.replace(/^#!?\s?/, ''))
      .join(' ')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ');
    expect(header).toContain('wingfoil verify');
    expect(header).toContain('npm run setup:hooks');
    expect(header).toContain('git-conventions §9');
    expect(header).not.toContain('Opt in once per clone');
  });

  it('is documented in git-conventions, with the opt-in command', () => {
    const directive = readFileSync(join(REPO_ROOT, '.wingfoil', 'directives', 'custom', 'git-conventions.md'), 'utf-8');
    expect(directive).toContain('git config core.hooksPath .githooks');
  });
});

/**
 * task-291 (`dl-185` C3 (i); design D1, approver rulings 2026-10-22 D1, D-A) — for a new remote ref the hook takes
 * its base from the line the branch was cut from: `origin/main` for a branch of `main`, `origin/release/X.Y` for a
 * branch of a patch line, `origin/main` for a new `release/X.Y` itself.
 *
 * Black box: a scratch repository with a bare `origin` (identity per command, `commitAllAs`, git-conventions §5), an
 * untracked stub `scripts/check-governance.cjs` in the clone that prints its argv as JSON, and an empty
 * `dist/memory/index.js` (the hook's build guard). The test runs this repository's `.githooks/pre-push` with the
 * clone as cwd and reads the `--base` the hook passed to the stub; the expected sha is computed by the test with
 * `git merge-base`, never read from the hook. Cases 1 and 3 (and 2b, the tie after a merge forward) are the
 * behaviour kept, characterization; case 2 is the new behaviour (red-first).
 */
describe('task-291 — the base of a new remote ref (dl-185 C3 (i))', () => {
  const AUTHOR = { name: 'WingFoil Test', email: 'wf-test@example.invalid' };
  const ZERO = '0000000000000000000000000000000000000000';
  const STUB = "process.stdout.write(JSON.stringify(process.argv.slice(2)) + '\\n');\n";
  const dirs: string[] = [];

  /** The process environment without inherited `GIT_*` variables, so the hook's git reads only the clone. */
  function cleanEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('GIT_')) env[key] = value;
    return env;
  }

  function bareOrigin(): string {
    const dir = mkdtempSync(fixtureDirPrefix());
    dirs.push(dir);
    git(dir, ['init', '--bare', '--quiet', '--initial-branch=main']);
    return dir;
  }

  function clone(origin: string): string {
    const dir = cloneTempRepo(origin);
    dirs.push(dir);
    git(dir, ['config', 'commit.gpgsign', 'false']);
    git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    return dir;
  }

  /** Commit one file on the current branch (identity for this command only) and return its sha. */
  function commit(repo: string, file: string): string {
    writeFixtureFile(repo, file, `${file}\n`);
    commitAllAs(repo, `add ${file}`, AUTHOR);
    return git(repo, ['rev-parse', 'HEAD']).trim();
  }

  /** The untracked stub and build guard, written after every commit so `git add -A` never takes them. */
  function plantStub(repo: string): void {
    writeFixtureFile(repo, 'scripts/check-governance.cjs', STUB);
    writeFixtureFile(repo, 'dist/memory/index.js', '');
  }

  /**
   * Check out `branch`, run the hook for a push creating `refs/heads/<branch>` to `remote` (the hook's `$1`: a remote
   * name, or a URL that names none; task-366 AC 7), return its exit and the stub's --base.
   */
  function pushNew(repo: string, branch: string, remote = 'origin'): { status: number | null; base: string | undefined; stdout: string; stderr: string } {
    git(repo, ['checkout', '--quiet', branch]);
    const head = git(repo, ['rev-parse', 'HEAD']).trim();
    const run = spawnSync('sh', [join(REPO_ROOT, HOOK), remote, 'https://example.invalid/r.git'], {
      cwd: repo,
      encoding: 'utf-8',
      env: cleanEnv(),
      input: `refs/heads/${branch} ${head} refs/heads/${branch} ${ZERO}\n`,
    });
    const argvLine = run.stdout.split('\n').find((line) => line.startsWith('['));
    const argv = argvLine === undefined ? [] : (JSON.parse(argvLine) as string[]);
    const at = argv.indexOf('--base');
    return { status: run.status, base: at < 0 ? undefined : argv[at + 1], stdout: run.stdout, stderr: run.stderr };
  }

  /** `git merge-base HEAD <ref>` with HEAD on `branch` — computed by the test, independently of the hook. */
  function mergeBase(repo: string, branch: string, ref: string): string {
    git(repo, ['checkout', '--quiet', branch]);
    return git(repo, ['merge-base', 'HEAD', ref]).trim();
  }

  afterAll(() => dirs.forEach(removeTempDir));

  describe('main (A, M1) and release/0.3 (A + R1) on origin; three unpushed branches', () => {
    let work: string;
    let shaA: string;
    let shaR1: string;
    let shaM1: string;

    beforeAll(() => {
      work = clone(bareOrigin());
      shaA = commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'release/0.3', shaA]);
      shaR1 = commit(work, 'r1.txt');
      git(work, ['push', '--quiet', 'origin', 'release/0.3']);
      git(work, ['checkout', '--quiet', 'main']);
      shaM1 = commit(work, 'm1.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'task/main-x', shaM1]);
      commit(work, 't1.txt');
      git(work, ['checkout', '--quiet', '-b', 'task/patch-x', shaR1]);
      commit(work, 't2.txt');
      git(work, ['checkout', '--quiet', '-b', 'release/0.4', shaM1]);
      commit(work, 'r04.txt');
      plantStub(work);
    });

    it('case 1 (characterization): a branch of `main` takes origin/main', () => {
      const expected = mergeBase(work, 'task/main-x', 'origin/main');
      expect(expected).toBe(shaM1);
      const run = pushNew(work, 'task/main-x');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it('case 2 (red-first): a branch of a patch line takes origin/release/X.Y', () => {
      const expected = mergeBase(work, 'task/patch-x', 'origin/release/0.3');
      expect(expected).toBe(shaR1);
      const run = pushNew(work, 'task/patch-x');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it('case 3 (characterization): a new `release/X.Y` itself takes origin/main', () => {
      const expected = mergeBase(work, 'release/0.4', 'origin/main');
      expect(expected).toBe(shaM1);
      const run = pushNew(work, 'release/0.4');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it('case 3b (characterization, D1 step 1): a stale tracking ref of the pushed release line is skipped', () => {
      // The stale ref points at release/0.4's own HEAD — off origin/main's line, and the nearest possible merge-base,
      // so a rule that did not skip the pushed ref's own candidate would take it. Removed again in `finally`, so the
      // other cases of this fixture never see it.
      const ownHead = git(work, ['rev-parse', 'release/0.4']).trim();
      git(work, ['update-ref', 'refs/remotes/origin/release/0.4', ownHead]);
      try {
        const expected = mergeBase(work, 'release/0.4', 'origin/main');
        expect(expected).toBe(shaM1);
        expect(expected).not.toBe(ownHead);
        const run = pushNew(work, 'release/0.4');
        expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
      } finally {
        git(work, ['update-ref', '-d', 'refs/remotes/origin/release/0.4']);
      }
    });

    it('task-366 AC 7 case 4 (characterization, bug-417): a local branch `origin/main` at another commit neither hides nor replaces refs/remotes/origin/main', () => {
      // The local branch points at A, off M1: a rule that read it in place of the tracking ref would take A, one that
      // lost the tracking ref would pass no --base. Removed again in `finally`, so the other cases never see it.
      git(work, ['branch', '--quiet', 'origin/main', shaA]);
      try {
        const short = git(work, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/main']).trim();
        expect(short).toBe('remotes/origin/main');
        const expected = mergeBase(work, 'task/main-x', 'refs/remotes/origin/main');
        expect(expected).toBe(shaM1);
        expect(expected).not.toBe(shaA);
        const run = pushNew(work, 'task/main-x');
        expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
      } finally {
        git(work, ['branch', '--quiet', '-D', 'origin/main']);
      }
    });
  });

  /**
   * task-366 AC 7 cases 1–3 (red-first, `bug-417`, design D9 (a)): the candidates are the tracking refs of the remote
   * the hook pushes to, `$1`, when `git remote` lists it; a push to a URL that names no remote has no candidate.
   */
  describe('task-366 AC 7 — the remote pushed to: `origin` renamed `upstream` (bug-417)', () => {
    let work: string;
    let shaM1: string;

    beforeAll(() => {
      work = clone(bareOrigin());
      commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      shaM1 = commit(work, 'm1.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'task/main-x', shaM1]);
      commit(work, 't1.txt');
      git(work, ['checkout', '--quiet', '-b', 'release/0.4', shaM1]);
      commit(work, 'r04.txt');
      git(work, ['remote', 'rename', 'origin', 'upstream']);
      plantStub(work);
    });

    it('case 1: a branch of `main` pushed to `upstream` takes refs/remotes/upstream/main', () => {
      expect(git(work, ['for-each-ref', '--format=%(refname)', 'refs/remotes/origin/']).trim()).toBe('');
      const expected = mergeBase(work, 'task/main-x', 'refs/remotes/upstream/main');
      expect(expected).toBe(shaM1);
      const run = pushNew(work, 'task/main-x', 'upstream');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it("the pushed ref's own tracking ref under `upstream` is skipped", () => {
      const ownHead = git(work, ['rev-parse', 'release/0.4']).trim();
      git(work, ['update-ref', 'refs/remotes/upstream/release/0.4', ownHead]);
      try {
        const expected = mergeBase(work, 'release/0.4', 'refs/remotes/upstream/main');
        expect(expected).toBe(shaM1);
        expect(expected).not.toBe(ownHead);
        const run = pushNew(work, 'release/0.4', 'upstream');
        expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
      } finally {
        git(work, ['update-ref', '-d', 'refs/remotes/upstream/release/0.4']);
      }
    });
  });

  describe('task-366 AC 7 — two remotes: `origin` with a release/0.3 line, `fork` with only main (bug-417)', () => {
    let work: string;
    let shaA: string;
    let shaR1: string;

    beforeAll(() => {
      work = clone(bareOrigin());
      shaA = commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'release/0.3', shaA]);
      shaR1 = commit(work, 'r1.txt');
      git(work, ['push', '--quiet', 'origin', 'release/0.3']);
      git(work, ['checkout', '--quiet', 'main']);
      commit(work, 'm1.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['remote', 'add', 'fork', bareOrigin()]);
      git(work, ['push', '--quiet', 'fork', 'main']);
      git(work, ['fetch', '--quiet', 'fork']);
      git(work, ['checkout', '--quiet', '-b', 'task/patch-x', shaR1]);
      commit(work, 't2.txt');
      plantStub(work);
    });

    it("case 2: a branch of the patch line pushed to `fork` takes fork's main merge-base, not origin's release/0.3", () => {
      const expected = mergeBase(work, 'task/patch-x', 'refs/remotes/fork/main');
      expect(expected).toBe(shaA);
      expect(expected).not.toBe(shaR1);
      const run = pushNew(work, 'task/patch-x', 'fork');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it('case 3: `$1` a URL that names no remote — no --base', () => {
      expect(git(work, ['remote']).trim().split('\n').sort()).toEqual(['fork', 'origin']);
      const run = pushNew(work, 'task/patch-x', 'https://example.invalid/r.git');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: undefined });
      expect(run.stdout).toContain('[');
    });
  });

  describe('task-366 design D7 — the build guard (red-first)', () => {
    it('with no dist/ the push is refused, exit 1, with the refusal line; the check is not run', () => {
      const work = clone(bareOrigin());
      commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'task/main-x']);
      commit(work, 't1.txt');
      writeFixtureFile(work, 'scripts/check-governance.cjs', STUB);
      const run = pushNew(work, 'task/main-x');
      expect(run.status).toBe(1);
      expect(run.stdout + run.stderr).toContain(
        'pre-push: dist/ is not built (npm run build): the governance check cannot run, so the push is refused; build, or push with --no-verify',
      );
      expect(run.stdout.split('\n').some((line) => line.startsWith('['))).toBe(false);
    });
  });

  describe('after `main` merges release/0.3 forward (--no-ff, pushed)', () => {
    let work: string;
    let shaR1: string;

    beforeAll(() => {
      work = clone(bareOrigin());
      const shaA = commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'release/0.3', shaA]);
      shaR1 = commit(work, 'r1.txt');
      git(work, ['push', '--quiet', 'origin', 'release/0.3']);
      git(work, ['checkout', '--quiet', 'main']);
      commit(work, 'm1.txt');
      execFileSync('git', ['merge', '--quiet', '--no-ff', '--no-edit', 'release/0.3'], {
        cwd: work,
        encoding: 'utf-8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: AUTHOR.name,
          GIT_AUTHOR_EMAIL: AUTHOR.email,
          GIT_COMMITTER_NAME: AUTHOR.name,
          GIT_COMMITTER_EMAIL: AUTHOR.email,
        },
      });
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'task/patch-y', shaR1]);
      commit(work, 't3.txt');
      plantStub(work);
    });

    it('case 2b (characterization): the tie — both lines give the same merge-base — takes that commit', () => {
      const expected = mergeBase(work, 'task/patch-y', 'origin/release/0.3');
      expect(expected).toBe(shaR1);
      expect(mergeBase(work, 'task/patch-y', 'origin/main')).toBe(expected);
      const run = pushNew(work, 'task/patch-y');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });
  });

  /**
   * Review findings F12, F13 (approver ruling: fixed in the task). One origin with several lines: main (A, M1),
   * release/0.3 (A + R1), release/0.4 (M1 + R4), and two lines whose names are not `<n>.<n>` — release/0.3.1 and
   * release/foo, each M1 + a commit of its own — all pushed. One unpushed branch cut from each line's tip.
   * Expected bases are `git merge-base` against full tracking refnames (`refs/remotes/origin/…`), so the F12
   * ambiguity cannot reach the test's own computation.
   */
  describe('several release lines on origin, and two badly named ones (review F12, F13)', () => {
    let work: string;
    let shaR1: string;
    let shaR4: string;
    let shaM1: string;

    beforeAll(() => {
      work = clone(bareOrigin());
      const shaA = commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'release/0.3', shaA]);
      shaR1 = commit(work, 'r1.txt');
      git(work, ['push', '--quiet', 'origin', 'release/0.3']);
      git(work, ['checkout', '--quiet', 'main']);
      shaM1 = commit(work, 'm1.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'release/0.4', shaM1]);
      shaR4 = commit(work, 'r4.txt');
      git(work, ['push', '--quiet', 'origin', 'release/0.4']);
      git(work, ['checkout', '--quiet', '-b', 'release/0.3.1', shaM1]);
      const shaP1 = commit(work, 'p1.txt');
      git(work, ['push', '--quiet', 'origin', 'release/0.3.1']);
      git(work, ['checkout', '--quiet', '-b', 'release/foo', shaM1]);
      const shaF1 = commit(work, 'f1.txt');
      git(work, ['push', '--quiet', 'origin', 'release/foo']);
      git(work, ['checkout', '--quiet', '-b', 'task/on-0.4', shaR4]);
      commit(work, 't4.txt');
      git(work, ['checkout', '--quiet', '-b', 'task/on-0.3', shaR1]);
      commit(work, 't5.txt');
      git(work, ['checkout', '--quiet', '-b', 'task/on-0.3.1', shaP1]);
      commit(work, 't6.txt');
      git(work, ['checkout', '--quiet', '-b', 'task/on-foo', shaF1]);
      commit(work, 't7.txt');
      plantStub(work);
    });

    it('F13a (characterization): a branch of release/0.4 takes origin/release/0.4 while release/0.3 also exists', () => {
      const expected = mergeBase(work, 'task/on-0.4', 'refs/remotes/origin/release/0.4');
      expect(expected).toBe(shaR4);
      const run = pushNew(work, 'task/on-0.4');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it('F13a (characterization): a branch of release/0.3 takes origin/release/0.3 while release/0.4 also exists', () => {
      const expected = mergeBase(work, 'task/on-0.3', 'refs/remotes/origin/release/0.3');
      expect(expected).toBe(shaR1);
      const run = pushNew(work, 'task/on-0.3');
      expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
    });

    it.each([['release/0.3.1', 'task/on-0.3.1'], ['release/foo', 'task/on-foo']])(
      'F13b (characterization): %s is not a `<n>.<n>` line — a branch cut from it takes origin/main',
      (_line, branch) => {
        const expected = mergeBase(work, branch, 'refs/remotes/origin/main');
        expect(expected).toBe(shaM1);
        const run = pushNew(work, branch);
        expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
      },
    );

    it('F12 (red-first): a local branch named `origin/release/0.3` does not hide the release/0.3 line', () => {
      // `%(refname:short)` of refs/remotes/origin/release/0.3 becomes `remotes/origin/release/0.3` once a local
      // branch takes the short name; the line must still be a candidate. Removed again in `finally`.
      git(work, ['branch', '--quiet', 'origin/release/0.3', shaM1]);
      try {
        const short = git(work, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/release/0.3']).trim();
        expect(short).toBe('remotes/origin/release/0.3');
        const expected = mergeBase(work, 'task/on-0.3', 'refs/remotes/origin/release/0.3');
        expect(expected).toBe(shaR1);
        const run = pushNew(work, 'task/on-0.3');
        expect({ status: run.status, base: run.base }).toEqual({ status: 0, base: expected });
      } finally {
        git(work, ['branch', '--quiet', '-D', 'origin/release/0.3']);
      }
    });
  });

  /**
   * task-377 AC 4 (`bug-319` item 4; design item 7, D7 (a)): the hook checks every pushed ref, whatever `HEAD` is. Per
   * stdin line a deletion (local sha all zeros) is skipped; a ref whose tip is `HEAD` runs the script with `--root` the
   * clone, as before; any other tip runs it in a checkout-less worktree at that tip, removed afterwards, with the
   * `GIT_DIR` git exports to a hook unset for the child. The stub prints one JSON line `{ argv, head, gitDir }` — `head`
   * is `git -C <--root> rev-parse HEAD`, `gitDir` the child's `GIT_DIR` or `null` — and exits 1 when `head` is the sha
   * in `STUB_FAIL_HEAD`. Expected values are computed by the test (`git merge-base`, `git rev-parse`), never read from
   * the hook. Cases (a)–(e) are red-first (today the script runs once on `HEAD`, whatever ref is pushed); (f) is the
   * behaviour kept, characterization.
   */
  describe('task-377 AC 4 — every pushed ref is checked, whatever HEAD is (bug-319 item 4)', () => {
    const STUB_377 = [
      "const { execFileSync } = require('node:child_process');",
      'const argv = process.argv.slice(2);',
      "const at = argv.indexOf('--root');",
      'const root = at < 0 ? process.cwd() : argv[at + 1];',
      "const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf-8' }).trim();",
      "process.stdout.write(JSON.stringify({ argv, head, gitDir: process.env.GIT_DIR === undefined ? null : process.env.GIT_DIR }) + '\\n');",
      'process.exit(process.env.STUB_FAIL_HEAD === head ? 1 : 0);',
      '',
    ].join('\n');

    interface StubLine {
      readonly argv: string[];
      readonly head: string;
      readonly gitDir: string | null;
    }

    let work: string;
    let top: string;
    let shaA: string;
    let shaM1: string;
    let shaX: string;

    beforeAll(() => {
      work = clone(bareOrigin());
      shaA = commit(work, 'a.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      shaM1 = commit(work, 'm1.txt');
      git(work, ['push', '--quiet', 'origin', 'main']);
      git(work, ['checkout', '--quiet', '-b', 'task/x', shaA]);
      shaX = commit(work, 'x.txt');
      git(work, ['checkout', '--quiet', 'main']);
      writeFixtureFile(work, 'scripts/check-governance.cjs', STUB_377);
      writeFixtureFile(work, 'dist/memory/index.js', '');
      top = git(work, ['rev-parse', '--show-toplevel']).trim();
    });

    /** Run the hook with `HEAD` on `main` for the given stdin lines; the stub's JSON lines, parsed. */
    function push(input: string, extra: Record<string, string> = {}): { status: number | null; lines: StubLine[]; stdout: string; stderr: string } {
      expect(git(work, ['rev-parse', 'HEAD']).trim()).toBe(shaM1);
      const run = spawnSync('sh', [join(REPO_ROOT, HOOK), 'origin', 'https://example.invalid/r.git'], { cwd: work, encoding: 'utf-8', env: { ...cleanEnv(), ...extra }, input });
      const lines = run.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as StubLine);
      return { status: run.status, lines, stdout: run.stdout, stderr: run.stderr };
    }

    const flag = (argv: readonly string[], name: string): string | undefined => {
      const at = argv.indexOf(name);
      return at < 0 ? undefined : argv[at + 1];
    };
    const newRef = (): string => `refs/heads/task/x ${shaX} refs/heads/task/x ${ZERO}\n`;
    const worktrees = (): string[] => git(work, ['worktree', 'list', '--porcelain']).split('\n').filter((line) => line.startsWith('worktree '));

    it('(a) a push creating task/x, not checked out: one check at its tip, in another tree, with its own base; the tree is removed afterwards', () => {
      const expectedBase = git(work, ['merge-base', 'task/x', 'refs/remotes/origin/main']).trim();
      expect(expectedBase).toBe(shaA);
      const run = push(newRef());
      expect(run.status).toBe(0);
      expect(run.lines).toHaveLength(1);
      const [line] = run.lines as [StubLine];
      const root = flag(line.argv, '--root');
      expect(root).toBeDefined();
      expect(root).not.toBe(top);
      expect(line.head).toBe(shaX);
      expect(flag(line.argv, '--base')).toBe(expectedBase);
      expect(worktrees()).toEqual([`worktree ${top}`]);
      expect(existsSync(root as string)).toBe(false);
    });

    it("(b) one push of HEAD's ref and of task/x: two checks, in stdin order, each at its own tip; HEAD's keeps --root the clone", () => {
      const run = push(`refs/heads/main ${shaM1} refs/heads/main ${shaM1}\n${newRef()}`);
      expect(run.status).toBe(0);
      expect(run.lines.map((line) => line.head)).toEqual([shaM1, shaX]);
      expect(flag((run.lines[0] as StubLine).argv, '--root')).toBe(top);
      expect(flag((run.lines[1] as StubLine).argv, '--root')).not.toBe(top);
    });

    it('(c) a deletion (local sha all zeros): no check, exit 0', () => {
      const run = push(`(delete) ${ZERO} refs/heads/task/x ${shaX}\n`);
      expect({ status: run.status, lines: run.lines }).toEqual({ status: 0, lines: [] });
    });

    it('(d) with GIT_DIR set in the hook\'s environment, as git sets it: the check still reads task/x\'s tip, and the child sees no GIT_DIR', () => {
      const run = push(newRef(), { GIT_DIR: join(work, '.git') });
      expect(run.status).toBe(0);
      expect(run.lines.map((line) => ({ head: line.head, gitDir: line.gitDir }))).toEqual([{ head: shaX, gitDir: null }]);
    });

    it('(e) the check failing on task/x\'s tip: the hook exits 1', () => {
      const run = push(newRef(), { STUB_FAIL_HEAD: shaX });
      expect(run.lines.map((line) => line.head)).toEqual([shaX]);
      expect(run.status).toBe(1);
    });

    it("(f) characterization: a push of HEAD's own ref runs the check once at HEAD with --root the clone", () => {
      const run = push(`refs/heads/main ${shaM1} refs/heads/main ${shaA}\n`);
      expect(run.status).toBe(0);
      expect(run.lines).toHaveLength(1);
      expect((run.lines[0] as StubLine).head).toBe(shaM1);
      expect(flag((run.lines[0] as StubLine).argv, '--root')).toBe(top);
    });

    /*
     * task-377 AC 4 after the review reject (`da98ade0a`): a pushed ref the hook cannot check is never passed silently,
     * and the hook's failure and interruption paths leave nothing behind. (g) and (h) are red-first (today the first
     * exits 0 with an empty stderr, the second prints git's own error, which names the sha and not the ref); (i) and
     * (j) pin paths that exist, characterization.
     */
    const stderrLines = (stderr: string): string[] => stderr.split('\n').filter((line) => line.trim() !== '');

    it('(g) a local sha that resolves to no object: the push is refused, one stderr line naming the ref', () => {
      const unknown = '1234567890123456789012345678901234567890';
      const run = push(`refs/heads/bad ${unknown} refs/heads/bad ${ZERO}\n`);
      expect(run.status).not.toBe(0);
      expect(run.status).not.toBeNull();
      const lines = stderrLines(run.stderr);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('refs/heads/bad');
    });

    it("(h) a ref whose object is not a commit (a tag pointing at a tree): one stderr line naming the ref (the exit is the hook's choice)", () => {
      const tree = git(work, ['rev-parse', `${shaM1}^{tree}`]).trim();
      git(work, ['tag', 'tree-tag', tree]);
      try {
        const run = push(`refs/tags/tree-tag ${tree} refs/tags/tree-tag ${ZERO}\n`);
        const lines = stderrLines(run.stderr);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('refs/tags/tree-tag');
      } finally {
        git(work, ['tag', '-d', 'tree-tag']);
      }
    });

    it('(i) characterization: git worktree add failing (a read-only .git/worktrees): exit 1, one stderr line, no check, nothing left behind', () => {
      const worktreesDir = join(work, '.git', 'worktrees');
      const tmpdir = mkdtempSync(fixtureDirPrefix());
      dirs.push(tmpdir);
      mkdirSync(worktreesDir, { recursive: true });
      chmodSync(worktreesDir, 0o555);
      try {
        const run = push(newRef(), { TMPDIR: tmpdir });
        expect(run.status).toBe(1);
        expect(stderrLines(run.stderr)).toHaveLength(1);
        expect(run.lines).toEqual([]);
        expect(readdirSync(tmpdir)).toEqual([]);
        expect(readdirSync(worktreesDir)).toEqual([]);
      } finally {
        chmodSync(worktreesDir, 0o755);
      }
      expect(worktrees()).toEqual([`worktree ${top}`]);
    });

    it('(j) characterization: a TERM sent to the hook while the check runs in the temporary worktree: the worktree is removed', async () => {
      const sync = mkdtempSync(fixtureDirPrefix());
      dirs.push(sync);
      const ready = join(sync, 'ready');
      const release = join(sync, 'release');
      // The stub reports its --root through a file renamed into place, then waits until the test releases it.
      const waiting = [
        "const fs = require('node:fs');",
        'const argv = process.argv.slice(2);',
        "fs.writeFileSync(process.env.STUB_READY + '.part', argv[argv.indexOf('--root') + 1]);",
        "fs.renameSync(process.env.STUB_READY + '.part', process.env.STUB_READY);",
        'const timer = setInterval(() => { if (fs.existsSync(process.env.STUB_RELEASE)) { clearInterval(timer); process.exit(0); } }, 20);',
        '',
      ].join('\n');
      writeFixtureFile(work, 'scripts/check-governance.cjs', waiting);
      try {
        expect(git(work, ['rev-parse', 'HEAD']).trim()).toBe(shaM1);
        const child = spawn('sh', [join(REPO_ROOT, HOOK), 'origin', 'https://example.invalid/r.git'], {
          cwd: work,
          env: { ...cleanEnv(), STUB_READY: ready, STUB_RELEASE: release },
          stdio: ['pipe', 'ignore', 'ignore'],
        });
        const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
        child.stdin.end(newRef());
        const deadline = Date.now() + 60_000;
        while (!existsSync(ready)) {
          if (Date.now() > deadline) throw new Error('the stub never started');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        const root = readFileSync(ready, 'utf-8');
        expect(root).not.toBe(top);
        expect(existsSync(root)).toBe(true);
        child.kill('SIGTERM');
        writeFileSync(release, '');
        const end = await closed;
        expect(end.code).not.toBe(0);
        expect(existsSync(root)).toBe(false);
        expect(worktrees()).toEqual([`worktree ${top}`]);
      } finally {
        writeFileSync(release, '');
        writeFixtureFile(work, 'scripts/check-governance.cjs', STUB_377);
      }
    }, 90_000);
  });

  it("D-A: governance.yml's header no longer states the old base and names the line the branch was cut from", () => {
    const raw = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'governance.yml'), 'utf-8');
    const end = raw.search(/^[^#\s]/m);
    const headerText = raw
      .slice(0, end < 0 ? undefined : end)
      .replace(/^#\s?/gm, '')
      .replace(/\s+/g, ' ');
    expect(headerText).toContain('the line the branch was cut from');
    expect(headerText).not.toContain('merge-base HEAD origin/main');
  });
});
