# Changelog

All notable changes to WingFoil are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Every entry ends with the WingFoil Memory element(s) it comes from: a `done` task (`task-NNN`) or a
`closed` bug (`bug-NNN`).

From 0.4.0 on, every release section opens with two lines a script can read, each a paragraph of its own:
`Formats read:`, the file formats whose readable range changed since the previous release, and `Capabilities:`, the
capabilities new in this release (`dl-213`), computed by `node scripts/changelog-section.cjs <X.Y.Z> --lines`.

## [Unreleased]

- The built-in `code-quality` directive that `wingfoil init` installs gains the comment rule: a comment explains why the
  code is as it is and what it guarantees, and the history of how it got there belongs in the commit and the Memory
  element. The memory templates state what each section is for with a soft length guide, and the running log ends with
  an `### Outcome` paragraph. Release-health Q16 (Memory volume) becomes a trend going down that counts the words of a
  document outside its HTML comments (catalogue version 4). (task-421, dl-126)
- The shipped Claude Code adapter launches headless with the event stream (`--output-format stream-json --verbose`,
  `output: jsonl`), so its console output is one JSON event per line. `usage.from: output` is legal under `output: jsonl`
  as well as `json`; with the session transcript absent or unreadable, the usage fallback sums the stream's result
  events, and a stream with no result event, or results with no usage, records `not-reported`. (task-425, dl-253)
- A phase's `role` may select the role from a field of the element: `role: { by_field: <field>, cases: { <value>: <role>, … },
  default: <role> }`, declared once and resolved by `workflow next` from the committed element; a plain string keeps its
  meaning. `workflow next` prints the resolved role and the field that chose it (`roleSelection`), reports a value no case
  names, with no `default`, as `W_PHASE_ROLE_UNRESOLVED`, and `agent execute` refuses such a step without `--role`.
  `workflow show` adds `roleDirectives`. A 0.3.x build refuses the object form with `E_VALIDATION`. (task-418, dl-229)
- A phase with a selection may declare `scope_only`, a map from a type of `where.type` to statuses of `where.status`: those entries still
  give the phase's actions their targets, are no longer evidence that keeps the phase open, and are not listed as late by `workflow
  status`. One case stays open: a phase that adds elements and has added none, while such an entry still matches. Without the key the
  evidence is read as before. A type or status the selection does not select is refused at load, and so is the key on a phase with no
  selection (`E_PHASE_SCOPE_ONLY_UNSELECTED`). Two new warnings: `W_PHASE_SELECTION_NEVER_EMPTIES`, an entry that `scope_only` does not
  name and that the phase's actions can move neither out of the filter nor to a status `scope_only` names;
  `W_PHASE_SELECTION_CAPTURES_VERB`, an untyped verb that acts on the selection, can move none of its entries and would move the
  workflow's own element. An instance started on an element already at the first phase's gate no longer needs a `workflow finalize`
  record for that phase, when the later phases also apply from there. (task-412, dl-160, bug-349, bug-335)
- `memory validate --workflow <ref> --step <key> [--require <fields>]` checks that each element a workflow step created
  carries its type's required fields and the listed ones, read-only and at `HEAD`; `<document>` becomes optional. The
  workflows state the check as `frontmatter.required(fields: [...])`, the `except` clause leaving them for `memory.yaml`'s
  `template.frontmatter.exempt`. `workflow end` refuses, before writing anything, a plan whose `### Retrospective` holds
  no entry, when the plan or its type's template has that heading. (task-416, bug-296, bug-532)
- `workflow list` and `workflow show` write each diagnostic of their payload as a warning on stderr, under every format,
  as `workflow next` does; stdout, the payload and the exit codes are unchanged. A script that treats any stderr from
  them as a failure sees these lines when the configuration has a diagnostic. (task-413, bug-589)
- `memory submit` and `memory amend` scan the document they commit for secrets with the `spec-007` patterns, before anything
  is written. A blocking finding refuses the operation (`VALIDATION`, exit 1) and names `<path>:<line>: secret pattern <id>
  (spec-007)` without the matched text; a warning finding is reported and the commit is made. To keep an example in a
  document, put `<!-- example -->` before its fence. The patterns `generic-api-key-assignment` and
  `dotenv-style-secret-line` no longer block an assignment from a call, a constant equal to its own name, a `$( … )` command
  substitution or an object literal; a bare identifier, a quoted value and a numeric setting still block. A member access no
  longer matches the first pattern and still matches the second.
  A committed `.wingfoil/security-ignore` lists the scanner's own test files, which release-health G14 no longer counts.
  `memory validate` reports the same scan, through the one check function `memory submit` calls: a document with a blocking
  finding is a finding of its report (exit 1, the message `memory submit` prints), a warning finding a warning.
  (task-405, dl-194, bug-402, bug-363)
- The workflow loader and the bindings report misuse that loaded silently before. **Five shapes are now refused**, and
  what a project corrects differs by shape. (1) A `where.type` under a Memory `iterate_over` that is not the iterated
  type (`E_PHASE_WHERE_TYPE_MISMATCH`): it matched nothing, so the phase counted as complete (bug-293); name the iterated
  type, or delete the `type` key knowing the phase then runs on every element of that type the rest of the `where`
  admits, which it skipped before (a redundant `type: task` under `iterate_over: task` stays valid). A list is refused at
  each value that is not the iterated type: beside the iterated type such a value had no effect, so delete that value
  alone; a list of such values only matched nothing, so correct it as the single value. A value that holds a `{…}` token
  is not checked. (2) An empty
  `where.type` list under a Memory `iterate_over` (the same code): it matched nothing and the phase counted as complete;
  name the iterated type, or delete the key with the same consequence. (3) An empty `type` list in a selection (a `where`
  without `iterate_over`; `E_PHASE_SELECTION_UNTYPED`): the selection selected nothing and the phase counted as complete
  (bug-293); name the type or types to select. (4) An unknown key under a phase's `fallback` (`E_VALIDATION`): it was
  ignored, so a stray `actions` there never ran (bug-305); move the reject path's actions to the front of the fallback
  step's own `actions`. (5) An action binding with `manual: true` and `args` (`args does not apply to a manual action
  binding`, as a check binding already said): the `args` were ignored (bug-421); delete them. An unknown key in a
  `produces` entry, an `approval` or an `awaits` is not a sixth shape: those keys were refused before, and only the
  message changed, to WingFoil's own text naming the key and the accepted shapes instead of zod's, so it no longer
  changes with a zod release (bug-441). **A new warning**, `W_BINDING_KEY_UNUSED`, on `bindings.yaml`, names
  each `checks` or `actions` key that no token of a loaded workflow uses (a key whose token is only in a workflow the
  manifest leaves out warns too); delete or rename the key. **A decision for reads (D6):** when one workflow file declares
  neither `startable` nor `includable`, `workflow list`, `show`, `next`, `status`, `tree`, `agent list` and the MCP
  Resources `wingfoil://workflows/-/next` and `/-/status` answer, exit `0`, and carry
  `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE` in `diagnostics` (still severity `error`); every command that writes —
  `workflow start`, `end`, `finalize`, `adopt`, `rekey`, `create`, `remove`, `memory add --workflow`, `agent execute` —
  and the Resources `wingfoil://workflows` and `wingfoil://workflows/{name}` still refuse, naming the file. An open
  instance's own workflows at its start commit are read the same way. (task-407, bug-293, bug-305, bug-441, bug-421,
  bug-436, bug-482)
- `workflow start` prints `started <workflow> as <plan id>` and no longer calls the plan `(active)` beside the next line's
  `is draft`. The `memory add` that `workflow next` and `workflow show` offer has no `--tags` operand when the action declares
  an empty `tags`, in the console and in the JSON `argv` alike, where it was `--tags <tags>`. The console quotes the first word
  of a command when it holds `=` or is a word a shell reserves (`'A=1' emit x`, `'if' x`), so a pasted command runs the
  program it names; the JSON `argv` keeps the word as it is. (task-410, bug-580, bug-582, bug-584)
