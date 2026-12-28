---
id: spec-004-mcp-surface-contract
type: tech-spec
title: "MCP server surface contract (Resources, Prompts, Tools)"
status: approved
scope: "src/mcp"
supersedes: ""
tmpl_version: 260703
---

## Context

WingFoil's Interaction Layer (P5) is dual: a CLI for humans and an **MCP server** for agents (P5.2).
Nothing under `src/mcp` exists yet — this spec is the forward-looking contract that the future
implementation must satisfy, so agent-facing behaviour is defined once rather than re-derived ad hoc
per feature (P5.2.1/P5.2.2/P5.2.3) when `src/mcp` is finally built.

Without a single shared surface definition, two risks emerge: (1) the read channel (Resources) could
drift into accepting writes, silently violating the least-privilege boundary that REQ-INT-01 and
REQ-SEC-05 require between reading project state and mutating it; (2) the MCP Tools surface could
diverge from the CLI's state-mutating command set, breaking the CLI/MCP parity mandated by REQ-SYS-05
(every CLI state-mutating operation reachable via MCP and vice versa). This spec fixes the URI scheme,
the refusal contract for Resources, the Prompt embedding contract, and the Tool-to-CLI-verb mapping so
that whichever agent implements `src/mcp` produces a server compatible with this contract, not a
divergent reinterpretation.

## Specification

### 1. Transport & channels

The MCP server exposes exactly three channel types, matching the MCP protocol's own primitives —
**Resources**, **Prompts**, **Tools** — plus no additional custom channel. Read access and mutation
access are strictly partitioned by channel: Resources and Prompts are read-only; only Tools mutate
state (REQ-SEC-05).

```
MCP server surface
├── Resources   (read-only)   — wingfoil://dna, wingfoil://memory/*, wingfoil://workflows, wingfoil://workflows/-/*, wingfoil://session/*, wingfoil://capabilities
├── Prompts     (read-only)   — one per role, e.g. "developer-session", "reviewer-session"
└── Tools       (mutating)    — memory.*, dna.*, directive.*, workflow.* and agent.* actions, 1:1 with CLI state-mutating verbs
```

A JSON-RPC error the server sends carries the reason alone in `error.message` and its code in `error.code`: the
`MCP error <code>: ` prefix the SDK's `McpError` builds into its message (an unknown Resource URI, an unknown Prompt
name) is removed before the response is sent (`bug-034`), so a client that renders the code renders it once.

### 2. Resources (REQ-INT-01, REQ-SEC-05)

#### 2.1 URI scheme

```
wingfoil://dna
wingfoil://dna/{section}                      # a dna show path: wingfoil://dna/team, wingfoil://dna/project.name
wingfoil://memory/{type}                      # list of elements of that type
wingfoil://memory/{type}/{id}                 # a single Memory document (content + frontmatter)
wingfoil://workflows
wingfoil://workflows/{name}                   # a single workflow definition (main or sub)
wingfoil://workflows/-/next                   # the active workflow instance's next step (spec-017 §9)
wingfoil://workflows/-/status                 # every open workflow instance (spec-017 §9)
wingfoil://session/{role}                     # a role's directives, with no element, listed once per role (§3.2), from v0.4
wingfoil://session/{role}/{page}              # page {page} of it, when it is paged (below), from v0.4
wingfoil://session/{role}/{element}/{state}   # a role's execution context on an element at a commit (§3.2)
wingfoil://session/{role}/{element}/{state}/{page}   # page {page} of it, when it is paged (below), from v0.4
wingfoil://capabilities                       # the build's capabilities document (spec-019 §6), from v0.4
```

- `{section}` is any path `wingfoil dna show` reads (`spec-008` §9): a top-level key (`team`, `paths`) or a dotted
  path below one, with `spec-008` §9's quoted segments, percent-encoded as one URI segment and decoded before it is
  read (`"` is `%22`, `/` is `%2F`): `wingfoil://dna/stacks.technologies.%22Node.js%22.version` serves what
  `dna show 'stacks.technologies."Node.js".version'` prints. A key the schema does not declare is served as the document
  holds it (`spec-009` §2). A path that reaches nothing, or does not parse, is "resource
  not found" (§2.2), `resource not found: dna/<path>` with the decoded path, and the CLI's refusal message as its
  `error.data.details` (§4.3 item 4); a variable that is not valid percent-encoding is refused as
  `invalid argument: section must be percent-encoded`.
- `{type}` is any type key declared in `memory.yaml` `types:` (`release-line, release, task, adr,
  decision-log, tech-spec, bug, plan, service, change-proposal, retrospective`).
- `{id}` is the element's `id` frontmatter value (e.g. `task-042-foo`), not its filesystem path —
  the server resolves `id → path` via each type's `path` pattern in `memory.yaml`.
- Listing a collection (`wingfoil://memory/{type}` with no `{id}`) returns each element's frontmatter
  only (id, title, status, tags) — not full body content — to keep listing calls cheap; fetching
  `wingfoil://memory/{type}/{id}` returns full content + metadata.
- Archived elements (`status` `deprecated` or `superseded`, REQ-STATE-06, `dl-028`) are left out of a
  collection listing; `wingfoil://memory/{type}/{id}` still returns one, because addressing an element
  by id is explicit retrieval. The scan primitives exclude archived elements by default and the
  single-document Resource opts in (`dl-038` option 1, `task-171`).
- `wingfoil://workflows/-/next` and `wingfoil://workflows/-/status` (v0.3, `spec-017` §9, ruling R12)
  return, as their `text` (`mimeType: application/json`), the payload that `wingfoil workflow next` and
  `wingfoil workflow status` print with `--format json` and no operand — `NextResult` for the active
  instance and `StatusResult` (`spec-017` §8) — read at `HEAD` (`spec-017` §1.1, ruling R15), without the
  CLI's final newline; a refusal is a failed read with the CLI's message and details (§4.3 item 4). They
  cannot collide with `wingfoil://workflows/{name}`: their second segment is `-`, which no workflow name can
  be (`spec-003` names start with a letter), and they have a third segment, which the single-segment
  `{name}` template never matches. A workflow named `next` or `status` stays `wingfoil://workflows/next` /
  `wingfoil://workflows/status`.
- `wingfoil://session/{role}/{element}/{state}` (v0.3, `task-236`; approver ruling (a) of 2026-10-13) returns,
  as its one `contents` entry (`mimeType: text/markdown`), the text the `{role}-session` Prompt returns with
  `element` and `state` (§3.2), byte for byte, with the same `warnings`. `{element}` is the Prompt's `element`
  argument, `<type>:<id>` (`spec-008` §7), in one segment; each variable is percent-decoded before it is checked.
  It exists because an agent client may let its model read Resources but not get Prompts (`spec-016` §2.4). Its
  `state` is any commit, so it is a template that `resources/list` never lists: a client reads it by the full URI,
  which `agent execute`'s bootstrap gives. Its refusals are §3.4's, with `role` checked first against the same
  start-time set.
- `wingfoil://session/{role}` (v0.4, `dl-192` (a), `task-369`) returns, as its one `contents` entry
  (`mimeType: text/markdown`), the text the `{role}-session` Prompt returns without arguments (§3.2), byte for byte:
  the role header and one block per directive the role is bound to, resolved per request, as the Prompt's are. Its
  `warnings` are the role's directive-resolution warnings, in `spec-012` §5.1 order (a role with no assignment, a bound
  id with no file, an id two files define), which the argument-less Prompt does not carry; a read with none carries no
  `warnings` field. It exists because an agent started by itself, with no element, has no other MCP path to its role's
  directives that its model can read: a client may offer Prompts only as commands its user types (`dl-192`). Unlike the
  execution context, it is **listed**: `resources/list` names one URI per role of the set §3.1 fixes at server start,
  in that order, each named `{role}-session`, and `resources/templates/list` declares the template. A role outside
  that set is refused as §3.4's last row states; a read carrying a write intent is refused first (§2.3).
