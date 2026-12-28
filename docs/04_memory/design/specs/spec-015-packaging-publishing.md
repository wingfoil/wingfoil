---
id: spec-015-packaging-publishing
type: tech-spec
title: "npm packaging & publishing pipeline (package.json publish surface + CI publish flow)"
status: approved
scope: "package.json (publish metadata + scripts), server.json, .github/workflows/publish.yml + scripts/publish-staging.cjs"
supersedes: ""
release: "v0.2"
contributor: ""
credit: ""
tmpl_version: 260703
---

## Context

REQ-SYS-09 requires WingFoil to ship as an installable npm package (`npm install -g wingfoil` puts the
`wingfoil` CLI on PATH). `adr-009` fixes the *architecture* of how that happens — GitHub Actions CI/CD,
an ephemeral Verdaccio staging step driven by a local-first script, promotion to npm with
provenance/OIDC, secrets only in the CI store. This spec fixes the *file-level contract* that
architecture implies, so the v0.2 publishing tasks implement one agreed surface rather than each
task inventing its own `package.json` fields, script names, and workflow shape.

Today (`main`) `package.json` delivers packability only (`task-007`): it has `name`, `version`,
`bin.wingfoil`, `files`, `main`, `types`, `engines`, `license`, `keywords`, and `build`/`prepack`
scripts, so `npm pack` yields a valid tarball. It is missing every field and gate needed to *publish*:
no `repository`/`author`/`homepage`/`bugs`/`publishConfig`, no `prepublishOnly`, no `--dry-run` gate,
no staging script, and no `.github/workflows/`. Without a single definition, three tasks (publish
metadata, publish flow, secrets) would diverge on names and layout, and the `dl-023` init+CLI e2e
smoke gate could not be reused as the staging smoke.

## Specification

### 1. `package.json` publish metadata (added by the publish-metadata task)

Required additions (values are the contract; exact URLs confirmed at implementation):

- `repository`: `{ "type": "git", "url": "git+https://github.com/<owner>/wingfoil.git" }`, where
  `<owner>` is **`wingfoil`** from the v0.2.2 publish on (`dl-091` Q3, the transfer to
  `wingfoil/wingfoil`). npm provenance checks this URL against the repository that built the package,
  so `repository`, `homepage` and `bugs` change with the transfer, before the first publish after it.
- `author`: `"Roberto Pompermaier <robypomper@gmail.com>"`
- `homepage`: the repo README/pages URL
- `bugs`: `{ "url": "https://github.com/<owner>/wingfoil/issues" }`
- `publishConfig`: `{ "registry": "https://registry.npmjs.org/", "access": "public", "provenance": true }`
  — the **target (prod) registry**, public access, and provenance (npm ≥ 9.5 + GitHub OIDC). The
  registry URL is non-secret and lives here in git; omitting it falls back to the npm default. The
  **staging** registry is never stored here — it is passed transiently as `--registry
  http://localhost:4873` by the `publish:staging` script (§3). See §5 for the full config-location map.
- `description`: one line a registry listing shows whole, carrying the display name `WingFoil`
  (`dl-091` Q1, `dl-093` point 2); it may carry the category line, which `dl-091` keeps a proposal.
- `keywords`: the discovery terms of `dl-093` point 1 — at least `mcp`, `model-context-protocol`,
  `mcp-server`, `ai-agents`, `cli`, `workflow`, `governance`, `spec-driven-development`,
  `claude-code`; the exact list is fixed by the implementing task.
- `mcpName`: **`io.github.wingfoil/wingfoil`** (`dl-091` Q2 (iii), `dl-093` point 3). The MCP
  Registry verifies npm ownership by reading this field in the published manifest, and it must equal
  `server.json` `name` (§1a). It is permanent once published: the registry documents no rename.
- `files` review: stays `["dist", "README.md"]`; add `LICENSE` and (if present) `COLLABORATION.md`
  only if intended in the tarball. **No `.npmignore`** — `files` is the allowlist (single source;
  avoids the `files`/`.npmignore` double-negative).
- The governance check ships as the command `wingfoil verify`, compiled into `dist/` like every command, so it needs
  no `files` entry (`dl-222` (a), `spec-020` §1). `scripts/` stays out of the tarball: `scripts/check-governance.cjs`
  is this repository's extension of that command, carrying the checks that encode this repository's own conventions
  (`spec-020` §4.12, §6), not a part of the product.

- `bin.wingfoil`: **`dist/cli.js`** — no leading `./`. npm rejects a `./`-prefixed `bin` target,
  rewrites the manifest at publish and warns `"bin[wingfoil]" script name dist/cli.js was invalid and
  removed` (misleading wording: the command is normalised, not dropped). Amended after `task-059`'s
  review isolated it with two probe packages — `./dist/cli.js` emits the warning, `dist/cli.js` does
  not — and confirmed by probe install that the shim works either way, so this is signal hygiene, not
  a functional fix: §3 stage 1 runs `npm publish --dry-run` as a CI gate, and a gate whose output
  carries permanent expected noise is a gate people stop reading. Previously listed under *Unchanged*
  with the `./` form, which is why `task-059` correctly declined to fix it in code. Tracked by
  `bug-020-bin-path-autocorrected-at-publish`.

- `engines.node`: **`>=22.12.0`** — and it is a *derived* value, not a preference. It must equal the
  highest `engines.node` floor declared anywhere in the **production** dependency closure
  (`dependencies`, transitively) — read as the lowest Node version **every** range in that closure
  admits (the least element of their intersection), which for plain `>=` ranges is their maximum and
  for a gapped range such as `^20.19.0 || ^22.13.0 || >=24` can lie above every range's own minimum —
  because `files: ["dist", "README.md"]` means that closure is exactly
  what a consumer installs. Two packages bind it today: `commander@15` (`>=22.12.0`) and
  `@hono/node-server@2.1.3` (`>=20`, reached through `@modelcontextprotocol/sdk`). The floor
  is written as a plain `>=major.minor.patch` so "the advertised floor" is a single number, and it is
  enforced by an assertion in `test/cli/publish-metadata.test.ts` that recomputes it from the
  installed tree, in both directions (satisfied by every dependency, and equal to the closure's floor)
  — a dependency bump that raises a floor fails the suite instead of silently making
  the manifest false again. Previously listed under *Unchanged* as `engines: node >=18`, which
  `bug-023` showed was false of the tree; amended by `task-074-fix-engines-node-floor`. **The
  product-level "Node.js 18+" claim — carried by `adr-005-typescript-node-stack`, `dl-001`, `dna.yaml`
  `stacks.technologies` and `docs/01_vision/01_product-brief.md` — is no longer the open,
  approver-level question this bullet once deferred: `adr-010-node-22-runtime-floor` settled it
  (`accepted`, `0627290`), superseding `adr-005` (`superseded`, `a7d783a`), and its cascade
  (`7bb95d6`) corrected the product brief, `dna.yaml` and `CLAUDE.md`, and added a dated Correction
  note to `dl-001` instead of rewriting its original sentences.** The last occurrence, the
  README's *Installation* sentence, was owned by the `user-docs` release gate (`dl-013`) per `adr-010`
  action 5, and that gate has now corrected it to "Node.js 22.12+ required" — the cascade is closed. This bullet still fixes only what the published manifest asserts about
  itself; see the *Revision (2026-09-21) — §1 Node floor* note below.

### 1a. `server.json` (MCP Registry listing, `dl-093` point 4)

A `server.json` at the repository root describes the MCP server for the registry: `name` equal to
`package.json` `mcpName`, the description, the repository URL, and one `packages[]` entry for the npm
package `wingfoil` over `stdio` with the argument `mcp` (the command `wingfoil mcp` starts). Its
`version` and every `packages[].version` equal `package.json` `version`, checked by §4. It is not in
`files`: it is the input of the MCP Registry listing, which §3 stage 6 publishes from the pipeline
(`dl-130` step 2; `dl-093` point 6 left the recurring step to `dl-130`).

### 1b. `glama.json` (Glama listing claim, `dl-093`, release-planning-rel-v0.3 R7)

A `glama.json` at the repository root lets the maintainer claim the project's listing on Glama, a
directory of MCP servers. Glama accepts a sign-in with GitHub as the claim only for a repository
owned by a personal account; this one is owned by the organisation `wingfoil`, so the file is the
claim route. It carries exactly two keys: `$schema`, set to `https://glama.ai/mcp/schemas/server.json`,
and `maintainers`, the GitHub usernames allowed to maintain the listing: the approver's account. That
schema (JSON Schema draft-07, read 2026-10-05) requires `maintainers`, an array of unique strings, and
declares no other property. Like `server.json`, it is not in `files`: it is read by Glama from the
repository, not from the package, and claiming the listing is an approver step outside this pipeline.

Unchanged: `name: wingfoil`, `main`, `types`, `license: MIT`. `version` is driven by the release/tag
scheme (§4), not hand-edited at publish time.

### 2. Scripts (publish gate)

- `prepublishOnly`: `npm run build && npm test && npm run lint` — the hard gate npm runs before any
  publish (staging or prod). Must exit non-zero on any failure.
- `publish:staging`: the **local-first** entry point (`scripts/publish-staging.*`) that runs the full
  staging→smoke flow (§3) against a Verdaccio instance, usable identically on a dev machine and in CI.
- Existing `prepack`/`lint` unchanged; `prepack → build` still produces `dist/`. `build` runs its
  `tsc -p tsconfig.build.json` under the machine-wide heavy-gate lock of `scripts/heavy-gate.cjs` (a gate
  waits while another holds it and, outside CI (`CI=true` skips the load wait, never the lock), while the
  1-minute load average is above the number of cores), and so do `test` with no suite filter, `test:coverage` and `test:report`: see the *Revision (2026-11-06) — §2
  heavy gates* note below. `test` is
  `node scripts/run-tests.cjs`: the parallel jest run, which leaves out the latency suites
  (`test/latency-suites.cjs`): the suites that time spawned processes, and the suites that time an
  operation in-process against a REQ-PERF budget, all of whose budgets presuppose an otherwise idle
  machine. Those run alone (`jest.latency.config.js`) only when asked
  for — `npm run test:latency`, or `WINGFOIL_LATENCY=1 npm test` — and never from `prepublishOnly`,
  so no publish waits on a wall-clock measurement and no budget in the parallel run depends on an idle
  machine. See the *Revision (2026-10-03) — §2 `test`* and *Revision (2026-11-07) — §2 in-process latency
  suites* notes below. The local Node version is declared in `.nvmrc`: the one the stored coverage baselines are
  measured on. It is neither the `engines.node` floor nor CI's Node. Outside CI, a run with no suite filter on another
  version prints one warning line and goes on; `npm run check:node` exits `1` on a mismatch (`bug-596`).
- `test:report`: `node scripts/run-tests.cjs --coverage --json --outputFile=coverage/jest-results.json` — the same suite as
  `test`, once, with coverage (`coverage/coverage-summary.json`, `coverage/lcov.info`: `jest.config.js`
  `coverageReporters`) and Jest's own JSON results, the inputs of `scripts/test-report.cjs` (§3 stage 1,
  `dl-136`).

