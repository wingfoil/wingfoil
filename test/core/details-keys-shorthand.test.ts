/**
 * task-389 (tester, red): AC 4, `bug-588`, ruling D3 (b). A shorthand `details` property in an error-building source is
 * reported as an unsupported site, so no details key escapes the declaration obligation of `spec-005` §3.1.
 */
import { scanDetailKeys } from './helpers/details-keys';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

describe('task-389 AC 4 — the details-key enumeration and a shorthand `details`', () => {
  let repo: string;
  afterEach(() => removeTempDir(repo));

  it('reports `{ code, message, details }` as an unsupported site, file:line', () => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, 'src/core/planted.ts', ['const details = { newKey: 1 };', 'coreErr({', '  code,', '  message,', '  details,', '});', ''].join('\n'));
    commitAll(repo, 'plant');
    const scan = scanDetailKeys(repo);
    expect(scan.unsupported).toHaveLength(1);
    expect(scan.unsupported[0]).toMatch(/^src\/core\/planted\.ts:5\b/);
  });

  it('a shorthand on one line is reported at that line', () => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, 'src/core/planted.ts', ['const details = { newKey: 1 };', 'coreErr({ code, message, details });', ''].join('\n'));
    commitAll(repo, 'plant');
    expect(scanDetailKeys(repo).unsupported.map((site) => site.split(' ')[0])).toEqual(['src/core/planted.ts:2']);
  });

  it('characterization: an explicit `details: { k: 1 }` is read, not reported', () => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, 'src/core/planted.ts', 'coreErr({ code, message, details: { k: 1 } });\n');
    commitAll(repo, 'plant');
    const scan = scanDetailKeys(repo);
    expect(scan.unsupported).toEqual([]);
    expect(scan.keys.map((entry) => entry.key)).toEqual(['k']);
  });

  it('characterization: on this repository the enumeration reports nothing unsupported', () => {
    repo = makeTempGitRepo();
    expect(scanDetailKeys().unsupported).toEqual([]);
  });
});
