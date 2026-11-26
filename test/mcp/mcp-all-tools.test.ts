/**
 * task-368 AC 1 (P5.2.3, REQ-SYS-05, REQ-INT-03; `spec-004` §4.1–§4.3, `spec-014` §3 as amended, `spec-018` §1.2, §3.2;
 * W1-R4; approver rulings D1–D15 at the design gate) — the PRODUCTION server (`createMcpServer`, the server
 * `wingfoil mcp` starts) serves the Tool of every `mutates: true` operation of `CORE_MODULES`, derived with no
 * per-operation registration, over the SDK's in-memory transport with a real `Client`.
 *
 * - `tools/list` names the twenty-two Tools of `spec-004` §4.1 in the order it gives them ({@link ALL_TOOLS}), which
 *   are exactly the `<module>.<verb>` of the mutating operations `enumerateOperations(CORE_MODULES)` yields (the
 *   bijection, REQ-SYS-05), each with the input schema `deriveToolInputSchema` gives its operation;
 * - one success per module the server did not serve before (`dna`, `directive`, `workflow`; `agent` is
 *   `test/mcp/mcp-agent-execute-tool.test.ts`): `isError` falsy and the commits equal — subject, paths and message,
 *   `WingFoil-Version:` excepted — to those the compiled CLI writes for the same arguments on a twin fixture under
 *   `WINGFOIL_AGENT=Claude`, the final paragraph carrying `Co-Authored-By: Claude <noreply@anthropic.com>` once;
 * - each of the six approver-gated commands of `spec-018` §3.1 (`GATED_CASES`), its CLI arguments mapped to Tool
 *   arguments by the schema's names (`spec-004` §4.3: the positional first, then the options, then the flags), is an
 *   `isError` result whose text is `spec-018` §3.2's refusal naming marker row 5 and whose `structuredContent` is
 *   `{ error, hint }`, with `HEAD`, the index and the tree unchanged.
 *
 * Fixtures: `buildAttributionRepo` (`test/core/helpers/attribution-fixture.ts`) for the successes — the invocations
 * of `test/cli/agent-attribution.integration.test.ts`'s `ATTRIBUTED_CASES`, which succeed there on the CLI —, and
 * `buildL0Repo` with `GATED_CASES` (`test/core/helpers/l0-fixture.ts`) for the refusals.
 *
 * Red until green: the server serves the seven `memory.*` Tools only, so `tools/list` lacks fifteen names and every
 * other call is `Tool <name> not found`. Deterministic: fixed fixtures, fixed identity, explicit server environments.
 */
import { CORE_MODULES } from '../../src/core';
import { deriveToolInputSchema, deriveVerb, enumerateOperations } from '../../src/core/registry';
import { buildAttributionRepo } from '../core/helpers/attribution-fixture';
import { agentContextRefusal, buildL0Repo, GATED_CASES } from '../core/helpers/l0-fixture';
import { git, removeTempDir } from '../storage/helpers/git-fixture';
import {
  ALL_TOOLS,
  commitsSince,
  commitView,
  connectProductionTools,
  finalParagraph,
  gitState,
  MCP_MARKER_PHRASE,
  messageOf,
  runCli,
} from './helpers/production-tools';

const TIMEOUT_MS = 60_000;

const CLAUDE_LINE = 'Co-Authored-By: Claude <noreply@anthropic.com>';

/** The first text content of a Tool result. */
function textOf(result: unknown): string | undefined {
  const content = (result as { content?: ReadonlyArray<{ type: string; text?: string }> }).content;
  return content?.[0]?.text;
}

/** Every `mutates: true` operation of `CORE_MODULES`, with its Tool name. */
function mutatingOperations(): Array<{ name: string; operation: Parameters<typeof deriveToolInputSchema>[0] }> {
  return enumerateOperations(CORE_MODULES)
    .filter(({ operation }) => operation.mutates)
    .map(({ module, operation }) => ({ name: `${module.name}.${deriveVerb(module.name, operation.name)}`, operation }));
}

/**
 * A CLI invocation (`<noun> <verb> …`) as Tool arguments, by the names of the operation's derived schema
 * (`spec-004` §4.3): `--<name> <value>` for a string property, `--<name>` for a boolean one, and the bare token for
 * the positional, which is the schema's first property.
 */
function toolArguments(args: readonly string[]): { tool: string; arguments: Record<string, unknown> } {
  const tool = `${args[0] as string}.${args[1] as string}`;
  const operation = mutatingOperations().find((candidate) => candidate.name === tool)?.operation;
  if (operation === undefined) throw new Error(`no mutating operation derives ${tool}`);
  const schema = deriveToolInputSchema(operation) as { properties?: Record<string, { type?: string }> };
  const properties = schema.properties ?? {};
  const out: Record<string, unknown> = {};
  const rest = args.slice(2);
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index] as string;
    if (token.startsWith('--')) {
      const name = token.slice(2);
      const type = properties[name]?.type;
      if (type === 'boolean') out[name] = true;
      else if (type === 'string') {
        out[name] = rest[index + 1];
        index += 1;
      } else throw new Error(`${tool}: the schema has no property ${name}`);
    } else {
      const positional = Object.keys(properties)[0];
      if (positional === undefined) throw new Error(`${tool}: the schema has no positional for ${token}`);
      out[positional] = token;
    }
  }
  return { tool, arguments: out };
}

