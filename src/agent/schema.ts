/**
 * The agent adapter manifest schema (`spec-016-agent-execution` §2.2, task-177): how to launch one
 * agent CLI, declared in `.wingfoil/agents/{built-in,custom}/<name>.yaml`.
 *
 * Unlike every pillar file, each object node is **strict** (`z.strictObject`), so an unknown key is a
 * Pass-1 validation error rather than `spec-009` §2's tolerated warning: a misspelt `args` would
 * otherwise launch the agent without its MCP registration (§2.2). This is the one structural layer.
 * The rules that cross fields — what a value of one field makes required in another (§2.2's "Req."
 * column), and where each placeholder is legal (§2.3) — are Pass-2 checks in `./manifest.ts`, because
 * they read several fields at once and must name the field they fault.
 *
 * There is deliberately no `env:` field (§2.2): credentials stay inside the agent CLI (`adr-012` point 1).
 * The TypeScript type is derived with `z.infer`.
 */
import { z } from 'zod';

import { ADAPTER_MANIFEST_FORMAT } from '../validation/format';
import { ID_CHAR_CLASS, isIdPiece } from '../validation/id';

/**
 * The manifest format this build reads (`spec-016` §2.2 `format`). Only a backward-incompatible change bumps it
 * (`dl-149`): an optional field a format-1 manifest may omit (`launch.*.trust`, `mcp.conflict_args`,
 * `mcp.max_read_bytes`) keeps format 1. Declared in `src/validation/format.ts` beside every other file kind's format
 * (task-251, `dl-149`).
 */
export { ADAPTER_MANIFEST_FORMAT };

/** An argv template: a list of whole arguments, never a shell string (`dl-090` Q3 (a)). */
const Argv = z.array(z.string());

/** A non-empty string: a field whose empty value could only be a mistake. */
const NonEmpty = z.string().min(1, 'must not be empty');

/**
 * `launch.<kind>.permissions` — the launch's permission posture (§2.2, `dl-223` (b), task-339): one argv fragment,
 * for every role, or a map from a role name to a fragment. A map must declare `default`, the fragment of every role
 * it does not name: that rule reads the map as a whole and names the field, so it is Pass 2's (`./manifest.ts`). The
 * keys are not checked against `team.roles` (a built-in ships to projects with any role set). It holds no
 * placeholder (§2.3). §3.3 step 14 appends the run's fragment after `launch.<kind>.args`.
 */
const Permissions = z.union([Argv, z.record(z.string(), Argv)]);

/** A declared `launch.<kind>.permissions`: a fragment, or a role map with a `default` entry (`spec-016` §2.2). */
export type LaunchPermissions = z.infer<typeof Permissions>;

/**
 * `launch.<kind>.trust` — how the agent CLI treats a launch directory it has not been told to trust (§2.2, `bug-500`,
 * task-353): `implied`, that launch never stops to ask; `prompt`, the CLI may stop at its start-up to ask; or an argv
 * fragment, the CLI's own option that trusts the launch directory, which §3.3 step 14 appends after the permission
 * fragment. A fragment holds no placeholder (§2.3). Only `prompt` gives §3.3 step 16's start-up hint.
 */
const Trust = z.union([z.enum(['implied', 'prompt']), Argv]);

/** A declared `launch.<kind>.trust`: `implied`, `prompt`, or an argv fragment (`spec-016` §2.2). */
export type LaunchTrust = z.infer<typeof Trust>;

/** `launch.interactive` — the v0.3 launch, the agent owning the terminal (`adr-012` point 4). */
const InteractiveLaunch = z.strictObject({
  args: Argv,
  /** Whether the launch needs a terminal on stdin and stdout (§3.3 step 12); `required` when absent. */
  terminal: z.enum(['required', 'optional']).default('required'),
  permissions: Permissions.optional(),
  trust: Trust.optional(),
});

/**
 * `launch.headless` — no terminal; read from v0.4 by the work run (§3.5, `dl-181`, task-335), whose stdout is
 * captured: `output` says how it is read — `json`, one JSON document; `jsonl`, one JSON value per line; `none`, not
 * read. The v0.4 work run reads from it the session id under `session.id: output` (§2.6, task-356) and the usage under
 * `usage.from` naming `output` (§2.6, task-337), which needs `json`; the rest is the v1.0 verification run's.
 */