- A state machine may declare a **side state** outside its `sequence`, `side: { parked: { from: active } }`: `memory
  park` enters it from its `from` state and the new `memory resume <id> --reason` (CLI command 43, MCP Tool
  `memory.resume`) leaves it back, committing `wf(<type>): resume <id> [parked → active]`. The scaffolded `plan` declares
  `parked`. A run whose plan is parked is not open: `workflow next`, `end`, `finalize`, `adopt`, `rekey`, `tree` and
  `memory add --workflow` refuse it with `workflow is parked: <id>` and the resume command, `workflow status` lists it under
  `parked workflows`, and `workflow end` still closes `active → done` after the resume. A project whose own `plan` places
  `parked` on its `sequence` keeps working but gets `resume` only once it moves to `side:`. `workflow end` finalizes only
  into the last `sequence` state (`bug-334`). A release in `planning` is now approved with `memory approve`, with the
  approver-role check and the `Reason:` contract (`bug-506`). (task-402, dl-224, bug-334, bug-506)
- `workflow rekey --from <workflow> --to <workflow>` follows a renamed workflow: the instance is deduced against the new
  name and its earlier records read under it. `workflow adopt --plan` lists every step that lacks its creation, whatever
  its `produces` shape, and a candidate an adoption alone would not complete is listed with `missing` and the
  single-form command. (task-397, bug-424, bug-426)
- A Memory transition refuses an id that two or more files committed at `HEAD` declare, naming every file; refuses an edit
  `git status` does not show (`assume-unchanged`, `skip-worktree`, `core.ignoreStat`); undoes its own commit when a hook
  makes it carry more than its declared change; reports an unreadable document once per (blob, path) whatever the read
  order; and finds its element by the files whose text holds the id, not by reading every committed blob.
  (task-393, bug-503, bug-494, bug-512, bug-211)
- `directive assign`, `workflow create` and `workflow remove` refuse a `roles.yaml` or `workflows.yaml` that exists and
  cannot be read as the read commands do (`.wingfoil/<file> cannot be read: permission denied`, exit `1`, never the host
  path); a tool write raises the `version:` YAML reads, whatever its spelling (`1e1` becomes `10.1`), and refuses, with
  nothing written, a spelling it cannot raise in place (a tag, an anchor used elsewhere, a flow mapping, an indented root, a
  merge key); a `version:` line inside a string is never edited. One deduction snapshot lists the tree once and reads its
  configuration in one batch. The warning for a key a schema does not declare reads `unknown field(s) kept but not used`
  instead of `ignored`, since `dna show` and `wingfoil://dna/{section}` read it as written: a script that searches stderr
  for `unknown field(s) ignored` stops matching. (task-400, bug-454, bug-425, bug-297, bug-605)
- The built-in adapters declare `mcp.max_read_bytes`: `claude-code` 49,152 and `codex-cli` 32,768, found by a by-hand pass
  on 2026-12-19, so the 32,768-byte session page fits under both. (task-392, bug-573)
- The governance check judges a merge whose subject is a `workflow:` record and that carries an `Approver:` line; the sync
  citation's short form comes from the type's `id_pattern`; only the `bug:` field of a rejected document links a sync
  citation; `scripts/check-governance.cjs` reads brackets through `parseBracketHops`; `lint-claims` reads notes headings
  with a suffix; the readers of one path's `git log` pass `--no-follow`, so `log.follow=true` no longer drops merges.
  (task-398, bug-564, bug-565, bug-566, bug-553, bug-563, bug-560)

- An open workflow started with `workflow start` is deduced against the workflows it started with, not `HEAD`'s: a
  commit that renames a workflow, inserts a phase or adds evidence no longer moves the progress of a run already open,
  or leaves it `W_INSTANCE_WORKFLOW_UNKNOWN`. `workflow status` shows `workflows: as of <commit>` for such an instance,
  and a start configuration that no longer loads is deduced against `HEAD`'s with `W_INSTANCE_CONFIGURATION_UNREADABLE`.
  The approver moves a run to the new workflows with the new `workflow rekey <ref> --move --reason <text>`. (task-396,
  bug-388)
- The MCP Tool descriptions of `memory approve`, `reject`, `amend` and `workflow rekey` read `(mutating; approver only: a
  call through MCP never succeeds, E_AGENT_CONTEXT)`; `workflow finalize` and `workflow adopt` say the same of the calls
  that need the approver. `scripts/check-mcp-registration.cjs` says a build "cannot be shown to be built from this
  checkout" when its stamp is refused, and one function (`src/core/loader-error.ts`) maps the loader's failures to a
  refusal. (task-404, bug-558, bug-561, bug-575)
- `scripts/check-mcp-registration.cjs` (`npm run check:mcp`) gives each of the two servers 60 s to answer, not 20 s, so a
  loaded machine fails it less easily; a server that hangs is still refused, with the limit named. (task-433, bug-601)
- `memory history` prints a UTC timestamp as `+00:00` whatever git is installed; with git 2.56 it printed `Z`. This repository's
  lockfile no longer resolves the `cross-spawn`, `hono` and `@hono/node-server` versions with known advisories, one of them
  critical; the version ranges of the published package do not change. (task-432, bug-608, bug-609)

- `memory add`, the Memory transition verbs and `agent execute` refuse a Memory type `path` or `paths.runs` that lies in
  `.git/`, a `built-in/` directory or `.wingfoil/run/`, at exit `1`, naming the key and writing nothing. The state dump
  covers only the files git tracks, never `.wingfoil/run/`. A failed batched `git cat-file` reports git's own text, not
  `EPIPE`. (task-399, bug-279, bug-545, bug-509)

### Upgrading from 0.3.2

- `memory add` and `workflow start` bound the `{slug}` of a new id at 40 characters, cut at a word boundary (the whole
  title stays in `title`; ids already written do not change), so new ids are shorter and two long titles that start
  alike can give one slug. A title whose first word is over 40 characters is refused at exit `2`, a file or folder name
  over 255 bytes at exit `1`, and a `{n}` counter ignores a number above 9999999 (an earlier `{date}`). A type may
  declare `references` in `memory.yaml`: a `--set` value for that field must name a committed element of the
  referenced type, so `--set release-line=v9` is refused when no release-line has that version. Release-health G02
  leaves a `wf()` commit with no body out of its share (catalogue version 3). (task-395, bug-215, bug-229, bug-277,
  dl-189)
- An edit to a workflow no longer reaches the runs already open: run `workflow rekey <ref> --move` for each one that
  should follow it. (task-396)
- A malformed `memory.yaml`, `dna.yaml` or `workflows.yaml` manifest reports `E_INVALID_MEMORY_YAML_SCHEMA`,
  `E_INVALID_DNA_YAML_SCHEMA` or `E_INVALID_WORKFLOWS_YAML_SCHEMA` for a shape failure, and `E_INVALID_STATE_GRAPH` for
  a state-machine rule (a `gates`, `waiting`, `returns` or `limits` state outside `sequence`), instead of
  `E_VALIDATION`, in `--format json` too; a script that matches `E_VALIDATION` for these files stops matching.
  `memory submit` and `memory amend` refuse a value outside the set a type declares in `template.frontmatter.values`
  (`value not allowed on submit: kind "bogus" (allowed: feature, fix)`); a `values` key that is not a mapping of
  non-empty string lists, ignored until now, fails the load.
  (task-394, bug-195, bug-205)
- `directives list`, `memory search`, `workflow list` and `agent list` print one compact record per item, in `json`
  and `yaml` too: `directives list` `id`, `title`, `assignment`, `precedence`; `memory search` `id`, `status`, `title`
  (and `unverified` under `--verify`); `workflow list` `name`, `startable`, `executableNow`; `agent list` the fields
  its console line prints. A script that reads another field passes the new `--full`, which prints the 0.3.2 record,
  `directives list` adding `precedence` (`applies` or `shadowed`, the file in force for its id). The new
  `directive show <id>` prints the one directive file that applies for an id, with its text. `memory search --type`
  refuses a type `memory.yaml` does not declare, the empty value included, at exit `2`, naming the declared types. A
  left-out Memory document's `W_MEMORY_UNREADABLE` warning reads `left out <file>: <reason>`, unless its frontmatter
  does not parse, which keeps `unreadable frontmatter in <file>: <reason>`. (task-371)
