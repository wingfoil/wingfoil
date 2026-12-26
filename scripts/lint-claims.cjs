#!/usr/bin/env node
/**
 * The claim-shape lint (`dl-097` §2 (b), task-208) — read-only, warn-only, and not shipped in the npm
 * package (`package.json` `files`). It reads Memory documents and flags two shapes the `claim-evidence`
 * directive rules out, from text alone:
 *
 * - **state-claim** — a paragraph, list item or table row that asserts a state ("unchanged", "already
 *   covered", "does not exist", "returns nothing", "no caller", …: `STATE_CLAIM_PHRASES`) and holds no
 *   command: no inline code span whose first word is a command (`COMMANDS`).
 * - **empty-output** — an item that reports an empty result ("printed nothing", "no output", "no
 *   match", …: `EMPTY_OUTPUT_PHRASES`) with no positive case beside it: fewer than two commands, and no
 *   mention of a positive case (`claim-evidence`, *Absence and presence*: the same command shown hitting
 *   a known positive case).
 *
 * One warning per item and kind, at the line of the first phrase. Fenced code blocks, HTML comments
 * and the frontmatter are not prose and are never read. It checks the SHAPE of a claim, never its truth:
 * that is the reviewer's (`code-review`, "Claims are re-run before the verdict", `dl-097` (a)). Warn-only
 * until its false-positive rate has been measured over one release (`dl-097` Action 4): findings never
 * change the exit status.
 *
 * Deterministic (REQ-SYS-07): fixed phrase and command lists, files in sorted order, warnings in file
 * then line order; no clock is read.
 *
 * Usage: node scripts/lint-claims.cjs [--root <dir>] [--base <rev>] [--format text|github] [<file>…]
 *   --root    the repository (default: the git top level of the working directory)
 *   --base    lint the Memory documents `<rev>...HEAD` added or modified (`.md` under the content roots of
 *             the committed `.wingfoil/memory.yaml`), and in each only the items of its Execution Notes
 *             sections holding an added line (task-377, bug-319): a section opened by a `## Execution Notes`
 *             or `## Triage & Execution Notes` heading, alone or followed by blanks and then `—` or `(` (task-398,
 *             bug-563), its `###` subsections included, up to the next heading
 *             of level 1 or 2; a heading in a fenced block or an HTML comment opens nothing, and a changed
 *             document with no such section is not read
 *   --format  `text` (default) or `github` (`::warning file=…,line=…::…` annotations)
 *   <file>…   lint these files whole instead
 * With neither `--base` nor a file it reads nothing, says so on stderr with this usage line, and exits
 * 0 (`npm run lint:claims` runs it so). The summary line tells the files read from the items checked:
 * every item of a file given whole, only the Execution Notes items holding an added line under `--base` (`bug-330`,
 * task-377); `total` counts the items of the sections read.
 * Exit: 0 whatever it found · 2 it could not run (bad usage, a missing file, a git failure).
 */
'use strict';

const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { isAbsolute, join, relative } = require('node:path');

const { load: yamlLoad } = require('js-yaml');

/** The revision a range's documents are read at, and the configuration the Memory roots come from. */
const HEAD = 'HEAD';
const MEMORY_YAML = '.wingfoil/memory.yaml';

/** Phrases that assert a state of the code or the repository (`dl-097` §2 (b), extended). */
const STATE_CLAIM_PHRASES = [
  'already covered',
  'already exists',
  'already done',
  'unchanged',
  'does not exist',
  "doesn't exist",
  'no longer exists',
  'returns nothing',
  'no caller',
  'no callers',
  'never called',
  'nothing else',
  'not referenced',
  'nothing references',
];

/** Phrases that report an empty result, which needs its positive case. */
const EMPTY_OUTPUT_PHRASES = ['printed nothing', 'prints nothing', 'print nothing', 'no output', 'empty output', 'no match', 'no matches'];