### 3. Publish pipeline (`.github/workflows/publish.yml` + `scripts/publish-staging.cjs`)

Stages, in order (the CI job invokes the same `scripts/publish-staging.cjs` a developer runs locally):

1. **build + gate** — `npm ci`, then `prepublishOnly`'s three commands as three steps, the test one as
   `npm run test:report` (one suite run, with coverage, so the `jest.config.js` threshold is enforced on the
   tagged commit), then `scripts/test-report.cjs` writes the Markdown summary — the run classified per test
   file into unit, integration, BDD, smoke, API-docs and `lint.clean` with their counts, the coverage
   totals, the commit, tag, CI run URL and build — then `npm publish --dry-run` (manifest visibility; must
   be exactly `dist` + docs per `files`). The four reports (jest-results.json, coverage-summary.json, lcov.info,
   test-results.md, all under coverage/) are the gate's second artifact, uploaded after the tarball (`dl-136`).
2. **stage** — start **Verdaccio** from `scripts/publish-staging.cjs` itself, in CI exactly as locally:
   there is no service container (the workflow's `stage` job runs one staging step,
   `npm run publish:staging -- --tarball <the gate's tarball> --expect-commit "$GITHUB_SHA"`). The script installs a major-pinned
   **`verdaccio@6`** (`VERDACCIO_PACKAGE`) into a **throwaway per-run work dir** (`stagingPaths` under
   an `mkdtempSync` temp dir: registry storage, htpasswd, config, the verdaccio install prefix, and
   npm's own cache/prefix/user+global config, with `stagingEnv` redirecting npm into it and stripping
   inherited npm credentials), writes a **generated config** (`verdaccioConfig`) in which the package
   under test has **no `proxy:` uplink** — only the `'**'` catch-all proxies npmjs — and spawns the
   installed bin with `process.execPath` on `http://localhost:4873/`. Then `npm publish` the packed
   tarball to it (throwaway user + token registered per run, kept in the work dir). The no-uplink
   property is what makes the §3 smoke meaningful: a same-named `wingfoil` on npmjs can never satisfy
   the install. See the *Revision (2026-09-21) — §3 stage 2* note below.
3. **smoke** — in a clean environment, `npm install -g wingfoil --registry http://localhost:4873`,
   then run the `dl-023` init+CLI e2e smoke (assert `wingfoil --help` on PATH exits 0, then drive a
   fresh project per template through the `dl-099` §3 use scenario: every Memory transition verb, the
   exact exit code of each step, every written artifact re-loaded through its own reader, a clean
   working tree after each step). The installed build's stamp must name the commit the
   stage was given: with `--expect-commit <sha>` — which the CI stage always passes, as
   `"$GITHUB_SHA"`, the commit the `gate` job of the same run built and packed — `wingfoil --version`
   must print exactly `<package.json version> (<sha>)` (`dl-111`, `task-192`'s build record), so a
   tarball whose stamp is `unknown` (a `dist/` built without its record), `<sha>-dirty` (built from a
   modified tree) or another commit fails the stage and is never promoted. An `--expect-commit` that
   is empty or not a full sha (40 or 64 hex digits) stops the stage before Verdaccio starts. Without
   the option — a developer's local run — only the stamp's semver is checked, and the run logs that
   the commit is not.
   Verdaccio is torn down after.
4. **promote** — only if smoke passes, **stage** the **same** tarball on the public npm registry:
   `npm stage publish` with **provenance**, authenticated by the stage-only **trusted publisher**
   over GitHub OIDC (`id-token: write`; no token, no `.npmrc`; §5), with an **explicit dist-tag**
   (`dl-159` Decision 6): promote reads `npm view wingfoil versions --json` and passes `--tag` the value
   `scripts/npm-dist-tag.cjs` chooses — `latest` when the version is above every published release
   (published prereleases ignored), otherwise `latest-X.Y` of its own line; a version already published or a
   prerelease is refused before anything is staged. The explicit tag switches npm's implicit-`latest` guard
   off, so the script is the only guard; promote checks the tagged tree out into `tree/`, without
   credentials, only to run it, and stages the gate's tarball. The staged tag is the dist-tag the version
   receives on approval. The version is **not live** until
   the maintainer approves it with 2FA (`npm stage approve <stage-id>`, or **Approve** under *Staged
   Packages* on npmjs.com), after inspecting it with `npm stage view` (its `tag` included) / `npm stage download`
   (`adr-011` points 1–3). `promote` alone runs **Node ≥ 24.18.0**, the oldest release
   bundling an npm (11.16.0) at or above the 11.15.0 staged publishing requires — no Node 22 release
   bundles npm 11 (`adr-011` point 4, Node dist index read 2026-09-29); `gate` and `stage` stay on
   `env.NODE_VERSION`, the `adr-010` floor. Whether `--access public` is passed as a flag or only through
   `publishConfig` is settled by the implementing task (`adr-011`, *Consequences*). Triggered on a
   `vX.Y.Z` tag: a minor tag `vX.Y.0` on the pushed `main`, a patch tag `vX.Y.Z` (Z ≥ 1) on the pushed
   `release/X.Y` (§4, `dl-159`).
5. **release** — after promote, a GitHub Release for the version (`dl-130` step 1, Q1 (a)). The job's
   ephemeral `GITHUB_TOKEN` holds `contents: write`, and no other job's does; it extracts the notes first —
   the version's `## [X.Y.Z]` section of `CHANGELOG.md` (`scripts/changelog-section.cjs`; a missing,
   duplicated or empty section fails) — then polls `npm view wingfoil@<version> version dist.tarball --json` until
   npm answers exactly that version and the tarball URL it names answers HTTP 200 to a `HEAD` request
   (`scripts/wait-npm-version.cjs`; npm that cannot be run, or answers E401/E403, fails at once; any other
   answer, a tarball answering anything but 200 among them, is not live yet; each npm call and each tarball
   request is bounded): npm lists a version minutes before its registry serves the tarball (`bug-433`). Only
   then it runs `gh release create` on the existing tag, attaching stage 1's four
   test reports as Release assets (`dl-136` Q1 (c)). Since
   stage 4 only stages the version, "promote succeeded" no longer means "npm has it": the poll is what
   makes a Release follow the publish, so an unapproved or rejected stage never gets one. The poll is
   bounded by declared values below the GitHub-hosted runner's 6-hour job limit; when the approval comes
   later, the approver re-runs the failed job. Whether the Release is marked latest is one job-level value,
   set from promote's dist-tag: `true` for `latest`, `false` otherwise (`gh` sends `make_latest` only when
   told, and GitHub's default is `true`).
6. **mcp-registry** — after promote, beside stage 5, the MCP Registry listing of `server.json` (`dl-130`
   step 2). The job alone besides promote holds `id-token: write`. It installs `mcp-publisher` from the
   registry project's release by exact version, checking the archive against a SHA-256 pinned in the
   workflow before unpacking it, runs `mcp-publisher validate server.json`, then waits for the exact
   version on npm with stage 5's bounded poll — the registry verifies ownership by reading `mcpName` in the
   **published** `package.json` — and only then runs `mcp-publisher login github-oidc` and `mcp-publisher
   publish server.json`. The OIDC token is granted `io.github.<repository owner>/*`, i.e.
   `io.github.wingfoil/*`, with no OAuth app in between (the route `bug-173` proposes). The job has one job-level `if:` for
   the rule that decides whether a version is listed at all; nothing in it names `latest`: the registry marks
   the semver-highest version latest by itself (registry v1.8.1 `internal/service/registry_service.go`), so a
   lower patch is listed without becoming latest.

The documentation site's workflow, `pages.yml`, outside this pipeline, deploys on the same tag only when the
version gets `latest` from the same script (or on a manual run), after npm serves it (`dl-159` A1.4).