- The MCP server lists a new Resource, `wingfoil://session/<role>`: the role's directives, the text of the
  `<role>-session` Prompt without arguments. A session Resource above 32,768 bytes is now read in pages, each ending
  with a line naming the next page's URI, so a reader of the execution context on a large repository gets page 1 first;
  an adapter may declare `mcp.max_read_bytes`, and `agent execute` warns when a page is larger. (task-369)

## [0.3.2] - 2026-11-02

A patch of the 0.3 line, mostly fixes: clearer errors for configuration files that cannot be read or are malformed,
`directives list` and `directive remove` that tell the truth about what is bound and committed, warnings
`agent execute` used to drop, and `init` scaffolds that show the fields WingFoil's own records use. It also adds one
small feature, against the usual rule that a patch adds none: commands that take an element id accept a short
reference (*Added* below). A project initialised by 0.3.1 keeps working; *Upgrading from 0.3.1* lists the few inputs
0.3.2 now refuses or treats differently.

The test results of the published build — the suites by kind, their counts and the coverage totals — are
attached to the release as
[`test-results.md`](https://github.com/wingfoil/wingfoil/releases/download/v0.3.2/test-results.md).

### Added

- Short element references. `memory history`, `submit`, `approve`, `reject`, `amend`, `deprecate` and `park`, and
  `--element` of `workflow start`, `workflow adopt` and `agent execute`, accept `<type prefix>-<n>` (`task-1` names
  `task-001-my-first-task`; the number is compared by value and never read as a prefix, so `task-33` is not
  `task-330`) or a unique prefix of the full id. A reference matching several elements is refused with `error:
  ambiguous reference: <ref> matches <N> elements` and every full id, exit `1`, nothing written. Outputs and commits
  carry the full id. (task-332)

### Changed

- `wingfoil init` commits with the subject `chore(wingfoil): initialize .wingfoil/ with the <Template> template`;
  0.3.1 ended it with ` (P5.1.1)`. (task-321, bug-409)

### Fixed

- A configuration file that exists but cannot be read is named relative to the project root, with its cause (`cannot
  be read: permission denied`, `is a directory, not a file`), on the CLI and the MCP server; 0.3.1 printed Node's raw
  error with the absolute path. (task-309, bug-251)
- A directive file missing a required header field is refused with `invalid directive: missing required field
  '<field>'`. (task-309, bug-025)
- `wingfoil directives list`: without a `roles.yaml`, `--role` no longer warns that the role has no directives
  assigned; a binding that names a missing directive is warned about without `--role` too; a `roles.yaml` that exists
  but cannot be read is refused (exit `1`) instead of listing nothing. (task-310, bug-199, bug-411, bug-455)
- `wingfoil directive remove` looks the directive up as committed at `HEAD`: a directive file no commit records is
  unknown, and one deleted or edited on disk without a commit is refused, naming it. 0.3.1 read the working tree.
  (task-311, bug-108)
- `dna set` and `dna update` keep a tab before an inline comment; an extra `paths` category (a list of paths) loads
  without an unknown-field warning. (task-312, bug-255, bug-316)
- A committed `memory.yaml` whose type `path` is absolute or holds a `.` or `..` segment, or whose `id_pattern` is
  malformed, is refused by every command that reads it, before anything is written. `memory history` reports a past
  revision written in a newer element format as unreadable instead of reading its status. (task-313, bug-216, bug-360,
  bug-262)
- `memory search --type <type>` and the MCP Resource `wingfoil://memory/{type}` warn only about the unreadable files
  that type could hold; 0.3.1 warned about every type's. (task-314, bug-283)
- `wingfoil help memroy` gets the same `hint: did you mean "memory"?` as `wingfoil memroy`, exit `2`; `wingfoil help
  help` prints the help command's help, exit `0`. (task-315, bug-115, bug-116)
- A `.git/config` git cannot parse is reported as `could not read git configuration: <git's message>`, not as a
  missing git identity. (task-324, bug-379)
- `E_WORKFLOW_INCLUDE_UNRESOLVED` names the include, the workflow name to write instead, and, for a file path, the
  upgrade section of the user guide. (task-325, bug-394)
- `wingfoil agent execute` with a step (`--next`, `--workflow`, `--step`) prints the workflow deduction's diagnostics
  as `warning:` lines, one per distinct diagnostic, before any refusal; 0.3.1 dropped them. A run log committed as a
  symbolic link is skipped with `W_RUN_LOG_SYMLINK` by `agent list`, `agent show`, `agent execute` and the MCP server,
  instead of being refused as not JSON. (task-330, bug-339, bug-354)
- `wingfoil init`'s `dna.yaml` shows commented `team.members` and `paths.health` examples with the command that adds
  each, and the comments of its configuration files no longer name WingFoil's internal requirement and feature ids.
  The Memory templates of `adr`, `bug`, `decision-log` and `tech-spec` carry `contributor`, `credit` and
  `reported_by`, and the `release` template carries `backlog_committed`, `waves` and a `## Scope changes` table.
  (task-321, bug-393, bug-338, bug-350)
- The case study shows the release-health figures of v0.1, v0.2, v0.3 and v0.3.1. (task-322, bug-432)

### Upgrading from 0.3.1

Nothing needs migrating. Inputs 0.3.2 handles differently:

- A `memory.yaml` type `path` that is absolute or holds `.` or `..`, or a malformed `id_pattern`, is now an
  `E_VALIDATION` error for every command that reads `memory.yaml` (the Memory, workflow and agent commands); fix the
  pattern and commit. (task-313)
- An extra `paths` category in `dna.yaml` must be a list of strings; 0.3.1 accepted any value with a warning.
  (task-312)
- `directive remove` acts only on a committed directive: commit a new directive before removing it. (task-311)
- A short reference that 0.3.1 refused as `document not found` now acts on the element it names: run the command with
  `--dry-run` first to see the full id. (task-332)
- Exit codes and output a script may match: `wingfoil help help` exits `0` (0.3.1: `2`); `directives list` exits `1`
  on a `roles.yaml` it cannot read (0.3.1: `0`, nothing listed); `agent list` skips a run log committed as a symbolic
  link with a warning (0.3.1: exit `1`); `init`'s commit subject has no ` (P5.1.1)`. (task-315, task-310, task-330,
  task-321)
- Existing projects are not rewritten: the new scaffold examples and template fields can be copied from a project
  `wingfoil init` creates in an empty repository. (task-321)

### For contributors

These change how WingFoil itself is developed, not how it behaves in your project.

- The patch line's rules: how a patch takes an element filed on `main`, the pinned build per line, and
  `release-publishing`'s last phase, `merge-forward`, which merges a patch's `release/X.Y` into `main` after the tag;
  the post-publish wait reads the npm tarball, and `publish` names the test run it checks. (task-305, bug-429,
  task-306, bug-428, bug-433, bug-405)
- `release-health` settles a patch's proposals as pending; its measure names the failing npm script and follows
  renames, runs its tools without jest's agent variables, and documents `n -d exec` with a writable `N_PREFIX`.
  (task-307, bug-443, task-320, bug-357, bug-385, bug-407)
- The governance check verifies the `Approver:` authority of `workflow:` records and flags a `WingFoil-*` trailer
  outside the final paragraph; the control-character gate covers bidirectional and C1 controls, and spec-007's
  secret-pattern table is pinned to the code; `lint-claims` says what it read; the staging transcript check reads
  every line; the e2e smoke reports the workflow read counts; `integration-branch --check-head` exits `2` when git
  cannot read `HEAD`, and a minor's version must be `vX.Y`. (task-328, bug-391, bug-444, task-317, bug-246, bug-247,
  bug-330, task-326, bug-382, task-327, bug-404, task-319, bug-386, bug-387)
