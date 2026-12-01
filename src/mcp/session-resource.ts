/**
 * The session Resources (task-236, task-369; `spec-016` §2.4, `spec-004` §2.1/§3.4): the texts of the `{role}-session`
 * Prompt, served also as read-only Resources, byte for byte.
 *
 * - `wingfoil://session/{role}/{element}/{state}` (task-236; approver ruling (a) of 2026-10-13 and D-E…D-G of
 *   2026-10-14): the execution context of the Prompt with `element` and `state`.
 * - `wingfoil://session/{role}` (task-369, `dl-192` (a)): the Prompt's text without arguments — the role header and its
 *   directive blocks — with `resolveRoleDirectives`' warnings beside it, which the Prompt does not carry (design D3).
 *
 * **Why both carriers.** An agent CLI may let its model read MCP Resources but not get MCP Prompts: the by-hand pass of
 * the `claude-code` built-in found Claude Code 2.1.296's model has `ListMcpResourcesTool` and
 * `ReadMcpResourceTool` and no way to get a Prompt, which Claude Code offers only as a command the user types.
 * `agent execute`'s bootstrap therefore names the execution context's Resource, and an agent started by itself, with no
 * element, reads the role's; the Prompts stay served, unchanged.
 *
 * **Listed or not.** The execution context's `state` is any commit, so its template has no `list` callback. The role
 * Resource is **listed**: its template's `list` callback answers one `wingfoil://session/<role>` per role of the set
 * fixed at server start, in that order, named `<role>-session`. `resources/templates/list` declares every template; the
 * SDK matches a read against every registered template, and templates of different segment counts never match each
 * other's URIs.
 *
 * **Pages** (task-369, `bug-374`, `spec-004` §2.1). A text above 32,768 bytes is served in pages
 * (`src/core/session-pages.ts`); `wingfoil://session/{role}/{page}` and `wingfoil://session/{role}/{element}/{state}/{page}`
 * serve page `{page}`, the URI without it page 1. Each page's marker names the next page's URI as the bootstrap writes
 * one, nothing percent-encoded: for an execution context, with the sha the read resolved `{state}` to, so every page of
 * one context is read at one commit. Every page carries the read's `warnings`.
 *
 * **The variables.** `{element}` is the Prompt's `element` argument, `<type>:<id>` (`spec-008` §7), in one
 * segment (`:` is a legal path character; no id holds `/` or `,`). Each variable is percent-decoded before it
 * is checked, so `task%3Atask-042-foo` reads as `task:task-042-foo`.
 *
 * **Refusals**, in order: a write intent (`spec-004` §2.3), before anything is read; a role outside the role set
 * fixed at server start (`spec-004` §3.1) → `no session context for undefined role '<role>'`; a malformed page; then
 * the Prompt's own (§3.4): a malformed element-ref, a malformed revision, a revision naming no commit and an element
 * the commit does not hold are `-32602`; a context the repository refuses is a failed read; last, once the text is
 * built, a page past the last. Every refusal of a request is `-32602`.
 */
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ReadResourceResult } from '@modelcontextprotocol/sdk/types.js';

import { parseElementRef } from '../core';
import { pageSessionText } from '../core/session-pages';

import { buildRoleSessionText, buildSessionContext, promptRequestError } from './prompt';
import { refuseIfWriteIntent, withRefusalDetails, withWarnings } from './read-only';

/** `spec-004` §2.1 — the execution context of `role` on `element` at the commit `state` (task-236). */
export const SESSION_CONTEXT_URI_TEMPLATE = 'wingfoil://session/{role}/{element}/{state}';

/** `spec-004` §2.1 — page `{page}` of the execution context, when it is paged (task-369, `bug-374`). */
export const SESSION_CONTEXT_PAGE_URI_TEMPLATE = 'wingfoil://session/{role}/{element}/{state}/{page}';

/** `spec-004` §2.1 — a role's directives, with no element, listed once per role (task-369, `dl-192` (a)). */
export const SESSION_ROLE_URI_TEMPLATE = 'wingfoil://session/{role}';

/** `spec-004` §2.1 — page `{page}` of a role's directives, when they are paged (task-369, `bug-374`). */
export const SESSION_ROLE_PAGE_URI_TEMPLATE = 'wingfoil://session/{role}/{page}';

/** Options for {@link registerSessionContextResource}. */
export interface RegisterSessionContextResourceOptions {
  /** Resolves the project root each read is served from. */
  readonly resolveRoot: () => string;
  /** The DNA role set, fixed at server start (`spec-004` §3.1), the same set the Prompts are registered for. */
  readonly roles: readonly string[];
}

/**
 * A URI variable, percent-decoded; left as sent when it is not valid percent-encoding (the check then refuses
 * it). The SDK types a variable `string | string[]`; none of these templates' variables has the explode
 * modifier, so it is always one string (as `memory-resource.ts` notes for its own).
 */
