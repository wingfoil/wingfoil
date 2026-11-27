/**
 * task-368 AC 5 (W1-R14, W1-R2; approver rulings D5, D10: red-first) — the packaging note for mcpd and the Docker MCP
 * Gateway in `docs/user-guide.md` §9.1: how to configure the gateway to expose the Tools that are not approver-gated,
 * and that the server itself keeps serving every Tool.
 *
 * Pinned by phrase, not whole (design, AC 5):
 *
 * - §9.1 no longer says the server has "no Tools", nor that what it exposes is "all **read-only**" (D5: the stale
 *   0.3 paragraph and table header are corrected in the same change);
 * - §9.1 holds a `####` subsection whose heading names mcpd or the Docker MCP Gateway, and whose text names both;
 * - the subsection says to hide the four always-gated Tools: a line of it containing the word "hide" names, in
 *   backticks, each of `memory.amend`, `memory.approve`, `memory.reject` and `workflow.rekey`;
 * - the Tools it says to expose are listed in a fenced block of the subsection (the gateway's configuration), whose
 *   Tool names are exactly `createMcpServer`'s `tools/list` minus those four — `workflow.finalize`,
 *   `workflow.adopt` and `agent.execute` among them (D5: they refuse only their gated calls);
 * - it states that the server keeps serving every Tool (W1-R2: the gateway's filter is a convenience, the refusal is
 *   the safeguard);
 * - every Tool name the subsection spells is one the server lists.
 *
 * Red until green writes the note: §9.1 still says "The server has **no Tools**". Deterministic: the committed text
 * and the in-process server's `tools/list` on a fixed fixture.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildL0Repo } from '../core/helpers/l0-fixture';
import { connectProductionTools } from '../mcp/helpers/production-tools';
import { removeTempDir } from '../storage/helpers/git-fixture';
import { markdownSection } from './support/enumeration-parity';

const REPO_ROOT = join(__dirname, '..', '..');
const GUIDE = readFileSync(join(REPO_ROOT, 'docs', 'user-guide.md'), 'utf-8');

/** The four Tools approver-gated in every form (`spec-018` §0, §3.1), which the note says to hide. */
const HIDDEN = ['memory.amend', 'memory.approve', 'memory.reject', 'workflow.rekey'];

/**
 * A Tool name as `spec-004` §4.1 spells it: `<module>.<verb>`, for the five modules that hold mutating operations — a
 * file name such as `dna.yaml` or `memory.yaml` is not one.
 */
const TOOL_NAME = /\b(?:agent|directive|dna|memory|workflow)\.(?!(?:ya?ml|json|md|toml)\b)[a-z]+\b/g;

function toolNames(text: string): string[] {
  return [...new Set(text.match(TOOL_NAME) ?? [])].sort();
}

/** §9.1 of the user guide, its subsections included. */
function section91(): string {
  return markdownSection(GUIDE, /^### 9\.1 /);
}

/** The `####` subsection of §9.1 on the gateways. */
function gatewayNote(): string {
  return markdownSection(section91(), /^#### .*(?:mcpd|Docker MCP Gateway)/i);
}

/** The bodies of the fenced blocks of `text`. */
function fencedBodies(text: string): string[] {
  return [...text.matchAll(/^\s*(```|~~~)[^\n]*\n([\s\S]*?)^\s*\1\s*$/gm)].map((match) => match[2] ?? '');
}

let served: string[];
beforeAll(async () => {
  const root = buildL0Repo();
  try {
    const client = await connectProductionTools(root, {});
    served = (await client.listTools()).tools.map((tool) => tool.name).sort();
    await client.close();
  } finally {
    removeTempDir(root);
  }
}, 60_000);

describe('task-368 AC 5 — docs/user-guide.md §9.1 is current for 0.4 (D5)', () => {
  it('§9.1 no longer says the server has no Tools, nor that it exposes only read-only things', () => {
    const text = section91();
    expect(text).not.toMatch(/no Tools/);
    expect(text).not.toContain('all **read-only**');
  });
});

describe('task-368 AC 5 — the packaging note for mcpd and the Docker MCP Gateway (W1-R14, W1-R2)', () => {
  it('§9.1 has a #### subsection naming mcpd and the Docker MCP Gateway', () => {
    const note = gatewayNote();
    expect(note).toMatch(/\bmcpd\b/);
    expect(note).toMatch(/Docker MCP Gateway/i);
  });

  it('a line of the note says to hide memory.amend, memory.approve, memory.reject and workflow.rekey', () => {
    const lines = gatewayNote()
      .split('\n')
      .filter((line) => /\bhide\b/i.test(line));
    const named = new Set(lines.flatMap((line) => [...line.matchAll(/`([^`\n]+)`/g)].map(([, span]) => span ?? '')));
    expect(HIDDEN.filter((tool) => !named.has(tool))).toEqual([]);
  });

  it('a fenced configuration block of the note exposes exactly the served Tools minus the four', () => {
    const expose = served.filter((tool) => !HIDDEN.includes(tool));
    expect(expose).toEqual(expect.arrayContaining(['agent.execute', 'workflow.adopt', 'workflow.finalize']));
    expect(fencedBodies(gatewayNote()).map(toolNames)).toContainEqual(expose);
  });

  it('it states that the server keeps serving every Tool', () => {
    expect(gatewayNote()).toMatch(/server[^.]*\b(?:keeps|still)\b[^.]*\bevery Tool\b/i);
  });

  it('every Tool name the note spells is one the server lists', () => {
    const note = gatewayNote();
    expect(toolNames(note).filter((tool) => !served.includes(tool))).toEqual([]);
    expect(toolNames(note).length).toBeGreaterThan(0);
  });
});
