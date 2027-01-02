---
id: spec-016-agent-execution
type: tech-spec
title: "Agent execution — adapter manifest, `agent` commands and the run record"
status: approved
scope: "src/agent (planned module) — the agent adapter manifest, `wingfoil agent execute|list|show`, and the run log"
supersedes: ""
release: "v0.3"
contributor: ""
credit: ""
tmpl_version: 260703   # Orignal template version
---

## Context

`adr-012` (drafted in this planning) decides that `wingfoil agent execute` launches **the agent's
own CLI** through a declared per-agent adapter. It does not wrap a model SDK, and context still
reaches the agent over MCP (`adr-004-mcp-over-stdio`). The approver ruled it as R2 of
`release-planning-rel-v0.3-plan`. That ADR fixes the mechanism. The contracts that the mechanism
needs are still unwritten:

- **The adapter manifest.** `dl-135-agent-run-tracking` point 5 lists what "the adapter declares, per
  agent", but no file, schema or placeholder set exists. `.wingfoil/` has no adapter anywhere:
  `ls .wingfoil` → `directives dna.yaml memory memory.yaml README.md roles.yaml WORKFLOW.md workflows
  workflows.yaml`. `dna.yaml`'s only agent declaration is `team.agents` (`.wingfoil/dna.yaml:125-128`):
  a name, `executes_as` and `approval_authority`. `AgentEntry` is `.passthrough()`
  (`src/dna/schema.ts:122-128`), so an extra field would be tolerated and not validated.
- **The `agent` command surface.** The vision plans one command:
  `wingfoil agent execute [--next] [--role ROLE] [--element TYPE:ID]` (`docs/01_vision/X_cli-cmds.md`, § "Agent
  Execution Commands", the `wingfoil agent execute` row, at this spec's writing).
  `dl-135` adds `agent list` and `agent show` and splits them across v0.3 and v0.4 (plan R5).
  `spec-006-core-domain-api` §3 has one planned row, `agentExecute` (`spec-006:196`).
- **The run record.** `dl-114-recording-agent-token-consumption` (`ready`, Q1 (A), Q2 (b), Q3 (i),
  `820fd000`), amended by `dl-135` (Q1 (a), Q2 (c), Q3 (a), `7632947b`), fixes what the record holds
  and where it lives in principle: "a run log under a declared path (`dna.yaml` `paths:`), one line
  per run, committed with the Memory operation that closes the step". The line format, the
  field names and the exact run-id rule are left open. The same holds for how the record is committed in
  v0.3, when no WingFoil code closes a step, because P4.10 step execution is v1.0 (plan R3).

Nothing of this exists yet: `grep -cE "name: '(agent|memoryAmend)" src/core/index.ts` → `0`, and
`ls src` has no `agent` directory. Without one definition, each v0.3 task on P5.3.1, P5.3.2 and
P5.4.x would invent its own manifest keys and record fields. `dl-089`'s cost metrics and the
Determinism Index's **P** measure (`dl-131-determinism-index-scope`) would then read a format
that changes from task to task.

## Specification

### 0. Terms

- **Adapter**: the declaration of how to launch one agent CLI (§2).
- **Agent**: a `dna.yaml` `team.agents[]` entry, meaning *who* runs (P2.4, `REQ-SYS-08`). An agent
  names the adapter that says *how* it is launched.
- **Launch kind**: `interactive` (the agent gets the terminal; v0.3) or `headless` (no terminal, a
  structured result; v1.0 with P4.12). `adr-012` point 4.
- **Execution mode**: `fresh`, `resume` or `reference`. It says which earlier session a run builds on
  (`dl-135` point 3). A phase's `mode` in `spec-003` (§ "Execution independence", `dl-135` Action 4)
  declares which modes the phase **allows**; `fresh` is always allowed. The mode that **runs** is
  `fresh` unless the caller asks for the other with `--resume` / `--ref` (v0.4, §7) and the phase
  allows it (`dl-135` point 4). Only `fresh` runs in v0.3.
- **Run**: one launch of an agent process by `agent execute`. A run exists, and has a record, only
  if its agent process was spawned (§3.3 step 14).

### 1. Placement

- A new module `agent`, at `src/agent`, is added to `dna.yaml` `modules` beside the nine that exist
  (`.wingfoil/dna.yaml:33-60`). It owns manifest loading and validation, the launcher, and run-log
  reading and writing.
- Its operations are registered in `CORE_MODULES` (`src/core/index.ts`) under `CoreModule.name`
  `agent`, as every pillar's are (`spec-006` §3–§4). The CLI and MCP surfaces are derived from that
  registration (§8).
- Context assembly is not re-implemented. `agent execute` calls the `spec-012`
  context builder, whose entry today is `assembleExecutionContext` (`src/core/context.ts`).
  Step resolution is not re-implemented either: it is `spec-017`'s (workflow commands and state
  deduction, drafted in the same planning). `agent execute --next` consumes `NextResult.next`
  (`spec-017` §7.3, §8), and `agent list --waiting` consumes `StatusResult.open[].frontier`
  (`spec-017` §7.4, §8).

### 2. Adapter manifest

#### 2.1 Location, kinds, and the link from DNA

```
.wingfoil/agents/
├── built-in/<adapter>.yaml    ← shipped by the npm package; installed by `wingfoil init`
└── custom/<adapter>.yaml      ← written by the project
```

- The file basename is the adapter's `name`. A name present in both `built-in/` and `custom/` is a
  validation error. It is not an override: the same name in both directories would make which one
  launched ambiguous in the run record.
- `built-in/` versus `custom/` is the same structural discriminator that `REQ-SEC-07` keys
  removability on for directives and workflow templates (`05_security-compliance.md`, section
  "REQ-SEC-07 — Immutable built-in assets"; `spec-011-storage-layout`, `directives/{built-in,custom}/`,
  `workflows/{built-in,custom}/` and `agents/{built-in,custom}/`). Since `task-196`, `REQ-SEC-07` names
  built-in agent adapters beside built-in directives and workflow templates, keyed on the
  `agents/built-in/` location, and `REQ-SEC-10` names the adapter manifests `init` schema-checks. No
  `adapter remove` command exists or is planned, so there is nothing to refuse today. `wingfoil init` installs the
  built-ins, as it installs the P3.8 directive templates (`task-057`). The installed copy pins the
  launch flags in the project's git history, so two clones launch the same argv (`REQ-SYS-07`).
- `dna.yaml` `team.agents[]` gains one optional field, **`adapter: <adapter-name>`** (`spec-002`
  amendment: the field moves from tolerated by `.passthrough()` to validated). An entry that declares
  `adapter` must also declare `email` (`dl-158` Rule 2 (ii), `task-260`): the entry is the identity
  that signs the launched agent's commits (§3.2 step 4). An agent without
  `adapter` can still be named in DNA, but it cannot be launched (§3.7, `NO_ADAPTER`). The DNA stays
  the only place where *who* executes *which roles* is declared. The manifest never says which agent executes a
  role: the one place it names roles is a `launch.*.permissions` map's keys (§2.2, `dl-223` (b)), which pick the
  argv fragment of a run whose role is already resolved and grant no role to anyone.
- Manifests are read at `HEAD`, because they gate what `agent execute` launches
  (`dl-080` (B), `command-baseline` directive, `spec-006` §6).
- **What is not an adapter is reported** (`bug-290`). An adapter is a `.yaml` file directly inside
  `built-in/` or `custom/` whose basename is in `spec-009`'s ID class; only those are listed, so every
  listed name is one the loader can select. Every other entry under `.wingfoil/agents/` — another
  extension (a file ending in .yml), a nested file, a file outside the two directories, a basename outside the
  ID class (`Bad Name.yaml`) — is a diagnostic `W_ADAPTER_IGNORED`, severity `warning`, naming its path
  (`not an adapter: …`), in path order; a `.gitkeep` is not reported. Its surface is every command that
  lists the adapter tree: `agent execute`, at §3.3 step 2, prints each one as a `warning:` line, so a
  `NOT_FOUND` for an adapter written under the wrong extension follows a line that names the file.
  `wingfoil init` lists no project adapter (it refuses an initialized project), and a later command
  that lists adapters carries the same diagnostics.

#### 2.2 Schema

YAML, validated by a Zod schema in `src/agent`, through the `spec-009` two-pass entry. Unknown keys
are a validation error (`.strict()`), because a misspelt `args` key would otherwise launch the agent
without its MCP registration.

| Field | Type | Req. | Meaning |
|---|---|---|---|
| `name` | string, `spec-009` id class | yes | Equals the file basename. |
| `format` | integer | yes | Manifest format version; `1` in this spec. A manifest in a newer format is refused for its format alone, before the structural pass: the one issue `E_INVALID_FORMAT` on `format`, with `dl-149`'s message (`this file is written in format <n>; this WingFoil reads up to format 1: upgrade WingFoil`). An absent `format`, or one that is not a positive integer, is a structural error. |
| `command` | string | yes | Executable name or repository-relative path. It is resolved on `PATH` and never run through a shell. |
| `verified_with` | string | built-in: yes | The agent CLI version the built-in was checked against by hand (`adr-012` Consequences). Informational. |
| `version_args` | string[] | no | Argv that prints the agent CLI's version on stdout, run before the launch and again after the agent exits (§2.6), recorded as `agent_version` and `agent_version_after` (§4.2). Absent → both `not-reported`. |
| `launch.interactive.args` | string[] | yes | Argv template for the interactive launch (§2.3). |
| `launch.interactive.terminal` | `required` \| `optional` | no (default `required`) | Whether the interactive launch needs a terminal on stdin and stdout (§3.3 step 12, `NO_TERMINAL`). `required` for every agent CLI that owns a terminal session, and for every built-in. `optional` declares an executable that runs to completion on inherited, non-terminal stdio; the fake adapter declares it, which is how the interactive success path runs under Jest and CI with no pseudo-terminal (§2.7). |
| `launch.headless.args` | string[] | no | Argv template for the headless launch (§2.3). Read from v0.4 by the work run (§3.5, `dl-181`); an adapter without it cannot launch headless (§3.7 `NO_LAUNCH_KIND`, `dl-183` Q3 (a)). |
| `launch.headless.output` | `json` \| `jsonl` \| `none` | with `headless` | How stdout is read after a headless run: `json`, one JSON document; `jsonl`, one JSON value per line; `none`, not read. The v0.4 work run reads from it only the session id under `session.id: output` and the usage when `usage.from` names `output` (§2.6, §3.5). |
| `launch.interactive.permissions` | string[] \| map | no | The permission posture of the interactive launch (`dl-223` (b)): either one argv fragment, for every role, or a map from a role name to an argv fragment, which declares a `default` entry, the fragment of every role the map does not name. Any other shape is a manifest validation error: a scalar, a map without `default`, a value that is not a list of strings. It holds no placeholder (§2.3). §3.3 step 14 appends the run's fragment to `launch.interactive.args`. Absent, nothing is appended and the agent CLI keeps its own posture. A map's keys name roles only to pick a fragment for a run whose role is already resolved (§3.2); they are not checked against `team.roles`, since a built-in ships to projects with any role set. |
| `launch.headless.permissions` | string[] \| map | no | The same, for the headless launch: what a headless agent may do without asking (`dl-181` Q2 (a), refined per role by `dl-223` (b)), never wider than the step's role needs (`dl-181`'s ratification). Appended to `launch.headless.args` (§3.3 step 14). |
| `launch.interactive.trust`, `launch.headless.trust` | `implied` \| `prompt` \| string[] | no | How the agent CLI treats a launch directory it has not been told to trust (`bug-500`, `task-353`): `implied`, that launch never stops to ask (the CLI trusts the directory for that kind of launch, or does not check it); `prompt`, the CLI may stop at its start-up to ask whether to trust the directory; an argv fragment, the CLI's own option that tells it to trust the launch directory, appended after the permission fragment (§3.3 step 14), holding no placeholder (§2.3). Read from the agent CLI's help, of a version the manifest's comments or this spec name. Absent: nothing is declared, nothing is appended, and no start-up hint is given (§3.3 step 16). |
| `prompt.via` | `arg` \| `stdin` \| `file` | yes | How the bootstrap (§2.4) reaches the agent: as the `{bootstrap}` argument, on stdin, or as a file whose path is `{bootstrap_file}`. `stdin` is legal only for `headless`, because an interactive agent owns stdin. Every format-1 manifest declares `launch.interactive`, so a format-1 manifest declaring `stdin` is refused; the value is kept so that v1.0 can make `launch.interactive` optional for a headless-only adapter (§3.5) without changing this enum. |
| `mcp.via` | `config-file` \| `config-arg` \| `args` | yes | How the `wingfoil` MCP server is registered for the launched process (§2.5): a file, one argument holding the rendered `mcp.template`, or the server's command and argv as arguments. There is no `none`: an adapter that cannot register the server is refused (`adr-012` Consequences). |
| `mcp.template` | string | `config-file`, `config-arg`: yes | The registration, with placeholders (§2.3). Under `config-file` it is rendered to a file outside the repository and its path passed as `{mcp_config_file}`; under `config-arg` the rendered text itself is passed as the one argument `{mcp_config}` (for an agent CLI that has no option taking a configuration file's path, task-237). |
| `mcp.conflict_args` | string[] | no | Argv that exits `0` when the agent's own configuration already declares an MCP server named `wingfoil`, which the agent would merge into the server WingFoil registers (§2.5). Run before the launch as a post-run lookup runs (§2.6), no placeholder; exit `0` refuses the launch (§3.3 step 4, `MCP_SERVER_DECLARED`). Absent: no check. |
| `mcp.max_read_bytes` | positive integer | no | The largest result of one MCP read, in bytes, that the agent hands its model whole (`bug-374`): a longer tool output may reach the model cut. `agent execute` compares it with the largest page of the session Resource the bootstrap names (`spec-004` §2.1, pages of at most 32,768 bytes) and warns when that page is larger (§3.3 step 8); nothing is refused. Read from the agent CLI's documentation or checked by hand, at a version the manifest's comments or this spec name; a limit the agent CLI states in tokens is converted to bytes by the manifest's author. Absent: nothing is compared. Optional at format 1, as `launch.*.trust` and `mcp.conflict_args` were added. |
| `session.id` | `assign` \| `output` \| `lookup` \| `none` | yes | How the session id is obtained (§2.6). |
| `session.assign_args` | string[] | `assign`: yes | Argv fragment carrying `{session_id}`, appended to the launch argv. |
| `session.lookup_args` | string[] | `lookup`: yes | Argv run after the agent exits. Its stdout is one JSON value. |
| `session.field` | JSON path | `output`/`lookup`: yes | Where the id sits in that JSON. |
| `session.resume` | `{ supported: bool, args?: string[] }` | yes | Resume support and argv, with `{session_id}` (`dl-135` point 5). `args` is required with `supported: true`. Read from v0.4 (§7). |
| `usage.from` | `output` \| `lookup` \| `transcript` \| `none`, or a list of `output`, `lookup` and `transcript`, each at most once | yes | Where token usage and model come from (`dl-114` Q3 (i), `dl-188` part 1 (c)): one source, or several tried in the list's order (§2.6). `output` is legal only with `launch.headless.output: json` or `jsonl` (`dl-253` (b)). |
| `usage.lookup_args` | string[] | with `lookup`: yes | As `session.lookup_args`; may be the same argv. |
| `usage.fields` | map | with `output` or `lookup`: yes | JSON paths, in the lookup's document or the headless output's, for `model`, `input`, `output`, `cache_read`, `cache_write`. A path not declared, or absent in the JSON, yields `not-reported`, never `0`. |
| `usage.transcript.path` | string | with `transcript`: yes | Where the agent CLI writes its session transcript on the host, a JSON Lines file (`dl-188` part 1 (a)): an absolute path once its placeholders `{home}`, `{launch_dir_slug}` and `{session_id}` are rendered (§2.3). Read after the agent exits (§2.6); never committed, and never named in the record or in a message. |
| `usage.transcript.select` | `{ field: <JSON path>, equals: <string> }` | with `transcript`: yes | Which lines of the transcript are the agent's messages: those whose value at `field` is the string `equals`. |
| `usage.transcript.message_id` | JSON path | no | The id of one message, for an agent CLI that writes one message over several lines: selected lines with the same id count as one message, the last of them read. Absent: every selected line is one message. |
| `usage.transcript.fields` | map | with `transcript`: yes | JSON paths, within a selected line, for `model`, `input`, `output`, `cache_read`, `cache_write`, with `usage.fields`' rules. |
| `summary.export_args` | string[] | no | Argv exporting a session summary (`dl-135` point 5). Read from v0.4 for `reference` (§7). |

There is deliberately no `env:` field. Credentials stay inside the agent CLI (`adr-012` point 1).
WingFoil passes its own environment through unchanged, and a manifest, which is git-tracked and
secret-scanned (`REQ-SEC-08`, `spec-007`), has nowhere to hold a value that would need scanning.

#### 2.3 Placeholders

A closed set. Each placeholder fills **one or more whole argv elements**: every placeholder fills
exactly one, except `{mcp_args}`, which expands to several. Concatenation inside an element is not
allowed. An unknown placeholder, or one used outside the fields listed, is a manifest validation
error (`dl-090` Q3 (a): "argv, no shell. … Interpolation fills whole arguments only").

| Placeholder | Value | Legal in |
|---|---|---|
| `{bootstrap}` | the bootstrap text (§2.4) | `launch.*.args` when `prompt.via: arg` |
| `{bootstrap_file}` | absolute path of a file holding the bootstrap | `launch.*.args` when `prompt.via: file` |
| `{mcp_config_file}` | absolute path of the rendered `mcp.template` | `launch.*.args` when `mcp.via: config-file` |
| `{mcp_config}` | the rendered `mcp.template` itself, verbatim, as one argv element | `launch.*.args` when `mcp.via: config-arg` |
| `{mcp_command}` | the MCP server executable (§2.5) | `mcp.template`; `launch.*.args` when `mcp.via: args` |
| `{mcp_args}` | the MCP server's argv; expands to **several** elements in `args`, to a JSON array in `mcp.template` | same as `{mcp_command}` |
| `{session_id}` | the assigned or recorded session id | `session.assign_args`, `session.resume.args`; `session.lookup_args` and `usage.lookup_args` only when `session.id: assign` (under `lookup` or `output` the id is not known before the lookup, and using it there is a manifest validation error); `usage.transcript.path`, under any `session.id` but `none`, since the transcript is read after the session id is known |
| `{home}` | the home directory of the user who runs `agent execute`, as the operating system reports it | `usage.transcript.path`, as its first segment |
| `{launch_dir_slug}` | the launch directory (§3.1: the project root, a linked worktree included), its symbolic links resolved, with every character other than `A`–`Z`, `a`–`z` and `0`–`9` replaced by `-`: the name Claude Code gives a project's folder of transcripts (`task-236`'s pass, launched in `…/.wf2-wt/task-236`, found its session file under `-…--wf2-wt-task-236/`) | `usage.transcript.path` |

`usage.transcript.path` is a path, not an argv: each of its placeholders fills one whole segment between two `/`,
except that the last segment may be `{session_id}` followed by a literal extension (`{session_id}.jsonl`). A path that
is not absolute once rendered, or a segment that renders as `.` or `..`, yields `not-reported` and a `warning:` line
(§2.6); it never launches anything.

In `mcp.template`, `{mcp_command}` renders as JSON string content (the template quotes it) and `{mcp_args}` as a
JSON array of strings, with every U+007F written as the escape `\u007f`: the rendered text is valid JSON (for
`config-file`) and valid TOML (for `config-arg`, which a TOML-reading agent CLI such as Codex parses), whatever the
command and arguments hold. A command or argument holding an unpaired surrogate (a code unit U+D800–U+DFFF that is
not half of a pair, which a Windows path can hold) has no representation in either, so it is refused at §3.3
step 10, before anything is spawned (§3.7; `task-355`, `bug-371`).

Some placeholders are also **required**, so that a manifest that validates can launch. A missing one
is a manifest validation error naming the field:

- every declared `launch.*.args` carries the placeholder its `prompt.via` names (`{bootstrap}` for
  `arg`, `{bootstrap_file}` for `file`; `stdin` names none) and the ones its `mcp.via` names
  (`{mcp_config_file}` for `config-file`; `{mcp_config}` for `config-arg`; both `{mcp_command}` and `{mcp_args}` for `args`). Without
  them the agent starts without its bootstrap, or without the `wingfoil` server `adr-012` makes
  mandatory;
- `session.assign_args` carries `{session_id}` when `session.id` is `assign`. Without it the assigned
  id never reaches the agent, and the run record names a session that does not exist;
- `session.resume.args` carries `{session_id}` when `session.resume.supported` is `true`.

Temporary files (`{bootstrap_file}`, `{mcp_config_file}`) are created in the operating system's
temporary directory, never inside the repository, and are removed when `agent execute` exits.

#### 2.4 Bootstrap prompt

The bootstrap is the only text WingFoil puts into the agent's initial prompt. Its bytes are a pure
function of `(role, element, run id, state_ref, agent, build)`, `agent` being the `team.agents` entry §3.2 step 4
selects, read at `HEAD`, and `build` the launching build's signature `"<semver> (<sha>)"`, the value of `dl-111`'s
`WingFoil-Version:` trailer and of the run record's `wingfoil` field (§4.2). It has no clock and no host data, and it
is LF-terminated (`REQ-SYS-07`, `REQ-STATE-09`). It is a fixed template owned by this spec:

```
WingFoil run {run_id}: act as role "{role}" on element {type}:{id}.
Your context is assembled at commit {state_ref} and served by the "wingfoil" MCP server
registered for this session. Load it before any other action: {context_instruction}
{cli_line}
{handoff_line}
{attribution_line}
```

