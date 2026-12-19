/**
 * task-369 (refactor, characterization of the committed `src/core/session-pages.ts`; `spec-004` §2.1 "Pages") — the
 * pager's own edges, which the Resource suites (`test/mcp/session-resource-pages.test.ts`) never reach: a text within the
 * size is returned unchanged, and the two refusals a page URI too long for the page size causes (the marker leaves no
 * room, or leaves less room than one code point). Real session URIs are a few hundred bytes at most; these cases build
 * an oversized URI on purpose.
 */
import { pageSessionText, SESSION_PAGE_BYTES } from '../../src/core/session-pages';

/** The marker of page 1 of 2 around `uri`, as `spec-004` §2.1 writes it. */
function firstMarker(uri: string): string {
  return `<!-- wingfoil: page 1 of 2; the context continues: read the MCP resource "${uri}" -->`;
}

describe('task-369 — pageSessionText edges (spec-004 §2.1)', () => {
  it('a text of exactly the page size is one page, returned unchanged', () => {
    const text = 'a'.repeat(SESSION_PAGE_BYTES);
    expect(pageSessionText(text, (k) => `wingfoil://session/developer/${k}`)).toEqual([text]);
  });

  it('a page URI longer than the page size leaves no room for a piece: refused', () => {
    const text = 'a'.repeat(SESSION_PAGE_BYTES * 2);
    expect(() => pageSessionText(text, () => 'u'.repeat(SESSION_PAGE_BYTES))).toThrow(
      `session page: the marker of page 1 leaves no room in ${SESSION_PAGE_BYTES} bytes`,
    );
  });

  it('a marker that leaves one byte, before a two-byte code point: no code-point boundary, refused', () => {
    // The budget is the page size, less the LF and the marker: make it exactly 1 byte.
    const fixed = Buffer.byteLength(firstMarker(''), 'utf8');
    const uri = 'u'.repeat(SESSION_PAGE_BYTES - 1 - fixed - 1);
    expect(SESSION_PAGE_BYTES - 1 - Buffer.byteLength(firstMarker(uri), 'utf8')).toBe(1);
    const text = 'é'.repeat(SESSION_PAGE_BYTES);
    expect(() => pageSessionText(text, () => uri)).toThrow('session page: no code-point boundary within 1 bytes at byte 0');
  });

  it('a pageUri that is not a pure function of k (long URIs on the first pass, short after): the count decreases, refused', () => {
    // A pass starts each time page 2's URI is asked for (page 1's marker names it first). Never an alternating pageUri:
    // that one loops without the guard, synchronously, beyond any jest timeout.
    let passes = 0;
    const pageUri = (k: number): string => {
      if (k === 2) passes += 1;
      return passes === 1 ? `wingfoil://session/developer/${'u'.repeat(20000)}/${k}` : `wingfoil://session/developer/${k}`;
    };
    const text = `${'x'.repeat(99)}\n`.repeat(1000);
    expect(() => pageSessionText(text, pageUri)).toThrow(/pages claimed/);
  });
});

describe('task-392 — dl-247 (c): a page can be short when the next line does not fit (spec-004 §2.1)', () => {
  const HEAD = '# Role: developer\n\n## Directive: big\n';
  const TEXT = `${HEAD}${'x'.repeat(100000)}\n`;
  const uriOf = (k: number): string => `wingfoil://session/developer/${k}`;

  it('the reproduction (a short head, then one line of 100,000 bytes): pages of 147, 32768, 32768, 32768 and 2082 bytes', () => {
    const pages = pageSessionText(TEXT, uriOf);
    expect(pages.map((page) => Buffer.byteLength(page, 'utf8'))).toEqual([147, 32768, 32768, 32768, 2082]);
  });

  it('the pages without their marker lines join back to the text, byte for byte', () => {
    const pages = pageSessionText(TEXT, uriOf);
    const joined = pages
      .map((page) => page.split('\n').filter((line) => !line.startsWith('<!-- wingfoil: page ')).join('\n'))
      .join('');
    expect(joined).toBe(TEXT);
  });
});
