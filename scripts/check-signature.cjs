#!/usr/bin/env node
/**
 * The signature check over this repository's commits (`dl-248`; task-429 AC 9, its design gate of 2026-12-21, D4 and
 * D5 (b)): every commit from the adoption of the one commit signature carries it (`git-conventions` §7). The rule is
 * the shared one, as the script runner's maintainers sent it; this script holds it as sent and adds only the reading of
 * this repository's identities. Read-only.
 *
 * **Usage.** `node scripts/check-signature.cjs --since <rev>`, run in the repository it checks: it judges every commit
 * of `git rev-list --ancestry-path <rev>..HEAD`, the descendants of `<rev>` that `HEAD` reaches (`<rev>` itself is not
 * judged). A commit made in parallel on another branch and merged in later, which is no descendant of `<rev>`, is not
 * judged: it may carry the signature of before the adoption. `config/runner.yaml` `sync_checks` runs it before every
 * push the approver makes with `sync.mjs`, the adoption commit as `<rev>`.
 *
 * **The identities** are read from the checked repository's `.wingfoil/dna.yaml`, never written here: the machine
 * account is the address of the `team.agents` entry `Claude Code`; the approvers are the `team.members` entries whose
 * `roles` hold `approver`.
 *
 * **The rule**, one finding per clause a commit breaks:
 * - `author`: the commit's author is an approver (by address) or a `team.agents` entry on the machine account (by name
 *   and address): the script runner's own commits are authored by a tool entry.
 * - `pair`: a `Co-Authored-By:` line goes with an `AI-Model:` line, and the reverse; never half a pair.
 * - `co-author`: every `Co-Authored-By:` names a `team.agents` entry on the machine account, by name and address.
 * - `approval`: a commit with an `Approver:` line (an approval act) carries no agent pair.
 *
 * **Output.** Every commit conforms: nothing printed, exit 0. Otherwise one line per finding on stdout,
 * `<sha> <reason>` with the sha's first 12 characters, and exit 1. A wrong command line, a `<rev>` git cannot resolve,
 * or a `dna.yaml` without the machine account's entry or an approver: a message on stderr, exit 2.
 *
 * Deterministic: the commits in `git rev-list --ancestry-path` order, no clock, no network.
 */
'use strict';

const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { load } = require('js-yaml');

/** The `team.agents` entry whose address is the machine account. */
const MACHINE_ENTRY = 'Claude Code';

/** Print `message` on stderr and exit 2. */
function usage(message) {
  process.stderr.write(`check-signature: ${message}\n`);
  process.exit(2);
}

/** Run git in the current directory; null when it fails. */
function git(args) {
  const run = spawnSync('git', args, { encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024 });
  return run.status === 0 ? run.stdout : null;
}

/** The value of `--since`, in either form `--since <rev>` or `--since=<rev>`. */
function sinceArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--since') return argv[i + 1] ?? null;
    if (arg.startsWith('--since=')) return arg.slice('--since='.length);
  }
  return null;
}

/** The machine account's address and the approvers' addresses (lower case), from `.wingfoil/dna.yaml`. */
function identities() {
  let dna;
  try {
    dna = load(readFileSync(join(process.cwd(), '.wingfoil', 'dna.yaml'), 'utf-8'));
  } catch (error) {
    usage(`cannot read .wingfoil/dna.yaml (${error.message})`);
  }
  const team = (dna && dna.team) || {};
  const agents = Array.isArray(team.agents) ? team.agents : [];
  const members = Array.isArray(team.members) ? team.members : [];
  const machine = agents.find((agent) => agent && agent.name === MACHINE_ENTRY);
  if (!machine || typeof machine.email !== 'string') usage(`dna.yaml team.agents has no entry '${MACHINE_ENTRY}' with an email`);
  const machineEmail = machine.email.toLowerCase();
  const tools = agents
    .filter((agent) => agent && typeof agent.name === 'string' && typeof agent.email === 'string' && agent.email.toLowerCase() === machineEmail)
    .map((agent) => agent.name);
  const approvers = members
    .filter((member) => member && typeof member.email === 'string' && Array.isArray(member.roles) && member.roles.includes('approver'))
    .map((member) => member.email.toLowerCase());
  if (approvers.length === 0) usage('dna.yaml team.members has no entry with the approver role');
  return { machineEmail, tools, approvers };
}

/** Whether `name <email>` is a tool entry on the machine account. */
function isTool(ids, name, email) {
  return email.toLowerCase() === ids.machineEmail && ids.tools.includes(name);
}

/** The findings of one commit, each a reason. */
function findings(ids, commit) {
  const out = [];
  const email = commit.authorEmail.toLowerCase();
  if (!ids.approvers.includes(email) && !isTool(ids, commit.authorName, commit.authorEmail)) {
    out.push(`author ${commit.authorName} <${commit.authorEmail}> is neither an approver nor a team.agents entry on the machine account`);
  }
  const lines = commit.body.split('\n').filter((line) => !line.startsWith('#'));
  const coAuthors = lines.filter((line) => /^co-authored-by:/i.test(line));
  const models = lines.filter((line) => /^ai-model:/i.test(line));
  if (coAuthors.length > 0 && models.length === 0) out.push('half pair: Co-Authored-By: without AI-Model:');
  if (models.length > 0 && coAuthors.length === 0) out.push('half pair: AI-Model: without Co-Authored-By:');
  for (const line of coAuthors) {
    const value = line.replace(/^co-authored-by:\s*/i, '').trim();
    const match = /^(.+?)\s*<([^<>\s]+)>$/.exec(value);
    if (!match || !isTool(ids, match[1], match[2])) out.push(`co-author ${value} is not a team.agents entry on the machine account`);
  }
  if (lines.some((line) => line.startsWith('Approver:')) && (coAuthors.length > 0 || models.length > 0)) {
    out.push('an approval commit (Approver: line) carries the agent pair');
  }
  return out;
}

function main() {
  const since = sinceArg(process.argv.slice(2));
  if (!since) usage('usage: node scripts/check-signature.cjs --since <rev>');
  const base = git(['rev-parse', '--verify', '--quiet', `${since}^{commit}`]);
  if (base === null) usage(`--since ${since}: not a commit of this repository`);
  const ids = identities();
  const log = git(['log', '--no-show-signature', '--ancestry-path', '--format=%H%x00%an%x00%ae%x00%B%x1e', `${base.trim()}..HEAD`]);
  if (log === null) usage('git log failed');
  const report = [];
  for (const record of log.split('\x1e')) {
    const [sha, authorName, authorEmail, body] = record.replace(/^\n/, '').split('\x00');
    if (!sha || body === undefined) continue;
    for (const reason of findings(ids, { authorName, authorEmail, body })) report.push(`${sha.slice(0, 12)} ${reason}`);
  }
  if (report.length > 0) {
    process.stdout.write(`${report.join('\n')}\n`);
    process.exit(1);
  }
}

main();