**The CLI the agent runs** (`dl-180` invocation (c), `bug-369`). The agent's CLI work runs the build that launched
it, the one that serves its context (§2.5). Before the spawn, `agent execute` writes a `wingfoil` shim into a
directory of its own inside the run's temporary directory (§2.3: outside the repository, removed when `agent execute`
exits): on POSIX an owner-only executable `sh` script that runs that build's Node executable and `dist/cli.js` with
the arguments it is given; on Windows a `wingfoil.cmd` that does the same (written, not exercised by CI, which runs on
Linux). The agent is spawned (§3.3 step 14) with WingFoil's environment and three changes: the shim's directory first
on `PATH`, `WINGFOIL_CLI` set to the shim's absolute path, and `WINGFOIL_AGENT` set to the selected entry's `name`
(`spec-018` §1.1), whatever either variable held. `agent execute`'s own environment is not changed, and its own
child processes — the MCP pre-flight (step 11), the conflict probe (step 4) and the post-run lookups (§2.6) — get it
unchanged. `{cli_line}` names the invocation; the shim's path is in the environment only, never in the bootstrap:

```
Run WingFoil commands as "wingfoil <command>": the build that launched you is first on your PATH, and "wingfoil --version" prints "{build}"; if it prints anything else, run "$WINGFOIL_CLI" in place of "wingfoil".
```

A shell profile that puts another directory before the shim's (a Node version manager's, say) makes a plain
`wingfoil` reach another build; the version check tells the agent, and `$WINGFOIL_CLI` reaches the launching build
whatever `PATH` holds.

`{attribution_line}` carries the AI-attribution rule of the `git-conventions` directive §7 as `spec-018` §2 has the
verbs apply it (`spec-018` Consequences; `dl-117` Action 4; approver ruling R20 Q8, `release-planning-rel-v0.3-plan`),
with the entry that signs (`dl-158` Rule 1 (a)) — its `name` and `email`, which an entry declaring `adapter` always
has (§2.1):

```
Commits wingfoil writes for you already end with "Co-Authored-By: {agent_name} <{agent_email}>" and an "AI-Model:" trailer: pass --ai-model <your model identifier> to each wingfoil command that writes a commit, or that trailer records "AI-Model: not-reported"; end a commit you write yourself with git commit with the trailer paragraph "Co-Authored-By: {agent_name} <{agent_email}>" and "AI-Model: <your model identifier>"; never run memory approve, memory reject, memory amend or memory decide, which refuse in your session (git-conventions §7). While an element you submitted waits for the approver, do not edit its body: a correction goes through the approver's memory amend, or a reject and a new submit (dl-184).
```

A `wingfoil` command the agent runs writes the two trailers itself (`spec-018` §2): `WINGFOIL_AGENT` names the
signing entry (`spec-018` §2.3) and `--ai-model`, else `WINGFOIL_AGENT_MODEL`, the model (`spec-018` §2.4). So the
line no longer tells the agent to amend a commit `wingfoil` wrote, which would leave two pairs (`bug-535`); the
amend recipe stays for a commit the agent writes with plain `git commit` (`git-conventions` §8). WingFoil learns the
model only after the run, if at all (§2.6), so it never fills `<your model identifier>`: an `AI-Model:` value on a
commit the agent wrote is the agent's own claim (`bug-370`). The approver-gated verbs refuse an agent's session
(`spec-018` §3). A submitted element keeps its body until the approver decides (`spec-008` §2, `dl-184`), so the line's
last sentence tells the agent before `memory approve` refuses what it edited. The `agent: record <run-id>` commit is
WingFoil's, not the agent's: it keeps §4.4's form and carries no agent trailer (`spec-018` §1.1).

