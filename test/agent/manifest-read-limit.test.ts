/**
 * task-369 AC 4 (a) (red-first, the schema half; `bug-374`; `spec-016` §2.2 `mcp.max_read_bytes` as amended at
 * `094da06c7`; design item 3, D5 (a)) — how an adapter declares the largest MCP read its agent hands its model whole:
 *
 * - a positive integer is accepted and returned as declared; absent by default (the field is optional, the manifest
 *   format stays 1);
 * - `0`, `-1`, `1.5`, `"100"`, `null` and `[100]` are each a validation issue at `mcp.max_read_bytes` (or below it).
 *
 * Today the strict schema refuses the key itself at `mcp` (`Unrecognized key: "max_read_bytes"`): every case that
 * declares it fails on that. Every case starts from the fake adapter fixture (`test/fixtures/agents/custom/fake.yaml`,
 * unchanged), as `test/agent/manifest-trust.test.ts` does; the field is read through a record so the suite
 * type-checks before the schema gains it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { dump, load } from 'js-yaml';

import { parseAdapterManifest } from '../../src/agent';
import { ValidationError, type ValidationIssue } from '../../src/validation';

const FIXTURE = join(__dirname, '..', 'fixtures', 'agents', 'custom', 'fake.yaml');
const FIELD = 'mcp.max_read_bytes';

type Manifest = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fake(): Manifest {
  return load(readFileSync(FIXTURE, 'utf-8')) as Manifest;
}

/** The fake with `mcp.max_read_bytes` set to `limit`. */
function withLimit(limit: unknown): Manifest {
  const manifest = fake();
  manifest.mcp.max_read_bytes = limit;
  return manifest;
}

function parse(manifest: Manifest): ReturnType<typeof parseAdapterManifest> {
  return parseAdapterManifest(dump(manifest), { name: 'fake', kind: 'custom', file: 'HEAD:.wingfoil/agents/custom/fake.yaml' });
}

function issuesOf(manifest: Manifest): readonly ValidationIssue[] {
  try {
    parse(manifest);
    return [];
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return error.issues;
  }
}

/** `mcp.max_read_bytes` of a parsed manifest, read through a record. */
function limitOf(manifest: Manifest): unknown {
  const mcp = parse(manifest).mcp as unknown as Record<string, unknown>;
  return mcp['max_read_bytes'];
}

describe('task-369 AC 4 (a) — mcp.max_read_bytes (spec-016 §2.2, bug-374)', () => {
  it('100: accepted, and returned as declared', () => {
    const manifest = withLimit(100);
    expect(issuesOf(manifest)).toEqual([]);
    expect(limitOf(manifest)).toBe(100);
  });

  it('a page-sized limit (32768): accepted, and returned as declared', () => {
    const manifest = withLimit(32768);
    expect(issuesOf(manifest)).toEqual([]);
    expect(limitOf(manifest)).toBe(32768);
  });

  it('absent: the manifest still validates and declares none (it is optional)', () => {
    expect(issuesOf(fake())).toEqual([]);
    expect(limitOf(fake())).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ['0', 0],
    ['-1', -1],
    ['1.5', 1.5],
    ['the string "100"', '100'],
    ['null', null],
    ['[100]', [100]],
  ])('%s: a validation issue at mcp.max_read_bytes', (_label, limit) => {
    const issues = issuesOf(withLimit(limit));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.map((issue) => issue.path).every((path) => path === FIELD || path.startsWith(`${FIELD}.`))).toBe(true);
  });
});
