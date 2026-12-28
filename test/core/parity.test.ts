/**
 * THE REQ-SYS-05 parity test (task-006's Acceptance Criteria, verbatim fit criterion): "Every
 * state-mutating operation available in the CLI is reachable via an MCP tool and vice versa; an
 * automated parity test enumerates both surfaces and reports 0 unmatched operations."
 *
 * This builds the REAL `src/cli` Commander program and the REAL `src/mcp` McpServer from a
 * `CoreModule[]` registry via the actual registrar functions (not a hand-maintained duplicate
 * list), enumerates what each surface *actually* registered (Commander's own `.commands` tree; the
 * MCP SDK's own `tools/list` over a real connected `Client`), and diffs them. Per spec-006 §4.3,
 * this is a *regression guard* — parity holds structurally because both registrars iterate the same
 * `CoreModule[]` array (§4.1-4.2) — so this test's real job is catching a future registrar bypassing
 * that array, not manufacturing parity itself.
 *
 * Two registries are exercised:
 *  1. A fixture registry with a representative mix of mutating + read-only operations across two
 *     modules — coverage of the mechanism that does not depend on what production registers.
 *  2. The real production `CORE_MODULES` (`src/core/index.ts`) — the regression guard itself: every
 *     operation it declares `mutates: true` is checked against both surfaces, and the expected
 *     lists the assertions compare against are the roster (the titles name the property, not the
 *     roster, so a new mutating operation cannot make them stale — bug-045, dl-121 T1).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { buildCliCommands, listRegisteredCliCommands } from '../../src/cli/registrar';
import { CORE_MODULES } from '../../src/core';
import { computeParityDiff, deriveVerb, type CoreModule } from '../../src/core/registry';
import { coreErr, coreOk } from '../../src/core/types';
import { registerCoreModules } from '../../src/mcp/registrar';
import { createMcpServer } from '../../src/mcp/server';

const FIXTURE_MODULES: CoreModule[] = [
  {
    name: 'dna',
    operations: {
      dnaShow: { name: 'dnaShow', mutates: false, fn: async () => coreOk(null) },
      dnaSet: { name: 'dnaSet', mutates: true, fn: async () => coreOk(null) },
    },
  },
  {
    name: 'memory',
    operations: {
      memorySearch: { name: 'memorySearch', mutates: false, fn: async () => coreOk(null) },
      memoryApprove: { name: 'memoryApprove', mutates: true, fn: async () => coreOk(null) },
      memoryReject: { name: 'memoryReject', mutates: true, fn: async () => coreErr({ code: 'IO', message: 'x' }) },
    },
  },
];

/** `"{noun} {verb}"` for every operation declared `mutates: true` in `modules` (ground truth, from the registry itself). */
function expectedMutatingCliKeys(modules: readonly CoreModule[]): string[] {
  const keys: string[] = [];
  for (const module of modules) {
    for (const operation of Object.values(module.operations)) {
      if (operation.mutates) keys.push(`${module.name} ${deriveVerb(module.name, operation.name)}`);
    }
  }
  return keys.sort();
}

/** Every mutating `wingfoil <noun> <verb>` command the REAL CLI adapter actually derived for `modules`. */
function actualMutatingCliCommands(modules: readonly CoreModule[]): string[] {
  const commands = buildCliCommands(modules as CoreModule[], {
    resolveRoot: () => '/fixture-root',
    buildParams: () => ({}),
  });
  const registered = new Set(listRegisteredCliCommands(commands));
  return expectedMutatingCliKeys(modules).filter((key) => registered.has(key));
}

/** Whether `modules` declares at least one `mutates: true` operation (ground truth, from the registry). */
function hasAnyMutatingOperation(modules: readonly CoreModule[]): boolean {
  return modules.some((module) => Object.values(module.operations).some((operation) => operation.mutates));
}

/**
 * The actual Tool names an MCP client sees for `modules`, converted to the CLI's `noun verb` form
 * (spec-004 §4.1: `.` <-> ` `). The registrar answers `tools/list` itself (task-364), so a registry
 * with zero mutating operations lists `[]`; that case short-circuits to `[]` without making the call,
 * which is structurally equivalent to the empty list `tools/list` returns (0 Tools registered).
 */
