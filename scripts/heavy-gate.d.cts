/** The environment variable that overrides the gate directory (`dl-170`, task-349 D5). */
export const GATE_DIR_ENV: string;

/** The environment variable a holder hands every process it starts: the holder's pid, so a gate inside it is nested. */
export const GATE_HOLDER_ENV: string;

/** The cap variable, `'WINGFOIL_GATE_SLOTS'`: the number of worktrees that may hold a heavy-gate slot at once (`dl-250` (b)). */
export const GATE_SLOTS_ENV: string;

/** An environment as the gate reads it. */
export type GateEnv = Readonly<Record<string, string | undefined>>;

/**
 * The machine-wide gate directory: `env.WINGFOIL_GATE_DIR` when non-empty, else `<tmpdir>/wingfoil-heavy-gate-<uid>`
 * (defaults `os.tmpdir()`, `process.getuid()`).
 */
export function gateDir(env: GateEnv, options?: { readonly tmpdir?: string; readonly uid?: number }): string;

/**
 * The cap: 1 when `WINGFOIL_GATE_SLOTS` is unset or empty, the integer for `^[1-9][0-9]*$`; anything else throws an
 * `Error` naming the variable and the value (D7).
 */
export function gateSlots(env: GateEnv): number;

/** Slot `slot` (default 1): slot 1 is `<dir>/heavy-gate.lock`, slot k >= 2 is `<dir>/heavy-gate.<k>.lock`. */
export function gateLockPath(dir: string, slot?: number): string;

/**
 * `<dir>/heavy-gate.worktree-<key>.lock`, `<key>` the first 16 hex digits of the sha256 of the worktree's realpath
 * (the path as given when it does not exist).
 */
export function gateWorktreeLockPath(dir: string, worktree: string): string;

/** `<dir>/heavy-gate.trace.jsonl`, the append-only trace `task-344` reads. */
export function gateTracePath(dir: string): string;

/** The options of {@link acquireHeavyGate}; every dependency is injectable. */
export interface HeavyGateOptions {
  /**
   * The gate directory (see {@link gateDir}); created on first use (mode `0700`). It must be a real directory, not a
   * symlink, owned by {@link HeavyGateOptions.uid}, and its trace must not be a symlink (`bug-507`).
   */
  readonly dir: string;
  /** The gate's name: `test`, `coverage`, `build` or `typecheck`. */
  readonly gate: string;
  /** The absolute worktree the gate runs in, recorded in the lock and the trace. */
  readonly worktree: string;
  /** The holder's pid; defaults to this process. */
  readonly pid?: number;
  /** The environment read for `WINGFOIL_GATE_SLOTS`, `WINGFOIL_GATE_HOLDER` and `CI`; defaults to `process.env`. */
  readonly env?: GateEnv;
  /** The load averages; defaults to `os.loadavg`. */
  readonly loadavg?: () => number[];
  /** The number of cores; defaults to `os.cpus().length`. */
  readonly cpus?: () => number;
  /** Whether a pid is a live process; defaults to `process.kill(pid, 0)` (EPERM = alive). */
  readonly isAlive?: (pid: number) => boolean;
  /** The clock, in milliseconds; defaults to `Date.now`. */
  readonly now?: () => number;
  /** One wait between polls; defaults to a real timer. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Where the one wait line and a takeover line go; defaults to stderr. */
  readonly log?: (message: string) => void;
  /** How often to poll while waiting, in milliseconds; defaults to 2000. */
  readonly pollMs?: number;
  /** The uid the gate directory must be owned by; defaults to `process.getuid()`, the check skipped without it. */
  readonly uid?: number;
}

/**
 * Take a slot of the machine-wide lock: first the worktree's lock (see {@link gateWorktreeLockPath}), then, waiting
 * while `WINGFOIL_GATE_SLOTS` live pids hold slots or (unless `CI=true`) while the 1-minute load average is above the
 * cores, the first free slot; a lock left by a dead pid or unreadable is taken over. Nested (`WINGFOIL_GATE_HOLDER`
 * names the live pid a slot records): returns at once, writing nothing. Rejects, having written nothing, on an
 * invalid `WINGFOIL_GATE_SLOTS` or a refused gate directory.
 */
export function acquireHeavyGate(options: HeavyGateOptions): Promise<{ readonly nested: boolean }>;

/**
 * Remove the slot and the worktree lock that record `pid` and write the `release` record; `false`, and nothing
 * changed, when no slot records `pid`.
 */
export function releaseHeavyGate(options: {
  readonly dir: string;
  readonly pid?: number;
  readonly now?: () => number;
  /** The gate's exit status; `null` when it ended on a signal. */
  readonly status?: number | null;
}): boolean;

/**
 * Acquire, run `run` with the environment plus `WINGFOIL_GATE_HOLDER` (the holder's pid), release unless nested;
 * resolves to `run`'s result.
 */
export function withHeavyGate(
  options: HeavyGateOptions,
  run: (childEnv: Record<string, string | undefined>) => number | null | Promise<number | null>,
): Promise<number | null>;

// task-386 (dl-250 (b), D13): declarations appended by red; green implements them and may fold them into the
// declarations above.

/** The version of the trace records, 2: every record carries `slot`, an acquire `filtered`, a release `signal`. */
export const TRACE_VERSION: number;

/** What a gate's run returns: an exit status, `null`, or the signal that ended it. */
export type GateRunResult = number | null | { readonly status: null; readonly signal: string };

export interface HeavyGateOptions {
  /** `false` for a run of the full suite, `true` for a filtered one, `null` (the default) when the caller cannot tell. */
  readonly filtered?: boolean | null;
}

/** Releases the slot and the worktree lock `pid` holds; the release record carries `status` and `signal`. */
export function releaseHeavyGate(options: {
  readonly dir: string;
  readonly pid?: number;
  readonly now?: () => number;
  readonly status?: number | null;
  readonly signal?: string | null;
}): boolean;

/** Runs `run` under the gate; resolves to the exit status, `null` on a signal. */
export function withHeavyGate(
  options: HeavyGateOptions,
  run: (childEnv: Record<string, string | undefined>) => GateRunResult | Promise<GateRunResult>,
): Promise<number | null>;