- **Pages** (v0.4, `bug-374`, `task-369`). A session Resource — the execution context or the role's directives — whose
  text exceeds 32,768 bytes (UTF-8) is served in pages, so that no one read is larger than that: a reader whose agent
  takes one MCP read whole up to that size reads every page whole. The text is cut at the last LF that keeps the page
  within the size, or, when one line alone is longer, at the last code-point boundary; each piece is followed by one
  LF and one marker line, with no final LF, and the page, its marker line included, is at most 32,768 bytes. A page
  can therefore be short: when the next line does not fit in what is left of it, that line starts on the next page,
  even when it is itself longer than a page (`dl-247` (c)). The marker line of every page but the last is
  `<!-- wingfoil: page <k> of <n>; the context continues: read the MCP resource "<URI of page k+1>" -->`, and that of
  the last `<!-- wingfoil: page <n> of <n>; the end of the context -->`. The URI of page k+1 is written as the
  bootstrap writes a session URI (`spec-016` §2.4), nothing percent-encoded: the role, then, for an execution
  context, `<type>:<id>` and the sha the read resolved `{state}` to, so every page of one context is read at the same
  commit whatever name the first read gave. Removing from each page its last line and the LF before it, and joining
  the pages in order, gives the text back byte for byte. The URI without `{page}` serves
  page 1, and `/1` serves the same page; a text of at most 32,768 bytes is one page, served with no marker line,
  exactly as before. `{page}` is a positive decimal integer with no leading zero, checked after `role` and before
  `element`; a page past the last is refused (§3.4). Every page carries the same `warnings`. The pages of an
  execution context are a pure function of `(role, element, state)`, read at one sha; those of the role's directives
  are read per request, so a directive changed between two reads can move them, and a reader that sees `<n>` change
  starts again from page 1. The Prompts are never paged: a Prompt result is not a tool output. How many bytes one read
  of an agent takes is the adapter's to declare (`spec-016` §2.2 `mcp.max_read_bytes`); `agent execute` warns when a
  page is larger (`spec-016` §3.3 step 8).
- `wingfoil://capabilities` (v0.4, `spec-019` §6, P5.1.5) returns, as its one `contents` entry
  (`mimeType: application/json`), the document `wingfoil capabilities --format json` prints from the same build,
  without the final newline, with no `warnings` field. It is the URI the registrar derives for the self-named read
  operation `capabilities`, hand-registered on the production server under the name `capabilities.read`. It reads
  no project: the handler never resolves the project root, and the document depends on the build alone (the
  server itself still starts only in a project, `spec-014` §1). A read carrying a write intent is refused as every
  Resource is (§2.3). It is WingFoil's document, unrelated to the `capabilities` an MCP `initialize` exchanges,
  which are the server's protocol facts.
- A Resource derived from a core operation by `registerCoreModules` (`spec-006` §3, `dl-040` option 1) has the URI
  `wingfoil://{module}/{verb}` (`wingfoil://{module}` for a flat operation), followed by `/{<positional>}` when the
  operation declares a required positional: then it is a template, which `resources/list` does not list and
  `resources/templates/list` does (`wingfoil://memory/history/{id}`). Each variable is one segment, percent-decoded
  before the call, and reaches the operation as its positional, exactly as the CLI operand does; a variable that is
  not valid percent-encoding is refused as `invalid argument: <name> must be percent-encoded`. These URIs are not in
  the block above: the production server serves the hand-registered Resources of this section, and which derived
  ones it serves is decided with the task that serves them.

#### 2.2 Read contract

A `resources/read` request against any resolvable URI returns:

```json
{
  "uri": "wingfoil://memory/task/task-042-foo",
  "mimeType": "text/markdown",
  "text": "<full file content, frontmatter + body>",
  "metadata": {
    "id": "task-042-foo",
    "type": "task",
    "status": "in-progress",
    "title": "..."
  }
}
```

An unresolvable URI (unknown type, unknown id, malformed scheme) returns a standard MCP "resource not
found" error — this is a read-path error, distinct from the write-refusal below.

A Memory read reports the files it could not read — a document whose frontmatter does not parse, a
symbolic link, a document written in a newer `format:` — as the CLI does: one `W_MEMORY_UNREADABLE`
line per file (`spec-017` §1.4), in path order, in a top-level `warnings` array beside `contents`
(`["W_MEMORY_UNREADABLE (<file>): <message>", …]`, `<message>` the one `spec-017` §1.4 gives for the cause). A collection read
(`wingfoil://memory/{type}`) scans every document and reports every such file that type can hold: a
document whose frontmatter does not parse, and a link, when the type's `path` pattern can produce its
path (`spec-017` §1.4's token rule: a token in the file name is one name, a token in a directory one or
more directories), and a document in a newer `format:` when its own `type:` is the type read, as for
membership in the listing. A path several types' patterns can produce is reported to each of them (this
repository's `task`, `docs/04_memory/{release}/{id}.md`, produces every path under `docs/04_memory/`).
A single-document read (`wingfoil://memory/{type}/{id}`) is a lookup that stops at its match, so it
reports only the files that type can hold — by path, or by `type:` for a newer-format document, as
above — that it passed, in path order, before reaching the document; a file after the match is not
read and not reported. A read that left nothing out carries no `warnings` field. A single-document
read that finds nothing has passed every file, and still answers "resource not found", with those
lines as `error.data.details` (`[{"detail": "<line>"}, …]`, §4.3 item 4), since the document may be
one of them. Every Resource derived from a core operation carries that operation's warnings the same
way.

#### 2.3 Write refusal (fit criterion, verbatim)

The Resources channel implements **no** `resources/write` capability. Per REQ-INT-01 / REQ-SEC-05, any
client attempt to write through the Resources channel — whatever transport-level shape that attempt
takes (an unsupported `resources/write` call, or a `resources/read` request carrying a write
intent/payload) — MUST be refused with the exact message:

```
resources are read-only
```

The refusal persists nothing: the underlying Memory/DNA/Workflow files are byte-for-byte unchanged
after a refused attempt (asserted by the channel-enumeration test in REQ-SEC-05's fit criterion — the
only agent write path that successfully mutates state is a Tool call).

### 3. Prompts (REQ-INT-02)

#### 3.1 Naming & enumeration

One Prompt is registered per role declared in `dna.yaml` `team.roles` / the DNA role set (`developer,
reviewer, qa, architect, product-owner, tech-lead, facilitator, approver`), named `{role}-session`,
e.g. `developer-session`, `reviewer-session`. `prompts/list` returns this fixed set derived from DNA at
server start — it is not hand-maintained. `wingfoil mcp` reads the set once, in its pre-flight
(`spec-014` §1), and it holds for the server's life: a role added to `dna.yaml` while the server runs
is served after a restart. The Prompts capability is therefore declared without `listChanged`.

Every `{role}-session` Prompt declares two **optional** arguments, in this order (`spec-016` §2.4,
approver ruling R18, `adr-012` point 3):

| Argument | Value |
|---|---|
| `element` | the Memory element the context is built for, as a `spec-008` §7 element-ref `<type>:<id>` |
| `state` | the commit the context is read at: a sha, as `agent execute` passes it, or any name of one commit, resolved once (`spec-012` §2 `stateRef`) |

They are given together or not at all (§3.4). An argument whose value is the empty string counts as
absent: both empty is the argument-less Prompt, and one empty beside one set is the "one without the
other" refusal. (A client that submits every declared argument sends `""` for one left blank.)

#### 3.2 Embedding contract

Invoking `prompts/get` for `{role}-session` returns a prompt whose message content embeds **100% of
that role's currently assigned directives** (per `roles.yaml`, resolved at session-start time — not
cached from server boot), each as a distinct, clearly delimited block:

```
prompts/get("developer-session") →
  messages: [
    {
      role: "user",
      content:
        "# Role: developer\n\n"
      + "## Directive: code-quality\n<full directive body>\n\n"
      + "## Directive: determinism\n<full directive body>\n\n"
      + "## Directive: doc-versioning\n<full directive body>\n\n"   # global, all roles
      + "## Directive: documentation\n<full directive body>\n\n"    # global, all roles
      + "## Directive: security-secrets\n<full directive body>\n\n" # global, all roles
      + "## Directive: testing\n<full directive body>"
    }
  ]
```

