# WingFoil CLI reference

Every `wingfoil` command in release **0.3**, one entry each. For a guided, step-by-step introduction
read the [user guide](user-guide.md); for runnable scenarios see [`examples/`](examples/).

> This reference is checked against the CLI by `test/docs/cli-reference.test.ts`: every shipped command
> has exactly one `### wingfoil …` entry below, and no entry documents a command that does not ship.
> `wingfoil --help` and `wingfoil <noun> --help` list the same surface. Since 0.2.2, each command's
> `--help` opens with the first sentence of its entry, names its argument as the entry does, and shows
> one example and the exit codes.

---

## Conventions shared by every command

### Where to run it

Run `wingfoil` from the **root of a git repository** that has been initialized with `wingfoil init`.
Outside a git repository a command fails with `error: E_NO_GIT_ROOT: not inside a git repository`; in a
subdirectory it fails with `error: E_NOT_AT_GIT_ROOT: run wingfoil from the project root` (both exit `1`).
The one exception is [`wingfoil capabilities`](#wingfoil-capabilities), new in 0.4, which reads no project and runs
anywhere.

New in 0.4: to run a command on a project from another directory, name its root with the global
`--project <dir>` — `wingfoil --project ../my-project workflow status`, or after the verb,
`wingfoil workflow status --project ../my-project`. `<dir>` is resolved against the current directory and must
itself be the git root, holding its own `.git` (a worktree's root counts); every read and write then lands in that
repository, at its own `HEAD`, the git identity and the `team.members` check of a command that writes included.
Anything else — a subdirectory, a directory outside every repository, a file or a missing path — exits `1` with
`error: E_NOT_AT_GIT_ROOT: --project is not a git root: <absolute dir>`; a blank value exits `2` with
`error: invalid flag value: --project must not be blank`. WingFoil never infers the project root: without
`--project` the current directory must be the root, even for a command that only reads, so the same command line
always acts on the repository it names or the one it is run in, never on one found by searching upwards. A tool
that drives WingFoil from elsewhere — an MCP client, an agent launch — names the root it means.

New in 0.3: a command that reads the configuration, run where there is no `.wingfoil/`, exits `1`
with `error: WingFoil not initialized (no .wingfoil/ directory at the project root): run 'wingfoil init'
first`. When `.wingfoil/` exists but lacks the file the command needs, the error names that file from
the project root — `error: .wingfoil/dna.yaml is missing: restore it from git, or re-create it (…)` —
and a file that does not validate is named the same way (`(.wingfoil/dna.yaml)`), never by its path on
your machine. New in 0.3.2: a file that exists but cannot be read is named the same way, with the cause —
`error: .wingfoil/dna.yaml cannot be read: permission denied`, `error: .wingfoil/dna.yaml is a directory,
not a file` (exit `1`).

### Argument grammar

- **The positional argument is the target** — the thing the command acts on: a document id
  (`memory submit task-001-my-first-task`), a DNA path (`dna set project.name`), a section or category
  (`dna show project`, `paths sources`), a directive name (`directive remove api-style`).
- **A command takes at most one positional**, and one document per call: to approve two documents, run
  `memory approve` twice. An operand beyond the one a command declares — or any operand, on a command
  that declares none — is refused with exit `2` before anything is written:
  `wingfoil memory approve task-001 task-002 --reason ok` →
  `error: wingfoil memory approve takes one positional <id> (got 2 positionals)`.
  New in 0.3: the four `dna` path verbs refuse it the same way, from any directory, and add
  where the value goes — `error: wingfoil dna set takes one positional <path>; the value travels in
  --value (got 2 positionals)`.
- New in 0.3: **a missing positional** is refused with exit `2` in one form for every command,
  the command's usage following on a `hint:` line:
  ```
  $ wingfoil memory approve
  error: missing required argument: <id>
  hint: usage: wingfoil memory approve <id> --reason <text>
  ```
  A missing option keeps its own form, `error: missing required argument: --title`.
- The global `--format` value is checked first: an invalid one is refused before anything else,
  whatever command it is given to (since 0.3, `init` and `mcp` too).
- **Options are attributes** — the values the command writes or filters by (`--value`, `--reason`,
  `--type`, `--role`, …).
- A **DNA path** is dotted: `project.name`, `modules.api`, `stacks.technologies.TypeScript`. A segment
  that itself contains a dot is quoted: `'stacks.technologies."Node.js"'` (quote the whole argument for
  your shell, and the segment with double quotes inside it).
- A list value is comma-separated: `--tags demo,quickstart`, `--entry-roles approver,developer`.

### Global options

Accepted by every command, except `--dry-run`, which only the commands that change the project take, and `--co-author` and `--ai-model`, which those commands but `agent execute` take:

| Option | Effect |
|---|---|
| `--format <console\|json\|yaml>` | Output format. `console` (default) is for people, `json` and `yaml` for scripts. On success, a command that only reads (`paths`, `dna show`, `directives list`, `directive show`, `memory search`, `memory history`, `memory show`, `memory types`, `memory validate`, `workflow list`, `workflow show`) prints, new in 0.4, the result `json` prints as text: one `key: value` line per field in the order `json` prints them, nested fields indented two spaces, `(none)` for an empty or `null` value, a list of values on one line (`a, b, c`), a list of records as a table with a header line, a `true` field as `✓ <field>` and a `false` one as `✗ <field>`, and each item of a `diagnostics`, `issues`, `unreadable`, `unverified` or `warnings` list after `⚠ `. Every field `json` prints is shown. The commands whose entry shows their own console text print that text instead — `capabilities`, `verify`, `agent list`, `agent show`, `workflow next`, `workflow status`, `workflow tree`, `workflow start`, `workflow end`, `workflow finalize`, `workflow adopt`, `workflow rekey`, `workflow create`, `workflow remove`. The commands that change the project (their `--dry-run` plans included) and `init` print the result `json` prints, indented by two spaces. Errors and warnings keep their `error:`/`hint:`/`warning:` lines on stderr, with no `✓`/`✗`/`⚠`. The console text may change from one release to the next: a script passes `--format json` rather than parse the default. `json` prints compact single-line JSON; `yaml` prints YAML; both write only the result — nothing else — and print the same bytes as before 0.4, except for the four listings: `directives list`, `memory search`, `workflow list` and `agent list` print, new in 0.4, one compact record per item in every format, and `--full` prints the record they printed before (see their entries). |
| `--dry-run` | New in 0.3. Show the commit the command would make, and make nothing. Taken by every command that changes the project — `memory add`, `submit`, `approve`, `reject`, `deprecate`, `park`, `amend`, `dna set`, `add`, `update`, `remove`, `directive create`, `assign`, `remove`, `workflow start`, `end`, `finalize`, `create`, `remove`, `adopt`, `rekey`, `agent execute` — after the verb (`wingfoil memory submit task-001-my-first-task --dry-run`); any other command refuses it as an unknown option (exit `2`). The command runs all its checks, then prints `{"dryRun": true, "subject", "message", "paths", "diff"}`: the commit subject, its full message, the files it would contain, and the unified diff from the last commit — and exits `0`, leaving the working tree, the index and the branch untouched. If the real run would be refused, the dry run is refused the same way, with the same exit code; the warnings the real run would print are printed too, a rewrite warning worded as a plan (`dna.yaml would be rewritten as a whole file (--force): …`). The diff is of what the commit would store — after your `core.autocrlf` or `.gitattributes` line-ending conversion — and is laid out with git's default diff settings, whatever your own git configuration says, so `git show` with a customized `diff.*` configuration can group the same changes into different hunks. It does not run git hooks, for a `memory approve` that also moves a superseded document it shows only the approve commit, and for `workflow start` only the plan's `add` commit. `workflow finalize`'s, `workflow adopt`'s and `workflow rekey`'s commits change no file, so their `paths` is `[]` and their `diff` is empty. `agent execute` prints the launch it would make instead, with no `message` or `diff`: its commit records how the agent's run ended, which cannot be known beforehand (see [`agent execute`](#wingfoil-agent-execute)). |
| `--co-author <name>` | New in 0.4. Says the command runs in an agent's session, as the `team.agents` entry `<name>`. Taken by every command that takes `--dry-run` except `agent execute`, after the verb; any other command refuses it as an unknown option (exit `2`), and a blank `<name>` is refused at exit `2` (`error: invalid flag value: --co-author must not be blank`). It is one of the agent markers (`spec-018` §1), beside the `WINGFOIL_AGENT`, `CLAUDE_CODE_CHILD_SESSION` and `CODEX_SANDBOX` environment variables, defined with any value, the empty one included (`CLAUDECODE` is not one): with any of them present, the commands that need the approver — `memory approve`, `reject`, `amend`, `workflow finalize` on an approval phase, `workflow adopt --plan --apply`, `workflow rekey` — are refused (exit `1`, `error: E_AGENT_CONTEXT: '<command>' needs the approver and does not run in an agent's session (<markers>): …`, with a `hint:` line), before anything is written. Run them yourself, from a terminal no agent started. On the other commands their commit names the agent: `Co-Authored-By: <name> <<email>>` and `AI-Model:` (see `--ai-model`) after `WingFoil-Version:`, in the same final paragraph, from the `team.agents` entry `<name>` — without `--co-author`, the entry a non-blank `WINGFOIL_AGENT` names, else the one whose `adapter` matches the session (`CLAUDE_CODE_CHILD_SESSION` → `claude-code`, `CODEX_SANDBOX` → `codex-cli`), else the first entry, said in the commit body's first line and by `warning: W_AGENT_ENTRY_GUESSED: …`. A `<name>` naming no `team.agents` entry exits `1` (`error: unknown team.agents entry …`), and so does an entry with no `email`, with nothing written; with no `team.agents` entry at all the commit names no co-author and `warning: W_NO_AGENT_ENTRY: …` is printed. Without any marker every commit is what it was before 0.4. |
| `--ai-model <id>` | New in 0.4. The model identifier the agent's `AI-Model:` trailer records. Taken by the commands that take `--co-author`, after the verb; without it the `WINGFOIL_AGENT_MODEL` environment variable's value, and without either `not-reported`. It is not an agent marker. Refused at exit `2` before anything is read: a blank value (`error: invalid flag value: --ai-model must not be blank`), a value holding a line break or another control character, tab included (`error: invalid flag value: --ai-model must be one line`), and the option given in a session no agent marker marks (`error: invalid flag combination: --ai-model needs an agent context (--co-author, or a session an agent started)`). `WINGFOIL_AGENT_MODEL` follows the same one-line rule (`error: invalid environment value: WINGFOIL_AGENT_MODEL must be one line`), and a blank one counts as unset. The value is written trimmed. |
| `--project <dir>` | New in 0.4. Run on the project rooted at `<dir>` instead of the current directory, before or after the verb; `<dir>` must itself be a git root (see [Where to run it](#where-to-run-it)). `--help` and `--version` keep their precedence: with either, the value is not checked. `wingfoil capabilities` reads no project, so it does not check a non-blank value either; a blank one exits `2` there too. |
| `--verbose` | Emit diagnostic logs to stderr. |
| `--no-color` | Disable ANSI colors. New in 0.4: the only colored output is the `✓` (green), `✗` (red) and `⚠` (yellow) of the `console` text of the commands that only read (see `--format`); `--no-color` removes the color, never the sign. Color is also off when the `NO_COLOR` environment variable is set to a non-empty value (an empty `NO_COLOR=` keeps it on), and whenever stdout is not a terminal — a pipe, a file — so what a script reads holds no escape sequence. In the text of the commands that only read listed under `--format`, a control character in a printed value — an escape, a bell, a tab — is shown as `\u` and four hexadecimal digits, such as `\u001b`, so none of their values can color the terminal or move its cursor; `verify` and `agent show` escape the same characters in every value they print, a line break included (`\u000a`), and the indented JSON of the commands that change the project escapes them too, in JSON's own notation where JSON has one. No other output is ever colored: not stderr, not `--help`, not `json` or `yaml`. |
| `--no-interactive` | Fail on a missing argument instead of prompting for it. |
| `-h`, `--help` | Show help for the command. |
| `-V`, `--version` | Print the version (top level only). New in 0.3: prints `<version> (<commit>)`, e.g. `0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)` — the commit the build was made from, as every commit it writes records it. |

### Exit codes

Every invocation ends with exactly one of three codes:

| Code | Meaning | Example |
|---|---|---|
| `0` | Success — including a search that matches nothing | `wingfoil memory search nothingmatches` |
| `1` | The request was well-formed but cannot be carried out | `wingfoil memory submit task-999-nope` → `error: document not found: task-999-nope` |
| `2` | The command line itself is wrong: unknown command, missing or blank argument, invalid value | `wingfoil memory add --type task` → `error: missing required argument: --title` |

A non-zero exit always prints one `error: <reason>` line to stderr — or, under `--format json`/`yaml`,
the object `{"error": "<reason>"}`, whichever part of the CLI refused (an unknown command or option too).
A suggestion follows on a `hint:` line (the object's `hint` field). New in 0.3: an unknown command
within two edits of a known one is answered in that form —
`error: unknown command 'memroy'` then `hint: did you mean "memory"?` — where it used to print
`(Did you mean memory?)`.
New in 0.3.2: the same holds after the help command — `wingfoil help memroy` and `wingfoil memory help
addd` get the `hint:` line — and `wingfoil help help` prints the help command's own help at exit `0`.
New in 0.4: the help command takes a command path — `wingfoil help memory add` prints what `wingfoil memory add
--help` prints; the first operand that names no command at the level reached is refused at exit `2`, as `wingfoil help
memory addd` → `error: unknown command 'addd'` then `hint: did you mean "add"?`; and `wingfoil help help` names its
path, `Usage: wingfoil help [command]` (`Usage: wingfoil memory help [command]` under `memory`).
When the refusal names a file or explains itself, indented lines follow the `error:` line, one per
finding (`<file>: <detail>`); under `--format json`/`yaml` they are a `details` array of
`{"file", "detail"}` entries beside `error`.
New in 0.4: [`wingfoil verify`](#wingfoil-verify) and [`wingfoil memory validate`](#wingfoil-memory-validate) are the
two commands that print their payload on a non-zero exit — a completed check whose verdict fails prints its report on
stdout, then its `error:` line, and exits `1` (`memory validate`: a finding, what `memory submit` would refuse).

New in 0.3: when a Memory verb cannot move a document from its current state, the line is
`error: illegal transition <from> -> (none) for type '<type>'` — the verb reaches nothing from
`<from>` — and the indented line under it says why (a gate that needs `memory approve`, a state only a
workflow moves on, the last state). 0.2.x printed, in place of `(none)`, a state the verb reaches from
somewhere else in the machine, which could read as a backward move (`planned -> triaged`).

New in 0.3: a command that succeeds can also print **warnings** — something it did that you
should know about, such as `directive assign --force` or `dna add --force` rewriting a whole file. A warning goes to stderr
only, as a `warning: <text>` line, or under `--format json`/`yaml` as one `{"warning": "<text>"}`
document per warning (under `yaml`, each closed by `...`, so a following error is a separate
document). Stdout is the same with or without warnings, so a script parsing it is not affected.

### Git side effects

Every command that changes the project writes **exactly one git commit**, authored by your git identity
(new in 0.4: `workflow start` too, the `add` of its plan, which it leaves `draft` for you to submit).
Read-only commands never commit. New in 0.3: if git refuses that commit — a `pre-commit` hook
that fails, a full disk, another git command holding the index lock — the command puts back every file
it wrote (removing the files and folders it created), and the index, as they were, and
fails (exit `1`) with `error: E_COMMIT_FAILED: git did not commit <paths>: <git's explanation> — nothing
was committed, and the working tree and the index are as they were`. A `memory add` you retry gets the
same id; 0.2.x left the new file written and staged. The commit subject is listed per command below; `wingfoil memory
history` reads the Memory ones back.

New in 0.3: every such commit ends with a paragraph naming the WingFoil build that wrote it,

```
WingFoil-Version: 0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)
```

the same value `wingfoil --version` prints: the package version, then the full commit hash the build
was made from (with `-dirty` when the build had uncommitted changes to its own inputs — the sources,
`package.json`, `package-lock.json`, a `tsconfig` or `scripts/write-build-info.cjs` — and `unknown` when the build recorded none). A commit without that line was not written by WingFoil. Read it with
`git log --format='%(trailers:key=WingFoil-Version,valueonly)'`. A commit that carries other trailers of
its own — `workflow finalize`'s phase record, the provenance records of `workflow adopt` and `workflow rekey` — writes them in that same last paragraph, before the
`WingFoil-Version:` line, since git reads trailers from the last paragraph only. The commit body is also normalized
the same way whatever your git `commit.cleanup` setting (trailing whitespace removed, runs of blank
lines collapsed, lines starting with `#` kept).

Which state a command reads depends on whether that state can stop it:

- **Commands that change the project read the configuration as committed at `HEAD`** — `memory add`,
  `submit`, `approve`, `reject`, `deprecate`, `park`, `amend`, the `dna` verbs `set`, `add`, `update`,
  `remove`, and `directive assign`. If you edit `dna.yaml`, `memory.yaml` or `roles.yaml` by hand,
  commit it before running the command that depends on it — otherwise the command fails and says the
  change is not committed.
- **Read-only commands read the working tree** — `dna show`, `paths`, `directives list`,
  `memory search`, `memory history`, and the MCP server's Resources. They show what
  is on disk, uncommitted edits included: a draft you have not committed is exactly what
  `memory search` should find. So `memory add --type <t>` can refuse a type your working copy of
  `memory.yaml` declares, while `memory search` searches the documents that same working copy
  declares — the type is on disk and in no commit; commit `memory.yaml` and the two agree.
- **`workflow start` and `workflow end` read `HEAD`** like the other commands that
  write: the workflow files, `memory.yaml`, the element and the open workflows.
- **`workflow create` and `workflow remove` read `HEAD`** too: the workflow files, and
  for `remove` the workflows that include it and its open instances. `create` also looks at the disk for a
  file already at the path it would write.
- **`agent execute` reads `HEAD`** like the other commands that write: the
  commit it reads becomes the run's `state_ref`.
- **`agent show` reads `HEAD`**, though it changes nothing: it answers from the
  same commit as the run ids `agent execute` counts, and when only your working tree holds the run it
  is asked for, it says so on a `hint:` line instead of showing it.
- **`agent list` reads `HEAD`**, though it changes nothing: its past runs and its
  waiting steps come from one commit, the one `agent show` and `workflow status` answer from, and a run
  log changed in your working tree is named on a `W_UNCOMMITTED_INPUTS` `warning:` line, not read.
- **`workflow list` and `workflow show` read `HEAD`**, though they change nothing:
  they answer from the same commit as the other workflow commands, and an uncommitted change to a file
  they read is reported as a `W_UNCOMMITTED_INPUTS` warning instead of being used.
- **Safety checks on the file about to be written or deleted look at the disk itself** — for
  example, whether a path leads outside the project through a symbolic link — because that is what
  the write will follow.

The Memory transition verbs (`submit`, `approve`, `reject`, `deprecate`, `park`, `amend`) find the document
their `<id>` names, and read its current status, as committed at `HEAD`; what `submit` and `amend`
commit is the file in your working tree. A document you created by hand and never committed is
refused (exit `1`) with a message naming `memory add`, and editing `status` by hand does not change
which transition runs. `directive remove` likewise looks up the directive to delete as committed at
`HEAD`: a directive file you never committed is unknown to it, and one you deleted without committing is
still found, and refused because your working tree differs.

### Git identity

Every command that commits requires a git identity — usually `git config user.name` and
`git config user.email`. Before it writes anything, it checks that both identities a commit carries
resolve, the way git itself resolves them. Every such command runs this check before it reads anything
else too, except `agent execute`, which first reads the configuration committed at `HEAD` (see
[`agent execute`](#wingfoil-agent-execute)):

- the **author** from `GIT_AUTHOR_NAME` / `GIT_AUTHOR_EMAIL`, then `author.name` / `author.email`,
  then `user.name` / `user.email`;
- the **committer** from `GIT_COMMITTER_NAME` / `GIT_COMMITTER_EMAIL`, then `committer.name` /
  `committer.email`, then `user.name` / `user.email`.

A variable that is set but blank does not fall back to the config: git refuses a blank name and
records a blank email as `<>`; the check refuses both. Git's `EMAIL` variable and its hostname guess are not used. If any of the four values is missing, the command exits `1` with
`git identity not configured (user.name/user.email)`; if one contains `<`, `>` or a control character,
it exits `1` with `git identity not usable: …`. If git itself cannot be run — it is not on `PATH`, it is
not executable, or a sandbox forbids starting it — the command exits `1` with `could not run git: <cause>`
(for example `could not run git: spawnSync git ENOENT`) instead. `agent execute`, whose first git call
is that read of `HEAD`, reports the same cause as
`E_GIT_READ_FAILED: git rev-parse HEAD failed in <root>: spawnSync git ENOENT`, also exit `1`. If git runs
but cannot read its configuration — a config file it cannot parse, for example — the command exits `1` with
`could not read git configuration: <git's message>` (for example `could not read git configuration: bad
config line 9 in file .git/config`) rather than reporting a missing identity; `agent execute` and a read
such as `workflow list` report it as `E_GIT_READ_FAILED: git rev-parse HEAD failed in <root>: fatal: bad
config line …`. In every case nothing is written.

New in 0.4: every command that commits, except `init`, also requires the author's email to belong to a
`team.members` entry of the `dna.yaml` committed at `HEAD`, matched in any letter case; otherwise it exits `1`
with `error: E_NOT_A_MEMBER: the git identity <name> <email> is not a team member: …` and a `hint:` line, and
writes nothing. A `dna.yaml` that is not committed, or a committed one whose `team.members` is empty (as `init`
writes it), refuses nobody; a member added in the working tree and not committed is not a member yet.

`memory approve`, `memory reject` and `memory amend` additionally require the author's email to
belong to a `team.members` entry holding the `approver` role in the committed `dna.yaml` (see
[`memory approve`](#wingfoil-memory-approve)). The `memory` commands that move or amend a document
use that one author identity for the approver check, the `Approver:` line and the commit's author,
so the three never disagree.

### The configuration `version:` raise

Seven commands change a configuration file and raise its `version:` by 0.1 in the same commit: `dna set`, `dna add`,
`dna update` and `dna remove` (`dna.yaml`), `directive assign` (`roles.yaml`), `workflow create` and `workflow remove`
(`workflows.yaml`). The raise reads the number YAML reads, whatever its spelling, and writes the result in place:
`1.9` becomes `2.0`, and `1e1` becomes `10.1`.

A `version:` the raise cannot make in place (a tag, an anchor used elsewhere, a flow mapping, an indented root, a merge
key) refuses the command with exit `1`, and nothing is written:
`<file>: the version cannot be raised as it is written ('<line>'): write 'version:' at the start of a line with a plain number, commit it, then retry. Nothing has been written.`
The file is named from the project root (for example `.wingfoil/dna.yaml`). Write `version:` as the message says,
commit it, and run the command again.

---

## Setup

### `wingfoil init`

Scaffold `.wingfoil/` in the current git repository and commit it.

```
wingfoil init [--template <Scrum|Kanban>]
```

| Option | Description |
|---|---|
| `--template <name>` | Methodology template: `Scrum` or `Kanban` (`init --help` lists them). Omit it in a terminal to be prompted; required without a terminal or with `--no-interactive`. |

Creates `.wingfoil/dna.yaml`, `memory.yaml` (+ `memory/templates/`), `roles.yaml`, the six built-in
directives in `directives/built-in/` plus four starter custom directives in `directives/custom/`,
`workflows.yaml` (+ `workflows/custom/`), and `agents/built-in/` (the built-in agent adapters, new in
0.3: `claude-code`, for Claude Code, and `codex-cli`, for Codex CLI) with an empty `agents/custom/`. The two templates differ only in the delivery sub-workflow
(`scrum-delivery` vs `kanban-delivery`) and in `project.methodology` / `stacks.methodologies`.

- **Output:** `{ root, template, files: [...] }` — the files it created.
- **Commit:** `chore(wingfoil): initialize .wingfoil/ with the <Template> template` (new in 0.3.2; 0.3.1 ended it
  with ` (P5.1.1)`)
- **Errors:** already initialized → exit `1` (`error: WingFoil already initialized (to change its
  configuration, edit the files under .wingfoil/ and commit them, or use the wingfoil dna and wingfoil
  directive commands)`); `--template` omitted without a terminal or with `--no-interactive` → exit `2`
  (`error: missing required argument: --template (one of: Scrum, Kanban)`); unknown template → exit `2`
  (`error: unknown template "Foo", expected one of: Scrum, Kanban`); not a git repository → exit `1`.

### `wingfoil mcp`

Start the WingFoil MCP server (read-only Resources and role Prompts) over stdio. Meant to be launched
by an MCP client, not typed by hand.

```
wingfoil mcp
```

New in 0.4: `wingfoil --project <dir> mcp` serves the project rooted at `<dir>` for the server's whole life, whatever
directory the client starts it in (see [Where to run it](#where-to-run-it)).

Exposes the project **read-only**: Resources for DNA, Memory and workflows, and one Prompt per role
(`<role>-session`) embedding that role's directives. It exposes no Tools — every write goes through the
CLI. See the [user guide §9](user-guide.md#9-connect-an-ai-agent) for client configuration and the
full Resource list.

New in 0.3: `tools/list` answers an empty list instead of a protocol error. Before serving, the
server checks the project and reads the role set from `dna.yaml`; the role set then holds until the
server restarts (a change of directive assignments shows on the next Prompt request). With no
`.wingfoil/` at the project root it exits `1` without starting: `error: WingFoil not initialized (no
.wingfoil/ directory at the project root): run 'wingfoil init' first`. A `dna.yaml` that cannot be
loaded also exits `1`, with the reason. The `<role>-session` Prompts take two optional arguments,
`element="<type>:<id>"` and `state="<commit>"` (any name of one commit; a sha is recommended), given together: the Prompt then returns the
execution context for that element at that commit. Memory Resource reads and those Prompts report the
documents that could not be read in a `warnings` array beside the content.

Also new in 0.3: the Resources `wingfoil://workflows/-/next` and `wingfoil://workflows/-/status`
return what `wingfoil workflow next --format json` and `wingfoil workflow status --format json` print, as
committed at `HEAD`. A workflow named `next` or `status` stays `wingfoil://workflows/<name>`.

Also new in 0.3: the Resource template `wingfoil://session/{role}/{element}/{state}` returns the same
execution context as `<role>-session` with `element` and `state` (`{element}` is `<type>:<id>`), with the same
`warnings`, for agents whose client can read Resources but not get Prompts. It is never listed by `resources/list`:
read it by its full URI, which [`wingfoil agent execute`](#wingfoil-agent-execute) gives the agent. A role not in
`dna.yaml` is refused with `no session context for undefined role '<role>'`.

New in 0.4: the Resource `wingfoil://capabilities` returns what
[`wingfoil capabilities --format json`](#wingfoil-capabilities) prints, without the final newline. These are
WingFoil's capabilities, unrelated to the protocol capabilities an MCP `initialize` exchanges.

---

### `wingfoil capabilities`

Print the file formats this WingFoil reads, its commands and the capabilities it provides. New in 0.4.

```
wingfoil capabilities
```

The answer is a property of the build, not of a project: the command reads no project, runs no git command and
works anywhere — at a project root, in a subdirectory, outside every git repository — printing the same bytes for
the same build. A non-blank `--project` is accepted and not checked. A pack or a tool reads it to learn whether
this WingFoil can read its files and provides what it needs.

The document has five keys, in this order: `format` (the document's own format, `1`), `wingfoil` (`version` and
`commit`, the two halves of `wingfoil --version`), `formats` (each file kind — `agent-adapter`, `bindings`,
`directive`, `dna`, `memory`, `memory-template`, `roles`, `workflow`, `workflows` — mapped to the `lowest` and
`highest` format this build reads), `commands` (every command, without the `wingfoil ` prefix) and `capabilities`
(`agent-execute`, `directive-verbs`, `dna-verbs`, `governance-check`, `mcp-server`, `memory-verbs`, `workflow-tracking`: each present
when every command it requires ships). Every list is sorted. `--format json` prints it on one line, `--format yaml`
as YAML, and `--format console` (the default) as text:

```console
$ wingfoil capabilities
wingfoil 0.4.0 (0123456789abcdef0123456789abcdef01234567), capabilities document format 1

formats read (kind: lowest..highest):
  agent-adapter: 1..1
  …
  workflows: 1..1

commands (37):
  agent execute
  …
  workflow status

capabilities (7):
  agent-execute
  …
  workflow-tracking
```

(`…` stands for the lines left out here; the real output prints every item.)

- **Errors:** an operand (`error: wingfoil capabilities takes no positional (got 1 positional)`), an unsupported
  `--format`, a blank `--project` or an unknown option such as `--dry-run` exit `2`. There is no other refusal and no
  warning.
- **Commit:** none.

---

## DNA — the project's structural map

`dna.yaml` holds `project`, `modules`, `stacks` (`technologies`, `methodologies`), `team` (`members`,
`roles`, `agents`) and `paths`. **Scalar** fields are written with `dna set`; **collections and lists**
with `dna add` / `dna update` / `dna remove`.

**Comments are kept, or the write is refused** (new in 0.3). The four write commands edit
`dna.yaml` in place: only the lines of the field or entry they change are written, and every comment
stays. This now includes the first entry of a collection the file does not list yet (the first
`team.agents` entry), a field whose value is a `>-` or `|` block, and a file with CRLF line endings,
which 0.2.2 rewrote without a single comment. A file whose every line ends in CRLF keeps CRLF in your
working tree, with `core.autocrlf` set to `true` or `false`; the commit stores it as that setting says
(LF under `true`). When a change still cannot be made in place (for
example, `paths` is written inline as `paths: { sources: [src/] }` and you add `paths.tests`), the
command exits `1`, writes nothing, and says
`error: dna.yaml cannot be updated in place; edit <path> by hand, or pass --force to rewrite the whole file`.
**`--force`** allows that rewrite: the whole file is written again from its parsed content, in the
same one commit, and a warning on stderr names what was not kept:
`warning: dna.yaml was rewritten as a whole file (--force): comments are not kept, and neither are quoting, flow style, blank lines, line endings or number formatting (1.0 becomes 1)`.
`--force` changes nothing when the in-place edit works.

### `wingfoil dna show`

Print dna.yaml, or the value at one dotted path in it; a key the schema does not declare reads back as written.

```
wingfoil dna show [<path>]
```

`<path>` is the dotted path the write verbs take, with the same quoting: a top-level key (`project`,
`modules`, `stacks`, `team`, `paths`) or anything below it — a field (`project.methodology`), a collection
(`stacks.technologies`), an entry or one of its fields (`'stacks.technologies."Node.js".version'`). Double-quote
a segment that holds a dot or is made of digits alone; a bare segment of digits alone is an index and is refused.
The value is printed whatever its kind: a section or an entry as a mapping, a collection or a list as a list, a
single value as itself. A key `dna.yaml` carries but the schema does not declare is readable too, as the document
holds it; the load's warning says so: `<file>: unknown field(s) kept but not used: <paths>` (a script that searched
stderr for `unknown field(s) ignored` looks for the new text). A write of such a key is refused. The first segment
`tech_stack` reads `stacks`. Omit `<path>` for the whole file.

```console
$ wingfoil dna show project
name: My Project
description: ""
methodology: Scrum
$ wingfoil dna show 'stacks.technologies."Node.js".version'
22.14+
```

- **Commit:** none.
- **Errors:** a path that reaches nothing → `error: no DNA key named '<path>'`, exit `1`; a path that does not
  parse, or a bare index where an entry name is expected → the write verbs' message, exit `1`.

### `wingfoil dna set`

Set one scalar field.

```
wingfoil dna set <path> --value <value> [--force]
```

```console
$ wingfoil dna set project.name --value "My Project"
{
  "key": "project.name",
  "value": "My Project"
}
```

- **Commit:** `wf(dna): set <path>`. The commit raises `dna.yaml`'s `version:` by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1); a write that changes nothing makes no commit. A `version:` that cannot be raised in place refuses the command, exit `1`, nothing written ([the `version:` raise](#the-configuration-version-raise)).
- **Errors:** `<path>` names a collection or list → exit `1`, pointing you to `dna add|remove|update`;
  a change that cannot be made in place → exit `1` unless `--force` (see above).
- **`--force`** — allow the whole-file rewrite of `dna.yaml` when the in-place edit cannot apply; the
  success then carries the warning above.

### `wingfoil dna add`

Add an entry to a collection, or values to a list.

```
wingfoil dna add <path> --value <name-or-values> [--entry-<field> <value> ...] [--force]
```

- When `<path>` is a **collection** (`modules`, `stacks.technologies`, `stacks.methodologies`,
  `team.members`, `team.roles`, `team.agents`), `--value` is the new entry's `name` and the
  `--entry-<field>` options set its other fields.
- When `<path>` is a **list** (`paths.sources`, …), `--value` is the value(s) to append,
  comma-separated.

| Collection | Fields (`--entry-<field>`) |
|---|---|
| `modules` | `description`, `path` |
| `stacks.technologies` | `category` (required), `version`, `notes` |
| `stacks.methodologies` | `phase`, `notes` |
| `team.members` | `email`, `roles` (comma-separated) |
| `team.roles` | `description`, `human_only` (`true`/`false`: no agent executes the role; `approver` always is human-only and may not declare `false`) |
| `team.agents` | `email` (one address, `local@domain.tld`: the agent's `Co-Authored-By:` identity, by default the vendor's published address; a GitHub noreply address must be id-qualified, `<id>+<login>@users.noreply.github.com`; not on a reserved top-level domain, `.test`/`.example`/`.invalid`/`.localhost`, nor on `example.com`/`example.net`/`example.org` or a subdomain of one, nor on git's guessed `.(none)` domain; required when the entry has an `adapter`), `executes_as` (comma-separated), `approval_authority` (`true`/`false`), `adapter` (the agent's adapter name: lowercase letters, digits, `-` and `.`) |

```console
$ wingfoil dna add team.members --value "Ada Lovelace" --entry-email ada@example.com --entry-roles approver,developer
{
  "key": "team.members",
  "value": "Ada Lovelace"
}
$ wingfoil dna add paths.sources --value src
{
  "key": "paths.sources",
  "value": "src"
}
```

- **Commit:** `wf(dna): add <path> <value>`. The commit raises `dna.yaml`'s `version:` by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1); a write that changes nothing makes no commit. A `version:` that cannot be raised in place refuses the command, exit `1`, nothing written ([the `version:` raise](#the-configuration-version-raise)).
- **Errors:** a field the collection does not declare → exit `1`
  (`error: '--entry-executes_as' is not a field of 'team.members' entries; they carry --entry-email, --entry-roles`);
  a required field missing → exit `1` (`error: an entry of 'stacks.technologies' requires --entry-category`);
  an entry of that name already in the collection → exit `1`, nothing written
  (`error: 'modules' already carries an entry named 'core' — …`; for `team.roles`,
  `error: role already defined: reviewer`).
- **`--force`** — allow the whole-file rewrite of `dna.yaml` when the in-place edit cannot apply
  (see above). The first `team.agents` entry no longer needs it: it is added in place.
- A role added to `team.roles` is usable as soon as the command returns, because its commit is what
  `directive assign` reads: `wingfoil directive assign --directive <name> --role <role>` accepts it next. A role you add to
  `dna.yaml` by hand is refused until you commit it.

### `wingfoil dna update`

Change fields of an existing collection entry.

```
wingfoil dna update <collection>.<name> [--entry-<field> <value> ...] [--force]
wingfoil dna update <collection>.<name>.<field> --value <value> [--force]
```

The second form sets one field of an entry; `dna set` on the same path is equivalent for a scalar
field (`dna set 'stacks.technologies."Node.js".version' --value 24`).

```console
$ wingfoil dna update modules.api --entry-description "Public HTTP API"
{
  "key": "modules.api"
}
```

- **Commit:** `wf(dna): update <path>`. The commit raises `dna.yaml`'s `version:` by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1); a write that changes nothing makes no commit. A `version:` that cannot be raised in place refuses the command, exit `1`, nothing written ([the `version:` raise](#the-configuration-version-raise)).
- **Errors:** no entry with that name → exit `1` (`error: no entry named 'x' in 'modules'`).
- **`--force`** — allow the whole-file rewrite of `dna.yaml` when the in-place edit cannot apply (see above).

### `wingfoil dna remove`

Remove a collection entry, or values from a list.

```
wingfoil dna remove <collection>.<name> [--force]
wingfoil dna remove <list-path> --value <values> [--force]
```

```console
$ wingfoil dna remove 'stacks.technologies."Node.js"'
{
  "key": "stacks.technologies.\"Node.js\""
}
$ wingfoil dna remove paths.docs --value README.md
{
  "key": "paths.docs",
  "value": "README.md"
}
```

- **Commit:** `wf(dna): remove <path>[ <value>]`. The commit raises `dna.yaml`'s `version:` by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1); a write that changes nothing makes no commit. A `version:` that cannot be raised in place refuses the command, exit `1`, nothing written ([the `version:` raise](#the-configuration-version-raise)).
- **Errors:** no such entry → exit `1`.
- **`--force`** — allow the whole-file rewrite of `dna.yaml` when the in-place edit cannot apply (see above).

### `wingfoil paths`

Print the resource paths declared in `dna.yaml` `paths:`.

```
wingfoil paths [<category>] [--list]
```

`<category>` is `sources`, `tests`, `docs`, `config`, `governance`, `runs` or `health`. Without it the whole
map is printed. New in 0.3.2: a category of your own, declared by hand in `dna.yaml` `paths:` as a list of paths
and committed, is answered too (`wingfoil paths extras`); a value that is not a list is refused
(`E_INVALID_DNA_YAML_SCHEMA paths.extras`). `--list` is accepted for a planned drill-down view, but in this release it does not
change the output.

`runs` is the directory of the agent run log, and it holds exactly one entry: a `dna.yaml` that
declares none or two is refused, naming `paths.runs`. `wingfoil init` scaffolds it as `docs/runs/`;
change it with `wingfoil dna update paths.runs --value <dir>`. A directory in `.git/`, a `built-in/` directory or
`.wingfoil/run/` is refused when a run log is written (`agent execute`), at exit `1`, naming `dna.yaml paths.runs`
and writing nothing; `memory add` and the transition verbs refuse a Memory type `path` there the same way, naming
`memory.yaml types.<type>.path`.

`health` is the directory of the release-health metric catalogue and reports, and it also holds exactly
one entry; `wingfoil init` does not scaffold it, since only a project that runs a release-health workflow
needs it.

```console
$ wingfoil paths sources
category: sources
paths: src
```

- **Commit:** none.

---

## Memory — documents with a state machine

A Memory document is a Markdown file with YAML frontmatter. Its **type** (declared in `memory.yaml`)
fixes its path, its id pattern, its template and its state machine; its **state** is the `status:` field
of its frontmatter. The verbs below are the only supported way to change a state.

New in 0.4: the transition verbs refuse an id that two or more files committed at `HEAD` declare
(exit `1`, naming every file), and look the id up by the files whose text holds it rather than by reading
every committed document. A committed document whose frontmatter does not parse is therefore reported only
when its text holds the id. A transition also refuses an edit `git status` does not show (a file marked
`assume-unchanged` or `skip-worktree`, or `core.ignoreStat`), and when its own commit carries more than the
change it declares (a hook's edit) it undoes that commit before it exits `1`.

New in 0.3: the transition verbs (`submit`, `approve`, `reject`, `deprecate`, `park`, `amend`) look an
id up among the documents committed at `HEAD`. A committed document whose frontmatter is not valid
YAML, or a symbolic link, no longer stops a verb acting on a different document. It is skipped, and the
verb still succeeds, printing a `W_MEMORY_UNREADABLE` warning on stderr that names the file. If the id
is not found and such a document was skipped, the refusal is still `error: document not found: <id>`
(exit `1`). A second sentence then names each skipped `HEAD:<path>`, because the id may be in one of
them.

### `wingfoil memory add`

Create a document in its type's initial state (the first state of its sequence; `draft` by default) from the type's template.

New in 0.3: the initial state is the first state of the type's `sequence` in the committed
`memory.yaml` (or of `defaults.states` for a type with no machine of its own); until then `add` wrote
`draft` whatever the machine (`bug-214`). When that state declares a WIP limit (`limits:`, see
[`memory park`](#wingfoil-memory-park)) that its documents have reached, `add` is refused at exit `1`.

```
wingfoil memory add --type <type> --title <title> [--tags <t1,t2>] [--set <name>=<value> ...] [--workflow <ref> [--step <key>]]
```

```console
$ wingfoil memory add --type task --title "My first task" --tags demo,quickstart
{
  "id": "task-001-my-first-task",
  "path": "docs/memory/task/task-001-my-first-task.md"
}
```

| Option | Description |
|---|---|
| `--type <type>` | The Memory type, as the committed `memory.yaml` declares it. Required. |
| `--title <title>` | The document title; also the source of the `{slug}` token. Required. |
| `--tags <t1,t2>` | Comma-separated tags, written as the `tags` list. |
| `--set <name>=<value>` | New in 0.2.2. Repeatable. Gives the `id_pattern` or `path` token `{name}` its value and writes the frontmatter field `name`, so the id and the field agree. |
| `--workflow <ref>` | New in 0.3. Links the document to a step of an open workflow instance: `<ref>` is the instance id, or a workflow name (its most recently started open instance). |
| `--step <key>` | New in 0.3. The step to link to, by its key, when several ready steps of the instance add this type. Needs `--workflow`. A key without its scope (`bug-ingest.capture` for `bug-ingest.capture@bug:<id>`) names the one ready step of that workflow and phase (new in 0.4). |

The id comes from the type's `id_pattern`. For `task-{n}-{slug}` that is a per-type counter plus a
slug of the title. The slug keeps a `.` between two letters or digits (`v0.2` stays `v0.2`); every
other run of non-alphanumeric characters becomes one `-`.

New in 0.4: the slug holds at most 40 characters. A longer one keeps its leading whole words that fit, and the
whole title stays in `title`; an id already written never changes. A title whose first word is longer than 40
characters is refused with exit `2` (`invalid flag value: --title starts with a word of <N> characters once
slugged; the {slug} token holds at most 40`), only for a type whose `id_pattern` holds `{slug}`; `workflow start
--title` is refused the same way. A file or folder name over 255 bytes for another reason, such as a long
`--set` value, is refused before anything is written, at exit `1`. The `{n}` counter holds at most 9999999 and
ignores a larger number in the folder, such as the 8-digit date an earlier `{date}` pattern wrote. A type that
declares `references` in `memory.yaml` (`release` declares `release-line`) accepts a `--set` value for that field
only when it names a committed, not-deprecated element of the referenced type; otherwise the add exits `1`
(`--set release-line: no committed release-line has version "v9" (known: v1)`) before it writes.

Any other token in the pattern names a frontmatter field, and you give its value with `--set`. A
`release` type with `id_pattern: "{kind}-{version}"` and `path: "docs/04_memory/planning/rl-{release-line}/{id}.md"`
(a token may share a path segment with literal text, here the release-line id prefix `rl-`):

```console
$ wingfoil memory add --type release --title "v0.2.3" --set kind=patch --set version=v0.2.3 --set release-line=v1
{
  "id": "patch-v0.2.3",
  "path": "docs/04_memory/planning/rl-v1/patch-v0.2.3.md"
}
```

The workflow tokens `{workflow}`, `{phase}` and `{scope}` are given the same way. They are written
to the frontmatter only where the type's template has a field of that name.

Two tokens are never given with `--set`. `{date}` is the UTC date, as `YYYYMMDD`, of the add
commit's author date: today (UTC), or the date in `GIT_AUTHOR_DATE` when that is set. The commit is
recorded with the same date. `{author}` is the git author name, slugged like the title. The counter
token `{n}` is padded to three digits; `{n:N}` pads to `N` digits instead, and `{n:1}` not at all.

New in 0.3: with `--workflow`, the document is **created by** a step of that instance, the way
`workflow next` reads it. The step is one of the instance's ready steps (its frontier)
whose phase declares `memory.add` of this `--type`: the only one, or the one `--step` names. The add commit
records the link in its trailers, `WingFoil-Instance: <instance-id>` and `WingFoil-Step: <key>`, next to
`WingFoil-Version:`. `workflow next` prints the whole command for each step that adds an element, so you
only fill in its placeholders, such as the title:

```console
$ wingfoil memory add --type bug --title "Broken link" --workflow bug-ingest-1-plan --step bug-ingest.capture
```

Without `--workflow`, `memory add` links nothing and its commit is unchanged.

- **Commit:** `wf(<type>): add <id>`; with `--workflow`, the trailers `WingFoil-Instance: <instance-id>` and
  `WingFoil-Step: <key>`.
- **Errors:**
  - Exit `2`: a missing `--type` or `--title`, or `--step` without `--workflow`. Also a `--set` with no `=`,
    a name that is not a field
    name (`[a-z][a-z0-9_-]*`, so no dots), a blank value, or the same name twice. So is a name
    `memory add` fills itself: `id`, `type`, `status`, `title`, `tags`, `n`, `slug`, `date`, `author`.
    So is a value that, read as a path, is absolute or holds an empty, `.` or `..` segment, since it may
    be placed in the type's `path` (`--set scope holds a '.' or '..' path segment: "../../etc"`); nothing is
    written.
  - Exit `1`: a type not in the committed `memory.yaml`. Also a `--set` name the type's `id_pattern`
    and `path` do not use, or a token left without a value
    (`missing value for token {version}: give it with --set version=<value>`). Also, for a pattern
    with `{author}`, a git author name with no letter or digit in `a-z0-9`
    (`value for token {author} is empty once the git author name "李明" is slugged`), and, for a
    pattern with `{date}`, a `GIT_AUTHOR_DATE` git cannot parse
    (`E_GIT_READ_FAILED: git var GIT_AUTHOR_IDENT failed in <root>: fatal: invalid date format: <value>`).
    Also a document the committed `path` would put outside the project root (`E_PATH_ESCAPES_ROOT: …`) or
    outside the type's folder, the part of `path` before its first `{token}`
    (`E_PATH_OUTSIDE_TYPE_FOLDER: Memory entries must reside in their type's folder: …`). Nothing is written.
    New in 0.3.2: a committed `memory.yaml` whose type `path` is absolute or holds a `.` or `..` segment, or
    whose type `id_pattern` is malformed, is refused before anything is computed or written
    (`cannot resolve the memory type registry: … E_VALIDATION types.bug.path (HEAD:.wingfoil/memory.yaml): path
    "docs/memory/bug/../../outside/{id}.md" holds a '.' or '..' segment …`, or
    `… id_pattern "bug-{n:0}-{slug}": malformed token {n:0} …`); every other command that reads `memory.yaml`
    refuses it with the same `E_VALIDATION` issue.
  - Exit `1`, with `--workflow`: a `<ref>` that names no open instance (`workflow is not open: <ref>`, or
    `unknown workflow: <ref>`, as `workflow next` answers it); a `--step` that is not a ready step of the instance
    (`step '<key>' is not on the frontier of <instance>`); a `--step` given without its scope (`<workflow>.<phase>`)
    that names several ready steps (`step '<key>' names <N> steps of <instance>: give --step, one of: <key>, <key>`,
    new in 0.4); no ready step that adds this type
    (`no step of <instance> adds a <type>`); several, and no `--step`
    (`no step of <instance> adds a <type> alone: give --step, one of: <key>, <key>`). Nothing is written.

### Short element references

New in 0.3.2. Where a command takes an element id (`memory history`, `submit`, `approve`, `reject`, `amend`, `deprecate`, `park`, and `--element` of `workflow start`, `workflow adopt`, `agent execute`), the id may be written short. Resolution, in order: an exact id; a reference `<literal><digits>` where `<literal>` starts a type's `id_pattern` `<literal>{n}…` (`dl-1`, `task-12`), which names the element of that type with that number, compared by value (`task-12` = `task-012`) and never falls back to a prefix (`task-33` is not `task-330`); otherwise a prefix of the full id. Deprecated elements count. Exactly one element must match: several is `error: ambiguous reference: <ref> matches <N> elements`, a `hint:` and one full id per line, exit `1`, nothing written. A short reference never resolves to an element the tool cannot read (one whose frontmatter does not parse, or in a newer format); give its full id to see why. `agent list --element`, the session Prompt and Resources, the workflow `<ref>`, run ids, `--set` and `--step` take exact values only.

### `wingfoil memory submit`

Move a document one step forward along its type's sequence — for the default machine, `draft → pending`.

```
wingfoil memory submit <id>
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

Before running it, fill the document's body and every frontmatter field its type lists in
`template.frontmatter.required` — you do not need to commit those edits first: the submit commit
records the document's content **and** its state change together. A submit also clears a previous
`rejection_reason`.

New in 0.3: a required field that does not apply to this document can hold
`n/a — <reason>` (`n/a`, an em dash, then the reason; any letter case; quoting the value is
recommended) — but only if the type lists the field in `template.frontmatter.not_applicable_allowed`
in `memory.yaml`.

New in 0.3: a list, an explicit empty list (`features: []`) included, counts as filled only
on a field the type declares in `template.frontmatter.lists` in `memory.yaml`. On any other required
field a list or a mapping counts as missing. An empty value (`features:`) is always missing.

New in 0.4: the document is **scanned for secrets** with the `spec-007` patterns before anything is written. A
blocking finding refuses the submit (`VALIDATION`, exit `1`, nothing written) and names each one as
`<path>:<line>: secret pattern <pattern id> (spec-007)`, never the matched text. Move the value out of the document, or
put an example behind `<!-- example -->` before its fence; a finding in the frontmatter has no fence, so reword the
value. A warning finding (`generic-high-entropy-string`) is reported as a `warning:` line
(`<path>:<line>: secret pattern <pattern id> (spec-007, warn)`) and the commit is made. There is no flag that turns the
scan off.

New in 0.3: a document can be exempt from a required field by id. The type lists the field
and the ids in `template.frontmatter.exempt` in `memory.yaml` (`exempt: { kind: [ minor-v0.1 ] }`):
that field is not required of those documents, on `submit` and on `amend` alike, and a refusal does
not name it. Every other field is still required of them, and every other document still needs the
field. Each key must be one of `required`, and never `title`.

```console
$ wingfoil memory submit task-001-my-first-task
{
  "id": "task-001-my-first-task",
  "path": "docs/memory/task/task-001-my-first-task.md",
  "from": "draft",
  "to": "pending"
}
```

- **Commit:** `wf(<type>): submit <id>`, with no `[from → to]` bracket. New in 0.3: when the
  document carries edits beyond the state move, the commit body says which, in one line — the
  frontmatter fields that changed, sorted by name, then the body:

  ```
  wf(task): submit task-001-my-first-task

  Carries content: frontmatter field 'title', the body

  WingFoil-Version: 0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)
  ```

  A submit that only moves `status` (and clears `rejection_reason`) has no such line. The edits are
  measured against the document as committed at `HEAD`, with line endings normalized, so a CRLF
  working tree under `core.autocrlf` is not content; a change of line endings that git would commit
  is declared as `the line endings`, after any other item.
- **Errors:** unknown id → exit `1`; the current state is a **gate** (its forward step needs
  `memory approve`) or the end of the sequence → exit `1` (`error: illegal transition …`); a required
  field is empty → exit `1` (`error: missing required field on submit: <fields>`). New in 0.3:
  a required field holds `n/a` but the type does not list it, holds it with no reason, or separates
  the reason with anything but an em dash → exit `1`, naming the field
  (`error: not-applicable value on submit: <field> …`). New in 0.4: a field whose type declares
  `template.frontmatter.values` for it holds a value outside the set → exit `1`, naming the field, the
  refused value as JSON and the allowed values (`error: value not allowed on submit: kind "bogus" (allowed:
  feature, fix)`); a list is checked entry by entry, an absent or blank value and an accepted
  `n/a — <reason>` are not checked, and several fields are joined by `, `.

### `wingfoil memory approve`

Pass a gate: move a document forward from a gated state (default machine: `pending → approved`).

```
wingfoil memory approve <id> --reason <text>
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

Requires the **approver role**: your git email must match a `team.members` entry whose `roles` include
`approver`, in the committed `dna.yaml`:

```console
$ wingfoil dna add team.members --value "Ada Lovelace" --entry-email ada@example.com --entry-roles approver
$ wingfoil memory approve task-001-my-first-task --reason "Scope and acceptance criteria are clear."
{
  "id": "task-001-my-first-task",
  "path": "docs/memory/task/task-001-my-first-task.md",
  "from": "pending",
  "to": "approved"
}
```

- **Commit:** subject plus body

  ```
  wf(task): approve task-001-my-first-task [pending → approved]

  Approver: Ada Lovelace <ada@example.com> (approver)
  Reason: Scope and acceptance criteria are clear.

  WingFoil-Version: 0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)
  ```

Unlike `submit`, `approve` (and `reject`, `deprecate`) records the state change **and nothing else**:
if the document has uncommitted edits the command refuses (exit `1`, `error: refusing to commit …`) —
commit or stash them first.

- **Errors:** missing `--reason` → exit `2`; blank `--reason` → exit `2`
  (`error: invalid flag value: --reason must not be blank`); not an approver → exit `1`
  (`error: user not authorized to approve type 'task'`); new in 0.4, when no team member holds the `approver` role
  yet (a fresh `init`), the refusal adds a `hint:` line saying how to grant it — `hint: no team member holds the
  'approver' role yet: add one with 'wingfoil dna add team.members --value "<your name>" --entry-email <your email>
  --entry-roles approver', then retry`, or, when the project has members, `… add approver to the roles of a
  team.members entry with 'wingfoil dna update', then retry` (the `hint` field under `--format json`), and the same
  hint follows `reject`, `amend`, an approval `workflow finalize`, `workflow adopt --plan --apply` and
  `workflow rekey`; new in 0.4, run in an agent's session → exit `1`
  (`error: E_AGENT_CONTEXT: 'memory approve' needs the approver and does not run in an agent's session …`, see
  [Global options](#global-options)); the state is not a gate → exit `1`
  (`error: illegal transition draft -> (none) for type 'task'`; 0.2.x prints `draft -> backlog`, see
  [Exit codes](#exit-codes)).

New in 0.3: **`supersedes:`**. When an `adr` is approved into `accepted`, or a `tech-spec`
into `approved`, and its `supersedes:` field names another element of the same type, that element
moves to `superseded`. The move is a second commit, made right after the approve. It changes only
that element's `status`:

```
wf(adr): finalize adr-1-old [accepted → superseded]

Reason: superseded by adr-2-new (its supersedes: field), approved in <sha of the approve commit>.

WingFoil-Version: 0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)
```

The result then has a `superseded` entry (`id`, `path`, `from`, `to`). The approve is refused with
exit `1`, and neither commit is written, when the named element does not exist, is of another type,
is not `accepted` (`approved` for a `tech-spec`), or has uncommitted edits:
`error: cannot approve adr-2-new: its supersedes: field names adr-9, which cannot be superseded: document not found: adr-9`.
Leave `supersedes:` empty when nothing is replaced. A `superseded` element can still be deprecated.
`supersedes:` holds the element's **full id** (`adr-2-git-backed-storage`); a short form such as
`adr-2` is not resolved, and the approve is refused with `document not found`.

New in 0.3: a project scaffolded by `wingfoil init` has neither half of the trigger. Its `adr`
and `tech-spec` templates have no `supersedes:` field, and its `memory.yaml` gives every type the
default machine, which has no `superseded` state; their template comments say so. To use the trigger,
add `supersedes: ""` to the type's template and give the type its own `states:` whose `sequence` ends
in a state listed in `gates`, then an approved state listed in `waiting`, then `superseded`. The
trigger fires only when `memory approve` lands in that `waiting` state, and `approve` moves a document
only out of a gate. Otherwise retire the replaced element with
`memory deprecate`, naming its replacement in `--reason`.

The approve reads `supersedes:` as committed, so it cannot be corrected in place. If it names an
element that can no longer be superseded, for example one already `deprecated`, the approve is
refused every time. Reject the element back to `draft`, fix or empty `supersedes:`, then submit and
approve it again.

One exit-`1` case does leave a commit behind: the approve commit lands, and then git fails on the
second commit (a commit hook refuses it, the disk is full, or its scope check undoes it). The error says so and names the approve
commit. The superseded element's new `status` is left in the working tree. The error ends with the
command that completes the pair, ready to paste:

```
git commit --only --cleanup=whitespace -F - -- docs/adrs/adr-1-old.md <<'EOF'
wf(adr): finalize adr-1-old [accepted → superseded]

Reason: superseded by adr-2-new (its supersedes: field), approved in <sha of the approve commit>.
EOF
```

### `wingfoil memory reject`

Send a gated document back to its gate's reject target (default machine: `pending → draft`).

```
wingfoil memory reject <id> --reason <text>
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

Same approver requirement as `approve`. The reason is recorded in the commit **and** copied to the
document's `rejection_reason` frontmatter field.

```console
$ wingfoil memory reject task-001-my-first-task --reason "Add acceptance criteria before resubmitting."
{
  "id": "task-001-my-first-task",
  "path": "docs/memory/task/task-001-my-first-task.md",
  "from": "pending",
  "to": "draft",
  "reason": "Add acceptance criteria before resubmitting."
}
```

- **Commit:** `wf(<type>): reject <id> [<from> → <to>]` with `Approver:` and `Reason:` body lines.
- **Errors:** as for `approve`.

### `wingfoil memory deprecate`

Retire a document, from any state, to `deprecated`.

```
wingfoil memory deprecate <id> [--reason <text>]
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

No approver role is required. `--reason` is optional, but when given it must not be blank.

```console
$ wingfoil memory deprecate dl-001-use-postgresql --reason "Superseded by the hosted-DB decision."
{
  "id": "dl-001-use-postgresql",
  "path": "docs/memory/decision-log/dl-001-use-postgresql.md",
  "from": "draft",
  "to": "deprecated",
  "reason": "Superseded by the hosted-DB decision."
}
```

- **Commit:** `wf(<type>): deprecate <id> [<from> → deprecated]`, with a `Reason:` body line when given.

### `wingfoil memory park`

Return a started document to an earlier state along its type's declared `returns` edge (for a `task`, `in-progress → backlog`).

**New in 0.3.**

```
wingfoil memory park <id> --reason <text>
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

A type's state machine in `memory.yaml` may declare return edges next to `gates` and `waiting`:
`returns: { in-progress: backlog }`. Each target must be an earlier state of the `sequence`. `park`
takes that edge: the work is not being done now, which is not the same as rejecting it. `--reason` is
required. No approver role is required.

```console
$ wingfoil memory park task-001-my-first-task --reason "Blocked on the schema decision; back to the backlog."
{
  "id": "task-001-my-first-task",
  "path": "docs/memory/task/task-001-my-first-task.md",
  "from": "in-progress",
  "to": "backlog",
  "reason": "Blocked on the schema decision; back to the backlog."
}
```

- **Commit:** `wf(<type>): park <id> [<from> → <to>]` with a `Reason:` body line; `wingfoil memory
  history` reports it as `"operation": "park"`.
- **WIP limits.** A machine may also declare `limits: { in-progress: 3 }`: at most that many documents
  of the type in that state. A command that moves a document into a limited state (`add`, `submit`,
  `approve`) is refused at exit `1` once the limit is reached, before anything is written, and the
  message names the documents holding the state:
  `error: WIP limit reached for 'in-progress' on type 'task' (limit 3): held by task-004-…, task-007-…, task-009-…. Move one of them out of 'in-progress', then retry. The holders are counted at HEAD and on every local and remote-tracking branch that changed them since it forked from HEAD, so the count depends on which refs were last fetched; a holder another branch records is moved out on that branch.`
  Each document counts once. Its state is the one `HEAD` records, unless another local branch or
  remote-tracking ref changed its `status` since that branch forked from `HEAD` (a task started on a
  task branch, say): then the branch's state counts, the most advanced one if several branches changed
  it. A branch that changed nothing — a stale one, or one already merged — counts nothing, so a task
  parked on `HEAD` frees its slot even while an old branch still records it in progress. Run
  `git fetch` first to count what others have pushed. `reject` and `park` are never refused by a
  limit: a reject or returns edge is exempt, so the state may end up above its limit.
- **Errors:** missing or blank `--reason` → exit `2`; the document's state declares no `returns` edge →
  exit `1` (`error: illegal transition in-review -> (none) for type 'task'`).

### `wingfoil memory resume`

Leave a side state back to the state it was entered from (for a `plan`, `parked → active`).

**New in 0.4.**

```
wingfoil memory resume <id> --reason <text>
```

A type's state machine in `memory.yaml` may declare a **side state** outside its `sequence`:
`side: { parked: { from: active } }`. `memory park` enters it from its `from` state, and `memory resume` leaves it back
to that state. A suspension is not a step of the work, so the forward chain does not hold it: a run parked in the middle
of its `plan` is closed later by `workflow end`, still `active → done`. `--reason` is required. No approver role is
required: `resume` has the authority of `park`, so an agent may run it. `<id>` is a full id or a short reference, as for
[`memory park`](#wingfoil-memory-park).

A document in a side state accepts `memory resume` and `memory deprecate` only: `submit`, `approve`, `reject` and
`park` are refused there. A run whose plan is in a side state is a *parked run*: `workflow next`, `end`, `finalize`,
`adopt`, `rekey`, `tree` and `memory add --workflow` refuse it with `workflow is parked: <id>` and the hint to resume it,
and `workflow status` lists it under `parked workflows`.

```console
$ wingfoil memory resume report-bug-1-plan --reason "The approver answered; the run goes on."
{
  "id": "report-bug-1-plan",
  "path": "docs/memory/plan/report-bug/report-bug-1-plan.md",
  "from": "parked",
  "to": "active",
  "reason": "The approver answered; the run goes on."
}
```

- **Commit:** `wf(<type>): resume <id> [<from> → <to>]` with a `Reason:` body line; `wingfoil memory history` reports it
  as `"operation": "resume"`. The state it enters takes the WIP limit check of any forward move.
- **Errors:** missing or blank `--reason` → exit `2`; the document is not in a side state → exit `1`
  (`error: illegal transition active -> (none) for type 'plan'`).

### `wingfoil memory amend`

Record an uncommitted correction to a document as an amendment, leaving its state unchanged.

**New in 0.3.**

```
wingfoil memory amend <id> --reason <text>
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

Edit the document first (its body, or any frontmatter field except `status`, `id`, `type`, `release`,
`rejection_reason` and `supersedes`), then
run `amend`: it commits that edit, and only that file, as one recorded operation. It is the verb for a
correction to an element no other verb can move, such as an `approved` tech-spec. Same approver
requirement as `approve`. The type must declare `amendable: true` in the committed `memory.yaml`;
absent means not amendable. A project created by `wingfoil init` declares it for `tech-spec`,
`decision-log`, `task`, `bug`, `plan` and `adr` (for a dated correction note: a
changed decision is a new ADR) and, since 0.3, for `release` (dated notes and corrected facts,
such as the rows of its `## Scope changes`), and declares `false` for `release-line`.
`release` is fixed only on a type whose scaffold, as committed, declares a `release` field. On any
other type an amendment may remove a `release` key, as when a `service`'s set-up release moves to
`set_up_in`.

New in 0.4: the edited document is **scanned for secrets** with the `spec-007` patterns before the commit, exactly as
`memory submit` scans its document: a blocking finding refuses the amendment (`VALIDATION`, exit `1`, nothing committed,
the working-tree edit left as it is) and a warning finding is reported while the amendment is committed. See
[`wingfoil memory submit`](#wingfoil-memory-submit).

```console
$ wingfoil memory amend spec-001-storage-layout --reason "Later measurements corrected the §2 figures."
{
  "id": "spec-001-storage-layout",
  "path": "docs/memory/tech-spec/spec-001-storage-layout.md",
  "from": "approved",
  "to": "approved"
}
```

- **Commit:** subject plus body; `wingfoil memory history` reports it as `"operation": "amend"`

  ```
  wf(tech-spec): amend spec-001-storage-layout [approved → approved]

  Approver: Ada Lovelace <ada@example.com> (approver)
  Reason: Later measurements corrected the §2 figures.

  WingFoil-Version: 0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)
  ```

Other modified or staged files are left as they are and are not committed.

- **Errors:** missing or blank `--reason` → exit `2`; the document has no uncommitted change, or is not
  committed at all → exit `1`; the edit changes one of those six fields → exit `1`, naming the field;
  past `draft`, the edit empties `title` or a required field → exit `1`
  (`error: missing required field on amend: <fields>`), or (new in 0.3) sets a not-applicable
  value the type does not allow on that field → exit `1` (`error: not-applicable value on amend: <field> …`),
  or (new in 0.4) gives a field a value outside its declared set → exit `1`, naming the field, the value
  and the allowed values (`error: value not allowed on amend: kind "bogus" (allowed: feature, fix)`);
  the type is not amendable → exit `1` (`error: type 'release-line' is not amendable: …`); not an approver →
  exit `1` (`error: user not authorized to approve type 'tech-spec'`): the message names `approve` because
  `approve`, `reject` and `amend` share one authority check and one message (REQ-SEC-03, `dl-063` clause B); run in
  an agent's session → exit `1` (`error: E_AGENT_CONTEXT: 'memory amend' needs the approver …`).

#### Rules for `--reason` (approve, reject, deprecate, park, amend)

- It may span several lines, but it may not be blank.
- No line of it may begin with `Approver:` or `Reason:` — those keys are reserved for the commit trailer.
  New in 0.3: `WingFoil-Version:` is reserved too, and all three keys are matched in any letter
  case.
- New in 0.4: on `approve`, `reject` and `amend` — and on `workflow finalize` of an approval phase, `workflow adopt
  --plan --apply` and `workflow rekey`, the commands that write an `Approver:` line — no line of it may begin with
  `Co-Authored-By:` or `AI-Model:` either, in any letter case: an approval never carries an agent trailer
  (`error: invalid flag value: --reason must not contain a line starting with "Co-Authored-By:" or "AI-Model:" on
  an approval`, exit `2`). `deprecate` and `park` accept such a line.
- It may not end with a paragraph made only of `Key: value` lines; end with a sentence instead.
  New in 0.3: the refusal says so (`… add a closing sentence after it, or fold those lines into
  prose`).
- New in 0.3: it may not contain a control character other than tab and newline. That covers
  the C0 controls, DEL (U+007F), the C1 controls (U+0080 to U+009F) and the Unicode line and paragraph
  separators (U+2028, U+2029). The refusal exits `2` and names the first one by code point, e.g.
  `error: invalid flag value: --reason must not contain a control character other than tab or newline
  (found U+001B)`.
- New in 0.4: it must state a reason. A reason that is only one placeholder token in angle brackets (`<the reply>`,
  nothing else around it) or holds no letter or digit at all (`...`, `-`) is refused at exit `2` with
  `error: invalid flag value: --reason must state a reason: it holds no word, or only a <placeholder>`, before anything
  is written. `<a> and <b>`, `ok` and `1` are accepted. The rule holds on every command that takes `--reason`
  (`workflow finalize`, `adopt` and `rekey` included), and `wingfoil verify`'s `body` check reports a recorded reason
  of that shape.
- Trailing whitespace is stripped, runs of blank lines collapse to one, and leading/trailing blank lines
  are dropped.

### `wingfoil memory history`

Print a document's audit trail, reconstructed from git.

```
wingfoil memory history <id>
```

**Short reference (new in 0.3.2; earlier versions take full ids only).** `<id>` may also be `<type prefix>-<n>` (`dl-1` and `dl-001` both name `dl-001-pick-a-storage-layout-for-exports`) or a unique prefix of the full id. A reference matching several elements is refused (`CONFLICT`, exit `1`, every candidate listed, nothing written); one matching none is `document not found: <id>`. The output, the commit subject and the commit body always carry the full id. See [Short element references](#short-element-references).

Each entry carries `sha`, `author`, `timestamp` (ISO-8601), `operation`, `from`, `to`, `approver`,
`reason` and the commit `subject`. New in 0.3: every entry also carries `wingfoil`, the build
that wrote the commit, from its `WingFoil-Version:` line (see [Git side effects](#git-side-effects)):
`"wingfoil": "0.3.0 (6ca54978a01dc29c81e395d363efcdeac8a513fd)"`, or `null` for a commit written by
hand or by an older build. Before 0.3, `operation` was one of `add`, `submit`, `approve`,
`reject`, `deprecate`. A commit that touched the document without being one of them appears too,
with `"operation": null` (a hand edit you committed yourself, for example).

New in 0.3: `operation` is one of eleven declared verbs, the five above plus `start`,
`finalize`, `sync`, `amend`, `park` and `assign`. A subject with any other verb reads as `null`, and so does a
configuration commit such as `wf(dna): …`, `wf(directive): …` or `wf(workflow): …`, whatever its
verb.

New in 0.4: every entry also carries `carries`, after `reason`: the items the commit's `Carries content:` line
declares (see [`memory submit`](#wingfoil-memory-submit)), such as `["frontmatter field 'severity'", "the body"]`, read
back as `memory submit` wrote them, or `null` when the commit has no such line outside its `Reason:` block — a pure
transition, every other verb, and a submit written before the line existed. A `Carries content:` line inside a
`Reason:` block (an approval's reason that happens to hold one) is text of the reason, never a declaration.

New in 0.4: an entry whose commit `wingfoil verify` would flag carries one more key, `unverified`, after `wingfoil`:
the findings of the governance checks on that commit for this document, each `{rule, check, message}`, in the order
`verify` reports them. The checks run on the commits the history lists, judge the commit's subject, body, trailers and
authority and this document's own transition, and treat every commit as gated (as `verify` with neither option does);
a finding about another document of the same commit does not mark the entry. An entry with no `unverified` key is one
every check verified, so a hand edit that moved the status (`docs: tidy`) or an approval forged by hand reads as
marked, never as a genuine operation:

```json
{
  "sha": "…",
  "operation": null,
  "from": "pending",
  "to": "backlog",
  "subject": "docs: tidy",
  "wingfoil": null,
  "unverified": [
    {
      "rule": "state",
      "check": "status-outside-wf",
      "message": "docs/memory/task/t-1.md: its status went pending → backlog in a commit that is not a wf() Memory operation (dl-139)"
    }
  ]
}
```

`--format console` prints the same value as text (new in 0.4, see [`--format`](#global-options)), each `unverified` finding after `⚠ `, and `--format yaml` the same structure.

```console
$ wingfoil memory history task-001-my-first-task
id: task-001-my-first-task
path: docs/memory/task/task-001-my-first-task.md
entries:
  sha                                       author                          timestamp                  operation  from     to        approver                                   reason                                    carries                             subject                                                        wingfoil
  cef7a24d3c4f7ac9834dc31e033ca79b5dd2e39b  Ada Lovelace <ada@example.com>  2026-11-27T16:40:33+01:00  add        (none)   draft     (none)                                     (none)                                    (none)                              wf(task): add task-001-my-first-task                           0.3.2 (4b5b0e64a215f82727c4583295389282647c2153-dirty)
  …
  77424ccad08adff2285476d056f45e4da6915299  Ada Lovelace <ada@example.com>  2026-11-27T18:48:40+01:00  approve    pending  approved  Ada Lovelace <ada@example.com> (approver)  Scope and acceptance criteria are clear.  (none)                              wf(task): approve task-001-my-first-task [pending → approved]  0.3.2 (5901f5fb5fc7841062a36e436d983cf5d15ae064)
```

New in 0.3: a revision of the document whose frontmatter is not valid YAML no longer fails the
command. Its entry has `"to": null`, an extra `"unreadable"` key giving the parse error, and the next
entry's `from` is `null`. A `W_MEMORY_UNREADABLE` warning on stderr names the file and the commit. A
different Memory document whose frontmatter does not parse is skipped with the same warning.
New in 0.3.2: a revision written in a newer element `format` than this WingFoil reads is reported the same
way, its status not read: `"to": null`, `"unreadable": "E_INVALID_FORMAT: this file is written in format 2;
this WingFoil reads up to format 1: upgrade WingFoil"`, and the warning naming the commit.

- **Commit:** none.
- **Errors:** missing id → exit `2`; unknown id → exit `1`.

### `wingfoil memory search`

Find documents by keyword and/or metadata.

```
wingfoil memory search [<keyword>] [--type <type>] [--status <status>] [--tag <tag>] [--verify] [--full]
```

The keyword is a case-insensitive substring matched against each document's title, id, tags and body
— a title/id/tag match ranks above a body-only match. It is not semantic search. The filters narrow by
frontmatter (`--type` and `--status` exactly, `--tag` exactly). With no keyword, the filters alone
browse by metadata.

```console
$ wingfoil memory search --status approved --type task
query: ""
matches:
  id                      status    title
  task-001-my-first-task  approved  My first task
```

New in 0.4: each match is a compact record, `id`, `status`, `title` (then `unverified`, below), the same in
`--format json` and `yaml`: `{"query":"","matches":[{"id":"task-001-my-first-task","status":"approved","title":"My
first task"}]}`. `--full` prints each match whole, as 0.3 printed it — `path`, `id`, `title`, `type`, `status`,
`tags` — so a script that reads `path`, `type` or `tags` passes `--full`:

```console
$ wingfoil memory search --status approved --type task --full
query: ""
matches:
  path                                        id                      title          type  status    tags
  docs/memory/task/task-001-my-first-task.md  task-001-my-first-task  My first task  task  approved  demo, quickstart
```

No match is still a success (exit `0`), with `"matches": []` and
`"message": "no documents matched the query"`.

New in 0.4: `--verify` reads each match's history as [`memory history`](#wingfoil-memory-history) does and marks a
match whose history holds a commit the governance checks of `wingfoil verify` flag: such a match carries
`unverified`, the shas of those commits, oldest first (the entries `memory history <id>` marks). A match with no
flagged commit, and every match without `--verify`, has no such key. It reads every match's history, so it is slower
than a plain search. In the compact record `unverified` follows `title`.

New in 0.3: every match is a Memory element, with an `id` and a `type`. A Markdown file under a
Memory directory with neither, such as an old plan with no frontmatter, is left out. A file whose
frontmatter is not valid YAML, or a symbolic link, is left out too, and a `W_MEMORY_UNREADABLE` warning
on stderr names it. One bad file no longer fails the search. New in 0.4: the warning reads `unreadable frontmatter
in <file>: <reason>` only for a frontmatter that does not parse; a file left out for any other cause — a symbolic
link, a newer `format:` — reads `left out <file>: <reason>`, the reason unchanged. With `--type`, the warnings name
only the files that type could hold: a file on a path the type's `path` pattern can produce, or a document in a
newer `format:` whose `type:` is that type.

New in 0.4: a `--type` that `memory.yaml` does not declare, the empty value included, is refused before any document
is read, exit `2`, naming the declared types in `memory.yaml`'s order:

```console
$ wingfoil memory search --type story
error: invalid flag value: --type 'story' is not a type memory.yaml declares (declared: adr, bug, decision-log, plan, release, release-line, task, tech-spec)
```

- **Commit:** none.

### `wingfoil memory show`

Show one document as the `wingfoil://memory/{type}/{id}` Resource serves it: its metadata, path and whole file.

```
wingfoil memory show <id>
```

New in 0.4. Read-only; reads the working tree. `<id>` is a full id or a short reference (see [Short element
references](#short-element-references)). It prints what the MCP Resource `wingfoil://memory/{type}/{id}` serves for the
element, archived documents included: `id`, `type`, `status` and `title` — the Resource's `metadata`, the same values in
the same order — then `path`, the document's root-relative path, then `text`, the whole file, frontmatter and body,
byte for byte the Resource's text. The command and the Resource read through one function, so they cannot differ. A
file of the same type that cannot be read is a `W_MEMORY_UNREADABLE` warning on stderr, as the Resource returns it in
`warnings`. It takes no `--full`: it prints one record.

```console
$ wingfoil memory show task-001-my-first-task
id: task-001-my-first-task
type: task
status: draft
title: My first task
path: docs/memory/task/task-001-my-first-task.md
text:
  ---
  id: task-001-my-first-task
  type: task
  title: "My first task"
  status: draft
  format: 1
  ---

  <!-- task body. `wingfoil memory add` copies this scaffold, setting only `id`, `title` and
  …
```

```console
$ wingfoil memory show task-1 --format json
{"id":"task-001-my-first-task","type":"task","status":"draft","title":"My first task","path":"docs/memory/task/task-001-my-first-task.md","text":"---\nid: task-001-my-first-task\ntype: task\ntitle: \"My first task\"\nstatus: draft\nformat: 1\n---\n\n<!-- task body. … -->\n"}
```

- **Commit:** none.
- **Errors:** an id no document carries, or a document whose `type` `memory.yaml` does not declare (where the Resource
  answers `resource not found`) → exit `1`, `document not found: <id>`; a short reference matching several elements →
  exit `1`, every candidate listed; no `<id>` → exit `2`, `missing required argument: <id>`.

### `wingfoil memory types`

List the types `memory.yaml` declares, or print one type's resolved definition.

```
wingfoil memory types [<type>] [--full]
```

New in 0.4. Read-only; reads the working tree's `memory.yaml`. Without `<type>` it lists every declared type, in
`memory.yaml`'s order, under `types` — the values the `wingfoil://memory/{type}` Resources accept — one compact
record per type: `type`, `path` and `id_pattern` (`null` when the type declares none), the same in `--format json` and
`yaml`. `--full` prints each record whole. With `<type>` it prints that type's whole record alone, and `--full`
changes nothing.

The whole record is the type's resolved definition: `type`; `path`; `id_pattern`, `name`, `description`, `tags` and
`template` as `memory.yaml` declares them, each left out when it does not; `amendable`, `false` when absent; `states`,
the state machine that applies — the type's own, else `defaults.states`, else WingFoil's built-in one — and
`states_from`, `type`, `defaults` or `built-in`, saying which.

```console
$ wingfoil memory types
types:
  type          path                              id_pattern
  adr           docs/memory/adr/{id}.md           adr-{n}-{slug}
  bug           docs/memory/bug/{id}.md           bug-{n}-{slug}
  decision-log  docs/memory/decision-log/{id}.md  dl-{n}-{slug}
  plan          docs/memory/plan/{scope}/{id}.md  {workflow}-{phase}-plan
  release       docs/memory/release/{id}.md       release-{n}
  release-line  docs/memory/release-line/{id}.md  rl-{n}
  task          docs/memory/task/{id}.md          task-{n}-{slug}
  tech-spec     docs/memory/tech-spec/{id}.md     spec-{n}-{slug}
```

```console
$ wingfoil memory types task --format json
{"type":"task","path":"docs/memory/task/{id}.md","id_pattern":"task-{n}-{slug}","template":{"frontmatter":{"required":["id","type","title","status"]},"file":"memory/templates/task.md"},"amendable":true,"states":{"sequence":["draft","pending","approved"],"gates":{"pending":{"reject":"draft"}}},"states_from":"defaults"}
```

A `<type>` that `memory.yaml` does not declare, the empty value included, is refused before anything else is read,
exit `2`, naming the declared types in `memory.yaml`'s order:

```console
$ wingfoil memory types story
error: invalid argument: <type> 'story' is not a type memory.yaml declares (declared: adr, bug, decision-log, plan, release, release-line, task, tech-spec)
```

- **Commit:** none.

### `wingfoil memory validate`

Run the checks `memory submit` runs on a document, and report what it would refuse, writing nothing.

```
wingfoil memory validate [<document>] [--workflow <ref> --step <key> [--require <fields>]]
```

New in 0.4. With `--workflow` and `--step` it checks the elements a workflow step created, instead of one document: see
[the step form](#the-step-form-of-memory-validate) below. `<document>` is a document id (or a short reference), or the path of a Memory document — a value holding a
`/` or ending in `.md`. It runs the checks [`memory submit`](#wingfoil-memory-submit) runs on the document, through the
same function, so a change to those checks reaches both commands: the committed `memory.yaml`, the document and its
status at `HEAD`, the legal `submit` transition and its WIP limit, the required fields, the rendering and, last, the secret scan (`spec-007`, the one `memory submit` runs: a blocking finding
is a finding of the report, a warning finding is printed as a warning and the exit stays `0`), on the
working tree's content. It writes nothing — no file, no index entry, no commit — and takes no `--dry-run`. It runs no
git identity, team membership or agent check: those are `memory submit`'s as a command that writes, so it works in a
clone with no git identity.

It prints a report on stdout: `target`, the operand as given; then, when the checks located the document, `id`,
`path`, `type`, `from` and `to` (the transition `memory submit` would make); then `findings`. A clean document has no
finding and exits `0`. Otherwise `findings` holds one `{code, message}` entry, the refusal `memory submit` would
print, word for word; after the report the command writes `error: memory submit would refuse <id>: <message>` and exits
`1` (`<id>` is the element's full id, or the operand when no document was located).

```console
$ wingfoil memory validate task-001-my-first-task
target: task-001-my-first-task
id: task-001-my-first-task
path: docs/memory/task/task-001-my-first-task.md
type: task
from: draft
to: pending
findings: (none)
```

With the document's `title` blanked in the working tree, by path:

```console
$ wingfoil memory validate docs/memory/task/task-001-my-first-task.md
target: docs/memory/task/task-001-my-first-task.md
id: task-001-my-first-task
path: docs/memory/task/task-001-my-first-task.md
type: task
from: draft
to: pending
findings:
  code        message
  VALIDATION  missing required field on submit: title
error: memory submit would refuse task-001-my-first-task: missing required field on submit: title
```

Under `--format json` the report is the stdout line and the error document the stderr line:

```console
$ wingfoil memory validate docs/memory/task/task-001-my-first-task.md --format json
{"target":"docs/memory/task/task-001-my-first-task.md","id":"task-001-my-first-task","path":"docs/memory/task/task-001-my-first-task.md","type":"task","from":"draft","to":"pending","findings":[{"code":"VALIDATION","message":"missing required field on submit: title"}]}
{"error":"memory submit would refuse task-001-my-first-task: missing required field on submit: title"}
```

A path is refused before any check, with no report, exit `1`: a path outside the project root, or reached through a
symbolic link; a path no declared type's `path` pattern produces (`not a Memory document path: <path> (no type
memory.yaml declares has a path pattern that produces it)`); a missing file (`no such file: <path>`); a file whose
frontmatter has no readable `id`; a file other than the one `HEAD` resolves that `id` to.

```console
$ wingfoil memory validate README.md
error: not a Memory document path: README.md (no type memory.yaml declares has a path pattern that produces it)
```

#### The step form of `memory validate`

```
wingfoil memory validate --workflow <ref> --step <key> [--require <fields>]
```

New in 0.4 (`bug-296`). It checks that every element the step created (or adopted) carries the `template.frontmatter.required`
fields of its type — `title` always included — plus each field of `--require`, a comma-separated list, with or without
`[ ]`. `<ref>` is an open instance (an instance id, or a workflow name) and `<key>` the step's full key as `workflow next`
prints it; a key without its scope names every step of the phase, and their elements are checked together. A phase that
declares no `memory.add` has its scope element checked; a step that created nothing passes. It is read-only and reads
everything at `HEAD`, so a field blanked in the working tree only is not a finding; the check is `memory submit`'s
`requireRequiredFields`, with the exemptions of `memory.yaml`'s `template.frontmatter.exempt`.

It prints `{instance, step, require, elements: [{type, id, path, findings: [{code, message}]}]}`, each message worded as
`memory submit` words it without "on submit" (`missing required field: severity`). With a finding it then writes
`error: required fields not filled in <n> of <m> elements of <key>` and exits `1`.

- **Exit `0`:** no finding, or no element to check. **Exit `1`:** a finding; also a project or configuration that cannot
  be read. **Exit `2`, with no report:** a `<document>` together with `--workflow`, `--step` or `--require`; `--workflow`
  or `--step` alone; `--require` without them; a blank or malformed field list; an instance or a step that does not
  resolve; a phase with neither a `memory.add` nor a scope element.

- **Commit:** none.
- **Errors:** a finding → exit `1`, after the report (above); a refused path → exit `1`; no `<document>` and no step
  form → exit `2`, `missing required argument: <document>`.

---

## Directives — rules bound to roles

A directive is a Markdown file under `.wingfoil/directives/built-in/` (shipped by WingFoil, cannot be
removed) or `.wingfoil/directives/custom/` (yours). `roles.yaml` binds directives to roles, plus a
`global:` list that applies to every role.

### `wingfoil directives list`

List directives with the roles each is assigned to.

```
wingfoil directives list [--role <role>] [--full]
```

New in 0.4: each entry is a compact record, `id` and `title` (the file's), `assignment` (the roles, `global (all
roles)` or `unassigned`) and `precedence`, the same in `--format json` and `yaml`. `precedence` says which of the
files that define one id is in force: `applies` for the one WingFoil uses — a `custom/` file over a built-in one,
then the smallest path — and `shadowed` for every other; an id one file defines `applies`. It says which file is in
force for the id, whatever `--role` keeps. `--full` prints each entry whole, as 0.3 printed it — `path`,
`frontmatter` (`id`, `name`, `kind`, …), `roles`, `global` and `assignment` — with `precedence` after
`assignment`. `--role` keeps only the directives that apply to that role, globals included.
[`directive show <id>`](#wingfoil-directive-show) prints the file that applies for one id, with its text.

```console
$ wingfoil directives list --role qa
entries:
  id                title                     assignment          precedence
  documentation     Documentation             global (all roles)  applies
  security          Security                  global (all roles)  applies
  testing           Testing                   developer, qa       shadowed
  doc-versioning    Documentation versioning  global (all roles)  applies
  security-secrets  Secret hygiene            global (all roles)  applies
  testing           Testing (ours)            developer, qa       applies
warnings:
  ⚠ directive 'testing' defined in directives/built-in/testing.md, directives/custom/testing.md; using directives/custom/testing.md
```

The payload also carries `warnings`, which lists what the entries cannot show:
- an entry under `.wingfoil/directives/` that cannot be read (a symbolic link whose target does not
  exist, a file or directory without permission, a directory link back to one of its own parents),
  which is skipped and named there while the other directives are listed;
- without `--role`, every binding in `roles.yaml` that names a directive with no file (one warning per
  role, and one for a `global:` entry; new in 0.3.2), every id defined by two files (and the one in
  force), and every directive whose declared `scope` contradicts `roles.yaml`'s `global:` list
  (`roles.yaml` decides) or is a value other than `global`. A directive that declares no `scope` is not
  reported;
- with `--role`, a role with no assignments of its own, a binding with no directive file, and
  shadowed ids. The no-assignments warning needs a `roles.yaml`: with none, nothing is bound and no
  role warning is printed (new in 0.3.2).

- **Commit:** none.
- **Errors:** no `.wingfoil/` at the project root → exit `1`, `WingFoil not initialized (no .wingfoil/ directory at the project root): run 'wingfoil init' first`;
  `.wingfoil/directives/` itself unreadable, or an invalid directive file or `roles.yaml` → exit `1`. A
  directive file missing a required header field (`id`, `name`, `type`, `kind`, `title`) is refused with
  `invalid directive: missing required field '<field>'`, after the file's name (new in 0.3.2).
  A `roles.yaml` that exists but cannot be read (a symbolic-link loop included) → exit `1`,
  `.wingfoil/roles.yaml cannot be read (…)`; an absent one, or a symbolic link whose target does not
  exist, means nothing is bound (new in 0.3.2).

### `wingfoil directive show`

Show the directive file that applies for an id, with its body and the warnings that name it.

```
wingfoil directive show <name>
```

New in 0.4. Read-only; reads the working tree, as `directives list` does. `<name>` is a directive `id`. It prints
the one file that applies for that id (`precedence: applies` in `directives list`): its `directives list --full`
entry (`path`, `frontmatter`, `roles`, `global`, `assignment`, `precedence`), then `body`, the file's text after its
frontmatter block, then `warnings`, the warnings of `directives list` that name the id — the files that define it
too, a `scope` that `roles.yaml` contradicts — empty when there are none.

```console
$ wingfoil directive show testing --format json
{"path":"directives/custom/testing.md","frontmatter":{"id":"testing","name":"Testing","type":"directive","kind":"custom","title":"Testing (ours)"},"roles":["developer","qa"],"global":false,"assignment":"developer, qa","precedence":"applies","body":"\n# Testing (ours)\n\nEvery bug fix starts with a failing test.\n","warnings":["directive 'testing' defined in directives/built-in/testing.md, directives/custom/testing.md; using directives/custom/testing.md"]}
```

- **Commit:** none.
- **Errors:** an id no directive file defines → exit `1`, `unknown directive: <name>`; no `<name>` → exit `2`,
  `missing required argument: <name>`; no `.wingfoil/` at the project root, or an invalid directive file or
  `roles.yaml` → exit `1`, as `directives list`.

### `wingfoil directive create`

Create a custom directive from a scaffold.

```
wingfoil directive create --name <name>
```

```console
$ wingfoil directive create --name api-style
{
  "name": "api-style",
  "path": ".wingfoil/directives/custom/api-style.md"
}
```

Then write the rule into the file's body. To adapt a **built-in** directive, create a custom one with
the same id: it takes precedence, and `directives list` reports the override.

- **Commit:** `wf(directive): create <name>`
- **Errors:** missing `--name` → exit `2`; the directive already exists → exit `1`.

### `wingfoil directive assign`

Assign one or more directives to a role in `roles.yaml`.

```
wingfoil directive assign --directive <name[,name...]> --role <role> [--force]
```

```console
$ wingfoil directive assign --directive api-style --role developer
{
  "directives": [
    "api-style"
  ],
  "role": "developer",
  "assignments": [
    "code-quality",
    "testing",
    "determinism",
    "api-style"
  ]
}
```

- **Commit:** `wf(directive): assign <name> to <role>`. It raises `roles.yaml`'s `version:` by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1), in place or under `--force`; a `roles.yaml` written for the first time starts at `version: 1.0`.
- **Errors:** missing option → exit `2`; role not in the committed `dna.yaml` → exit `1`. A `roles.yaml` that exists and
  cannot be read → exit `1`, `.wingfoil/roles.yaml cannot be read: permission denied` (or `is a directory, not a file`,
  or `cannot be read (<code>)`), the file named from the project root, nothing written.
  A `version:` that cannot be raised in place → exit `1`, nothing written ([the `version:` raise](#the-configuration-version-raise)).
- **`--force`** — New in 0.3. `directive assign` edits `roles.yaml` in place, keeping its
  comments and layout. When it cannot — for example, the role's list is written inline as
  `developer: [code-quality]` — it refuses with exit `1`, writes nothing, and says
  `error: roles.yaml cannot be updated in place; edit assignments.<role> by hand, or pass --force to rewrite the whole file`.
  This applies whether or not the file has comments (0.2.2 rewrote a file without comments silently).
  `--force` allows the rewrite: the whole file is written again from its parsed content, one commit
  holds only `roles.yaml`, and a warning on stderr names what was not kept:
  `warning: roles.yaml was rewritten as a whole file (--force): comments are not kept, and neither are quoting, flow style, blank lines, line endings or number formatting (1.0 becomes 1)`.
  `--force` changes nothing when the in-place edit works. A project with no `roles.yaml` yet gets
  one written whole without the flag, since there is nothing to keep.

### `wingfoil directive remove`

Delete a custom directive.

```
wingfoil directive remove <name>
```

A directive still assigned to a role is refused
(`error: cannot remove 'api-style': still assigned to role 'developer'`). There is no unassign command
in 0.3: delete the name from `roles.yaml`, **commit** that change, then run `directive remove`.
Built-in directives are refused (`error: built-in directives cannot be removed`).

The directive is looked up as committed at `HEAD`. A directive file no commit records is unknown, and
the message says what your working tree holds
(`error: unknown directive: api-style — the working tree's '.wingfoil/directives/custom/api-style.md'
defines it [git status '??'], but no commit of this repository records it, …; commit '…' first, then
retry`). A committed directive you deleted or edited without committing is refused naming its
`git status` code.

- **Commit:** `wf(directive): remove <name>`
- **Errors:** still assigned, built-in, unknown (including a directive no commit records), or a
  directive file with uncommitted changes → exit `1`.

---

## Workflow

### `wingfoil workflow end`

End a complete workflow: move its plan element to done; the previous open workflow becomes active.

```
wingfoil workflow end [<ref>]
```

`<ref>` is a workflow name (its most recently started open instance) or the id of an
open instance; without it, the active instance. It decides at `HEAD`, as `workflow next` does: the plan,
the workflow files and the deduction of the instance's steps.

It refuses an instance that is not finished: one whose plan is still `draft` (run
`wingfoil memory submit <id>` once its body is written), and one whose steps are not all complete — the error names the current step, and a
`hint:` line says that `wingfoil memory deprecate <id>` abandons the instance instead. It also refuses, before anything is
written and under `--dry-run` too, a plan whose `### Retrospective` holds no line outside HTML comments (`None` counts):
`plan <id> has no ### Retrospective entry`, with a `hint:` to write a line under it, commit the plan and run `workflow
end` again. This is the rule of the governance check's `plan-retrospective`; it applies when the plan, or the plan
type's template at `HEAD`, has that heading, so a project whose plans have no such section ends them as before
(`bug-532`). Otherwise it moves
the plan `active → done` and prints the ended instance and the one now active (`active: none` when none is
left open); `--format json|yaml` prints `{"baseline": {…}, "ended": {…}, "active": {…} | null, "commit": "<sha>"}`.

```console
$ wingfoil workflow end
ended report-bug (report-bug-minor-v1-plan)
active: release-cycle (release-cycle-minor-v1-plan)
```

- **Errors:** no open instance → `no active workflow to end`; a `<ref>` that names a workflow or an instance
  plan with no open instance → `workflow is not open: <ref>`; a `<ref>` that names neither (a phase plan's
  id included) →
  `unknown workflow: <ref>`; a `draft` plan → `workflow '<name>' was not submitted: run wingfoil memory
  submit <id>`; an incomplete instance → `workflow '<name>' is not complete: current step <key>`; a plan with no
  Retrospective entry → `plan <id> has no ### Retrospective entry`; all exit `1`. More than one `<ref>` → exit `2`.
- **Commit:** `wf(plan): finalize <id> [active → done]`, the plan file only.

### `wingfoil workflow list`

List the workflows you can run now, as committed at `HEAD`.

```
wingfoil workflow list [--all] [--full]
```

Read-only. It reads the workflow files, `memory.yaml`, `dna.yaml` and the Memory
documents **as committed at `HEAD`**, not the working tree (see [Git side effects](#git-side-effects)), so
it answers from the same state as the other workflow commands. An uncommitted change to one of those inputs
does not change the answer: it is reported as a `W_UNCOMMITTED_INPUTS` warning naming the file. So is an
uncommitted change to `roles.yaml` or a directive file, which `workflow next`, `status` and `show` read at
`HEAD` too.

Without `--all` it lists the workflows you can start (`startable`), plus an includable workflow when an
open workflow has reached a phase that includes it — `dev-loop` while a `release-cycle` is in its
development phase. An open workflow is a `plan` document in `draft` or `active` that names it (see
`workflow show`). With `--all` it lists every workflow the configuration loads, sorted by name. New in 0.4: each
entry is a compact record, `name`, `startable` and `executableNow`, the same in `--format json` and `yaml`; `--full`
prints each entry whole, as 0.3 printed it, with `includable` and `description` too. Each diagnostic of the payload is
also a warning on stderr, under every format (new in 0.4; `workflow show` does the same):

```console
$ wingfoil workflow list --format json
{"baseline":{"rev":"HEAD","commit":"<sha>"},"workflows":[{"name":"adr-ingest","startable":true,"executableNow":true}, …],"diagnostics":[]}
$ wingfoil workflow list --full --format json
{"baseline":{"rev":"HEAD","commit":"<sha>"},"workflows":[{"name":"adr-ingest","startable":true,"includable":false,"description":"Capture an ADR on demand","executableNow":true}, …],"diagnostics":[]}
```

With no `workflows.yaml` at `HEAD` it lists nothing and adds `"message": "no workflows defined"`, exit `0`.

This replaces the 0.2.x output, which printed `workflows.yaml` and every workflow file with their phases;
`wingfoil workflow show <name>` prints a workflow's phases now. The MCP Resources `wingfoil://workflows`
and `wingfoil://workflows/{name}` keep the 0.2.x content and read the working tree in v0.3.

`diagnostics` carries the warnings of the load and of the checks against the rest of the configuration
(below), then the warnings about uncommitted inputs and about Memory documents that could not be read. A
warning does not change the exit code; an error in any of the files exits `1`, with every diagnostic in
the error's details.

New in 0.4: only one error leaves `workflow list` answering; every other error fails it, exit `1`. A workflow file that declares neither
`startable` nor `includable` is reported as `E_WORKFLOW_NEITHER_STARTABLE_NOR_INCLUDABLE` in `diagnostics`, with
severity `error`, and the other workflows are listed, exit `0`; with `--all` the file's workflow appears with
`startable: false` and `includable: false`. `workflow show`, `next`, `status`, `tree` and `agent list` answer the same
way, and the commands that write (`workflow start`, `end`, `finalize`, `adopt`, `rekey`, `create`, `remove`,
`memory add --workflow`, `agent execute`) still refuse, naming the file. The loader also warns,
`W_BINDING_KEY_UNUSED`, about a `bindings.yaml` key that no token of a loaded workflow uses, and refuses the five
shapes `CHANGELOG.md` lists for 0.4: a `where.type` that is not the iterated type, a list holding any other value, or an empty list, under a Memory
`iterate_over`; an empty `type` list in a selection; an unknown key under `fallback`; an action binding with `manual`
and `args`. An unknown key in `produces`, `approval` or `awaits` was already refused; only its message changed.

New in 0.4: `workflow list`, and no other command, also warns about a `memory.add` action that declares an
argument `memory add` has no way to take. The warning is `W_ACTION_ARGUMENT_NOT_PASSED`, one per argument, for every
workflow the configuration loads, with or without `--all`, after every other diagnostic. Its `file` is the workflow's
file, its `path` is `phases[<p>].actions[<a>]`, and its message starts `memory.add argument '<name>' cannot be passed:`
and ends with the reason: `type '<type>' has no token {<name>} in its id_pattern or path`; `memory add --set reserves
the name '<name>'`, for `id`, `type`, `status`, `title`, `tags`, `n`, `slug`, `date` and `author` (`type`, `title` and
`tags` are options of `memory add`, so they are never reported); or `memory add generates the numeric token {<name>}`,
for a counter such as `{nnn}`. The argument stays in the action, and is left out of the command `workflow next` offers.

The workflows are also checked against the rest of the configuration: a phase `role` or
`approval: { by_role }` that `dna.yaml`'s `team.roles` does not define (`E_PHASE_ROLE_UNKNOWN`), an
`approval: { by_person }` that names no `team.members[]` entry, a Memory type `memory.yaml` does not
register (in `element`, `iterate_over`, `memory.add(type: …)` or a `produces` owner), an `iterate_over`
collection that resolves to no list, and a `cadence` event that can never fire are errors (exit `1`).
A `{<type>.<field>}` token outside its scope, a phase whose actions its element's state machine cannot
apply, a `fallback` that does not match the reject it answers, and (new in 0.4) a phase whose actions
hold an `agent.<x>` action, such as `agent.execute`, under a role no `team.agents` entry with an `adapter`
executes — always so for a human-only role — (`W_WORKFLOW_AGENT_ROLE_UNEXECUTED`, `phase '<name>' declares
agent.execute under role '<role>', but no team.agents entry with an adapter executes as '<role>'`) are
warnings. Without `dna.yaml` or
`memory.yaml` the checks that need it cannot run: each missing file is reported as a
`W_WORKFLOW_CHECKS_NOT_RUN` warning naming the checks that were skipped. The command fails (exit `1`)
when `dna.yaml` or `memory.yaml` is present but invalid.

- **Commit:** none.

### `wingfoil workflow next`

Print the next step of an open workflow: its verb, role, element, directives and bindings, as committed at HEAD.

```
wingfoil workflow next [<ref>] [--assigned-to <who>]
```

| Option | Description |
|---|---|
| `--assigned-to <who>` | Keep only the steps whose role `<who>` holds: `me` (the `team.members[]` entry whose email is your git identity's), a member's name or email, or a role name. |

Read-only, and it reads `HEAD` as `workflow list` does: an uncommitted change is
reported as `W_UNCOMMITTED_INPUTS`, never read. `<ref>` is a workflow name (its most recently started open
instance) or the id of an open instance; without it, the active instance (the most recently started one).

The answer is the instance's **frontier**, the steps that are ready now. The first is the next step; the
others are listed under `more` (several tasks iterated in parallel give several ready steps). Each step
reports its `key` (`<workflow>.<phase>`, then `@<type>:<id>` for the element it runs on, e.g.
`dev-loop.red@task:task-130`), its `trail` from the instance down, its `scope`, its `role`, the members who
hold it and whether an agent runs as it (`agentRole`), the role's directives (`id` and `title` only; their
text is what `agent execute` loads), and each action with its interpolated text and its binding:

New in 0.4, a phase may select its role from a field of the element it runs on (`role: { by_field, cases, default }`).
The step's `role` is then the resolved one, and `roleSelection` (`{ field, value, by }`, `null` for a plain role) says
which field chose it: `by` is `case`, or `default` when no case names the value or the field has no value. The console
prints `role: developer (an agent role), selected by kind: feature`, with ` (default)` after the value when the default
chose it, or `selected by default: field 'kind' has no value`. A value no case names, with no `default`, and a phase
bound to no element give `role: null`, `roleSelection.by: null`, the console line `role: (unresolved: field 'kind')` and
a `W_PHASE_ROLE_UNRESOLVED` warning; the command still exits `0`, and `agent execute` refuses such a step unless
`--role` is given. `--assigned-to` filters on the resolved role.

- `wingfoil`: the whole command, with the step's operands filled and placeholders for what only you can
  give — `memory add` or a Memory verb, as described below;
- `agent`: `wingfoil agent execute --workflow <instance> --step <key>`.

New in 0.4, the offered `memory add` carries the arguments the action declares, in this order: `--type <T>`;
`--title` with the action's title, else `<title>`; `--tags` with its tags joined by commas (an empty `tags: []` adds no `--tags` operand); one `--set <name>=<value>`
per other argument that names a token of the type's `id_pattern` or `path` that `--set` can fill; a placeholder such as
`--set version=<version>` per such token the action does not give; then `--workflow` and `--step`. A value
taken from an element must use only the id characters (`a-z`, `0-9`, `-`, `.`): one that has none, or that holds
anything else, prints as the placeholder of its argument. The console quotes an element a shell would misread, as in
`--title 'Fixed title here'`, a declared value spelled like a placeholder included (`--title '<draft>'`), and never a
placeholder. The first word of a command is also quoted when it holds `=` or is a word a shell reserves (`'A=1' emit x`,
`'if' x`), since a shell would read it as an assignment or a keyword.

New in 0.4, a Memory verb offers **one command per element**, because each verb takes one id. `argv` is the first
command, and `commands` lists them all when there are two or more. An element whose state has no edge for the verb is
in no command, and neither is an element already `deprecated` for `memory deprecate`: the action's `notOffered` lists it
with the reason, `no approve edge from 'draft'`, and the console prints it on a `not offered:` line. When no element remains the binding has no `argv`. `<id>` stands for an element not
known yet, and `approve` and `reject` end with `--reason <reason>`.

New in 0.4, once the step has created an element of the type a `memory.add` action adds, the action reports it in
`done`, its binding has no `argv`, and the console prints `- <action> — done: <ids>`. `memory add --workflow --step`
stays accepted for a further element of that step. While such an element is short of the state the phase leaves it
in, or of a `{ type, path }` file, the step's `pendingCreated` lists each one with its `element`, `reaches` and
`missingPaths`, and the console says so: `evidence missing: created (bug-001-login is draft, the phase leaves it
pending)`.

The `memory add` command runs as printed (see [`memory add`](#wingfoil-memory-add)). The `agent` binding runs as
printed (see [`wingfoil agent execute`](#wingfoil-agent-execute)). A step that waits for a third party is completed by a
phase record that [`wingfoil workflow finalize`](#wingfoil-workflow-finalize) writes; its "waiting for" line names the
whole command.

The other binding kinds:

- `manual`: for a state change WingFoil has no command for yet, the commit subject the step expects, e.g.
  `wf(task): start task-130 [backlog → in-progress]`, `wf(bug): sync bug-12 [in-review → in-progress]`; for an
  action or a check that `workflows/bindings.yaml` binds `manual: true`, nothing more: a person performs or confirms
  it, and a manual check raises no `W_WORKFLOW_UNBOUND_TOKEN`;
- `run`: a command bound in `workflows/bindings.yaml`; `unbound`: none.

Checks are listed with their binding and `"evaluated": false`: nothing is run. A step also reports the
evidence still missing (`finalizable: true` when only a record is, which `workflow finalize` writes; new in 0.4,
`manualOnly: true` when no evidence WingFoil can check stands behind that step, so a person has to decide, and the
console appends `manual only: no evidence checks this step`), `fallback`, `reentered` and `reentryCommit` after a reject, `mode`, `allowedModes`, `distinctFrom` and a
recurring `cadence` (`lastRun: "not-recorded"`). The console view prints the key, trail, scope, role,
directive ids, actions with their bindings, the missing evidence and a "waiting for" or "human needed"
line; `--format json|yaml` prints the full payload,
`{"baseline": {…}, "instance": {…}, "complete": …, "next": {…}, "more": […], "diagnostics": […]}`.
Changed in 0.4: each entry of `diagnostics` is also written on stderr, one
`warning: <code> (<file>): <message>` line each (under `--format json` one `{"warning": …}` document, under `yaml`
one YAML document), as `agent list` does; the console no longer ends with an `<n> diagnostic(s): --format json lists
them` line, so stdout carries only the answer.

```console
$ wingfoil workflow next
workflow: decision-log-ingest (decision-log-ingest-rel-v0.3-consumer-feedback-loop-plan)
next step: decision-log-ingest.capture
  trail: decision-log-ingest.capture
  scope: (none)
  role: product-owner — held by Roberto Pompermaier
  directives: claim-evidence, doc-versioning, documentation, git-conventions, security, security-secrets, traceability
  actions:
    - memory.add(type: decision-log) [wingfoil: wingfoil memory add --type decision-log --title <title> --workflow decision-log-ingest-rel-v0.3-consumer-feedback-loop-plan --step decision-log-ingest.capture]
    - memory.submit [wingfoil: wingfoil memory submit <id>]
  evidence missing: produces
```

- **Exit `0`** for every deduced outcome, with a `message`: `no open workflows`;
  `no next step: workflow '<name>' is complete`; `no next step of workflow '<name>' is assigned to '<who>'`.
- **Warnings:** `--assigned-to <who>` that names no member (name or email) and no `team.roles` role, or
  `me` when your git identity's email is no member's, prints a `warning:` line; the filter then keeps no step.
- **Errors:** a `<ref>` that names a workflow with no open instance, or the id of an instance plan that is
  not open (a `done` one) → `workflow is not open: <ref>`; a `<ref>` that names neither (a phase plan's id
  included) → `unknown workflow: <ref>`; both exit `1`; an error in
  the workflow files → exit `1`, as `workflow list`; more than one `<ref>` → exit `2`.
- **Commit:** none.
- **MCP:** the Resource `wingfoil://workflows/-/next` returns the same `--format json` payload (no `<ref>`, no
  `--assigned-to`).

### `wingfoil workflow finalize`

Record that a step of an open workflow is complete, as an empty commit with the phase-record trailers.

```
wingfoil workflow finalize [<ref>] [--step <key>] [--reason <text>]
```

| Option | Description |
|---|---|
| `--step <key>` | The frontier step to record, by the key `workflow next` prints (e.g. `dev-loop.red@task:task-130`); without its scope (`dev-loop.red`), the one frontier step of that workflow and phase (new in 0.4). Default: the instance's next step. |
| `--reason <text>` | Why. Required on a phase that declares `approval:`, where it is recorded with an `Approver:` line as `memory approve` records it; optional elsewhere. Same shape rules as every `--reason`. |

Some phases have nothing in the repository to show they are done: a checkpoint (a
phase with no state, `produces`, selection or created evidence, such as `dev-loop.red`), a phase that waits
for a third party (`awaits:`), a step that was to create an element and created none, and an approval
that no Memory element carries. `workflow finalize` records such a step as complete, and `workflow next`
then moves past it. `<ref>` selects the instance as for `workflow next`.

The record is **one commit that changes no file**:

```
workflow: finalize <instance> <key>

Approver: <name> <email> (approver)     ← a phase with approval: only
Reason: <text>                          ← when --reason is given

WingFoil-Phase: <workflow>.<phase> completed
WingFoil-Instance: <instance>
WingFoil-Element: <type>:<id>           ← or WingFoil-Item: <collection>#<key>; none for a step with no scope
WingFoil-Version: <semver> (<sha>)
```

The subject is not a Memory operation, so `memory history` never lists it. The trailers share the last
paragraph with `WingFoil-Version:`, because git reads trailers from the last paragraph only. On a phase
with `approval:` your git identity must hold the `approver` role in the committed `dna.yaml`, and the
commit is authored by that same identity.

```console
$ wingfoil workflow finalize --step dev-loop.red@task:task-130
workflow: release-cycle (release-cycle-rel-v0.3-plan)
finalized: dev-loop.red@task:task-130 (3f1c…)
next step: dev-loop.green@task:task-130
  …
```

`--format json|yaml` prints `{"baseline": {…}, "instance": {…}, "finalized": {…}, "next": {…} | null, "commit": "<sha>"}`,
`finalized` and `next` as `workflow next` reports a step.

- **Errors, exit `1`:** a step not on the frontier → `step '<key>' is not on the frontier of <instance>`;
  a key without its scope naming several frontier steps → `step '<key>' names <N> steps of <instance>: give
  --step, one of: <key>, <key>` (new in 0.4);
  a step whose phase completes from evidence the repository can show → `phase '<workflow>.<phase>' completes from its evidence: <kinds>`;
  an instance with no next step → `workflow next`'s message (`no next step: workflow '<name>' is complete`);
  no open instance and no `<ref>` → `no active workflow to finalize`; a `<ref>` that selects no open
  instance → `workflow is not open: <ref>` / `unknown workflow: <ref>`, as `workflow next` answers it; on an approval phase, an identity
  without the `approver` role → `user not authorized to approve type '<type>'`; staged changes in the index
  → `refusing to commit '<subject>': the index holds staged changes (<paths>) …` (the record never takes
  them along); no git identity → `git identity not configured (user.name/user.email)`; an error in the
  workflow files, as `workflow list`.
- **Errors, exit `2`:** on an approval phase, no `--reason` → `missing required argument: --reason`; a
  blank or malformed `--reason`, on any phase; more than one `<ref>`.
- **Commit:** `workflow: finalize <instance> <key>`, no file changed.

### `wingfoil workflow status`

Print every open workflow, its pending approvals and who they are routed to, and the elements waiting at a gate, as committed at HEAD.

```
wingfoil workflow status [<ref>] [--full]
```

Read-only, and it reads `HEAD` from the same deduction as `workflow next`: an uncommitted
change is reported as `W_UNCOMMITTED_INPUTS`, never read. Without `<ref>`, every open instance, the active one
(the most recently started) first and marked `*`; with `<ref>` (a workflow name or an open instance id), that one.

For each instance: its element, its top-level phases (`complete`, `current`, `pending`, `skipped`, with the
iteration counts of an `iterate_over` phase), its frontier — the ready steps, each as `workflow next` reports it,
the line of a step marked `manualOnly` ending in `; manual only` (new in 0.4) — and its `late` elements (matched by a
live query after a later phase closed it).

Then the **pending approvals**: a step whose phase declares `approval:` and whose element sits in the gate state
the phase is there to decide (a task `in-review` at `dev-loop.review`), or, for a phase that moves no element
through a gate, a step whose only missing evidence is its phase record. Each is routed from `dna.yaml`:
`by_role` to every member holding the role, `by_person` to that member. When no member holds the role the
approval says `no approver found for role '<role>' in dna.yaml` and the command still exits `0`. Routing only
reports who is asked: a routed member without the `approver` role is flagged
`W_APPROVAL_ROLE_WITHOUT_AUTHORITY`, and only an approver can decide. Nothing is written.

Last, the **ungated elements**: elements sitting in a gate state of their type that no pending approval of an open
workflow carries, routed to the holders of the `approver` role. Changed in 0.4, the console prints them as one summary
line by default, their count and the count of each type, then the members and a hint:
`ungated elements: <n> (<type> <count>, …) — routed to <members>; --full lists them`. With `--full` it prints instead
`ungated elements: <n>` and one "human needed" line per element. With no member holding the `approver` role, the
summary line and every `--full` line say `no approver found for role 'approver' in dna.yaml` where the members go.
`--full` changes the console only: `--format json` and `--format yaml` print the same bytes with or without it.

New in 0.4, an ungated element may be **held** by an open workflow: one of its fields is named after the type of an
element a frontier step of that workflow runs on, with that element's id or its `version` as value (a bug whose
`release` is `minor-v0.4`, or `v0.4`, while a release cycle over `minor-v0.4` is on the frontier). The element a
frontier step runs on is held by that workflow too, whatever its fields, when it sits at its gate on a step that does
not approve it (a release in `planning` while its cycle's first phase writes a document). It stays ungated —
no step approves it now — and its `--full` line says who holds it instead of `no open workflow carries it`:

```console
  human needed: approve or reject bug-1-crash (bug, triaged; held by sw-life-cycle-1-plan's release release-1, no step of it approves it now) — routed to Morgan <morgan@example.invalid>
```

A pending approval is always a frontier step: an `iterate_over` phase puts one step per open candidate on the
frontier, so the approvals of several candidates can be pending at once.

An instance opened before `workflow start` wrote its `WingFoil-Start:` trailer (see `workflow start`) stays open
for now, and status warns about it (new in 0.4): a `warning: W_INSTANCE_PRE_MARKER (<plan file>): instance <id> is
kept by the pre-marker rule: restart it with workflow start` line on stderr, the last of its warnings, and the entry
in `diagnostics`. End it and start it again with `workflow start` to clear the warning.

Each pending approval, and under `--full` each ungated element, prints a **"human needed"** line naming the action
(`approve or reject`, or `finalize` for a phase record), the element ids or the step key, and the members it is
routed to. In v0.3 this output is the notification channel; hook delivery comes later. `workflow next` prints the
same line when its next step awaits an approval.

```console
$ wingfoil workflow status
open workflows: 2
* rl-minor-2 (release-line) — active, complete
    element: release:minor-2 (active)
    phases: submit complete, approve complete
  rl-minor-1 (release-line)
    element: release:minor-1 (planning)
    phases: submit complete, approve current
    frontier:
      - release-line.approve@release:minor-1 (developer; missing: state)
pending approvals: 1
  human needed: approve or reject minor-1 — routed to Morgan <morgan@example.invalid> (rl-minor-1, release-line.approve@release:minor-1)
```

`--format json|yaml` prints the full payload, `{"baseline": {…}, "active": …, "open": [{"instance", "complete",
"phases", "frontier", "late"}], "pendingApprovals": [{"step", "instance", "trail", "awaiting"}], "ungated": [{"type",
"id", "status", "heldBy"?}], "ungatedByType": [{"type", "count"}], "ungatedRoutedTo": […], "diagnostics": […]}`. New
in 0.4: `ungatedByType` counts the ungated elements per type, ascending by type, and a held element carries
`heldBy: {"instance", "element"}`.
Changed in 0.4: each entry of `diagnostics` is also written on stderr, one
`warning: <code> (<file>): <message>` line each (under `--format json` one `{"warning": …}` document, under `yaml`
one YAML document), as `agent list` does; the console no longer ends with an `<n> diagnostic(s): --format json lists
them` line, so stdout carries only the answer.

- **Exit `0`** for every deduced outcome; with no open workflow and nothing waiting at a gate, the message
  `no open workflows`.
- **Errors:** a `<ref>` that names a workflow with no open instance, or the id of an instance plan that is
  not open (a `done` one) → `workflow is not open: <ref>`; a `<ref>` that names neither (a phase plan's id
  included) → `unknown workflow: <ref>`; both exit `1`; an error in the workflow files → exit
  `1`, as `workflow list`; more than one `<ref>` → exit `2`.
- **Commit:** none.
- **MCP:** the Resource `wingfoil://workflows/-/status` returns the same `--format json` payload (no `<ref>`, and
  `--full` has no Resource: the payload is the same either way).

### `wingfoil workflow tree`

Print one workflow run as a tree of its phases and their evidence: an open instance, a closed run, or what a start would deduce.

```
wingfoil workflow tree <ref> [--preview [--element <type:id>|none]]
```

New in 0.4. Read-only, and it reads `HEAD` from the same deduction as `workflow status`. `<ref>` is read in this
order:

- an **open instance** (a workflow name or an open instance id, as `workflow status` selects it): its tree at `HEAD`;
- the id of a **closed instance plan** (a `done` or `deprecated` plan, or an `active` one that is no open instance
  any more): the run read at its **end** — the newest commit, the plan being followed by its id across moves, that
  moved the plan out of `draft`/`active` (`workflow end`'s `wf(plan): finalize`, or a `memory deprecate`), or moved
  the file so that it is no open instance any more, a move that leaves the plan `active` included — and
  deduced at that commit's first parent, so every status in the answer is the one the run ended with, not today's,
  except the run's `planStatus`, the plan's status at `HEAD`;
- with `--preview`, a startable workflow's name: what `workflow start <ref>` would deduce, the instance it would record
  added as the active one, with no start commit, no linkage and no record yet, and nothing written; `--element` is
  read as `workflow start` reads it. The preview checks `start`'s refusals but not the git identity or the team, and
  not the write side: the write guard and `memory add`'s checks of the plan type (its `id_pattern` and template).

The tree has one node per phase: its state (`complete`, `current`, `pending`, `skipped`); for a phase the deduction
evaluated (complete or current), a leaf's step key and evidence — the kinds and the missing ones, the element of a
`state` evidence with the commit that put it in its status (or `null`), the elements the step created, each
`produces` entry with its paths and whether they exist (a Memory document counts only when it is the instance's own), and the record commit — a plain `include`'s sub tree, and an
`iterate_over`'s counts with one entry per complete, entered or eligible candidate, each with its own tree. A pending
or skipped phase carries nothing more. Then the frontier (the steps `workflow next` would print; none for a closed run)
and the adoptions it needs (each step blocked on a creation, with its candidates, as `workflow adopt --plan` lists
them).

```console
$ wingfoil workflow tree bug-ingest-1-plan
run bug-ingest-1-plan (bug-ingest) — closed, plan done
  element: bug:bug-1-crash (triaged)
  start: <sha>, end: <sha>, deduced at: <sha>
phases:
  capture complete
  triage complete
  close-out complete
frontier: none
adoptions: none
```

An open run nests its includes and iterations under their phase, two spaces per level:

```console
  delivery current (eligible 1, entered 1)
    release-line:rl-1 entered
      approve complete
      releases current (eligible 1, entered 1)
        release:release-1 eligible
          sprint-planning current (missing: state)
```

One line per node, indented by its depth, with the counts `workflow status` prints or the missing evidence; a complete
candidate or a complete include is one line, and the head line of an abandoned instance (its element `deprecated` or
`superseded`) ends `, abandoned`. `--format json|yaml` prints `{"baseline", "run": {"instance", "open", "planStatus",
"startCommit", "endCommit", "deducedAt"}, "preview", "tree": {"workflow", "scope", "phases"}, "frontier", "adoptions",
"diagnostics"}`; each diagnostic is also a stderr `warning:` line, as for `workflow status` (no
`W_INSTANCE_PRE_MARKER`: `workflow status` alone reports it).

- **Exit `0`** for every run read.
- **Errors:** an instance plan with no end commit, or not open at its end commit's first parent → `workflow run never
  opened: <ref>`; a phase plan's id → `<ref> is a phase plan of <parent>, not a workflow run`; a workflow with no open
  instance → `workflow is not open: <ref>`, with the hint `wingfoil workflow tree <ref> --preview shows what a start
  would deduce`; anything else → `unknown workflow: <ref>`; under `--preview`, `workflow start`'s refusals; all exit
  `1`, as does an error in the workflow files; no `<ref>`, or `--element` without `--preview` (`invalid flag
  combination: --element needs --preview`) → exit `2`.
- **Commit:** none.
- **MCP:** not served, neither as a Resource nor as a Tool.

### `wingfoil workflow show`

Print one workflow resolved, its included workflows nested under their phases, as committed at `HEAD`.

```
wingfoil workflow show <ref>
```

Read-only, and it reads `HEAD` as `workflow list` does. `<ref>` is a workflow name, or
the id of a workflow instance (its `plan` document), which stands for that instance's workflow. Changed in 0.4, the
instance may be closed (a `done` plan) as well as open, and the payload then says which instance the id names:
`"instance": {"id", "workflow", "open"}`, `open` true for an open instance; a workflow name gives no `instance`.

For each phase it prints its `role` and that role's directives (`id` and `title`, the role's own and the
global ones, as `directives list --role` resolves them; new in 0.4, a `role` that selects by a field of the element is
printed as declared, its `directives` is empty and `roleDirectives` maps each role it names to its directive ids), its `actions` and `checks` with the binding each
token resolves to (`wingfoil`, `manual`, `agent`, `run` from `workflows/bindings.yaml`, or `unbound`;
checks are listed, never run: `"evaluated": false`), `produces` with the Memory type that owns each path,
`approval`, `awaits`, `fallback`, `iterate` (an `iterate_over` and its `where`) or `selection` (a `where`
alone), `mode`, `allowedModes` and `distinctFrom`, `cadence`, the kinds of evidence that complete the phase
(`state`, `created`, `produces`, `selection`, `include`, `awaits`, `record`), and, for a phase that includes
another workflow, that workflow resolved the same way under `sub`. The payload is
`{"baseline": {…}, "workflow": {…}, "instance"?: {…}, "diagnostics": […]}`, the diagnostics as `workflow list` reports them, except
`W_ACTION_ARGUMENT_NOT_PASSED`, which `workflow list` alone reports.

New in 0.4, a built-in binding's `argv` is the whole command `workflow next` offers, with placeholders where no
instance gives a value: `wingfoil memory submit <id>`, `wingfoil memory approve <id> --reason <reason>`, `wingfoil
memory reject <id> --reason <reason>`, `wingfoil memory deprecate <id>`, `wingfoil memory add --type <T> --title <title>
… --workflow <instance-id> --step <key>` and `wingfoil agent execute --workflow <instance-id> --step <key>`. An argument
the action declares literally is printed as declared; one that takes a value from an element is the placeholder of its
name as a whole, a list included (`--title <title>`, `--tags <tags>`, `--set release=<release>`).

- **Errors:** a name no workflow at `HEAD` has and no instance plan holds (a phase plan's id included) → `unknown workflow: <ref>`, exit `1`; an instance plan naming a workflow the registry does not load → `unknown workflow: <that workflow>`, exit `1`; an error in the workflow files → exit `1`, as `workflow list`; no `<ref>`, or more than one → exit `2`.
- **Commit:** none.

### `wingfoil workflow start`

Start a workflow: record it as a draft plan element and print its first step.

```
wingfoil workflow start <name> [--element <type>:<id>] [--title <title>] [--set phase=<v>] [--set scope=<v>]
```

| Option | Description |
|---|---|
| `--element <type>:<id>` | The element the workflow runs on, when the workflow declares one (`element:`), or — for a workflow that declares none — the element recorded as its context (new in 0.4); `<id>` may be a short reference (new in 0.3.2, see [Short element references](#short-element-references)) and the plan records the full id. `--element none` records no context (new in 0.4). Without it, the active workflow's element is used: if it has that type, or, for a workflow that declares none, if the active workflow declares an element. |
| `--title <title>` | The plan's title. Default: `<workflow> — <phase>`. |
| `--set phase=<v>` | The plan's `phase`. Default: the element's id, else `1`. New in 0.4: accepted, and the plan's `workflow` and `phase` written, whether or not the `plan` type's `id_pattern` or `path` holds a `{phase}` token. |
| `--set scope=<v>` | The plan's `scope` token, the folder its file goes in. Default: the workflow name. |

It decides at `HEAD`: the workflow files, `memory.yaml`, the element and the open
workflows. A started workflow is an **instance**, recorded as a Memory document of type `plan` whose
`workflow` names the workflow and whose `element` holds the element it runs on. The new instance becomes
the active one; the others stay open (`wingfoil workflow end` closes one).

Only `workflow start` opens an instance (new in 0.4): its `wf(plan): add <id>` commit carries the trailer
`WingFoil-Start: <name>`, which `wingfoil memory add` never writes. A plan added without it — by
`memory add --type plan` or by hand — after a started one is in its history is no instance, whatever it names;
a plan naming a workflow that is not loaded is no instance either, and `workflow list`, `status` and `next`
report it as a warning. Plans opened before any start wrote the trailer stay open, and `workflow status` warns
about each of them (`kept by the pre-marker rule: restart it with workflow start`).

- A workflow that declares `element: <type>` needs one: `--element`, or the active workflow's element of
  that type. It must be committed at `HEAD`; `--element none` is refused as a missing element.
- A workflow that declares no element records a context in its plan (new in 0.4): the element that
  `--element <type>:<id>` names (committed at `HEAD`), none with `--element none`, and otherwise the active workflow's
  element when the active workflow declares one (a bug reported during a release names the release). Started
  while the active workflow declares no element — another ingest, or the lifecycle — it records none.
- The plan's id comes from the `plan` type's `id_pattern` (`{workflow}-{phase}-plan` here). When the
  derived id is already taken on any branch, `-2`, `-3`, … is added to the phase; an id taken by a
  `--set phase=` is refused instead.

New in 0.4: it writes **one commit**, touching only the plan file: `wf(plan): add <id>`. The plan is
left `draft`, for you to write: fill its body, then run `wingfoil memory submit <id>` (`draft → active`),
which checks the `plan` type's required fields; no approver is needed. The instance is open from the start,
and `wingfoil workflow end` refuses it until the plan is submitted. With `--dry-run` it prints that commit's
plan. The output names the instance, the submit its plan owes and its first step, as `workflow next` prints
it; `--format json|yaml` prints `{"baseline": {…}, "instance": {…}, "next": {…} | null, "commits": ["<add sha>"],
"submit": "wingfoil memory submit <id>"}`.

```console
$ wingfoil workflow start release-cycle --element release:minor-v1
started release-cycle as release-cycle-minor-v1-plan
plan release-cycle-minor-v1-plan is draft: write its body, then run wingfoil memory submit release-cycle-minor-v1-plan
next step: release-cycle.ship@release:minor-v1
  …
```

A project's `memory.yaml` must declare a `plan` type; `wingfoil init` declares one.

- **Errors (exit `1`):** `unknown workflow: <name>`; `cannot start a sub workflow directly: <name>`;
  `memory type 'plan' is not declared in memory.yaml; workflow start records an instance as a plan element`;
  `workflow '<name>' needs a <type> element: give --element <type>:<id>` (also for `--element none`);
  `element not found: <type>:<id>`; `plan id already exists: <id>`.
- **Errors (exit `2`):** no `<name>`, more than one positional, a malformed `--element` other than `none`
  (`malformed element-ref "<ref>": expected <type>:<id>`), a `--set` other than `phase=` / `scope=`, or a
  `--set` value refused as `memory add` refuses it (`--set scope holds a '.' or '..' path segment:
  "../../etc"`); nothing is written.
- **Commit:** `wf(plan): add <id>` (new in 0.4: one commit; the plan's `wf(plan): submit <id>` is yours).

### `wingfoil workflow create`

Create a custom workflow file with one phase and include it in workflows.yaml.

```
wingfoil workflow create <name> (--kind main|sub | [--startable] [--includable]) [--element <type>] [--description <text>]
```

| Option | Description |
|---|---|
| `--kind main\|sub` | `main`: the workflow can be started on its own (written `startable: true`); `sub`: a phase can include it (written `includable: true`). |
| `--startable` | Instead of `--kind`: the workflow can be started on its own. |
| `--includable` | Instead of `--kind`: a phase can include the workflow. Give both flags for a workflow that is both. |
| `--element <type>` | The Memory type the workflow runs on (`element:`); `memory.yaml` must declare it. |
| `--description <text>` | The workflow's `description:`. |

It writes `.wingfoil/workflows/custom/<name>.yaml` — never under `workflows/built-in/` —
with `name`, the declaration, the description and element you gave, `version: 1.0` and one phase,
`step-1`, which you then replace with the real phases. It adds `workflows/custom/<name>.yaml` as the last
entry of `workflows.yaml`'s `include:` list, keeping the file's comments and layout. Before writing, it
checks that the workflows would still load with the new file; workflows already running are not affected.

```console
$ wingfoil workflow create arch-review --kind main
created workflow arch-review (.wingfoil/workflows/custom/arch-review.yaml) in 4f1c2d9b7e3a5c80d61f2a94b7c3e5d08a1f9e9a
```

`--format json|yaml` prints `{"baseline": {…}, "name", "file", "startable", "includable", "commit"}`.

- **Errors (exit `1`):** `workflow already exists: <name>` — a workflow of that name in the committed
  workflow files, or a file already at the path; `workflow '<name>' would not load: …` (for example an
  `--element` type `memory.yaml` does not declare); `workflows.yaml cannot be edited in place: …` (an
  `include:` written inline as `[ … ]`: write it as one `- <file>` per line); an uncommitted change to
  `workflows.yaml`; a `workflows.yaml` that exists and cannot be read (`.wingfoil/workflows.yaml cannot be read:
  permission denied`, the file named from the project root, nothing written); a `version:` that cannot be raised in place
  (nothing written; [the `version:` raise](#the-configuration-version-raise)).
- **Errors (exit `2`):** no `<name>`, or more than one positional; a name outside `[a-z][a-z0-9-]*`
  (`invalid workflow name '<name>' (allowed: [a-z][a-z0-9-]*)`); `--kind` other than `main` or `sub`;
  `--kind` together with `--startable` or `--includable`; none of the three.
- **Commit:** `wf(workflow): create <name>`, holding the new file and `workflows.yaml`, whose `version:` it raises by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1); a `workflows.yaml` written for the first time starts at `version: 1.0`.

### `wingfoil workflow remove`

Delete a custom workflow and its workflows.yaml entry, unless another workflow includes it or an open workflow runs it.

```
wingfoil workflow remove <ref>
```

`<ref>` is a workflow name, or the id of an open workflow instance, which stands for its
workflow. It decides at `HEAD`, and refuses, in this order:

- a workflow under `workflows/built-in/`: `error: built-in workflows cannot be removed`;
- a workflow another workflow's phase includes: `error: cannot remove 'arch-review': included by
  'release-cycle'` — the error lists every such workflow on its own line under it;
- a workflow with an open instance: `error: cannot remove 'arch-review': open instance <id>` — end it
  (`workflow end`) or abandon it (`memory deprecate <id>`) first; every open instance is listed under the error;
- a removal after which the workflows would not load, such as removing the last startable workflow or the
  last entry of `workflows.yaml`: `error: cannot remove '<name>': the workflows would not load: …`.

Otherwise it deletes the file and its `include:` entry, keeping the rest of `workflows.yaml` as it is but for its `version:`.
`--format json|yaml` prints `{"baseline": {…}, "name", "file", "commit"}`.

- **Errors (exit `1`):** the four refusals above; `unknown workflow: <name>`; `workflows.yaml cannot be
  edited in place: …` (an `include:` written inline as `[ … ]`: write it as one `- <file>` per line); an
  uncommitted change to the workflow file or to `workflows.yaml`; a `workflows.yaml` that cannot be read or whose
  `version:` cannot be raised in place ([the `version:` raise](#the-configuration-version-raise)), with the messages of `workflow create`.
- **Errors (exit `2`):** no `<ref>`, or more than one positional.
- **Commit:** `wf(workflow): remove <name>`, holding the deletion and `workflows.yaml`, whose `version:` it raises by 0.1, read as a number (`1.9` → `2.0`; new in 0.3.1).

### `wingfoil workflow adopt`

Record which step of an open workflow an existing element counts as created by, as an empty commit (--plan proposes every adoption, --plan --apply writes them).

```
wingfoil workflow adopt <ref> [--step <key>] [--element <type:id>] --reason <text>
wingfoil workflow adopt <ref> --plan [--apply --reason <text>]
```

New in 0.3.1. An element added without `memory add --workflow` (before the project used workflows, or by
forgetting the option) is linked to no step, so the step that should have created it still waits for it.
`workflow adopt` records that the element counts as created by that step. It changes neither the element nor
the history: it writes a **provenance record**, one commit that changes no file. `<ref>` selects the open
instance, as for `workflow next`.

| Option | Description |
|---|---|
| `--step <key>` | The frontier step the element counts as created by, by the key `workflow next` prints; without its scope, the one frontier step of that workflow and phase (new in 0.4). Default: the one frontier step that adds the element's type. |
| `--element <type:id>` | The existing element to adopt, e.g. `release-line:rl-v1`; `<id>` may be a short reference (new in 0.3.2, see [Short element references](#short-element-references)), the record names the full id. Default: the step's one candidate. |
| `--plan` | Propose the adoptions and write nothing. Takes no `--step` or `--element`. |
| `--apply` | With `--plan`: write the proposed adoptions, one commit per step. Needs the `approver` role. |
| `--reason <text>` | Why. Required on the single form and on `--plan --apply`; with `--plan` alone it is checked and not recorded. Same shape rules as every `--reason`. |

**The single form** names the step, the element, or both. The step must be on the frontier, its phase must add
a type (a `memory.add(type: …)` action, or a `{ type, path }` entry under `produces:`), the element must be of
that type and exist, and the step must not have created an element of that type already. Any role may run it.

**Candidates.** Without `--element`, the element is the step's one **candidate**: an element of the type the
step adds that is not deprecated or superseded, not already linked to or adopted into a step, and that matches
the step's declared rules — the values the phase's `memory.add(type: T, …)` action declares (`version: "v1"`;
`release-line: "{release-line.version}"`, with the token filled in from the step's scope), except `title`, and
the path of a `{ type, path }` entry. Never by title or similarity. Candidates are listed by id.

**`--plan`** lists, first, the adoptions the instance already records (`recorded: true`), then every frontier
step whose phase adds a type it created none of, with its candidates, whatever other evidence the phase declares
(new in 0.4). A step with exactly one candidate that an adoption alone completes counts as adopted, and the walk
continues to the steps after it; a step with zero or several candidates is listed and stops there, and so does a
gate: an adoption proves creation only, never an approval. When adopting the first candidate would leave other
evidence missing (a bug still owing its `memory submit`, a `produces` file), the entry carries those kinds in
`missing`, in `workflow tree`'s `adoptions` too, and the console prints `step <key>: 1 candidate <type>:<id>, not
applied: <kinds> would still be missing; adopt it with --step <key> --element <type>:<id>`; `--apply` skips it, and
the single form adopts it. It also lists the **orphans**: records naming a step key the workflows no longer declare (after a phase
was renamed), whose elements can be adopted again. The output is the same, byte for byte, on two runs on one
commit. An uncommitted change to what it reads is a warning; the answer is computed from `HEAD`.

**`--plan --apply`** writes one adoption per proposed step with a single candidate, in the order the plan lists
them, each with an `Approver:` line. Run again, it writes nothing for what is already recorded. The `approver`
check comes first, before the workflow is read, even when nothing is left to write.

The record:

```
workflow: adopt <instance> <key> <type>:<id>

Approver: <name> <email> (approver)     ← --plan --apply only
Reason: <text>

WingFoil-Instance: <instance>
WingFoil-Step: <key>
WingFoil-Adopted: <type>:<id>
WingFoil-Version: <semver> (<sha>)
```

As with `workflow finalize`, the subject is not a Memory operation, so `memory history` never lists it, and the
trailers share the last paragraph with `WingFoil-Version:`. The element's dates and authorship stay those of its
own commits. `--dry-run` prints the commit with `paths: []` and an empty `diff`; with `--plan --apply` it shows the
first adoption only.

```console
$ wingfoil workflow adopt sw-life-cycle-1-plan --plan
workflow: sw-life-cycle (sw-life-cycle-1-plan)
step sw-life-cycle.seed-first-release-line: 1 candidate release-line:rl-v1
$ wingfoil workflow adopt sw-life-cycle-1-plan --element release-line:rl-v1 --reason "created before the engine"
workflow: sw-life-cycle (sw-life-cycle-1-plan)
adopted: release-line:rl-v1 into sw-life-cycle.seed-first-release-line (3f1c…)
next step: …
```

`--format json|yaml` prints `{"baseline": {…}, "instance": {…}, "adopted": [{"step", "element", "commit"}], "next": {…} | null}`
for the single form, and `{"baseline", "instance", "steps": [{"step", "type", "candidates", "recorded"}], "orphans":
[{"commit", "key", "element"}], "applied": [{"step", "element", "commit"}]}` for `--plan` (`applied` is empty
without `--apply`).

- **Errors, exit `1`:** a step not on the frontier → `step '<key>' is not on the frontier of <instance>`; a key
  without its scope naming several frontier steps → `step '<key>' names <N> steps of <instance>: give --step, one
  of: <key>, <key>` (new in 0.4); no
  `--step` and no frontier step adding the type → `no step of <instance> adds a <type>` (several →
  `… adds a <type> alone: give --step, one of: <key>, …`); a step that adds nothing → `<key> adds no element to adopt`;
  an element of another type → `<key> adds a <T>, not a <type>`; a step that already created one →
  `<key> already has its created element`; `element not found: <type>:<id>`; an element already linked or
  adopted → `<type>:<id> is already owned by <instance> <key>; move it with workflow transfer`; no `--element` and
  no candidate → `no candidate for <key>; name one with --element`, several →
  `<n> candidates for <key> (<type>:<id>, …); name one with --element`; `--plan --apply` without the `approver` role
  → `user not authorized to apply adoptions in bulk`; a `<ref>` that selects no open instance →
  `workflow is not open: <ref>` / `unknown workflow: <ref>`; staged changes in the index; no git identity.
- **Errors, exit `2`:** `--apply` without `--plan` → `invalid flag combination: --apply needs --plan`; `--plan` with
  `--step` or `--element` → `invalid flag combination: --plan proposes every step; drop --step and --element`; none of
  the three → `missing required argument: --step, --element or --plan`; a malformed `--element`; a missing or blank
  `--reason` where one is required; no `<ref>`.
- **Commit:** `workflow: adopt <instance> <key> <type>:<id>`, one per adoption, no file changed.

### `wingfoil workflow rekey`

Remap the records of an open workflow from a renamed step key to its new one, as an empty commit (approver only).

```
wingfoil workflow rekey <ref> --from <workflow>.<phase> --to <workflow>.<phase> --reason <text>
```

New in 0.3.1. When a phase is renamed in a workflow file (or moved to another workflow), the records an open
instance already holds — the `WingFoil-Step:` link of each `memory add --workflow`, each `workflow finalize` phase
record, each adoption — still name the old step key. The workflows no longer declare it, so those records are
evidence of nothing (`W_PROVENANCE_ORPHAN`) and the renamed step waits again for work already done.
`workflow rekey` records the mapping: from its commit on, every record of that instance naming `--from` (with any
`@<scope>` it carries, which is kept) reads as naming `--to`. It rewrites no history and changes no file. `<ref>`
selects the open instance, as for `workflow next`.

| Option | Description |
|---|---|
| `--from <key>` | The old step key, `<workflow>.<phase>` with no `@<scope>`. The workflows must no longer declare it, and a record of the instance must still name it (after the rekeys already recorded). |
| `--to <key>` | The new step key, `<workflow>.<phase>`: a step the workflows declare, in the instance's workflow or in a workflow it includes, directly or through another one. |
| `--reason <text>` | Why. Required; recorded with an `Approver:` line. Same shape rules as every `--reason`. |

**A renamed workflow** (new in 0.4). When `--from` and `--to` are both a bare workflow name
(`--from sw-life-cycle --to product-life-cycle`), the record maps every `<from>.<phase>` of the instance to
`<to>.<phase>` and the instance is deduced against `<to>` from then on: no `W_INSTANCE_WORKFLOW_UNKNOWN`, and `workflow
next` prints its next step. `<ref>` may also be the id of an open plan whose workflow is not loaded. The workflows must
no longer declare `<from>` and must declare `<to>`; a phase renamed as well is rekeyed afterwards with the step form.
`remapped` may be `0` with a commit.

Only a member with the `approver` role may run it; the check comes first, before the workflow is read. Run again
with the same `--from` and `--to`, it writes nothing and exits `0` (`commit: null`) — unless a record naming `--from`
has appeared since (a branch merged in after the first rekey), which it then remaps with a new record. Rekeys chain: after
`a → b`, a later rename `b → c` is rekeyed `--from …b --to …c`.

The record:

```
workflow: rekey <instance> <from> <to>

Approver: <name> <email> (approver)
Reason: <text>

WingFoil-Instance: <instance>
WingFoil-Rekey-From: <from>
WingFoil-Rekey-To: <to>
WingFoil-Version: <semver> (<sha>)
```

As with `workflow adopt`, the subject is not a Memory operation, so `memory history` never lists it, and the
mapping stays in the commit, so a reader comparing phases across a rename can follow it. `--dry-run` prints the
commit with `paths: []` and an empty `diff`.

```console
$ wingfoil workflow rekey sw-life-cycle-1-plan --from sw-life-cycle.seed-first-release-line --to sw-life-cycle.seed-release-line --reason "phase renamed"
workflow: sw-life-cycle (sw-life-cycle-1-plan)
rekeyed: sw-life-cycle.seed-first-release-line -> sw-life-cycle.seed-release-line, 1 record(s) remapped (3f1c…)
next step: …
```

The same command again prints `already rekeyed: <from> -> <to>, nothing written`. `--format json|yaml` prints
`{"baseline": {…}, "instance": {…}, "from", "to", "remapped": <n>, "commit": "<sha>" | null, "next": {…} | null}`;
`remapped` counts the records remapped (one per element a `memory add` link names, one per phase record, one per
adoption).

- **Errors, exit `1`:** without the `approver` role → `user not authorized to rekey`; a `--from` the workflows
  still declare → `cannot rekey <from>: it is still declared`; a `--to` they do not declare →
  `unknown step: <to>`; a `--to` outside the instance's workflow and the workflows it includes →
  `<to> is not a step of <workflow> or of a workflow it includes`; no record of the instance names `--from` → `no record of <instance> names <from>`; a
  `<ref>` that selects no open instance → `workflow is not open: <ref>` / `unknown workflow: <ref>`; staged
  changes in the index; no git identity.
- **Errors, exit `2`:** no `<ref>`; a missing `--from` or `--to` → `missing required argument: --from` / `--to`;
  a key that is not `<workflow>.<phase>` → `invalid flag value: --from must be <workflow>.<phase>` (or `--to`);
  a missing or blank `--reason`.
- **Commit:** `workflow: rekey <instance> <from> <to>`, no file changed.

#### `--move`

New in 0.4. A workflow started with `workflow start` keeps reading the workflows it started with, `workflows.yaml`,
the files it includes and `bindings.yaml` at the commit of its newest `rekey` record, or else its start: a commit that
renames a workflow, inserts a phase or adds evidence changes the progress of no workflow already open, and
`workflow status` prints, under such an instance, `workflows: as of <commit>, not HEAD's`. `--move` moves it to the
workflows at `HEAD`:

```
wingfoil workflow rekey <ref> --move --reason <text>
```

`--move` takes no `--from` or `--to`. The record is an empty commit, `workflow: rekey <instance>`, with the `Approver:`
and `Reason:` lines and the trailers `WingFoil-Instance: <instance>` and `WingFoil-Move: <workflow>`. From it on the
instance reads the workflows `HEAD` holds, until a later change to them; one that already reads `HEAD`'s writes nothing
and exits `0` (`commit: null`). `--format json|yaml` prints the result as above, with `"move": true` and an empty
`from` and `to`. To adapt in-flight work to a restructured workflow while the old one stays in use, make the
restructuring and these records on a branch and merge it.

- **Errors, exit `1`:** `HEAD` does not load the instance's workflow as startable →
  `cannot move <instance>: HEAD does not load workflow '<workflow>' as startable`; the other refusals above.
- **Errors, exit `2`:** `--move` with `--from` or `--to` → `invalid flag value: --move takes no --from or --to`.

## Governance — checking committed history

### `wingfoil verify`

Check a commit range against the Memory and approval contracts. New in 0.4.

```
wingfoil verify [--base <rev>] [--introduced-at <rev>]
```

The command reads committed history only — the commits of the range, and for each commit the blobs committed at it,
at its first parent and at `HEAD` — and never the working tree or the index, so an uncommitted edit can neither cause
nor hide a finding. It writes nothing and needs no git identity, only a git repository; no WingFoil configuration in
the working tree is read. Each commit is judged against the `.wingfoil/memory.yaml` and `.wingfoil/dna.yaml` of its
first parent, the configuration in force when it was written: a commit cannot grant itself the role it exercises, nor
widen the machine it moves along.

- **`--base <rev>`** — judge `<rev>..HEAD`, the commits reachable from `HEAD` and not from `<rev>` (a sha or its
  prefix, a branch, a tag, `origin/main`). Without it every commit reachable from `HEAD` is judged.
- **`--introduced-at <rev>`** — report the findings on `<rev>` and its ancestors as history, which do not fail the
  run; every other finding is gated. Without it every finding of the range is gated. A project whose history predates
  its adoption of WingFoil passes it once, naming the commit it adopted WingFoil at.

With neither option every commit reachable from `HEAD` is judged and gated, and stderr first carries the warning
`warning: W_VERIFY_WHOLE_HISTORY: no --base and no --introduced-at, so every commit reachable from HEAD is judged and
gated; pass --base <rev> to judge a range, or --introduced-at <rev> to report older history without failing`.

The checks, each with the version that first ships it (`0.4.0` for all fourteen): `subject` (the
`wf({type}): {verb} {ids}` grammar), `bracket` (the `[from → to]` bracket each verb takes), `body` (the `Approver:` and
`Reason:` lines), `authority` (an approval is authored by an `approver` of the first parent's `dna.yaml`, and its
`Approver:` line names that author), `state` (every hop is an edge of the machine and matches the frontmatter),
`verb-edge` (each verb moves along its own kind of edge), `status-outside-wf` (a commit that is no Memory operation
changes no Memory document's status), `supersedes-pair` (an approve that supersedes another element is followed by
the other's `finalize`), `approval-agent-trailer` (an approval carries no `Co-Authored-By:` or `AI-Model:` line),
`workflow-record-authority` (an `Approver:` line on a `workflow:` record is held to the same grammar and authority,
and a `finalize` record of an `approval:` phase, or a `rekey` record, carries one),
`trailer-paragraph` (every `WingFoil-*` line sits in the body's final paragraph), `carries-content` (a
submit's `Carries content:` line, read outside the `Reason:` block, is written once, by a submit only, spelled
`Carries content: ` with one space, names only the items `memory submit` declares and equals what the commit carries;
once an ancestor carries such a line, a submit that carries content declares it), `subject-id` (each id of a
`wf()` subject is the full id of a document the commit changes, not a short form of it) and `approver-line` (an
`Approver:` line on any other commit, a merge included, is held to the same grammar and authority). A
commit the shipped verbs write passes every one of them; a finding is a commit written by hand, or by a tool, against a contract it breaks.

`--format json` prints the report on one line, whatever the verdict: `head`, `base` and `introducedAt` (full shas, or
`null`), `checks` (each `{check, rule, since}`), `commits` (`range`, `memory`, `other`, `gated`), `findings` (each
`{sha, subject, rule, check, message, gated}`, oldest commit first), `stateUnchecked` (each `{sha, subject, reason}`:
what could not be judged, such as a commit made before `.wingfoil/memory.yaml` existed) and `verdict` (`pass` or
`fail`). `--format yaml` is the same structure. `--format console` (the default) prints it as text:

```console
$ wingfoil verify --base origin/main
wingfoil verify: 1 wf() commits and 0 other commits in f1d56a84c17b58ef6da54125c19ecdb5db1c8ad8..HEAD (1 gated; every commit gated)
checks: subject 0.4.0, bracket 0.4.0, body 0.4.0, authority 0.4.0, state 0.4.0, verb-edge 0.4.0, status-outside-wf 0.4.0, supersedes-pair 0.4.0, approval-agent-trailer 0.4.0, workflow-record-authority 0.4.0, trailer-paragraph 0.4.0, carries-content 0.4.0, subject-id 0.4.0, approver-line 0.4.0
FAIL — gated:
  ae5b0fd46b380a04c64e05d9f35b9cc01bd00685 authority/authority: the author <stranger@example.invalid> holds no approver role in team.members (dl-094)
      wf(task): approve task-1 [pending → backlog]
gated: 1 findings on 1 commits with a finding (authority 1)
history: 0 findings
state not checked: 0 entries (history with no machine, no named document, a document gone at HEAD, or a revision that does not parse or is in a newer format)
error: E_VERIFY_FINDINGS: 1 findings on 1 commits fail the governance check (authority 1)
```

In CI, check the commits a push or a pull request brings, on a checkout with the whole history: in a shallow clone
the parents and blobs the checks read are missing.

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- run: npx wingfoil verify --base "$BASE"
```

What it cannot prove: the `authority` check compares a commit's author email with `dna.yaml`, and anyone can set any
email in their own git configuration. It finds a commit no WingFoil verb would have written, or one written by an
identity the committed team does not authorize; it authenticates no one. A merge commit's own resolution of a Memory
document is judged by no check: each parent's commits are judged on their own line, and a status the resolution writes
is the merging person's responsibility (`dl-241` (b)).

- **Exit:** `0` — the run completed and no finding is gated (history findings may be listed); `1` — the run completed
  and a finding is gated: the report on stdout, then on stderr `error: E_VERIFY_FINDINGS: <n> findings on <m> commits
  fail the governance check (<rule> <count>, …)` (under `--format json`/`yaml`, the `{"error": …}` document, after the
  warning document when there is one).
- **Errors, exit `1`, no report:** a `--base` or `--introduced-at` that names no commit (`error: revision "<rev>" does
  not name a commit`) or is malformed (`error: malformed revision "<rev>": …`), each followed by `  flag: --base` (or
  `--introduced-at`); a repository with no commit (`error: revision "HEAD" does not name a commit`); a directory that is
  no git repository.
- **Errors, exit `2`:** an operand (`error: wingfoil verify takes no positional (got 1 positional)`), a blank `--base`
  or `--introduced-at` (`error: invalid flag value: --base must not be blank`), an unsupported `--format`, an unknown
  option such as `--dry-run`.
- **Commit:** none.

---

## Agent

Agent runs are recorded in a run log, one JSON Lines file per element under the
directory `dna.yaml` declares in `paths.runs` (`docs/runs/` in a project `wingfoil init` scaffolds),
each record committed on its own as `agent: record <run-id>`. A run id is
`<element-id>/<phase>/<n>`: the element's id without its type, the workflow phase (or `adhoc` for a
run outside a workflow step), and a count from 1, e.g. `task-042-login-form/red/1`.

### `wingfoil agent execute`

Launch an agent CLI through its adapter on one Memory element, with its context assembled and checked first.

```
wingfoil agent execute [--next] [--workflow <ref>] [--step <key>] [--element <type:id>]
                       [--role <role>] [--agent <name>] [--headless | --interactive]
                       [--timeout <duration>] [--log <path>]
```

At least one of `--next`, `--workflow`, `--step` and `--element` is required.

| Option | Description |
|---|---|
| `--next` | Take the workflow, phase, element and role from the next step of the active workflow (the open workflow started most recently): the step [`wingfoil workflow next`](#wingfoil-workflow-next) prints first. |
| `--workflow <ref>` | Take the step from this workflow instead: a workflow name (its most recently started open instance) or an open instance id. Implies `--next`. |
| `--step <key>` | Take this step, which must be on the frontier of the selected workflow (`--workflow`, else the active one), e.g. `dev-loop.red@task:task-042-login-form`; without its scope (`dev-loop.red`), the one frontier step of that workflow and phase (new in 0.4): when several steps are ready at once, it is how each one's agent launches on its own step. Implies `--next`. `wingfoil workflow next` prints each `agent` step as `wingfoil agent execute --workflow <instance> --step <key>`, which runs as written. |
| `--element <type:id>` | The element the agent works on, as `<type>:<id>`, e.g. `task:task-042-login-form`; `<id>` may be a short reference (new in 0.3.2, see [Short element references](#short-element-references)) and the run records the full id. With a step, it replaces the step's element and keeps its phase and role. |
| `--role <role>` | The role the agent runs as: a `team.roles` name in `dna.yaml`. Without it the role is the step's; with no step, it is `developer`, and a `warning:` line says so. A human-only role is refused: `approver` (an agent never runs as the role that approves) and every role `dna.yaml` marks `human_only: true`. |
| `--agent <name>` | The `team.agents` entry to launch. Without it, the first entry, in `dna.yaml` order, that declares an `adapter` and lists the role in `executes_as`. |
| `--headless` | Launch the agent without a terminal, as a work run (new in 0.4, see below), whatever the step's phase declares in `launch:`. |
| `--interactive` | Launch the agent in this terminal, whatever the step's phase declares in `launch:`. It is this command's own flag, distinct from the global `--no-interactive`, which keeps its meaning. `--headless` with `--interactive` exits `2` with `error: invalid flag combination: --headless cannot be combined with --interactive`. |
| `--timeout <duration>` | Stop the agent after this long: `<n>s`, `<n>m` or `<n>h`, `<n>` a positive integer without a leading zero, at most `24h` (new in 0.4). At expiry the agent receives `SIGTERM`, and `SIGKILL` 10 seconds later if it has not exited. A value of another form exits `2` with `error: invalid flag value: --timeout expects <n>s, <n>m or <n>h, got "<value>"`, one over `24h` with `error: invalid flag value: --timeout must be at most 24h, got "<value>"`. |
| `--log <path>` | Append a copy of a headless run's output to the file `<path>` (new in 0.4, see the headless work run below), a path relative to the current directory, created readable and writable by you only (mode `0600`) when absent; the output still reaches stderr. The copy holds the agent's lines only, as `--format console` shows them. When the file is inside the repository and git does not ignore it, `warning: --log <path> is inside the repository and not git-ignored: the agent's output may hold secrets`. A blank value exits `2` with `error: invalid flag value: --log must not be blank`, and a path in the active registry (`.wingfoil/run/` of the project, or a path beneath it) with `error: invalid flag value: --log must not name a file under .wingfoil/run/, the active registry`, both before the project is read; with `--interactive`, or on a run that launches interactive (no `--headless` and no phase declaring `launch: headless`), it exits `2` with `error: invalid flag combination: --log needs a headless launch, and this run launches interactive`. A file that cannot be opened exits `1` with `error: cannot write the log <path>: <cause>`, before the agent is started. |

With a step (`--next`, `--workflow` or `--step`), the run's workflow and phase are the step's, so its run
id is `<element-id>/<phase>/<n>`, `n` counting the runs of that element in that phase; the element is the
step's (or, for a step with none of its own, the workflow's element, else — new in 0.4 — the workflow's own plan,
`plan:<instance-id>`, whose run log is `<paths.runs>/<instance-id>.jsonl`: a step `wingfoil agent list --waiting`
lists is one `--next` can run), and the role the phase's. Every run
in this release starts a fresh agent session, whatever the phase allows (`--resume` and `--ref` are
planned, and refused as unknown options); a phase's `distinct_from` is not checked. The step's refusals
come first, each exit `1`: `error: no next step to execute` (no open workflow, or none of its steps is
ready), `error: unknown workflow: <name>`, `error: workflow is not open: <ref>`,
`error: step '<key>' is not on the frontier of <instance>`, `error: step '<key>' names <N> steps
of <instance>: give --step, one of: <key>, <key>` (a key without its scope, new in 0.4),
`error: step '<key>' declares no role: give --role <role>`. A step with no element of its own on a workflow
with none no longer exits `1` with `error: step '<key>' has no element: give --element <type>:<id>` (changed in
0.4): it runs on the workflow's plan. A step that only waits
(new in 0.4) is refused too, exit `1`, with the line `wingfoil workflow next` prints for it —
`error: human needed: approve or reject <id> — routed to <members>`,
`error: human needed: finalize <key> — routed to <members>`, or
`error: waiting for <party>: <evidence> (a phase record completes it: wingfoil workflow finalize <instance> --step <key>)`
— and no later step is taken instead; with `--element`, the step is an explicit target and is launched
(`--step` alone is not one). A workflow file with an
error (for example a phase whose role `dna.yaml` does not define) refuses every step form, as it refuses
`wingfoil workflow next`.

It reads **as committed at `HEAD`** (see [Git side effects](#git-side-effects)):
`dna.yaml`, `memory.yaml`, the element, the agent's adapter under `.wingfoil/agents/built-in/` or
`.wingfoil/agents/custom/`, the run log, and, with a step, the workflows and the Memory they deduce from. That commit is the run's `state_ref`. The one read outside
it: the WingFoil MCP server it starts for the pre-flight reads your working tree's `dna.yaml` when it
starts, so an uncommitted change there can refuse the pre-flight. In order, it checks:
the element exists; the role is defined and is not human-only — `approver`, or a role `dna.yaml` marks
`human_only: true` — (`error: role '<role>' is never executed by an agent`, whichever of `--headless` and
`--interactive` is given; new in 0.4 for a role other than `approver`); an agent with an adapter runs the role; the adapter is valid; it declares the
launch kind (see below; for a headless launch without `launch.headless`, `error: adapter '<name>' declares no
headless launch`); its `command` is on `PATH` (or at its path in the project); when the adapter declares
`mcp.conflict_args` (`codex-cli`: `codex mcp get wingfoil`), the agent's own configuration declares no MCP server
named `wingfoil` that it would merge into the one WingFoil registers (exit `0` of that command gives `error:
adapter '<name>': the agent's own configuration declares an MCP server named 'wingfoil', which it would merge into
the server agent execute registers: remove or rename it`; a check that times out or cannot start prints a
`warning:` line and passes; new in 0.4); your git identity is
set; `dna.yaml` declares `paths.runs` and the element's run log has no uncommitted changes; the
execution context (DNA, the role's directives, the relevant Memory) assembles and validates; the adapter's
`mcp.template` can carry the MCP server's command and arguments (one holding an unpaired surrogate, which
neither JSON nor TOML can write, gives `error: mcp.template cannot carry the MCP server's argument <n>: it holds
an unpaired surrogate (U+<XXXX>)`, or `… command: …`; new in 0.4); the
WingFoil MCP server of this same build starts and serves that context (your project's `.mcp.json` is
neither read nor changed; new in 0.4, the server is registered and started as `<this build's cli.js> --project <the
project root> mcp`, so it serves the root `agent execute` resolved whatever working directory the agent CLI starts
it in); and, for an interactive launch of an adapter that needs one, stdin and stdout are a
terminal.
The first check that fails ends the command with exit `1` and its message, for example
`error: context pre-load failed: MCP server unreachable` or
`error: invalid execution context: missing 'directives' section`. The context's warnings (a directive
bound to the role with no file, a Memory document that could not be read) and any file under
`.wingfoil/agents/` that is not an adapter (another extension, a nested file, a name outside
`[a-z0-9-.]`) are printed as `warning:` lines first, each once. Temporary files go to the system's
temporary directory and are removed whatever happens, an interruption before the launch included.

With a step form (`--next`, `--workflow`, `--step`), the diagnostics of the workflow state it reads (the ones
`wingfoil workflow next` lists, for example `W_UNCOMMITTED_INPUTS` for a deduction input you changed and did not
commit) are printed first, one `warning: <code> (<file>): <message>` line per distinct diagnostic, before any refusal of the step. The
form with `--element` alone reads no workflow state and prints none.

Then it launches the agent: it prints
`run <run-id>: launching <agent> (<adapter>) as <role> on <type>:<id>`, starts the adapter's command with the arguments its manifest declares (no shell), and
hands it the terminal. The agent's first prompt names the run, the role, the element and the commit,
tells it where to load its context (the Resource `wingfoil://session/<role>/<type>:<id>/<commit>` of the
`wingfoil` MCP server registered for it), tells it to run WingFoil commands as `wingfoil <command>` and which
version `wingfoil --version` then prints, and tells it that the commits `wingfoil` writes for it already end with
`Co-Authored-By: <agent name> <<agent email>>` and an `AI-Model:` trailer (it passes `--ai-model <its model>`, or the
trailer records `not-reported`), that a commit it writes itself with plain `git commit` ends with both trailers, and
that it never runs `memory approve`, `memory reject` or `memory amend`. The agent is started with a `wingfoil` shim
of the build running `agent execute` first on its `PATH`, the shim's path in `WINGFOIL_CLI` (for a shell profile that
puts another `wingfoil` first), and `WINGFOIL_AGENT` set to the agent's name; the shim lives in the run's temporary
directory, and `agent execute`'s own environment and its other child processes are left as they were. Under an
adapter that assigns the session id, the id hashes a random salt created once per clone in the file
`wingfoil/session-salt` of the common git directory (outside the working tree, shared by linked worktrees) and the
run id; a salt file that is not 64 lowercase hexadecimal digits and a line feed is refused before the launch, exit
`1`, nothing recorded. While the agent runs,
Ctrl-C, Ctrl-\ and a hang-up of the terminal reach the agent and do not stop `agent execute`; `SIGTERM` sent to
`agent execute` is passed on to the agent, and a `SIGHUP` sent to `agent execute` alone is not. Right before the
banner it asks the adapter's declared command for the agent's version (new in 0.4), recorded as `agent_version`, the
version that ran. When the agent exits, it asks the adapter's declared
commands for the agent's version again (`agent_version_after`), session, model and token counts (each within 10
seconds; one that fails is recorded as `not-reported`, with a `warning:` line; when the two versions differ, the agent
CLI updated itself during the run, and a `warning:` line says so), appends one record to the element's run
log (`<paths.runs>/<element-id>.jsonl`) and commits it alone, then prints
`run <run-id>: agent exited <status> after <seconds> s (recorded in <sha7>)`. The model and the token counts come
from the sources the adapter's `usage.from` names, tried in order, the first that yields a value supplying them all
(new in 0.4): a lookup command, a headless run's own output (one JSON document, or the result events of its event stream, summed), or the agent's own session transcript on this machine,
read after the run and never committed (`claude-code` reads its transcript under `~/.claude/projects/`, then, for a
headless run, the result events of its `--output-format stream-json --verbose` stream, summed). A transcript that is absent or unreadable records `not-reported`
with a `warning:` line naming the adapter and `usage.transcript`, never the file's path. A run log written by an
earlier version has no `agent_version_after` (its `agent_version` was read after the run): it is read with
`agent_version_after: not-reported`.

It exits `0` only when the agent exited `0` and the record was committed. An agent that exited with
another code, or was ended by a signal, gives exit `1` and
`error: agent exited <status>; run <run-id> recorded` (`<status>` is the code or `signal:<NAME>`); a
record that could not be committed gives exit `1` and `error: run <run-id> not recorded: <cause>` (or the
run-log refusal), with the record itself as a detail line so the run is not lost.

**The start-up hint** (new in 0.4). An agent CLI may stop at its start-up to ask whether to trust the
directory it was launched in, and an agent that never got past that question exits without doing anything. An
adapter declares it with `launch.interactive.trust` and `launch.headless.trust`: `prompt` (the CLI may stop to
ask), `implied` (that launch never asks), or a list of arguments, the CLI's own option that trusts the directory,
appended after the permission arguments. When a run under `prompt` did not succeed (an exit other than `0`, a
signal, or an expired `--timeout`) and the agent committed nothing, the record's `notes` is `none (no commit since
state_ref: the agent CLI may have stopped at its folder-trust step)` and, after the record is committed and before
the `error:` line, one line says so:
`warning: run <run-id>: the agent exited <status> with no commit since state_ref: its CLI may have stopped at its
folder-trust step (adapter '<name>' declares launch.<kind>.trust: prompt)`. The exit code and the error are
unchanged. Both built-in adapters declare `prompt` on their interactive launch (at a terminal you answer the
question) and `implied` on their headless one (`claude -p` skips the trust dialog; `codex exec` does not ask in a
git repository). A build before 0.4 refuses a manifest that declares the field.

**In a worktree** (new in 0.4, with the global `--project`). The agent's working directory is the
project root. To launch it in a linked worktree of the repository (`git worktree add`), name the worktree with
the global `--project`: `wingfoil --project ../wt-task-42 agent execute --element task:task-042-login-form`. Every
read is then made at the worktree's `HEAD` (its `state_ref`), the MCP server is registered for the worktree, the
agent starts there, and the record is committed on the branch the worktree has checked out. There is no option
that sets the agent's directory apart from the root. A `<dir>` that is not a git root exits `1` with
`error: E_NOT_AT_GIT_ROOT: --project is not a git root: <absolute dir>` before anything is read or written.

**The active registry** (new in 0.4). While the agent runs, `agent execute` keeps one file for the run,
`.wingfoil/run/<element-id>/<phase>/<n>.json`, holding its run id, the agent's process id, its workflow, phase,
element, role, agent, session id (or `not-reported`) and the instant it started, and removes it when the run ends,
recorded or not; [`wingfoil agent list --active`](#wingfoil-agent-list) lists these files. A launch whose run id
already has a file whose process is still alive exits `1` with
`error: run <run-id> is already running (pid <pid>)`, nothing started and nothing recorded; a file whose process is gone is removed and the launch goes on.
`.wingfoil/run/` is local to the checkout and never committed: `wingfoil init` writes `.wingfoil/.gitignore` with
the line `/run/`. When git does not ignore the file (a project initialized before 0.4), every launch prints
`warning: .wingfoil/run/ is not git-ignored: add "/run/" to .wingfoil/.gitignore, or a running launch can be
committed`. A `--dry-run` writes no such file, and creates no `--log` file, though it prints the `--log` warning.

**Nothing is written on stdout** by an interactive launch, whose stdout belongs to the agent: every line
`agent execute` prints goes to stderr, and `--format json` / `yaml` only reshape those lines, one document each
— `{"warning": …}`, `{"notice": "run …: launching …"}`, `{"error": …, "hint"?, "details"?}`, and
`{"run": <record>}` for the summary.

**The launch kind** (new in 0.4). `--headless` or `--interactive` if given; else the step's phase `launch:`
(`interactive`, `headless` or `any`) when it is `interactive` or `headless`; else interactive — with no step,
with a phase that declares no `launch:`, and with `launch: any`. A flag that contradicts the phase's declared
kind prints `warning: phase '<workflow>.<phase>' declares launch: <declared>; launching <kind> (--<kind>)`.

**The headless work run** (new in 0.4). The agent starts with no terminal: its stdin is not connected, its
stdout and stderr are both passed on to `agent execute`'s stderr line by line as they arrive, and on Linux and
macOS it runs in a process group of its own. Under `--format console` each line is written as the agent wrote it;
under `json` and `yaml` it is one `{"output": "<line>", "stream": "stdout" | "stderr"}` document, so stderr stays
one document per message. Each stream keeps its own order; how the lines of the two interleave is the order they
arrive. A line still unfinished at 64 KiB is passed on as it stands, and after the agent exits its streams are read
for at most 10 seconds (a process it left behind may hold them open), a last line without a newline passed on with
one. With `--log <path>` every such line is also appended to that file. **The output may hold secrets** (a token a
tool printed, a credential in an error message), and nothing redacts it: WingFoil keeps no log of its own, and the
output is never committed — not to the run record, not to the run log, not to any file but the one `--log` names. Ctrl-C, `SIGTERM` and `SIGHUP` sent to `agent execute` are passed on to it; Ctrl-\ is
ignored. On Linux and macOS a passed-on signal and the `--timeout` signals reach the processes the agent
started too, and once an agent a signal reached has exited, what is left of them is killed: nothing of a
signalled or timed-out headless run outlives `agent execute`. Both built-in adapters declare a headless launch (`claude -p … --output-format stream-json --verbose …`, whose console output is one JSON event per line, and `codex exec --json …`). An
adapter whose `session.id` is `output` has its session id read from the run's stdout (`launch.headless.output`:
`json`, one document; `jsonl`, the first line carrying it): `codex-cli` records the `thread_id` of the first
`codex exec --json` event; a stdout that carries none records `not-reported`, with a `warning:` line. The record's
`result` is `n/a`, as for an interactive run. On success stdout carries `{"run": <record>}` (indented under
`--format console`), and the summary line is a notice on stderr. A timed-out run, interactive or headless, is
still recorded and exits `1` with `error: agent timed out after <duration>; run <run-id> recorded`, whatever
the agent's exit status.

**The launch's permissions** (new in 0.4). An adapter may declare `launch.headless.permissions` (and
`launch.interactive.permissions`): one list of arguments for every role, or a map from a role name to a list, with
a `default` entry for every role the map does not name. The launch appends the list of the run's role after the
launch's own arguments; without the field nothing is appended. Both built-in adapters declare a headless map:
`default` lets the agent read only; `developer`, `qa` and `architect` may edit, run the tests and commit, never
push or publish; `reviewer` may read, read the history and run the tests (`claude-code`: `--permission-mode
dontAsk` with `--allowedTools` and `--disallowedTools`; `codex-cli`: `--sandbox read-only` or
`--sandbox workspace-write`). Neither declares an interactive one: at a terminal you answer the agent's own prompts.
A build before 0.4 refuses a manifest that declares the field.

With `--dry-run` it runs every check above, launches nothing, and prints on stdout the launch it would
make: `{"dryRun": true, "subject": "agent: record <run-id>", "paths": [<run log>], "run": {id, element,
workflow, phase, role, mode, agent, adapter, state_ref}, "launch": {"kind": "interactive" | "headless",
"permissions": [<the arguments appended for the run's role>]}, "bootstrap": "<the prompt the agent would
receive>"}` — `permissions` is `[]` when the adapter declares none (changed in 0.4: `launch`). The terminal check does not refuse a dry run, which launches nothing: for an interactive launch of
an adapter that needs a terminal (both built-in adapters), a dry run with stdin or stdout redirected prints
`warning: interactive launch needs a terminal on stdin and stdout: a run without --dry-run is refused here`
and its plan, and exits `0` (changed in 0.4; the run without `--dry-run` is still refused with
`error: interactive launch needs a terminal on stdin and stdout`). A valid `--timeout` is checked and launches
nothing. With
none of `--next`, `--workflow`, `--step` and `--element` it exits `2` with
`error: missing required argument: --next or --element`.

- **Commit:** `agent: record <run-id>`, containing only the element's run log, with the
  `WingFoil-Version:` trailer and no other body; made whatever the agent's exit, unless the record
  cannot be committed.

### `wingfoil agent list`

List the recorded agent runs, the workflow steps waiting for an agent (both as committed at HEAD) and the agents running now.

```
wingfoil agent list [--past] [--waiting] [--active] [--element <type>:<id>] [--phase <name>] [--full]
```

Read-only. It has three sections:

- **past** (`--past`) — the runs the run log holds: every `<element-id>.jsonl` file directly in the
  directory `dna.yaml` declares in `paths.runs`, ordered by element id and then in the order the runs
  were recorded;
- **waiting** (`--waiting`) — the ready steps of every open workflow (the frontier `workflow status`
  shows, in the same order) whose role an agent executes, that is, a role some `team.agents` entry lists
  in `executes_as`. Each step names the agents, in `dna.yaml` order, that execute its role and declare an
  `adapter`, so `agent execute` can launch them. A step an agent is running on right now in this checkout (an entry
  of the active section with the step's workflow, phase and element) is not waiting, and is left out (new in 0.4);
- **active** (`--active`, new in 0.4) — the agents `agent execute` is running now in this checkout: the files of
  its active registry, `.wingfoil/run/` (see [`wingfoil agent execute`](#wingfoil-agent-execute)), ordered by
  element id, then phase, then run number.

Without any of `--past`, `--waiting` and `--active`, or with all three, it prints every section, in the order
past, waiting, active (changed in 0.4: the active section is new).
`--element <type>:<id>` keeps the runs, steps and running agents of one element (a step's element is the element it
works on, else its workflow's, else the workflow's own plan, `plan:<instance-id>`, new in 0.4), and `--phase <name>`
those of one phase. A step a colleague, or another worktree, is running is still listed as waiting.

It reads the run log, `dna.yaml` and the workflow state **as committed at `HEAD`**, not the working tree
(see [Git side effects](#git-side-effects)), so it agrees with `agent show` and with the run ids `agent
execute` counts. A run log you changed and did not commit is not read: a `warning:` line names it
(`W_UNCOMMITTED_INPUTS`), one per file (the form `workflow next` and `workflow status` use for their
diagnostics). Only the run logs themselves count: another file in that directory is neither read nor reported. A run log committed as a symbolic link is not read either: a
`warning:` line names it (`W_RUN_LOG_SYMLINK`), and `diagnostics` carries it.

The active section is the one read outside `HEAD`: `.wingfoil/run/` is a git-ignored cache that no commit holds,
so it is read from the working tree. A file whose process is gone is removed as it is read; a file that is not a
registry entry is removed too, with `warning: .wingfoil/run/<path>: not an active run entry: removed`. A file that
cannot be removed stays, and is not listed: `warning: .wingfoil/run/<path>: could not remove: <cause>`, or, for a file
that is not a registry entry, `warning: .wingfoil/run/<path>: not an active run entry: could not remove: <cause>`.
None of these changes the exit code, and nothing git tracks is written.

```console
$ wingfoil agent list
past runs: 2
task-042-login-form/red/1  developer  claude  0  61.0s  1200/340
task-042-login-form/green/1  developer  claude  130  245.3s  not-reported
waiting steps: 1
dev-loop.green@task:task-043-logout  developer  claude
active runs: 1
task-044-session-timeout/red/1  developer  claude  48211  2026-11-16T08:30:00.000Z
```

A past run prints `<run-id>  <role>  <agent>  <exit status>  <duration>  <tokens>`: the duration in
seconds, the tokens as `input/output`, or `not-reported` when the agent reported neither. A waiting step
prints `<step key>  <role>  <agents>` (`none` when no agent of the role declares an adapter). A running agent
prints `<run-id>  <role>  <agent>  <pid>  <started>`, the instant it started in UTC with milliseconds. An empty
section prints `no past runs`, `no waiting steps` or `no active runs`.

New in 0.4: `--format json` and `--format yaml` print, for each item, the fields its console line prints: `{"baseline":
{"rev": "HEAD", "commit": "<sha>"}, "past": [{"id", "role", "agent", "exit_status", "duration_ms", "tokens"}…],
"waiting": [{"key", "role", "agents"}…], "active": [{"id", "role", "agent", "pid", "started_ms"}…], "diagnostics":
[…]}`. The console text is the same with or without `--full`. With `--full` they print each item whole:
`{"baseline": {"rev": "HEAD", "commit": "<sha>"}, "past": […records…], "waiting": [{"instance", "key",
"workflow", "phase", "element", "role", "allowedModes", "agents"}…], "active": [{"id", "pid", "workflow", "phase",
"element", "role", "agent", "session", "started_ms"}…], "diagnostics": […]}`, with only the sections selected: each
record is the run log's line, as [`agent show`](#wingfoil-agent-show) prints it; `element` is `<type>:<id>`, the element `agent execute --next`
runs the step on (changed in 0.4: a step with no element of its own on a workflow with none names the workflow's
plan, `plan:<instance-id>`, where it was `null`).

- **Exit `0`** on every result, an empty one included. A `dna.yaml` with no `paths.runs` lists no past
  runs and prints `warning: dna.yaml declares no run log (paths.runs)`.
- **Errors:** a run log at `HEAD` that is not valid JSON Lines, or holds a run id twice → exit `1`, naming
  the file and the line — every run log is checked, whatever `--element` and `--phase` keep; with the past
  section, a `dna.yaml` not committed at `HEAD` → exit `1`, `error: .wingfoil/dna.yaml is not committed at
  HEAD, which agent list reads: commit it first`, and a `paths.runs` outside the project → exit `1`; an
  error in the workflow files → exit `1`, as `workflow status`; a `.wingfoil/run/` that cannot be read → exit
  `1`, `error: cannot read the active registry .wingfoil/run/: <cause>`; a malformed `--element` → exit `2`
  (changed in 0.4: `--active` is no longer an unknown option).
- **Commit:** none.

### `wingfoil agent show`

Print one recorded agent run and the commit that added it.

```
wingfoil agent show <run-id>
```

Read-only. It reads the run log, and `dna.yaml`'s `paths.runs`, **as committed at
`HEAD`**, not the working tree (see [Git side effects](#git-side-effects)): the run ids `agent execute`
counts are counted at `HEAD` too, so the two never disagree about which runs exist.

`console` (the default) prints one `key: value` line per field of the record, in the record's order,
with the token counts on four lines (`tokens.input`, `tokens.output`, `tokens.cache_read`,
`tokens.cache_write`), then the commit that added the record:

```console
$ wingfoil agent show task-042-login-form/red/1
id: task-042-login-form/red/1
element: task:task-042-login-form
workflow: dev-loop
phase: red
role: developer
mode: fresh
agent: claude
adapter: built-in/claude-code
agent_version: not-reported
model: not-reported
session: not-reported
tokens.input: not-reported
tokens.output: not-reported
tokens.cache_read: not-reported
tokens.cache_write: not-reported
wingfoil: 0.3.0 (4f1c2d9b7e3a5c80d61f2a94b7c3e5d08a1f9e9a)
state_ref: 9b1e0c4d2a7f3e5b6c8d0a1f2e3d4c5b6a7f8e9d
duration_ms: 61000
exit_status: 130
result: n/a
notes: task-042-login-form#execution-notes
agent_version_after: not-reported
commit: 3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d
```

Like `agent list`, its `console` output is its own text above, not the generic text rendering of the other
read commands ([`--format`](#global-options)). `--format json` and `--format yaml` print
`{"baseline": {"rev": "HEAD", "commit": "<sha>"}, "run": {…the record…}, "commit": "<sha>"}`:
`baseline.commit` is the `HEAD` it read, `commit` the commit that added the record. A value the
agent did not report is the string `not-reported`, never `0` or `null`.

- **Commit:** none.
- **Errors:** missing run id → exit `2`; a run id that is not `<element-id>/<phase>/<n>` → exit `2`,
  `error: invalid run id "<value>", expected <element-id>/<phase>/<n>`; a run the log at `HEAD` does
  not hold → exit `1`, `error: run not found: <run-id>`. When the run is in the working tree's log but
  not committed, a `hint:` line says so, and the command still exits `1`: commit the run log, then run
  it again. A run log at `HEAD` that is not valid JSON Lines exits `1`, naming the file and the line;
  a `dna.yaml` with no `paths.runs` exits `1` with `error: dna.yaml declares no run log (paths.runs)`.
  A run log committed as a symbolic link is not read: `warning: W_RUN_LOG_SYMLINK (<file>): …` is printed, and
  its runs are not found.
