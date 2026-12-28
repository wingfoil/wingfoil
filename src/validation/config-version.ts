/**
 * The bump comparison of a versioned config file's `version:` (task-208, `bug-249`): the one rule the
 * pending-change gate (`test/lint/helpers/version-bump.ts`, task-183) and the governance check's range
 * rule (`scripts/check-governance.cjs`) share, so the two cannot disagree about what a bump is.
 *
 * `.wingfoil/dna.yaml`, `memory.yaml`, `workflows.yaml` and `roles.yaml` declare `version:` as a number
 * (`memory.yaml`'s own annotation: "a NUMBER, compared numerically", `1.9 -> 2.0`, never `1.10`, which
 * YAML reads as `1.1`). A bump is therefore a numeric **increase** of the value YAML reads — not any
 * difference: a downgrade (`2.5 -> 2.4`) is no bump, nor is a re-quoting that reads as the same number
 * (`1.0 -> "1.0"`). A dotted string with more than two parts (`"1.2.3"`) is compared part by part as
 * integers. Pure (REQ-SYS-07).
 *
 * {@link raiseConfigVersion} is the writers' side of the same rule (`dl-174` (a), task-299): the next
 * revision a tool write commits, which this comparison then reads as a bump.
 */

import { isDeepStrictEqual } from 'util';

import { load } from 'js-yaml';

import { E_VALIDATION, ValidationError } from './errors';

/** A numeric reading of `value`: a finite number, or a string of digits with at most one dot. */
function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) return Number(value.trim());
  return null;
}

/** The integer parts of a dotted version (`"1.10.0"` → `[1, 10, 0]`), or `null` when it is not one. */
function asParts(value: unknown): number[] | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : null;
  if (text === null || !/^\d+(?:\.\d+)*$/.test(text)) return null;
  return text.split('.').map(Number);
}

/**
 * True when `after` is a bump over `before`: both read as versions and `after` is strictly greater.
 * `before` and `after` are the values YAML reads for `version:` (a number, or a string when quoted).
 * Anything else — absent, `null`, not a version — is never a bump.
 */
export function isVersionIncrease(before: unknown, after: unknown): boolean {
  const a = asNumber(before);
  const b = asNumber(after);
  if (a !== null && b !== null) return b > a;
  const left = asParts(before);
  const right = asParts(after);
  if (left === null || right === null) return false;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (r !== l) return r > l;
  }
  return false;
}

/**
 * A line that starts a top-level `version` key at column 0 (after an optional byte-order mark): the bare, the
 * double-quoted or the single-quoted key, with optional blanks before the colon. A candidate only: each is
 * checked against what YAML reads ({@link raiseConfigVersion}).
 */
const KEY_LINE_RE = /^\uFEFF?(?:"version"|'version'|version)[ \t]*:/gm;

/** What may sit between the colon and the value: blanks, line breaks (CRLF too) and comment lines. */
const GAP_RE = /(?:[ \t\r\n]+|#[^\n]*)*/y;

/** The value token after the gap: a one-line `"…"` or `'…'` scalar, or a run of non-blank characters. */
const TOKEN_RE = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\n]|'')*'|[^\s#]+/y;

/** The refusal message of a version that cannot be raised in place (`spec-008` §6), without the file. */
function unraisableMessage(line: string): string {
  return `the version cannot be raised as it is written ('${line}'): write 'version:' at the start of a line with a plain number, commit it, then retry. Nothing has been written.`;
}

/** `text` with the value after the key ending at `afterColon` replaced by `next` (quotes kept), or `null` when no token follows. */
function replaceValue(text: string, afterColon: number, next: string): string | null {
  GAP_RE.lastIndex = afterColon;
  GAP_RE.exec(text);
  const tokenStart = GAP_RE.lastIndex;
  TOKEN_RE.lastIndex = tokenStart;
  const token = TOKEN_RE.exec(text);
  if (token === null) return null;
  const first = token[0].charAt(0);
  const quote = first === '"' || first === "'" ? first : '';
  return `${text.slice(0, tokenStart)}${quote}${next}${quote}${text.slice(tokenStart + token[0].length)}`;
}

