/**
 * The escaper of the console texts (`spec-008` §2 rule 2; `bug-569`). It lives in `src/core` because `verify` and
 * `agent show` render there and `spec-006` §1 puts `src/cli` above `src/core`; `src/cli/output.ts` imports it.
 */

/**
 * The code points rule 2 prints escaped: C0 (tab included), DEL, C1, U+2028, U+2029, the bidirectional controls
 * U+202A-U+202E and U+2066-U+2069, and a lone surrogate (a code unit of U+D800-U+DFFF that is not half of a pair).
 */
// eslint-disable-next-line no-control-regex
export const CONTROL_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * Rule 2's escaper: each code point of {@link CONTROL_PATTERN} becomes `\u` and its four lower-case hexadecimal
 * digits (`\u001b`); every other character, a backslash included, prints as is.
 */
export function escapeControls(text: string): string {
  return text.replace(CONTROL_PATTERN, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * A value as indented JSON (two spaces) with rule 2's escapes: JSON leaves DEL, C1, U+2028/9 and the bidirectional
 * controls raw, and the layout's own line feeds are the only raw ones (a value's are written `\n` by JSON), so each
 * line is escaped and the text still parses to the value. The one renderer of every console text that prints a
 * value as indented JSON: `renderSuccess` and the dry-run plans of the commands that write (`bug-569`).
 * It ends with no line feed; a value `JSON.stringify` cannot serialize (`undefined`) prints `undefined`.
 */
export function renderIndentedJson(value: unknown): string {
  const text = JSON.stringify(value, null, 2) as string | undefined;
  return String(text).split('\n').map(escapeControls).join('\n');
}