- The test suite builds `dist/` atomically, isolates its git fixture and npm, sweeps fixtures of killed runs, and pins
  more contracts (the context golden payload, `mcp.template`, the vision version entries, the case study's figures,
  the release kind rule). `selectWorkflowInstance` answers `unknown workflow` for a reference that names none; the
  unused internal `setDnaValueInText` is removed; the MCP registrar's module comment names the Resources it lists.
  (task-308, bug-066, bug-278, bug-208, bug-336, task-316, bug-207, bug-209, bug-271, task-318, bug-266, task-329,
  bug-373, bug-431, task-322, bug-383, bug-384, task-331, bug-445, task-323, bug-358, bug-396, task-312, bug-254)
- The off-frontier `--step` refusal carries the frontier in its result's `details` (the library API; the CLI does not
  print `details` yet). (task-330, bug-340)

## [0.3.1] - 2026-10-27

A patch of the 0.3 line. Elements created before a project used workflows can now be counted as created by a
workflow step, and an open workflow follows a renamed phase. A check a person confirms can be declared as such.
Projects initialised by 0.3.1 get workflows the engine can guide. A project initialised by 0.3.0 keeps working
unchanged; to get the guided workflows, see *Upgrading from 0.3.0* below.

The test results of the published build — the suites by kind, their counts and the coverage totals — are
attached to the release as
[`test-results.md`](https://github.com/wingfoil/wingfoil/releases/download/v0.3.1/test-results.md).

### Added

- `wingfoil workflow adopt <ref> [--step <key>] [--element <type:id>] --reason <text>` records that an existing
  element, added without `memory add --workflow`, counts as created by a step of an open workflow: one commit that
  changes no file. `--plan` writes nothing and proposes the adoptions of the steps that wait only for the element they
  create; `--plan --apply` (approver only) writes them, one commit per step. (task-294, task-293)
- `wingfoil workflow rekey <ref> --from <workflow>.<phase> --to <workflow>.<phase> --reason <text>` (approver only)
  remaps an open workflow's records from a renamed phase to its new name, so the renamed step does not wait again
  for work already done: one commit that changes no file. (task-295, task-293)
- A check in a workflow file may be bound `manual: true` in `workflows/bindings.yaml`, for a condition a person
  confirms: it raises no `W_WORKFLOW_UNBOUND_TOKEN` warning. 0.3.0 refused such a file with
  `E_VALIDATION … expected array`. (task-298)

### Changed

- Every command that writes a configuration file raises its `version:` by 0.1, read as a number (`1.9` → `2.0`):
  `dna set`, `add`, `update` and `remove` raise `dna.yaml`'s, `directive assign` raises `roles.yaml`'s, and
  `workflow create` and `remove` raise `workflows.yaml`'s. A write that changes nothing makes no commit. (task-299)

### Fixed

- `wingfoil workflow finalize --dry-run` without `--format` printed
  `error: Cannot read properties of undefined (reading 'workflow')`; it now prints the commit it would make, as
  every other `--dry-run` does. (task-295)
- `wingfoil init` scaffolds workflows the engine can guide: their phases name the role that performs them, the
  ingest and delivery phases declare the Memory actions and the evidence that completes them, and `dna.yaml` shows
  a commented `team.agents` example. With 0.3.0's scaffold, `workflow next` printed `role: (none)`, and
  `workflow finalize` alone completed `sw-life-cycle`. (task-296, bug-400)
- `COLLABORATION.md` documents the consumer feedback notes: their format, the feedback inbox a repository declares,
  and the sync points. (task-297, bug-408)
- A workflow file whose phase `cadence` holds an unknown key is refused at `cadence` with the message naming its
  shape and the key again; with `zod` 4.6, which a fresh install of 0.3.0 resolves, it got zod's bare
  `Unrecognized key` message instead. (task-304, bug-415)

### Upgrading from 0.3.0

- Nothing breaks. To get the guided workflows (described in §7 of the user guide) in a project initialised by 0.3.0 or earlier,
  copy the files under `.wingfoil/workflows/custom/` from a project `wingfoil init` creates in an empty repository
  (with the same template), then commit (§12 of the user guide).

### For contributors

These change how WingFoil itself is developed, not how it behaves in your project.

- Git conventions: the merge forward of a release line into `main` after its tag (§1), and a pre-push hook that
  bases a new branch on the line it was cut from (§9); release-health and release-planning name the release's
  integration branch. (task-290, task-291)
- The Claude agent may also run as `facilitator`. (task-292)
- The retrospective's `explore` reads the release-health reports of the patches released since the previous
  retrospective. (task-300)
- This repository's own records were made readable by the engine: the six v0.1 phase plans gained their
  frontmatter, the specification phases declare `produces:`, `minor-v0.3` declares its waves and its tasks their
  wave, and 17 prose checks a person confirms are bound `manual: true`. (task-301, bug-389, task-302, task-303)
- The repository's lock moved past the advisories `npm audit` reports in `zod`, `body-parser`, `fast-uri`,
  `ip-address` and the dev-only `handlebars` and `markdown-it`, so CI's dependency audits pass again;
  `package.json`'s ranges are unchanged and already admit the fixed versions. (task-304, bug-415)

## [0.3.0] - 2026-10-19

The Project Workflow release. WingFoil now deduces where every started workflow stands from the Memory
committed at `HEAD`, names the next step and who must take it, routes approvals to the approver, launches
an AI agent on a Memory element through a declared adapter and records the run. Every commit it writes
names the build that wrote it. No workflow step is executed for you: people and agents carry out the
steps. A project initialised by 0.2.x needs one edit before its workflow commands work: see *Upgrading
from 0.2.x* below.

The test results of the published build — the suites by kind, their counts and the coverage totals — are
attached to the release as
[`test-results.md`](https://github.com/wingfoil/wingfoil/releases/download/v0.3.0/test-results.md).

### Added

#### Workflows

- `wingfoil workflow next [<ref>] [--assigned-to <who>]` prints the next step of an open workflow: its
  verb, role, element, directives and bindings. `wingfoil workflow status [<ref>]` prints every open
  workflow, its pending approvals and who they are routed to, and the documents waiting at a gate as
  "human needed" lines. Both deduce the state from Memory as committed at `HEAD`, including
  `iterate_over`, optional and archived phases, and re-entry after a reject or a park. (task-216,
  task-225, task-198, task-202, task-203)
- `wingfoil workflow start <name> [--element <type:id>] [--title <t>] [--set phase=|scope=]` records a
  run as a `plan` element (`add` + `submit`) and prints its first step; `wingfoil workflow end [<ref>]`
  moves a complete run to `done`. `wingfoil init` installs the `plan` type and its template. (task-217)
- `wingfoil workflow finalize [<ref>] [--step <key>] [--reason <text>]` records that a step nothing else
  completes is done, as an empty commit with phase-record trailers; a phase with `approval:` needs the
  approver and a reason. (task-226)
- `wingfoil workflow create <name>` writes a custom workflow with one phase and includes it in
  `workflows.yaml`; `wingfoil workflow remove <ref>` deletes a custom workflow unless another workflow
  includes it or an open run uses it. (task-211)
- `wingfoil workflow show <ref>` prints one workflow resolved: its phases, roles, directives, actions,
  checks and included workflows. (task-204)
- `wingfoil memory add --workflow <ref> [--step <key>]` links the new element to a step of an open
  workflow, so the step counts it as created by that step. (task-227)
- Workflow files may declare `startable:` / `includable:` (`kind:` stays accepted as their alias), phase
  `mode`, `distinct_from` and `cadence`, typed `produces` entries (`{ type, path }`), selections,
  `awaits`, collections, and an optional `.wingfoil/workflows/bindings.yaml` that binds the project's
  tokens. A workflow file that uses `{ type, path }` is refused by 0.2.x. (task-175, task-185)
- Workflow commands check the workflows against `memory.yaml`, `dna.yaml` and the role set at `HEAD`: an
  undefined role or Memory type, also in typed `set_state` / `sync_state` actions and in a selection's
  `where.type`, is reported (e.g. `E_WORKFLOW_ELEMENT_TYPE_UNKNOWN`). (task-194, bug-150, task-264,
  bug-282)

#### Agents

- `wingfoil agent execute` launches an AI agent CLI on one Memory element through an adapter declared in
  `.wingfoil/agents/`: `--element`, `--role`, `--agent`, or `--next` / `--workflow <ref>` /
  `--step <key>` to take them from a workflow's next step. It assembles and validates the element's context and
  refuses every bad case before anything is spawned, writes nothing to stdout, forwards `SIGTERM` and
  `SIGHUP`, and records the run as one JSON Lines line under `paths.runs`, committed as
  `agent: record <run-id>`. (task-218, task-228, task-235, task-176, task-177, task-206)
- `wingfoil agent list [--past|--waiting] [--element <type:id>] [--phase <name>]` lists the recorded
  runs and the workflow steps waiting for an agent, as committed at `HEAD`. (task-240)
- `wingfoil agent show <run-id>` prints one recorded run and the commit that added it. (task-220)
- `wingfoil init` installs the built-in `claude-code` and `codex-cli` adapters under
  `.wingfoil/agents/built-in/` (protected, schema-checked and secret-scanned before writing), with an
  empty `.wingfoil/agents/custom/` for your own. (task-196, task-236, task-237)
- `dna.yaml` gains `team.agents[].adapter` and an optional `team.agents[].email` (`dna add` / `dna
  update --entry-adapter`), and the `paths` categories `runs` (the agent run log; `init` declares
  `docs/runs/`) and `health` (not scaffolded). (task-138, task-256, bug-240, task-222, bug-299)

#### Memory

- `wingfoil memory amend <id> --reason <text>` records an uncommitted correction to a document without
  changing its state, as an approver-gated `wf(<type>): amend` commit. `memory.yaml` declares per type
  whether it is `amendable`; the `init` scaffold makes every type but `release-line` amendable.
  (task-127, task-158)
- `wingfoil memory park <id> --reason <text>` returns a started element along a `returns:` edge its
  state machine declares. A state may also declare a WIP `limits:` count: entering a full state is
  refused, naming the holders, counted across every branch; `reject` and `park` are exempt. (task-180,
  task-274)
- Approving an element whose `supersedes:` names another moves that element to `superseded` in a second
  commit, on types whose state machine declares the edge. (task-162)
- `--dry-run` on every command that writes a commit except `init`: it prints the commit the command would
  make (subject, paths, diff), writes nothing and exits `0`, or exits with the refusal's code. (task-210,
  bug-217)
- `wingfoil memory history` reads the `amend`, `park`, `start`, `finalize` and `sync` operations, and a
  transition bracket that chains several states. (task-126, bug-155)
- A required frontmatter field may hold `"n/a — <reason>"` where `memory.yaml` lists it under
  `template.frontmatter.not_applicable_allowed`, and an explicit `[]` on a field listed under
  `template.frontmatter.lists`; `template.frontmatter.exempt` names documents that need not carry a
  field. (task-168, bug-147, task-279, bug-342)
- `memory add` fills the `{date}` (UTC `YYYYMMDD` of the add commit), `{author}` and `{n:N}` id tokens;
  `--set date=` and `--set author=` are refused with exit `2`. (task-163, bug-158, bug-176, bug-033,
  bug-157)
- A directive may declare `scope:`; `directives list` reports a directive whose scope disagrees with
  `roles.yaml`'s `global:` list, and no longer warns that `scope` is an unknown field. (task-144,
  bug-109, bug-113, bug-148)

