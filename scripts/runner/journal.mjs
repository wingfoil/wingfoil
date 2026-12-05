#!/usr/bin/env node
// The run journal, read (1.2.10): what each launch was (harness, model, use, tools, MCP, outcome), the
// WingFoil commands the runner ran, and the last loop's balance. Read-only; the journal lives beside
// the ledger in the state folder (lib.journalDir), each day older than journal.compress_days kept as
// archive/<day>.tar.gz, read here too.
// Usage: node scripts/runner/journal.mjs --line <line> [--since <YYYY-MM-DD>] [--step <run id>] [--commands] [--json] [--config <file>]
//   --step      one launch in full (its run.json)
//   --commands  the WingFoil commands of each run, with their exit codes
//   --json      the same, as JSON
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lib from './lib.mjs';
import { versionLine } from '../lib/version.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name) => { const at = process.argv.indexOf(name); return at === -1 ? null : process.argv[at + 1]; };
const JSON_OUT = process.argv.includes('--json');
// What an agent wrote (Memory ids and refs in the CLI's arguments, step keys, the model it reported) reaches the
// approver's terminal only as plain text, one line (1.2.11, UI B-1); --json and --step keep it as JSON.
const safe = (v) => lib.plainText(v).replace(/[\t\n]+/g, ' ');
const lineName = arg('--line');
if (!lineName) { console.error('usage: journal.mjs --line <line> [--since <YYYY-MM-DD>] [--step <run id>] [--commands] [--json]'); process.exit(3); }
const since = arg('--since') ?? '0000-00-00';
if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) { console.error('journal: --since takes YYYY-MM-DD'); process.exit(3); }
const config = lib.readConfig(arg('--config') ?? join(REPO, 'config/runner.yaml'));
const home = lib.expandHome(config.paths?.runner) ?? REPO;
const project = JSON.parse(readFileSync(join(home, 'package.json'), 'utf8')).name;
const root = lib.journalDir({ project, line: lineName });
if (!existsSync(root)) { console.error(`journal: no journal for line ${lineName} yet (${root})`); process.exit(10); }

