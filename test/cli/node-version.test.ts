/**
 * task-419 AC 3 and AC 4 (red-first; `bug-596`; design gate rulings D1 (a), D2 (a), D3 (a)) — the Node version the local
 * gates and coverage baselines are measured on is declared in `.nvmrc`, and `scripts/node-version.cjs` (`npm run
 * check:node`) reports a run on another version.
 *
 * Black-box, from the approved design's section 3:
 * - `declaredNode(root)`: the version, or `null` when the file is missing or is not `X.Y.Z`;
 * - `nodeMismatch(declared, running)`: `null` when equal (a leading `v` is ignored in both), otherwise
 *   `this run uses Node <running>, but .nvmrc declares <declared>: do not compare its coverage with the stored baseline`;
 * - the script's exits: `0` (stdout `node <version>, as .nvmrc declares`), `1` (stderr `error: ` and the mismatch message),
 *   `2` (stderr `error: .nvmrc is missing or is not a version X.Y.Z`); `--root <dir>` defaults to the repository.
 *
 * No case requires the running Node to be the declared one, because CI's is not: the exits are driven by a temporary
 * `.nvmrc`. Expected red until the green: `.nvmrc`, `scripts/node-version.cjs` and the `check:node` script do not exist.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { declaredNode, nodeMismatch } from '../../scripts/node-version.cjs';

const REPO_ROOT = join(__dirname, '..', '..');
const SCRIPT = join(REPO_ROOT, 'scripts', 'node-version.cjs');
const running = process.versions.node;

const triple = (version: string): number[] => version.split('.').map(Number);
function atLeast(version: string, floor: string): boolean {
  const [a, b] = [triple(version), triple(floor)];
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return (a[i] as number) > (b[i] as number);
  return true;
}

describe('task-419 AC 3 — the repository declares the Node version its local gates are measured on', () => {
  it('.nvmrc is one version X.Y.Z and a newline, not below the engines.node floor', () => {
    const text = readFileSync(join(REPO_ROOT, '.nvmrc'), 'utf-8');
    expect(text).toMatch(/^\d+\.\d+\.\d+\n$/);
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8')) as { engines: { node: string }; scripts: Record<string, string> };
    const floor = /^>=(\d+\.\d+\.\d+)$/.exec(pkg.engines.node)?.[1];
    expect(floor).toBeDefined();
    expect(atLeast(text.trim(), floor as string)).toBe(true);
  });

  it('declaredNode reads the repository .nvmrc', () => {
    expect(declaredNode(REPO_ROOT)).toBe(readFileSync(join(REPO_ROOT, '.nvmrc'), 'utf-8').trim());
  });

  it('check:node is a script of package.json that runs scripts/node-version.cjs', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['check:node']).toBe('node scripts/node-version.cjs');
  });
});

describe('task-419 AC 4 — declaredNode and nodeMismatch', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'node-version-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('declaredNode returns the version of a file holding X.Y.Z and a newline', () => {
    writeFileSync(join(root, '.nvmrc'), '22.21.0\n');
    expect(declaredNode(root)).toBe('22.21.0');
  });

  it('declaredNode returns null for a missing file and for a file that is not X.Y.Z', () => {
    expect(declaredNode(root)).toBeNull();
    for (const text of ['lts/*\n', '22\n', '22.21\n', '', 'node\n']) {
      writeFileSync(join(root, '.nvmrc'), text);
      expect({ text, declared: declaredNode(root) }).toEqual({ text, declared: null });
    }
  });

  it('nodeMismatch is null for equal versions, with or without a leading v on either side', () => {
    expect(nodeMismatch('22.21.0', '22.21.0')).toBeNull();
    expect(nodeMismatch('22.21.0', 'v22.21.0')).toBeNull();
    expect(nodeMismatch('v22.21.0', '22.21.0')).toBeNull();
    expect(nodeMismatch('v22.21.0', 'v22.21.0')).toBeNull();
  });

  it('nodeMismatch names the running and the declared version, and the baseline it must not be compared with', () => {
    const message = 'this run uses Node 22.23.5, but .nvmrc declares 22.21.0: do not compare its coverage with the stored baseline';
    expect(nodeMismatch('22.21.0', '22.23.5')).toBe(message);
    expect(nodeMismatch('v22.21.0', 'v22.23.5')).toBe(message);
  });
});

describe('task-419 AC 4 — npm run check:node: the three exits, on a temporary --root', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'node-version-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf-8' });

  it('exit 0 and `node <version>, as .nvmrc declares` when the running version is the declared one', () => {
    writeFileSync(join(root, '.nvmrc'), `${running}\n`);
    const result = run('--root', root);
    expect({ status: result.status, stdout: result.stdout.trim() }).toEqual({ status: 0, stdout: `node ${running}, as .nvmrc declares` });
  });

  it('exit 1 and `error: ` with the mismatch message on stderr when another version is declared', () => {
    writeFileSync(join(root, '.nvmrc'), '1.2.3\n');
    const result = run('--root', root);
    expect(result.status).toBe(1);
    expect(result.stderr.trim()).toBe(`error: ${nodeMismatch('1.2.3', running) as string}`);
    expect(result.stderr).toContain(`this run uses Node ${running}, but .nvmrc declares 1.2.3`);
  });

  it('exit 2 and the unreadable-file error when .nvmrc is missing or is not a version', () => {
    const expected = 'error: .nvmrc is missing or is not a version X.Y.Z';
    const missing = run('--root', root);
    expect({ status: missing.status, stderr: missing.stderr.trim() }).toEqual({ status: 2, stderr: expected });
    writeFileSync(join(root, '.nvmrc'), 'lts/*\n');
    const invalid = run('--root', root);
    expect({ status: invalid.status, stderr: invalid.stderr.trim() }).toEqual({ status: 2, stderr: expected });
  });

  it('without --root, reads the repository: exits 0 or 1 by its own .nvmrc, never 2', () => {
    const result = run();
    expect(result.status).toBe(running === declaredNode(REPO_ROOT) ? 0 : 1);
  });
});