Directive resolution set for a role R: `roles.yaml[R].directives` ∪ the `global (all roles)` binding
defined in `roles.yaml` (this project's own dogfooded config, generalized per-project). The set is
deduplicated by id, and its blocks are emitted in id-ascending order (`spec-012` §5, REQ-SYS-07), the
order of the one resolver the context builder also uses — not grouped as "own, then global". The
message `role` is `"user"`: MCP's `PromptMessage.role` admits only `"user"` and `"assistant"`.

Each block carries the directive's full body with its headings **demoted two levels**: every line
of the body that opens with an ATX heading (`#` … `######`, after at most three spaces) gains two `#`,
capped at H6, so a directive's own `# Title` becomes `### Title` under its `## Directive:` block and
the prompt's outline matches its nesting. A line inside a fenced code block is code and is left as
written, and so is a heading inside a list item or a blockquote; nothing else in the body changes.

A directive assigned to R after server start but before the next `prompts/get("{R}-session")` call
MUST appear in that next call's output — a Prompt's content is resolved per-request, not baked in at
server boot (fit criterion: "a newly assigned directive appears on the next session start"). Only
the role set of §3.1 is fixed at start.

**With `element` and `state`** the Prompt carries the execution context instead: one `user` message
whose text is the `spec-012` §7 payload for `(role, element, state)`, byte for byte as the context
builder (`assembleExecutionContext`) returns it — never re-serialized by the server. `state` is
resolved to one sha before anything is read, and every read is at that sha (`spec-012` §2), not
per request against the working tree: a later commit, or an uncommitted edit of the element, does not
change the answer. The payload's own header records the sha.

The context's diagnostics are never part of the payload (`spec-012` §5.1, `dl-050`). They ride beside
`messages` in a top-level `warnings` array, as a Resource read's do (§2.2), in this order: the role's
directive-resolution warnings (`spec-012` §5.1 order), then the builder's notes (`spec-012` §3 stage
order: no module matched, no relevant Memory), then the `W_MEMORY_UNREADABLE` lines of the files the
Memory scan left out (path order). A context with none carries no `warnings` field. Without arguments,
the Prompt is exactly the role header and directive blocks above.

#### 3.3 No mutation

Prompts are, like Resources, read-only: invoking a Prompt returns instructional text; it has no side
effect on Memory/DNA/Workflow state.

#### 3.4 Refusals

The BDD step "an agent session starts under role R" (`P5.2.2-mcp-prompts.feature`) is
`prompts/get("{R}-session")`. "Defined in DNA" means a `dna.yaml` `team.roles[].name` in the set §3.1
fixes at server start. Both refusals of a requested name are JSON-RPC errors with code `-32602`
(InvalidParams, the code the MCP SDK itself uses for an unknown prompt or resource), and the server
sends the message exactly as below:

| Request | Message |
|---|---|
| `prompts/get("{R}-session")`, `R` not in the role set | `no prompt for undefined role '<R>'` |
| `prompts/get(<name>)`, `<name>` not of the form `{role}-session` | `Prompt <name> not found` |
| an argument other than `element` and `state` (the first, by name) | `unknown prompt argument '<arg>': '<name>' takes only 'element' and 'state'` |
| `element` without `state`, or `state` without `element` (an empty value counts as absent, §3.1) | `prompt arguments 'element' and 'state' go together: '<missing>' is missing` |
| `element` not an element-ref (`spec-008` §7's grammar: exactly one `:`, both sides non-empty, no whitespace, control character or `-->`) | `malformed element-ref <element as JSON string>: expected <type>:<id>` |
| `state` malformed as a revision | `malformed revision <state as JSON string>: a revision is a non-empty name with no leading '-', no whitespace or control character, no ':' and no '..'` |
| `state` naming no commit (an unknown name, a tree or blob sha) | `revision <state as JSON string> does not name a commit` |
| `element` not held by the commit `state` names | `element '<type>:<id>' not found at <sha>`; the `W_MEMORY_UNREADABLE` lines of the files the scan could not read, when there are any, as `error.data.details` |
| `resources/read` of `wingfoil://session/{role}` or of `wingfoil://session/{role}/…`, `role` not in the role set (checked before the page, the element and the state, whose refusals are the rows above and below) | `no session context for undefined role '<role>'` |
| `resources/read` of a session Resource page (§2.1), `{page}` not a positive decimal integer with no leading zero | `malformed page <page as JSON string>: a page is a positive integer with no leading zero` |
| `resources/read` of a session Resource page past the last (checked once the text is built) | `page <page> out of range: the session context ends at page <n>` |

The undefined-role and name refusals come first; the argument refusals are checked in the table's
order.

An SDK client renders them as `MCP error -32602: <message>`. A read that fails while the prompt is
built (`roles.yaml`, a directive file) carries the loader's operator-facing details as
`error.data.details`, as a failed Resource read does (§4.3 item 4). So does a context the builder
refuses for what the repository holds rather than for the request — an archived subject, a subject
written in a newer `format:` (`dl-149` `E_INVALID_FORMAT`), a pillar file the commit lacks (`invalid
execution context: missing '<section>' section`, its cause as a detail): a failed read, with the
builder's message, not a `-32602`.

### 4. Tools (REQ-INT-03, REQ-SYS-05)

#### 4.1 Naming convention

Tool names mirror the CLI verb they wrap, using `.` in place of the CLI's space-separated subcommand
form, so the mapping is mechanical and auditable:

```
CLI command                    → MCP Tool name
wingfoil memory add             → memory.add
wingfoil memory submit          → memory.submit
wingfoil memory approve         → memory.approve       (listed; every call refuses, E_AGENT_CONTEXT, §4.3; cp-003)
wingfoil memory reject          → memory.reject        (listed; every call refuses, E_AGENT_CONTEXT, §4.3; cp-003)
wingfoil memory deprecate       → memory.deprecate
wingfoil memory amend           → memory.amend         (v0.4, P5.2.3; dl-108; listed; every call refuses, E_AGENT_CONTEXT, §4.3; cp-003)
wingfoil memory park            → memory.park          (v0.4, P5.2.3; dl-110)
wingfoil memory resume          → memory.resume        (v0.4, P5.2.3; dl-224)
wingfoil dna set                → dna.set              (v0.4, P5.2.3)
wingfoil dna add                → dna.add              (v0.4, P5.2.3; dl-081)
wingfoil dna update             → dna.update           (v0.4, P5.2.3; dl-081)
wingfoil dna remove             → dna.remove           (v0.4, P5.2.3; dl-081)
wingfoil directive create       → directive.create     (v0.4, P5.2.3)
wingfoil directive assign       → directive.assign     (v0.4, P5.2.3)
wingfoil directive remove       → directive.remove     (v0.4, P5.2.3)
wingfoil workflow start         → workflow.start       (v0.4, P5.2.3; spec-017 §9)
wingfoil workflow end           → workflow.end         (v0.4, P5.2.3; spec-017 §9)
wingfoil workflow finalize      → workflow.finalize    (v0.4, P5.2.3; spec-017 §7.9, §9)
wingfoil workflow create        → workflow.create      (v0.4, P5.2.3; spec-017 §7.7, §9)
wingfoil workflow remove        → workflow.remove      (v0.4, P5.2.3; spec-017 §7.8, §9)
wingfoil workflow adopt         → workflow.adopt       (v0.4, P5.2.3; spec-017 §7.11, §9; command from patch-v0.3.1)
wingfoil workflow rekey         → workflow.rekey       (v0.4, P5.2.3; spec-017 §7.12, §9; command from patch-v0.3.1)
wingfoil agent execute          → agent.execute        (v0.4; a headless work run only, spec-016 §7; dl-181)
```

Read-only CLI query commands (`memory search`, `memory history`, `dna show`, `paths`, `workflow
next/status/list/show`) are **not** duplicated as Tools — they are already served by the Resources channel
(§2) or are non-mutating enough to be exposed as Resources in a future revision; this spec scopes Tools
to the **state-mutating** surface only, per REQ-INT-03's own scope ("Tools for agents to submit
deliverables and update workflow state"). `wingfoil workflow next` only reads in v0.3 (`mutates: false`,
`spec-017` §9): it **names** the next step and is served as the Resource `wingfoil://workflows/-/next`
(§2.1). A Tool that advances the active step belongs with v1.0's step advancement (`spec-017`
Consequences; open question 1 of `spec-006`'s 2026-09-30 Revision note), and this table gains its row then.