`{handoff_line}` is one of two fixed literals, chosen by the element type's template (read at `HEAD`):
`Record your handoff in the element's "## Execution Notes" section.` when the type's
`template.file` contains a `## Execution Notes` heading, else
`Record your handoff in the element's body and in your commit messages.` Today the section exists in
the `task`, `release` and `release-line` templates; the `bug` template's section is `## Triage &
Execution Notes`, so a bug gets the fallback line; and it is absent from `adr`, `decision-log`,
`tech-spec` or `service` (`grep -l "^## Execution Notes$" .wingfoil/memory/templates/*`). The `plan`
template has carried the section since `task-213` (`dl-115` Q1 (A)), so a plan gets the
`## Execution Notes` line.

`{context_instruction}` names the MCP primitive that carries the assembled context: the
`{role}-session` Prompt (`spec-004` §3.1), which gains the optional arguments `element` and `state`
and with them returns the `spec-012` §7 payload for `(role, element, state)`; without them it is
unchanged (approver ruling R18, 2026-09-30, `release-planning-rel-v0.3-plan`; the `spec-004` §3.1–§3.2 amendment is carried to a task). A Prompt keeps
`adr-004`/`REQ-INT-07`'s "via MCP" and resolves at the
pinned `state`, not the working tree, so the **I** component is exactly `spec-012`'s `(role, element,
stateRef)`. Since approver ruling (a) of 2026-10-13 (`task-236`; D-E, 2026-10-14) the instruction names
not the Prompt but the session **Resource** `wingfoil://session/{role}/{element}/{state}` (`spec-004` §2.1),
which serves the Prompt's text for the same arguments, byte for byte, from the same builder: the `claude-code`
built-in's by-hand pass found that Claude Code 2.1.296 gives its model tools to read MCP Resources and none to
get an MCP Prompt, which it offers only as a command the user types. The Prompt stays served, unchanged, and is
not offered as an alternative: one instruction, so the model has nothing to choose (`dl-131`). The template is
never listed (its `state` is any commit), so the instruction gives the full URI. This one Resource is the
exception to R5's "agent Resources are v0.4" (Q7). Its literal is:

```
Read the MCP resource "wingfoil://session/{role}/{type}:{id}/{state_ref}".
```

A context longer than one page is paged (`spec-004` §2.1, `bug-374`): each page's last line names the next page's
URI, so the instruction above is unchanged and an agent reads on from the page it is given.

Changing any literal above is a revision of this spec, because the bootstrap is part of the **I**
component (`dl-131`).

#### 2.5 MCP registration

- The server that WingFoil registers is **the build that is running `agent execute`**:
  `{mcp_command}` is the Node executable, and `{mcp_args}` is
  `[<that build's dist/cli.js>, "--project", <the project root>, "mcp"]` (`spec-014-mcp-server-entry-point`;
  from `minor-v0.4`, `spec-008` §2 `--project`, `dl-198`), the root being the one `agent execute` resolved. The
  context served then comes from the same code that validated it before launch, and the run record's `wingfoil`
  field names it (§4.2). The server serves that root whatever working directory the agent CLI starts it in, and
  the step 11 pre-flight starts it with the same arguments. The root is in the registration only, never in the
  bootstrap (§2.4: no host data), nor in the run record.
- A project's own registration (`.mcp.json`, `dl-026-repo-versioned-mcp-server-config`) is not read
  and not modified. An agent that also reads it may see two `wingfoil` servers. The adapter template
  names its server `wingfoil`, and whether the agent's own precedence rules pick the adapter's is
  checked by hand in the built-in adapter's `verified_with` pass. It is not asserted here. For
  `claude-code` at `2.1.296` the pass found that the adapter's `--mcp-config` server is the one used and a
  same-named `.mcp.json` server is shadowed, not started (`task-236`, 2026-10-14). For `codex-cli` at `codex-cli
  0.145.0` the pass found that, with a same-named server in the project's `.codex/config.toml` loaded (the scratch
  directory was trusted before the checked run), the server Codex started has the command and args of the adapter's
  `-c mcp_servers.wingfoil=…` override: the session Resource, which only the build under test serves, was read
  (`task-237`, 2026-10-14). **The override merges** (`codex-cli 0.145.0`, observed by hand on 2026-10-15, `bug-372`):
  the keys of a same-named table in a trusted project's `.codex/config.toml` that the override does not set (`env`,
  `cwd`, …) are kept, the keys it sets win, and a nested table it sets merges as well: `env = {}` in the override
  leaves the project's `env` entries in place (observed by hand on 2026-11-09 with `codex -c
  'mcp_servers.wingfoil={command="codex",args=["mcp-server"],env={}}' mcp get wingfoil`); the project's layer loads
  only once the directory is trusted. So a
  project's `wingfoil` table can reach the server WingFoil registers, and a `cwd` can make it serve another
  repository's context. An adapter whose agent merges declares `mcp.conflict_args` (§2.2), and `agent execute`
  refuses to launch while the agent's configuration declares a server named `wingfoil` (§3.3 step 4,
  `MCP_SERVER_DECLARED`); `codex-cli` declares `[mcp, get, wingfoil]` (§2.8), whose exit status the agent CLI's own
  layering decides, trust included: `0` with a trusted project's `wingfoil` table, `1` (`No MCP server named
  'wingfoil' found.`) for an untrusted one or none (2026-11-09). Whether a user-level `wingfoil` table merges the
  same way was not observed.

#### 2.6 Session id, usage, model

- **`assign`**: WingFoil chooses the id before launch and passes it through `session.assign_args`.
  The value is a UUID version 5 (RFC 4122 §4.3) over a fixed namespace and the string
  `<session salt>\n<run id>`. The namespace is itself the version 5 UUID of the name
  `wingfoil:spec-016:session` in RFC 4122's URL namespace: `a432dcd6-576d-5991-9503-2b23aa4139db`. The
  id is unique per clone and run and derived, and it discloses nothing about the host: the committed record no
  longer lets a guessed repository path be tested against it (`dl-168` Q1 (b)). The run id stays the identifier
  WingFoil relies on (`dl-135` Q3 (a)).
  - **The session salt** is 32 random bytes, written once per clone as 64 lowercase hexadecimal digits and a line
    feed to the file `wingfoil/session-salt` of the repository's common git directory (`git rev-parse
    --git-common-dir`), so the linked worktrees of a clone share it and never mint a second one. It is outside the
    working tree, so it is never committed and needs no `.gitignore` entry (`spec-011` § `.gitignore` policy). The
    first launch under `assign` that finds no salt creates it, owner-only (file `0600`, directory `0700` on POSIX),
    atomically: the bytes go to a temporary file in the same directory, which is then hard-linked to the salt's name,
    and when that name already exists — a concurrent launch won — the existing salt is read and used, so two
    launches of one clone never use two salts. A salt that exists but is not exactly that text is refused before the
    banner, `VALIDATION`, `the session salt in the git directory (wingfoil/session-salt) is not 64 lowercase
    hexadecimal digits: remove it, and a new one is created at the next launch`; a salt that cannot be created or read
    is refused there too, `IO`, `cannot create or read the session salt in the git directory (wingfoil/session-salt):
    <cause>`, the cause naming no absolute path. Nothing is launched and nothing is recorded on either refusal. A
    dry run computes no session id and creates no salt.
  - The salt is the one random value of a launch. It enters the session id only — never the bootstrap, the
    context, the run id or any other record field (`determinism`, "context assembly").
  - Records committed before the salt keep the session ids they hold, which hashed the repository root: they are
    history, read as any other record and never rewritten (`dl-168` ratification).
- **`output`**: read from the stdout of a headless run (the v0.4 work run, §3.5), after the agent exits: under
  `launch.headless.output: json` the whole stdout is one JSON document and the id is at `session.field`; under
  `jsonl` each line is one JSON value, and the id is the first non-empty string found at `session.field`, lines
  in order (a line that is not JSON, or has no such value, is passed over). At most 1 MiB of stdout is kept for
  `json`, and a line over 1 MiB is passed over for `jsonl`. No id found, invalid JSON under `json`, or more than
  1 MiB yield `not-reported` and one `warning:` line naming the adapter and the cause; the run never fails for
  it. For an interactive launch it degrades to `not-reported` silently, because stdout belongs to the agent.
- **`lookup`**: run `session.lookup_args` after the agent exits, with a 10 s time limit; any
  failure yields `not-reported` and a `warning:` line on stderr (§3.4). The lookup never fails the
  run.
- **How a lookup runs.** Every post-run command — `version_args`, `session.lookup_args`,
  `usage.lookup_args` — is the adapter's `command` followed by that argv, placeholders rendered as in
  §2.3, run with no shell, in the project root, with WingFoil's environment, under the same 10 s limit.
  An argv declared for both the session and the usage runs once. A lookup that fails, times out,
  prints more than 1 MiB on stdout or on stderr (each stream is bounded; a lookup whose stdout
  is valid but whose stderr exceeds the limit loses its values too) or prints no JSON, and a value present in its JSON with the wrong type (a `model` that is not a non-empty
  string, a count that is not a non-negative integer, a session id that is not a non-empty string),
  yield `not-reported` and one `warning:` line naming the adapter, the lookup and the cause; an absent
  value yields `not-reported` silently.
- **The agent CLI's version** (`dl-180` version (b), `bug-366`). `version_args` runs twice, each time as a lookup
  runs: once before the launch, right before §3.3 step 13's banner, and once with the post-run lookups of step 16.
  The first non-blank line the first prints is `agent_version`, the version that ran; the first non-blank line the
  second prints is `agent_version_after` (§4.2). The two runs are never merged into one. A read that fails or prints
  nothing yields `not-reported` and one `warning:` line, `adapter '<name>': version_args <cause> before the launch:
  agent_version recorded as not-reported` or `adapter '<name>': version_args <cause> after the run:
  agent_version_after recorded as not-reported`, `<cause>` being `printed nothing` or `failed (<reason>)`; neither
  refuses the launch nor fails the run. When both are reported and differ, the agent CLI changed during the run (a
  CLI that updates itself mid-session): the record keeps both, and one `warning:` line says so, `adapter '<name>':
  the agent CLI changed during the run: version_args printed '<agent_version>' before the launch and
  '<agent_version_after>' after it`. A dry run reads neither.
- **`none`**: `not-reported`.
- **Usage and model** (`dl-114` Q3 (i), `dl-188` part 1 (c)) come from the sources `usage.from` names, after the
  session id is known. A list is tried in its order: the first source that yields at least one value — a count or
  the model — supplies the model and all four counts, its unreported ones staying `not-reported`; the sources after
  it are not read, and values of two sources are never mixed. A source that yields nothing passes to the next; when
  none yields, the model and the counts are `not-reported`.
  - **`lookup`**: `usage.lookup_args`, run and read as a lookup, its values at the paths `usage.fields` declares.
  - **`output`**: the stdout of a headless run whose adapter declares `launch.headless.output: json` or `jsonl`, its
    values at the paths `usage.fields` declares. An interactive launch yields nothing from it, silently, because
    stdout belongs to the agent.
    - Under `json`, kept as for the session id (at most 1 MiB, one JSON document); invalid JSON or more than 1 MiB
      yield nothing and one `warning:` line.
    - Under `jsonl` (`dl-253` (b)), read line by line, every line that is a JSON object; a line that is not one, or is
      over 1 MiB, is passed over, and the stream as a whole has no size limit. Each count is the sum of the non-negative
      integers found at its path over those lines, because a run that goes on after a first result event prints one per part,
      each with the usage of its own part only. A count no line carries is `not-reported`, never `0`. The model is the
      distinct non-empty strings found at its path, sorted and joined with `, `. A value of the wrong type (a
      count that is not a non-negative integer, a model that is not a string) is passed over, the other lines still
      counting, with one `warning:` line per path: `adapter '<name>': the headless output's <key> is not a non-negative
      integer in a line: that line not counted` (`model`: `the headless output's model is not a string in a line: that
      line not read`). An empty model is passed over silently. Lines that carry no value at the declared paths yield nothing,
      silently; a stream with no line that is a JSON object yields nothing and one `warning:` line, `adapter '<name>':
      the headless output has no JSON object line: model and tokens not read from it`. An adapter whose events carry
      running totals at a path does not declare it here, since the sum would count them more than once.
  - **`transcript`**: the lookup over the agent's session transcript (`dl-188` part 1 (a)), the file at
    `usage.transcript.path`, rendered with the session id the record holds, read after the agent exits, line by
    line, under the same 10 s limit. A line that is not JSON is passed over; the selected lines
    (`usage.transcript.select`), one per message under `usage.transcript.message_id`, are the messages. Each count is
    the sum of the integers found at its path over the messages; a count no message carries is `not-reported`, never
    `0`. The model is the distinct non-empty strings found at its path, sorted and joined with `, `, or
    `not-reported` when there is none. A session id that is `not-reported`, a file that is absent or unreadable, a
    path that does not render as an absolute path, a read that exceeds the limit, and a value of the wrong type (a
    count that is not a non-negative integer, a model that is not a string) yield nothing for that source, or that
    value, and one `warning:` line naming the adapter, `usage.transcript` and the cause, never the path. The file is
    the agent vendor's, not a declared interface: the adapter pins its shape by `verified_with`, as every other
    declaration, and a mismatch degrades the record to `not-reported`, never corrupts it. The transcript is read
    after the run only: nothing of it enters the bootstrap or the context (`determinism`), and only the counts and
    the model reach the record.
- The record's `model` is a value WingFoil read
  from the adapter's declared lookup; `not-reported` says it read none. WingFoil never knows the model before the
  launch (`spec-018` §2.4), so the `AI-Model:` trailers on the commits the agent wrote during the run carry what the
  agent passed (`--ai-model`, `WINGFOIL_AGENT_MODEL`) or `not-reported`: the agent's own claim, never a value
  WingFoil read. A record whose `model` is `not-reported` therefore says that any model those trailers name is
  unverified (`bug-370`).
- **`not-reported` is the literal string**, never `0`, `null` or an absent key (`dl-114` Decision: "a
  run whose agent reports no usage records that explicitly, never a zero").

#### 2.7 The fake adapter

CI cannot launch a real agent, because it has no credential, no network guarantee and no fixed model
(`adr-012` point 6). The fake is **not** a built-in. It is a custom adapter in the test fixtures, so
that the path tests exercise is the one every project adapter takes:

- `test/fixtures/agents/fake-agent.cjs`, a Node script that:
  - writes its argv, its stdin and its received environment names (not values) to a file named by an
    environment variable the test sets;
  - optionally connects to the `wingfoil` server given in its MCP config, and performs `initialize`
    and reads the session Resource the bootstrap names (§2.4; until `task-236`, the `{role}-session` Prompt
    fetch with `element` and `state`);
  - optionally calls the headless result Tool (v1.0);
  - prints a declared JSON document (session id, model, usage) for `output`/`lookup`;
  - optionally writes a declared transcript for the session id it was launched with, under the home directory and
    the launch directory's folder name, as §2.6's `transcript` reads it, and optionally prints, after its launch, a
    version other than the one it printed before, as an agent CLI that updates itself during a session (`bug-366`);
  - exits with a declared code, or waits to be killed by a signal;
  - optionally records each signal it receives, so a test can count the deliveries of one signal
    (§3.3 step 15, `task-355`), and starts a long-running process of its own, whose pid it records, so a
    test can see whether a child of the agent outlives the run.
- `test/fixtures/agents/custom/fake.yaml`, declaring that script with every manifest field
  exercised and `launch.interactive.terminal: optional`. Jest and CI give the child no terminal on
  stdin and stdout, so this is what lets the interactive success path (spawn, wait, lookups, record,
  commit) run headless with no pseudo-terminal dependency.
- A second fixture manifest for the same script declaring `terminal: required`, which proves
  `NO_TERMINAL` at §3.3 step 12. Because that check is the last before the spawn, every other refusal
  of §3.7 (including the verbatim BDD refusals of P5.3.1 sc. 3, P5.3.2 sc. 3, P5.4.3 sc. 3 and
  P5.4.4 sc. 3) is reached headless with either fixture.
- The `e2e-smoke` gate (`dl-023`, `dl-099`) uses the same fake from a fresh `init` project, so the
  packaged tarball is exercised without an agent.

The exact script paths are the implementing task's choice. `task-200` chose
`test/fixtures/agents/fake-agent.cjs` for the script, whose header documents its argv and the
environment variables a test declares its behaviour with, and `test/fixtures/agents/custom/fake.yaml`
and `custom/fake-terminal.yaml` for the two manifests. What this section fixes is that the fake
is a **custom** adapter, that it covers every §2.2 field, and that no test needs a terminal. A real
agent's terminal behaviour is covered only by the built-in adapter's `verified_with` pass by hand
(§2.8).

#### 2.8 Built-in adapters in v0.3

v0.3 ships **two** built-in adapters (approver ruling R17, 2026-09-30, `release-planning-rel-v0.3-plan`), so the adapter shape is proven
against two vendors in the release that introduces it, as the North Star's "different AI agents"
needs:

| `name` (file basename) | Agent CLI | `command`, `launch.interactive.args`, `prompt.via`, `mcp.*`, `session.*`, `usage.*` | `verified_with` |
|---|---|---|---|
| `claude-code` | Claude Code | `command: claude`; `launch.interactive.args: ["{bootstrap}", --mcp-config, "{mcp_config_file}"]`; `prompt.via: arg`; `mcp.via: config-file`; `session.id: assign` with `[--session-id, "{session_id}"]`, resume `[--resume, "{session_id}"]`; `usage.from: [transcript, output]` (v0.4, `task-337`: the usage table below); launch, MCP and session id checked by hand on 2026-10-14 with 2.1.296 (`task-236`), resume from `--help` only | the pass ran on `2.1.296 (Claude Code)` (`task-236`); the manifest has one `verified_with`, the headless table's |
| `codex-cli` | Codex CLI | `command: codex`; `launch.interactive.args: [-c, "{mcp_config}", "{bootstrap}"]`; `prompt.via: arg`; `mcp.via: config-arg` with the template `mcp_servers.wingfoil={command = "{mcp_command}", args = {mcp_args}, enabled = true, required = true}` and `mcp.conflict_args: [mcp, get, wingfoil]` (`task-356`, §2.5); `session.id: output` with `session.field: thread_id`, read from the headless launch's `--json` events (the first event, `thread.started`, carries it; `codex exec resume <id>` accepts it) (§2.6; an interactive run records `not-reported`), resume not supported until §7's resume ships; `usage.from: none` (`task-237`; from `codex --help` of `codex-cli 0.145.0`; checked by hand on 2026-10-14 with codex-cli 0.145.0 (ChatGPT sign-in); the conflict check and the session field by hand with `codex-cli 0.145.0`, `task-356`) | `codex-cli 0.171.0` (`task-392`'s pass H1) |

Each built-in declares `launch.interactive.terminal: required` (§2.2) and carries `verified_with`,
the agent CLI version whose own help output and documentation its declarations were checked against by
hand (`adr-012` Consequences). This spec quotes no vendor command, flag or output format as a fact:
none is established in the repository (`grep -rniI codex --exclude-dir=node_modules --exclude-dir=.git .` finds only
R17's line in the plan). An agent CLI that the verification finds unable to register the `wingfoil` MCP server
for the launched process cannot be a built-in, because `mcp.via` has no `none` (§2.2). Likewise,
the verification checks that the launched agent can act on §2.4's `{context_instruction}`, that is,
that its model can read the session Resource it names without the user's intervention (the
`{role}-session` Prompt until `task-236`, whose pass found Claude Code's model cannot get a Prompt). An agent CLI that cannot is not a built-in until the context primitive is revisited with
the approver (ruling R18). Nothing in this repository establishes this capability for any agent CLI.
If the verification finds either agent CLI unable to meet §2.2 (MCP registration) or the check above,
the implementing task stops and returns the choice to the approver; R17 is not silently narrowed.

Each built-in also declares `mcp.max_read_bytes` (§2.2): `claude-code` 49,152, `codex-cli` 32,768, the largest size of
one MCP read that a by-hand pass saw reach the model whole (`bug-573`, `task-392`). The pass ran on 2026-12-19 with
`2.1.353 (Claude Code)` and `codex-cli 0.171.0`, and `verified_with` moves to those versions.

**The headless launch of the built-ins (v0.4, `task-335`; `dl-181` Q3 (c), Action 3).** Each built-in gains a
`launch.headless` block for the work run (§3.5), read from its agent CLI's own help output of the version the
table's Read from column names, keeping `prompt.via: arg` (the bootstrap is the CLI's positional prompt in both launches) and
the MCP registration of its interactive launch, and declaring `output: none`, since the work run reads nothing
from stdout (§2.2), except `codex-cli`, which declares `output: jsonl`: its work run's stdout is read for the session
id only (§2.6, `task-356`), and `claude-code`, which declares `output: jsonl` from `task-425` on (`output: json` from
`task-337`): its work run's stdout is one JSON event per line, whose `result` events are read for the usage when the
transcript yields none (§2.6, the usage table below):

| `name` | `launch.headless` | Read from | `verified_with` |
|---|---|---|---|
| `claude-code` | `args: [-p, "{bootstrap}", --output-format, stream-json, --verbose, --mcp-config, "{mcp_config_file}"]`, `output: jsonl` (`-p`/`--print`, "print response and exit"; `--output-format stream-json`, which works only with `--print`, and `--verbose`, `task-425`; the prompt before `--mcp-config` for the reason of the interactive launch; `session.assign_args` still closes the list) | `claude --help` of `2.1.310 (Claude Code)`, which still lists every flag of the interactive launch, `--session-id` and `--resume`; `--output-format` with `stream-json`, and `--verbose`, in the help of `2.1.353 (Claude Code)` | `2.1.353 (Claude Code)` (`task-392`'s pass H1; the by-hand pass of the headless role map ran on `2.1.322 (Claude Code)`, `task-339`) |
| `codex-cli` | `args: [exec, --json, -c, "{mcp_config}", "{bootstrap}"]`, `output: jsonl` (`codex exec`, "run Codex non-interactively", which takes `-c` and the prompt as its positional; `--json` prints its events to stdout as JSONL, the source of the session id, `task-356`) | `codex exec --help` of `codex-cli 0.145.0` | `codex-cli 0.171.0` (`task-392`'s pass H1) |

The by-hand pass of a headless launch, as `task-236` and `task-237` made for the interactive one (the agent starts
with no terminal, registers the `wingfoil` server, reads the session Resource and exits), is recorded in
`task-335`'s Execution Notes with the version it ran, before any project relies on the block.

**The posture of the built-ins' headless launch (v0.4, `task-339`; `dl-223` (b), Action 3).** Each built-in
declares `launch.headless.permissions` as a role map, read from its agent CLI's own help output of the version the
table's Read from column names. `default`, the entry of every role the map does not name, grants reading only. `developer`,
`qa` and `architect`, whose work edits files, runs the tests and the `wingfoil` verbs and commits, are granted that and
no publishing step — the verbs run through the project's own copy of wingfoil, in any of the forms a project uses:
bare (`node_modules/.bin` on `PATH`, or an alias), `npx wingfoil …` or `npm run wingfoil -- …`; `reviewer`, whose work reads history and diffs and runs the tests (`dl-223` Context), is granted
reading and running them:

| `name` | `default` | `developer`, `qa`, `architect` | `reviewer` | Read from |
|---|---|---|---|---|
| `claude-code` | `[--permission-mode, dontAsk, --allowedTools, Read, Glob, Grep]` (`dontAsk` is chosen to deny every tool no rule allows, so that a headless agent never waits on a prompt nobody can answer; the help lists the mode without describing it, so the by-hand pass below settles it) | `default`'s, with `Edit`, `Write`, `"Bash(git *)"`, `"Bash(npm *)"`, `"Bash(npx *)"`, `"Bash(node *)"` and `"Bash(wingfoil *)"` allowed (with `"Bash(npx *)"` and `"Bash(npm *)"`, the three forms the project's own wingfoil runs in), then `--disallowedTools` with `"Bash(git push *)"` and `"Bash(npm publish *)"` | `default`'s, with `"Bash(git log *)"`, `"Bash(git show *)"`, `"Bash(git diff *)"`, `"Bash(git status *)"`, `"Bash(npm test *)"`, `"Bash(npm run *)"` and `"Bash(npx jest *)"` allowed | `claude --help` of `2.1.310 (Claude Code)`: `--permission-mode` and its choices, `--allowedTools` and `--disallowedTools` ("Comma or space-separated list of tool names", the example `"Bash(git *) Edit"`) |
| `codex-cli` | `[--sandbox, read-only]` | `[--sandbox, workspace-write]` | `[--sandbox, workspace-write]`: the narrowest sandbox the tests can run in, since they write the build | `codex exec --help` of `codex-cli 0.145.0`: `-s, --sandbox <SANDBOX_MODE>`, with `read-only`, `workspace-write` and `danger-full-access` |

Neither built-in declares `launch.interactive.permissions`: at a terminal a person answers the agent CLI's own
prompts. The by-hand pass of each entry (the agent starts with the fragment, reads the session Resource, can do what
its role's work needs and is refused the rest) is recorded in `task-339`'s Execution Notes with the CLI version it
ran, before any project relies on the maps: `2.1.322 (Claude Code)` and `codex-cli 0.145.0`.

**The folder trust of the built-ins (v0.4, `task-353`; `bug-500`).** Each built-in declares `trust` on both its
launches (§2.2), read from its agent CLI's own help output and checked by hand in
a directory the CLI has never opened, the pass recorded in `task-353`'s Execution Notes with the CLI version it ran
(the approver's pass of 2026-11-14 in a fresh `git init` directory, on `2.1.322 (Claude Code)` and `codex-cli 0.167.2`):

| `name` | `launch.interactive.trust` | `launch.headless.trust` | Read from |
|---|---|---|---|
| `claude-code` | `prompt`: the interactive launch shows a workspace trust dialog in a directory it has not seen, whose default answer exits, and a person at the terminal answers it | `implied`: the help says the workspace trust dialog is skipped under `-p`, and `claude -p` answered and exited `0` with no dialog | `claude --help` of `2.1.310` and `2.1.322 (Claude Code)`, and the by-hand pass |
| `codex-cli` | `prompt`: the interactive launch asks whether to trust the current folder (§2.5: a project's layer loads only once the directory is trusted) | `implied`: `codex exec` answered and exited `0` in a fresh git repository with no trust step (a directory outside any git repository needs its `--skip-git-repo-check`, which no launch meets: every launch directory is a git root, §3.1) | `codex --help` and `codex exec --help` of `codex-cli 0.167.2`, whose only trust option is `--dangerously-bypass-hook-trust`, for hooks, and the by-hand pass |

No built-in declares a fragment: neither CLI's help at those versions shows an option that tells it to trust the launch
directory. A built-in whose by-hand pass finds one declares it, and the row says so.

**The usage of the built-ins (v0.4, `task-337`; `dl-188` part 1 (c)).** `claude-code` reads its run's token counts and
model from the session transcript first, which every launch kind writes and whose name the assigned session id fixes,
and from the `result` events of a headless run's event stream only when the transcript yields none (§2.6). `codex-cli` keeps `usage.from:
none`: no source of its usage was checked.

| `name` | `usage` | Read from |
|---|---|---|
| `claude-code` | `from: [transcript, output]`; `transcript`: `path: "{home}/.claude/projects/{launch_dir_slug}/{session_id}.jsonl"`, `select: { field: type, equals: assistant }`, `message_id: message.id`, `fields: { model: message.model, input: message.usage.input_tokens, output: message.usage.output_tokens, cache_read: message.usage.cache_read_input_tokens, cache_write: message.usage.cache_creation_input_tokens }`; `fields` (the stream's `result` events, the only ones with a top-level `usage`): `{ input: usage.input_tokens, output: usage.output_tokens, cache_read: usage.cache_read_input_tokens, cache_write: usage.cache_creation_input_tokens }`, no model path | the transcript's place and its assistant messages' `usage` keys as `dl-188` describes them, checked with Claude Code 2.1.301; both, and the headless result's `usage`, re-checked by hand on `2.1.322 (Claude Code)`, the pass recorded in `task-337`'s Execution Notes; the `result` events, checked on recorded streams of `2.1.353 (Claude Code)`, in `task-425`'s |
| `codex-cli` | `from: none` | — |

The transcript's folder follows the launch directory (`{launch_dir_slug}`), so a run launched in a linked worktree
(§3.1) is read from that worktree's folder, not the main checkout's.

### 3. `wingfoil agent execute`

#### 3.1 Grammar

```
wingfoil agent execute [--next] [--workflow <ref>] [--step <key>] [--element <type>:<id>]
                       [--role <role>] [--agent <name>] [--headless | --interactive]
                       [--timeout <duration>] [--log <path>] [--format console|json|yaml]
```

| Flag / option | Source | Meaning |
|---|---|---|
| `--next` | P5.3.1, BDD sc. 1 | Resolve workflow, phase, element and role from the next step of the active instance (`spec-017` §3.3, §7.3; `REQ-STATE-03`). |
| `--workflow <ref>` | `spec-017` §3.3 (the shared selector), `REQ-STATE-03` | Selects the instance whose next step is taken: `<ref>` is a workflow name (its most recently started open instance) or an open instance id, exactly as `spec-017` §3.3 resolves the positional `<ref>` of `workflow next`. It implies `--next`, so the `agent` binding's argv `wingfoil agent execute --workflow <instance-id> --step <key>` (`spec-017` §6.1) is complete as written; giving `--next` as well changes nothing. `agent execute` has no positional to spare, so the selector is an option here; there is no `--name` spelling (`spec-017` OQ-2). |
| `--step <key>` | approver ruling R16, 2026-09-30, `release-planning-rel-v0.3-plan`; `spec-017` §4.9, §6.1 | Selects the step: a `spec-017` §4.9 step key, which must be on the frontier of the instance `--workflow` selects, else of the active instance; a key without its scope names the one frontier step of that workflow and phase (`spec-017` §4.9, `bug-468`). It implies `--next`. Without it the step is `NextResult.next`. It is what lets each frontier step's `agent` binding launch on its own step when the frontier holds several (parallel `dev-loop`s, `dl-014`), mirroring `memory add --workflow <ref> --step <key>` (`spec-017` §7.10) and `workflow finalize --step <key>` (`spec-017` §7.9). |
| `--element <type>:<id>` | P5.3.1, BDD sc. 2; element-ref per `spec-008` §7 | The target element. With `--next`, it overrides the step's element and keeps its phase and role. |
| `--role <role>` | `X_cli-cmds.md` § "Agent Execution Commands" (the `wingfoil agent execute` row) and § "Parameters for Agent Execution" (the `--role` row) | Overrides the role. It must be a `dna.yaml` `team.roles` name (P5.4.1), and not a human-only one (§3.2 step 4). |
| `--agent <name>` | **new**; not in the BDD or in `X_cli-cmds` | Picks a `team.agents` entry. Default: the first entry, in declared order, whose `executes_as` contains the role and that declares an `adapter`. |
| `--headless` | `dl-183` Q2 (a), `dl-181` (v0.4) | Launch the work run without a terminal (§3.5), whatever the phase's `launch` says (§3.2 step 7). |
| `--interactive` | `dl-183` Q2 (a) (v0.4) | Launch interactively (§3.3, §3.4), whatever the phase's `launch` says. It is this command's launch kind, not the prompting behaviour of `spec-008` §2's negatable `--no-interactive`, which keeps its meaning here. |
| `--timeout <duration>` | `dl-181` Q4 (a) (v0.4) | Bound the agent's run: `<n>s`, `<n>m` or `<n>h`, `<n>` a positive integer without a leading zero, at most `24h`. At expiry the agent receives `SIGTERM`, and `SIGKILL` 10 s later if it has not exited (§3.3 step 15). Absent: unbounded. Either launch kind takes it. |
| `--log <path>` | `dl-182` Q2 (a), Q4 (a) (v0.4) | Append a copy of a headless run's output (§3.5) to the file `<path>`, a path resolved against the current directory, created owner-only (mode `0600` on POSIX) when absent; the output still reaches stderr. When `<path>` is inside the project root and `git check-ignore` does not report it ignored (a file git tracks, or one no ignore rule covers), one `warning:` line says so (§3.3 step 13); a path outside the root is not checked. Only a headless launch takes it (§3.2 step 7). The output may hold secrets: WingFoil never commits it, and the caller chooses where the copy goes. |
| `--format` | `REQ-INT-05`, `spec-005` §2 | See §3.4. |

At least one of `--next`, `--workflow`, `--step` and `--element` is required. None → exit `2`, `error: missing
required argument: --next or --element`. `--headless` with `--interactive` → exit `2`, `error: invalid flag
combination: --headless cannot be combined with --interactive`. A `--timeout` that is not a duration of that form →
exit `2`, `error: invalid flag value: --timeout expects <n>s, <n>m or <n>h, got "<raw>"`; one over `24h` → exit `2`,
`error: invalid flag value: --timeout must be at most 24h, got "<raw>"` (`spec-008` §12). A blank `--log` → exit `2`,
`error: invalid flag value: --log must not be blank`; `--log` with `--interactive` → exit `2`, `error: invalid flag
combination: --log needs a headless launch, and this run launches interactive` (`dl-182` Q4 (a)); a `--log` whose
path, resolved against the current directory, is `.wingfoil/run/` under the project root or lies beneath it → exit
`2`, `error: invalid flag value: --log must not name a file under .wingfoil/run/, the active registry` (the path is
compared as resolved, without following a symbolic link, with the registry directory both under the project root as
given and under the root's real path, its symbolic links resolved, so a `--project` given through a link still meets
the check: a file there would be git-ignored, so no warning would name it, and the next reader would prune it as no
entry, §7). All six are decided before the project is read. A `--log` on a run whose kind §3.2 step 7 resolves to `interactive` is refused
there, with the same message and exit `2`.

**The launch directory** (`bug-499`, `task-353`). The agent runs in the project root (§3.3 step 14): the directory
the global `--project <dir>` names (`spec-008` §2, `dl-198` (a)), else the current directory. A linked worktree of
the repository (`git worktree add`) is a root of its own — its `.git` is a file — so `wingfoil agent execute`
given `--project <worktree>` reads every gating input at the worktree's `HEAD`, registers the MCP
server for the worktree (§2.5), launches the agent there, and commits the record on the branch the worktree has
checked out (§4.4), where the element's Memory commits are (`git-conventions` §1). `agent execute` has no option that
sets the agent's working directory apart from the root: an agent launched in one checkout while the server serves,
and the record lands on, another would split the run across two branches. A `<dir>` that is not a git root is
refused before anything is read (`E_NOT_AT_GIT_ROOT`, exit `1`, `spec-008` §2).

`--resume <run-id>` and `--ref <run-id>` (`dl-135` point 4) are **v0.4** (§7). In v0.3 they are not
registered, so they are rejected as unknown options, exit `2`, per `spec-005` §1.

**Where this grammar departs from the BDD** (`P5.3.1-agent-execute.feature`,
`P5.3.2-agent-role-selection.feature`):
- `--role` is in `X_cli-cmds.md`'s `wingfoil agent execute` row (§ "Agent Execution Commands") but in no
  scenario. `--agent`, `--workflow` and `--step` are in neither.
  The BDD gains scenarios for them, and for the run record, under `dl-114` Action 2 and `dl-135`
  Action 3. The BDD's `--name <workflow>` spelling on the workflow commands (P4.2/P4.3/P4.7/P4.8) is
  amended to `spec-017`'s positional `<ref>` in its own task (`spec-017` Consequences); nothing in the
  P5.3 files uses it.
- P5.3.1 scenario 2 runs `--element task:202`. The id of an element is its full id (`memory.yaml`
  `id_pattern`), so `task:202` resolves only if such an id exists. Since `patch-v0.3.2` the `<id>` of
  `--element` may also be a short reference (`spec-008` §7), so the scenario may be written `task:task-202`
  (`<type prefix>-<n>`, or a unique prefix of the full id), among the documents of `<type>` at `HEAD`. The
  scenario keeps its meaning ("regardless of the next step"), and its fixture needs an element the reference
  names; the run records the full id.
- P5.3.1 scenario 1's "ready within 30 seconds" is read as §3.3's launch point, not as the agent's
  own start-up.
- P5.4.3 scenarios 1–2 (`P5.4.3-context-preloading.feature:9-16`: "When the agent initializes / Then
  DNA, relevant Memory, and role directives are fetched automatically / And pre-loading completes in
  under 30 seconds") are read the same way: WingFoil assembles and validates the context and proves
  the MCP server serves it (§3.3 steps 7 and 11) before the spawn, inside the budget. That an
  interactive agent then fetches it is the agent's behaviour, which WingFoil cannot assert; the
  fake adapter's optional fetch (§2.7) asserts that the context is fetchable.

The BDD refusal messages are adopted verbatim (§3.7). P5.3.2 sc. 3's is the workflow registry's
`E_PHASE_ROLE_UNKNOWN` refusal (`unknown role '<r>' (not defined in dna.yaml)`, §3.7's step-2 `VALIDATION`
row), which is what a repository reaches (approver ruling 2026-10-11, task-235 D1).

#### 3.2 Resolution

In this order, each a gating read at `HEAD` (`spec-006` §6):

1. **Step** (only with `--next`, `--workflow` or `--step`): `spec-017`'s `workflow next` deduction
   for the instance `--workflow <ref>` selects, else the active instance (`spec-017` §3.3). The step
   is the frontier step `--step <key>` names, which must be on that instance's frontier, else
   `spec-017` §10's `step '<key>' is not on the frontier of <instance>` (`CONFLICT`); a key without its scope
   names the one frontier step of its workflow and phase, and several are `spec-017` §10's ambiguity refusal
   (`spec-017` §4.9); without
   `--step`, it is `NextResult.next`, the first frontier step in `spec-017` §1.3's order (§7.3); it gives
   `workflow`, `phase`, `scope`, `role`, `allowedModes`, `distinctFrom` and `launch` (`spec-017` §6.3, §8).
   A `<ref>` that resolves to no open instance is `spec-017` §10's refusal (`unknown workflow:
   <name>` or `workflow is not open: <ref>`). No open instance, or `next: null` without `--step` →
   `NO_NEXT_STEP`; with `--step`, an open instance whose frontier is empty is the `CONFLICT` above, since
   the key names no step of it. The deduction's commit is the `HEAD` every other read of the run takes
   (§3.3 step 2), so the step, the element and the context come from one commit.
   **A step that only waits is refused** (`dl-171` (c), v0.4): without `--element`, a selected step whose
   `awaiting` is not `null` (`spec-017` §5.1, §8: an approval, an approval record, or another party) →
   `STEP_AWAITING`, whose message is the line `workflow next` prints for that step (`spec-017` §5.3: `human
   needed: approve or reject <ids> — routed to <members>`, `human needed: finalize <key> — routed to <members>`,
   or `waiting for <party>: <token> (a phase record completes it: wingfoil workflow finalize <instance> --step
   <key>)`). The step is not skipped for a later one (`dl-171` rejected (a)). With `--element` the step is an
   explicit target and keeps its phase and role (`dl-171` (c)); `--step` alone is not one.
2. **Element**: `--element` if given, else the step's scope element, else the instance's bound
   element (`spec-017` §3.4), else the instance's own `plan` element, `plan:<instance-id>` (`bug-418`,
   `task-353`): an open instance is a `plan` element whose id is the instance id (`spec-017` §3.1), so a
   step with no scope element on an unbound instance — a checkpoint of the `init` scaffold, a
   collection-entry scope — runs on that plan, and its record goes to the plan's run log (§4.1). The
   context element (`spec-017` §3.5) is not taken: it never enters deduction. A step with none of these
   (no instance, a defence: every step form selects an instance, step 1) → `NO_STEP_ELEMENT`. The element must exist at `HEAD` → else `NOT_FOUND`; a short reference (`spec-008` §7) is resolved here, among the documents of the type at `HEAD`, and everything after names the full id; several matches → `CONFLICT`.
3. **Role**: `--role` if given, else the step's `role` (P5.3.2), already resolved when the phase selects it by a field
   (`spec-017` §6.2, `dl-229`), from the step's own element and never from the one `--element` gives; a step with `role: null` and no `--role` → `NO_STEP_ROLE`. Without `--next`, `--workflow` or `--step`, and without `--role`, the
   role is the `developer` default of `X_cli-cmds.md` (§ "Parameters for Agent Execution", the `--role`
   row), and a `warning:` line says so
   (approver ruling R18, 2026-09-30, `release-planning-rel-v0.3-plan`; it keeps P5.3.1 scenario 2 passing as written):
   `warning: no --role given and no workflow step to take one from: running as the default role 'developer'`.
   The role must be in `team.roles`.
4. **Agent**: per §3.1 `--agent`. A human-only role (`spec-002` § "Role binding", `dl-202` item 1: `approver`
   always, the role that holds approval authority, `REQ-SEC-03`; and every role whose `team.roles` entry declares
   `human_only: true`) is never executed by an agent → `HUMAN_ONLY_ROLE`, of which the `approver` case is the
   former `APPROVER_ROLE`. It is decided before the agent is selected, so it holds whatever `--role`, `--agent` or
   launch kind is given; and since `dna.yaml` refuses a `team.agents[].executes_as` that names a human-only role
   (a load error, `spec-002`), no agent entry can claim one. With
   `--agent`, that agent's `executes_as` must contain the role; without it, the first agent with an
   `adapter` whose `executes_as` contains the role is taken, and if there is none → `NO_AGENT`.
   **The entry selected here is the identity that signs** (`dl-158` Rule 1 (a)): the launched agent
   attributes the commits of its work, under the `git-conventions` directive §7, to this entry's
   `name <email>`, which the launch hands to it (with the attribution rule, in the bootstrap: approver
   ruling R20 Q8, `task-228`).
5. **Adapter**: the agent's `adapter`, loaded and validated (§2); only the selected adapter's
   manifest is parsed and validated. With `--agent` naming an agent that
   declares none → `NO_ADAPTER`.
6. **Mode**: `fresh`, unless `--resume` / `--ref` (v0.4, §7) selects a non-fresh mode that the step's
   `allowedModes` contains (`spec-003` § "Execution independence"; `dl-135` point 4). **In v0.3 every
   run is `fresh`**, whatever the phase allows, and no warning is printed: a declared `resume` or
   `reference` only makes the v0.4 flag legal. `distinctFrom` is not checked by `agent execute`: its
   enforcement is a workflow check that lands with P4.12 in v1.0 (`spec-003` § "Execution
   independence", release boundaries) and reads the records' `session` field. The record carries the
   mode that ran.
7. **Launch kind** (`dl-183`, v0.4): `interactive` or `headless`. The two cases no option relaxes are checked
   before it: a step whose role is human-only is never launched (step 4, `HUMAN_ONLY_ROLE`, whatever option is given), and a
   verification run is always headless and fresh, chosen by the engine (v1.0, P4.12, §3.5). Then, in this order of
   precedence (`dl-183` Q2 (a)): `--headless` or `--interactive`; else the step's phase `launch` (`spec-003`
   Layer 2) when it is `interactive` or `headless`; else `interactive` — for a stepless run, for a phase that
   declares no `launch`, and for `launch: any`, under which the adapter's declared kinds are tried with
   `interactive` first (`dl-183` Q3 (a); every format-1 manifest declares `launch.interactive`, §2.2). When the
   option names the other kind than the one the phase declares, one `warning:` line says so: `phase
   '<workflow>.<phase>' declares launch: <declared>; launching <kind> (--<kind>)`. A phase that declares no
   `launch`, or `any`, contradicts no option, and no warning is printed. The adapter must declare
   `launch.<kind>` (§3.3 step 4). A run started through the `agent.execute` MCP Tool (a call that carries the MCP
   Tools channel marker, `spec-018` §1.2) that resolves to `interactive` is refused here, first (`MCP_INTERACTIVE`,
   §3.7, §7). A run that resolves to `interactive` and was given `--log` is refused here, a
   usage error (exit `2`), with §3.1's `invalid flag combination: --log needs a headless launch, and this run launches
   interactive` (`dl-182` Q4 (a)): its output belongs to the terminal, and nothing copies it.

#### 3.3 Pipeline

A fixed sequence. The first failure stops it. Before step 13, `agent execute` has written only its
temporary files outside the repository (step 10); step 13 adds the run's entry in the git-ignored active registry
(§7) and opens the file `--log` names; before step 17, it has written nothing git tracks, and nothing of the agent's
output anywhere but stderr and that file (§3.5).

1. Parse arguments → exit `2` on usage errors.
2. Load `dna.yaml` and `memory.yaml` and, when a step is resolved (`--next`, `--workflow`, `--step`),
   the workflow registry at `HEAD`; list the adapter directories (a name present in both is refused
   here, before any resolution; every entry that is not an adapter is printed as a `W_ADAPTER_IGNORED`
   warning, §2.1). When a step is resolved, the deduction's diagnostics (the ones `workflow next` lists,
   for example `W_UNCOMMITTED_INPUTS`) are printed first, on stderr, one `warning:` line per distinct diagnostic in the form
   `<code> (<file>): <message>` that `agent list` prints for the same deduction (`task-330`, `bug-339`),
   before any resolution refusal. The stepless form resolves no step, reads no workflow file and prints none. `roles.yaml` and the
   directives are read by the context builder at step 7, so a missing `roles.yaml` is step 7's
   `INVALID_CONTEXT`.
3. Resolve (§3.2). A human-only role is refused here (§3.2 step 4), before the adapter is probed and before any
   file is written.
4. The adapter declares the launch kind §3.2 step 7 resolved (`launch.headless` for `headless`) → else
   `NO_LAUNCH_KIND` (`dl-183` Q3 (a): refused, never a fallback to the other kind); then the `command` of the
   adapter found on `PATH` (or at its repository path) → else `AGENT_NOT_FOUND`; then, when the adapter declares
   `mcp.conflict_args`, that argv run as a post-run lookup runs (§2.6: the `command`, no shell, the project root,
   WingFoil's environment, 10 s) → exit `0` is `MCP_SERVER_DECLARED`; a non-zero exit passes; a probe that
   times out or cannot be started passes with one `warning:` line naming the adapter and the cause.
5. Git identity present (`REQ-SEC-01`), since step 17 commits → else the shared pre-flight error
   (`requireGitIdentity`, `task-014`).
6. Run log declared (§4.1) → else `NO_RUN_LOG`; the element's run-log file unmodified against
   `HEAD` (`requireUnmodifiedTarget`, `spec-006` §6 write half) → else `CONFLICT`.
7. Assemble the execution context at `state_ref` = `HEAD` (`spec-012` §2: `(role, element,
   stateRef)`); validate it (P5.4.4 sc. 3) → else `INVALID_CONTEXT`.
8. Print `ExecutionContext.warnings` on stderr, in `spec-012` §5.1 order (`dl-050` option 4), then the
   documents the builder could not read (`W_MEMORY_UNREADABLE`, `spec-012` §3). The builder's notes
   (the DNA note, P5.3.3 sc. 3's `no relevant Memory found for task`) are not warnings: they reach the
   agent inside the session context's `warnings` (`spec-004` §3.2: the session Resource the bootstrap
   names, and the `{role}-session` Prompt, serve the same text), not stderr.
   Then, when the adapter declares `mcp.max_read_bytes` (§2.2) and the largest page of the session Resource the
   bootstrap names (`spec-004` §2.1: the payload of step 7 cut into pages of at most 32,768 bytes, marker lines
   included) is larger, one `warning:` line (`bug-374`): `adapter '<name>' declares its agent reads at most <limit>
   bytes of one MCP read whole (mcp.max_read_bytes), and a page of the session context is <largest> bytes: the agent
   may read it cut`. The launch goes on; a dry run prints it too.
   The deduction's diagnostics of step 2 are printed before these, and before any refusal.
9. Compute the run id (§4.3).
10. Render `{bootstrap}` / `{bootstrap_file}`, and `{mcp_config_file}` or `{mcp_config}` from `mcp.template`
    (§2.3): an MCP server command or argument holding an unpaired surrogate is refused here (§3.7).
11. **MCP pre-flight**: spawn `{mcp_command} {mcp_args}`, complete MCP `initialize`, read the session
    Resource the bootstrap names (§2.4, `task-236`), the one carrier the agent reads, close. The
    `{role}-session` Prompt, which serves the same text from the same builder, is not fetched: one
    assembly of the context per pre-flight (`task-355`, `bug-376`). Any failure → `MCP_UNREACHABLE` (P5.4.3 sc. 3).
    One deadline covers the whole exchange, start-up included (30 s, REQ-PERF-01's budget), not one per
    request.
    **Declared exception to the `HEAD` baseline:** the server is `wingfoil mcp`, whose own start-up
    check reads the working tree's `dna.yaml` role set (`spec-014` §1). An uncommitted change there —
    a deleted or invalid `dna.yaml` — refuses the pre-flight even though every gating read of steps 2–7
    passed at `HEAD`. The Resource it serves still resolves at `state` (§2.4).
12. **Terminal check**, the last check before the spawn, for an interactive launch only: when the
    adapter's `launch.interactive.terminal` is `required` (the default), stdin and stdout must both be
    terminals → else `NO_TERMINAL`. With `optional`, the check is skipped (§2.2, §2.7). Placing it
    last keeps every earlier refusal reachable, and testable, without a terminal. A headless launch needs
    no terminal and has no step 12.
13. **Register the run** (§7, `dl-181`): create its entry `.wingfoil/run/<element-id>/<phase>/<n>.json`
    exclusively (it must not exist), its `pid` `agent execute`'s own until step 14. An entry already there whose
    process is alive → `RUN_ACTIVE`; one whose process is gone is pruned and the entry created. When
    `git check-ignore` does not report the entry ignored, one `warning:` line says so (a project initialized
    before v0.4 has no `.wingfoil/.gitignore`, `spec-011` § `.gitignore` policy): `.wingfoil/run/ is not
    git-ignored: add "/run/" to .wingfoil/.gitignore, or a running launch can be committed`. Then, for a headless
    run with `--log` (§3.5): open the file for appending, creating it owner-only when absent → else
    `LOG_UNWRITABLE`, the entry removed; when it is inside the project root and `git check-ignore` does not report
    it ignored, one `warning:` line: `--log <path> is inside the repository and not git-ignored: the agent's output
    may hold secrets`, `<path>` as given. Then print `run <run-id>: launching <agent> (<adapter>) as <role> on
    <type>:<id>` on stderr, `<adapter>` in the record's `<built-in|custom>/<name>` form. It is a **notice** (§3.4).
    From here to step 18, every exit path removes the entry and closes the log.
14. **Spawn** the agent's `command` (a name is looked up on `PATH`, a path resolved against the project
    root) with `launch.<kind>.args`, then the permission fragment of the run's role (`launch.<kind>.permissions`:
    the fragment itself, or the map's entry for the role, else its `default`; nothing when the field is absent;
    §2.2, `dl-223` (b)), then the trust fragment when `launch.<kind>.trust` is one (§2.2, `bug-500`), then
    `session.assign_args` when `assign`, no shell, the project root as its working directory (the directory
    `--project` names, a linked worktree included, §3.1), WingFoil's environment passed through with §2.4's three
    changes (the `wingfoil` shim first on `PATH`, `WINGFOIL_CLI`, `WINGFOIL_AGENT`). Interactive: stdio inherited.
    Headless (§3.5): stdin is not connected (the null device), stdout and stderr are both captured and forwarded
    to `agent execute`'s stderr line by line (§3.5), and the agent runs in a session and process group of its own
    (POSIX), so it has no controlling terminal to open and receives no keyboard signal but the ones step 15
    forwards. Once the agent is spawned, its registry entry (step 13) is rewritten in place (a new file renamed
    over it) with the agent's `pid`; a spawn that fails removes it. When the agent exits (step 15), the entry is
    rewritten again, the same way, with `agent execute`'s own `pid`, so it stays live through steps 16–17 — the
    post-exit read of the output, the lookups and the record commit — and no reader prunes it, and no second launch
    takes its run id, while the run is still being recorded (§7). This is
    the **"agent ready"** instant of `REQ-PERF-01`. Steps 1–14 must complete in < 30,000 ms p95
    (`02_performance-nfr.md:16-22`). The agent's own start-up is outside WingFoil's control and
    outside the budget (`adr-012` Consequences).
15. Wait for the agent to exit. **Signals.** Interactive launch: the agent runs in `agent execute`'s
    foreground process group, so the terminal delivers keyboard signals to both processes directly.
    While the agent runs, `agent execute` therefore **ignores** `SIGINT`, `SIGQUIT` and `SIGHUP` (it neither
    dies nor forwards them, as a shell does for a foreground job; a forwarded copy would reach the
    agent twice, and how an agent CLI treats a repeated signal is its own behaviour, which WingFoil
    does not control) and
    **forwards** only `SIGTERM`, which does not come from the terminal. `SIGHUP` is the terminal's hang-up,
    which the kernel delivers to the whole foreground process group, the agent included (and a shell
    that is hung up sends it to each of its jobs' process groups); `agent execute` cannot tell it from a
    `SIGHUP` sent to it alone, so it does not forward it (`task-355`, `bug-318`): a `SIGHUP` sent to
    `agent execute` alone does not reach the agent, and `SIGTERM` is the signal that stops an interactive
    run from outside. Headless launch
    (v0.4, §3.5): the agent has no terminal and its own process group, so no signal reaches it twice:
    `SIGINT`, `SIGTERM` and `SIGHUP` are all forwarded, and `SIGQUIT` is ignored. On POSIX a headless
    run's forwarded signal, and both signals of the time bound, are sent to the agent's whole process
    group, so the processes the agent started (the `wingfoil` MCP server it registered, its tools'
    subprocesses) receive them too; once an agent that such a signal reached has exited, whatever is left
    of its process group is sent `SIGKILL` before `agent execute` returns, so no process of a signalled
    or timed-out headless run outlives it (`task-355`, `bug-516`). An interactive agent shares
    `agent execute`'s process group, so its signal goes to the agent alone; on Windows, to the agent alone
    in both kinds.
    **The time bound** (`--timeout <duration>`, `dl-181` Q4 (a)): it runs from the spawn. At expiry,
    while the agent runs, `agent execute` sends it `SIGTERM` through the same forwarding as a received
    signal; if the agent has not exited 10 s later, `SIGKILL`. Both timers stop when the agent exits.
    The record keeps what happened — `exit_status: "signal:SIGTERM"`, `"signal:SIGKILL"`, or the code of
    an agent that handled `SIGTERM` and exited — and step 18 reports the expiry.
    In every case `agent execute` then continues at step 16, so a run ended by a signal is still
    recorded (`exit_status: "signal:<NAME>"`). The handling holds until the record is committed: once
    the agent has exited, a signal of the forwarded set has no agent to reach and is ignored like `SIGQUIT`,
    so steps 16–17 (bounded by the lookups' limits) cannot be cut short and lose the run. The handling is
    installed **before** the spawn, and before the pre-launch handling below is removed: a signal of the
    forwarded set that arrives while the agent is being spawned is remembered and forwarded as soon as the
    agent exists, so no signal can end `agent execute` without a record or leave the agent orphaned. If
    the spawn then fails, there is no agent to forward it to: `agent execute` exits `1` with §3.7's
    `could not be started` refusal and writes nothing, the signal having ended nothing.
    **Before the spawn**, from step 10 on — its listeners installed before the temporary directory is
    created — a `SIGINT`, `SIGTERM` or `SIGHUP` removes the temporary files and then ends `agent execute`
    by that same signal, so an interrupted pre-flight leaves nothing behind (§2.3).
16. The end of a headless run's output (§3.5): after the agent exits, its two streams are forwarded until each
    ends, for at most 10 s (§2.6's lookup limit; a process the agent left behind may hold a pipe open), then
    closed, and a last line without a newline is forwarded with one. Post-run lookups (§2.6), the session id of a
    headless run's stdout under `session.id: output` (§2.6), `agent_version` (§2.2), `notes` (§4.2).
    **The start-up hint** (`bug-500`, `task-353`): when the run did not succeed (the agent exited non-zero or
    by a signal, or the time bound expired), `HEAD` is still `state_ref` (the agent committed nothing), `notes`
    would be `none`, and the adapter declares `launch.<kind>.trust: prompt` for the kind that ran, the agent may
    never have got past its CLI's folder-trust step: the record's `notes` is the fixed text `none (no commit since
    state_ref: the agent CLI may have stopped at its folder-trust step)` (§4.2), and after step 17 one `warning:`
    line says so, before step 18's error: `run <run-id>: the agent exited <exit_status> with no commit since
    state_ref: its CLI may have stopped at its folder-trust step (adapter '<name>' declares launch.<kind>.trust:
    prompt)`. Under `implied`, a fragment, or no `trust`, neither is given. The run's outcome and exit code are
    unchanged.
17. Append the record and commit it (§4.4). Then, whatever the commit's outcome, remove the run's registry entry
    (§7) — only while the file still holds this launch's entry — and close the log.
18. Exit: `0` if the agent exited `0`, the time bound did not expire, and step 17 succeeded; otherwise `1`
    (§3.7). An expired bound is reported as `agent timed out after <duration>; run <run-id> recorded`,
    `<duration>` as given, whatever the exit status.

**`--dry-run`** (`spec-008` §2) runs steps 1–12 — every refusal included but step 12's — and, instead
of step 13, prints the launch plan on stdout and exits `0`. Step 12 does not refuse a dry run, which
spawns no agent and needs no terminal (`bug-392`): when a real run would be refused there, the dry run
prints the one line `warning: interactive launch needs a terminal on stdin and stdout: a run without
--dry-run is refused here` and its plan. The plan is `{dryRun: true, subject, paths, run, launch, bootstrap}`, the
record commit's subject and run-log path, the record's fields known before the spawn (`id`, `element`,
`workflow`, `phase`, `role`, `mode`, `agent`, `adapter`, `state_ref`, §4.2 order), the launch
`{kind, permissions}` — the kind §3.2 step 7 resolved and the fragment step 14 would append for the run's role,
`[]` when the adapter declares none (`dl-223` Action 3) — and §2.4's bootstrap. The fragment is not part of the
record (§4.2): it is the manifest's at `state_ref`, for the record's `role`.
It has no `message` or `diff`: the record holds the run's exit, which no plan can know. Nothing is
spawned but the pre-flight's server, and nothing is written to the repository. `--log` is checked as a real run
checks it — its spelling at step 1, its refusal on an interactive run at §3.2 step 7 — and its not-ignored `warning:`
line is printed, but the file is neither created nor opened, and no registry entry is written or checked.

#### 3.4 Interactive launch: stdio

- The agent inherits stdin, stdout and stderr. **WingFoil writes nothing to stdout**, before, during
  or after the run. Its own lines (warnings, the step-13 banner, the post-run summary, errors) go to
  stderr, before step 14 and after step 15.
- The agent's output is the terminal's, and WingFoil neither reads nor copies it: `--log` is refused for an
  interactive launch (§3.2 step 7, `dl-182` Q4 (a)), since a copy would mean interposing on the agent's terminal.
- `warning: <text>` is the warning prefix, beside `spec-005` §3.1's `error: `. The post-run summary
  is one line: `run <run-id>: agent exited <exit_status> after <duration> (recorded in <sha7>)`.
- The step-13 banner is a **notice**: neither a warning nor an error, an informational line printed
  while the command runs.
- `--format json|yaml` changes only the shape of those stderr lines: one JSON or YAML document per
  message, `{ "warning": … }`, `{ "notice": … }` for the banner, `{ "error": …, "hint"?, "details"? }`
  (`spec-005` §3.2 with `dl-055`'s additive `details`), and `{ "run": <record> }` for the summary. A
  YAML message is one `---` … `...` document, as a warning is (`spec-008` §6).
- When the agent exited non-zero or by a signal, the summary is not printed on its own line: it rides
  the `error` as its one `details` line (`run <run-id>: agent exited … (recorded in <sha7>)`), so the
  sha of the record commit is still shown. This departs from `spec-005` §2
  ("stdout carries only the structured payload"). An interactive launch has no stdout of its own to
  put a payload on. `spec-005` §2 is amended accordingly in a v0.3 task (Consequences; Q8, settled).

#### 3.5 Headless launch: the work run (v0.4) and the verification run (v1.0)

A headless launch uses `launch.headless.args`, has no terminal, and `prompt.via` may be `stdin` (§2.2; a
format-1 manifest still refuses `stdin`, because it declares `launch.interactive`). Two runs share it and differ
in what ends them (`dl-181`):

- **The work run** (v0.4, `dl-181`, `dl-183`): an agent does work alone — implements a task, writes a
  document, fixes a bug. It is selected by `--headless`, or by the step's phase `launch: headless` (§3.2 step 7).
  A human-only role is refused for it as for an interactive launch (§3.2 step 4, `HUMAN_ONLY_ROLE`).
  It has no verdict: its outcome is the commits the agent made and the record's `exit_status`, and the
  record's `result` is `n/a`, as for an interactive launch (`dl-181` Q1 (a)). Its stdio is §3.3 step 14's
  and its signals step 15's; `--timeout` bounds it. On success stdout carries `{ "run": <record> }` as the
  `spec-005` §2 payload, and the §3.4 summary line is printed on stderr as a notice, so the record commit's
  sha is still shown; a failure is §3.4's `error` with the summary as its `details` line.
  **Its output** (`dl-182` Q1–Q5 (a)): the agent's stdout and stderr are both forwarded to `agent execute`'s
  stderr, line by line as they arrive (a line ends at a newline; one still pending at 64 KiB is forwarded as it
  stands). Each stream keeps its own order; how lines of the two streams interleave is the order they reach
  `agent execute`. A line is its bytes up to the newline, decoded as UTF-8 with U+FFFD for an invalid sequence
  (a carriage return before the newline stays in the line). Under `--format console` it is written followed by a
  newline; under `json` / `yaml` it is one document among §3.4's, `{ "output": <the line>, "stream": "stdout" |
  "stderr" }`, so stderr stays one document per message (`spec-005` §3.2). With `--log <path>`, every forwarded line is also appended to that file, in the
  console form whatever `--format` says, after the step-13 banner and before the summary; WingFoil's own lines are
  not copied there. WingFoil keeps no log of its own, and nothing of the output enters the run record, the
  run log, the registry entry or any file but the one `--log` names: the output may hold secrets (a token a tool
  printed, a credential in an error message), and it is stated, not filtered — nothing is redacted (Q5 (a)).
  Under `session.id: output` the session id is read from its stdout, the same bytes that are forwarded (§2.6);
  nothing else is parsed from them yet.
  A headless agent CLI that would stop to ask whether to trust the launch directory has nobody to answer it
  (`bug-500`): its adapter declares `launch.headless.trust` (§2.2), and a run that ends there is recorded with
  §3.3 step 16's start-up hint.
- **The verification run** (v1.0, P4.12, unchanged; specified now so that the adapter shape does not change,
  `adr-012` point 4): selected only by the workflow engine, for a check that binds an agent, always headless
  and `fresh` (§3.2 step 7).
  - **The verdict is reported through an MCP Tool** on the registered server. Its name is provisional,
    `gate.report`: `{ run_id, verdict: "PASS" | "FAIL" | "ERROR", summary: string }`. It is accepted
    once per run, and a second call is refused.
  - `result` in the record (§4.2): the Tool's verdict. If the Tool is never called, the result is
    **`ERROR`, never `FAIL`**. A non-zero agent exit is `ERROR`, whatever was reported. A verdict
    WingFoil did not receive through the Tool is never inferred from the agent's text.
  - stdout carries `{ "run": <record> }` as for the work run.

#### 3.6 What `agent execute` writes

- **v0.3**: one run-record line in the element's run-log file, and one commit containing only that
  file (§4.4). Nothing else: no Memory transition, no workflow state (step execution is P4.10,
  v1.0). Temporary files are outside the repository and removed at exit.
- **v0.4**: also, once per clone, the session salt in the git directory, outside the working tree (§2.6).
- **v0.4**: also the git-ignored `.wingfoil/run/` entry for the run's lifetime (§7), and, with `--log`, the
  lines appended to the file the caller names (§3.5); that file is the caller's, never committed by WingFoil.
- The Memory transitions a run causes are made **by the agent**, through the Memory verbs or MCP
  Tools, under its own commits. They are not part of `agent execute`'s write set.

#### 3.7 Refusals and exit codes (`spec-005` §1, `REQ-INT-04`)

| Case | `CoreError.code` | Exit | Message (`error: …`) |
|---|---|---|---|
| None of `--next`, `--workflow`, `--step`, `--element`; bad element-ref; `--headless` with `--interactive`; a malformed or too long `--timeout`; a blank `--log`; `--log` with `--interactive`; a `--log` under `.wingfoil/run/`; unknown option (incl. `--resume` and `--ref`) | — (parse) | `2` | `missing required argument: --next or --element` / `spec-008` §7 message / `invalid flag combination: --headless cannot be combined with --interactive` / §3.1's two `--timeout` messages / `invalid flag value: --log must not be blank` / `invalid flag combination: --log needs a headless launch, and this run launches interactive` / `invalid flag value: --log must not name a file under .wingfoil/run/, the active registry` / Commander's |
| any `spec-003` load error in the workflow registry (step 2) | `VALIDATION` | `1` | as `spec-017` §10's first row: the first error in `spec-003`'s order, every diagnostic in `details` |
| `--workflow` names no workflow | `NOT_FOUND` | `1` | `unknown workflow: <name>` (`spec-017` §10) |
| `--workflow` names no open instance | `NOT_FOUND` | `1` | `workflow is not open: <ref>` (`spec-017` §10) |
| `--step` names no step on the instance's frontier | `CONFLICT` | `1` | `step '<key>' is not on the frontier of <instance>` (`spec-017` §10); `details` holds `step`, `instance` and `frontier`, the frontier's keys in frontier order (`task-330`, `bug-340`) |
| `--step` without its scope names several frontier steps (`spec-017` §4.9, `bug-468`) | `CONFLICT` | `1` | `step '<key>' names <N> steps of <instance>: give --step, one of: <key>, <key>` (`spec-017` §10); `details` holds `step`, `instance` and `steps`, their keys in frontier order |
| `NO_NEXT_STEP` | `NOT_FOUND` | `1` | `no next step to execute` (P5.3.1 sc. 3, verbatim) |
| `STEP_AWAITING` (a step form without `--element`, on a step whose `awaiting` is not `null`; `dl-171` (c)) | `CONFLICT` | `1` | the step's line of `spec-017` §5.3, as `workflow next` prints it (§3.2 step 1); `details` holds `step`, `instance` and `awaiting` (`approval` or `party`) |
| `NO_STEP_ELEMENT` (a defence: no instance to take the `plan` element of, §3.2 step 2) | `VALIDATION` | `1` | `step '<key>' has no element: give --element <type>:<id>` |
| element absent at `HEAD` | `NOT_FOUND` | `1` | `element not found: <type>:<id>` |
| `--element` short reference matching several elements | `CONFLICT` | `1` | `ambiguous reference: <id> matches <N> elements` (`spec-008` §6), `hint:` `give the full id, or a longer prefix of it`, `details.candidates` and one `details` line per full id, in id order |
| `NO_STEP_ROLE` | `VALIDATION` | `1` | `step '<key>' declares no role: give --role <role>`; when the phase selects its role by a field and it is unresolved (`spec-017` §6.2), `step '<key>' selects its role by field '<field>', which gives no role: give --role <role>` |
| step role not in DNA | `VALIDATION` | `1` | `step role '<r>' not defined in dna.yaml` — a defence, reached only by a step deduced without `spec-003`'s role check: against the same committed `dna.yaml` the registry already refuses such a phase at step 2 (`E_PHASE_ROLE_UNKNOWN`, `unknown role '<r>' (not defined in dna.yaml)`, the row above), which is what a repository shows and what P5.3.2 sc. 3 expects (approver ruling 2026-10-11) |
| `--role` not in DNA | `VALIDATION` | `1` | `unknown role '<r>' (not defined in dna.yaml)` (P5.4.2 sc. 3 text) |
| `HUMAN_ONLY_ROLE` (the role is human-only, `spec-002` § "Role binding"; its `approver` case was `APPROVER_ROLE`) | `VALIDATION` | `1` | `role '<r>' is never executed by an agent` (`dl-202` item 1) — for `approver`, `role 'approver' is never executed by an agent` (`REQ-SEC-03`), unchanged |
| `NO_AGENT` (no `--agent`, and no agent with an adapter executes the role) | `VALIDATION` | `1` | `no agent in dna.yaml with an adapter executes as role '<r>'` |
| `--agent` names no agent, or one whose `executes_as` lacks the role | `VALIDATION` | `1` | `unknown agent '<name>'` / `agent '<name>' does not execute as role '<r>'` |
| `NO_ADAPTER` (`--agent` names an agent without `adapter`) | `VALIDATION` | `1` | `agent '<name>' declares no adapter` |
| the agent's `adapter` is in neither directory at `HEAD` | `NOT_FOUND` | `1` | `adapter '<name>': no .wingfoil/agents/built-in/<name>.yaml or .wingfoil/agents/custom/<name>.yaml at HEAD` |
| manifest invalid | `VALIDATION` | `1` | `adapter '<name>': <zod issue>` (`dl-055` detail lines) |
| `MCP_INTERACTIVE` (§3.2 step 7: a call of the `agent.execute` MCP Tool, `spec-018` §1.2, whose run resolves `interactive`; `dl-181`, §7) | `VALIDATION` | `1` | `agent execute over MCP launches a headless work run only: an MCP caller has no terminal`, `hint:` `give headless: true, or run 'wingfoil agent execute' from a terminal` — nothing spawned, nothing recorded |
| `LOG_INTERACTIVE` (§3.2 step 7: `--log` given and the kind resolved `interactive` from the phase's `launch` or the default; `dl-182` Q4 (a)) | — (usage) | `2` | `invalid flag combination: --log needs a headless launch, and this run launches interactive` |
| `NO_LAUNCH_KIND` (step 4: the adapter declares no `launch.headless` for a headless launch; `dl-183` Q3 (a)) | `VALIDATION` | `1` | `adapter '<name>' declares no headless launch` — and its interactive counterpart, `adapter '<name>' declares no interactive launch`, once a format makes `launch.interactive` optional |
| `AGENT_NOT_FOUND` | `IO` | `1` | `agent command '<command>' not found (adapter '<name>')` |
| `MCP_SERVER_DECLARED` (step 4: `mcp.conflict_args` exited `0`; §2.5, `bug-372`) | `CONFLICT` | `1` | `adapter '<name>': the agent's own configuration declares an MCP server named 'wingfoil', which it would merge into the server agent execute registers: remove or rename it`; `details` holds `adapter` and `argv` |
| git identity missing | as `requireGitIdentity` | `1` | as `requireGitIdentity` |
| `NO_RUN_LOG` | `VALIDATION` | `1` | `dna.yaml declares no run log (paths.runs)` |
| the run log lies in an off-limits location (REQ-SEC-06) | `VALIDATION` | `1` | `cannot write '<path>': it lies in '<location>', which is off-limits to Memory documents and the run log. Nothing has been written; change dna.yaml paths.runs.` (refused at step 6, nothing spawned) |
| run-log file modified | `CONFLICT` | `1` | `run log <path> has uncommitted changes` |
| `INVALID_CONTEXT` | `VALIDATION` | `1` | `invalid execution context: missing '<section>' section` (P5.4.4 sc. 3) |
| the MCP server's command or an argument holds an unpaired surrogate (step 10, §2.3) | `VALIDATION` | `1` | `mcp.template cannot carry the MCP server's command: it holds an unpaired surrogate (U+<XXXX>)` / `… the MCP server's argument <n>: …`, `<n>` counted from 1, `<XXXX>` the first unpaired code unit in upper-case hex (`task-355`, `bug-371`) |
| `MCP_UNREACHABLE` | `IO` | `1` | `context pre-load failed: MCP server unreachable` (P5.4.3 sc. 3, verbatim) |
| `NO_TERMINAL` (step 12, an interactive launch that is not a dry run; a dry run prints it as a warning, §3.3) | `VALIDATION` | `1` | `interactive launch needs a terminal on stdin and stdout` |
| `RUN_ACTIVE` (step 13: the run id has a registry entry whose process is alive, §7; `dl-181`) | `CONFLICT` | `1` | `run <run-id> is already running (pid <pid>)`; `details` holds `run_id` and `pid` — nothing spawned, nothing recorded |
| `LOG_UNWRITABLE` (step 13: the file `--log` names cannot be opened for appending) | `IO` | `1` | `cannot write the log <path>: <cause>`, `<path>` as given — the registry entry removed, nothing spawned, nothing recorded |
| the agent's command cannot be started at step 14 (it vanished from `PATH` after step 4, the OS refuses it) | `IO` | `1` | `agent command '<command>' could not be started (adapter '<name>'): <cause>` — no run, no record (§0) |
| `TIMED_OUT` (`--timeout` expired, step 15; whatever the exit status) | `IO` | `1` | `agent timed out after <duration>; run <run-id> recorded` (`dl-181` Q4 (a)), `<duration>` as given; `details` as the row below, plus `timeout` |
| agent exited non-zero or by signal | `IO` | `1` | `agent exited <exit_status>; run <run-id> recorded` |
| `START_UP_HINT` (step 16: the run did not succeed, with no commit since `state_ref`, and the kind's `trust` is `prompt`; `bug-500`) | `IO` | `1` | the row above's message (or `TIMED_OUT`'s), after the `warning:` line of §3.3 step 16; the record's `notes` is the start-up hint text (§4.2) |
| record commit failed | `IO` | `1` | `run <run-id> not recorded: <cause>`, with the record as a `details` line |
| duplicate run id at record time (§4.3) | `CONFLICT` | `1` | `run id <run-id> already recorded at HEAD` |

Rows are in pipeline order (§3.3), which is the order a test meets them in.
The upper-case names in the first column are this spec's identifiers for tests. They are not new
`CoreErrorCode` values: the second column maps each to the existing union
(`src/core/types.ts:12`). No existing code names "the delegated process failed", so that case uses
`IO`, with `details: { run_id, exit_status }`. A spawned run whose agent fails still gets its record
(§4.4): the failure is a fact about the run, not a reason to lose it.

### 4. Run record

#### 4.1 Location

- `dna.yaml` `paths` gains a category **`runs`**, holding exactly one directory
  (`dl-114` Action 2, `dl-135` Action 5). `Paths` is `.passthrough()` (`src/dna/schema.ts:186-194`),
  so no schema change is needed to read it. `spec-002` §Categories and P2.5's category list
  (`X_cli-cmds.md`) gain it as a sixth category (approver ruling R18, 2026-09-30, `release-planning-rel-v0.3-plan`). `governance`, which already
  holds `.wingfoil/` (`.wingfoil/dna.yaml:174-175`), was rejected: it would make the run log
  ambiguous.
- The log is **one file per element**: `<runs>/<element-id>.jsonl`. Runs on one element happen on one
  task branch (`dl-024`), so parallel branches append to different files, and a merge conflicts only
  when two branches ran the same element.
- `wingfoil init` scaffolds `paths.runs: [docs/runs/]`. For this repository the value is chosen
  when the task lands.
- **Path categories may nest.** `paths.runs` may lie inside another category's directory, as this
  repository's `paths.runs` lies inside its `paths.docs` (`.wingfoil/dna.yaml`; approver ruling, W3 B1
  triage, 2026-10-07): a run-log file then belongs to both categories: it lies under the directory `wingfoil paths runs`
  prints and under one `wingfoil paths docs` prints. Nothing reads the overlap as an error.
- `paths.runs` may not place the log in a location REQ-SEC-06 declares off-limits; the recorder refuses it
  (§3.7). `agent show` and `agent list` still read a log committed there.

#### 4.2 Format

**JSON Lines.** One JSON object per line, UTF-8, `\n`-terminated (never `\r\n`), append-only, keys in
the fixed order below, and no insignificant whitespace: each line is exactly `JSON.stringify` of the
record with its keys in that order (`bug-288`). JSON Lines is chosen because:
- a run is one line (`dl-114` Q1 (A): "one line per run");
- appends merge as appends;
- each line parses with `JSON.parse` and needs no dependency (`dl-010`);
- `git log -S` finds the commit that added a run id.

| # | Key | Type | Value |
|---|---|---|---|
| 1 | `id` | string | Run id (§4.3). |
| 2 | `element` | string | `<type>:<id>` (`spec-008` §7). |
| 3 | `workflow` | string | Workflow name, or `n/a` for a run without a step (`dl-124` Q1 (A)'s reserved value, approve `09cc2ae8`, used here by analogy: the run log is not Memory). |
| 4 | `phase` | string | Phase name, or `adhoc` for a run without a step (§4.3; reserved by `spec-003`, `E_PHASE_NAME_RESERVED`). |
| 5 | `role` | string | The role that ran. |
| 6 | `mode` | string | The mode that ran, not the modes the phase allows: `fresh` in v0.3 (§3.2 step 6). |
| 7 | `agent` | string | `team.agents[].name`. |
| 8 | `adapter` | string | `<built-in\|custom>/<name>`. |
| 9 | `agent_version` | string | Per `version_args` read before the launch, the version that ran (§2.6), or `not-reported`. In a line of the 18-key form (below) it was read after the run. |
| 10 | `model` | string | As the adapter's usage source reports it (§2.6), or `not-reported`. |
| 11 | `session` | string | Session id (`dl-135` point 2), or `not-reported`. |
| 12 | `tokens` | object | `{ "input", "output", "cache_read", "cache_write" }`, each an integer or `not-reported` (`dl-114` Q2 (b), Q3 (i)). |
| 13 | `wingfoil` | string | The launching build, `"<semver> (<sha>)"`, as `dl-111`'s `WingFoil-Version:` trailer. |
| 14 | `state_ref` | string | Full commit sha the context was assembled at (§3.3 step 7). |
| 15 | `duration_ms` | integer | Wall-clock, spawn to exit. It is a record of what happened and never enters a context (`dl-114` Q2 rationale). |
| 16 | `exit_status` | integer \| string | The agent's exit code, an integer from `0` to `255`, or `signal:<NAME>` (`bug-288`). |
| 17 | `result` | string | `n/a` for an interactive launch and for a headless work run (`dl-181` Q1 (a)); `PASS`/`FAIL`/`ERROR` for a verification run (§3.5, v1.0). |
| 18 | `notes` | string | `<element-id>#execution-notes` if the element's `## Execution Notes` section at `HEAD` after the run differs from its text at `state_ref`, else `none` (`dl-135` Q2 (c)). Notes the agent wrote but did not commit are not seen, and yield `none`; for a type whose template has no such section (§2.4) the value is always `none`. A run that §3.3 step 16 finds stopped before any commit, under `launch.<kind>.trust: prompt`, records instead the fixed text `none (no commit since state_ref: the agent CLI may have stopped at its folder-trust step)` (`bug-500`, `task-353`). |
| 19 | `agent_version_after` | string | Per `version_args` read again after the agent exits (§2.6), or `not-reported`. When `agent_version` and `agent_version_after` are both reported and differ, the agent CLI changed during the run: the two values side by side are the record's flag, and a `warning:` line said so (`dl-180` version (b), `bug-366`). |

A field is never omitted and never `null`. Adding a field is a revision of this spec, and a new field is appended
after the last one, never placed between two others. Writers write every field. Readers refuse a line with an
unknown key, so a record from a newer build is reported, not silently truncated (§4.5).

**The 18-key form.** A line written before field 19 existed holds fields 1–18 only, in their order: every build up
to 0.3.x wrote that form. Readers accept it, read its absent `agent_version_after` as `not-reported`, and keep its
`agent_version` as written (read after that run, `bug-366`); it is history, never rewritten. A line holding field 18
and not field 19 is in this form; a line missing any other field is refused as before.

#### 4.3 Run id

`<element-id>/<phase>/<n>` (`dl-135` Q3 (a)).

- `<element-id>` is the element's full id, without its type (ids are globally unique, `spec-008` §7).
- `<phase>` is the phase name, or `adhoc` for a run without a step (no `--next`, `--workflow` or
  `--step`). Phase
  names are not unique across workflows. A release, for instance, goes through `release-planning`
  and `release-cycle` phases. `n` counts every record with that element and phase, whatever the
  workflow, so ids stay unique, and the record's `workflow` field disambiguates. The segment is always
  well formed: the `spec-003` revision constrains phase names to `[a-z][a-z0-9-]*` — `spec-009`'s ID
  characters without the `.`, starting with a letter — (`E_PHASE_NAME_INVALID`) and reserves `adhoc`
  (`E_PHASE_NAME_RESERVED`), both load-time errors (`spec-003` § "Names", § "Diagnostics"). Today's
  `Phase` schema has `name: z.string()` (`src/workflow/schema.ts:75`); the constraint lands with the
  `spec-003` task.
- A run id therefore matches `^<element-id>/[a-z][a-z0-9-]*/[1-9][0-9]*$`, where `<element-id>` is in
  `spec-009`'s ID class. It contains `/`, so it is not one URI segment (§7, MCP Resource).
- `<n>` = 1 + the number of records in `<runs>/<element-id>.jsonl` **at `state_ref`** whose `element`
  and `phase` match. It is decimal with no padding. It is computed from git at the start commit, so
  every clone derives the same id from the same history, and there is no clock or random source
  (`REQ-SYS-07`).
- **Collision.** Two runs launched from the same `HEAD` on the same element and phase get the same
  id. In v0.3, step 17 re-reads the file at the then-current `HEAD`. If the id is already there, it
  refuses (`CONFLICT`) and does not append, and the full record goes to stderr as a `details` line so
  the run is not lost. From v0.4, the active registry refuses the second launch up front (`dl-135`
  Q3). Two branches that each recorded the same id conflict at merge. §4.5 reports the duplicate
  if the conflict is resolved by keeping both lines.

#### 4.4 How the record is committed

`dl-114` Q1 (A) says "committed with the Memory operation that closes the step". In v0.3 that operation happens
**during** the run: the agent, or its user, runs `memory submit` or an MCP Tool before the agent
exits. The record needs `duration_ms`, `exit_status` and the post-run lookups, which exist only
**after** exit. So in v0.3 the record cannot ride on the closing commit.

**Decision for v0.3:** `agent execute` commits the record itself, in **one commit that contains only
the element's run-log file** (`commitPaths` with `--only`, so the agent's uncommitted work is
untouched). The commit:
- is authored by the git identity that launched the run (`dl-094`: one author identity per act; the
  act is the launch);
- carries `dl-111`'s `WingFoil-Version:` trailer;
- has the subject `agent: record <run-id>` and no body beyond the trailer block. The subject is
  outside the `wf({type})` grammar, because the run log is not Memory: `memory history` never reads
  it as a Memory operation, and `dl-079` (A)'s closed verb list needs no amendment (`spec-003` verb
  table, closing paragraph, which lists this subject among the non-Memory commits; Q4, settled).

The commit goes to whichever branch is checked out when the agent exits. If the agent switched
branches, the record lands there, and `state_ref` still names where the run began.

**From v1.0** (P4.10), when the engine closes the step, the record is appended by `agent execute` and
committed **by the engine's closing Memory operation**, as `dl-114` Q1 (A) states. The v0.3 own commit
is the interim form, and records written under it stay valid.

Alternatives weighed:
- **(b) Append in v0.3 and let the next Memory verb commit it.** Rejected. The Memory verbs commit only
  their declared scope (`verifyCommittedScope`, `spec-006` §6). Widening every verb's scope to "plus
  any run log" is a larger change than one commit. Where no verb follows (a failed run), the record
  would stay uncommitted indefinitely.
- **(c) Leave it for the user to commit.** Rejected: a measurement that depends on someone
  remembering it is the failure `dl-114`'s Rationale names ("recorded at the wrapper or not at all").

This depends on `bug-051` (commit body normal form depends on ambient config) and `bug-118` (the
dirty-target guard fails open), both triaged into v0.3 (plan Appendix A). The record commit is one
more caller of both.

#### 4.5 Reading the log

Every reader (`agent execute` for `n`, `agent list`, `agent show`) validates each line it reads: it
must be JSON, have exactly the §4.2 keys in order — or the keys of §4.2's 18-key form — with valid types, have an `id` whose element
segment equals the file's basename, and be byte for byte the §4.2 serialization of the record it parses
to, in the line's own form — a CR before the newline, whitespace outside a string, or another spelling of a value (`1.0` for
`1`, an escaped character the writer writes as is) is refused (`bug-288`), with the detail `not in the
serialized form of spec-016 §4.2 (a CR, whitespace outside a string, or another spelling of a value)`.
Every reader reads the blob's kind: a run log committed as a symbolic link is not
read. It yields no records and a `W_RUN_LOG_SYMLINK` warning (`run log <path> is a symbolic link: not
read`) names it; `agent list` also carries it in `diagnostics` (`task-330`, `bug-354`). Within the files
read, ids must be unique. A violation is
`VALIDATION`, exit `1`, `run log <path>: line <k> is not a valid run record: <detail>`, or `run log
<path>: run id <id> recorded twice`.

### 5. `wingfoil agent list`

```
wingfoil agent list [--past] [--waiting] [--active] [--element <type>:<id>] [--phase <name>] [--format console|json|yaml]
```

- **Sources** (`dl-135` point 1):
  - **past** = the run log at `HEAD` (§5.1).
  - **waiting** = `spec-017`'s definition, adopted by reference and not restated: every step of
    `StatusResult.open[].frontier` whose `agentRole` is true (`spec-017` §6.3, §8, and its
    Consequences, "`dl-135`'s `agent list --waiting`"), i.e. every frontier step (`spec-017` §4.9) of
    every open instance (§3.2), not only each instance's first. `agentRole` is `spec-017`'s
    predicate: the step's role is listed in some `team.agents[].executes_as`. From v0.4 a step with an
    agent running on it is not waiting (`dl-135` point 1's "with no active run on it"): a step is left out
    when the active registry (§7) holds a live entry whose `workflow`, `phase` and `element` are the step's.
  - **active** (v0.4, `dl-181`) = the live entries of the active registry (§7), read from the working tree's
    `.wingfoil/run/` (§5.1), stale entries pruned as they are read.
- **Flags.** `--past` selects the past section, `--waiting` the waiting section and `--active` the active
  section. Without any of them, all three are shown; all three together are the same as none.
- `--element` and `--phase` filter every source: an active entry, like a past record, by its `element` and
  `phase` fields,
  a waiting step by its element (its scope element, else its instance's bound element, else
  `plan:<instance-id>`, as §3.2 step 2 resolves it, `bug-418`) and its `phase`.
- **Order.** past: element id ascending (byte order), then line order within the file, which is
  append order. waiting: `spec-017` §1.3's frontier order (instance order, then depth-first phase
  order, then iteration order), unchanged by filtering. active: element id ascending (byte order), then
  phase (byte order), then `n` as a number — never directory order (`determinism`).
- **JSON / YAML** (`REQ-INT-05`): a single object with `baseline` and `diagnostics` always, and only
  the selected source keys. From `minor-v0.4` each item is, by default, the compact record `spec-008` §12 fixes —
  the fields the console line below prints — and the shape here is the `--full` payload (`dl-215` (A)): `{ "baseline": { "rev": "HEAD", "commit": <sha> }, "past": [<record>…],
  "waiting": [{ "instance", "key", "workflow", "phase", "element", "role", "allowedModes", "agents"
  }…], "active": [<entry>…], "diagnostics": [<Diagnostic>…] }`, an `<entry>` being §7's object, keys in
  §7's order. `baseline` and `Diagnostic` are `spec-017` §8's shapes
  (`dl-084` (A): every payload carries the baseline it answered from). `key` is the step key
  (`spec-017` §4.9); `element` is `<type>:<id>`, the element §3.2 step 2 resolves, so a step `agent list --waiting` lists is one `agent execute --next` can run (`bug-418`); `agents` lists, in DNA order, the agents
  that execute the role and declare an adapter. `diagnostics` carries `spec-017`'s deduction
  diagnostics unchanged; its `W_UNCOMMITTED_INPUTS` already names run-log paths (`spec-017` §1.2).
  When `--past` alone is selected and no deduction runs, `agent list` emits that code itself under
  the same rule.
- **Console.** One section per selected source, with a heading and one line per item:
  - past: `<id>  <role>  <agent>  <exit_status>  <duration>  <tokens>`, where `<duration>` is
    `duration_ms` in seconds with one decimal and an `s` (`61.0s`, as `agent execute`'s run summary
    rounds it) and `<tokens>` is `in/out`, or `not-reported` when both are;
  - waiting: `<key>  <role>  <agents>`, the agents joined by `, `, or `none`;
  - active: `<id>  <role>  <agent>  <pid>  <started>`, where `<started>` is `started_ms` as an ISO 8601
    UTC instant with milliseconds (`2026-11-16T08:30:00.000Z`).

  A non-empty section opens with the heading `past runs: <n>`, `waiting steps: <n>` or `active runs: <n>`; an
  empty one prints `no past runs`, `no waiting steps` or `no active runs` instead. Sections print in the order
  past, waiting, active. Diagnostics print on stderr as `warning:` lines,
  `<code> (<file>): <message>` (`spec-008` §6's form), carried as success warnings, so `json`/`yaml`
  print them on stderr too, beside the payload's `diagnostics`.
- **Exit codes.** `0` on a result, including an empty one. `1` on a §4.5 violation, or when the
  `spec-017` deduction fails, with its own message; also, with the past section, when `dna.yaml` is not
  committed at `HEAD` (`NOT_FOUND`, `.wingfoil/dna.yaml is not committed at HEAD, which agent list reads:
  commit it first`, as `agent show`) or when `paths.runs` resolves outside the project root (the
  confinement refusal, `REQ-SEC-06`). Every run log is read and validated whatever `--element` and
  `--phase` select: the filters choose what is listed, not what is checked, so a §4.5 violation in another
  element's log still exits `1`. `2` on a usage error only. A missing `paths.runs`
  is not an error for `list`: `past` is empty, with `warning: dna.yaml declares no run log
  (paths.runs)`. A missing `.wingfoil/run/` is an empty `active`; one that cannot be read is `IO`, exit `1`,
  `cannot read the active registry .wingfoil/run/: <cause>`. An entry pruned as unreadable or malformed (§7)
  prints its `warning:` line and changes no exit code; so does a file `agent list` reads but cannot remove (§7's
  `could not remove` line): the listing is still answered, without that file.

#### 5.1 Baseline of `agent list` and `agent show` — a declared exception

Both commands read the run log, and `list` also the workflow deduction, **at `HEAD`**. This departs
from the ratified default: `dl-084` was ratified (A) (approve `2985b0ee`, "Options: (A) + (D)"), and
the `command-baseline` directive says "A read that gates nothing keeps reporting the working tree"
(the `command-baseline` directive's *Consequences already decided* bullet "A read that gates nothing keeps reporting the working tree", `.wingfoil/directives/custom/command-baseline.md`), as `spec-006` §6 item 4 does for the read-only
verbs. It is the same **declared exception** `spec-017` makes for `workflow status`, `list`, `show`
and its two Resources (`spec-017` §1.1, §11), decided with it (approver ruling R15, 2026-09-30, `release-planning-rel-v0.3-plan`), for the same
reason, determinism:

- the waiting section *is* `spec-017`'s deduction, which answers from `HEAD` (`spec-017` §1.1);
- the past section must answer from the same baseline as `agent show` and as `agent execute`'s run
  id rule (§4.3, `n` counted at `state_ref` = `HEAD`), or two commands would disagree about which
  runs exist;
- §4.4 commits a record before `agent execute` returns, so `HEAD` and the working tree differ only
  when a record commit failed or a run log was edited by hand, and that difference is reported
  (`W_UNCOMMITTED_INPUTS` above; `agent show`'s hint below), never silently ignored.

`agent show` refuses an unknown run id, which under `spec-006` §6 item 4 ("an operation that can
refuse on what it read has gated") would itself justify `HEAD`; it is listed here with `list` because
`memory history`, which also refuses an unknown id, is a working-tree reader in `spec-006` §6.4 and
the approver saw both on one ruling (R15). The rejected alternative was the working tree for both
commands, at the cost of `agent list --waiting` (at `HEAD`) and `--past` (at the working tree)
answering from two baselines in one payload. `spec-006` §6 gains the sentence declaring the
exception in the implementing task (Consequences).

**The active section is not in that exception** (v0.4). The active registry (§7) is a process cache that git never
holds: it has no `HEAD` to read, and what it answers — which launches are running now — is a fact about this
checkout's processes, so it is read from the working tree's `.wingfoil/run/`, as the `command-baseline` directive's
rule that a read predicting a filesystem effect resolves on the filesystem has it. The payload's `baseline` still
names the `HEAD` the other two sections answered from. Pruning a stale entry is the only write `agent list` makes, to
that git-ignored cache; it changes nothing git tracks, so `agentList` stays `mutates: false` (§8).

### 6. `wingfoil agent show <run-id>`

- Positional `<run-id>`, required. A malformed id (§4.3) → exit `2`,
  `error: invalid run id "<value>", expected <element-id>/<phase>/<n>`.
- Reads `<runs>/<element-id>.jsonl` at `HEAD` (§5.1). No such run → `NOT_FOUND`, exit `1`, `run not
  found: <run-id>`. If only the working tree holds it, a hint line says so (`command-baseline`: the
  working tree may explain a refusal, never decide it).
- **JSON / YAML**: `{ "baseline": { "rev": "HEAD", "commit": <sha> }, "run": <record>, "commit": "<sha
  of the commit that added the line>" }` (`baseline` per `spec-017` §8, `dl-084` (A)).
  **Console**: `key: value` lines in §4.2 order, `tokens` flattened to `tokens.input` and so on, then
  `commit: <sha>`, each value with the control characters of `spec-008` §2 rule 2 escaped, a line break included
  (`bug-569`).

### 7. v0.4: the active registry, and the shape of the rest

The active registry ships with the headless work run (`dl-181`: a run with no terminal has nothing else to show it is
alive); the rest of this section is fixed here so that v0.3 does not foreclose it (`dl-135` release split, plan R5):

- **Active registry** (`dl-135` Q1 (a), `dl-181`): one file per running launch,
  `.wingfoil/run/<element-id>/<phase>/<n>.json` under the project root — the working tree's, so each linked worktree
  has its own — its path the run id's three segments (§4.3). Its content is one JSON object and a newline, the keys
  in this order: `id` (the run id: three non-empty segments `<element-id>/<phase>/<n>`, `<n>` a positive decimal
  integer without a leading zero, naming the file's own path), `pid` (a positive integer: `agent execute`'s own from
  §3.3 step 13 until the agent is spawned, then the agent's from the spawn until the agent exits, step 14, then
  `agent execute`'s own again until the entry is removed, step 15), `workflow`, `phase`, `element`, `role` and
  `agent` (the record's values, §4.2, each a non-empty string), `session` (the assigned session id under
  `session.id: assign`, else `not-reported`: the other forms are known only after the run) and `started_ms` (the
  wall-clock instant of step 13, milliseconds since the epoch, an integer from `0` to `8640000000000000`, the
  range of an ECMAScript date: a record of what happened, never part of a context). Nothing of the agent's output, no environment value,
  argv or path outside the root is written in it (`REQ-SEC-08`). It is created exclusively at step 13 and removed
  after step 17, on every exit path once created; an `agent execute` killed by `SIGKILL` leaves it behind, and it
  stays live while the agent it names runs.
  **This launch's entry.** A launch removes the file, and rewrites its `pid` at the agent's exit, only while the file
  still holds its own entry: the same `id` and `started_ms`, and a `pid` that is `agent execute`'s own or the agent it
  spawned. A file that holds another launch's entry — one created after this launch's was pruned — is left as it is.
  The check and the removal are two steps, not one atomic operation: a reader that prunes, and a launch that creates,
  between them is a known limit.
  **Liveness and pruning.** An entry is live while a process with its `pid` exists (`kill(pid, 0)` succeeds or
  fails with `EPERM`); a pid the system has reused for another process keeps an entry live — a known limit. Every
  reader — `agent list` and step 13 — prunes what it reads: an entry whose process is gone is removed, and so is a
  file that is not one JSON object of exactly these keys with these types and ranges (JSON `null`, a missing or an
  extra key, an empty string, a `pid` that is not a positive integer, a `started_ms` out of its range, an `id` that is
  not three segments or does not name the file's path), with one `warning:` line, `.wingfoil/run/<path>: not an
  active run entry: removed`; a directory left empty by a removal is removed too, up to `.wingfoil/run/` exclusive.
  A removal that fails for another cause than the file being gone already leaves the file, and the reader goes on
  with one `warning:` line, listing nothing of that file and never failing the read (§5): for a file that is no
  entry, `.wingfoil/run/<path>: not an active run entry: could not remove: <cause>`, in place of the line above; for
  an entry whose process is gone, `.wingfoil/run/<path>: could not remove: <cause>`. A file is reported by one line,
  never two.
  Readers list entries in §5's active order, never directory order.
  **Git.** `.wingfoil/run/` is the one git-ignored subpath of `.wingfoil/`: `wingfoil init` writes
  `.wingfoil/.gitignore` with the line `/run/` (`spec-011` § `.gitignore` policy). `agent execute` warns when the
  entry it creates is not ignored (§3.3 step 13); it never refuses for it.
- `agent list --active`, and `waiting` minus the steps with a live entry (§5).
- `agent execute --resume <run-id>` and `--ref <run-id>`, each refused unless the step's
  `allowedModes` contains the mode (`dl-135` point 4; `spec-003` § "Execution independence").
  `--resume` also needs `session.resume.supported` and the same element and role, and passes
  `session.resume.args`. `--ref` hands the named runs' `notes` (and `summary.export_args` output where
  declared) to the bootstrap, never a transcript.
- **The MCP surface of the `agent` module** (`dl-135` point 4 and release split, plan R5): the
  read-only runs Resource and the `agent.execute` Tool are v0.4, with P5.2.3 and the Resource URI
  unification (`dl-040`, `spec-004` §2.1). `dl-135` names the Resource `wingfoil://agents/runs`;
  `dl-040` option 1 gives it `spec-004`'s `wingfoil://agent/…` form, derived by the registrar (§8). The
  Resource that addresses one run takes the run id (it contains `/`, §4.3) as one percent-encoded
  segment, `wingfoil://agent/show/{run-id}`, which the registrar decodes (`task-364`'s design gate,
  D8). The `agent.execute` Tool (served from v0.4, `spec-014` §3) launches the **work run** only (`dl-181`): a
  Tool call is told apart from a CLI run by the MCP Tools channel marker every Tool call carries (`spec-018` §1.2);
  it resolves its launch kind as the CLI does (§3.2 step 7), and a run that resolves `interactive` is refused there
  (§3.7 `MCP_INTERACTIVE`), because an MCP caller has no terminal and the server's own stdin and stdout carry the
  protocol, which an interactive agent would inherit (§3.4). The verification run (§3.5, v1.0) is never launched
  through the Tool: the engine alone selects one, and no Tool argument does; its verdict has its own Tool,
  `gate.report`. A work run started through the Tool returns `{ "run": <record> }` as the Tool's text (§3.5); its
  notices and the agent's forwarded output go to the server's stderr, never into the Tool result, since the output
  may hold secrets (§3.5). A client that stops waiting before the run ends loses the result, not the record: the
  run goes on and is recorded (§4.4); `--timeout` (§3.1) bounds it.

### 8. Core API rows (`spec-006` §3 style)

| function | module | mutates | CLI | MCP |
|---|---|---|---|---|
| `agentExecute` | `agent` | true | `wingfoil agent execute` | Tool `agent.execute` *(v0.4; a headless work run only, §7)* |
| `agentList` | `agent` | false | `wingfoil agent list` | Resource `wingfoil://agent/list` *(v0.4)* |
| `agentShow` | `agent` | false | `wingfoil agent show` | Resource `wingfoil://agent/show/{run-id}` *(v0.4; the run id percent-encoded in one segment)* |

These rows are the ones `spec-006` §3 carries, cell for cell. The production server does not run
`registerCoreModules` (`src/mcp/server.ts`; `spec-006` §3, "MCP exposure"), so no `agent` operation
reaches MCP in v0.3 and `spec-006` §4's parity rule needs no exception for them.

`agentExecute` stays `mutates: true`, consistent with `spec-006:196`, but for a different reason.
`spec-006:198-201` justifies it by "advance the active workflow's step context". In v0.3
`agent execute` advances no step (P4.10 is v1.0). It **commits the run record** (§4.4), and that is
the mutation. `spec-006` §Consequences' possible split into `agentResolveNext` / `agentAdvanceStep`
(`spec-006:285-289`) is not needed while nothing advances a step, and the `spec-006` revision deletes
that bullet.

The active registry (§7, v0.4) changes neither row's `mutates`: `agentExecute` also creates and removes its run's
entry, and `agentList` prunes stale entries as it reads them (§5.1), both in a git-ignored process cache that no
commit holds; the record commit stays `agentExecute`'s one mutation of the repository.

### Open questions

**Settled at this revision** (review recommendation or approver ruling):
- *Q1, location:* `.wingfoil/agents/{built-in,custom}/` plus `team.agents[].adapter` (`adr-012`
  point 2). The alternatives, an `agents:` section inside `dna.yaml` (it mixes launch argv into the
  project map and has no built-in/custom split) and a single `.wingfoil/agents.yaml` (the same
  objection), are recorded, not re-opened.
- *Q4, the record commit's subject:* `agent: record <run-id>`, outside the `wf()` grammar (§4.4;
  shared convention of the fix pass, and `spec-003`'s verb table lists it among the non-Memory
  commits). The rejected alternative, `wf(run): record <run-id>`, needed `dl-079` amended.
- *Q5, first half — the phase segment of a run without a step:* `adhoc`, reserved by the `spec-003`
  revision (`E_PHASE_NAME_RESERVED`).
- *Q7, MCP exposure:* every `agent` Tool and Resource is **v0.4** (`dl-135` release split, plan R5),
  except the session Resource of §2.4, served in v0.3 by approver ruling (a), 2026-10-13 (`task-236`);
  the Resource's URI is `dl-040`'s (§7, §8). The earlier recommendation to serve Resources in v0.3
  rested on `spec-006` §4's parity rule registering every operation on the production server, which
  it does not do (`src/mcp/server.ts` never runs `registerCoreModules`).
- *Q8, `--format` under an interactive launch:* as §3.4; `spec-005` §2 gains, in a v0.3 task, the
  sentence "a command that hands its stdout to a child process writes no payload on stdout; its
  structured messages go to stderr" (Consequences).
- *Q2, which MCP primitive carries the assembled context:* Resolved: R18 (approver ruling,
  2026-09-30, `release-planning-rel-v0.3-plan`) — the `{role}-session` Prompt (`spec-004` §3.1) with
  optional `element` and `state` arguments (§2.4); the `spec-004` amendment is carried to a task. The
  rejected alternatives: a new Resource `wingfoil://context/{role}/{type}/{id}@{sha}` (also a
  `spec-004` amendment), and the payload inlined into the bootstrap (bounded by argv and prompt size
  limits that differ per agent). Revisited by approver ruling (a), 2026-10-13 (`task-236`): the Prompt
  stays, and the same context is also served as the Resource `wingfoil://session/{role}/{element}/{state}`,
  which the bootstrap names (§2.4).
- *Q3, the `paths` category name:* Resolved: R18 — `runs` (§4.1); `governance` was rejected as
  ambiguous.
- *Q5, second half — the role of a run without a step:* Resolved: R18 — `developer` with a warning
  (§3.2 step 3). The rejected alternative, `--role` required, breaks P5.3.1 scenario 2.
- *Q6, built-in adapters in v0.3:* Resolved: R17 — Claude Code and Codex CLI, each verified by hand
  and carrying `verified_with` (§2.8).
- *Q9, `HEAD` for `agent list` and `agent show`:* Resolved: R15 — a declared exception to `spec-006`
  §6 item 4, the `command-baseline` directive's *Consequences already decided* bullet "A read that gates nothing keeps reporting the working tree" and `dl-084` (A), decided together with `spec-017` OQ-10
  (§5.1).
- *Q10, choosing a step when the frontier holds several:* Resolved: R16 — `agent execute --step
  <key>` (§3.1, §3.2 step 1), carried in `spec-017` §6.1's `agent` binding argv. The rejected
  alternative, first-step-only with parallel steps launched by `--element` and `--role`, records them
  as `adhoc` runs and loses their phase.

**Open:** none.

## Consequences

- **Tasks that depend on this spec** (derived at v0.3 `build-backlog`): the manifest schema and
  loader; `init` installing built-ins; `agent execute` (P5.3.1, P5.3.2, P5.4.3, P5.4.4, with
  `dl-050` option 4 as an AC); the run log and its commit (`dl-114`, `dl-135` v0.3 half);
  `agent list` / `agent show`; the fake adapter and its use in `e2e-smoke`; the two built-in adapters
  of §2.8 (ruling R17), each with its `verified_with` pass by hand.
  Their order is set with `depends_on` (`dl-015`): `spec-017`'s next-step deduction, and the `spec-003`
  revision (`mode`, `distinct_from`, the phase-name class and `adhoc`), come before `agent execute
  --next` and `agent list --waiting`.
- **Documents amended when the tasks land**, each by its owner, carried to a task, and with the usual
  `doc-versioning` bump:
  - `REQ-INT-07` per `adr-012` (with the run record and the execution mode, `dl-135` Action 3);
  - `REQ-SYS-03`'s fit criterion, **v0.4**, for the git-ignored active registry (`dl-135` Action 3,
    Q1 (a)): "No `.wingfoil/state/` artifact exists" gains that `.wingfoil/run/` is a process cache,
    not state;
  - `REQ-SEC-07`, whose description and fit criterion gain built-in adapters beside built-in
    directives and workflow templates (§2.1), or, if the approver prefers, §2.1's analogy stays an
    analogy and `REQ-SEC-07` is untouched;
  - `docs/01_vision/06_features.md`: P5.3.1's description gains the run record (`dl-114` Action 2)
    and the execution modes (`dl-135` Action 3); new P5.3 rows for `agent list` and `agent show`
    (`dl-135` Action 3), whose ids then replace the `dl-135` citation in `spec-006` §3's `feature`
    column and enter `minor-v0.3` `features:` through the plan; the dependency cells of P5.3.1 and
    P5.4.4 per `adr-012`;
  - `docs/01_vision/X_cli-cmds.md`: the Agent Execution section (§ "Agent Execution Commands" and
    § "Parameters for Agent Execution") gains `--workflow <ref>`,
    `--step <key>`, `--agent <name>`, `agent list` and `agent show` (`spec-006` §5 makes this file the
    source §3 follows), and P2.5's `paths` category list gains `runs` (§4.1, ruling R18);
  - `spec-002` (`team.agents[].adapter`, `paths.runs`);
  - `spec-004` §3.1–§3.2 (the optional `element` and `state` arguments, and the embedding contract
    when they are given: `spec-012` §7's payload for `(role, element, state)`, resolved at `state`, not
    per request against the working tree), ruling R18, in a v0.3 task; and, in v0.4, the `agent` Resource URI with `dl-040`);
  - `spec-005` §2 (Q8's sentence), in a v0.3 task;
  - `spec-006` §3 (the three rows of §8, the `agentExecute` rationale, and the stale Consequences
    bullet on splitting `agentExecute` deleted) — done in the `spec-006` revision reviewed with this
    spec; and `spec-006` §6, the sentence declaring §5.1's `HEAD`-read exception (ruling R15), in the
    implementing task;
  - `spec-008` (the `agent` command map, with `--workflow <ref>` and `--step <key>`, ruling R16);
  - `spec-011` (`.wingfoil/agents/`; and, in **v0.4**, its `.gitignore` policy, §7);
  - BDD, under `docs/02_requirements/02_bdd/features/p5-interaction/`: P5.3.1 / P5.3.2 (§3.1's
    mismatches, the run record, the mode scenarios including `--resume` refused on a `fresh`-only
    phase from v0.4); P5.4.3 sc. 1–2 (§3.1's reading of "the agent initializes"); new feature files
    for `agent list` and `agent show` (`dl-135` Action 3);
  - `docs/cli-reference.md` (three entries, held by `test/docs/cli-reference.test.ts`), each stating
    the baseline it reads (`dl-084` (A)).
- **Determinism.**
  - The bootstrap, the MCP payload and the run id are pure functions of committed state and the run's
    inputs `(role, element, run id, state_ref)`, the bootstrap also of the launching build's signature (§2.4). The
    argv is too, except for the temporary-file paths (`{bootstrap_file}`, `{mcp_config_file}`, in the OS temporary
    directory) and the Node executable path (`{mcp_command}`), which are host values that never reach the context;
    so is the spawned environment's shim path (§2.4). The `assign` session id hashes the clone's random session
    salt (§2.6), so it is per clone by design, discloses no host path, and is never used as an identifier across
    clones; the run id is.
  - The wall-clock values (`duration_ms`, and `started_ms` in v0.4) sit only in records of what
    happened, never in a context.
  - Two clones that launch the same step from the same `HEAD` with the same build produce the same bootstrap
    bytes and the same run id, which is **I** (`dl-131`).
  - The record's `mode`, `session` and `state_ref` are what the v1.0 **P** checks read (`dl-134`
    `distinct_from`).
- **Revision triggers.**
  - A change to §2.4's literal text, §4.2's keys or §4.3's rule is a revision of this spec, with a
    dated note, because stored records and cross-clone ids depend on it.
  - A new manifest field bumps `format`.
- **Known limits, stated rather than hidden.**
  - An interactive launch often yields `not-reported` for model, tokens and session.
  - v0.3's `waiting` includes steps already being worked on; from v0.4 it leaves out the steps with a live
    registry entry in this checkout (§5, §7), never one a colleague, or another worktree, is running.
  - A registry entry stays live while its `pid` names any process, a reused pid included (§7).
  - A colleague's runs appear only after they push (`dl-135` Decision 1).
  - No automated test exercises a real agent's terminal handling; the built-ins' `verified_with` pass
    is by hand (§2.7, `adr-012` Consequences).

## Process Notes

Authored proactively during v0.3 `release-planning/identify-specs` (`release-planning-rel-v0.3-plan`
step 5), with `adr-012` from `record-adrs` (step 4), on branch `design/release_planning_v0.3`. Grounded in
`REQ-INT-07`, `REQ-PERF-01`, `REQ-SYS-03`, `REQ-SYS-07`, `REQ-STATE-09`, `REQ-SEC-03`, `REQ-SEC-07`
and `REQ-SEC-08`; in P5.3.1–P5.3.3 and P5.4.1–P5.4.4 (`docs/01_vision/06_features.md:133-145`); and
in the BDD files `p5-interaction/P5.3.1-agent-execute.feature`, `P5.3.2-agent-role-selection.feature`,
`P5.3.3-relevance-filtering.feature`, `P5.4.2-role-directives-binding.feature`,
`P5.4.3-context-preloading.feature` and `P5.4.4-execution-context.feature`. It also rests on the
ratified `dl-050`, `dl-055`, `dl-079`, `dl-080`/`dl-084`, `dl-090`, `dl-094`, `dl-111`, `dl-114`,
`dl-124`, `dl-131`, `dl-134` and `dl-135`. P5.3.3's relevance filtering reaches the agent through Q2's
primitive, whose payload is `spec-012` §6, and adds nothing to this spec.

**Revised after the `dl-022` spec review** (same day, before submit), aligned with the corrected
`spec-017` and `spec-003` drafts, which are authoritative for workflow matters:
- the terminal check moved to the last step before the spawn (§3.3 step 12), and the manifest gained
  `launch.interactive.terminal: required | optional`, so the fake adapter runs the interactive
  success path in Jest and CI without a pseudo-terminal (§2.2, §2.7);
- `mode` follows `spec-003`: the phase declares the modes it allows, the mode that runs is `fresh`
  unless `--resume`/`--ref` (v0.4) asks otherwise; the spurious v0.3 warning is gone (§3.2 step 6);
- the workflow selector is `--workflow <ref>`, `spec-017` §3.3's name-or-instance-id selector, and it
  implies `--next`; no `--name` (§3.1), with `spec-017` §10's two refusals adopted (§3.7);
- `agent list` / `agent show` read `HEAD` as a named exception flagged for the approver (§5.1, Q9),
  and their payloads carry `baseline` (§5, §6);
- run ids rely on `spec-003`'s phase-name class and its `adhoc` reservation (§4.3);
- interactive signal handling no longer double-delivers `SIGINT` (§3.3 step 15);
- `waiting` is `spec-017`'s frontier filtered on `agentRole`, in `spec-017` §1.3's order (§5);
- the record commit's subject is `agent: record <run-id>` (§4.4); every `agent` MCP Tool and Resource
  is v0.4 (§7, §8);
- the documents to amend are complete (Consequences); the minor corrections of the review (the
  placeholder rules, `n/a` per `dl-124`, `dl-114` Q2 (b), the conditional handoff line, the agent
  refusals, the determinism bullet) are applied in place.

**Revised after approver rulings R15–R18** (2026-09-30, `release-planning-rel-v0.3-plan`): Q9 (R15),
Q10 (R16), Q6 (R17), Q2, Q3 and Q5's second half (R18) are closed and stated as decided; `--step
<key>` joins `agent execute` (§3.1, §3.2, §3.7); the bootstrap's `{context_instruction}` is fixed
(§2.4); the two built-in adapters are named, their declarations left to the implementing task's
verification by hand (§2.8).

Confirming dl-022 pass (2026-09-30): N1, N2, N6, N7, N8, N10 applied.

**Revision (2026-10-01) — line-offset citations of the `command-baseline` directive replaced by
section names, per `dl-075-no-bare-line-offsets-in-memory` and `task-161-revise-command-baseline-which-verbs-read-head-filesystem`.**
`task-161` revised the directive to 1.2, which moved every line it had; the `command-baseline.md:<n>`
citations in §5.1 and in Q9 of the open questions named lines that no longer held the quoted text (they had already drifted with
`task-128`'s 1.1). Each now names the section or bullet it meant. No rule changed. Edited in place
without a supersede or a state change (`dl-047`); recorded with `memory amend`.

**Revision (2026-10-06, `task-196-wingfoil-init-installs-builtin-adapters-protected-builtin-assets`) —
§2.1's `REQ-SEC-07` analogy becomes the requirement, per this spec's Consequences.** The Consequences
bullet on `REQ-SEC-07` landed in `task-196`: `REQ-SEC-07`'s description, rationale and fit criterion
now name built-in agent adapters, keyed on the `agents/built-in/` location, and `REQ-SEC-10`'s
description names the adapter manifests `wingfoil init` schema-checks before writing them. §2.1 no
longer calls the rule an analogy, and its line-offset citation of the SARD file is replaced by the
section name (`dl-075`). Nothing about the manifest, the commands or the run record changes. Edited in
place without a supersede or a state change (`dl-047`); pending the approver's sign-off at `task-196`'s
review, and dropped if the approver keeps §2.1's analogy.

**Revision (2026-10-07, `task-200-fake-agent-custom-adapter-let-agent-execute-path`) — a manifest that
validates can launch; a newer format is refused as one; the fake's paths (`bug-234`, `bug-242`).**
§2.3 gains the placeholders a declared choice makes required (each `via` its placeholder in every
declared `launch.*.args`, `{session_id}` in `session.assign_args` under `assign` and in
`session.resume.args` under `supported: true`), and §2.2 makes `session.resume.args` required with
`supported: true`. Format 1 accepted those manifests, yet the format is not bumped (`dl-149`): no
released build reads adapter manifests — no tag from `v0.2.0` to `v0.2.2` contains `src/agent/schema.ts`,
added in `e0c9e958` (`task-177`) — so no manifest written for a released WingFoil is refused.
§2.2's `format` row states the `dl-149` refusal of a newer format, which the validator now runs before
the structural pass, and its `prompt.via` row says why `stdin` stays in the enum. §3.7 gains the row
for an adapter found in neither directory, with the message the code already gave. §2.7 records the
paths `task-200` chose. `bug-234`'s third gap, discovery passing over non-adapter files without a word,
is split out of `bug-234` into its own element: no command enumerates adapters yet. Edited in place without a
supersede or a state change (`dl-047`); recorded with `memory amend`.

**Revision (2026-10-07, `task-220-wingfoil-agent-show-run-id-prints-recorded-run`) — §8's `agentShow`
row is registered.** `agent show` ships (§6), registered in `CORE_MODULES` under `agent`, so its
module cell loses *(planned)*, as `spec-006` §3's row does in the same task: the two tables stay cell
for cell. §6's contract is implemented as written. Edited in place without a supersede or a state
change (`dl-047`).

**Revision (2026-10-07, `task-218-agent-execute-element-resolves-role-agent-adapter-assembles`) — the
pre-launch half of `agent execute` is registered; §2.1, §3.2, §3.3 and §8 say what it does.** §2.1: an
entry declaring `adapter` must declare `email` (`dl-158` Rule 2 (ii), carried out by `task-260`; it
called `adapter` a plain optional field), and what is not an adapter is reported as `W_ADAPTER_IGNORED`
where the tree is listed (`bug-290`: code, severity and surface). §3.2 step 3 gives the default-role
warning's text; step 4 states that the selected entry is the one that signs the agent's commits
(`dl-158` Rule 1 (a)). §3.3 step 2 reads the workflow registry only when a step is resolved, since the
stepless form resolves none (an unrelated broken workflow file would otherwise refuse `--element`),
refuses a duplicate adapter name before any resolution, and leaves `roles.yaml` to the context builder
(step 7), where the code reads it; step 11 declares that the pre-flight's server reads the working
tree's `dna.yaml` at start-up (`spec-014` §1), the one read of the run outside `HEAD`;
step 8 names what is printed and that the builder's notes are not; the `--dry-run` paragraph gives the
plan `spec-008` §2 now names. §8's `agentExecute` module cell loses *(planned)*, as `spec-006` §3's
row does in the same task. No literal of §2.4, no key of §4.2 and no rule of §4.3 changes. Edited in
place without a supersede or a state change (`dl-047`).

**Revision (2026-10-07, `task-213-write-retrospective-notes-during-release-templates-retrospective-workflow`)
— the `plan` template gains `## Execution Notes`.** `dl-115` Q1 (A) closes the running log of the
`task`, `bug` and `plan` templates with a `### Retrospective` subsection; the `plan` template had no
running log, so it gains a `## Execution Notes` section ending in that subsection. §2.4's list moves
`plan` from the templates without the section to those with it
(`grep -l "^## Execution Notes$" .wingfoil/memory/templates/*` → `plan.md`, `release-line.md`,
`release.md`, `task.md`). Two effects follow, with no change to either rule: a run on a plan gets the
`## Execution Notes` `{handoff_line}` instead of the fallback (§2.4), and its run record's `notes`
key (§4.2 key 18) can now be `<plan-id>#execution-notes` instead of always `none`. The `### Retrospective`
subsection sits inside the section (it ends at the next level-1 or level-2 heading), so an edit to it
alone also sets `notes`. The `bug` template's section stays `## Triage & Execution Notes`, so a bug
keeps the fallback line and `none`. Edited in place without a supersede or a state change
(`dl-047`); recorded with `memory amend`.

**Revision (2026-10-09, `task-228-agent-execute-launches-agent-forwards-right-signals-records`) — the
launch half ships; the bootstrap carries the attribution rule; the run log's format is exact
(`bug-288`).** §2.4's bootstrap gains `{attribution_line}`, the `git-conventions` §7 rule with the
signing entry's `name` and `email` (`dl-117` Action 4, ruling R20 Q8, `dl-158` Rule 1 (a)), so its bytes
are a function of the selected agent entry too; this is a revision of §2.4's literals, which the
Consequences' revision trigger names. §2.6 fixes the `assign` namespace value and states how a post-run
lookup runs (`command` + argv, no shell, 10 s, at most 1 MiB on each of stdout and stderr, one run per distinct argv, a
wrong-typed value reported).
§3.3: step 11 has one deadline (task-218's review); step 13's banner is a notice; step 14 names how the
command is spawned; step 15's signal handling is installed before the spawn (a signal that arrives during
it is forwarded once the agent exists) and holds until the record is committed, and before the spawn a
signal removes the temporary files and re-raises. The attribution line tells the agent to add the
trailers to a commit `wingfoil` writes with `--amend --trailer` (`git-conventions` §8, `bug-236`). §3.4 adds the `notice` document and the failed
run's summary as a `details` line. §3.7 gains the row for a command that cannot be started at the
spawn. §4.1 states that path categories may nest (approver ruling, W3 B1 triage). §4.2 key 16 is
`0`–`255` or `signal:<NAME>`, and §4.2/§4.5 make each line exactly the writer's serialization
(`bug-288`). The step-11 working-tree exception is unchanged: `dl-165` is still `in-discussion`. No key
of §4.2 and no rule of §4.3 changes. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-10, `task-235-agent-execute-next-workflow-ref-step-key-take`) — the step forms ship;
§3.2 step 1 says which refusal an empty frontier gives under `--step`; P5.3.2 sc. 3 takes the registry's
message, and §3.7's step-role row becomes a defence.** `--next`, `--workflow <ref>` and `--step <key>` are registered (§3.1). §3.2 step 1:
without `--step`, no open instance or `next: null` is `NO_NEXT_STEP`; with `--step`, an open instance whose
frontier is empty is `CONFLICT` (the rows' pipeline order), and the deduction's commit is the run's one
`HEAD`. §3.7's "step role not in DNA" row: the registry check of `spec-003` (`E_PHASE_ROLE_UNKNOWN`) refuses
such a phase at load against the same `dna.yaml`, so a repository reaches the `VALIDATION` row of step 2,
not this message. By the approver's ruling of 2026-10-11 (task-235 D1, option (a)) P5.3.2 sc. 3 now expects
that registry message, `unknown role '<r>' (not defined in dna.yaml)`; §3.1's closing line says so, and the
step-role row stays as a defence for a step deduced without the check. No exit code changes, and no key of §4.2. Edited in place without a supersede or a state change
(`dl-047`).

**Revision (2026-10-11, `task-240-wingfoil-agent-list-past-waiting-lists-recorded-runs`) — `agent list`
ships; §5's console is fixed to the byte and §8's row is registered.** `task-240` registers `agentList`
(`mutates: false`), so §8's module cell loses *(planned)*, keeping §8 equal to `spec-006` §3 cell for cell.
§5 left four console details open, now stated as built: `<duration>` is seconds with one decimal (the
rounding of the §3.3 run summary), each non-empty section has a `<source>: <n>` heading, a step whose
role no agent with an adapter executes prints `none`, and a diagnostic's `warning:` line is `<code> (<file>):
<message>`, the success-warning channel, so it also reaches stderr under `json`/`yaml`. §5's exit codes
name the two further exit-`1` refusals of the past section (`dna.yaml` not committed at `HEAD`; `paths.runs`
outside the root) and say that every run log is validated whatever the filters select. No key of §4.2,
no payload key and no exit code changes. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-14, `task-236-ship-verify-hand-builtin-claude-code-adapter-point`) — the context
instruction names the session Resource; the `claude-code` row of §2.8 is filled.** The by-hand pass of the
`claude-code` built-in (2026-10-13) found that Claude Code 2.1.296 gives its model no way to get an MCP Prompt.
Approver ruling (a) (2026-10-13; D-E to D-G, 2026-10-14): the execution context is also served as the read-only
Resource `wingfoil://session/{role}/{element}/{state}` (`spec-004` §2.1), byte-equal to the `{role}-session`
Prompt's; §2.4's `{context_instruction}` literal names that Resource alone; §3.3 step 11's pre-flight reads it
after the Prompt; §2.7's fake reads it; §2.8's check is that the model reads it; Q2 records the revisit and Q7
the one exception to R5. The `claude-code` row's declarations are read from `claude --help` of `2.1.296 (Claude
Code)`, the `verified_with` value: `--mcp-config <configs...>` takes several values, so `{bootstrap}` comes first and
the appended `--session-id` closes the list, and no command of that CLI reports a past session's model or token
counts, so `usage.from` is `none` (§2.6). The launch, MCP and session-id declarations were checked by hand on
2026-10-14 with `2.1.296` (`task-236`'s Execution Notes, runs `…/adhoc/1` and `…/adhoc/2`); `session.resume` is read
from `--help` only, since resume is read from v0.4 (§7). In run `…/adhoc/2` the launched agent's first action, with
nothing typed, read the session Resource the bootstrap names, and the answer was the element's context. §2.5's check:
with both same-named `wingfoil` servers enabled (the project's `.mcp.json` one approved), the adapter's
`--mcp-config` server was the one Claude Code started and used; the `.mcp.json` server was shadowed, never spawned. Claude Code updated itself during that session: the agent's
`claude --version` said `2.1.296`, the run record's `agent_version`, read after the run (§3.3 step 16), says
`2.1.299 (Claude Code)`; `verified_with` stays `2.1.296`, the version the check was made with. The `codex-cli` row stays its own task's. No manifest field, placeholder
or refusal of this spec changes. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-10-14, `task-237-ship-verify-hand-builtin-codex-cli-adapter`) — `mcp.via: config-arg`; the
`codex-cli` row of §2.8 is filled.** Codex CLI `0.145.0` has no option that takes an MCP configuration file and no
`--mcp-config`: it reads MCP servers from TOML configuration layers and from `-c <key=value>` overrides, one argument
each (`codex --help`). An override naming the running build would need a placeholder inside one argument, which §2.3
forbids (`dl-090` Q3 (a)). Approver ruling D-1 (a) (2026-10-14): a third `mcp.via` value, `config-arg`, passes the
rendered `mcp.template` verbatim as the one argument `{mcp_config}`, so every placeholder still fills whole
arguments; `mcp.template` is required with it, and `{mcp_config}` is legal and required only in `launch.*.args` under
it. The template's `{mcp_command}` and `{mcp_args}` render as JSON string content and a JSON array, which are valid
TOML for any value without U+007F or an unpaired surrogate (JSON leaves U+007F unescaped and TOML forbids it; an
unpaired `\uD8xx` escape is not a TOML scalar). Codex does not refuse a `-c` value it cannot parse as TOML: it uses
the raw text as a literal string.
The manifest `format` stays 1: no released build reads adapter manifests. The `codex-cli` row's declarations are
read from `codex --help` of `codex-cli 0.145.0`, the `verified_with` value; no option assigns a session id and no
command prints a past session's id, model or token counts, so all three are `not-reported` and resume is not
declared supported (rulings D-2, D-3). Checked by hand on 2026-10-14 with `codex-cli 0.145.0` (ChatGPT sign-in), run
`task-001-codex-smoke/adhoc/2` in a scratch project: with nothing typed, the model listed the resources and then read
exactly the session Resource the bootstrap names, which is never listed, and got the element's context (§2.8); the
server Codex started for `wingfoil` had the command and args of the adapter's `-c` override although the project's
`.codex/config.toml`, loaded because the directory was trusted before that run, names a same-named server on a build
without the session template; whether `-c` replaces or merges that table was not observed (§2.5); the record carried `agent_version` `codex-cli 0.145.0` and `not-reported`
for session, model and tokens. Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-11-01, `task-332-resolve-a-short-element-reference-prefix-and-number-or-a-unique-prefix-of-the-full-id-in-the-memory-verbs`) — §3.2 step 2, the error table and the Process note on P5.3.1 scenario 2.** `--element` takes a short
reference (`spec-008` §7): the Process note's "Element ids are full ids … resolves only if such an id exists" no longer
holds, an ambiguous reference is a `CONFLICT` row, and the run records the full id (approver design gate 2026-11-01,
D1 (b)). Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-07, `task-335-add-the-headless-work-run-the-launch-phase-key-headless-interactive-timeout-next-on-a-waiting-step`)
— §2.2, §2.8, §3.1, §3.2, §3.3, §3.5, §3.7, §4.2 and the `X_cli-cmds.md` citations.** The headless launch is split into
the v0.4 work run and the v1.0 verification run (`dl-181` Q1 (a), Q3 (c), Q4 (a)): §3.5 is rewritten around the two
runs, `launch.headless` is read from v0.4 (§2.2), each built-in gains a `launch.headless` block read from its CLI's
help at `verified_with` (§2.8), the work run's stdio, process group, signals and `--timeout` are §3.3 steps 14–15 and
18, and §4.2's `result` is `n/a` for a work run. Who chooses the kind is `dl-183` Q1–Q4 (a): `--headless` /
`--interactive` (§3.1) over the phase's `launch` (`spec-003` Layer 2) over `interactive`, with a warning on a
contradiction, as §3.2's new step 7; an adapter without the kind is §3.3 step 4's `NO_LAUNCH_KIND`. A step form
refuses a step that only waits (`dl-171` (c), §3.2 step 1, `STEP_AWAITING`). A dry run no longer refuses at step 12
(`bug-392`): it warns and prints its plan. The bare line citations of `docs/01_vision/X_cli-cmds.md` (Context, §3.1,
§3.2 step 3, Consequences), which its version 1.7 had moved, cite its section headings and rows instead (`bug-380`,
`dl-075`). Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-08, `task-355-fix-agent-execute-s-sighup-forwarding-run-log-line-endings-template-escaping-and-double-context-assembly`)
— §2.3, §2.7, §3.3 steps 8, 10, 11 and 15, and §3.7.** An interactive launch no longer forwards `SIGHUP`: the
terminal's hang-up reaches the agent in the foreground process group already, and a forwarded copy delivered it
twice (`bug-318`, observed again on `main` at `b20ddf0a5` before this change); `SIGTERM` stays forwarded. A headless
run's forwarded signals and its time bound reach the agent's whole process group on POSIX, and what is left of a
signalled agent's group is sent `SIGKILL` once the agent has exited, so no child of the agent outlives the run
(`bug-516`, absorbed by approver ruling of 2026-11-08). `mcp.template`'s rendering escapes U+007F and refuses an
unpaired surrogate at step 10, a new §3.7 row, so a rendered value is valid TOML and valid JSON (`bug-371`). The MCP
pre-flight reads only the session Resource, no longer the Prompt first, and
step 8 names the session context rather than the Prompt alone (`bug-376`). §2.7's fake records the signals it receives and can start a child of its own. No manifest field, placeholder, record key or exit code changes.
Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-08, `task-356-pin-codex-s-c-override-behaviour-record-codex-cli-session-ids-and-resolve-an-unscoped-step-key`)
— §2.2, §2.5, §2.6, §2.8, §3.1, §3.2, §3.3, §3.5 and §3.7.** (1) `bug-372`: §2.5 records that Codex's `-c`
override merges with a same-named table, a nested `env = {}` included (`codex-cli 0.145.0`, the approver's by-hand
observations of 2026-10-15 and 2026-11-09),
which the approver's headless run of 2026-11-08 (`task-335`, the override honoured, the session Resource read)
does not contradict; §2.2 gains the optional `mcp.conflict_args`, and §3.3 step 4 refuses a launch while the
agent's own configuration declares a server named `wingfoil` (§3.7 `MCP_SERVER_DECLARED`); the manifest `format`
stays 1, an additive optional field (`dl-149`). (2) `bug-375`: `session.id: output` is read from a work run's stdout
from v0.4 (§2.6, §3.5), `launch.headless.output` gains `jsonl`, and `codex-cli` records the session id of a headless
run from `codex exec --json`, the `thread_id` of its first event (§2.8, observed by hand on 2026-11-09); an interactive `codex-cli` run still records `not-reported`, and resume stays
unsupported until §7's resume ships. (3) `bug-468`: `--step` without its scope resolves per `spec-017` §4.9 (§3.1,
§3.2 step 1, §3.7). Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-11-09, `task-356-pin-codex-s-c-override-behaviour-record-codex-cli-session-ids-and-resolve-an-unscoped-step-key`,
review) — §2.8.** The paragraph that introduces the built-ins' headless launches said every built-in declares
`output: none`; it now says that `codex-cli`'s declares `output: jsonl`, read for its session id (as its row already
says), while `claude-code`'s stays `none`. Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend`.

