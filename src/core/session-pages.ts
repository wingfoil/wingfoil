/**
 * The pages of a session Resource (task-369, `bug-374`; `spec-004` §2.1 "Pages"). A session text — the execution
 * context or a role's directives — longer than {@link SESSION_PAGE_BYTES} bytes of UTF-8 is served in pages, so that no
 * one MCP read is larger than that. This module is the pure cut, shared by the Resource that serves the pages
 * (`src/mcp/session-resource.ts`) and by `agent execute`, which compares the largest page with what an adapter declares
 * its agent reads whole (`spec-016` §3.3 step 8). It is a leaf: it imports nothing, so `src/agent` reads it without
 * reaching into `src/mcp`, and it is imported by path, not through the `src/core` barrel.
 *
 * **The rule** (`spec-004` §2.1). The text is cut at the last LF that keeps the page within the size, or, when one line
 * alone is longer, at the last code-point boundary; each piece is followed by one LF and one marker line, with no final
 * LF, and the page, its marker line included, is at most {@link SESSION_PAGE_BYTES} bytes. The marker of every page but
 * the last names the URI of the next page; the last says the context ends. Removing from each page its last line and
 * the LF before it, and joining the pages in order, gives the text back byte for byte. A text within the size is one
 * page, returned unchanged, with no marker line.
 *
 * **The number of pages.** A marker names `<n>`, and its length depends on it, so `n` is found by iteration: cut with a
 * guess, count the pages, cut again with the count, until the count is the guess. Starting from a lower bound (2: a text
 * above the size never fits one page with a marker) the count never decreases from one guess to the next, since a
 * larger `n` only lengthens the markers and so shortens the pieces; the first guess equal to its count is the answer.
 * That monotonicity assumes `pageUri` is a pure function of `k`; for a `pageUri` that is not, a decrease is possible, and
 * the cut throws rather than loop.
 *
 * Pure and deterministic (REQ-SYS-07): no clock, no I/O; the pages are a function of the text and the URIs.
 */

/** `spec-004` §2.1: the largest session read, in bytes of UTF-8, its marker line included (design D2 (a)). */
export const SESSION_PAGE_BYTES = 32768;

/** The LF byte. In UTF-8 it never occurs inside a multi-byte sequence, so a cut after it is a code-point boundary. */
const LF = 0x0a;

/** The marker line of page `k` of `n` that is not the last: it names the next page's URI. */
function continuationMarker(k: number, n: number, nextUri: string): string {
  return `<!-- wingfoil: page ${k} of ${n}; the context continues: read the MCP resource "${nextUri}" -->`;
}

/** The marker line of the last page, `n` of `n`. */
function lastMarker(n: number): string {
  return `<!-- wingfoil: page ${n} of ${n}; the end of the context -->`;
}

/** Whether `byte` continues a UTF-8 multi-byte sequence (`10xxxxxx`), so no cut may fall before it. */
function isContinuationByte(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/**
 * The end (exclusive) of the piece that starts at `start` and holds at most `budget` bytes: just after the last LF in
 * that window, or, when the window holds none, at the last code-point boundary within it.
 */
function pieceEnd(bytes: Buffer, start: number, budget: number): number {
  const limit = start + budget;
  const lf = bytes.lastIndexOf(LF, limit - 1);
  if (lf >= start) return lf + 1;
  let end = limit;
  while (end > start && isContinuationByte(bytes[end]!)) end -= 1;
  if (end === start) throw new Error(`session page: no code-point boundary within ${budget} bytes at byte ${start}`);
  return end;
}

/** The pages of `bytes` when the markers claim `n` pages; their count may differ from `n`. */
function cutWith(bytes: Buffer, n: number, pageUri: (k: number) => string): string[] {
  const pages: string[] = [];
  let start = 0;
  for (let k = 1; start < bytes.length; k += 1) {
    const last = lastMarker(n);
    if (bytes.length - start + 1 + Buffer.byteLength(last, 'utf8') <= SESSION_PAGE_BYTES) {
      pages.push(`${bytes.toString('utf8', start)}\n${last}`);
      break;
    }
    const marker = continuationMarker(k, n, pageUri(k + 1));
    const budget = SESSION_PAGE_BYTES - 1 - Buffer.byteLength(marker, 'utf8');
    if (budget <= 0) throw new Error(`session page: the marker of page ${k} leaves no room in ${SESSION_PAGE_BYTES} bytes`);
    const end = pieceEnd(bytes, start, budget);
    pages.push(`${bytes.toString('utf8', start, end)}\n${marker}`);
    start = end;
  }
  return pages;
}

/**
 * The pages of `text` (`spec-004` §2.1): `[text]` unchanged when it is at most {@link SESSION_PAGE_BYTES} bytes, else
 * each piece followed by `\n` and its marker line, the marker of page `k` naming `pageUri(k + 1)`, every page at most
 * {@link SESSION_PAGE_BYTES} bytes.
 */
export function pageSessionText(text: string, pageUri: (k: number) => string): readonly string[] {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= SESSION_PAGE_BYTES) return [text];
  let n = 2;
  for (;;) {
    const pages = cutWith(bytes, n, pageUri);
    if (pages.length === n) return pages;
    // The count never decreases from a lower bound (module doc); a decrease would loop, so it fails loudly instead.
    if (pages.length < n) throw new Error(`session page: ${n} pages claimed, ${pages.length} cut`);
    n = pages.length;
  }
}