`wingfoil verify` (`spec-020`, from v0.4) is a read-only query with **no Tool and no Resource**. It mutates nothing,
so §4.2's bijection does not cover it, and it is not a Resource either: a range check is an invocation with arguments
over the whole history, which takes minutes on a long one, not a document an agent reads to orient itself; an agent
runs the CLI (`spec-020` §1). The production server registers nothing for it, as it registers nothing for
`agent list`; the test-only registrar's mechanical `wingfoil://verify` (§2.1, `spec-006` §3) is not served.

#### 4.2 Parity requirement (REQ-SYS-05)

Every CLI command that mutates state MUST have a corresponding Tool, and vice versa — no Tool exists
without a CLI equivalent, no state-mutating CLI verb exists without a Tool equivalent. This is a
closed bijection, not a best-effort overlap:

```
{ CLI state-mutating verbs } ≡ { MCP Tools }
```

Concretely, for the Memory pillar this is exactly the five lifecycle verbs (`add, submit, approve,
reject, deprecate` — features P1.3/P1.6/P1.7/P1.8/P1.9), plus `amend` (`dl-108`), `park` (`dl-110`)
and `resume` (`dl-224`); for
the DNA pillar the four write verbs (`dna set`, `add`, `update`, `remove`); for the Directives pillar the
three (`directive create`, `assign`, `remove`); for the Workflow pillar `workflow start`, `end`, `finalize`,
`create` and `remove`, and `agent execute`; plus whatever workflow-action verbs `workflows.yaml` steps
invoke (`element.set_state`, `git.*` actions wrapped by `agent.execute`, etc., per P4.10) once those
ship in v1.0. Every one of them is a row of §4.1.

The two **bootstrap commands** are outside both sets: `wingfoil init`, which mutates state but must run
before a WingFoil project exists, and `wingfoil mcp`, which starts this server. Neither has a Tool or a
Resource, and REQ-SYS-05's Fit Criterion exempts both by name
(`dl-046-bootstrap-commands-in-spec-006-section-3` A(a); `spec-006-core-domain-api` §3).

#### 4.3 Input/output shape

Each Tool's input schema mirrors its CLI's parameters one-to-one, and is derived from the same
declaration the CLI registers (`spec-006` §2, `dl-040` option 1), so neither is written by hand:

- one property per parameter, named as the CLI spells it without the dashes (`id`, `reason`,
  `entry-executes_as`): the positional under its declared name, then each value option, then each
  flag, in declaration order, then `dry-run` on every Tool (every Tool mutates, `spec-008` §2). A
  positional and a value option are a `string`, a repeatable option (`memory add --set`) an `array` of
  `string`s in the order given, a flag a `boolean`. Each property carries the declaration's
  description. `--co-author` and `--ai-model` are not Tool inputs: the agent identity of a Tool call
  is the server's (`spec-018` §2);