Every job declares `timeout-minutes` (`dl-057` (b), option 1): stage and promote from the first real
run's measured table (`task-077`), gate from the CI duration of its `prepublishOnly` step, which outgrew
that table, and the two polling jobs their poll's bound plus a margin, below
the hosted runner's 6-hour job limit. The `npm-publish` approval happens before promote starts on a
runner, so it is not part of promote's bound.

Every third-party action the workflow uses is pinned by commit SHA to a release whose `runs.using`
is a Node runtime the GitHub-hosted runners still ship, so no job runs an action on a runtime it was
not released for (`bug-136`: the `actions/*` v4 releases target Node 20, which the runners removed
on 2026-09-23).

`act` (nektos/act) SHOULD be documented as the local way to exercise `publish.yml` before pushing, so
the workflow is not debugged through throwaway commits (`adr-009`).

**The staging rehearsal's place in the release** (`dl-099` §1–§2). Before a version is tagged,
`publish:staging` runs locally on the **release candidate** — the commit of the release's integration
branch proposed for the tag, which carries the §4 version bump — as `release-publishing.yaml`'s
`staging-rehearsal` phase (role `qa`): `npm run publish:staging -- --expect-commit <candidate sha>
--transcript <path>`. Stages 2–3 run on that commit, its smoke requires the candidate's stamp, and the
transcript (the script's own log lines, written on a failure too) is the phase's `produces`. The check
`staging-rehearsal-passed` (`node scripts/publish-staging.cjs --check-transcript <path>`) passes only when
the transcript closes on `staged <name>@<version> and smoke passed` for `package.json`'s version and its
smoke checked the stamp's commit, which it prints: the tag goes on that commit. The release commit does
not re-cut the candidate: the `e2e-smoke` gate runs before it, so on the first candidate the rehearsal's
stage 3 smoke (the same scenario of `scripts/e2e-smoke.cjs`, against the staged tarball, with
`--expect-commit`) stands as its e2e-smoke run. A candidate re-cut after the rehearsal re-enters the
`e2e-smoke` gate and the rehearsal (`release-cycle.yaml`). The rehearsal of the candidate starts a local
registry, so it is a gate run once per candidate (`dl-099` §4 (a)); `publish.yml`'s `stage` job runs the same
script again in CI on the tagged build. Without `--tarball` the script packs the checkout: it refuses a change
under the pack inputs (`PACK_INPUTS`, `scripts/write-build-info.cjs`) and removes `dist/` first, so the pack
rebuilds it from the commit alone. `--check-transcript` also fails a transcript with a non-empty line that does not
start with the `[publish:staging] ` prefix (`LOG_PREFIX`), a line recording a failure (`FAIL`, `FAILED`), a
`--version` line for another stamp, or two distinct commits. Before the tag,
`evidence-only-since-candidate` (`node scripts/publish-staging.cjs --check-evidence-only <transcript> --evidence
<prefix/> …`) passes only when the candidate is an ancestor of the tip and every path `git diff --name-only
<candidate>..<tip>` lists is an evidence path its binding declares; otherwise it names the paths, and the
candidate is re-cut (`dl-099` §1).

### 4. Version / tag scheme

- `package.json` `version` is semver (`MAJOR.MINOR.PATCH`); v0.2 publishes `0.2.z`.
- The publish trigger is an annotated git tag `vX.Y.Z`. A minor tag `vX.Y.0` is created **on `main`**
  after the release's last phase branch merges; a patch tag `vX.Y.Z` (Z ≥ 1) is created **on
  `release/X.Y`**, the maintenance line of the released minor `X.Y`, after the patch's last phase branch
  merges into it (`dl-024`, `dl-159` Decision 4; never on a `design/*` or other phase branch). **The line
  must be pushed to `origin` before the tag is pushed:** CI asserts that the tagged commit is an ancestor
  of `origin/main` or of `origin/release/X.Y`, `X.Y` being the tag's own major.minor, as the two branches
  are on `origin` when the gate runs, not of anyone's local branch (`dl-074`, extended to the maintenance
  line by `dl-159`). The gate applies that one rule to every `vX.Y.Z`, `vX.Y.0` included, and skips a
  `release/X.Y` that does not exist on `origin`, so a minor tag stands on `origin/main` alone (step "Tag
  commit is on main or on release/X.Y of its own X.Y (dl-024, dl-159)", `check-release-tag.cjs --on-line`,
  `task-265`). Tag ↔ `package.json` `version` must match (CI asserts this before promote). The gate also
  refuses a lightweight tag: `refs/tags/<tag>` must name a tag object (`check-release-tag.cjs
  --annotated`, `dl-057` (d) option 1). See the *Revision (2026-09-28) — §4* note and the *Revision
  (2026-10-16, `task-267-run-ci-on-pull-requests-into-release-and-amend-spec-015-s-tag-on-main-rule-for-maintenance-lines`) — §3 stage 4 and §4* note below.
- The same gate step (`checkReleaseTag`) asserts that `server.json` `version` and every
  `packages[].version` equal `package.json` `version`, so the MCP listing can never name a version
  other than the one published (`dl-093` point 5, ratified option (a)). The cases are pinned in
  `test/cli/publish-metadata.test.ts`.

### 5. Config locations, secrets & rollback

**Where each piece of publish config lives** — the security boundary: public config in git, anything
that authenticates never in git (`security-secrets` / `spec-007`):

- **Non-secret, in `package.json` (git):** package `name`/`version`, target registry
  (`publishConfig.registry`), `access`, `provenance`, and `repository`/`author`/`homepage`/`bugs`.
- **Staging registry URL:** transient only — the `http://localhost:4873` Verdaccio address passed as
  `--registry` by `publish:staging`; not persisted anywhere.
- **Publish credential: none stored.** `promote` authenticates to npm as a **trusted publisher**
  over GitHub **OIDC**, configured on npmjs.com for package `wingfoil` with organisation `wingfoil`,
  repository `wingfoil`, workflow `publish.yml`, environment `npm-publish`, and permission limited
  to staging (`adr-011` point 2). The same OIDC identity signs provenance. No `NPM_TOKEN` secret
  exists, and no `.npmrc` is written. The package's publishing access is *require two-factor
  authentication and disallow tokens* (`adr-011` point 2, npm's recommendation for trusted
  publishers), so a leaked token of any kind could not publish.
- **No username/password is stored anywhere**, and no developer machine needs an npm credential for a
  release: the only human npm act is the 2FA approval of a staged version.

The human `approver` role owns the registry-side configuration (account 2FA, the trusted publisher,
publishing access), approves the `npm-publish` environment deployment, and approves the staged
version on npm (`adr-006`, `adr-011` points 3 and 5). Both approvals are kept for the first staged
release, and then a decision-log keeps or drops the environment reviewer (`dl-087` Q2 (iii)).

Rollback posture: prefer `npm deprecate` + a follow-up patch over `npm unpublish` (restricted); a
failed staging smoke blocks promotion, so a bad build never reaches the public registry.

## Consequences

- The three publishing tasks (metadata, flow, secrets) implement against these exact names
  (`prepublishOnly`, `publish:staging`, `.github/workflows/publish.yml`, and — until the
  2026-09-29 revision — `NPM_TOKEN`) and the §1 field
  set — no per-task divergence.
- The `dl-023` init+CLI e2e smoke sub-workflow is reused verbatim as the §3 staging smoke; a change to
  that smoke propagates here.
- v0.2's `release-cycle` `publishing` phase becomes runnable (`agent.execute # build + npm publish`
  maps onto §3 stages 1→4).
- If the staging tool later changes (e.g. to GitHub Packages, the `adr-009` alternative) the
  **pattern** (gate → stage → smoke → promote) is unchanged, so only this spec's §3 is revised — no new
  ADR needed unless the architecture (CI/CD, provenance) itself changes.
- Making `version` tag-driven (§4) means a manual `package.json` version bump outside the tag flow is
  an error the CI catches.

## Process Notes

Discovered proactively by `release-planning/identify-specs` (v0.2), exactly the gap `dl-018` T2 named
(REQ-SYS-09 had no governing packaging spec after `spec-014` was repurposed for the MCP entry point).
Companion to `adr-009` (architecture) — this spec is the file-level contract. Feature-side v0.2
artefacts (directive frontmatter, MCP Prompts) are already covered by approved `spec-013` / `spec-004`,
so no additional specs were scaffolded this phase. Filed `pending` for the `dl-022` spec-review +
approver sign-off before `approved`.