#### Every command

- Every commit WingFoil writes ends with a `WingFoil-Version: <semver> (<sha>)` trailer; `wingfoil
  --version` prints `<semver> (<sha>)`, and `memory history` reports it. (task-192, bug-051)
- Every configuration file, workflow file, directive and Memory template declares a `format:` (`init`
  writes `format: 1`; an absent key reads as 1). A file or Memory element written in a newer format is
  refused with `E_INVALID_FORMAT … this WingFoil reads up to format 1: upgrade WingFoil` (exit `1`).
  (task-251, task-257, bug-241, bug-243)

#### MCP server

- The Resources `wingfoil://workflows/-/next` and `wingfoil://workflows/-/status`, the Resource template
  `wingfoil://session/{role}/{element}/{state}`, and optional `element` / `state` arguments on every
  `<role>-session` Prompt, which then return the element's assembled context at that commit. Resource
  reads carry a `warnings` array. (task-239, bug-258, bug-259, bug-292, task-195, bug-231, bug-263,
  task-255, bug-232, bug-233, task-236)

#### Documentation and distribution

- A documentation site with the API reference and an `llms.txt` index, now the package's `homepage`.
  (task-234)
- The README shows badges and a terminal demo driven by a self-checking example; a comparison page and
  a dogfooding case study. (task-224, task-246)
- A contributing guide, a code of conduct, a security policy, and issue and pull-request templates.
  (task-214)
- Each release gets a GitHub Release with its changelog section, its test results and its coverage.
  (task-229, task-244)
- WingFoil is published to the MCP Registry from CI; a version lower than the highest published one is
  tagged `latest-X.Y` rather than `latest`; a `glama.json` supports the Glama directory listing.
  (task-238, bug-060, bug-173, bug-174, task-266, task-157)

### Changed

- **Breaking:** a phase `include:` is a workflow **name** that must resolve to an includable workflow; a
  file path is refused. A project initialised by 0.2.x keeps `include:
  workflows/custom/scrum-delivery.yaml` in `sw-life-cycle.yaml`, and its workflow commands now fail with
  `E_WORKFLOW_INCLUDE_UNRESOLVED` (exit `1`) until the path is replaced by `scrum-delivery` (the Kanban
  scaffold likewise). Workflow diagnostics are one ordered array. (task-136, bug-144, bug-145)
- **Breaking:** `wingfoil workflow list` lists the workflows you can run now (`--all` for every one) as
  `{baseline, workflows: [...], diagnostics: [...]}` read at `HEAD`, no longer the raw manifest. (task-204, bug-281)
- **Breaking:** every command refuses an operand beyond the one it declares, with exit `2`, before
  reading or writing anything (`dna show project extra` exited `0` in 0.2.2; `init extra` and `mcp
  extra` too). (task-129, bug-131, bug-171, task-165, bug-179)
- **Breaking:** in a git repository with no `.wingfoil/`, `wingfoil mcp`, `directives list` and the other
  commands that read the configuration fail with `WingFoil not initialized … run 'wingfoil init' first`
  (exit `1`); 0.2.2 started the server and printed an empty directive listing with exit `0`. A dangling
  or unreadable entry under `.wingfoil/directives/` is skipped with a warning naming it, no longer a raw
  `ENOENT`. `tools/list` answers `[]`. (task-174, bug-035, bug-151, bug-184, bug-237, task-143,
  bug-125, bug-154)
- **Breaking:** every Memory transition is decided from the element's status and document committed at
  `HEAD`, not the working tree. A document created by hand and not yet committed can no longer be
  submitted: 0.2.2 exited `0`, 0.3 exits `1` with ``error: document not found: <id> — <path> is not
  committed at HEAD, … register a new element with `memory add`, then retry.`` A document deleted in the
  working tree is refused with a restore hint. (task-247, bug-187)
- Refusal messages have one shape: a missing operand reads `error: missing required argument: <id>` with
  the usage on a `hint:` line, an unknown command's suggestion is a `hint:` line, a missing configuration
  file reads `.wingfoil/<file> is missing: …`; error `details` (e.g. the offending file) are printed on
  every surface, and parse errors honour `--format`. Scripts matching 0.2.2's stderr text must be
  updated. (task-179, bug-104, bug-168, bug-180, bug-198, bug-226, bug-245, task-130, bug-114, bug-123)
- An illegal transition names the attempted move, with `(none)` as the target when the verb has no edge
  from that state, and a reason line (`illegal transition draft -> (none) for type 'task'`). (task-181,
  bug-165)
- `memory submit` still commits your uncommitted edits to the element, and now says so: the commit body
  names the content it carries (`Carries content: …`). The templates' comments describe `add` and
  `submit` as they behave. (task-209, bug-146, bug-219)
