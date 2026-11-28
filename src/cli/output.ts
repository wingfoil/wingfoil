/**
 * Machine-readable output formats (spec-005-cli-command-contract §2, REQ-INT-05). `console` is the
 * default when `--format` is omitted.
 */
import { dump as yamlDump } from 'js-yaml';

/** The accepted `--format` values (spec-005 §2); `console` is the default when the flag is omitted. */
export type OutputFormat = 'console' | 'json' | 'yaml';

/** Type guard: `true` (narrowing to {@link OutputFormat}) when `value` is one of the accepted `--format` values. */
export function isValidFormat(value: string): value is OutputFormat {
  return value === 'console' || value === 'json' || value === 'yaml';
}

/**
 * The reason an unrecognised `--format` value is refused with (spec-005 §2), without the `error: `
 * prefix: one composer for every command, the derived ones (`./registrar.ts`) and the bootstrap ones
 * (`./program.ts`, `./init-command.ts`), so the line cannot drift between them (task-179, `bug-226`).
 */
export function invalidFormatReason(value: string): string {
  return `invalid --format value "${value}", expected one of: console, json, yaml`;
}

/**
 * Render a successful `CoreResult.value` to stdout text, per the envelope rules in spec-005 §2:
 * `json`/`yaml` carry only the structured payload (no banners/colour). Under `console` it prints `json`'s
 * payload indented by two spaces, with no colour: the console text of the commands that write and of `init`
 * (spec-008 §2, the `--format` row; the design gate's ruling D1 (b) of task-370). A read operation with no
 * console text of its own prints through {@link renderGenericConsole} instead, and one whose spec defines its
 * console text (`agent show`, spec-016 §6, and the others the `--format` row names) through its
 * `CoreOperation.renderConsole`: the registrar picks, and never calls this for either under `console`.
 */
export function renderSuccess(value: unknown, format: OutputFormat): string {
  if (format === 'json') return JSON.stringify(value) + '\n';
  if (format === 'yaml') return yamlDump(value);
  return JSON.stringify(value, null, 2) + '\n';
}

/** The options of {@link renderGenericConsole}: whether the glyphs are coloured (spec-008 §2, rule 9). */
export interface GenericConsoleOptions {
  /** `true` wraps each `✓`, `✗` and `⚠` in its SGR colour; `false` prints the same bytes with no escape sequence. */
  readonly color: boolean;
}

/** The inputs of {@link consoleColorEnabled}, read once by the caller (spec-008 §2 `--no-color` row, §3). */
export interface ConsoleColorInput {
  /** Commander's `color` property: `false` when `--no-color` was passed. */
  readonly color: boolean;
  /** The process environment; a non-empty `NO_COLOR` turns colour off, an empty one does not. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** `process.stdout.isTTY`: only `true` is a terminal; `false` and `undefined` are not. */
  readonly isTTY: boolean | undefined;
}

/**
 * Whether the generic console rendering colours its glyphs (spec-008 §2, the `--no-color` row; §3; `dl-043` (a)):
 * `true` only when `--no-color` was not passed, `NO_COLOR` is unset or empty, and stdout is a terminal. Pure: the
 * caller reads the flag, the environment and the terminal test, and passes the answer to
 * {@link renderGenericConsole}.
 */
export function consoleColorEnabled(input: ConsoleColorInput): boolean {
  if (!input.color) return false;
  const noColor = input.env['NO_COLOR'];
  if (noColor !== undefined && noColor !== '') return false;
  return input.isTTY === true;
}