/** The first words an inline code span starts with when it is a command. */
const COMMANDS = [
  'awk', 'cat', 'diff', 'find', 'gh', 'git', 'grep', 'head', 'jest', 'jq', 'ls', 'node', 'npm', 'npx', 'rg', 'sed', 'sort',
  'tail', 'test', 'tsc', 'uniq', 'wc', 'wingfoil',
];

/** The headings (level 2, the text after `## `) that open the sections `--base` reads (task-377, `bug-319`). */
const NOTES_HEADINGS = ['Execution Notes', 'Triage & Execution Notes'];
/** A suffix a notes heading may carry after its name: blanks, then `—` or `(` (task-398, `bug-563`). */
const NOTES_SUFFIX_RE = /^[ \t]+(?:—|\()/;
/** Whether the text of a level-2 heading opens a notes section: one of {@link NOTES_HEADINGS}, alone or with a suffix. */
function isNotesHeading(text) {
  return NOTES_HEADINGS.some((name) => text === name || (text.startsWith(name) && NOTES_SUFFIX_RE.test(text.slice(name.length))));
}
/** A heading of level 1 or 2, which closes a section: its level and its text. */
const SECTION_HEADING_RE = /^(#{1,2})(?:[ \t]+(.*?))?[ \t]*$/;

/** A mention of the positive case an absence claim needs. */
const POSITIVE_RE = /\bpositive\b/i;

class UsageError extends Error {}

/** `phrase` as a case-insensitive, word-bounded pattern. */
function phrasePattern(phrase) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, 'i');
}
const STATE_PATTERNS = STATE_CLAIM_PHRASES.map((phrase) => [phrase, phrasePattern(phrase)]);
const EMPTY_PATTERNS = EMPTY_OUTPUT_PHRASES.map((phrase) => [phrase, phrasePattern(phrase)]);

/** The number of inline code spans in `text` that start with a command. */
function countCommands(text) {
  let count = 0;
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    const first = match[1].trim().replace(/^\$\s+/, '').split(/\s+/)[0];
    if (COMMANDS.includes(first)) count += 1;
  }
  return count;
}

/** The text of `line` with inline code spans removed, so a phrase inside a command is not prose. */
function prose(line) {
  return line.replace(/`[^`\n]*`/g, '``');
}

/**
 * Split a Markdown text into items — `{ start, lines, notes }`, `start` 1-based, `notes` whether the item
 * lies in an Execution Notes section ({@link NOTES_HEADINGS}) — skipping the frontmatter, fenced code
 * blocks and HTML comments. A list item runs until the next item, a blank line or a heading; a table row
 * is an item of its own; a paragraph runs to the next blank line. `sections` counts the Execution Notes
 * headings met.
 */
function splitItems(text) {
  const lines = text.split('\n');
  const items = [];
  let current = null;
  let fence = null;
  let comment = false;
  let notes = false;
  let sections = 0;
  let index = 0;
  const close = () => {
    if (current !== null) items.push(current);
    current = null;
  };
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end !== -1) index = end + 1;
  }
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence !== null) {
      if (line.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (comment) {
      if (line.includes('-->')) comment = false;
      continue;
    }
    const fenceMatch = /^\s*(```|~~~)/.exec(line);
    if (fenceMatch) {
      close();
      fence = fenceMatch[1];
      continue;
    }
    if (/^\s*<!--/.test(line)) {
      close();
      if (!line.includes('-->')) comment = true;
      continue;
    }
    const heading = SECTION_HEADING_RE.exec(line);
    if (heading) {
      notes = heading[1] === '##' && isNotesHeading(heading[2] ?? '');
      if (notes) sections += 1;
    }
    if (line.trim() === '' || /^\s*#/.test(line)) {
      close();
      continue;
    }
    if (/^\s*\|/.test(line)) {
      close();
      if (!/^\s*\|[\s|:-]*$/.test(line)) items.push({ start: index + 1, lines: [line], notes });
      continue;
    }
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) {
      close();
      current = { start: index + 1, lines: [line], notes };
      continue;
    }
    if (current === null) current = { start: index + 1, lines: [], notes };
    current.lines.push(line);
  }
  close();
  return { items, sections };
}