- The approver identity is read once, with git's own precedence (`GIT_AUTHOR_*` first), and used for the
  authority check, the `Approver:` line and the commit author. Before anything is written, the identity
  check refuses a set but blank `GIT_AUTHOR_*` / `GIT_COMMITTER_*` variable and a name or email containing
  `<`, `>` or a control character, which 0.2.2 committed. The library's attribution audit
  (`isValidAttribution`) no longer accepts an identity on a reserved domain (`.invalid`, `.example`,
  `.test`, `.localhost`). (task-132, bug-142, bug-149, bug-153)
- A `--reason` containing a control character other than tab or newline is refused with exit `2` naming
  it; a line starting `WingFoil-Version:` is reserved like `Approver:` and `Reason:`. (task-166)
- `dna set`, `dna add`, `dna update`, `dna remove` and `directive assign` edit `dna.yaml` / `roles.yaml`
  in place and keep their comments; when they cannot, they refuse unless `--force`, which rewrites the
  whole file and warns on stderr. Warnings of a successful command go to stderr (and to the MCP result),
  never to stdout. (task-193, bug-019, bug-126, task-169)
- `memory add` allocates `{n}` from the highest number on every branch and in every folder the type's
  path can resolve to, so it no longer reissues an id after a gap. (task-128, bug-087, bug-162)
- `dna.yaml` refuses a `team.agents` entry with a blank `name`, an `email` the attribution audit would
  reject (reserved domains, git's `.(none)`), or an `adapter` without an `email`. (task-260, bug-261)
- A role added with `dna add team.roles` is usable at once; a duplicate is refused with `role already
  defined: <role>`. (task-149)
- `memory.yaml` refuses a Memory type named `directive`, `dna` or `workflow`; the `init` scaffold shows a
  commented `states:` example on `bug`. (task-153, bug-052, bug-053, bug-177, bug-196)
- The `init` scaffold binds the built-in `security` directive to every role. (task-133, bug-112)
- `--help` states that `--format console` prints indented JSON for now and that `--no-color` changes
  nothing yet. (task-156, bug-152, bug-203)
- Memory scans skip archived elements by default and report an unreadable file as `W_MEMORY_UNREADABLE`
  instead of failing the whole search; for library users, `filterRelevantMemoryDocuments` reports what it
  leaves out in `diagnostics`. (task-171, bug-031, bug-164, bug-188, bug-189, bug-201, task-253,
  bug-230)

### Removed

- Library entry point: `prepareMemoryTransition` is no longer exported (use `beginMemoryTransition`), and
  `dist/storage` no longer exports the unconfined `resolveMemoryPath`. (task-132, task-131, bug-122)

### Fixed

- Output piped to another program is no longer cut at 64 KiB (e.g. `memory search --format json | jq`).
  (task-249, bug-222)
- `memory history` takes a transition's from-state from the commit's parent, which corrects the
  from-states it reported on histories with merged branches. (task-278, bug-308)
- `memory history` works with `log.showSignature=true` and signed commits. (task-268, bug-291)
- A `git` that cannot be run is reported as `could not run git: <cause>`, no longer as an unset
  identity. (task-284, bug-377)
- Memory history reads no longer turn a very large history or a git error into an empty answer, and no
  longer leak git's stderr. (task-142, bug-072, bug-093, bug-097, bug-178)
- `workflow next` spawns far fewer git processes, back under its 1 s p95 budget on large repositories.
  (task-283, bug-309)

### Security

- Dependency floors raised to clear the production advisories: `js-yaml ^4.3.2`,
  `@modelcontextprotocol/sdk ^1.32.0`. (task-250, bug-223)
- `dna set`, `directive create`, `directive assign` and `init` no longer write through a symlink to a
  file outside the project root. (task-172, bug-121)
- The guard against overwriting uncommitted edits refuses a path it cannot inspect (e.g. beyond a
  symlink) instead of treating it as clean. (task-131, bug-118, bug-122, bug-124, bug-182)
- `wingfoil init` secret-scans the built-in templates before writing them, and the library's
  `initWingfoilStorage` refuses an initialised project; the scanner sees indented and `export`-ed `.env`
  lines. (task-135, bug-037, bug-038, bug-088)
- A `--set` value containing `..` can no longer place a document outside its type's folder (`memory add`,
  `workflow start`); the same task fixed the deduction inputs and the `workflow is not open: <ref>`
  refusal for a closed run. (task-281, bug-300, bug-301, bug-313, bug-325, bug-326)

### Upgrading from 0.2.x

Each item was checked on a project initialised by 0.2.2, with both versions. The user guide's
*Upgrading from 0.2.x* section gives the same list with the messages in full.

- Replace the path in `sw-life-cycle.yaml`'s `include: workflows/custom/scrum-delivery.yaml` (or
  `kanban-delivery.yaml`) with the workflow name, `scrum-delivery`, and commit: until then every workflow
  command exits `1` with `E_WORKFLOW_INCLUDE_UNRESOLVED`. (task-136)
- A script reading `wingfoil workflow list` gets `{baseline, workflows: [...], diagnostics: [...]}`; the
  phases are in `wingfoil workflow show <name>`. (task-204)
- Create Memory elements with `wingfoil memory add`. A document written by hand must be committed before
  `memory submit` acts on it: an uncommitted one is refused with `document not found: … is not committed
  at HEAD`. (task-247)
- A `memory.yaml` type named `workflow`, `dna` or `directive` now fails every Memory command
  (`E_VALIDATION types.workflow (.wingfoil/memory.yaml): type name 'workflow' is reserved: …`, exit `1`):
  rename the type. (task-153)
- `wingfoil directive assign` to a role whose list is written inline (`qa: [testing]`) exits `1` without
  `--force` (`roles.yaml cannot be updated in place; … or pass --force to rewrite the whole file`); 0.2.2
  rewrote a comment-free `roles.yaml` silently. Write the list as a block, or pass `--force`. (task-169)
- To use `workflow start` and `agent execute`, add what 0.3's `init` scaffolds: the `plan` type and
  `memory/templates/plan.md`, `paths.runs`, and `.wingfoil/agents/`. Without the `plan` type,
  `workflow start` exits `1` naming it. (task-217, task-138, task-196)
- A surplus operand is refused with exit `2` (`wingfoil memory search a b` exited `0` in 0.2.2).
  (task-129, task-165)
- `wingfoil mcp` and `wingfoil directives list` exit `1` in a repository without `.wingfoil/`. (task-174,
  task-143)
- Refusal wordings changed (a missing operand, an illegal transition, a missing configuration file);
  exit codes did not. Scripts matching stderr text must be updated. (task-179, task-130, task-181)
- `wingfoil --version` prints `<version> (<sha>)`. (task-192)
- Library users: `prepareMemoryTransition` and `dist/storage`'s `resolveMemoryPath` are gone (see
  *Removed*). (task-132, task-131)

### For contributors

These change how WingFoil itself is developed, not how it behaves in your project.

- A governance check over `wf()` commits (`npm run check:governance`) runs in CI on pushes and pull
  requests, from a tracked pre-push hook, and under branch protection, with an advisory claim lint.
  (task-167, task-208, bug-192, bug-218, bug-249, bug-307)
- CI: a packaging gate on every push and pull request (`ci.yml`, also for pull requests into
  `release/**`), the whole-project typecheck and a control-character gate, a scheduled dependency and
  lockfile check, and an OpenSSF Scorecard workflow. (task-140, task-267, task-173, bug-073, bug-185,
  task-190, bug-225, bug-238, task-160)
- Release process: a release candidate rehearsed in staging with a no-identity suite before the tag, an
  `e2e-smoke` gate that drives a fresh project from the packed tarball (fake agent included) with exact
  exit codes, a strict build-stamp and transcript check, and maintenance lines `release/X.Y` for patches
  (tag gate, version-bump baseline, workflow base branch). (task-219, task-207, bug-132, bug-133,
  bug-134, task-243, task-254, bug-235, task-282, bug-310, bug-311, bug-312, task-265, task-286,
  task-287, task-288)
