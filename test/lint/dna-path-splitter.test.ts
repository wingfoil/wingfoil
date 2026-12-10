/**
 * task-382 AC 3 (`bug-102`; approver ruling D3 (a) of 2026-12-09): a DNA path is split in one place, `splitDnaPath`
 * (`src/dna/set.ts`), the parser that knows `dl-083`'s quoted segments. A second splitter on a bare `.` would read
 * `stacks.technologies."Node.js".version` as five segments, so it must not appear.
 *
 * Characterization: the invariant holds when this gate is written (the architect's measured grep, task-382 `### design`),
 * so it passes on first run; the synthetic `it` proves the scanner is not vacuous. Written by `tester` from the
 * architect's allowlist, without opening `src/`: the gate reads `src/` at run time, as every `test/lint/` gate does.
 *
 * Model: `test/lint/git-log-readers.test.ts` — a sorted walk of every `.ts` under `src/`, comment lines blanked
 * (`//`, `/*` and `*` lines), no subprocess. A split on a dot is a `.split(` whose first argument is the string `'.'`
 * (any quote) or the regular expression `/\./` or `/[.]/` (any flags). The allowlist counts the splits that are not
 * DNA paths, per file: moving such a line does not fail the gate, adding a split does.
 *
 * Deterministic (REQ-SYS-07): sorted walk, fixed pattern.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const REPO_ROOT = join(__dirname, '..', '..');

/** A split on a dot: `.split('.')`, `.split("." …)`, `` .split(`.`) ``, `.split(/\./)`, `.split(/[.]/g)`. */
const DOT_SPLIT = /\.split\(\s*(?:'\.'|"\."|`\.`|\/\\\.\/[a-z]*|\/\[\.\]\/[a-z]*)\s*[,)]/g;

/**
 * The splits on a dot that are not DNA paths, per file (task-382 design, AC 3):
 * - `src/agent/usage.ts` — `readJsonPath`, the dotted JSON path of an adapter's usage fields (`spec-016` §2.2);
 * - `src/validation/config-version.ts` — the parts of a version;
 * - `src/validation/id.ts` — an `id_pattern` token;
 * - `src/workflow/deduce.ts` — a workflow token's type.
 */
const ALLOWED: Readonly<Record<string, number>> = {
  'src/agent/usage.ts': 1,
  'src/validation/config-version.ts': 1,
  'src/validation/id.ts': 1,
  'src/workflow/deduce.ts': 1,
};

/** Every `.ts` source under `dir`, sorted, depth first. */
function sources(dir: string): readonly string[] {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  const found: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sources(full));
    else if (entry.name.endsWith('.ts')) found.push(full);
  }
  return found;
}

/** `source` with comment lines (`//`, and `*` / `/**` lines of a block comment) blanked, line numbers kept. */
function code(source: string): string[] {
  return source.split('\n').map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? '' : line));
}

/** How many splits on a dot `source`'s code lines hold. */
function countDotSplits(source: string): number {
  return code(source).reduce((total, line) => total + [...line.matchAll(DOT_SPLIT)].length, 0);
}

describe('task-382 AC 3 — a DNA path is split only by splitDnaPath (bug-102, D3 (a))', () => {
  it('characterization: the splits on a dot under src/ are exactly the four allowlisted non-DNA ones', () => {
    const counts: Record<string, number> = {};
    for (const file of sources(join(REPO_ROOT, 'src'))) {
      const n = countDotSplits(readFileSync(file, 'utf-8'));
      if (n > 0) counts[relative(REPO_ROOT, file).split(sep).join('/')] = n;
    }

    const findings = Object.entries(counts)
      .filter(([path, n]) => n > (ALLOWED[path] ?? 0))
      .map(([path, n]) => `${path}: ${n} split(s) on a dot, ${ALLOWED[path] ?? 0} allowed — a DNA path is split only by splitDnaPath (src/dna/set.ts), the one DNA path parser`);
    expect(findings).toEqual([]);
    expect(counts).toEqual(ALLOWED);
  });

  it('characterization: the scanner counts a split on a dot in code and none in a comment', () => {
    expect(countDotSplits("const parts = keyPath.split('.');")).toBe(1);
    expect(countDotSplits("// keyPath.split('.')")).toBe(0);
    expect(countDotSplits(" * keyPath.split('.')")).toBe(0);
  });
});
