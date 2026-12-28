/**
 * The real, production `CORE_MODULES` registry exported from `src/core/index.ts` (task-006,
 * spec-006-core-domain-api): the operations it registers, which of them are declared
 * `mutates: true`, and how the read-only per-pillar loaders it wraps behave.
 *
 * The titles below name the property each assertion checks, never the roster: the rosters are the
 * arrays the assertions compare against, and a title that repeated them went stale with every new
 * operation (bug-045, dl-121 T1).
 */
import { enumerateOperations } from '../../src/core/registry';
import { CORE_MODULES, WINGFOIL_NOT_INITIALIZED } from '../../src/core';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

describe('CORE_MODULES — production registry', () => {
  it('registers exactly the operations listed, as `<module>.<operation>`, in sorted order', () => {
    const flat = enumerateOperations(CORE_MODULES).map(
      (entry) => `${entry.module.name}.${entry.operation.name}`,
    );
    expect(flat).toEqual([
      // task-218 (`spec-016` §3): `agent execute`, mutating — its one write is the run record (task-228).
      'agent.agentExecute',
      // task-240 (`spec-016` §5): `agent list`, read-only.
      'agent.agentList',
      // task-220 (`spec-016` §6): the `agent` module's first operation, read-only.
      'agent.agentShow',
      // task-362 (`spec-019` §1): `wingfoil capabilities`, read-only, reads no project (`readsProject: false`).
      'capabilities.capabilities',
      // task-050-directive-create registers a `directive` (SINGULAR) module, because
      // `CoreModule.name` IS the `wingfoil <noun>` segment and both the P3.1 BDD and spec-006 §3's
      // own CLI/MCP columns spell that noun `directive create` — while P3.4's list command keeps the
      // plural `directives list`. See task-050's Execution Notes (design decision D1).
      'directive.directiveAssign',
      'directive.directiveCreate',
      'directive.directiveRemove',
      // task-371 (`dl-200` (a), `spec-006` §3): `directive show`, read-only, on the singular `directive` module.
      'directive.directiveShow',
      'directives.directivesList',
      // task-093-dna-mutation-surface-add-remove-update adds the three verbs `dl-081` ratified
      // (option (E)): the collection travels in the verb's `<path>` positional rather than in the verb
      // name (`dl-082-cli-parameter-shape`), so the DNA
      // pillar reaches every collection at three operations instead of a dozen.
      'dna.dnaAdd',
      'dna.dnaRemove',
      'dna.dnaSet',
      'dna.dnaShow',
      'dna.dnaUpdate',
      'memory.memoryAdd',
      // task-127 (`dl-108`): the approver-gated amendment verb.
      'memory.memoryAmend',
      'memory.memoryApprove',
      'memory.memoryDeprecate',
      'memory.memoryHistory',
      // task-180 (`dl-110` P1 (a)): the verb that takes a declared `returns` edge.
      'memory.memoryPark',
      'memory.memoryReject',
      'memory.memoryResume',
      'memory.memorySearch',
      // task-372 (`dl-200` (a), `spec-006` §3): `memory show`, read-only — the record the Memory Resource serves.
      'memory.memoryShow',
      'memory.memorySubmit',
      // task-372 (`dl-200` (a), `spec-006` §3): `memory types`, read-only — the types `memory.yaml` declares.
      'memory.memoryTypes',
      // task-372 (`dl-200` (a), W1-R5, `spec-006` §3): `memory validate`, read-only — `memory submit`'s checks, no write.
      'memory.memoryValidate',
      'paths.paths',
      // task-365 (`spec-020` §2.1, T-35): `wingfoil verify`, read-only, CLI only (the production MCP server serves it on
      // no channel, design D5 (a)).
      'verify.verify',
      // task-294 (`spec-017` §7.11): mutating — empty provenance-record commits (`--plan` alone writes nothing).
      'workflow.workflowAdopt',
      // task-211 (`spec-017` §7.7): mutating — the workflow file and `workflows.yaml`.
      'workflow.workflowCreate',
      // task-217 (`spec-017` §7.2): mutating.
      // task-226 (`spec-017` §7.9): mutating — an empty phase-record commit.
      'workflow.workflowEnd',
      'workflow.workflowFinalize',
      'workflow.workflowList',
      // task-216 (`spec-017` §7.3): read-only.
      'workflow.workflowNext',
      // task-295 (`spec-017` §7.12): mutating — an empty provenance-record commit.
      'workflow.workflowRekey',
      // task-211 (`spec-017` §7.8): mutating — deletes the file and its `include` entry.
      'workflow.workflowRemove',
      // task-204 (`spec-017` §7.6): read-only.
      'workflow.workflowShow',
      // task-217 (`spec-017` §7.1): mutating.
      // task-225 (`spec-017` §7.4): read-only.
      'workflow.workflowStart',
      'workflow.workflowStatus',
      // task-383 (`spec-017` §7.13, §9): `workflow tree`, read-only, served on no MCP channel until `dl-040`.
      'workflow.workflowTree',
    ]);
  });

  it('the operations declared `mutates: true` are exactly the ones listed; every other registered operation is read-only', () => {
    const mutating = enumerateOperations(CORE_MODULES).filter(({ operation }) => operation.mutates);
    expect(mutating.map(({ module, operation }) => `${module.name}.${operation.name}`)).toEqual([
      'agent.agentExecute',
      'directive.directiveAssign',
      'directive.directiveCreate',
      'directive.directiveRemove',
      'dna.dnaAdd',
      'dna.dnaRemove',
      'dna.dnaSet',
      'dna.dnaUpdate',
      'memory.memoryAdd',
      'memory.memoryAmend',
      'memory.memoryApprove',
      'memory.memoryDeprecate',
      'memory.memoryPark',
      'memory.memoryReject',
      'memory.memoryResume',
      'memory.memorySubmit',
      // task-217 (`spec-017` §7.1–§7.2): a Tool only through the mechanical registrar (v0.4, P5.2.3).
      // task-211 (`spec-017` §7.7–§7.8): `workflowCreate` / `workflowRemove`, likewise.
      // task-294 (`spec-017` §7.11): `workflowAdopt`, likewise.
      // task-295 (`spec-017` §7.12): `workflowRekey`, likewise.
      'workflow.workflowAdopt',
      'workflow.workflowCreate',
      'workflow.workflowEnd',
      'workflow.workflowFinalize',
      'workflow.workflowRekey',
      'workflow.workflowRemove',
      'workflow.workflowStart',
    ]);
  });
});

