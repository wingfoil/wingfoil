/**
 * task-392 (`bug-573`, AC 2 and 3; `spec-016` §2.2, §2.8, §3.3 step 8; `dl-247`) — the two built-in adapters declare
 * `mcp.max_read_bytes` at the figure the by-hand pass H1 of 2026-12-19 found (`claude-code` 49,152, `codex-cli` 32,768),
 * and the session page size of `task-369` D2 (32,768 bytes) fits under both, so no read-limit warning is printed.
 */
import { parseAdapterManifest } from '../../src/agent';
import { readLimitWarning } from '../../src/agent/execute';
import { pageSessionText } from '../../src/core/session-pages';
import { BUILTIN_ADAPTERS, BUILTIN_ADAPTERS_DIR } from '../../src/storage';

const URI = 'wingfoil://session/developer/task:task-001-active/0123456789abcdef0123456789abcdef01234567';
const FIGURES: Record<string, number> = { 'claude-code': 49152, 'codex-cli': 32768 };

function manifestOf(name: string): ReturnType<typeof parseAdapterManifest> {
  const entry = BUILTIN_ADAPTERS.find((adapter) => adapter.name === name);
  if (entry === undefined) throw new Error(`no built-in adapter ${name}`);
  return parseAdapterManifest(entry.content, { name, kind: 'built-in', file: `${BUILTIN_ADAPTERS_DIR}/${name}.yaml` });
}

/** 1,000 lines of 99 characters and an LF: several pages. */
const PAYLOAD = Array.from({ length: 1000 }, (_unused, n) => `${String(n).padStart(4, '0')}${'x'.repeat(95)}\n`).join('');

describe('task-392 — built-in adapters declare mcp.max_read_bytes (bug-573)', () => {
  it.each(Object.entries(FIGURES))('%s declares %i', (name, figure) => {
    expect(manifestOf(name).mcp.max_read_bytes).toBe(figure);
  });

  it.each(Object.keys(FIGURES))('%s: the largest page fits under the declared limit, no warning', (name) => {
    const pages = pageSessionText(PAYLOAD, (k) => `${URI}/${k}`);
    expect(pages.length).toBeGreaterThan(1);
    expect(Math.max(...pages.map((page) => Buffer.byteLength(page, 'utf8')))).toBeLessThanOrEqual(32768);
    expect(readLimitWarning(name, manifestOf(name), PAYLOAD, URI)).toBeUndefined();
  });
});
