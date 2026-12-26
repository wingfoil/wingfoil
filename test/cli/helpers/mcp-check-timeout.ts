/**
 * The jest timeout of a test that runs the whole `check:mcp` (task-433, `bug-601`), computed from the script's own limit so
 * the two cannot drift: one check opens two server sessions, one after the other, and each may take up to
 * `SERVER_SESSION_LIMIT_MS`. The 30 s on top cover starting the processes, git and the `init` of one case. With it a slow
 * server fails with the script's message, never with jest's timeout.
 */
import { SERVER_SESSION_LIMIT_MS } from '../../../scripts/check-mcp-registration.cjs';

export const MCP_CHECK_TIMEOUT_MS = 2 * SERVER_SESSION_LIMIT_MS + 30_000;