**Revision (2026-09-21) — §1: `engines.node` moved out of *Unchanged* and pinned to `>=22.12.0` as a
value derived from the production dependency closure, per `bug-023-engines-node-floor-contradicts-commander`
and `task-074-fix-engines-node-floor`.** §1 previously ratified `engines: node >=18` under
*Unchanged* — an approved spec asserting a floor the dependency tree rejects. Verified at
implementation: `commander@15.0.0` declares `engines.node >=22.12.0` and `@hono/node-server@1.19.14`
(transitive via `@modelcontextprotocol/sdk`) declares `>=18.14.1`, so the old floor was false by two
independent packages, not just the one `bug-023` named. Measured consequence on an unsupported
runtime: npm warns `EBADENGINE` and installs anyway by default (REQ-SYS-09's fit criterion still
holds), and hard-fails under `engine-strict=true` — so the defect was invisible to `task-060`'s
staging smoke, which runs on CI's Node 22. The alternative fix — pinning `commander` below 15 to keep
the 18+ claim true — was rejected: it needs a `package-lock.json` regeneration owned by `task-073`,
and `commander@15`'s ESM-only shape is the premise of `task-065`'s Jest/TS harness
(`src/cli/program.ts`'s module doc names downgrading as the alternative it rejected). Edited in place
without a supersede or a state change, per the `dl-041` / `task-059` precedent already used for
`bin.wingfoil` above. This revision is scoped to the **manifest**; the product-level Node floor
(`adr-005`, the vision package, `dna.yaml`, `README.md`, `CLAUDE.md`) was untouched here and left to
the approver — **and has since been settled**, by `adr-010-node-22-runtime-floor` (`accepted`,
`0627290`). Of the five documents named in that list, `adr-005`, the vision package, `dna.yaml` and
`CLAUDE.md` were corrected by `adr-010`'s cascade; `README.md` — the last to carry the old claim — was
corrected by the `user-docs` gate. See the *Revision (2026-09-21) — §1 Node floor* note below, which is a separate
revision from this one.

**Revision (2026-09-21) — §3 stage 2: Verdaccio is started by `scripts/publish-staging.cjs` in both
environments, not as a CI service container, per `dl-052-verdaccio-started-by-staging-script-in-ci`
(`ready`, approve commit `58ac6f9`, ratified option 1).** §3 stage 2 previously read: "start
**Verdaccio** (`npx verdaccio` locally / official image as a CI service on `http://localhost:4873`)".
Both halves of that parenthesis were false of what `task-060-publish-pipeline` shipped, and each is
checkable in one command:

- *No CI service.* `grep -rn 'services:' .github/workflows/` returns nothing; `.github/workflows/publish.yml`'s
  `stage` job has exactly one staging step, `run: npm run publish:staging -- --tarball dist-pack/*.tgz`,
  and `package.json`'s `publish:staging` is `node scripts/publish-staging.cjs` — the same entry point a
  developer runs, which is what §3's own preamble and `adr-009` §3 require ("the GitHub Actions job
  merely invokes that script").
- *No `npx`.* `grep -n 'npx' scripts/publish-staging.cjs` returns nothing. `realEffects.startRegistry`
  runs `npm install --prefix <workdir>/tools --no-save --no-audit --no-fund verdaccio@6`, reads the
  installed package's own `bin`, and spawns it with `process.execPath`.

The ratified reason the code is right and the document was wrong (`58ac6f9`): a service container
starts **before** `actions/checkout`, so it cannot be handed the repository's own config — the config
that denies the package under test an uplink. Under an image's defaults `wingfoil` would proxy to
npmjs, and the smoke would stop proving that the tarball it exercises is the one just published,
which is the entire point of the stage; it would also give CI a code path the local run does not take.
Option 3 (leave §3 as illustrative) was rejected because "the next person to follow §3 literally would
weaken the isolation guarantee and believe they were conforming".

Each of the four facts the new text asserts was verified **against the code**, at `main` `b505473`
(after `task-077` and `task-078` merged), not against `dl-052`'s summary of it: the pin is
`VERDACCIO_PACKAGE = 'verdaccio@6'`; the work dir is `mkdtempSync(join(tmpdir(), 'wingfoil-staging-'))`
with every staging path under it (`stagingPaths`) and npm redirected into it (`stagingEnv`); the
generated config (`verdaccioConfig`) gives the `'wingfoil'` package block no `proxy:` key while `'**'`
carries `proxy: npmjs`; and both of those config properties are pinned by
`test/cli/publish-staging.test.ts`. `task-077`'s first real end-to-end run resolved the pin to
verdaccio **6.10.4** and completed the stage against it. The amended text names functions rather than
line numbers on purpose: `dl-052`'s own citations and `task-079`'s were both already stale when read,
and a spec corrected from a stale description is how this text went wrong in the first place.

Edited in place — no supersede, no state change, and no `version:` bump because tech-specs carry no
`version:` field (`dl-047`) — per the `dl-041` / `task-059` / `task-074` precedent used twice above.
`dl-052`'s ratified option 1 says "No code changes", and none were made.

*Out of this revision's scope, recorded so §3's "throwaway" claim keeps the history of how it came to
hold:* `task-077`'s first real execution found that the staging run's teardown — which is what makes
"throwaway" true — executed on the success and failure paths (`runStaging`'s `finally`, in
`scripts/publish-staging.cjs`) but **not** on `SIGINT`, which left the registry, the work dir and its
live throwaway token behind. That was tracked as
`bug-059-sigint-leaks-staging-registry-and-token` — nothing this revision did changed it — and the bug
is now **`closed`**: `task-083-fix-staging-interrupt-teardown` closed the gap, so teardown runs on an
interrupt too. See the *Revision (2026-09-22) — §3 interrupt teardown* note below, which carries the
superseded wording, the signals covered and the one case that is not. The same run also found two §3
**stage 1** failures, which this paragraph once stated as present-tense fact; both have since been
repaired — see the *Revision (2026-09-22) — §3 stage 1* note below, which also carries the superseded
wording.

**Revision (2026-09-21) — §1 Node floor: the product-level "Node.js 18+" question that §1 recorded as
"deliberately NOT settled here" has since been settled by `adr-010-node-22-runtime-floor`.** This is a
**second and separate** revision from the `engines.node` one above: that one changed what the
**manifest** asserts (`>=22.12.0`, derived from the production dependency closure); this one changes
nothing normative and only records that the **product-level** claim §1 explicitly deferred is no
longer open.

- `adr-010-node-22-runtime-floor` is `accepted` — `wf(adr): approve adr-010-node-22-runtime-floor
  [pending → accepted]`, `0627290` — titled "The runtime floor is Node 22.12+, not Node 18+ —
  supersedes adr-005's runtime clause".
- `adr-005-typescript-node-stack` is `superseded` — `wf(adr): deprecate adr-005-typescript-node-stack
  [accepted → superseded]`, `a7d783a`.
- Its cascade merged as `7bb95d6` and touched exactly four files: `CLAUDE.md`,
  `docs/01_vision/01_product-brief.md`, `.wingfoil/dna.yaml` and
  `dl-001-typescript-over-python`. In `dl-001` the original sentences (`:19`, `:35`) are deliberately
  **not** rewritten — a dated *Correction (2026-09-21)* note at `dl-001:37-42` states that wherever
  that document says "Node.js 18+" the runtime clause now reads 22.12+ — so the record of what v0.1
  decided stays readable.

**What remained open — since closed.** The README's *Installation* sentence asserted the old floor
("This installs the `wingfoil` binary (Node.js 18+ required)."). It was owned by the **`user-docs`
release gate** (`dl-013`) per `adr-010`'s own action 5, and is out of scope for any tech-spec revision.
That gate has since corrected it; see the *Revision (2026-09-25)* note below.

Both occurrences of the stale framing are corrected in this pass: §1's bullet, and the closing sentence
of the `engines.node` revision note above, which said the same thing in different words. Same mechanics
as the revisions above — text edited in place, `status: approved` unchanged, no `version:` bump
(`dl-047`).

**Revision (2026-09-22) — §3 stage 1: the two stage-1 failures that the *§3 stage 2* note's closing
paragraph stated as present-tense fact have been repaired, so that paragraph is corrected to keep only
what is still true and to cite the elements that track it, per
`bug-062-spec-015-note-carries-transient-findings` and `task-084-fix-spec-015-stale-stage-1-note`.**
That paragraph previously read, in full:

> *Out of this revision's scope, recorded so §3 is not read as a statement that the pipeline runs
> today:* `task-077`'s first real execution found §3 **stage 1** currently unable to complete on a
> runner — `npm ci` fails under the npm that `publish.yml`'s own Node pin installs, and
> `prepublishOnly` fails on a UTC runner with git ≥ 2.55 — and found that the staging run's teardown,
> which is what makes "throwaway" true, executes on the success and failure paths (`runStaging`'s
> `finally`) but **not** on `SIGINT`, which leaves the registry, the work dir and its live throwaway
> token behind. Those are `task-077`'s findings and are tracked there; this revision changes nothing
> about them.

Two of its three clauses are no longer true of the tree. Each is now an element carrying a closed
state, which is what a later reader can check — where the prose above gave them only a symptom and the
id of a `done` task nothing revisits:

- **`npm ci` failing under the pinned npm** (npm 10.9.0, the npm bundled with the Node 22.12.0 that
  `publish.yml` pins) — `bug-056-npm-ci-fails-under-pinned-npm-10-9`, now `closed`
  (`wf(bug): sync bug-056-npm-ci-fails-under-pinned-npm-10-9 [in-review → resolved → closed]`,
  `fdee8cb`), fixed by `task-080-fix-npm-ci-under-pinned-npm` (`done`, merged as `ce48681`).
- **`prepublishOnly` failing on a UTC runner with git ≥ 2.55** —
  `bug-057-timestamp-assertions-reject-zulu-offset`, now `closed`
  (`wf(bug): sync bug-057-timestamp-assertions-reject-zulu-offset [in-review → resolved → closed]`,
  `65021c2`), fixed by `task-081-fix-timestamp-offset-assertions` (`done`, merged as `d1aa785`). The
  defect was in the repository's own assertions rather than in git: two `%aI` regexes rejected git's
  valid `Z` rendering of a zero offset.

The third clause **stays**, re-worded only to carry its element id, because it is not transient in the
way the other two were: §3 stage 2 asserts a **throwaway per-run work dir** and §3 stage 3 asserts the
registry is **torn down afterwards**, and the `SIGINT` path falsifies the unqualified reading of both.
It bounds a property this document itself claims, so a reader of "throwaway" needs it. It is tracked as
`bug-059-sigint-leaks-staging-registry-and-token`, read as **not closed** at `main` `307a62a`.
Deliberately not described here: its fix, which at the time of writing exists only on the unmerged
branch of `task-083-fix-staging-interrupt-teardown` — a spec that describes an unmerged branch as
shipped is this same defect pointed the other way. Whatever commit closes `bug-059` is free to re-tense
the sentence into history; it should not simply delete it, for the reason just given. That has since
happened: `task-083` merged (`de92e2b`) and `bug-059` closed (`c69a836`), and the sentence was
re-tensed rather than deleted — see the *Revision (2026-09-22) — §3 interrupt teardown* note below.

Why a revision and not a silent deletion: the original paragraph was **true when written** — the ids
now cited above did not yet exist when `task-079` wrote it — and it became false without anyone
touching the file. `bug-062` records that reasoning, including that its own first triage ("the
statement is true today, so no reader is misled before the fix") expired the same way and had to be
re-graded. Citing the element id rather than the symptom is precisely what converts a sentence that
decays silently into one a reader can check in a command.

`dl-075` is applied under its fix-on-touch disposition and **only to the paragraph edited here**: the
new text names elements, document headings and `runStaging`'s `finally` rather than line offsets. The
offsets standing elsewhere in this document — the README's in §1 and in the *§1 Node floor* note,
and that note's `dl-001` offsets — were deliberately left as they were, because a two-sentence
correction is not a licence to rewrite an approved spec. (The README ones have since been converted
by the *Revision (2026-09-25)* note below.)

Edited in place — no supersede, no state change, and no `version:` bump because tech-specs carry no
`version:` field (`dl-047`) — per the `dl-041` / `task-059` / `task-074` precedent used by the
revisions above. No code changes were made; the diff is this spec, `bug-062` and `task-084`'s own
Memory file.

**Revision (2026-09-22) — §3 interrupt teardown: the `SIGINT` gap that the *§3 stage 2* note's closing
paragraph stated as present-tense fact has been closed, so that paragraph is re-tensed into history
rather than deleted, per `bug-059-sigint-leaks-staging-registry-and-token` and
`task-085-retense-spec-015-sigint-sentence`.** This is the third of `task-077`'s findings — the one
the *Revision (2026-09-22) — §3 stage 1* note deliberately kept because it bounds a property this
document itself claims. The two sentences that carried it previously read, in full:

> `task-077`'s first real execution found that the staging run's teardown — which is what makes
> "throwaway" true — executes on the success and failure paths (`runStaging`'s `finally`, in
> `scripts/publish-staging.cjs`) but **not** on `SIGINT`, which leaves the registry, the work dir and
> its live throwaway token behind. That is tracked as
> `bug-059-sigint-leaks-staging-registry-and-token`, read as **not closed** at `main` `307a62a`; this
> revision changes nothing about it.

**What closed it, and how that was checked.** `bug-059-sigint-leaks-staging-registry-and-token` is
`closed` — `wf(bug): sync bug-059-sigint-leaks-staging-registry-and-token [in-review → resolved →
closed]`, `c69a836` — and `task-083-fix-staging-interrupt-teardown` is `done`, merged as `de92e2b`
(`Merge branch 'task/task-083-fix-staging-interrupt-teardown'`). Both commits were confirmed ancestors
of `main` with `git merge-base --is-ancestor` before this note was written; that ancestry, not either
document's `status:` field, is what the paragraph above is now tensed against, because a status line
is a claim inside a file while ancestry is a property of the history a reader can re-run.

**What the pipeline now guarantees**, read from `scripts/publish-staging.cjs` as merged at `main`
`c69a836` rather than from `task-083`'s account of itself:

- **Teardown runs on an interrupt, for the signals the script names in `TEARDOWN_SIGNALS`: `SIGINT`,
  `SIGTERM` and `SIGHUP`.** `installTeardownHandlers` installs one handler per signal, and that
  handler awaits the *same* teardown that `runStaging`'s `finally` awaits — one memoised run, whichever
  path reaches it first — so an interrupted run removes the throwaway token, stops Verdaccio and
  deletes the work dir exactly as a completed one does. `SIGTERM` carries as much weight here as
  `SIGINT`: it is what a cancelled or timed-out CI step delivers, and §3's `stage` job is one such
  step.
- **The run then dies *by* the signal.** `raiseSignal` removes the script's own handler and re-sends
  the signal, so a caller sees the conventional `128 + N` (130 for `SIGINT`) instead of a normal exit
  that happens to carry that number — an interrupted run stays distinguishable from the staging
  failure that §3 stage 4 keys promotion on.
- **The coverage has no window in time.** An interrupt that lands while Verdaccio is still coming up,
  before the readiness poll returns, tears that registry down too, rather than leaving an orphan
  holding `:4873` that would block every later run. §3 stage 2's *throwaway per-run work dir* and
  stage 3's *torn down after* therefore hold across the whole of a run, not only once the registry is
  up.
- **The one case not covered is `SIGKILL`**, which POSIX forbids catching — nothing can tear down
  after it. Teardown's internal ordering is chosen for that residue: the throwaway token is removed
  **first**, before the registry it authenticates against and before the work dir, so the credential is
  never the artefact that outlives a run. `SIGQUIT` and `SIGUSR1` are excluded deliberately rather than
  by oversight; the constant's own comment gives the reason for each.

The signal set is quoted from that constant and not from `task-083`'s acceptance criteria, which name
only `SIGINT` and `SIGTERM`: `SIGHUP` is coverage the implementation added beyond the task it came
from, and a spec written from the task would have under-stated what the code guarantees.

**Deliberately not recorded here:** how the no-window property is obtained, and the fact that an
interrupted run's completion line now reports the teardown steps actually performed instead of
asserting a fixed sentence. Both are real, and both are why `task-083` needed a second pass — but §3
states a pipeline contract, and makes no claim about the script's internal call shape or about what a
run prints. Freezing either into an approved spec would invent a contract this document does not have.

**Why re-tensed and not deleted.** §3 stage 2 asserts a **throwaway per-run work dir** and §3 stage 3
asserts the registry is **torn down afterwards**. A reader of those claims is entitled to know that
their unqualified reading once had a hole, when it was closed and by what — that is what makes
"throwaway" a checked property rather than an assurance. Deleting the sentence would leave the
document reading as though the guarantee had always held, which is the same silent decay `bug-062` was
opened about, pointed the other way. The *§3 stage 1* note anticipated this succession in as many
words ("Whatever commit closes `bug-059` is free to re-tense the sentence into history; it should not
simply delete it"), and this revision is that successor — filed as a task rather than left as a
proposal in a `done` task's notes, because nothing revisits those.

`dl-075` is applied under its fix-on-touch disposition and **only to the paragraphs edited here**: the
new text cites element ids, note headings, and the symbols `TEARDOWN_SIGNALS`,
`installTeardownHandlers`, `raiseSignal` and `runStaging`'s `finally` in `scripts/publish-staging.cjs`,
each with the commit the reading was taken at, and no line offsets. Neither edited paragraph contained
an offset to convert. The offsets standing elsewhere in this document are left exactly as the *§3
stage 1* note left them, for the reason that note gives.

Edited in place — no supersede, no state change, and no `version:` bump because tech-specs carry no
`version:` field (`dl-047`) — per the `dl-041` / `task-059` / `task-074` / `task-084` precedent used by
the revisions above. No code changes were made; the diff is this spec and `task-085`'s own Memory file.

**Revision (2026-09-25) — the README Node floor is closed.** The `user-docs` gate for `minor-v0.2`
rewrote `README.md`; its *Installation* section now reads "This installs the `wingfoil` binary
(**Node.js 22.12+** required)." (`grep -nE 'Node(\.js)? ?1[0-9]|18\+' README.md` → no output, on
branch `docs/user-docs-v0.2` at `8e5c14f4`). Every sentence of this spec that asserted the README
still carried "Node.js 18+" was therefore false, and is corrected in place: §1's `engines.node`
bullet, the closing sentence of the *§1: `engines.node`* revision, and the *What remains open*
paragraph of the *§1 Node floor* note. The same edit replaces this spec's three `README.md:115` line
offsets with the README's *Installation* heading, which is `bug-068`'s complaint; the `dl-001`
offsets are untouched. Ordered by the approver on 2026-09-25, as the settlement of the §8 item 4
question the user-docs plan left open. Edited in place — no supersede, no state change, no `version:`
field (`dl-047`) — per the precedent of the revisions above.

**Revision (2026-09-28) — §4: the tag bullet now states that `main` must be pushed to `origin` before
the tag is pushed, because the publish gate checks ancestry of the pushed `main` rather than of the
local one, per `dl-074-tag-must-be-on-pushed-main`.** The bullet previously read, in full:

> - The publish trigger is an annotated git tag `vX.Y.Z` created **on `main`** after the release branch
>   merges (`dl-024`; never on a `design/*` branch). Tag ↔ `package.json` `version` must match (CI
>   asserts this before promote).

That wording is true and incomplete. `.github/workflows/publish.yml`'s `gate` job, in its step "Tag
commit is on main (dl-024)", runs, quoted verbatim (read at `main` `999b95d5`, where the file was last
changed in `d9753fd5`):

```
          git fetch --no-tags origin main
          git merge-base --is-ancestor "$GITHUB_SHA" origin/main
```

A tag created on a local `main` that has not been pushed therefore fails the gate. It fails with a
bare exit 1 and no output, so the remedy cannot be seen from the error. `dl-074` (`ready`) was
ratified as (a) + (b). This note discharges (a); (b), the executable push step, lives in
`release-publishing-rel-v0.2-plan`. On `dl-074` Action 3, the approver ruled on 2026-09-28 that the
sentence is mirrored: `dl-024` decision 2 carries it too, as a dated amendment.

Edited in place — no supersede, no state change, and no `version:` bump because tech-specs carry no
`version:` field (`dl-047`) — per the `dl-041` / `task-059` / `task-074` / `task-084` / `task-085`
precedent.

**Revision (2026-09-29) — §1, §1a, §3 stage 4, §4 and §5: promotion through npm staged publishing
with a stage-only OIDC trusted publisher and no token (`adr-011`, from `dl-087`); the public identity
and the discovery metadata (`dl-091`, `dl-093`); action runtimes (`bug-136`).** Written in v0.2.2
`release-planning/identify-specs` (`release-planning-rel-v0.2.2-plan` step 5), ahead of the tasks that
implement it: this is the contract they build to, and until they land, `publish.yml` and
`package.json` still show the previous text's behaviour. What changed:

- **§3 stage 4** previously read: "only if smoke passes, publish the **same** tarball to the public
  npm registry with **provenance** (GitHub OIDC; `id-token: write` permission)". It now stages, and a
  maintainer's 2FA approval makes the version live (`adr-011` point 1). The job's Node leaves the
  floor for that one job only (`adr-011` point 4).
- **§5** previously kept the publish secret in the Actions secret store as `NPM_TOKEN`, written to a
  transient `.npmrc`, with the approver providing and rotating it. There is now no stored credential
  (`adr-011` point 2). The approver's role moves from rotating a token to owning the registry-side
  configuration.
- **§1** fixes `<owner>` as `wingfoil` and adds `description`, `keywords` and `mcpName`. **§1a** is
  new: `server.json`. **§4** gains the version-sync assertion `dl-093` ratified as option (a).
- **§3** gains the rule on action runtimes that `bug-136` showed was missing.

The pattern gate → stage → smoke → promote is unchanged, and so are §2 and §3 stages 1–3. So this
is a revision, not a new spec, as *Consequences* anticipated for a change that leaves the
architecture's shape intact. Edited in place — no supersede, no state change, and no `version:` bump
(`dl-047`) — per the precedent of the revisions above.

**Revision (2026-10-02) — §1 `engines.node`: "the highest floor" defined as the least element of the
closure's intersection, and the assertion is two-sided (`task-155`, `bug-047`).** §1 said the floor
"must equal the highest `engines.node` floor" of the production closure without saying what the floor
of a compound range is. Read as the maximum of each range's own minimum, the rule is unsatisfiable as
soon as one range has a gap above that maximum: with `>=22.12.0` and `^20.19.0 || ^22.13.0 || >=24`
(the shape `eslint@10` declares; a devDependency today, so outside the closure), `>=22.12.0` fails the
satisfies assertion and `>=22.13.0` fails the equality one. The bullet now names the reading that
always has an answer, the lowest version every range admits, which `.github/workflows/publish.yml`'s
Node-versions header already used ("the lowest version every PRODUCTION dependency accepts"). The
value is unchanged: `>=22.12.0`, set by `commander@15`. The bullet also records that the assertion
now checks equality as well as satisfaction; before `task-155` it checked satisfaction only.
Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-03) — §2 `test`: `npm test` leaves the latency suites out, and runs them only
when asked for (`task-154`, `bug-013`; approver ruling 2026-10-03).** §2 said the `test` script was
unchanged, and it was `jest`. `task-154` added `test/cli/command-latency.test.ts`, which spawns
REQ-PERF-02's three commands and asserts each one's marginal cost over a measured process-start
floor against 1,000 ms at p95 (that the requirement words the total, start-up included, is a
deviation pending a decision-log). That budget presupposes an otherwise idle machine: inside jest's
parallel run, or beside other jobs, it has failed with nothing in the commands changed. So the suites
listed in `test/latency-suites.cjs` are ignored by `jest.config.js` and run alone, by
`jest.latency.config.js`, only when asked for: `npm run test:latency`; `npm test` with
`WINGFOIL_LATENCY=1`, as a second pass after a passing parallel run; or `npm test` with an argument
naming one of those suites, which sends that invocation to the latency config. With any other
argument, `npm test` runs only the parallel run, with the arguments unchanged. `prepublishOnly` is
unchanged, sets no such variable, and so neither CI nor the publish workflow runs the latency suites.
Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions
above.

