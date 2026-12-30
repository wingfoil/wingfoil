#!/usr/bin/env node
/**
 * `npm run check:node` — the Node version the local gates and the stored coverage baselines are measured on
 * (`task-419`, `bug-596`; `spec-015` §2).
 *
 * `.nvmrc` declares it: neither the `engines.node` floor nor CI's Node. A run on another version is visible, not
 * refused: this script exits `1` on a mismatch, and `scripts/run-tests.cjs` prints one warning line before a heavy run.
 *
 * Usage: node scripts/node-version.cjs [--root <dir>]
 * Exit: 0 `node <version>, as .nvmrc declares`; 1 `error: <mismatch>`; 2 `error: .nvmrc is missing or is not a version X.Y.Z`.
 */
'use strict';

const { readFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const VERSION = /^\d+\.\d+\.\d+$/;

/** The version `<root>/.nvmrc` declares, or `null` when the file is missing or is not `X.Y.Z`. */
function declaredNode(root) {
  let text;
  try {
    text = readFileSync(join(root, '.nvmrc'), 'utf-8');
  } catch {
    return null;
  }
  const version = text.trim();
  return VERSION.test(version) ? version : null;
}

const bare = (version) => version.replace(/^v/, '');

/** `null` when the versions are equal (a leading `v` ignored), otherwise the message naming both. */
function nodeMismatch(declared, running) {
  if (bare(declared) === bare(running)) return null;
  return `this run uses Node ${bare(running)}, but .nvmrc declares ${bare(declared)}: do not compare its coverage with the stored baseline`;
}

/* istanbul ignore next -- the CLI entry point; declaredNode and nodeMismatch are the logic, tested directly. */
function main(argv) {
  const at = argv.indexOf('--root');
  const root = at >= 0 && argv[at + 1] ? resolve(argv[at + 1]) : resolve(__dirname, '..');
  const declared = declaredNode(root);
  if (declared === null) {
    process.stderr.write('error: .nvmrc is missing or is not a version X.Y.Z\n');
    return 2;
  }
  const mismatch = nodeMismatch(declared, process.versions.node);
  if (mismatch !== null) {
    process.stderr.write(`error: ${mismatch}\n`);
    return 1;
  }
  process.stdout.write(`node ${declared}, as .nvmrc declares\n`);
  return 0;
}

/* istanbul ignore next -- the CLI entry point. */
if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { declaredNode, nodeMismatch };
