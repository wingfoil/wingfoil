/** One MCP server entry of `.mcp.json` (`mcpServers.<name>`), reduced to what the check reads. */
export interface McpServerEntry {
  /** The executable spawned. */
  readonly command?: string;
  /** Its arguments. */
  readonly args?: readonly string[];
  /** Extra environment variables for the spawned process. */
  readonly env?: Readonly<Record<string, string>>;
}

/** A `.mcp.json`, reduced to its `mcpServers` map. */
export interface McpConfig {
  /** Registered servers, by name. */
  readonly mcpServers?: Readonly<Record<string, McpServerEntry>>;
}

/** A `package.json`, reduced to the declarations the pinned build lives in. */
export interface McpRegistrationManifest {
  /** Direct development dependencies, by name. */
  readonly devDependencies?: Readonly<Record<string, string>>;
}

/** What the spawned server answered, as {@link evaluateRegistration} judges it. */
export interface McpServerObservation {
  /** `serverInfo.version` from the `initialize` handshake. */
  readonly version: string | undefined;
  /** The channels its capabilities advertise, in {@link MCP_CHANNELS} order. */
  readonly channels: readonly string[];
  /** Per advertised channel, the item count its list request returned, or the error it raised. */
  readonly lists: Readonly<Record<string, number | { readonly error: string }>>;
  /** Per listed static Resource URI, `true` when its read answered, or the error it raised (task-239, `bug-292`). */
  readonly resourceReads: Readonly<Record<string, true | { readonly error: string }>>;
  /** Per listed Prompt name, `true` when a get with no arguments answered, or the error it raised. */
  readonly promptGets: Readonly<Record<string, true | { readonly error: string }>>;
}

/** A read the pinned build is known to fail: tolerated, and named, only while that version is pinned and it fails. */
export interface KnownReadFailure {
  /** The pinned version the failure belongs to. */
  readonly version: string;
  /** The Resource URI whose read fails. */
  readonly uri: string;
  /** The error text the read must fail with; another error on the same URI is a problem (D7). */
  readonly error: string;
  /** Why, with the Memory element that records it. */
  readonly reason: string;
}

/** The verdict on the build under development: its defects, and a one-line summary when it answered. */
export interface DevBuildCheck {
  readonly problems: readonly string[];
  readonly summary: string;
}

/** Outcome of the check. */
export interface McpRegistrationCheck {
  /** `true` only when the registration names the pinned build and the server answers as declared. */
  readonly ok: boolean;
  /** The verdict, and on failure every defect found. */
  readonly message: string;
}

/** The server name `.mcp.json` registers WingFoil under. */
export const SERVER_NAME: string;
/** The devDependency alias that installs the pinned build (`dl-095` Q1 (a)). */
export const PINNED_ALIAS: string;
/** Every channel an MCP server can advertise that WingFoil implements, in report order. */
export const MCP_CHANNELS: readonly string[];
/** The channel set the pinned build is expected to advertise (`dl-026` re-verification). */
export const EXPECTED_CHANNELS: readonly string[];
/** The reads the pinned build is known to fail, by version (task-239, `bug-292`). */
export const KNOWN_READ_FAILURES: readonly KnownReadFailure[];
/** The build under development, `node dist/cli.js mcp`, started from the project directory. */
export const DEV_BUILD_ENTRY: McpServerEntry;
/** How long one server's whole session may take, in milliseconds, unless the caller gives another limit (task-433, `bug-601`). */
export const SERVER_SESSION_LIMIT_MS: number;

/** The exact version `package.json` pins the build at, or `undefined` when it is missing or a range. */
export function pinnedVersion(manifest: McpRegistrationManifest): string | undefined;

/** The channels a capabilities object advertises, in {@link MCP_CHANNELS} order. */
export function channelSet(capabilities: Readonly<Record<string, unknown>> | undefined): string[];

/** Every static defect of the registration: server missing, or not the pinned build's `mcp` command. */
export function registrationProblems(config: McpConfig): string[];

/** Judge a registration and what its server answered against the pin, the expected channel set and the known read failures. */
export function evaluateRegistration(
  manifest: McpRegistrationManifest,
  config: McpConfig,
  observed: McpServerObservation | { readonly error: string },
  expectedChannels?: readonly string[],
  knownFailures?: readonly KnownReadFailure[],
): McpRegistrationCheck;

/** Judge what the build under development answered: every list, read and get, with no known failure. */
export function evaluateDevBuild(observed: McpServerObservation | { readonly error: string }): DevBuildCheck;

/** The header of a failing verdict on the build under development: what it serves (`serving`), its stamp (`stamped`), or both. */
export function devHeader(serving: boolean, stamped: boolean): string;

/** Spawn the server `dir/.mcp.json` registers, from `dir`, and ask it what it serves; rejects once `limitMs` ({@link SERVER_SESSION_LIMIT_MS}) has passed. */
export function observeServer(dir: string, entry: McpServerEntry, limitMs?: number): Promise<McpServerObservation>;

/** Read `dir`'s `package.json` and `.mcp.json`, start the registered server and the build under development, and judge both; `limitMs` applies to each of the two sessions. */
export function checkMcpRegistration(dir: string, expectedChannels?: readonly string[], limitMs?: number): Promise<McpRegistrationCheck>;

/** `dist/build-info.json` as `scripts/write-build-info.cjs` writes it (`dl-111` Q2 (a)). */
export interface BuildStamp {
  /** `package.json`'s version at build time. */
  readonly version: string;
  /** The full sha built from, that sha plus `-dirty`, or `unknown`. */
  readonly commit: string;
}

/** A judgement of one build stamp: `refuse` fails the check, `note` is named in a passing verdict, `ok` says nothing. */
export interface StampVerdict {
  readonly verdict: 'ok' | 'note' | 'refuse';
  /** The text of a `note` or a `refuse`; `''` for `ok`. */
  readonly message: string;
}

/** The stamp at `file`, or `undefined` when it is absent, not JSON, or lacks a string `version` or `commit`. */
export function readBuildStampFile(file: string): BuildStamp | undefined;

/** Whether `value` is a full hex object name, SHA-1 (40) or SHA-256 (64). */
export function isFullSha(value: string): boolean;

/** Judge the build under development's stamp against `HEAD` (`null`: git cannot name it) and the build inputs changed since its commit (`null`: git does not know that commit). */
export function evaluateBuildStamp(stamp: BuildStamp | undefined, head: string | null, changedInputs: readonly string[] | null): StampVerdict;

/** Judge the pinned build's stamp: the pinned version and a clean full sha; never compared with `HEAD`. */
export function evaluatePinnedStamp(stamp: BuildStamp | undefined, pin: string | undefined): StampVerdict;