**Revision (2026-10-05, `task-165-put-bootstrap-commands-command-surface-mcp-specs-bootstrap`) — the
staging script is named by its file, per `bug-204`.** The `scope` field, §3's heading and stages, and
the 2026-09-21 revision named the script without its extension, a path that does not exist; the file
has always been `scripts/publish-staging.cjs` (the same revision quotes `package.json`'s
`node scripts/publish-staging.cjs`). Each occurrence now names it. No stage, script or other rule
changed. Edited in place without a supersede or a state change, per `dl-047` (no `version:` field).

**Revision (2026-10-05) — §1b `glama.json`: the root file that claims the Glama listing (`task-157`,
`dl-093`; release-planning-rel-v0.3 R7).** The spec named one listing input at the repository root,
`server.json` (§1a). `task-157` adds a second, `glama.json`, for the Glama directory, which accepts
it as the only claim route for a repository owned by an organisation. §1b states its two keys, the
schema it is validated against, and that it stays out of the tarball, which
`test/cli/publish-metadata.test.ts` pins. The `files` allowlist and the publish pipeline are
unchanged. Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the
revisions above.

**Revision (2026-10-05, `task-250-clear-the-production-dependency-advisories-from-the-lockfile-and-raise-the-floors`)
— §1 `engines.node`: the second binding package is now `@hono/node-server@2.1.3` (`>=20`).** `bug-223`'s fix
raised the direct floors to `js-yaml ^4.3.2` and `@modelcontextprotocol/sdk ^1.32.0` and refreshed the lock;
the SDK 1.32.0 admits `@hono/node-server` `^1.19.9 || ^2.0.5`, and the lock now resolves 2.1.3, whose own
floor is `>=20` (`jq -r '.packages["node_modules/@hono/node-server"]|.version+" "+.engines.node' package-lock.json`).
`commander@15`'s `>=22.12.0` is still the highest, so `engines.node` stays `>=22.12.0`, which
`test/cli/publish-metadata.test.ts` recomputes from the installed tree. Only the example version in §1 changed.
Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-06, `task-254-require-the-released-commit-in-the-staging-smoke-s-build-stamp-check`)
— §3 stages 2–3: the staging smoke requires the released commit in the build stamp, per `bug-235`.**
§3 stage 3 checked only that the smoke ran; the script's `--version` check, since `task-192`, compared
the stamp's semver alone and so accepted `<version> (unknown)` and `<version> (<sha>-dirty)`, although
`dl-111`'s point is that the stamp names the commit. `scripts/e2e-smoke.cjs` now takes
`--expect-commit <sha>` (`runSmoke`'s `expectedCommit`) and then requires the whole stamp;
`scripts/publish-staging.cjs` takes the same option and forwards it; `publish.yml`'s `stage` step
passes `"$GITHUB_SHA"`. Stage 2's quoted command and stage 3's text say so. The pins are
`test/cli/e2e-smoke.test.ts`, `test/cli/publish-staging.test.ts` and
`test/cli/publish-pipeline.test.ts`. The command quoted in the *Revision (2026-09-21) — §3 stage 2*
note is the step as it was verified then, and stays as written. Edited in place: no supersede, no
state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-06, `task-248-assert-req-perf-02-s-total-and-marginal-budgets-on-an-idle-machine`)
— §2 `test`: the latency suite asserts both of REQ-PERF-02's budgets (`dl-146` (C)).** The 2026-10-03
revision recorded that `test/cli/command-latency.test.ts` asserted each command's marginal cost over a
process-start floor while the requirement worded the total, a deviation pending a decision-log.
`dl-146` settled it with option (C): the SARD's measurement conditions now include an otherwise idle
machine, and REQ-PERF-02 budgets both the total, process start-up included, and the marginal cost,
each at 1,000 ms p95. The suite asserts both for each command, through the one verdict function of
`test/core/helpers/latency.ts`, and `test/core/latency-budget-placement.test.ts` fails it if it stops
judging either. How the suites run is unchanged: `npm test`, CI and
`prepublishOnly` still leave them out, and `npm run test:latency` runs them alone, only when asked for.
Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-07, `task-207-drive-e2e-smoke-through-fresh-project-use-scenario`) — §3 stage 3: the
staging smoke is the `dl-099` §3 use scenario (`bug-132`, `bug-133`).** Stage 3 reuses
`scripts/e2e-smoke.cjs` verbatim, so widening the smoke widens this gate (`bug-132`'s note H1). Until
this revision the script ran eight happy-path commands per template and asserted their exit 0, their
JSON output, one `submit` edge (`draft → pending`) and, once at the end, a clean working tree. It now
drives each template's fresh project through a use scenario: one task per verb of the scaffold's
machine (`add → submit → approve`, `add → submit → reject`, `add → deprecate`), `memory history` on
each; every step declares its exit code, with exit-1 and exit-2 steps whose spec-005 §3 error is
asserted; after the last writer every written artifact is re-loaded through its own reader with its
content asserted; and the working tree must be clean after every step. Stage 3's text says so. The
same script also runs on every push and pull request, in `ci.yml`'s `e2e-smoke` job, against the
tarball `npm pack` makes (`dl-099` §4 (c), smoke part); the staging rehearsal itself stays out of CI.
The pins are `test/cli/e2e-smoke.test.ts`, `test/cli/publish-staging.test.ts` and
`test/cli/ci-workflow.test.ts`. Edited in place: no supersede, no state change, no `version:` bump
(`dl-047`), as in the revisions above.

**Revision (2026-10-09, `task-219-define-release-candidate-staging-rehearsal-phase-recut-reentry`) — §3:
the staging rehearsal's place in the release, per `dl-099` §1–§2.** The spec described the §3 pipeline,
which `publish.yml` runs after the tag, and the `publish:staging` script it shares with a developer's
machine, but not when that script runs before the tag: in v0.2 and v0.2.2 the rehearsal ran because a
phase plan wrote it in (`dl-099` *What the gates actually exercised*). §3 gains a paragraph: the rehearsal
runs on the release candidate as `release-publishing.yaml`'s `staging-rehearsal` phase, with
`--expect-commit <candidate sha>` and `--transcript <path>` (a new option of `scripts/publish-staging.cjs`),
and `--check-transcript <path>` is the phase's check, whose printed commit is the one tagged; the release
commit does not re-cut the candidate, whose first e2e-smoke run is the rehearsal's own smoke; a re-cut
candidate re-enters the checks. The pipeline's stages, the scripts' other options and the publish workflow
are unchanged. The pins are `test/cli/staging-rehearsal.test.ts` and `test/cli/publish-staging.test.ts`.
Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-10, `task-229-create-github-release-once-npm-has-version-sweep`) — §3: stage 5, the GitHub
Release (`dl-130` step 1, Q1 (a)).** `dl-130` ratified a `publish.yml` job after `promote` that creates the
version's GitHub Release with its `CHANGELOG.md` section as notes, on the premise that after `promote` npm has
the version. Since the 2026-09-29 revision `promote` only stages it (`adr-011`), so the job waits until npm
serves the exact version, with a bounded poll (planning ruling R20, Q3) rather than a second environment
approval. §3 gains stage 5 accordingly. The poll's bound is 330 minutes inside a 345-minute job, not the 24 h
the ruling gave as an example: a GitHub-hosted job runs for at most 6 hours; the recovery for a later approval
is re-running the failed job, written in `publish.yml`'s header runbook. The pins are
`test/cli/publish-pipeline.test.ts`, `test/cli/changelog-section.test.ts` and `test/cli/wait-npm-version.test.ts`.
Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-11, `task-238-publish-mcp-registry-github-actions-bound-publish-job`) — §1a, §3 stage 6
and job timeouts, §4 annotated tag (`dl-130` step 2, `dl-057` (b) and (d), `bug-173`).** §1a said publishing
to the MCP Registry was not part of this pipeline and happened with the approver at publication time; the
approver's manual publish of v0.2.2 was refused with a 403; `bug-173`'s suspected cause (not verified) is that
the registry's OAuth app could not see the `wingfoil` organisation. The OIDC route holds either way: the registry
grants an OIDC token `io.github.<repository owner>/*` (`github_oidc.go` `buildPermissions`, registry v1.8.1). §3 gains stage 6, the `mcp-registry` job, which authenticates with the
workflow's own OIDC token, and §1a now points to it. §3 also states that every job is bounded in time
(`dl-057` (b) option 1). §4 kept "annotated" since `task-060`, but nothing checked it, and `dl-057` (d) left
open whether `actions/checkout` keeps the pushed tag object; the v0.2.2 gate log (job `109608425923`) shows
checkout fetching `+refs/tags/*:refs/tags/*` and checking out `refs/tags/v0.2.2`, so the check is meaningful
and the gate now refuses a lightweight tag (option 1, not option 2's relaxation). The pins are
`test/cli/publish-pipeline.test.ts` and `test/cli/check-release-tag.test.ts`. Edited in place: no supersede,
no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-14, `task-244-publish-release-test-results-coverage`) — §2 `test:report`, §3 stages 1
and 5: the tag's run keeps its test results and coverage, per `dl-136` (`ready`; Q1 (c), Q2 (a), Q3 (a),
Q4 (a)).** Stage 1 previously ran `prepublishOnly` as one step, which measures no coverage and leaves no
result behind. It now runs prepublishOnly's three commands as three steps, the test one as `npm run
test:report` (approver ruling D1 (a), 2026-10-14: one suite run rather than a second, coverage-only run),
writes the summary with `scripts/test-report.cjs`, and uploads the four reports; stage 5 attaches them to
the GitHub Release. `prepublishOnly` itself is unchanged and still the gate of a local `npm publish` and of
`ci.yml`. The summary and `coverage-summary.json` are then committed by `release-publishing`'s `publish`
phase at paths keyed by the release version (`docs/07_gates/rl-{release.release-line}/rel-{release.version}-…`).
No new dependency (`dl-010`): Jest's `--json` and its istanbul reporters. The pins are
`test/cli/publish-pipeline.test.ts` and `test/cli/test-report.test.ts`. The tag run itself is verified at
v0.3 release-publishing (approver ruling D5, 2026-10-12). Edited in place: no supersede, no state change, no
`version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-15,
`task-282-harden-the-release-gate-scripts-pack-input-candidate-check-strict-transcript-check-evidence-only-tag-pre-check`)
— §3: the rehearsal's place in CI, its own pack, its check, and the tag's evidence-only pre-check (`bug-310`,
`bug-311`, `bug-312`; `dl-099` §1, §4; `task-219` D2, D4 (c)).** §3 said the rehearsal is "not part of
`publish.yml` or CI", while `publish.yml`'s `stage` job runs the same script in CI on the tagged build: the
paragraph now says that the rehearsal of the candidate is a gate run once per candidate (`dl-099` §4 (a)) and
that `publish.yml`'s `stage` job stages the tagged build in CI. Without `--tarball` the script packs the
checkout: it now refuses a change under the pack inputs (`PACK_INPUTS` in `scripts/write-build-info.cjs`, the
one list `e2e-smoke.cjs --candidate` reads too) and removes `dist/` first, so no module of a deleted source is
staged. `--check-transcript` is strict: a line recording a failure, a `--version` line for another stamp, or
two distinct commits fail it. `release-publishing`'s `tag` gains the bound pre-check
`evidence-only-since-candidate` (`--check-evidence-only`): the candidate the transcript names must be an
ancestor of the tip, and every path `git diff --name-only <candidate>..<tip>` lists must be an evidence path
its binding declares; otherwise the candidate is re-cut. The pipeline's stages and the publish workflow are
unchanged. The pins are `test/cli/staging-rehearsal.test.ts`, `test/cli/publish-staging.test.ts` and
`test/cli/evidence-only-tag.test.ts`. Edited in place: no supersede, no state change, no `version:` bump
(`dl-047`), as in the revisions above.