- Test suite: every source file in coverage, `npm test` independent of concurrent runs, latency budgets
  measured on an idle machine (`npm run test:latency`), parity tests for documented enumerations and
  backticked names, a version-bump gate on the versioned config files, secret fixtures built at runtime,
  a fake agent for `agent execute`, and test-hygiene fixes. (task-134, bug-141, task-146, bug-095,
  bug-167, bug-181, task-154, bug-012, bug-013, bug-014, task-248, task-263, bug-276, task-285, bug-378,
  task-187, bug-206, task-151, task-183, bug-143, task-182, bug-055, bug-190, bug-228, task-200,
  bug-234, bug-242, task-145, bug-070, task-147, bug-036, task-152, bug-064, bug-065, bug-197, task-155,
  bug-046, bug-047, task-184, bug-045, bug-096, bug-194, task-189, bug-161, task-215, task-262,
  bug-273, task-280, bug-343)
- WingFoil's own configuration: new and revised directives (`git-conventions`, `wingfoil-cli`,
  `claim-evidence`, `command-baseline`, `documentation`, `testing`, `traceability`, `code-review`), the
  workflows aligned with the v0.3 schema and their first `bindings.yaml`, `dev-loop` with waves and
  declared gates, a `change-proposal` type with a `vision-change` workflow, retrospective notes and
  consumer-feedback intake, the task `kind` and the stop-the-line threshold. None of it is part of what
  `init` installs. (task-139, task-148, bug-169, bug-170, bug-175, task-150, task-161, task-164,
  bug-163, task-170, bug-166, task-178, task-191, task-197, bug-186, task-199, bug-224, task-201,
  task-205, bug-248, bug-250, task-212, bug-270, task-213, task-221, task-230, task-269, task-270,
  task-271, task-272, task-275, task-276, task-277)
- Release health: `scripts/release-health/` measures the metric catalogue v2 (git history, process
  conformance, external, build, test, coverage, latency, install, static and Memory metrics) and compares
  runs into proposals, with v0.1 and v0.2 baselines. (task-231, task-232, bug-329, task-233, bug-331,
  task-241, bug-344, bug-332)

## [0.2.2] - 2026-09-29

A patch on 0.2: `memory add` can fill every token of an id pattern, every command's `--help`
describes it, `init` names its templates and the technology shape, and the package publishes from
the `wingfoil/wingfoil` repository through npm trusted publishing.

### Added

- `wingfoil memory add --set <name>=<value>`, repeatable, gives the id-pattern or path token `{name}`
  its value and writes the frontmatter field `name`, so the id and the field agree. `{workflow}`,
  `{phase}` and `{scope}` are filled the same way. A token left without a value fails with
  `missing value for token {name}: give it with --set name=<value>` (exit `1`); a `--set` without `=`
  exits `2`. (task-110)
- A `memory.add` action in a workflow file may carry its own `id_pattern`. (task-110)

### Changed

- Every command's `--help` shows a description, its operand, a description of each option, which
  options are `(required)`, an example and the exit codes. A missing option value now reads
  `error: option '--type <type>' argument missing`. (task-120, bug-128)
- `wingfoil init` without `--template`, where it cannot ask, fails with
  `error: missing required argument: --template (one of: Scrum, Kanban)`. Running it in an
  initialised project names a real remedy: edit the files under `.wingfoil/` and commit them, or use
  the `dna` and `directive` commands. (task-119, bug-140, bug-129)
- The `dna.yaml` written by `init` shows the `{name, category}` shape of a technology entry as a
  commented example, so the required `category` is visible before the first `dna add`. (task-118,
  bug-139)
- Titles keep a `.` between two letters or digits in the `{slug}` of a new id: `"v0.2 prep"` gives
  `v0.2-prep`, no longer `v0-2-prep`. Existing ids are untouched. (task-110)
- The package metadata names the repository `wingfoil/wingfoil`. The package also carries a new
  description, 15 discovery keywords and the MCP Registry name `io.github.wingfoil/wingfoil`.
  (task-115, task-116)

### Removed

- The runtime dependencies `@anthropic-ai/sdk` and `chalk`, which nothing in WingFoil imported. A
  global install now pulls four runtime dependencies. (task-117, bug-138)

### Security

- Releases are published from GitHub Actions through npm trusted publishing (OIDC) with provenance,
  as a staged publish a maintainer approves with two-factor authentication. No npm token is stored
  in the repository or its CI. (task-113, bug-136)

### For contributors

These change how WingFoil itself is developed, not how it behaves in your project.

- WingFoil's own configuration and Memory moved to the repository root (`.wingfoil/`,
  `docs/04_memory/`), so the Memory verbs run on this repository. (task-111, bug-075; task-123,
  bug-156)
- WingFoil is developed with a pinned, published build: `npm run -s wingfoil -- <command>`, with its
  MCP server registered in `.mcp.json`. (task-112)
- WingFoil's own configuration gained a `service` Memory type and a `service-ingest` workflow, for
  external state such as the npm package and the GitHub organisation. Its bug machine also gained
  decline edges from `triaged` and `planned` to `closed`. Neither is part of what `init` installs.
  (task-124, bug-159; task-114)
- The audit that reads Memory commit subjects accepts `->` as well as `→` in a transition bracket, and
  reports a bracket it cannot parse. (task-109, bug-137)
- Coverage now measures `src/core/index.ts` and `src/mcp/index.ts`. (task-122, bug-021)

## [0.2.1] - 2026-09-28

The Project Directives release: the Memory state-transition verbs, the full Directives pillar, a
mutation surface for Project DNA, and role Prompts on the MCP server.

**0.2.1 is the first published 0.2 version.** The `v0.2.0` tag exists, but 0.2.0 was never published
to npm: the release pipeline's final publish step failed before uploading anything (bug-135). 0.2.1
carries everything listed below for 0.2.0, plus that fix.

### Fixed

- The release pipeline publishes the package tarball by an explicit `./dist-pack/…` path. npm read
  the previous relative path as a GitHub repository, so the 0.2.0 publish failed. (bug-135)

## [0.2.0] - never published

The Project Directives release: the Memory state-transition verbs, the full Directives pillar, a
mutation surface for Project DNA, and role Prompts on the MCP server.

### Added

#### Memory

- `wingfoil memory submit <id>` moves a document from `draft` to its type's post-submit state and
  records the transition as one `wf(<type>): submit <id>` commit. A later submit clears any
  `rejection_reason` left by a reject. (task-045)
- `wingfoil memory approve <id> --reason <text>` advances a document through an approval gate. The
  commit records the approver's identity (`Approver: Name <email> (role)`), the reason, and the
  `[from → to]` transition in its subject; the timestamp is the commit's own. (task-046)
- `wingfoil memory reject <id> --reason <text>` sends a document back to its type's reject target,
  records the same `Approver:`/`Reason:` trailer, and copies the reason into the document's
  `rejection_reason` frontmatter field. (task-047)
- `wingfoil memory deprecate <id> [--reason <text>]` retires a document from any state to
  `deprecated`; the file stays in place. (task-048)
- `wingfoil memory history <id>` returns the document's audit trail in chronological order: one
  entry per commit with sha, author, ISO-8601 timestamp, operation, `from`/`to` state, approver and
  reason. (task-049)
- A reason may span several lines and paragraphs; `memory history` returns it whole. (task-072)
- Only a team member holding the `approver` role in `dna.yaml` can approve or reject; otherwise the
  verb fails with `user not authorized to approve type '<type>'` (exit 1). Approval authority is bound
  to roles, never to named people, and an AI agent's `executes_as: [approver]` grants no authority.
  (task-034, task-040, task-046)
- Each transition verb validates the document's current `status` against its type's state machine
  and refuses a state the machine does not declare, or a transition it does not allow (exit 1).
  (task-036)

#### Directives

- `wingfoil directive create --name <name>` creates a custom directive under
  `.wingfoil/directives/custom/` and commits it. (task-050)
- `wingfoil directive assign --directive <id>[,<id>...] --role <role>` binds one or more directives
  to a role in `roles.yaml` and commits the change; an unknown role is refused. (task-051, task-056)
- `wingfoil directive remove <name>` deletes an unassigned custom directive and commits the removal.
  A directive still assigned to a role is refused with
  `cannot remove '<name>': still assigned to role '<role>'`. (task-052)
- `wingfoil directives list [--role <role>]` lists every directive with its role assignments
  (`global (all roles)` for global ones), plus a `warnings` list. (task-053)
