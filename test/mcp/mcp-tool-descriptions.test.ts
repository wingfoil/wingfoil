/**
 * task-404 AC 3 (`bug-558`; design gate rulings D1 (a), D2 (a); `spec-004` §4.3 as revised, `spec-018` §3.1) — a Tool
 * whose operation needs the approver says so in its description, so an agent reading `tools/list` knows a call never
 * succeeds. Black-box, over the production server (`createMcpServer`) with a real `Client`:
 *
 * - red-first: the six descriptions of the design table, whole; and the operations that declare `approverGated` are
 *   exactly those of `GATED_CASES` (`spec-018` T-9);
 * - characterization: the other sixteen descriptions keep `<module> <verb> (mutating)`.
 *
 * Deterministic: a fixed fixture, fixed names.
 */
import { CORE_MODULES } from '../../src/core';
import { deriveVerb, enumerateOperations } from '../../src/core/registry';
import { buildL0Repo, GATED_CASES } from '../core/helpers/l0-fixture';
import { removeTempDir } from '../storage/helpers/git-fixture';
import { ALL_TOOLS, connectProductionTools } from './helpers/production-tools';

const REFUSAL = 'a call through MCP never succeeds, E_AGENT_CONTEXT';

const GATED_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'memory.approve': `memory approve (mutating; approver only: ${REFUSAL})`,
  'memory.reject': `memory reject (mutating; approver only: ${REFUSAL})`,
  'memory.amend': `memory amend (mutating; approver only: ${REFUSAL})`,
  'workflow.rekey': `workflow rekey (mutating; approver only: ${REFUSAL})`,
  'workflow.finalize': `workflow finalize (mutating; approver only on a phase that declares approval:, where ${REFUSAL})`,
  'workflow.adopt': `workflow adopt (mutating; approver only with plan and apply, where ${REFUSAL})`,
};

describe('task-404 AC 3 — the Tools of approver-gated operations say so (bug-558)', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));

  async function descriptions(): Promise<Record<string, string | undefined>> {
    const root = buildL0Repo();
    roots.push(root);
    const client = await connectProductionTools(root, {});
    const { tools } = await client.listTools();
    await client.close();
    return Object.fromEntries(tools.map((tool) => [tool.name, tool.description]));
  }

  it.each(Object.entries(GATED_DESCRIPTIONS))('%s: the description names the approver and the refusal', async (name, expected) => {
    expect((await descriptions())[name]).toBe(expected);
  }, 60_000);

  it('the other seventeen Tools keep `<module> <verb> (mutating)` (characterization)', async () => {
    const listed = await descriptions();
    const others = ALL_TOOLS.filter((name) => !(name in GATED_DESCRIPTIONS));
    expect(others).toHaveLength(17);
    expect(Object.fromEntries(others.map((name) => [name, listed[name]]))).toEqual(
      Object.fromEntries(others.map((name) => [name, `${name.replace('.', ' ')} (mutating)`])),
    );
  }, 60_000);

  it('the operations that declare approverGated are exactly the six of GATED_CASES (spec-018 T-9)', () => {
    const declared = enumerateOperations(CORE_MODULES)
      .filter(({ operation }) => (operation as { approverGated?: unknown }).approverGated !== undefined)
      .map(({ module, operation }) => `${module.name}.${deriveVerb(module.name, operation.name)}`)
      .sort();
    const gated = GATED_CASES.map((gatedCase) => `${gatedCase.args[0] as string}.${gatedCase.args[1] as string}`).sort();
    expect(declared).toEqual(gated);
  });

  it('a declaration only describes: `{}` for always-gated, a `when` text for the conditional two', () => {
    const byName = new Map(
      enumerateOperations(CORE_MODULES).map(({ module, operation }) => [
        `${module.name}.${deriveVerb(module.name, operation.name)}`,
        (operation as { approverGated?: { when?: string } }).approverGated,
      ]),
    );
    expect(byName.get('memory.approve')).toEqual({});
    expect(byName.get('memory.reject')).toEqual({});
    expect(byName.get('memory.amend')).toEqual({});
    expect(byName.get('workflow.rekey')).toEqual({});
    expect(byName.get('workflow.finalize')).toEqual({ when: 'on a phase that declares approval:' });
    expect(byName.get('workflow.adopt')).toEqual({ when: 'with plan and apply' });
  });
});