**Revision (2026-10-16, `task-266`) — §3 stages 4, 5 and 6: an explicit npm dist-tag, `latest` only for the
highest published version (`dl-159` Decision 6, Actions A1.2, A1.4, A1.5).** Stage 4 staged the version with no `--tag`, so npm applied `latest`
implicitly, and npm's client refuses that for a version below the highest published one ("Cannot implicitly apply
the "latest" tag …", npm 11.19.0 `lib/commands/publish.js`): a `0.3.1` from `release/0.3` after `0.4.0` would have
failed at promote. Stage 4 now reads the published versions (`npm view wingfoil versions --json`) and stages with
an explicit `--tag` chosen by `scripts/npm-dist-tag.cjs`: `latest` when the version is above every published
release, otherwise `latest-X.Y` of its own line (published prereleases ignored; a version already published or a
prerelease refused). An explicit tag switches npm's own guard off, so the script is the only guard; promote checks
the tagged tree out into `tree/` to run it, without credentials, and still stages the gate's tarball. The staged
`--tag` is the dist-tag the version receives on `npm stage approve`: read in npm 11.19.0, the npm Node 24.21.0
(`PROMOTE_NODE_VERSION`) bundles — `stage/publish.js` extends `Publish`, `libnpmpublish` 11.2.0 writes the tag into
the staged document, `stage/approve.js` posts no body, and npm's own `npm-stage` command document calls the tag "an
immutable property of the staged package"; a staged, unapproved version is "not available for public access", so it
is absent from `npm view … versions` — the runbook (approver step 6) reads the tag with `npm stage view` before
approving, checks no other stage is pending, and reads `npm view wingfoil dist-tags` after. Stage 5: whether the
Release is marked latest now follows promote's dist-tag (`--latest=true` for `latest`, `false` otherwise), since gh
sends `make_latest` only when told and GitHub's default is `true`. Stage 6's job is unchanged, and its text now says why: the MCP Registry marks the
semver-highest version latest by itself (registry v1.8.1 `internal/service/registry_service.go`). Outside this
workflow, `pages.yml` deploys the site only for a tag whose version gets `latest` (or a manual run), after npm serves
it. The pins are `test/cli/npm-dist-tag.test.ts`, `test/cli/publish-pipeline.test.ts`,
`test/cli/publish-secrets.test.ts` and `test/cli/pages-workflow.test.ts`. §3 stages 4, 5 and 6 are edited in place to say so; no supersede, no state change, no `version:` bump
(`dl-047`), as in the revisions above.