describe('CORE_MODULES operations — wrapped loader behavior', () => {
  const DNA_YAML = `
version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Test User
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;
  const DIRECTIVE_MD = `---
id: sample
name: "Sample"
type: directive
kind: custom
title: "Sample"
tags: [ custom ]
ref: []
---

# Directive — Sample
`;
  const WORKFLOWS_YAML = `
version: 1.0
include:
  - workflows/custom/main.yaml
`;
  const MAIN_WORKFLOW_YAML = `
name: main
kind: main
version: 1.0
phases:
  - name: only-phase
    role: developer
    actions:
      - agent.execute
`;

  function findOperation(moduleName: string, operationName: string) {
    const found = CORE_MODULES.find((m) => m.name === moduleName)?.operations[operationName];
    if (!found) throw new Error(`fixture bug: ${moduleName}.${operationName} not registered`);
    return found;
  }

  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
  });

  afterEach(() => {
    removeTempDir(repo);
  });

  it('dnaShow returns coreOk(DnaYaml) when .wingfoil/dna.yaml is valid', async () => {
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    const result = await findOperation('dna', 'dnaShow').fn({ root: repo });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((result.value as { modules: unknown[] }).modules).toHaveLength(1);
    }
  });

  it('dnaShow returns coreErr(NOT_FOUND) when .wingfoil/dna.yaml is missing, naming it repository-relative', async () => {
    // A `.wingfoil/` without the file (task-179, `bug-245`); with no `.wingfoil/` at all the refusal is
    // `WINGFOIL_NOT_INITIALIZED` (`bug-198`, below).
    writeFixtureFile(repo, '.wingfoil/.gitkeep', '');
    const result = await findOperation('dna', 'dnaShow').fn({ root: repo });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toMatch(/^\.wingfoil\/dna\.yaml is missing: /);
      expect(result.error.message).not.toContain(repo);
    }
  });

  it.each([
    ['dna', 'dnaShow'],
    ['paths', 'paths'],
    ['memory', 'memorySearch'],
  ] as const)('%s.%s refuses with WINGFOIL_NOT_INITIALIZED when there is no .wingfoil/ (task-179, bug-198)', async (moduleName, operationName) => {
    const result = await findOperation(moduleName, operationName).fn({ root: repo });
    expect(result).toEqual({ ok: false, error: { code: 'VALIDATION', message: WINGFOIL_NOT_INITIALIZED } });
  });

  it('directivesList returns coreOk([...]) for valid directive files', async () => {
    writeFixtureFile(repo, '.wingfoil/directives/custom/sample.md', DIRECTIVE_MD);
    const result = await findOperation('directives', 'directivesList').fn({ root: repo });
    expect(result.ok).toBe(true);
    if (result.ok) {
      // dl-042 (task-055): the payload is `{ entries, warnings }`, no longer a bare array.
      expect((result.value as { entries: unknown[] }).entries).toHaveLength(1);
    }
  });

  it('directivesList returns coreErr(VALIDATION) for a directive file with bad frontmatter', async () => {
    writeFixtureFile(
      repo,
      '.wingfoil/directives/custom/broken.md',
      '---\nid: broken\ntype: not-a-directive\nkind: custom\ntitle: Broken\n---\n',
    );
    const result = await findOperation('directives', 'directivesList').fn({ root: repo });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
    }
  });

  // task-204: `workflow list` reads `HEAD` (spec-017 §1.1, R15), so the fixture is committed.
  it('workflowList returns coreOk({baseline, workflows, diagnostics}) for a valid workflows pillar', async () => {
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', WORKFLOWS_YAML);
    writeFixtureFile(repo, '.wingfoil/workflows/custom/main.yaml', MAIN_WORKFLOW_YAML);
    commitAll(repo, 'workflows');
    const result = await findOperation('workflow', 'workflowList').fn({ root: repo });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect((result.value as { workflows: unknown[] }).workflows).toHaveLength(1);
    }
  });

  it('workflowList returns coreErr(VALIDATION) when an include path is missing (cross-file check)', async () => {
    writeFixtureFile(repo, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/missing.yaml\n');
    commitAll(repo, 'a manifest naming a missing file');
    const result = await findOperation('workflow', 'workflowList').fn({ root: repo });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION');
    }
  });

  // task-028-implement-paths-category (P2.5): `paths` queries the same `.wingfoil/dna.yaml` `paths`
  // node dnaShow reads, filtered to one category — the category rides task-026's generic bare
  // `positional` seam (same field `dnaShowFn`'s section uses). spec-005-cli-command-contract §4's
  // worked example fixes the exact success shape: `{"category":"sources","paths":["src/cli","src/core"]}`.
  it('paths returns coreOk({category, paths}) for a mapped category (spec-005 §4 worked-example shape)', async () => {
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    const result = await findOperation('paths', 'paths').fn({ root: repo, positional: 'sources' });
    expect(result).toEqual({ ok: true, value: { category: 'sources', paths: ['src/'] } });
  });

  it("paths returns coreErr(NOT_FOUND, \"no paths mapped for category '<category>'\") for an unmapped category (BDD P2.5)", async () => {
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    const result = await findOperation('paths', 'paths').fn({ root: repo, positional: 'governance' });
    expect(result).toEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: "no paths mapped for category 'governance'" },
    });
  });

  it('paths returns coreOk(<whole paths node>) when no category (positional) is given — symmetric with dna show, and the MCP mechanical zero-arg Resource case', async () => {
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    const result = await findOperation('paths', 'paths').fn({ root: repo });
    expect(result).toEqual({ ok: true, value: { sources: ['src/'] } });
  });

  it('paths returns coreErr(NOT_FOUND) when .wingfoil/dna.yaml is missing, same as dnaShow', async () => {
    writeFixtureFile(repo, '.wingfoil/.gitkeep', '');
    const result = await findOperation('paths', 'paths').fn({ root: repo, positional: 'sources' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_FOUND');
    }
  });
});
