/**
 * task-369 (refactor, characterization of the committed `readLimitWarning`, `src/agent/execute.ts`; `spec-016` §3.3 step 8,
 * `bug-374`) — the comparison on a context of several pages, which `test/agent/execute-read-limit.test.ts` reaches only
 * with a one-page context: the largest page, its marker line naming `<uri>/<k + 1>` included, is what the limit is
 * compared with; a limit at or above it, or no limit, gives no warning.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseAdapterManifest } from '../../src/agent';
import { readLimitWarning } from '../../src/agent/execute';
import { pageSessionText } from '../../src/core/session-pages';

const FAKE_YAML = join(__dirname, '..', 'fixtures', 'agents', 'custom', 'fake.yaml');
const URI = 'wingfoil://session/developer/task:task-001-active/0123456789abcdef0123456789abcdef01234567';

function fake(limit?: number): ReturnType<typeof parseAdapterManifest> {
  const manifest = parseAdapterManifest(readFileSync(FAKE_YAML, 'utf-8'), { name: 'fake', kind: 'custom', file: 'fake.yaml' });
  return limit === undefined ? manifest : { ...manifest, mcp: { ...manifest.mcp, max_read_bytes: limit } };
}

/** 1,000 lines of 99 ASCII characters and an LF: 100,000 bytes, four pages. */
const PAYLOAD = Array.from({ length: 1000 }, (_unused, n) => `${String(n).padStart(4, '0')}${'x'.repeat(95)}\n`).join('');

const largest = Math.max(...pageSessionText(PAYLOAD, (k) => `${URI}/${k}`).map((page) => Buffer.byteLength(page, 'utf8')));

describe('task-369 — readLimitWarning on a paged context (spec-016 §3.3 step 8)', () => {
  it('the fixture pages: more than one page, none above 32,768 bytes', () => {
    expect(pageSessionText(PAYLOAD, (k) => `${URI}/${k}`).length).toBeGreaterThan(1);
    expect(largest).toBeLessThanOrEqual(32768);
  });

  it('a limit below the largest page: the step 8 line, naming the largest page', () => {
    expect(readLimitWarning('fake', fake(1000), PAYLOAD, URI)).toBe(
      `adapter 'fake' declares its agent reads at most 1000 bytes of one MCP read whole (mcp.max_read_bytes), and a page of the session context is ${largest} bytes: the agent may read it cut`,
    );
  });

  it('a limit equal to the largest page, and no limit: no warning', () => {
    expect(readLimitWarning('fake', fake(largest), PAYLOAD, URI)).toBeUndefined();
    expect(readLimitWarning('fake', fake(), PAYLOAD, URI)).toBeUndefined();
  });
});