async function actualMcpToolsAsCliForm(modules: readonly CoreModule[]): Promise<string[]> {
  if (!hasAnyMutatingOperation(modules)) return [];
  const server = new McpServer({ name: 'parity-test', version: '0.0.0' });
  registerCoreModules(server, modules as CoreModule[], { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'parity-test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const { tools } = await client.listTools();
  return tools.map((tool) => tool.name.replace('.', ' '));
}

/**
 * task-368 (AC 2; REQ-SYS-05, `spec-004` §4.2, `spec-014` §3 as amended): a `Client` connected to the PRODUCTION
 * server — `createMcpServer`, the server `wingfoil mcp` starts — over the SDK's in-memory transport, built with an
 * explicit empty environment, so the production cases check the bijection on what the shipped server serves, not on
 * the test-only registrar.
 */
async function connectProductionServer(): Promise<Client> {
  const server = createMcpServer({ resolveRoot: () => '/fixture-root', roles: ['developer'], env: {} });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'parity-test-production-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

/** The Tool names the production server lists, in the CLI's `noun verb` form (spec-004 §4.1: `.` <-> ` `). */
async function productionToolsAsCliForm(): Promise<string[]> {
  const client = await connectProductionServer();
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((tool) => tool.name.replace('.', ' '));
}

describe('REQ-SYS-05 parity — fixture registry (representative mutating + read-only mix)', () => {
  it('every mutating CLI command that should exist is actually registered by the real CLI adapter', () => {
    const expected = expectedMutatingCliKeys(FIXTURE_MODULES);
    expect(actualMutatingCliCommands(FIXTURE_MODULES).sort()).toEqual(expected);
    expect(expected).toEqual(['dna set', 'memory approve', 'memory reject']);
  });

  it('every mutating CLI command has a matching Tool and vice versa (0 unmatched both ways)', async () => {
    const cli = actualMutatingCliCommands(FIXTURE_MODULES).sort();
    const tools = (await actualMcpToolsAsCliForm(FIXTURE_MODULES)).sort();

    expect(tools).toEqual(['dna set', 'memory approve', 'memory reject']);
    expect(computeParityDiff(cli, tools)).toEqual({ onlyInA: [], onlyInB: [] });
  });

  it('read-only operations never appear as a Tool, and the CLI still exposes them (mutates does not gate the CLI)', async () => {
    const commands = buildCliCommands(FIXTURE_MODULES, { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    expect(listRegisteredCliCommands(commands)).toEqual(
      expect.arrayContaining(['dna show', 'memory search']),
    );
    const toolsAsCliForm = await actualMcpToolsAsCliForm(FIXTURE_MODULES);
    expect(toolsAsCliForm).not.toContain('dna show');
    expect(toolsAsCliForm).not.toContain('memory search');
  });

  it('a registrar bypass (a mutating op dropped by one of the two registrars) is caught by the diff', () => {
    // Simulates the regression spec-006 §4.3 says this test guards against: one operation present
    // in the CLI's enumeration but absent from the Tools enumeration (or vice versa).
    const cliSide = ['dna set', 'memory approve', 'memory reject'];
    const toolsSideMissingOne = ['dna set', 'memory approve']; // "memory reject" dropped by a buggy registrar
    expect(computeParityDiff(cliSide, toolsSideMissingOne)).toEqual({
      onlyInA: ['memory reject'],
      onlyInB: [],
    });
  });
});

describe('REQ-SYS-05 parity — production registry (src/core/index.ts CORE_MODULES)', () => {
  it('reports 0 unmatched operations — every mutating op is a CLI command AND a Tool of the production server (createMcpServer), and both surfaces carry exactly the expected list', async () => {
    const cli = actualMutatingCliCommands(CORE_MODULES).sort();
    // task-368 (AC 2): the Tools side is the production server's `tools/list`, not the test-only registrar's.
    const tools = (await productionToolsAsCliForm()).sort();

    // task-025-implement-dna-set + task-020-implement-memory-add + task-050-directive-create make
    // this a LIVE parity guard (not vacuously-empty): each mutating op must be reachable as a CLI
    // command AND an MCP Tool, 0 unmatched.
    // task-051-directive-assign adds `directive assign` (P3.2); task-045-memory-submit adds
    // `memory submit` (P1.6); task-046-memory-approve adds `memory approve` (P1.7);
    // task-047-memory-reject adds `memory reject` (P1.8); task-048-memory-deprecate adds
    // `memory deprecate` (P1.9); task-052-directive-remove adds `directive remove` (P3.3).
    // task-093-dna-mutation-surface-add-remove-update adds `dna add|remove|update`: `dl-081`'s
    // ratification chose option (E) precisely because spec-006 §3's one-Tool-per-function rule makes
    // this three Tools rather than the dozen a per-collection verb set would have cost.
    // task-127 adds `memory amend` (`dl-108`), the approver-gated amendment verb; task-180 adds
    // `memory park` (`dl-110`), the verb that takes a declared `returns` edge. task-218 adds
    // `agent execute` (`spec-016` §8); task-217 adds `workflow start` / `workflow end`. task-368 serves every one of
    // them on the production server (spec-014 §3 as amended; `agent.execute` a headless work run only, spec-016 §7).
    const expected = [
      'agent execute',
      'directive assign',
      'directive create',
      'directive remove',
      'dna add',
      'dna remove',
      'dna set',
      'dna update',
      'memory add',
      'memory amend',
      'memory approve',
      'memory deprecate',
      'memory park',
      'memory reject',
      'memory resume',
      'memory submit',
      // task-217 (`spec-017` §7.1–§7.2), task-226 (§7.9), task-211 (§7.7–§7.8), task-294 (§7.11) and task-295
      // (§7.12): the workflow verbs, Tools of the production server from task-368 (`spec-017` §9).
      'workflow adopt',
      'workflow create',
      'workflow end',
      'workflow finalize',
      'workflow rekey',
      'workflow remove',
      'workflow start',
    ];
    expect(cli).toEqual(expected);
    expect(tools).toEqual(expected);
    expect(computeParityDiff(cli, tools)).toEqual({ onlyInA: [], onlyInB: [] });
  });

  it('the read-only production operations are exactly the Resources listed, the mutating ops exactly the Tools listed, and no mutating op is a Resource', async () => {
    const server = new McpServer({ name: 'parity-test-prod', version: '0.0.0' });
    registerCoreModules(server, CORE_MODULES as CoreModule[], {
      resolveRoot: () => '/fixture-root',
      buildParams: () => ({}),
    });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'parity-test-prod-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri).sort()).toEqual([
      // task-240's `agent.agentList` is `mutates: false`: the mechanical registrar derives a Resource
      // for it here. The production server does not run `registerCoreModules`, so it does not serve it
      // before v0.4 (spec-016 §7, §8).
      'wingfoil://agent/list',
      // task-362's `capabilities.capabilities` is `mutates: false` and self-named: the registrar derives the static
      // `wingfoil://capabilities` (`spec-019` §6, T-17), the URI the production server hand-registers too.
      'wingfoil://capabilities',
      'wingfoil://directives/list',
      'wingfoil://dna/show',
      'wingfoil://memory/search',
      // task-372's `memory.memoryTypes` (read-only, one OPTIONAL positional `<type>`, `spec-006` §3): the test-only
      // registrar derives the static URI, as for a read with no positional; the production server serves none (design D7 (a)).
      'wingfoil://memory/types',
      'wingfoil://paths',
      // task-365's `verify.verify` is `mutates: false` and self-named: the test-only mechanical registrar derives the
      // static `wingfoil://verify`, as it derives `wingfoil://agent/list`; the production server does not run
      // `registerCoreModules` and serves it on no channel (`spec-020` §1, T-35, design D5 (a);
      // `test/mcp/verify-not-served.test.ts`).
      'wingfoil://verify',
      'wingfoil://workflow/list',
      // task-216's `workflow.workflowNext` (read-only): the mechanical test-only Resource; the production
      // server serves `wingfoil://workflows/-/next` instead (task-239, spec-017 §9).
      'wingfoil://workflow/next',
      // task-225's `workflow.workflowStatus` (read-only): the mechanical test-only Resource; the production
      // server serves `wingfoil://workflows/-/status` instead (task-239, spec-017 §9).
      'wingfoil://workflow/status',
    ]);
    // task-364 (`dl-040` option 1, `spec-004` §2.1, `spec-006` §3): a read-only operation that declares a
    // required positional is a URI template, which `resources/templates/list` lists and `resources/list` does not.
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((template) => template.uriTemplate).sort()).toEqual([
      // task-220's `agent.agentShow` is `mutates: false`: the mechanical registrar derives a Resource for
      // it here; the production server does not serve it before v0.4 (spec-016 §7, §8). The run id is one
      // percent-encoded segment (`spec-006` §3).
      'wingfoil://agent/show/{run-id}',
      // task-371's `directive.directiveShow` (read-only, one required positional `<name>`, `spec-006` §3): the test-only
      // registrar derives the template; the production server serves none.
      'wingfoil://directive/show/{name}',
      // task-049-memory-history's `memory.memoryHistory` is `mutates: false`, so the mechanical
      // registrar derives a Resource for it, exactly as it did for `memory.memorySearch`.
      'wingfoil://memory/history/{id}',
      // task-372's `memory.memoryShow` (read-only, one required positional `<id>`, `spec-006` §3): the test-only registrar
      // derives the template; the production server serves the same record as `wingfoil://memory/{type}/{id}`.
      'wingfoil://memory/show/{id}',
      // task-372's `memory.memoryValidate` (read-only, one required positional `<document>`, `spec-006` §3): the test-only
      // registrar derives the template; the production server serves none.
      'wingfoil://memory/validate/{document}',
      // task-204's `workflow.workflowShow` (read-only); not served by the production server (spec-017 §9).
      'wingfoil://workflow/show/{ref}',
      'wingfoil://workflow/tree/{ref}',
    ]);
    // Every `mutates: true` operation is registered ONLY as a Tool (never a Resource), so none appears
    // above; the Tools list below is the mutating set the surface advertises.
    expect(hasAnyMutatingOperation(CORE_MODULES)).toBe(true);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'agent.execute',
      'directive.assign',
      'directive.create',
      'directive.remove',
      'dna.add',
      'dna.remove',
      'dna.set',
      'dna.update',
      'memory.add',
      'memory.amend',
      'memory.approve',
      'memory.deprecate',
      'memory.park',
      'memory.reject',
      'memory.resume',
      'memory.submit',
      // task-217 (`spec-017` §9): v0.4 Tools of the production server; here through the mechanical registrar.
      // task-211 (`spec-017` §9): `workflow.create` / `workflow.remove`, v0.4 Tools of the production server too.
      // task-294 (`spec-017` §9): `workflow.adopt`, a v0.4 Tool of the production server too.
      // task-295 (`spec-017` §9): `workflow.rekey`, likewise.
      'workflow.adopt',
      'workflow.create',
      'workflow.end',
      'workflow.finalize',
      'workflow.rekey',
      'workflow.remove',
      'workflow.start',
    ]);
    // No mutating op is ALSO a Resource: the exact Resources list above already excludes them. The
    // cross-check below ties the Tools count to the registry's `mutates: true` count.
    const mutatingCount = CORE_MODULES.flatMap((module) => Object.values(module.operations)).filter((operation) => operation.mutates).length;
    expect(tools).toHaveLength(mutatingCount);
  });

  // task-364 AC 5 (`dl-040` option 1, `spec-004` §4.3): the CLI's parameters and the Tool's input schema are
  // derived from the same metadata, so for every mutating operation they carry the same names (the CLI's
  // `--co-author` / `--ai-model` aside, which are not Tool inputs, design D6) and the same required ones.
  // task-368 (AC 2): the Tools are the production server's (createMcpServer), not the test-only registrar's.
  it('every mutating operation\'s CLI parameters and the production server\'s Tool input properties carry the same names and the same required ones', async () => {
    const commands = buildCliCommands(CORE_MODULES as CoreModule[], { resolveRoot: () => '/fixture-root', buildParams: () => ({}) });
    const client = await connectProductionServer();
    const { tools } = await client.listTools();

    const mutatingCommands = commands.filter((command) => command.mutates);
    expect(mutatingCommands.length).toBe(tools.length);
    const agentOptions = new Set(['co-author', 'ai-model']);
    for (const command of mutatingCommands) {
      const name = `${command.noun}.${command.verb}`;
      const tool = tools.find((candidate) => candidate.name === name);
      const cliNames = [
        ...(command.positional ? [command.positional.name] : []),
        ...(command.flags ?? []).map((flag) => flag.name),
        ...(command.options ?? []).map((option) => option.name),
      ].filter((parameter) => !agentOptions.has(parameter));
      const cliRequired = [
        ...(command.positional?.required === true ? [command.positional.name] : []),
        ...(command.options ?? []).filter((option) => option.required === true).map((option) => option.name),
      ];
      expect({ name, parameters: Object.keys(tool?.inputSchema.properties ?? {}).sort() }).toEqual({ name, parameters: cliNames.sort() });
      expect({ name, required: [...(tool?.inputSchema.required ?? [])].sort() }).toEqual({ name, required: cliRequired.sort() });
    }
    await client.close();
  });
});
