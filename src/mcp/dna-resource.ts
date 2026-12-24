/**
 * `wingfoil://dna` (whole file) and `wingfoil://dna/{section}` (the value at one dotted path) Resources —
 * task-011-mcp-resources-read-only, REQ-INT-01, spec-004-mcp-surface-contract §2.1. Distinct from
 * `registerCoreModules`'s existing, mechanically-derived `wingfoil://dna/show` Resource
 * (task-006-dual-interface-shared-core): that URI is `registerCoreModules`'s generic
 * `wingfoil://{module}/{verb}` transform of the `dnaShow` `CoreOperation` and is left untouched here —
 * this module adds the spec-004 §2.1-conformant addressing. The `wingfoil mcp` server serves this
 * module's `wingfoil://dna` URIs, not `registerCoreModules`' `wingfoil://dna/show` (see `src/mcp/registrar.ts`).
 *
 * `{section}` is a dotted DNA path, percent-encoded into the one variable (task-382, `bug-111`, `spec-004` §2.1):
 * a top-level key (`version`, `project`, `modules`, `stacks`, `team`, `paths`) as before, or any path `dna show`
 * reads — `wingfoil://dna/stacks.technologies.%22Node.js%22.version`. The variable is decoded by the rule every
 * template variable follows (`templateVariable`, `./read-only.ts`) and read by `readDnaPath` (`src/dna/path.ts`), the
 * function `dna show` calls, without `dna show`'s `tech_stack` alias (`spec-008` §9: that alias is the command's
 * alone). Nothing here lists the keys, so a future DNA schema field is addressable the moment it exists in
 * `dna.yaml` without a change to this module.
 *
 * Registered directly via `McpServer.registerResource`, not through `registerCoreModules`'s
 * `CoreModule[]` registry — no `dnaSection`/`dnaShowFull` `CoreOperation` exists yet; same
 * spec-006-core-domain-api §4 parity deviation `memory-resource.ts` documents for its own two
 * Resources, for the same reason (task-030-implement-mcp-resources' scope, not this task's).
 */
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { loadDnaYaml, readDnaPath } from '../core';

import { jsonResourceResult, readRefusalError, refuseIfWriteIntent, resourceNotFoundError, templateVariable, withRefusalDetails } from './read-only';

/** Options for {@link registerDnaResources}. */
export interface RegisterDnaResourcesOptions {
  /** Resolves the project root each DNA Resource read is served from (an ambient concern, not a request parameter). */
  readonly resolveRoot: () => string;
}

/** spec-004 §2.1 — the whole `dna.yaml` document. */
export const DNA_WHOLE_URI = 'wingfoil://dna';
/** spec-004 §2.1 — the value at one dotted `dna.yaml` path (`team`, `project.methodology`, `stacks.technologies.%22Node.js%22`, ...). */
export const DNA_SECTION_URI_TEMPLATE = 'wingfoil://dna/{section}';

/**
 * Register both DNA Resources on `server`. Reads `.wingfoil/dna.yaml` fresh on every request (no
 * server-lifetime cache), matching every other Resource this task registers.
 */
export function registerDnaResources(server: McpServer, options: RegisterDnaResourcesOptions): void {
  server.registerResource(
    'dna.read',
    DNA_WHOLE_URI,
    { description: 'the whole dna.yaml document (read-only)' },
    (uri, extra) =>
      withRefusalDetails(() => {
        refuseIfWriteIntent(extra._meta);
        const root = options.resolveRoot();
        const dna = loadDnaYaml(root);
        return jsonResourceResult(uri, dna);
      }),
  );

  const sectionTemplate = new ResourceTemplate(DNA_SECTION_URI_TEMPLATE, { list: undefined });
  server.registerResource(
    'dna.section',
    sectionTemplate,
    { description: 'the value at one dotted dna.yaml path, percent-encoded; a key the schema does not declare reads back as written (read-only)' },
    (uri, variables, extra) =>
      withRefusalDetails(() => {
        refuseIfWriteIntent(extra._meta);
        const path = templateVariable(variables, 'section');
        const root = options.resolveRoot();
        const read = readDnaPath(loadDnaYaml(root), path);
        // A miss, a path that does not parse, a bare index: spec-004 §2.2's "resource not found" with the decoded
        // path, the CLI's own message as `error.data.details` (task-382 design D5).
        if (!read.ok) throw readRefusalError(resourceNotFoundError(`dna/${path}`).message, [{ detail: read.message }]);

        return jsonResourceResult(uri, read.value);
      }),
  );
}
