/**
 * task-370 AC 4 (characterization; `spec-008` §2 "The console rendering", last paragraph: "`--format json` and
 * `--format yaml` print the same bytes as before it") — the one deterministic repository the read commands run on, and
 * the list of runs whose `json` and `yaml` bytes `test/cli/format-bytes.characterization.test.ts` compares with the
 * bytes stored under `test/cli/fixtures/format-bytes/`.
 *
 * The repository is `spec-020` T-9 ({@link t9}: fixed-date hand commits by fixed identities, no `WingFoil-Version`
 * trailer, so every sha and every byte is the same on every machine), plus one more hand commit adding the static
 * fixture's `.wingfoil/directives/`, `workflows.yaml` and `workflows/custom/main.yaml`
 * (`test/cli/fixtures/wingfoil-root/`), so the directive and workflow readers have something to read.
 *
 * `capabilities` is left out (its document holds the build's commit); `agent show` and `workflow tree` need a run or an
 * instance this repository lacks. Not a `.test.ts` file.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { removeTempDir } from '../../storage/helpers/git-fixture';
import { MarkFixture, t9 } from '../../core/helpers/history-mark-fixture';
import { CLI_FIXTURE_ROOT } from './spawn-cli';

/** The static fixture's files the extra commit adds, by their path in the repository. */
const STATIC_FILES: readonly string[] = [
  '.wingfoil/directives/custom/sample.md',
  '.wingfoil/workflows.yaml',
  '.wingfoil/workflows/custom/main.yaml',
];

/** T-9 plus the static fixture's directives and workflows, committed by hand at a fixed date. */
export function formatBytesFixture(): { f: MarkFixture; add: string; submit: string; tidy: string; config: string } {
  const { f, add, submit, tidy } = t9();
  const files: Record<string, string> = {};
  for (const path of STATIC_FILES) files[path] = readFileSync(join(CLI_FIXTURE_ROOT, path), 'utf-8');
  const config = f.commit('chore: directives and workflows', files);
  return { f, add, submit, tidy, config };
}

/** One read command of AC 4: the stored files' stem and its arguments, `--format` left out. */
export interface FormatBytesRun {
  readonly name: string;
  readonly args: readonly string[];
}

/**
 * The read commands of AC 4, in the design's order; `add` is the fixture's `wf(task): add t-1` sha.
 *
 * task-371 (`dl-215` (A), `spec-008` §12's `--full` row, AC 2): the four listings print a compact record by default
 * from `minor-v0.4`, and `--full` prints the record whose bytes are stored here, so their five runs pass `--full`.
 * `directives-list`'s stored bytes carry the one key the row adds to every entry, `precedence` (design D2 (a)).
 */
export function formatBytesRuns(add: string): readonly FormatBytesRun[] {
  return [
    { name: 'paths', args: ['paths'] },
    { name: 'paths-sources', args: ['paths', 'sources'] },
    { name: 'dna-show', args: ['dna', 'show'] },
    { name: 'directives-list', args: ['directives', 'list', '--full'] },
    { name: 'memory-search', args: ['memory', 'search', '--full'] },
    { name: 'memory-search-verify', args: ['memory', 'search', '--verify', '--full'] },
    { name: 'memory-history-t-1', args: ['memory', 'history', 't-1'] },
    { name: 'workflow-list', args: ['workflow', 'list', '--full'] },
    { name: 'workflow-show-main', args: ['workflow', 'show', 'main'] },
    { name: 'workflow-next', args: ['workflow', 'next'] },
    { name: 'workflow-status', args: ['workflow', 'status'] },
    { name: 'agent-list', args: ['agent', 'list', '--full'] },
    { name: 'verify-base-add', args: ['verify', '--base', add] },
  ];
}

/** The two machine formats whose bytes AC 4 keeps. */
export const MACHINE_FORMATS = ['json', 'yaml'] as const;

/** Where the stored bytes live: `<name>.<format>.stdout`, `<name>.<format>.stderr`, and `status.json`. */
export const FORMAT_BYTES_DIR = join(__dirname, '..', 'fixtures', 'format-bytes');

/** The `wf(task): add t-1` sha the stored bytes were captured on: T-9's, the same on every machine. */
export const PINNED_ADD_SHA = '86c3df6bdad6641596eddf12518dd27ca8ca6f27';

/**
 * Capture the stored bytes (`task-419`, `bug-595`): build the fixture, run every run of {@link formatBytesRuns} in both
 * {@link MACHINE_FORMATS}, and only then write `<name>.<format>.stdout`, `<name>.<format>.stderr` and `status.json`
 * (two-space JSON, a final newline) into `dir`. Any other file in `dir` is deleted and the fixture is removed. Throws,
 * writing nothing, when the fixture's add sha is not {@link PINNED_ADD_SHA}. Returns the written names, sorted.
 */
export function captureFormatBytes(dir: string): string[] {
  const { f, add } = formatBytesFixture();
  try {
    if (add !== PINNED_ADD_SHA) throw new Error(`format-bytes capture: the fixture's add sha is ${add}, not the pinned ${PINNED_ADD_SHA}; nothing written`);
    const files = new Map<string, string>();
    const status: Record<string, Record<string, number>> = {};
    for (const run of formatBytesRuns(add)) {
      status[run.name] = {};
      for (const format of MACHINE_FORMATS) {
        const result = f.wingfoil([...run.args, '--format', format]);
        files.set(`${run.name}.${format}.stdout`, result.stdout);
        files.set(`${run.name}.${format}.stderr`, result.stderr);
        (status[run.name] as Record<string, number>)[format] = result.status as number;
      }
    }
    files.set('status.json', `${JSON.stringify(status, null, 2)}\n`);
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) if (!files.has(name)) rmSync(join(dir, name), { recursive: true, force: true });
    for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes);
    return [...files.keys()].sort();
  } finally {
    removeTempDir(f.root);
  }
}

/** The stored file of one stream of one run. */
export function storedPath(name: string, format: string, stream: 'stdout' | 'stderr'): string {
  return join(FORMAT_BYTES_DIR, `${name}.${format}.${stream}`);
}
