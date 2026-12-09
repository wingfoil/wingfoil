#!/usr/bin/env node
// Bound checks tests-red / tests-green (severity reject): `npm test` fails (red) or passes
// (green); with no test script yet, red runs `node --test`. Usage: node scripts/checks/tests.mjs --expect red|green
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verdict, fail, versionLine } from '../lib/memory.mjs';

console.log(versionLine());

const at = process.argv.indexOf('--expect');
const expect = at === -1 ? null : process.argv[at + 1];
if (expect !== 'red' && expect !== 'green') fail('pass --expect red or --expect green');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
if (!pkg.scripts?.test) {
  // The task that creates the test script creates it in green (1.2.16): its red runs node's own runner, which finds
  // the usual test files (*.test.js, test/**). Red passes when they fail; no test file at all is exit 0 and rejects.
  if (expect === 'red') {
    const node = spawnSync(process.execPath, ['--test'], { stdio: 'inherit' });
    verdict(node.status === 0 ? ['package.json has no test script, and node --test passes (or finds no test file): red expects the new tests to fail'] : [], 'no test script yet, and node --test fails, as red expects');
  }
  verdict(['package.json has no test script, so the tests cannot be green'], '');
}
const run = spawnSync('npm', ['test', '--silent'], { stdio: 'inherit' });
const passed = run.status === 0;
if (expect === 'green') verdict(passed ? [] : [`npm test failed (exit ${run.status})`], 'npm test passes');
verdict(passed ? ['npm test passes: red expects the new tests to fail'] : [], 'npm test fails, as red expects');