// The days as folders, then the archived ones, unpacked in a private temporary folder.
const days = [];
const scratch = mkdtempSync(join(tmpdir(), `${lib.MARK}-journal-`));
try {
  for (const name of readdirSync(root).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n) && n >= since)) days.push({ day: name, dir: join(root, name) });
  const archive = join(root, 'archive');
  if (existsSync(archive)) {
    for (const name of readdirSync(archive).filter((n) => /^\d{4}-\d{2}-\d{2}(-\d+)?\.tar\.gz$/.test(n) && n.slice(0, 10) >= since)) {
      const out = join(scratch, name);
      spawnSync('mkdir', ['-p', out]);
      if (spawnSync('tar', ['-xzf', join(archive, name), '-C', out, '--no-same-owner']).status === 0) days.push({ day: name.slice(0, 10), dir: join(out, name.slice(0, 10)) });
    }
  }
  days.sort((a, b) => a.day.localeCompare(b.day));
  const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
  const steps = [];
  const runs = [];
  const loops = [];
  for (const { dir } of days) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith('step-')) { const r = readJson(join(dir, name, 'run.json')); if (r) steps.push(r); }
      else if (name.startsWith('run-') && name.endsWith('.json')) { const r = readJson(join(dir, name)); if (r) runs.push(r); }
      else if (name.startsWith('loop-') && name.endsWith('.jsonl')) loops.push(readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean));
    }
  }

  const stepId = arg('--step');
  if (stepId) {
    const one = steps.find((s) => s.run === stepId);
    if (!one) { console.error(`journal: no launch ${stepId} on line ${lineName}`); process.exitCode = 10; }
    else console.log(JSON.stringify(one, null, 2));
  } else if (process.argv.includes('--commands')) {
    // The WingFoil CLI as the runner runs it: npx … wingfoil, or node …/wingfoil/…cli.js; never git or the agent.
    const wingfoil = (c) => !['git', 'timeout'].includes(c.command) && [c.command, ...c.args.slice(0, 3)].some((w) => /(^|\/)wingfoil$|\/wingfoil\/.*cli\.js$/.test(w));
    const rows = runs.map((r) => ({ run: r.started, exit: r.exit, launched: r.launched?.step ?? null, commands: r.commands.filter(wingfoil).map((c) => ({ at: c.at, args: c.args.filter((a) => a !== '--no-install').join(' '), status: c.status, ms: c.ms })) }));
    if (JSON_OUT) console.log(JSON.stringify(rows, null, 2));
    else {
      console.log(versionLine());
      for (const r of rows) {
        console.log(`${safe(r.run)} exit ${safe(r.exit)}${r.launched ? `, launched ${safe(r.launched)}` : ''}`);
        for (const c of r.commands) console.log(`  ${lib.logStamp(new Date(c.at)).slice(11, 19)} [${safe(c.status)}] ${safe(c.args)} (${safe(c.ms)} ms)`);
      }
    }
  } else {
    // In time order (1.2.12, UI): the folders sort by run name, which groups a task's steps instead of following the day.
    steps.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const reported = (m) => (m?.reported && m.reported !== lib.NOT_REPORTED ? m.reported : null);
    const table = steps.map((s) => ({
      run: s.run, at: s.at, step: s.step.key, adapter: s.harness.adapter, result: s.outcome.result,
      // Codex's --json stream names no model (0.171.0): the adapter's own, marked as such (1.2.12, UI).
      // A script step launches no model; records before 1.2.12 still carry the adapter's expected one.
      model: reported(s.model) ?? (s.model?.expected && s.harness.adapter !== 'script' ? `${s.model.expected} (expected)` : lib.NOT_REPORTED),
      // Tools and MCP calls are counted from an event stream only: Claude's stream-json or Codex's --json. Claude's
      // `--output-format json` has a final result and nothing else (streamSummary labels it claude-json), and a script
      // step has no stream: their count is unknown, not 0 (1.2.12, UI; 1.2.13, #95: 1.2.12 counted any labelled format).
      counted: lib.EVENT_STREAMS.includes(s.stream?.format),
      minutes: Math.round((s.use.duration_ms ?? 0) / 600) / 100, tokens: s.use.tokens, weighted_m: Number((lib.weightedTokens(s.use.tokens ?? {}) / 1e6).toFixed(2)),
      cost_usd: s.use.cost_usd, turns: s.use.turns, tools: Object.values(s.stream.tools ?? {}).reduce((a, b) => a + b, 0),
      mcp: Object.values(s.stream.mcp ?? {}).reduce((a, m) => a + m.calls, 0), mcp_errors: Object.values(s.stream.mcp ?? {}).reduce((a, m) => a + m.errors, 0),
      errors: (s.stream.errors ?? []).length, denials: (s.stream.denials ?? []).length,
    }));
    const last = loops.at(-1) ?? [];
    const balance = last.filter((e) => e.kind === 'end');
    if (JSON_OUT) console.log(JSON.stringify({ line: lineName, steps: table, last_loop: last }, null, 2));
    else {
      console.log(versionLine());
      console.log(`journal of ${safe(project)} line ${safe(lineName)}: ${steps.length} launch(es), ${runs.length} run(s), ${loops.length} loop(s) since ${since}`);
      for (const t of table) console.log(`${lib.logStamp(new Date(t.at)).slice(0, 16)} ${safe(t.run)} ${safe(t.step)} ${safe(t.adapter)} ${safe(t.model)} → ${safe(t.result)} ${t.minutes} min, ${t.weighted_m} M tokens${t.cost_usd != null ? `, $${safe(t.cost_usd)}` : ''}${t.turns != null ? `, ${safe(t.turns)} turns` : ''}, ${t.counted ? `${t.tools} tools, ${t.mcp} MCP${t.mcp_errors ? ` (${t.mcp_errors} failed)` : ''}` : 'tools n/a (no event stream)'}${t.errors ? `, ${t.errors} errors` : ''}${t.denials ? `, ${t.denials} denied` : ''}`);
      for (const e of balance) console.log(`last loop: ended ${safe(e.why ?? 'end')}, ${e.launches?.length ?? 0} launch(es); left: ${(e.classes ?? []).map((c) => `${safe(c.step)} ${safe(c.kind)}`).join(', ') || 'nothing'}`);
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