/** Whether `candidate` loads to a mapping equal to `rest` plus `version: expected`: the line replaced was the key's own. */
function onlyVersionRaised(candidate: string, expected: unknown, rest: Record<string, unknown>): boolean {
  let reread: unknown;
  try {
    reread = load(candidate);
  } catch {
    return false;
  }
  if (typeof reread !== 'object' || reread === null || Array.isArray(reread)) return false;
  const { version, ...others } = reread as Record<string, unknown>;
  return version === expected && isDeepStrictEqual(others, rest);
}

/**
 * The `version:` a tool writes into a versioned config file it writes whole for the first time
 * (`spec-006` §6 item 7, `dl-174` (a)): `directive assign` with no `roles.yaml` (`spec-011`), `workflow create`
 * with no `workflows.yaml` (`spec-017` §7.7). Written as text, so it reads `1.0`, not YAML's `1`.
 */
export const INITIAL_CONFIG_VERSION = '1.0';

/**
 * `text` with its `version:` raised to the next content revision (`dl-047`), the rule every tool write of a
 * versioned config file applies in its own commit (`spec-006` §6 item 7, `dl-174` (a), task-299, task-400): the
 * value YAML reads for the top-level `version`, whatever its numeric spelling (`1e1`, `.5`, `1.`, `+1.2`, `0x10`, a
 * quoted key, a value on the next line, a quoted digit string) plus 0.1, rounded at 1e-6 so `1.2 → 1.3` carries no
 * float noise, written as a decimal with at least one decimal (`1.9 → 2.0`, `1e1 → 10.1`), in the value's own
 * quotes. Every other byte is kept, and no history entry is added: the `wf()` commit is the record.
 *
 * The line raised is the first one starting the key at column 0 whose replacement, read again, equals the original
 * with only `version` raised; a `version:` line inside a string never passes, since replacing it changes another
 * value. A text with no top-level `version`, or whose value is not a number, is returned unchanged: a file without
 * `version:` gains none. A number that cannot be raised in place (a tag, an anchor used elsewhere, a flow mapping, an
 * indented root, a merge key, a value 0.1 does not increase) is refused with a {@link ValidationError} on path
 * `version` (`bug-425`), never left unchanged silently. Pure (REQ-SYS-07).
 *
 * @param file - the file's label, carried on the refusal's issue.
 */
export function raiseConfigVersion(text: string, file = ''): string {
  let data: unknown;
  try {
    data = load(text);
  } catch {
    return text;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data) || !Object.prototype.hasOwnProperty.call(data, 'version')) return text;
  const record = data as Record<string, unknown>;
  const current = asNumber(record.version);
  if (current === null) return text;
  const raised = Math.round((current + 0.1) * 1e6) / 1e6;
  const next = Number.isInteger(raised) ? raised.toFixed(1) : String(raised);
  const expected = typeof record.version === 'string' ? next : Number(next);
  const rest: Record<string, unknown> = { ...record };
  delete rest.version;

  const keyLines = [...text.matchAll(KEY_LINE_RE)];
  if (raised > current) {
    for (const match of keyLines) {
      const candidate = replaceValue(text, match.index + match[0].length, next);
      if (candidate !== null && onlyVersionRaised(candidate, expected, rest)) return candidate;
    }
  }
  const first = keyLines[0];
  const shown =
    first !== undefined
      ? (text.slice(first.index).split('\n', 1)[0] as string).trim()
      : (text.split('\n').find((line) => line.includes('version')) ?? 'version').trim();
  throw new ValidationError([{ code: E_VALIDATION, path: 'version', file, message: unraisableMessage(shown) }]);
}