const CHECK_GLYPH = '\u2713';
const CROSS_GLYPH = '\u2717';
const WARN_GLYPH = '\u26a0';
const NONE = '(none)';
/** The closed list of finding keys whose items print after `⚠ ` (spec-008 §2, rule 8). */
const FINDING_KEYS: ReadonlySet<string> = new Set(['diagnostics', 'issues', 'unreadable', 'unverified', 'warnings']);
// eslint-disable-next-line no-control-regex
const SGR_PATTERN = /\u001b\[[0-9;]*m/g;
const LINE_BREAK = /\r\n|\r|\n/;
/**
 * The code points rule 2 prints escaped: C0 (tab included), DEL, C1, U+2028, U+2029, the bidirectional controls
 * U+202A-U+202E and U+2066-U+2069, and a lone surrogate (a code unit of U+D800-U+DFFF that is not half of a pair).
 */
// eslint-disable-next-line no-control-regex
const CONTROL_PATTERN = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/** Rule 10's trailing whitespace of a value: U+0020 and U+0009 only, never a wider set. */
const TRAILING_BLANKS = /[ \t]+$/;

type JsonScalar = string | number | boolean | null;
type JsonObject = { readonly [key: string]: JsonValue };
type JsonValue = JsonScalar | readonly JsonValue[] | JsonObject;

/** The SGR colour codes of the three glyphs (spec-008 §2, rule 9). */
const GLYPH_COLOUR: Readonly<Record<string, string>> = { [CHECK_GLYPH]: '32', [CROSS_GLYPH]: '31', [WARN_GLYPH]: '33' };

/**
 * Rule 2's escaper, the one the rendering has: each code point of {@link CONTROL_PATTERN} becomes `\u` and its four
 * lower-case hexadecimal digits (`\u001b`); every other character, a backslash included, prints as is.
 */
function escapeControls(text: string): string {
  return text.replace(CONTROL_PATTERN, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** One line of a string value as printed: its trailing spaces and tabs removed (rule 10), then escaped (rule 2). */
function valueLine(line: string): string {
  return escapeControls(line.replace(TRAILING_BLANKS, ''));
}

/**
 * Rule 4 on a string value holding a line break: split at the line breaks, each line as {@link valueLine} prints it,
 * the empty lines at its end dropped, so its final line breaks print no empty line; an empty result means nothing is
 * left to print.
 */
function stringLines(value: string): string[] {
  const lines = value.split(LINE_BREAK).map(valueLine);
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function glyph(char: string, color: boolean): string {
  return color ? `\u001b[${GLYPH_COLOUR[char]}m${char}\u001b[0m` : char;
}

function isObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: JsonValue): value is JsonScalar {
  return value === null || typeof value !== 'object';
}

function hasLineBreak(value: JsonValue): boolean {
  return typeof value === 'string' && LINE_BREAK.test(value);
}

/** A scalar that fits on one line (rule 5's item, rule 6's cell). */
function isInlineScalar(value: JsonValue): value is JsonScalar {
  return isScalar(value) && !hasLineBreak(value);
}

/** Rule 5: a non-empty array whose every item is an inline scalar. */
function isScalarList(value: JsonValue): value is readonly JsonScalar[] {
  return Array.isArray(value) && value.length > 0 && value.every(isInlineScalar);
}

/**
 * Rule 6: one or more objects whose every value is an inline scalar or a list of inline scalars. A list whose
 * objects hold no key at all has no column to print, and renders as rule 7's blocks instead.
 */
function isFlatRecordList(value: readonly JsonValue[]): value is readonly JsonObject[] {
  const flat = value.every(
    (item) =>
      isObject(item) &&
      Object.values(item).every((cell) => isInlineScalar(cell) || (Array.isArray(cell) && cell.every(isInlineScalar))),
  );
  return flat && value.some((item) => Object.keys(item as JsonObject).length > 0);
}

function isEmptyContainer(value: JsonValue): boolean {
  if (Array.isArray(value)) return value.length === 0;
  return isObject(value) && Object.keys(value).length === 0;
}

/** Rules 2, 3 and 10 on one inline scalar: a string left with nothing to print prints as the empty string, `""`. */
function scalarText(value: JsonScalar, color: boolean): string {
  if (value === null) return NONE;
  if (value === true) return glyph(CHECK_GLYPH, color);
  if (value === false) return glyph(CROSS_GLYPH, color);
  if (typeof value === 'number') return JSON.stringify(value);
  const text = valueLine(value);
  return text === '' ? '""' : text;
}

/** Rule 5's join; an empty list is `(none)` (rule 6's cell). */
function joinScalars(values: readonly JsonScalar[], color: boolean): string {
  return values.length === 0 ? NONE : values.map((v) => scalarText(v, color)).join(', ');
}

/** The width a cell occupies on screen: its code points as printed, rule 2's escapes included, rule 9's colour not (rule 6). */
function visibleWidth(text: string): number {
  return [...text.replace(SGR_PATTERN, '')].length;
}

function indent(lines: readonly string[], prefix: string): string[] {
  return lines.map((line) => (line === '' ? line : prefix + line));
}

/** `first` before the first line, `rest` before every other non-empty one (rules 7 and 8). */
function hang(lines: readonly string[], first: string, rest: string): string[] {
  return lines.map((line, i) => (i === 0 ? first + line : line === '' ? line : rest + line));
}

/** Rule 6: the header line, then one line per record; `prefix` (rule 8) before each row, its width in blanks before the header. */
function tableLines(records: readonly JsonObject[], color: boolean, prefix: string): string[] {
  const columns: string[] = [];
  for (const record of records) {
    for (const key of Object.keys(record)) if (!columns.includes(key)) columns.push(key);
  }
  const rows = records.map((record) =>
    columns.map((key) => {
      if (!Object.prototype.hasOwnProperty.call(record, key)) return '';
      const cell = record[key] as JsonValue;
      return Array.isArray(cell) ? joinScalars(cell as readonly JsonScalar[], color) : scalarText(cell as JsonScalar, color);
    }),
  );
  const header = columns.map(escapeControls);
  const widths = header.map((key, i) => Math.max(visibleWidth(key), ...rows.map((row) => visibleWidth(row[i] as string))));
  const line = (cells: readonly string[]): string =>
    cells
      .map((cell, i) => (i === cells.length - 1 ? cell : cell + ' '.repeat((widths[i] as number) - visibleWidth(cell))))
      .join('  ');
  const blank = ' '.repeat(visibleWidth(prefix));
  return [blank + line(header), ...rows.map((row) => prefix + line(row))];
}

/** Rule 7: one item's lines, before the `- ` and the two spaces are added. */
function itemLines(item: JsonValue, color: boolean): string[] {
  if (isEmptyContainer(item)) return [NONE];
  if (Array.isArray(item)) return arrayLines(item, color);
  if (isObject(item)) return objectLines(item, color);
  return scalarLines(item as JsonScalar, color);
}

/** Rule 7's block: the first line after `- `, the others after two spaces. */
function blockLines(item: JsonValue, color: boolean): string[] {
  return hang(itemLines(item, color), '- ', '  ');
}

/** Rules 5 to 7 on a non-empty array outside the finding keys. */
function arrayLines(value: readonly JsonValue[], color: boolean): string[] {
  if (isScalarList(value)) return [joinScalars(value, color)];
  if (isFlatRecordList(value)) return tableLines(value, color, '');
  return value.flatMap((item) => blockLines(item, color));
}

/** Rule 8 on a non-empty array under a finding key: each item after `⚠ `. */
function findingLines(value: readonly JsonValue[], color: boolean): string[] {
  const warn = `${glyph(WARN_GLYPH, color)} `;
  if (isFlatRecordList(value)) return tableLines(value, color, warn);
  return value.flatMap((item) => {
    if (isInlineScalar(item)) return [warn + scalarText(item, color)];
    return hang(blockLines(item, color), warn, '  ');
  });
}

/** Rule 2 on a scalar printed alone: a string gives one line per line (rule 4), `""` when nothing is left to print. */
function scalarLines(value: JsonScalar, color: boolean): string[] {
  if (typeof value !== 'string') return [scalarText(value, color)];
  const lines = stringLines(value);
  return lines.length > 0 ? lines : ['""'];
}

/** Rules 3 and 4: one line per key, nested content two more spaces in. */
function objectLines(value: JsonObject, color: boolean): string[] {
  return Object.entries(value).flatMap(([rawKey, child]): string[] => {
    const key = escapeControls(rawKey);
    if (child === true || child === false) return [`${scalarText(child, color)} ${key}`];
    if (isEmptyContainer(child)) return [`${key}: ${NONE}`];
    if (isInlineScalar(child)) return [`${key}: ${scalarText(child, color)}`];
    if (typeof child === 'string') {
      const lines = stringLines(child);
      return lines.length > 0 ? [`${key}:`, ...indent(lines, '  ')] : [`${key}: ""`];
    }
    if (Array.isArray(child)) {
      if (FINDING_KEYS.has(rawKey)) return [`${key}:`, ...indent(findingLines(child, color), '  ')];
      if (isScalarList(child)) return [`${key}: ${joinScalars(child, color)}`];
      return [`${key}:`, ...indent(arrayLines(child, color), '  ')];
    }
    return [`${key}:`, ...indent(objectLines(child as JsonObject, color), '  ')];
  });
}

/**
 * The generic console rendering of a read command's success payload (spec-008 §2, "The console rendering", rules 1
 * to 10; `dl-043` (a), P5.1.4): what it prints depends only on the value's structure, never on the command. The value
 * is first reduced to what `--format json` prints (rule 1), so the console carries every field `json` carries. Pure:
 * colour comes from `options.color`, which the caller computes with {@link consoleColorEnabled}.
 */
export function renderGenericConsole(value: unknown, options: GenericConsoleOptions): string {
  const serialized = JSON.stringify(value);
  const json: JsonValue = serialized === undefined ? null : (JSON.parse(serialized) as JsonValue);
  let lines: string[];
  if (isEmptyContainer(json)) lines = [NONE];
  else if (Array.isArray(json)) lines = arrayLines(json, options.color);
  else if (isObject(json)) lines = objectLines(json, options.color);
  else lines = scalarLines(json as JsonScalar, options.color);
  return lines.map((line) => line.replace(/[ \t]+$/, '')).join('\n') + '\n';
}