- `wingfoil init` now installs six built-in directive templates under
  `.wingfoil/directives/built-in/` — `code-quality`, `testing`, `code-review`, `architecture`,
  `security`, `documentation` — next to a git-tracked `.wingfoil/directives/custom/`.
  (task-054, task-057)
- A custom directive with the same id as a built-in one takes precedence, and the shadowing is
  reported as a warning naming both files and the one in use. (task-055)

#### DNA

- `wingfoil dna add|update|remove <path> --value <v>` edit collections and lists in `dna.yaml`: add a
  team member or a role, update a field of an entry, remove an entry. `add` and `update` accept
  `--entry-<field>` options for the fields the target collection declares (for example
  `--entry-email`, `--entry-roles`). This gives the first CLI path to seed the approver.
  (task-093, bug-083)
- Path segments can be quoted, so entries whose name contains a dot are addressable, e.g.
  `wingfoil dna update 'stacks.technologies."Node.js".version' --value 24`. (task-099, bug-091)

#### Interaction layer (MCP)

- The MCP server (`wingfoil mcp`) now serves one read-only Prompt per role, named `{role}-session`,
  that embeds the role's assigned directives plus the global ones. A request for an undefined role
  is refused. (task-039, task-058, task-037)

#### Packaging

- The npm package ships an MIT `LICENSE` file and declares `repository`, `homepage`, `bugs` and
  `author`; it is published publicly with npm provenance. (task-059, task-070)

### Changed

- **Node.js 22.12.0 or later is now required** (`engines.node: ">=22.12.0"`). 0.1.0 declared
  `>=18`, which its own dependencies did not accept. (task-074, bug-023)
- **Breaking:** `wingfoil dna set` takes its value as an option — `dna set <path> --value <v>` —
  instead of a second positional (`dna set <path> <v>` in 0.1.0): the positional is always the target,
  options are attributes. (task-093)
- `wingfoil dna set <path> --value <v>` writes scalar fields only. For a collection or list it now
  answers with the `dna add|remove|update` command to use. A path that does not resolve to a declared
  field is refused instead of creating an unschema'd key. (task-093, bug-084)
- `wingfoil memory search` leaves out archived documents (`deprecated`, `superseded`) by default;
  ask for them explicitly with `--status deprecated` or `--status superseded`. (task-038, task-069)
- The MCP `wingfoil://memory/{type}` collection Resource leaves out archived documents too, so an
  agent reads the same set as a default `memory search`. (task-069, bug-010)
- Commands resolve their configuration from the last commit (`HEAD`), not from uncommitted edits:
  the state machine and type registry in `memory.yaml` (including `memory add`'s `path` and
  `template`), the role catalogue and approval authority in `dna.yaml`, and the directive inventory
  that `directive assign` and `directive remove` check. Commit configuration changes before relying
  on them. (task-090, task-091, task-095, task-096, bug-079, bug-081, bug-082, bug-085, bug-086)
- Usage errors now all exit `2` with an `error:` line: an unknown command, an unknown option, and a
  command group invoked without a subcommand (for example `wingfoil dna`). (task-101, task-103,
  bug-098, bug-103)

### Fixed

- A project created by `wingfoil init` can run every Memory transition verb: the scaffolded
  `memory.yaml` now carries a state machine. (task-071, bug-030)
- `wingfoil init` writes directive files that pass the directives schema, so `directives list` works
  on a fresh project. (task-064, bug-006)
- `wingfoil dna set` preserves comments in `dna.yaml`. (task-063, bug-004)
- Frontmatter edits made by the transition verbs keep the rest of the YAML intact (inline comments,
  column-0 comments inside sequences, values without a trailing newline). (task-047, bug-041)
- Memory commits contain only the element's own file; files you had already staged no longer ride
  into a `wf(...)` commit. (task-045, bug-027)
- `wingfoil memory history` no longer reports the commit of the type's template as an entry of the
  element. (task-089, bug-077)
- `wingfoil memory history` reports correct states for an element that was renamed, and no longer
  prints git's `fatal:` output to the terminal. (task-097, bug-080, bug-071)

### Security

- `approve`, `reject` and `deprecate` commit the status change and nothing else. If the document has
  uncommitted edits, the verb refuses (exit 1) and asks you to commit or stash them first.
  (task-088, bug-076)
- `init`, `memory add`, `dna` and `directive` commands refuse a target file that has uncommitted
  changes they did not make, so an unrelated edit cannot enter the audit trail under their commit.
  (task-092, bug-078)
- `--reason` has a declared shape: it may not be blank, and no line may start with `Approver:` or
  `Reason:`. Violations exit `2`. This stops a reason from forging an approval record, which matters
  most on `deprecate` because it writes no `Approver:` line. (task-041, task-072, bug-042)
- A reason containing git-log framing control characters can no longer fabricate a
  `memory history` entry. (task-086, bug-050)
- Memory writes stay inside the project root. A Memory directory that is a symlink leaving the
  project is refused with `E_PATH_ESCAPES_ROOT`, and a symlinked document file is not followed.
  (task-105, task-106, bug-117, bug-120)
- `wingfoil directive remove` refuses before deleting anything when the directive resolves outside
  the project root, for example through a symlinked `directives/custom/`. (task-102, bug-044)
- Built-in directives cannot be removed (`built-in directives cannot be removed`), and `init` checks
  the integrity of the built-in templates on every write path before installing them.
  (task-042, task-044, task-054, bug-018)

## [0.1.0]

The Project Memory + DNA release. It was completed but not published to npm.

### Added

#### Command line

- The `wingfoil` CLI, installed from npm as the `wingfoil` bin, with global options
  `--format console|json|yaml`, `--verbose`, `--no-color` and `--no-interactive`. (task-001,
  task-006, task-007, task-013)
- Exit-code contract: `0` success, `1` operation or validation failure, `2` usage or integrity error.
  (task-012)
- `wingfoil init [--template Scrum|Kanban]` scaffolds `.wingfoil/` (`dna.yaml`, `memory.yaml`,
  Memory templates, `roles.yaml`, workflows) in the current git repository and commits it; without
  `--template` it asks interactively. (task-029)

#### Memory

- Git-backed Memory: every document is a Markdown file whose state lives in its frontmatter, and
  every mutation is a git commit with author and timestamp. (task-003, task-018, task-019, task-022)
- `memory.yaml` declares the element types, their paths, id patterns, templates and per-type state
  machines, with a default machine for types that declare none. (task-005, task-010, task-024)
- `wingfoil memory add --type <type> --title <title> [--tags ...]` creates a document from its type's
  template and commits it. Mutating commands require a configured git identity (`user.name` and
  `user.email`). (task-014, task-020)
- `wingfoil memory search [query] [--tag] [--status] [--type]` keyword search over Memory.
  (task-021, task-023, task-008)

#### DNA

- `dna.yaml`, the Project DNA: modules, stacks (technologies and methodologies), team and roles, and
  resource paths, validated on read. (task-027, task-002)
- `wingfoil dna show [section]` and `wingfoil dna set <path> <value>`. (task-025, task-026)
- `wingfoil paths [category] [--list]` returns the resource paths by category (`sources`, `tests`,
  `docs`, `config`, `governance`). (task-028)

#### Directives and Workflow

- `wingfoil directives list` and `wingfoil workflow list`, read-only. (task-006)

#### Interaction layer (MCP)

- `wingfoil mcp` starts an MCP server over stdio exposing read-only Resources:
  `wingfoil://dna`, `wingfoil://dna/{section}`, `wingfoil://memory/{type}`,
  `wingfoil://memory/{type}/{id}`, `wingfoil://workflows`, `wingfoil://workflows/{name}`. The server
  exposes no write path. (task-009, task-011, task-016, task-030)

### Fixed

- `wingfoil --version` prints the version and exits `0`. (bug-001)
- Running outside a git repository fails with an `error:` line and the documented exit code instead
  of a stack trace. (bug-002)
- `wingfoil init` scaffolds a `dna.yaml` and `memory.yaml` that pass their own schemas, so
  `dna show`, `dna set`, `paths` and `memory add` work on a fresh project. (bug-005)