- `required` lists the required positional and the required value options, in that order
  (`memory.approve` requires `id` and `reason`, matching REQ-SEC-04's mandatory `--reason`); the
  schema admits no other property (`additionalProperties: false`). An operation that declares no
  parameter has an empty schema.

A Tool's description is `<module> <verb> (mutating)`. When the operation is declared approver-gated (`spec-006` §2),
it says so: `<module> <verb> (mutating; approver only: a call through MCP never succeeds, E_AGENT_CONTEXT)`, or, when
only some calls are gated, `(mutating; approver only <when>, where a call through MCP never succeeds,
E_AGENT_CONTEXT)`. The six are those of `spec-018` §3.1.

Before the operation runs, the arguments are checked against the schema, and the first finding is the
refusal, a usage refusal (exit-equivalent `2`): an argument the schema does not name
(`unknown argument: <name>`, the first in sorted order), then, in property order, a value of the wrong
type (`invalid argument: <name> must be a string`, `… must be a boolean`, `… must be an array of
strings`) or a required argument left out (`missing required argument: <name>`, the wording of
`P5.2.3-mcp-tools.feature`). The arguments then reach the operation in the shape the CLI gives it
(`spec-006` §2), so every check the operation runs itself is the CLI's.

**Every Tool call runs in an agent context** (`spec-018` §1 row 5, §1.2; `cp-003`): the registrar runs it as an
invocation that carries the MCP Tools channel, beside the server's environment. So an approver-gated operation
(`memory.approve`, `memory.reject`, `memory.amend`, and `workflow.finalize` on a phase that declares `approval:`,
`workflow.adopt` with `plan` and `apply`, `workflow.rekey`) refuses with `E_AGENT_CONTEXT` (`spec-018` §3.2), whatever
git identity the server runs as, and every other Tool's commit carries the agent trailers (`spec-018` §2), signed by
the entry the server's environment selects and with the model of its `WINGFOIL_AGENT_MODEL`, else `not-reported`. The
checks run in the CLI's order: the argument check above, then the operation's own pre-flight (identity, membership,
transition legality, `spec-006` §7), then the approver check, whose first step is the agent refusal. So
`memory.approve` without `reason` is told `missing required argument: reason`; on an element in a gate state, with its
arguments, `E_AGENT_CONTEXT`; on an element whose state has no `approve` edge, the illegal transition (item 3). Each
refuses and writes nothing. Each Tool call:

1. Performs the **same validation** as the CLI path (state-machine legality per `memory.yaml`, role
   authority per REQ-SEC-03, mandatory-reason per REQ-SEC-04).
2. On success, produces **exactly one git commit** in the `wf({type}): {verb} {id}` format, authored
   as the server's git identity (REQ-SEC-01/02; the agent appears only as a co-author, `spec-018` §2.1) —
   the commit the CLI writes for the same arguments in an agent's session, so `memory history` and audit
   tooling read it as they read the CLI's. The message ends, as every commit WingFoil writes does, with a
   trailer paragraph of its own naming the build that wrote it (`dl-111`; `spec-008` §2), followed by the
   agent trailers (`spec-018` §2.2):

   ```
   wf(task): submit task-042-foo

   WingFoil-Version: 0.4.0 (<sha>)
   Co-Authored-By: Claude <noreply@anthropic.com>
   AI-Model: not-reported
   ```
3. On an illegal transition, is **rejected identically to the CLI path** (REQ-INT-03 fit criterion):
   same error message, same exit-equivalent status, no partial write.
4. On any refusal, carries the same operator-facing **details** the CLI prints (`dl-055` option 1;
   `spec-005` §3 defines the entries, `{file?, detail?}` per issue, selected once in
   `src/core/error-details.ts`, which leaves out a file the reason already names). A tool refusal is an `isError: true` result rather than a JSON-RPC
   error, so it has no `error.data`: its text content stays the bare reason (item 3), and the details
   ride as `structuredContent: {"error": "<reason>", "details": [...]}` — the CLI's `--format json`
   error object, `{"error": "<reason>", "hint": "<text>", "details": [...]}`, each of `hint` and `details`
   present when the refusal has one (the `hint` the CLI prints as its `hint:` line, `spec-005` §3.1: the
   `E_AGENT_CONTEXT` and `E_NOT_A_MEMBER` refusals carry one), plus `warnings` when warnings were raised
   before the refusal (item 5). Every refusal is such a result: the argument check's, a usage refusal the
   operation raises (exit-equivalent `2`, `spec-008` §5, `dl-199` (b)), and a `CoreResult.error`
   (exit-equivalent `1`). A failed Resource read *is* a JSON-RPC error, and carries the details as
   `error.data.details`. A refusal with no hint, details or warnings carries no `structuredContent`.
5. On success, carries the operation's warnings, which the CLI prints on stderr (`spec-008` §6): those raised
   while the operation runs (a loader's, `spec-018` §2.3's), in the order raised, then `CoreResult.warnings`
   (`spec-006` §2). A Tool has no stderr, so they ride as
   `structuredContent: {"value": <payload>, "warnings": ["<text>", …]}`, the success counterpart of
   item 4's `{error, details}`; a refusal keeps the ones raised before it (item 4). The text content stays the payload's JSON, so a client that reads
   only `content` sees what it always saw. A success with no warnings carries no `structuredContent`.
   A Resource read and a Prompt carry theirs as a top-level `warnings` array (§2.2, §3.2).
   This is the registrar's rule (`src/mcp/registrar.ts`). The shipped `wingfoil mcp` server serves every
   Tool of §4.1 from v0.4, derived from `CORE_MODULES` with no list of its own (`spec-014` §3). A flag such as
   `directive assign`'s `--force` is a Tool input by the derivation above.

**`agent.execute` launches a headless work run only** (`dl-181`; `spec-016` §3.2 step 7, §7). Its call resolves the
launch kind as the CLI does — `headless` or `interactive` given, else the step's phase `launch`, else `interactive` —
and a run that resolves `interactive` is refused at that step, a `CoreResult.error` (item 4), before anything is
spawned or written: an MCP caller has no terminal, and the server's own stdin and stdout carry the protocol, which an
interactive agent would inherit. A verification run (`spec-016` §3.5, v1.0) is never launched through this Tool: the
workflow engine alone selects one, and no Tool argument does. A work run's result is the `{ "run": <record> }` payload
as text; its launch notices and the agent's forwarded output (`spec-016` §3.5) go to the server's stderr, never into
the result.

**The `[{from} → {to}]` bracket belongs to the verbs of the `spec-003` verb table that carry one**
(`dl-079` (A); the list and each verb's bracket rule are `spec-008-cli-grammar` §2's). Those are the
state-transition verbs `approve`, `reject` and `deprecate`, whose subject must say which edge was
taken, because the edge is a decision rather than a derivation (`approve` and `reject` sit on a gate;
`deprecate` is not an approval gate, `dl-027`). They are also
the workflow verbs `start`, `finalize` and `sync` (whose bracket may chain states), and `amend`
(`[s → s]`), `park` and `resume`. `add` and `submit` subjects stay **plain**
(`wf({type}): submit {id}`, exactly the item-2 format above): their target state is derivable from the
type's state machine in `memory.yaml`, so the bracket would add nothing a reader or `memory history`
cannot already resolve. `assign` (`element.set_release`) is plain too, because it never changes
`status` (`spec-008` §2). Ratified by `dl-054-submit-commit-subject-bracket` (option 2), which chose the
form already written here over the hand-made bracketed `submit` subjects that accumulated in this
repository's history; those stay readable — `src/memory/audit.ts` parses both shapes, and its consistency check
skips a plain `add`/`submit` subject — they simply stop being produced. The split applies to the CLI
and MCP paths identically, since item 2 makes their commit shape one and the same.

```json
// memory.approve tool call
{
  "name": "memory.approve",
  "arguments": {
    "id": "task-042-foo",
    "reason": "meets acceptance criteria, tests pass"
  }
}
// → on a `task` in `in-review`: MCP tool-error, every call (an agent context, spec-018 §1.2):
//   "E_AGENT_CONTEXT: 'memory approve' needs the approver and does not run in an agent's session
//   (the call came through the MCP server): an approval is recorded only from the approver's own
//   session, never from an agent's (dl-212)", with the hint in structuredContent (item 4)
// → illegal transition (the same call on a `task` in `draft`): MCP tool-error, message identical
//   to the CLI's — REQ-STATE-01's pinned string, `dl-032` option (c):
//   "illegal transition draft -> (none) for type 'task'"
//   `<to>` is what `approve` reaches from `draft`: nothing, so `(none)` — never `approve`'s edge
//   from another state (REQ-STATE-01, dl-154); the engine's explanation ("not a `gates` state —
//   `approve` is only legal from a gate") rides as the detail.
```

## Consequences

- Any future task implementing `src/mcp` (v0.1 read-only skeleton per `06_features.md` P5.2.1, full
  endpoints in v0.4 per P5.2.2/P5.2.3) must conform to the URI scheme (§2.1), the exact refusal string
  `"resources are read-only"` (§2.3), the per-request Prompt embedding contract (§3.2), and the Tool
  naming/parity rule (§4.1–4.2) defined here — deviating requires revising this spec first.
- The v0.1 "read-only skeleton" milestone (`06_features.md` P5.2.1 notes) is scoped to implementing
  §2 only; §3 and §4 land with v0.2 (P5.2.2) and v0.4 (P5.2.3) respectively — this spec covers all
  three because the contract is a single coherent surface even though delivery is staged.
- If a new Memory element type or a new workflow-action verb is introduced later, its Resources URI
  and, if mutating, its Tool follow the same naming rules automatically — no separate spec revision is
  needed unless the naming *rule itself* changes.
- If REQ-SYS-05's parity requirement is ever relaxed (e.g. some CLI verb becomes CLI-only by design),
  this spec must be revised and the exception recorded explicitly in §4.2, since parity is currently
  stated as an unconditional bijection.

## Process Notes

Authored proactively during `initial-design` for rl-v1, ahead of any `src/mcp` implementation task,
grounded entirely in `docs/02_requirements/03_sard/04_integrations.md` (REQ-INT-01/02/03),
`docs/02_requirements/03_sard/05_security-compliance.md` (REQ-SEC-05), and
`docs/01_vision/06_features.md` (P5.2.1/P5.2.2/P5.2.3, plus the release-staging notes for v0.1/v0.2/v0.4).
No prior-art source material was identified or used; this is authored fresh from the ground-truth specs.

**Revision (2026-09-17) — §4.3 states the `[{from} → {to}]` split explicitly, per
`dl-054-submit-commit-subject-bracket`.** §4.3 item 2 pinned the subject only as
`wf({type}): {verb} {id}`, generically; it never said which verbs carry the state bracket, so
`task-045-memory-submit` had to re-derive that from `src/memory/audit.ts`'s parsing convention and
CLAUDE.md §5.1. `dl-054` (`ready`, approved `194ff91`) ratified option 2 — the bracket belongs to the
state-transition verbs (`approve`, `reject`, `deprecate`), `add` and `submit` stay plain — so the next
verb does not have to rediscover it. The decision changes nothing already written or built: item 2's
format is unchanged, `task-045`'s shipped subject builder already conforms, and no commit message was
rewritten. Edited in place without a supersede or a state change, per the `spec-001` precedent
`dl-041` cites.

**Revision (2026-09-21) — §4.3's illegal-transition example carries the ratified message, per
`dl-053-illegal-transition-target-for-verbless-edges` (and `dl-032`, `bug-032`).** The example ended
with `illegal transition: task cannot go from draft to approved`, a pre-`dl-032` wording that
`dl-032`'s implementation (`2cd936f`) never reached — the one MCP-side rendering of the refusal
contradicted REQ-STATE-01, BDD `P1.6` sc.2 and `P5.2.3` sc.2, while §4.3 item 3 promises the MCP path
is "rejected identically to the CLI path". It now shows the string the shipped engine emits for that
example's own call (`approve` on a `task` in `draft`):
`illegal transition draft -> backlog for type 'task'`, with `<to>` computed as `approve`'s canonical
edge by `contractTarget` (`src/memory/state-machine.ts`) under `dl-053` option 1 — verified by running
`resolveTypeTransition` against `.wingfoil/memory.yaml`, not transcribed. The spec's contract
is unchanged: only an illustrative comment moved, and no Tool is registered on the running server yet.
Edited in place without a supersede or a state change, per the `spec-001` precedent `dl-041` cites; the
tech-spec template carries no `version:` field, so this dated note is the record (`dl-047`).

**Revision (2026-09-29) — the `{type}` enumeration, per `task-124-the-service-memory-type`
(`dl-088`).** The parenthesised list of type keys named the seven types of its time; `plan`
(`dl-019`) had already made it stale, and `service` (`dl-088`, `memory.yaml` 1.6) adds a ninth. It
now lists all nine, as `spec-001`'s Context does. The rule it illustrates — `{type}` is any key
`memory.yaml` declares — is unchanged, and no URI or Tool changes. Edited in place without a
supersede or a state change, per the `spec-001` precedent `dl-041` cites (`dl-047`: no `version:`
field); pending the approver's sign-off at `task-124`'s review.

**Revision (2026-09-30) — §4.3's bracket sentence follows the `spec-003` verb table, per
`dl-079-wf-commit-verbs-outside-the-declared-grammar` (`ready`, option (A)), carried out by
`task-126-declare-closed-wf-operation-grammar-bracket-set-state`.** The sentence gave the bracket "to
the approver-gated verbs only". `dl-079` (A) ratified the bracketed `start`, `finalize` and `sync` of
practice, and `amend` (`dl-108`) and `park` (`dl-110`) follow them. `spec-003`'s Consequences carried
this amendment to the `dl-079` task. The sentence now names the table and lists the bracketed verbs.
`add` and `submit` stay plain: `dl-054` holds, and the approver ruled at `release-planning` that it
prevails over `dl-106` W1 (a) (R20). At `task-126`'s review (2026-10-01) the approver added
`assign` to the list as `element.set_release`'s verb. It is plain, because it never changes
`status`, and the sentence says so. Item 2's format and the Tools are unchanged. Edited in place without a
supersede or a state change, per the `spec-001` precedent `dl-041` cites (`dl-047`: no `version:`
field).

**Revision (2026-10-01) — §4.3 item 4: refusal details reach the MCP client, per `task-130`
(`dl-055` option 1).** The registrar kept only `CoreError.message`, so `dl-032`'s explanation of the
illegal-transition message reached no agent, and neither did the file that refusal concerns (its
message is the bare contract string; a validation reason already embeds its file). Item 4 says where they go on each channel: `error.data.details` for a failed read,
where JSON-RPC defines `data` for exactly this, and `structuredContent` for a tool refusal, which the SDK
returns as a result and never as a JSON-RPC error. The text of a refusal is unchanged, so item 3's
parity with the CLI holds. Edited in place without a supersede or a state change, per `dl-047` (no
`version:` field).

**Revision (2026-10-02) — §4.3 item 5: success warnings reach the MCP client, per
`task-169-make-directive-assign-refuse-whole-file-rewrite-unless` (`dl-062-roles-yaml-unwritable-fallback`,
`ready`, Q1 option 3; scheduling addendum §2, which asks how an MCP Tool result carries a warning when
there is no stderr).** A successful Tool result carries `structuredContent: {value, warnings}` when
the operation returned warnings. A Resource read is not given a field: no read-only operation returns
warnings. The rule is implemented and tested in the registrar. The shipped `wingfoil mcp` registers no
Tools before P5.2.3 (v0.4), so it is not reachable from a client yet. No other item changed. Edited in place without a supersede or a state change, per `dl-047`
(no `version:` field).

**Revision (2026-10-02, `task-162-fire-supersedes-trigger-superseding-element-approval`) — "state-transition
verbs", and the `supersedes:` trigger's second commit.** `dl-065` (`ready`). Q3: §4.3 called
`approve`, `reject` and `deprecate` "approver-gated", twice (the bracket sentence and the `dl-054`
Revision note). `deprecate` is not an approval gate (`dl-027`, REQ-SEC-04), so both now say
"state-transition verbs". The 2026-09-30 note keeps its quotation of the old text. Q1.1: item 2's
"exactly one git commit" gains the one exception, an approve that fires the `supersedes:` trigger.
Edited in place without a supersede or a state change, per `dl-047` (no `version:` field); pending
the approver's sign-off at `task-162`'s review.

**Revision (2026-10-05, `task-165-put-bootstrap-commands-command-surface-mcp-specs-bootstrap`) — §4.2
states the bootstrap exemption, and names the workflow configuration file correctly, per
`dl-046-bootstrap-commands-in-spec-006-section-3` (`ready`, A(a)) and `bug-204`.** §4.2's bijection
covered every state-mutating CLI command, so `wingfoil init`, which has no Tool, contradicted it.
`dl-046` A(a) exempts the bootstrap commands from REQ-SYS-05, and §4.2 now says so, naming `init` and
`mcp`. §4.2 also named the workflow configuration with a singular file name that never existed; it is
`workflows.yaml`. No Tool, Resource or other rule changed. Edited in place without a supersede or a
state change, per `dl-047` (no `version:` field).

**Revision (2026-10-05, `task-171-make-memory-scan-primitives-fail-closed-archived-elements`) — §2.1
states the archived exclusion of `wingfoil://memory/{type}`, per `dl-038` option 1.** The policy lived
only in a source comment (`dl-038` Actions). The Resource's behaviour is unchanged: the collection
already withheld archived elements and the single-document Resource already returned them; what
changed is where the filter sits. Edited in place without a supersede or a state change, per `dl-047`
(no `version:` field).

**Revision (2026-10-05, `task-192-stamp-wingfoil-commit-wingfoil-version-semver-sha-pin`) — §4.3 item 2
shows the trailer paragraph, per `dl-111-tool-signature-in-commits` (`ready`, Action 2).** Every commit
the commit primitive writes ends with `WingFoil-Version: <semver> (<sha>)` in a final paragraph of its
own, so the commit a Tool produces does too; item 2 now shows it under the `wf()` subject. No Tool,
Resource or other rule changed. Edited in place without a supersede or a state change, per `dl-047`
(no `version:` field).

**Revision (2026-10-05, `task-174-settle-mcp-prompts-contract-server-preflight-answer-tools`) — §3:
the Prompt example, the resolution set, embedded headings and the refusals, per `dl-039` (role 1,
ordering 1, headings 1), `dl-048` (option 1) and `dl-049` (b).** §3.2's example showed `role:
"system"`, which MCP's two-value `PromptMessage.role` cannot carry; it now shows `"user"`, as the server
always sent. "Resolution order" became "resolution set", with the id-ascending block order of
`spec-012` §5 stated, and the example lists its blocks in that order. The choice rests on reusing the
one resolver, not on determinism, which an own-then-global grouping would meet too. §3.2 now states
that a directive body's headings are demoted two levels (the server embedded them verbatim, so each
directive's own H1 outranked its block). New §3.4 states the two `prompts/get` refusals the server
already gave (`-32602`, exact messages) and the details a failed read carries (`bug-184`). §3.1 now
says when the "fixed set derived from DNA at server start" is read: once, in `wingfoil mcp`'s pre-flight
(`spec-014` §1), with no `listChanged`; the server had been reading it per request. Edited in place
without a supersede or a state change, per `dl-047` (no `version:` field).

**Revision (2026-10-06, `task-181-name-attempted-move-not-verb-canonical-edge-illegal`) — §4.3's
illegal-transition example names `(none)` as `<to>`, per `dl-154-an-illegal-transition-prints-none-as-its-target-replacing-dl-053-s-canonical-edge`
(option A, `ready`), which replaces `dl-053-illegal-transition-target-for-verbless-edges` (`bug-165`,
`bug-127`).** The example showed
`illegal transition draft -> backlog for type 'task'`: `<to>` was `approve`'s canonical edge, a target
reached from `pending`, not from `draft`. On machines with `waiting` states that rule printed backward
moves (`planned -> triaged` on a `bug`). REQ-STATE-01 now gives `<to>` as what the typed verb reaches
from `<from>`, which on a refusal is always `(none)`; the example shows that string, verified against
`resolveTypeTransition` and this repository's `.wingfoil/memory.yaml` by
`test/memory/state-machine.test.ts`. No Tool, Resource or rule of this spec changed: §4.3 item 3's
"rejected identically to the CLI path" holds. Edited in place without a supersede or a state change,
per `dl-047` (no `version:` field).

**Revision (2026-10-06, `task-195-role-session-mcp-prompt-accepts-element-state-returns`) — §3.1–§3.4:
the `{role}-session` Prompt takes `element` and `state` and carries the `spec-012` §7 payload; §2.2 and
§4.3 item 5: reads carry `warnings`, per approver ruling R18 (`spec-016` §2.4, `adr-012` point 3),
`bug-231` and `bug-263`.** §3.1 declares the two optional arguments, an empty value counting as absent;
§3.2 states the embedding contract with them (the builder's payload resolved at `state`, not per
request against the working tree) and where the context's diagnostics go; §3.4 fixes the six new
refusals, all `-32602`, the element-ref grammar being `spec-008` §7's, and states that a refusal about
the repository (archived or newer-format subject, missing pillar file) is a failed read. The 2026-10-02
Revision note's "A Resource read is not given a field: no read-only operation returns warnings"
stopped holding at `task-171`, whose tolerant scans report the documents they leave out: §2.2 now gives
Memory reads, and every core-derived Resource, a top-level `warnings` array — every unreadable file for
a collection, the files passed before the match for a single document — and §4.3 item 5 points to it.
The no-argument Prompt, the URIs, the write refusal and the Tools are unchanged. Edited in place
without a supersede or a state change, per `dl-047` (no `version:` field).

**Revision (2026-10-07, `task-218-agent-execute-element-resolves-role-agent-adapter-assembles`) — §4.1
gains `agent.execute`.** `wingfoil agent execute` ships in v0.3, registered `mutates: true` in
`CORE_MODULES` (`spec-016` §8), so §4.2's parity rule pairs it with a Tool. The row records the Tool
`spec-016` §7 schedules: served from v0.4 with the rest of the Tools (P5.2.3), and refusing every call
until a headless launch exists (v1.0, `spec-016` §3.5), since an MCP caller has no terminal. The
shipped server registers no Tool in v0.3 (`spec-014` §3). Edited in place without a supersede or a
state change, per `dl-047` (no `version:` field).

**Revision (2026-10-09, `task-212-add-change-proposal-memory-type-startable-vision-change`) — §2.1's
`{type}` enumeration gains `change-proposal`** (`dl-132` Q1 (a), `memory.yaml` 2.7), as `spec-001`'s
Context does. The rule it illustrates — `{type}` is any key `memory.yaml` declares — is unchanged, and no
URI, Resource or Tool changes. Edited in place without a supersede or a state change, per `dl-047` (no
`version:` field); pending the approver's `memory amend` at `task-212`'s review.

**Revision (2026-10-10, `task-226-add-workflow-finalize-which-records-checkpoint-or-uncarried`) — §4.1
gains `workflow.finalize`.** `wingfoil workflow finalize` ships in v0.3, registered `mutates: true` in
`CORE_MODULES` (`spec-017` §9), so §4.2's parity rule pairs it with a Tool. The row records the Tool
`spec-017` §9 schedules for v0.4 with the rest of the Tools (P5.2.3); the shipped server registers no Tool
in v0.3 (`spec-014` §3). Edited in place without a supersede or a state change, per `dl-047` (no
`version:` field); pending the approver's `memory amend` at `task-226`'s review.

**Revision (2026-10-11, `task-211-add-workflow-create-workflow-remove-req-sec`) — §4.1 gains
`workflow.create` and `workflow.remove`.** `wingfoil workflow create` and `wingfoil workflow remove` ship in
v0.3, registered `mutates: true` in `CORE_MODULES` (`spec-017` §9), so §4.2's parity rule pairs each with a
Tool. The rows record the Tools `spec-017` §9 schedules for v0.4 with the rest of the Tools (P5.2.3); the
shipped server registers no Tool in v0.3 (`spec-014` §3). Edited in place without a supersede or a state
change, per `dl-047` (no `version:` field); pending the approver's `memory amend` at `task-211`'s review.

**Revision (2026-10-11, `task-239-serve-wingfoil-workflows-next-wingfoil-workflows-status-production`) — §2.1
gains the two workflow-state Resources; §4.1 and §4.2 list every state-mutating verb, and the workflow next
row moves to v1.0, per `spec-017` §9 and Consequences (rulings R12, R15), open question 1 of `spec-006`'s 2026-09-30 Revision note,
`bug-258`.** §2.1's URI block lists `wingfoil://workflows/-/next` and `wingfoil://workflows/-/status`, which
`task-239` registers on the production server, and a bullet states their payload (the CLI's `--format json`
of `workflow next|status`, at `HEAD`) and the non-collision rule. §4.1's workflow next row ("advances/reads
active step") is removed: in v0.3 `workflowNext` is `mutates: false` and a Resource, and a Tool that
advances the step belongs with v1.0's step advancement, which the paragraph under the table now says. §4.1
gains the nine state-mutating verbs shipped since it was written — `memory amend`, `memory park`, the four
`dna` write verbs and the three `directive` verbs — each a v0.4 Tool (P5.2.3), and §4.2's pillar sentence
counts them, as its own bijection requires (with `task-211`'s `workflow create` and `remove`, joined at the W3 B6
gate). §1's channel sketch names the new Resources and Tool families.
No rule changes, and the shipped server still registers no Tool (`spec-014` §3). Edited in place without a
supersede or a state change, per `dl-047` (no `version:` field); pending the approver's `memory amend` at
`task-239`'s review.

**Revision (2026-10-14, `task-236-ship-verify-hand-builtin-claude-code-adapter-point`) — §2.1 gains the session
Resource `wingfoil://session/{role}/{element}/{state}`; §3.4 its undefined-role refusal.** The by-hand pass of the
`claude-code` built-in adapter found that Claude Code 2.1.296 gives its model tools to read MCP Resources and none
to get an MCP Prompt, so `agent execute`'s bootstrap could not be acted on; approver ruling (a) (2026-10-13; D-E to
D-G, 2026-10-14) serves the same execution context also as a Resource. Its text is the `{role}-session` Prompt's for
the same `element` and `state`, from one builder; its refusals are §3.4's, plus a role outside the start-time set.
The Prompt is unchanged, and the server still registers no Tool. Edited in place without a supersede or a state
change, per `dl-047` (no `version:` field); pending the approver's `memory amend` at `task-236`'s review.