function decoded(value: string | string[] | undefined): string {
  const text = value as string;
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The variables the SDK matched in a session URI, as a read callback receives them (`{page}` absent on a base URI). */
type UriVariables = Record<string, string | string[] | undefined>;

/** `spec-004` §2.1: a page is a positive decimal integer with no leading zero. */
const PAGE_NUMBER = /^[1-9][0-9]*$/;

/** The role in `variables`, decoded, refused when it is outside the start-time set (`spec-004` §3.4). */
function checkedRole(variables: UriVariables, roles: readonly string[]): string {
  const role = decoded(variables.role);
  if (!roles.includes(role)) throw promptRequestError(`no session context for undefined role '${role}'`);
  return role;
}

/** The page `variables` names, decoded and checked (`spec-004` §3.4); page 1 when the URI names none. */
function checkedPage(variables: UriVariables): string {
  if (variables.page === undefined) return '1';
  const page = decoded(variables.page);
  if (!PAGE_NUMBER.test(page)) {
    throw promptRequestError(`malformed page ${JSON.stringify(page)}: a page is a positive integer with no leading zero`);
  }
  return page;
}

/**
 * The read result of page `page` of `text` (`spec-004` §2.1): the page as the one `text/markdown` entry for `uri`, with
 * `warnings` beside it; a page past the last is refused (§3.4).
 */
function pageResult(
  uri: URL,
  text: string,
  warnings: readonly string[],
  page: string,
  pageUri: (k: number) => string,
): ReadResourceResult {
  const pages = pageSessionText(text, pageUri);
  const index = Number(page) - 1;
  if (index >= pages.length) {
    throw promptRequestError(`page ${page} out of range: the session context ends at page ${pages.length}`);
  }
  return withWarnings({ contents: [{ uri: uri.toString(), mimeType: 'text/markdown', text: pages[index]! }] }, warnings);
}

/**
 * Register the session Resources on `server` (task-236, task-369): the execution context's template and its page
 * template, and the listed role template and its page template.
 */
export function registerSessionContextResource(server: McpServer, options: RegisterSessionContextResourceOptions): void {
  const roles: readonly string[] = [...options.roles];

  const readContext = (
    uri: URL,
    variables: UriVariables,
    meta: Record<string, unknown> | undefined,
  ): Promise<ReadResourceResult> =>
    withRefusalDetails(() => {
      refuseIfWriteIntent(meta);
      const role = checkedRole(variables, roles);
      const page = checkedPage(variables);
      const element = parseElementRef(decoded(variables.element));
      if (!element.ok) throw promptRequestError(element.error.message);
      const { text, warnings, sha } = buildSessionContext(options.resolveRoot(), role, element.value, decoded(variables.state));
      const ref = `${element.value.type}:${element.value.id}`;
      return pageResult(uri, text, warnings, page, (k) => `wingfoil://session/${role}/${ref}/${sha}/${k}`);
    });

  const readRole = (
    uri: URL,
    variables: UriVariables,
    meta: Record<string, unknown> | undefined,
  ): Promise<ReadResourceResult> =>
    withRefusalDetails(() => {
      refuseIfWriteIntent(meta);
      const role = checkedRole(variables, roles);
      const page = checkedPage(variables);
      const { text, warnings } = buildRoleSessionText(options.resolveRoot(), role);
      return pageResult(uri, text, warnings, page, (k) => `wingfoil://session/${role}/${k}`);
    });

  server.registerResource(
    'session.context',
    new ResourceTemplate(SESSION_CONTEXT_URI_TEMPLATE, { list: undefined }),
    {
      description:
        "the execution context of a role on a Memory element at a commit, as the '{role}-session' prompt returns it with element and state (read-only); paged when long",
      mimeType: 'text/markdown',
    },
    (uri, variables, extra) => readContext(uri, variables, extra._meta),
  );
  server.registerResource(
    'session.context.page',
    new ResourceTemplate(SESSION_CONTEXT_PAGE_URI_TEMPLATE, { list: undefined }),
    {
      description: "page '{page}' of the execution context of a role on a Memory element at a commit, when it is paged (read-only)",
      mimeType: 'text/markdown',
    },
    (uri, variables, extra) => readContext(uri, variables, extra._meta),
  );
  server.registerResource(
    'session.role',
    new ResourceTemplate(SESSION_ROLE_URI_TEMPLATE, {
      list: () => ({
        resources: roles.map((role) => ({
          uri: `wingfoil://session/${role}`,
          name: `${role}-session`,
          mimeType: 'text/markdown',
          description: roleDescription(role),
        })),
      }),
    }),
    { description: roleDescription('{role}'), mimeType: 'text/markdown' },
    (uri, variables, extra) => readRole(uri, variables, extra._meta),
  );
  server.registerResource(
    'session.role.page',
    new ResourceTemplate(SESSION_ROLE_PAGE_URI_TEMPLATE, { list: undefined }),
    { description: "page '{page}' of the '{role}' role's directives, when they are paged (read-only)", mimeType: 'text/markdown' },
    (uri, variables, extra) => readRole(uri, variables, extra._meta),
  );
}

/** The role Resource's description (design item 1), for `role` or, on the template, the literal `{role}`. */
function roleDescription(role: string): string {
  return `the '${role}' role's directives, as the '${role}-session' prompt returns them without arguments (read-only); paged when long`;
}