**Revision (2026-10-16, `task-267-run-ci-on-pull-requests-into-release-and-amend-spec-015-s-tag-on-main-rule-for-maintenance-lines`) — §3 stage 4 and §4: a patch tag goes on the pushed `release/X.Y`, a minor tag
on the pushed `main`, per `dl-159` (`ready`) Decision 4 and Actions A1.1 and A1.3.** `dl-159` opens a
maintenance line `release/X.Y` beside `main` for the patches of a released minor. Stage 4 ended "Triggered on a
`vX.Y.Z` tag on `main`." and now names both lines. The §4 tag bullet previously read, in full:

> - The publish trigger is an annotated git tag `vX.Y.Z` created **on `main`** after the release branch
>   merges (`dl-024`; never on a `design/*` branch). **`main` must be pushed to `origin` before the tag
>   is pushed:** CI asserts that the tagged commit is an ancestor of `origin/main`, not of anyone's
>   local `main` (`dl-074`). Tag ↔ `package.json` `version` must match (CI asserts this before
>   promote). The gate also refuses a lightweight tag: `refs/tags/<tag>` must name a tag object
>   (`check-release-tag.cjs --annotated`, `dl-057` (d) option 1). See the *Revision (2026-09-28) — §4*
>   note below.

The publish gate's step "Tag commit is on main (dl-024)" (`git fetch --no-tags origin main`, then `git merge-base
--is-ancestor "$GITHUB_SHA" origin/main`) is replaced by `task-265`'s step "Tag commit is on main or on
release/X.Y of its own X.Y (dl-024, dl-159)", which runs `node scripts/check-release-tag.cjs --on-line
"$GITHUB_REF_NAME" "$GITHUB_SHA"`: it reads which of `main` and `release/X.Y` exist on `origin`, fetches only
those with `--no-tags`, and passes when the tagged commit is an ancestor of at least one of them (approver
ruling on `task-265` D4 (a): one rule for every `vX.Y.Z`, `vX.Y.0` included). `dl-074`'s pushed-ref
precondition thus extends to the maintenance line. Beside the gate, `ci.yml` now runs on pull requests into
`release/**` as well as into `main`, `governance.yml` on pushes and pull requests to either, and in both a
push to `main` or to a `release/X.Y` line has a concurrency group of its own commit, so no run there is
cancelled (`task-267`). The pins are `test/cli/check-release-tag.test.ts`, `test/cli/publish-pipeline.test.ts`,
`test/cli/ci-workflow.test.ts` and `test/cli/governance-workflow.test.ts`. Edited in place: no supersede, no
state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-10-28, `task-306`) — §3 stage 5, reused by stage 6: the poll waits for the tarball (`bug-433`).**
At the 0.3.1 publish, `npm view
wingfoil@0.3.1 version` answered the version about four minutes before the registry served its tarball, so the
GitHub Release, the MCP Registry listing and the Pages deploy were announced before `npm install` could fetch the
version. Stage 5 polled `npm view wingfoil@<version> version` until npm answered exactly that version; it now asks
`npm view wingfoil@<version> version dist.tarball --json` and is satisfied only when npm answers exactly that version
with a non-empty `dist.tarball` and a `HEAD` request to that URL answers HTTP 200 (each request bounded by
`TARBALL_TIMEOUT_MS`, a tarball answering anything else being "not live yet" until the deadline). Stage 6 ("stage
5's bounded poll") and `pages.yml`'s build inherit it. The command line, the exit codes, the jobs and the bound are
unchanged. The pins are `test/cli/wait-npm-version.test.ts`, `test/cli/wait-npm-version-failures.test.ts` and
`test/cli/wait-npm-version-tarball.test.ts`. Edited in place: no supersede, no state change, no `version:` bump
(`dl-047`), as in the revisions above.

**Revision (2026-10-31, `task-326`) — §3: `--check-transcript` judges every non-empty line (`bug-382`).** The check
read only the closing line and the lines it matched by content, so a line without the `[publish:staging] ` prefix
(`LOG_PREFIX`), such as a hand-added `--version` line, went unjudged. `checkTranscript` now refuses the first
non-empty line that does not start with the prefix, after the closing-line check and before the failure scan, with
the reason `line <n> does not start with "[publish:staging] ": "<line>"`; whitespace-only lines and CRLF line ends
still pass, and `--check-evidence-only` inherits the refusal. A passing run writes no unprefixed line, and the two
committed rehearsal transcripts hold none. The pins are `test/cli/staging-rehearsal.test.ts` and
`test/cli/evidence-only-tag.test.ts`. Edited in place: no supersede, no state change, no `version:` bump
(`dl-047`), as in the revisions above.

**Revision (2026-11-06, `task-349`) — §2 heavy gates: the full suite, the coverage runs and the production build run
under one machine-wide lock (`dl-170`, `ready`; Decisions 1–4, Q1 (a), Q2 (C)).** §2 said `build` was unchanged and
quoted `test:report` as a bare `jest --coverage …`. Each of them is a heavy gate in `dl-170`'s sense, and nothing bounded
how many worktrees of one machine ran them at the same time. `scripts/heavy-gate.cjs` now holds one lock per machine,
outside every worktree: a heavy gate waits while another holds it or, outside CI (`CI=true` skips the load wait, never the
lock), while the 1-minute load average is above the number of cores, says so once on stderr naming the holder's worktree and pid, and takes over a lock whose holder is no longer
running. `test` takes it when no argument names a suite (a targeted run does not), `test:coverage` and `test:report` run
through `scripts/run-tests.cjs` with `--coverage` and take it the same way, and `build` runs its `tsc` step under it; a
gate started inside a gate that holds the lock (the jest global setup, a nested build) runs without waiting on it. What
is built, tested and measured is unchanged, and so are `prepublishOnly`, `prepack` and the stage-1 steps of §3: only when
they start changes. The pins are `test/cli/run-tests.test.ts`, `test/cli/test-report.test.ts`,
`test/cli/build-info.test.ts` and `test/lint/dist-lock.test.ts`. Edited in place: no supersede, no state change, no
`version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-11-07, `task-357`) — §2 in-process latency suites: no REQ-PERF budget runs in the parallel pass
(`bug-221`).** §2 said the parallel run leaves out the suites that time spawned processes. Since `task-216` the list
in `test/latency-suites.cjs` also holds an in-process suite, and the in-process REQ-PERF-02 and REQ-PERF-04 budgets
still ran in the parallel pass, where the SARD's measurement condition, an otherwise idle machine, does not hold and
one of them was seen to fail with nothing changed. Every suite that times an operation against a REQ-PERF budget is
now a latency suite: it reads the load average around its measurement and refuses a loaded run, and it runs only in
the latency pass. What those suites assert besides the time runs in the parallel pass, so `test:coverage` and
`test:report` measure the same code as before; their scripts, `prepublishOnly` and the stage-1 steps of §3 are
unchanged. The pins are `test/core/latency-budget-placement.test.ts` and `test/cli/run-tests.test.ts`. Edited in
place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-11-21, `task-365-ship-wingfoil-verify-with-the-generic-authority-and-state-checks-spec-020`) — §1: the
governance check ships as a command, its script stays out.** `dl-222` (`ready`, option (a), Action 2) and `spec-020`
(`approved`) ship the generic authority and state rules of the governance check as the read-only command
`wingfoil verify`, inside `dist/`; `dl-103`'s Action 2 had said the script should not ship. The `files` bullet gains the
sentence that the command needs no `files` entry and that `scripts/` stays out because `scripts/check-governance.cjs`
is this repository's extension, not because the check is unshipped. `files`, the stages and every other rule are
unchanged. Edited in place: no supersede, no state change, no `version:` bump (`dl-047`), as in the revisions above.

**Revision (2026-12-18, `task-387-align-the-query-latency-suite-with-compact-search-matches-and-make-a-workflow-gate-run-the-latency-pass-under-the-heavy-gate-lock`) —
§2 heavy gates: the latency pass takes the machine-wide lock, and a wave's checks
run it (`bug-510`).** `test:latency` is now
`node scripts/heavy-gate.cjs latency -- jest -c jest.latency.config.js`, so it waits for a slot like the other heavy
gates and none of them starts beside it while the cap is one. `wave.wave-checks` asks for it through the check
`latency.passing`; CI, `prepublishOnly` and the publish workflow still do not. Edited in place: no supersede, no state
change, no `version:` bump (`dl-047`), as in the revisions above, by the approver's `memory amend` after `task-387`'s
design gate.

**Revision (2026-12-20, `task-419-regenerate-the-format-bytes-fixture-by-a-command-declare-the-local-node-version-and-triage-the-name-resolvability-report`) —
§2 `test`: the local Node version is declared in `.nvmrc` (`bug-596`).** The `test` bullet now says that `.nvmrc`
declares the Node version the stored coverage baselines are measured on, distinct from the `engines.node` floor and
from CI's Node, that a run with no suite filter on another version warns and goes on outside CI, and that
`npm run check:node` exits `1` on a mismatch. Edited in place: no supersede, no state change, no `version:` bump
(`dl-047`), as in the revisions above, by the approver's `memory amend` after `task-419`'s design gate.