/** The first line of `item` (1-based) whose prose matches one of `patterns`, with the phrase, or `null`. */
function firstMatch(item, patterns) {
  for (let offset = 0; offset < item.lines.length; offset += 1) {
    const text = prose(item.lines[offset]);
    for (const [phrase, pattern] of patterns) {
      if (pattern.test(text)) return { line: item.start + offset, phrase };
    }
  }
  return null;
}

/**
 * The warnings of one Markdown text, with the number of its items (`total`) and of those linted
 * (`checked`). When `lines` is given, only the items that hold one of those (1-based) lines are
 * linted — the items a change touched. With `notesOnly`, only the items of its Execution Notes sections
 * are counted and linted, and a text with no such section is `null` (task-377).
 */
function lintMarkdownItems(text, lines, notesOnly = false) {
  const warnings = [];
  const split = splitItems(text);
  if (notesOnly && split.sections === 0) return null;
  const items = notesOnly ? split.items.filter((item) => item.notes) : split.items;
  let checked = 0;
  for (const item of items) {
    if (lines !== undefined && !item.lines.some((_line, offset) => lines.has(item.start + offset))) continue;
    checked += 1;
    const whole = item.lines.join('\n');
    const commands = countCommands(whole);
    const claim = firstMatch(item, STATE_PATTERNS);
    if (claim !== null && commands === 0) {
      warnings.push({
        line: claim.line,
        kind: 'state-claim',
        message: `"${claim.phrase}" states a fact with no command in the same item (claim-evidence)`,
      });
    }
    const empty = firstMatch(item, EMPTY_PATTERNS);
    if (empty !== null && commands < 2 && !POSITIVE_RE.test(whole)) {
      warnings.push({
        line: empty.line,
        kind: 'empty-output',
        message: `"${empty.phrase}" reports an empty result with no positive case beside it (claim-evidence, absence and presence)`,
      });
    }
  }
  warnings.sort((a, b) => a.line - b.line || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  return { warnings, checked, total: items.length };
}

/**
 * The warnings of one Markdown text. When `lines` is given, only the items that hold one of those
 * (1-based) lines are linted — the items a change touched.
 */
function lintMarkdown(text, lines) {
  return lintMarkdownItems(text, lines).warnings;
}

function git(root, args) {
  return execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], {
    encoding: 'utf-8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** The static directory prefixes of the committed `memory.yaml`'s type paths (`computeMemoryContentRoots`). */
function memoryRoots(root) {
  let document;
  try {
    document = yamlLoad(git(root, ['show', `${HEAD}:${MEMORY_YAML}`]));
  } catch {
    return [];
  }
  const types = document !== null && typeof document === 'object' && document.types !== null && typeof document.types === 'object' ? document.types : {};
  const dirs = new Set();
  for (const entry of Object.values(types)) {
    const path = entry !== null && typeof entry === 'object' && typeof entry.path === 'string' ? entry.path : '';
    const brace = path.indexOf('{');
    const staticPart = brace === -1 ? path : path.slice(0, brace);
    const slash = staticPart.lastIndexOf('/');
    if (slash > 0) dirs.add(staticPart.slice(0, slash));
  }
  return [...dirs].sort();
}

/** The `.md` files under the Memory roots that `base...HEAD` added or modified, with their added lines. */
function changedDocuments(root, base) {
  const roots = memoryRoots(root);
  const names = git(root, ['diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`])
    .split('\n')
    .filter((path) => path.endsWith('.md') && roots.some((dir) => path.startsWith(`${dir}/`)))
    .sort();
  return names.map((path) => {
    const added = new Set();
    for (const line of git(root, ['diff', '--unified=0', `${base}...HEAD`, '--', path]).split('\n')) {
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!hunk) continue;
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let offset = 0; offset < count; offset += 1) added.add(start + offset);
    }
    return { path, added };
  });
}

/** Lint the given files whole, or the Memory documents `options.base...HEAD` changed. */
function lintClaims(root, options) {
  const warnings = [];
  const files = [];
  const items = { checked: 0, total: 0 };
  const add = (file, result) => {
    files.push(file);
    items.checked += result.checked;
    items.total += result.total;
    for (const warning of result.warnings) warnings.push({ file, ...warning });
  };
  if (options.base !== undefined) {
    try {
      git(root, ['rev-parse', '--verify', '--quiet', `${options.base}^{commit}`]);
    } catch {
      throw new UsageError(`--base ${options.base} is not a commit of ${root}`);
    }
    for (const { path, added } of changedDocuments(root, options.base)) {
      // Only the Execution Notes sections (task-377, bug-319): a document without one is not read.
      const result = lintMarkdownItems(git(root, ['show', `${HEAD}:${path}`]), added, true);
      if (result !== null) add(path, result);
    }
  }
  for (const file of options.files ?? []) {
    const absolute = isAbsolute(file) ? file : join(root, file);
    let text;
    try {
      text = readFileSync(absolute, 'utf-8');
    } catch {
      throw new UsageError(`cannot read ${file}`);
    }
    add(relative(root, absolute).split('\\').join('/'), lintMarkdownItems(text));
  }
  return { files, warnings, items };
}

/** The report as printed lines, in `format`. */
function formatClaimReport(report, format) {
  const lines = report.warnings.map((warning) =>
    format === 'github'
      ? `::warning file=${warning.file},line=${warning.line},title=claim-lint::${warning.kind}: ${warning.message}`
      : `${warning.file}:${warning.line}: ${warning.kind}: ${warning.message}`,
  );
  const withWarnings = new Set(report.warnings.map((warning) => warning.file)).size;
  lines.push(
    `claim lint: ${report.warnings.length} warning${report.warnings.length === 1 ? '' : 's'} in ${withWarnings} file${withWarnings === 1 ? '' : 's'} (warn-only), ` +
      `${report.files.length} file${report.files.length === 1 ? '' : 's'} read, ` +
      `${report.items.checked} of ${report.items.total} item${report.items.total === 1 ? '' : 's'} checked`,
  );
  return lines.join('\n');
}

/** The stderr line of a run that names nothing to read (`bug-330`). */
const NOTHING_READ =
  'claim lint: no --base and no file given, so nothing was read. ' +
  'Usage: node scripts/lint-claims.cjs [--root <dir>] [--base <rev>] [--format text|github] [<file>…]; ' +
  '--base <rev> reads the Memory documents <rev>...HEAD added or modified (only the items of their Execution Notes sections holding an added line), ' +
  '<file>… reads those files whole.';

function parseArgs(argv) {
  const options = { format: 'text', files: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root' || arg === '--base' || arg === '--format') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} needs a value`);
      options[arg.slice(2)] = value;
      index += 1;
    } else if (arg.startsWith('--')) {
      throw new UsageError(`unknown argument: ${arg}`);
    } else {
      options.files.push(arg);
    }
  }
  if (options.format !== 'text' && options.format !== 'github') throw new UsageError(`--format is text or github, not ${options.format}`);
  return options;
}

function main(argv) {
  try {
    const options = parseArgs(argv);
    const root = options.root ?? git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
    const report = lintClaims(root, { base: options.base, files: options.files });
    process.stdout.write(`${formatClaimReport(report, options.format)}\n`);
    if (options.base === undefined && options.files.length === 0) process.stderr.write(`${NOTHING_READ}\n`);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`error: ${message.split('\n')[0]}\n`);
    return 2;
  }
}

module.exports = { lintClaims, lintMarkdown };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