**Revision (2026-10-21, `release-planning-rel-v0.3.1-plan`, identify-specs) — §4.1's workflow Tools.** The Tools
of `workflow adopt` and `workflow rekey` (P4.21, `dl-187`; the commands ship in `patch-v0.3.1`, their Tools with
P5.2.3 in v0.4) are added, and `workflow start` / `workflow end` carry the v0.4 mark `spec-006` §3 and `spec-017`
§9 already give them (the `dl-022` cross-spec review of the same date). Edited in place without a supersede or a
state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-10-30, `task-314-scope-the-unreadable-document-warnings-of-memory-type-to-that-type`, `bug-283`) —
§2.2: a typed read reports only the files its type can hold.** `wingfoil://memory/{type}` and
`wingfoil://memory/{type}/{id}` reported the unreadable files of every type, because the scan reported them before
the type filter. They now report an unparsable document or a link only when the type's `path` pattern can produce
its path (`spec-017` §1.4), and a newer-format document only when its `type:` is the type read (design gate D2 (a));
a path several types produce is reported to each. The same rule holds for `memory search --type`, for the
at-commit lookup behind `agent execute` and for the read of one type behind the WIP-limit count
(`loadTypeDocumentCopiesAtRevs`, `requireWipSlot`). Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend` at `task-314`'s review.

**Revision (2026-11-19, `task-364-give-coreoperation-parameter-metadata-so-the-registrar-derives-resource-templates-and-tool-input-schemas-dl-040`,
`bug-272`) — §4.3 derives each Tool's input schema, and §2.1 the URI of a Resource derived from a core operation.**
`dl-040` (`ready`, option 1) gives the registrar the operations' parameter metadata (`spec-006` §2). §4.3's opening
states the schema the registrar derives from it (property names, types, `required`, no extra property, `dry-run`;
`--co-author` and `--ai-model` left to the server's agent identity, `spec-018` §2) and the argument check that runs
before the operation, with its four refusals (the missing-argument one is `P5.2.3-mcp-tools.feature`'s wording). The
`memory.approve` example loses its `type` argument and the old opening its `type` requirement: the CLI takes no
`--type` there, and a schema that mirrors the CLI one-to-one has no such property. Item 5's sentence on `--force` now
says it is a Tool input. §2.1 gains a bullet on the URIs `registerCoreModules` derives, outside the block, which lists
what the production server serves. Edited in place without a supersede or a state change (`dl-047`), pending the
approver's `memory amend`.

**Revision (2026-11-20, `task-362-add-wingfoil-capabilities-and-the-wingfoil-capabilities-resource-spec-019-task-a`)
— the capabilities Resource.** `spec-019` (`approved`, "Amendments owed", §6) adds `wingfoil://capabilities` (P5.1.5):
§1's channel tree and §2.1's URI block list it, and a §2.1 bullet states its content (the CLI's `--format json`
document without the final newline), that it reads no project, that it is refused for a write intent like every
Resource, and that it is not MCP's own `initialize` capabilities. No other URI, Prompt or Tool changes. Edited in
place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-20, `task-367-register-the-memory-tools-on-the-production-mcp-server-and-refuse-the-approver-gated-verbs-over-mcp`,
`bug-034`) — every Tool call is an agent context, the refusal keeps its hint and warnings, and an error message carries
no `MCP error` prefix.** `cp-003` restates P5.2.3 and REQ-INT-03: `memory.approve`, `memory.reject` and `memory.amend`
are listed Tools whose every call refuses, because every MCP call is an agent context (`spec-018` §1.2, revised the same
day). §4.1 marks the three rows; §4.3 states the agent context, the order of the checks against the agent refusal (the
CLI's: argument check, pre-flight, refusal), item 2's commit with the agent trailers in place of the `memory.approve`
example, item 4's `structuredContent` as the CLI's `--format json` error object with its `hint` and the warnings raised
before the refusal, and that a usage refusal the operation raises is an `isError` result too (`dl-199` (b)); item 5's
warnings include those raised while the operation runs; the `memory.approve` example's success line becomes the
refusal. §1 states that a JSON-RPC error's message is the reason alone (`bug-034`). No rule of the Resources, the
Prompts or the argument check is amended. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend`.

**Revision (2026-11-21, `task-365-ship-wingfoil-verify-with-the-generic-authority-and-state-checks-spec-020`)
— §4.1: `wingfoil verify` has no Tool and no Resource.** `spec-020` (`approved`, §1, "Amendments owed") adds the
read-only command `wingfoil verify`; §4.1 gains the paragraph that names it among the read-only queries with no Tool
and says why it is no Resource, and that the production server registers nothing for it. No URI, Tool or rule
changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-26, `task-368-register-the-dna-directive-workflow-and-agent-tools-and-hold-req-sys-05-s-bijection-the-mcp-packaging-note-w1-r14`)
— every Tool of §4.1 is served, and `agent.execute` launches a headless work run only.** `dl-181` unlocks the
`agent.execute` Tool for work runs: §4.1's row no longer says that it refuses every call until v1.0, and §4.3 gains the
paragraph that states the work run only, the refusal of a run that resolves `interactive`, that no Tool argument selects
a verification run, and where a run's notices and output go. Item 5's last sentence says that the shipped server serves
every Tool of §4.1, derived from `CORE_MODULES` (`spec-014` §3). No URI, Prompt, Tool name, input schema or argument
rule changes. Edited in place without a supersede or a state change (`dl-047`), pending the approver's `memory amend`.

**Revision (2026-11-28, `task-371-print-listings-one-line-per-record-by-default-with-full-and-add-directive-show-dl-215`)
— §2.2's warning line.** The example quoted `spec-017` §1.4's message, `unreadable frontmatter in <file>: <reason>`,
which from `minor-v0.4` is the message of one cause only (`bug-264`): a document a scan leaves out for another cause —
a symbolic link, a newer `format:` — leads with `left out <file>:`. The example now names the message §1.4 gives for
the cause. No Resource, payload or other line changes. Edited in place without a supersede or a state change
(`dl-047`), pending the approver's `memory amend` at `task-371`'s design gate.

**Revision (2026-11-30, `task-369-serve-the-element-less-role-resource-wingfoil-session-role-dl-192`)
— the element-less role Resource and the pages of a session Resource.** `dl-192` (a) (`ready`) adds
`wingfoil://session/{role}`: the argument-less `{role}-session` Prompt's text, as a Resource that `resources/list`
lists once per role, because a client may offer Prompts only as commands its user types. `bug-374` found the execution
context at 436,204 bytes on this repository (298,215 for `developer` at `task-369`'s design), above what one tool
output of an agent CLI may carry whole: a session Resource longer than 32,768 bytes is now served in pages, each
ending with a marker line that names the next page. §1's Resources line names `wingfoil://session/*`, which it had
left out since `task-236`; §2.1's block gains the three URIs, its bullets the Resource and the pages; §3.4 widens the
undefined-role row and gains the two page refusals. A text of one page, every Prompt and the execution context's
bytes are unchanged. Edited in place without a supersede or a state change (`dl-047`), pending the approver's
`memory amend` at `task-369`'s design gate.

**Revision (2026-12-09, `task-382-make-dna-show-read-a-dotted-path-and-digit-only-entries-addressable`)
— §2.1: `wingfoil://dna/{section}` reads a dotted path.** `bug-111` gives `wingfoil dna show` `spec-008` §9's dotted
`<path>`; the Resource addresses the same paths, so the read surface is one grammar on both channels. `{section}`
keeps its name and its template, and a top-level key reads what it read; a deeper path travels percent-encoded as one
URI segment and is decoded as `task-364` decodes a core Resource's template variable, then read by the same function
`dna show` calls. A path that reaches nothing or does not parse stays "resource not found", now with the CLI's message
as its details. No other Resource changes. Edited in place without a supersede or a state change (`dl-047`), pending
the approver's `memory amend` at `task-382`'s design gate.

**Revision (2026-12-19, `task-392-check-the-session-page-size-against-each-built-in-adapter-s-declared-read-limit-dl-247-ruled-at-its-design-gate`)
— §2.1: a session page can be short (`dl-247` (c)).** The cut rule is unchanged; the paragraph now says that a line
which does not fit in what is left of a page starts on the next one, even when it is itself longer than a page, so a
page can hold much less than 32,768 bytes. Edited in place without a supersede or a state change (`dl-047`), by the
approver's `memory amend` at `task-392`'s design gate.

**Revision (2026-12-20, `task-400-read-configuration-once-and-through-the-loaders-and-raise-every-version-spelling`)
— reading and raising configuration files (`bug-454`, `bug-425`, `bug-297`, `bug-605`).**
Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-12-20, `task-404-align-the-mcp-specs-tool-descriptions-and-comments-with-the-served-channels-and-share-the-loader-error-mapping`)
— the served channels and the approver-gated Tools (`bug-574`, `bug-557`, `bug-558`).**
Edited in place without a supersede or a state change (`dl-047`).

**Revision (2026-12-26, `task-402`) —
§4.1 and §4.3: the Tool `memory.resume` (`dl-224`).** One row and two lists; no other Tool changes.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-402`'s
design gate.

**Revision (2026-12-26, `task-406`) —
§2.1's `{type}` enumeration gains `retrospective` (`dl-196`, `spec-021`).** The Resource itself is unchanged.
Edited in place without a supersede or a state change (`dl-047`), by the approver's `memory amend` at `task-406`'s
design gate.