const HeadlessLaunch = z.strictObject({
  args: Argv,
  output: z.enum(['json', 'jsonl', 'none']),
  permissions: Permissions.optional(),
  trust: Trust.optional(),
});

/** The JSON paths `usage.fields` may declare (§2.2); an undeclared one yields `not-reported`. */
const UsageFields = z.strictObject({
  model: NonEmpty.optional(),
  input: NonEmpty.optional(),
  output: NonEmpty.optional(),
  cache_read: NonEmpty.optional(),
  cache_write: NonEmpty.optional(),
});

/** A usage source a list may name (§2.2 `usage.from`, task-337): each at most once, a Pass-2 rule. */
const UsageSource = z.enum(['output', 'lookup', 'transcript']);

/**
 * `usage.transcript` — the agent's session transcript, a JSON Lines file on the host (§2.2, §2.6, `dl-188` part 1 (c),
 * task-337): where it is (`path`, with `{home}`, `{launch_dir_slug}` and `{session_id}`, §2.3), which lines are the
 * agent's messages (`select`), what identifies one message written over several lines (`message_id`), and the paths
 * of the model and the counts within a selected line (`fields`).
 */
const UsageTranscript = z.strictObject({
  path: NonEmpty,
  select: z.strictObject({
    field: NonEmpty,
    equals: z.string(),
  }),
  message_id: NonEmpty.optional(),
  fields: UsageFields,
});

/**
 * One adapter manifest, `spec-016` §2.2, field for field. A field the table marks "required with"
 * another field's value is optional here and enforced in Pass 2 (`adapterManifestIssues`,
 * `./manifest.ts`).
 */
export const AdapterManifest = z.strictObject({
  name: z.string().refine(isIdPiece, { message: `must be an id: characters [${ID_CHAR_CLASS}] only (spec-009 §1)` }),
  format: z.literal(ADAPTER_MANIFEST_FORMAT),
  command: NonEmpty,
  verified_with: NonEmpty.optional(),
  version_args: Argv.optional(),
  launch: z.strictObject({
    interactive: InteractiveLaunch,
    headless: HeadlessLaunch.optional(),
  }),
  prompt: z.strictObject({
    via: z.enum(['arg', 'stdin', 'file']),
  }),
  mcp: z.strictObject({
    // No `none`: an adapter that cannot register the `wingfoil` MCP server is refused (`adr-012`).
    via: z.enum(['config-file', 'config-arg', 'args']),
    template: NonEmpty.optional(),
    /**
     * An argv that exits `0` when the agent's own configuration already declares an MCP server named `wingfoil`,
     * which the agent would merge into the server `agent execute` registers (§2.5, task-356, `bug-372`): run before
     * the launch, no placeholder; exit `0` refuses it (§3.3 step 4, `MCP_SERVER_DECLARED`). Absent: no check.
     */
    conflict_args: z.array(NonEmpty).nonempty('must not be empty').optional(),
    /**
     * The largest result of one MCP read, in bytes, that the agent hands its model whole (§2.2, task-369, `bug-374`):
     * `agent execute` warns when the largest page of the session context is larger (§3.3 step 8); nothing is refused.
     * Absent: nothing is compared.
     */
    max_read_bytes: z.number().int().positive().optional(),
  }),
  session: z.strictObject({
    id: z.enum(['assign', 'output', 'lookup', 'none']),
    assign_args: Argv.optional(),
    lookup_args: Argv.optional(),
    field: NonEmpty.optional(),
    resume: z.strictObject({
      supported: z.boolean(),
      args: Argv.optional(),
    }),
  }),
  usage: z.strictObject({
    // One source, `none`, or a non-empty list of sources tried in order (§2.6, task-337).
    from: z.union([z.enum(['output', 'lookup', 'transcript', 'none']), z.array(UsageSource).nonempty('must not be empty')]),
    lookup_args: Argv.optional(),
    fields: UsageFields.optional(),
    transcript: UsageTranscript.optional(),
  }),
  summary: z
    .strictObject({
      export_args: Argv.optional(),
    })
    .optional(),
});

/** A validated adapter manifest (`spec-016` §2.2), `launch.interactive.terminal` defaulted. */
export type AdapterManifest = z.infer<typeof AdapterManifest>;