**Revision (2026-11-11, `task-339-declare-an-adapter-s-launch-permissions-per-role-and-print-the-selected-fragment-in-dry-run`)
— §2.1, §2.2, §2.8 and §3.3.** `dl-223` (b) (`ready`) refines `dl-181` Q2 (a) from per adapter to per role: §2.2
gains `launch.interactive.permissions` and `launch.headless.permissions`, an argv fragment or a map from a role name to
a fragment with a `default` entry, holding no placeholder; §2.1 says what a map's role keys are; §3.3 step 14 appends
the fragment of the run's role between `launch.<kind>.args` and `session.assign_args`, and the dry-run plan gains
`launch: {kind, permissions}`; §2.8 gives each built-in's headless launch a role map, read from its CLI's help, and
replaces the sentence that left the posture to `dl-223`. The manifest `format` stays 1, an additive optional field
(`dl-149`); a 0.3.x build refuses a manifest that declares it (an unknown key). No placeholder, record key or exit code
changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-12, `task-339-declare-an-adapter-s-launch-permissions-per-role-and-print-the-selected-fragment-in-dry-run`)
— §2.8.** The `claude-code` row of the headless table names `verified_with` `2.1.322 (Claude Code)`: the CLI updated
itself from `2.1.310` between the help read and the by-hand pass of the role map, which ran on `2.1.322` and passed
(`task-339`'s Execution Notes, "by-hand pass H2"; approver ruling 2026-11-12). The flags stay those read from the help
of `2.1.310`. The `claude-code` map's `developer`, `qa` and `architect` entries gain `"Bash(wingfoil *)"`, and the
posture paragraph says the `wingfoil` verbs run through the project's own copy of wingfoil, bare, through `npx` or
through an npm script, the copy the project itself installs (the task's review, approver ruling 2026-11-12). The interactive table's
`claude-code` `verified_with` cell reads as the history of `task-236`'s pass on `2.1.296`: the manifest has one
`verified_with`, the headless table's. Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend`.

**Revision (2026-11-12, `task-350-add-the-global-project-dir-option-naming-the-project-root-documenting-why-it-is-not-inferred`)
— §2.5: the registered server names its root.** `{mcp_args}` gains `--project <the project root>` before `mcp`
(`spec-008` §2, `dl-198` (a)), so the server the agent CLI starts serves the root `agent execute` resolved, whatever
its working directory; the step 11 pre-flight uses the same arguments. The bootstrap (§2.4) and the run record (§4.2)
are unchanged. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend` at `task-350`'s design gate.

**Revision (2026-11-13, `task-338-name-the-launching-build-in-the-bootstrap-set-wingfoil-agent-at-spawn-and-salt-the-session-id-per-clone`)
— § 2.4 bootstrap, § 2.6 session id.** §2.4: the bootstrap gains `{cli_line}`, which names `wingfoil` as the agent's
CLI and the launching build's signature `wingfoil --version` prints, with `"$WINGFOIL_CLI"` as the invocation that
does not depend on `PATH`; the bootstrap becomes a function of that signature too (`dl-180` invocation (c),
`bug-369`). The agent is spawned with a `wingfoil` shim of the launching build first on `PATH`, written in the run's
temporary directory, `WINGFOIL_CLI` naming it, and `WINGFOIL_AGENT` naming the selected entry (`spec-018` §1.1); the
post-run lookups, the pre-flight and the conflict probe keep WingFoil's environment. `{attribution_line}` takes
`spec-018` Consequences' text: the verbs write the trailers, the agent passes `--ai-model`, writes the trailers itself
only on a plain `git commit`, and never runs an approve, reject or amend (`bug-370`). §2.6: the `assign` session id
hashes a per-clone random salt kept in the common git directory with the run id, never the repository root, the salt
created once, atomically and owner-only, and refused when malformed (`dl-168` Q1 (b)); records committed before keep
their ids as history; the record's `model` says whether WingFoil read a model, so `not-reported` marks the agent's
`AI-Model:` trailers as its own claim (`bug-370`). The cross-references this needs: §3.3 step 14's environment
sentence names §2.4's changes, §3.6 lists the salt, and the Consequences' determinism bullets follow. Edited in place
without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-338`'s design gate.

**Revision (2026-11-13, `task-340`)
— §3.1, §3.2 steps 4 and 7, §3.3 step 3, §3.5, §3.7: the human-only refusal, per `dl-202` item 1.** The `approver` rule
becomes a case of a rule on every human-only role (`spec-002` § "Role binding", the same revision): §3.7's
`APPROVER_ROLE` row is `HUMAN_ONLY_ROLE`, message `role '<r>' is never executed by an agent`, which for `approver` is
the message it had; it stays at §3.2 step 4, before the agent selection, so before any probe or file. §3.1's `--role`
row, §3.3 step 3 and §3.5's work run name it. No other row, no exit code and no step order changes. Edited in place
without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-340`'s design gate.

**Revision (2026-11-13, `task-353-let-agent-execute-launch-in-a-task-worktree-and-report-an-agent-stopped-at-its-cli-s-folder-trust-prompt`)
— §2.2, §2.8, §3.1, §3.2, §3.3, §3.5, §3.7, §4.2 and §5.** (1) `bug-499`: §3.1 says where the agent runs — the
project root, which the global `--project` names, a linked worktree included — and §3.3 step 14 says it; no option
sets the working directory apart from the root (the design's decision D1). (2) `bug-500`: §2.2 gains the optional
`launch.interactive.trust` and `launch.headless.trust` (`implied`, `prompt` or an argv fragment appended after the
permission fragment), §2.8 gives each built-in's values, and §3.3 step 16 records a start-up hint — the record's
`notes` (§4.2) and one `warning:` line — when a run under `trust: prompt` ends unsuccessfully with no commit since
`state_ref`; §3.5 and §3.7 say so. The manifest `format` stays 1, an additive optional field (`dl-149`); a build that
does not know the key refuses a manifest that declares it. (3) `bug-418`: §3.2 step 2 falls back to the instance's
own `plan` element, so `NO_STEP_ELEMENT` is a defence only (§3.7), and §5's waiting `element` follows step 2. No
placeholder, record key or exit code changes. Edited in place without a supersede or a state change (`dl-047`),
pending the approver's `memory amend` at `task-353`'s design gate.

**Revision (2026-11-16, `task-336-forward-a-launched-agent-s-output-to-the-caller-with-an-optional-log-copy-and-keep-the-active-run-registry`)
— § 3.1 grammar, § 3.2 resolution, § 3.3 pipeline, § 3.4, § 3.5 headless, § 3.6, § 3.7 refusals, § 5, § 5.1, § 7, § 8
and the Consequences' known limits.** (1) `dl-182` Q1–Q5 (a): a headless run's stdout and stderr are both forwarded
to `agent execute`'s stderr line by line, as written under `--format console` and one `{ "output", "stream" }`
document per line under `json` / `yaml`, stdout staying the `{ "run": <record> }` payload (§3.3 steps 14 and 16,
§3.5); `--log <path>` appends a copy in the console form, the file created owner-only, with a `warning:` line when
it is inside the root and not git-ignored (§3.1, §3.3 step 13, §3.6); WingFoil keeps no log of its own and nothing of
the output reaches the record or the repository, which §3.5 states together with the secrets the output may hold;
an interactive launch keeps its terminal and refuses `--log` with exit `2`, at parse time with `--interactive` and at
§3.2 step 7 otherwise (`LOG_INTERACTIVE`, §3.4, §3.7). (2) `dl-181` with `dl-135` Q1 (a): the active registry of
§7 ships — its entry's content, its exclusive creation at the new start of §3.3 step 13 with `agent execute`'s pid
rewritten to the agent's at step 14, its removal after step 17, liveness, pruning (malformed files included) and its
order; a live entry for the run id refuses the launch (`RUN_ACTIVE`), an unwritable log too (`LOG_UNWRITABLE`);
`agent list --active` lists the entries, from the working tree's `.wingfoil/run/` and outside §5.1's `HEAD`
exception, and `waiting` leaves out a step with a live entry (§5, §5.1); §8 says why neither row's `mutates`
changes. §3.3's opening sentence and §3.6 name the two new writes. §7's MCP bullet, the `agent.execute` Tool sentence
included, and §8's MCP cells are unchanged: they are the MCP surface's (P5.2.3), not this task's. No placeholder,
no key of §4.2 and no rule of §4.3 changes. Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend` at `task-336`'s design gate.

**Revision (2026-11-16, `task-336-forward-a-launched-agent-s-output-to-the-caller-with-an-optional-log-copy-and-keep-the-active-run-registry`,
review) — § 3.1 grammar, § 3.3 steps 14 and 17, § 3.7, § 5's exit codes and § 7's registry entry.** The independent
review found four gaps in the registry rules as amended at the design gate. (1) After the agent exited, its entry still
named the agent's dead pid while `agent execute` read the output, ran the lookups and committed the record, so a reader
pruned it, a second launch could take the same run id, and the first launch's removal then deleted the second's
entry: the `pid` now returns to `agent execute`'s own at the agent's exit (§3.3 step 14, §7), and a launch rewrites or
removes the file only while it holds its own entry, by `id`, `started_ms` and `pid` (§3.3 step 17, §7, with the
residual check-then-remove window stated as a known limit). (2) An entry's `id` must be three segments naming the
file's path, and `started_ms` stays within an ECMAScript date's range; the malformed cases are listed (§7). (3) A
`--log` path under `.wingfoil/run/` is refused at parse time, exit `2` (§3.1, §3.7's parse row): such a file would be
git-ignored and then pruned as no entry. (4) A removal that fails while reading is one `warning:` line, never a failed
read (§5, §7). No key of §4.2, no rule of §4.3 and no other exit code changes. Edited in place without a supersede or a
state change (`dl-047`), pending the approver's `memory amend` at `task-336`'s review fix round.

**Revision (2026-11-17, `task-336-forward-a-launched-agent-s-output-to-the-caller-with-an-optional-log-copy-and-keep-the-active-run-registry`,
second review fix round) — § 3.1 grammar and § 7's pruning lines.** The re-review found two gaps. (1) A file that is
no entry and cannot be removed printed the not-an-entry line, which says `removed`, and then the could-not-remove
line: §7 now gives such a file one line, `.wingfoil/run/<path>: not an active run entry: could not remove: <cause>`,
and keeps `.wingfoil/run/<path>: could not remove: <cause>` for a dead entry. (2) §3.1's refusal of a `--log` under
`.wingfoil/run/` compared it with the registry under the root as given only, so a `--project` given through a symbolic
link let a log under the real registry through: the registry directory is now also taken under the root's real path.
No exit code, key or other message changes. Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend` at `task-336`'s second review fix round.

**Revision (2026-11-16, `task-337-record-token-counts-result-n-a-and-the-agent-version-before-and-after-in-a-claude-code-run-record`)
— §2.2, §2.3, §2.6, §2.7, §2.8, §4.2 and §4.5.** (1) `dl-180` version (b), `bug-366`: `version_args` runs before the
launch and again after the agent exits (§2.6); `agent_version` (§4.2 field 9) is the version read before, the one that
ran, and the new field 19 `agent_version_after` the one read after; when both are reported and differ, the two values
are the record's flag and a `warning:` line says so. A failed read on either side is `not-reported` and a warning, as
before. (2) `dl-188` part 1 (c): `usage.from` takes a new source, `transcript` — the agent's session transcript, a JSON
Lines file at `usage.transcript.path`, its messages chosen by `usage.transcript.select` and counted once per
`usage.transcript.message_id`, each count summed over them — and a list of sources tried in order (§2.2, §2.6); the
`output` source is defined for a headless run under `launch.headless.output: json`. §2.3 gains `{home}` and
`{launch_dir_slug}`, legal only in that path, whose placeholders fill whole path segments. §2.8: `claude-code` reads
`[transcript, output]`, its headless launch adding `--output-format json` and declaring `output: json`; `codex-cli`
keeps `none`. §2.7: the fake can write a transcript and change its version during a launch. (3) The record format
(§4.2, §4.5): fields are appended, never inserted; the 18-key form every build up to 0.3.x wrote stays readable, its
`agent_version_after` read as `not-reported`, and an older reader refuses a 19-key line as it refuses any unknown key.
The `result` row is unchanged: a work run's `result` is already `n/a` (`dl-181` Q1 (a), `task-335`). §3 is not edited:
§3.3 step 16's `agent_version` reference stands, read with §2.6. The manifest `format` stays 1, an additive optional
field (`dl-149`). Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory
amend` at `task-337`'s design gate.

**Revision (2026-11-19, `task-364-give-coreoperation-parameter-metadata-so-the-registrar-derives-resource-templates-and-tool-input-schemas-dl-040`)
— §7 and §8.** `dl-040` option 1 and `task-364`'s design gate (D7, D8) settle the two open points of the `agent` Resources:
§7's MCP bullet now states the `wingfoil://agent/…` form the registrar derives, and that a run id travels as one
percent-encoded segment the registrar decodes, instead of leaving the choice to the v0.4 task; §8's `agentList` and
`agentShow` MCP cells lose their "URI per `dl-040`" and "encoding per §7" placeholders and read as the amended `spec-006`
§3 does. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-26, `task-368-register-the-dna-directive-workflow-and-agent-tools-and-hold-req-sys-05-s-bijection-the-mcp-packaging-note-w1-r14`)
— the `agent.execute` Tool launches a headless work run only.** `dl-181` (`ready`) unlocks the Tool for work runs and
keeps refusing verification runs: §7's MCP bullet no longer refuses every call until v1.0; it states how a Tool call
is told apart from a CLI run (the MCP Tools channel marker, `spec-018` §1.2), the refusal of a run that resolves
`interactive`, that no Tool argument selects a verification run, and where a run's result, notices and output go.
§3.2 step 7 places the refusal first among that step's checks, §3.7 gains its row, `MCP_INTERACTIVE`, before
`LOG_INTERACTIVE`, and §8's `agentExecute` MCP cell follows. The CLI's launch-kind resolution, its options and its
other refusals do not change. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-11-28, `task-371-print-listings-one-line-per-record-by-default-with-full-and-add-directive-show-dl-215`)
— §5's JSON / YAML item: the compact default.** `dl-215` (A) (`ready`) makes `agent list` print one compact record
per item by default in every format, with `--full` for the whole record (`spec-008` §12): a past record, a waiting step
and an active entry carry the fields their console line prints, and the shape this item states is the `--full`
payload. The console text, the sections, their order, the exit codes and the warnings are unchanged. Edited in place
without a supersede or a state change (`dl-047`), pending the approver's `memory amend` at `task-371`'s design gate.

**Revision (2026-11-30, `task-369-serve-the-element-less-role-resource-wingfoil-session-role-dl-192`)
— the adapter's read limit and the paged session Resource.** `bug-374` asks that the context have a size an agent
can read whole, or be paged with a way to read the rest, and that `agent execute` warn when the context exceeds what
the adapter declares its agent can take. `spec-004` §2.1, amended the same day, pages a session Resource longer than
32,768 bytes; §2.2 gains the optional field `mcp.max_read_bytes`, the largest MCP read the agent hands its model whole;
§2.4 says that the bootstrap's instruction is unchanged, since each page names the next; §3.3 step 8 gains the warning
printed when a page of the context is larger than the declared limit. The manifest format stays 1 (an optional field,
as `launch.*.trust` in `task-353` and `mcp.conflict_args` in `task-356`); no built-in adapter declares the field, since
neither limit was checked by hand at its `verified_with`. Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend` at `task-369`'s design gate.

**Revision (2026-12-18, `task-389-escape-control-characters-in-the-three-console-renderers-outside-the-generic-one-and-render-a-block-list-item-that-starts-with-a-line-break`) —
§6: `agent show`'s console values print with their control characters escaped
(`bug-569`).** Each `key: value` line's value, `commit` included, escapes `spec-008` §2 rule 2's set, a line break
included, so a run's text cannot color the terminal or forge a line. JSON and YAML are unchanged. Edited in place
without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-389`'s design gate.

**Revision (2026-12-19, `task-392-check-the-session-page-size-against-each-built-in-adapter-s-declared-read-limit-dl-247-ruled-at-its-design-gate`) —
§2.8: each built-in declares `mcp.max_read_bytes`, measured by hand (`bug-573`).** `claude-code` 49,152 bytes and
`codex-cli` 32,768 bytes, the largest size of one MCP read that reached the model whole in the approver's pass of
2026-12-19, at `2.1.353 (Claude Code)` and `codex-cli 0.171.0`. `verified_with` moves to those versions: the
`verified_with` cells of the `codex-cli` row of the first table and of both rows of the headless table; the `claude-code`
row of the first table already points at the headless table's. Both figures are at least a session page, so no
read-limit warning is expected. Edited in place without a supersede or a state change (`dl-047`), by the approver's
`memory amend` at `task-392`'s design gate.

**Revision (2026-12-19, `task-392-check-the-session-page-size-against-each-built-in-adapter-s-declared-read-limit-dl-247-ruled-at-its-design-gate`, its review) —
§2.8: each dated by-hand check names the version it ran on.** The move of `verified_with` to `2.1.353 (Claude Code)` and
`codex-cli 0.171.0` made false the sentences that said an earlier check ran at the version `verified_with` names: the
headless launch and the role map now name the help of the table's Read from column, the role map's pass names
`2.1.322 (Claude Code)` and `codex-cli 0.145.0`, the folder trust keeps the versions its pass already names, and the
`claude-code` usage re-check names `2.1.322 (Claude Code)`. The read limits keep the versions of `task-392`'s pass, and
the field table's `trust` and `mcp.max_read_bytes` rows no longer tie the reading to `verified_with`.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` after `task-392`'s
review.

**Revision (2026-12-20, `task-399-keep-storage-inside-its-bounds-confinement-below-git-and-built-in-dirs-the-snapshot-without-the-run-registry-a-deterministic-batched-cat-file-failure`)
— the in-root locations off-limits to Memory documents and the run log (`bug-279`).**
Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-12-30, `task-418`) —
§3.2 and §3.7: a step whose role, selected by a field, is unresolved is refused without `--role` (`dl-229`).** Edited in place without a supersede or a
state change (`dl-047`), by the approver's `memory amend` at `task-418`'s design gate.

**Revision (2027-01-01, `task-425`) —
§2.2, §2.6 and §2.8: the `output` usage source reads a `jsonl` stream, and `claude-code` launches headless with the event
stream (`dl-253` (b)).** The counts are summed over the stream's events. Every manifest valid before stays valid, so the
`format` does not change. Edited in place without a supersede or a state change (`dl-047`), by the approver's
`memory amend` at `task-425`'s design gate.

**Revision (2027-01-02, `task-403`, `task-408`) — §2.4: `{attribution_line}` names `memory decide` (`dl-219`) and says
that the body of an element awaiting the approver is not edited (`dl-184`).** The bootstrap's text changes, and nothing else of it. Edited in
place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at the tasks' design gates.