describe('task-368 AC 1 — the production server serves the Tool of every mutating operation of CORE_MODULES (W1-R4)', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));
  function l0(): string {
    const root = buildL0Repo();
    roots.push(root);
    return root;
  }

  it('tools/list names the twenty-two Tools of spec-004 §4.1, in order', async () => {
    const client = await connectProductionTools(l0(), {});
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.map((tool) => tool.name)).toEqual([...ALL_TOOLS]);
  });

  it('tools/list is in bijection with the mutating operations of enumerateOperations(CORE_MODULES) (REQ-SYS-05)', async () => {
    const client = await connectProductionTools(l0(), {});
    const { tools } = await client.listTools();
    await client.close();
    const derived = mutatingOperations().map(({ name }) => name);
    expect(derived).toHaveLength(22);
    expect(tools.map((tool) => tool.name).sort()).toEqual([...derived].sort());
  });

  it('each listed Tool\'s inputSchema equals deriveToolInputSchema of its operation', async () => {
    const client = await connectProductionTools(l0(), {});
    const { tools } = await client.listTools();
    await client.close();
    for (const { name, operation } of mutatingOperations()) {
      const tool = tools.find((candidate) => candidate.name === name);
      expect({ name, inputSchema: tool?.inputSchema }).toEqual({ name, inputSchema: deriveToolInputSchema(operation) });
    }
  });
});

describe('task-368 AC 1 — one success per newly served module, its commits equal to the CLI\'s under WINGFOIL_AGENT=Claude', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));
  function attributionRepo(): string {
    const root = buildAttributionRepo();
    roots.push(root);
    return root;
  }

  /** The commits `root` gained after `before`, oldest first, as {@link commitView} reads them. */
  function commitsAfter(root: string, before: string): Array<ReturnType<typeof commitView>> {
    const shas = git(root, ['rev-list', '--reverse', `${before}..HEAD`]).split('\n').filter((line) => line.length > 0);
    return shas.map((sha) => commitView(root, sha));
  }

  it.each<[string, readonly string[]]>([
    ['dna.set', ['dna', 'set', 'modules.core.path', '--value', 'src/kernel']],
    ['directive.create', ['directive', 'create', '--name', 'lint-rules']],
    ['workflow.create', ['workflow', 'create', 'probe-flow', '--kind', 'main']],
    ['workflow.start', ['workflow', 'start', 'report']],
  ])(
    '%s: isError falsy, the commits the CLI writes for the same arguments (WingFoil-Version: excepted), Co-Authored-By: Claude once in the final paragraph',
    async (tool, cliArgs) => {
      const root = attributionRepo();
      const twin = attributionRepo();
      const before = gitState(root).head;
      const twinBefore = gitState(twin).head;
      const mapped = toolArguments(cliArgs);
      expect(mapped.tool).toBe(tool);
      const client = await connectProductionTools(root, { WINGFOIL_AGENT: 'Claude' });

      const result = await client.callTool({ name: tool, arguments: mapped.arguments });
      await client.close();

      expect({ isError: result.isError ?? false, text: result.isError === true ? textOf(result) : undefined }).toEqual({ isError: false, text: undefined });
      expect(commitsSince(root, before)).toBeGreaterThanOrEqual(1);
      const message = messageOf(root);
      expect(finalParagraph(message).filter((line) => line === CLAUDE_LINE)).toEqual([CLAUDE_LINE]);
      expect(message.match(/^Co-Authored-By:/gim)).toHaveLength(1);

      const cli = runCli(twin, cliArgs, { WINGFOIL_AGENT: 'Claude' });
      expect({ status: cli.status, stderr: cli.stderr }).toEqual({ status: 0, stderr: '' });
      expect(commitsAfter(root, before)).toEqual(commitsAfter(twin, twinBefore));
    },
    TIMEOUT_MS,
  );
});

describe('task-368 AC 1 — the six approver-gated commands refuse over MCP with E_AGENT_CONTEXT, nothing written (spec-018 §3.1–§3.2)', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach(removeTempDir));

  it('GATED_CASES are the six commands of spec-018 §3.1, each mapped to a served Tool name', () => {
    expect(GATED_CASES.map((gated) => toolArguments(gated.args).tool)).toEqual([
      'memory.approve',
      'memory.reject',
      'memory.amend',
      'workflow.finalize',
      'workflow.adopt',
      'workflow.rekey',
    ]);
  });

  it.each(GATED_CASES.map((gated) => [gated.command, gated] as const))(
    '%s: isError, the §3.2 text naming the MCP marker, structuredContent {error, hint}, HEAD, index and tree unchanged',
    async (command, gated) => {
      const root = buildL0Repo();
      roots.push(root);
      gated.prepare?.(root);
      const before = gitState(root);
      const { tool, arguments: args } = toolArguments(gated.args);
      const client = await connectProductionTools(root, {});

      const result = await client.callTool({ name: tool, arguments: args });
      await client.close();

      const refusal = agentContextRefusal(command, MCP_MARKER_PHRASE);
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text: refusal.error }]);
      expect(result.structuredContent).toEqual({ error: refusal.error, hint: refusal.hint });
      expect(gitState(root)).toEqual(before);
    },
    TIMEOUT_MS,
  );
});
