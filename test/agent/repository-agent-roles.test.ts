/**
 * task-292 — this repository's `Claude` agent executes as `facilitator` (`retro-v0.3` Actions, P-02 quick fix;
 * `dl-202` item 3), so `agent execute` can launch the retrospective's agentic phases (`explore`,
 * `collect-feedback`, role `facilitator`).
 *
 * AC 2 (red-first): the repository's committed `dna.yaml` lists `facilitator` in `team.agents[name=Claude]
 * .executes_as`, and the agent selection `agent execute` runs (`selectAgent`, `spec-016` §3.2 step 4) picks
 * `Claude` for `facilitator`, with and without `--agent Claude`.
 *
 * The source is the COMMITTED `dna.yaml` (`git show HEAD:.wingfoil/dna.yaml`): `agent execute` reads HEAD's
 * configuration (command-baseline), so an uncommitted edit must not satisfy this test.
 *
 * Not pinned here: the CLI `agent execute --role facilitator … --dry-run` (needs a terminal and `claude` on
 * `PATH`, `bug-392`) — manual evidence for green/review. AC 3 (`check:role-directives`) is pinned by
 * `test/cli/check-role-directives.test.ts`.
 */
import { join } from 'node:path';

import { load as loadYaml } from 'js-yaml';

import { selectAgent } from '../../src/agent';
import { isHumanOnlyRole } from '../../src/dna';
import { DnaYaml } from '../../src/dna/schema';
import { git } from '../storage/helpers/git-fixture';

const REPO_ROOT = join(__dirname, '..', '..');

function committedDna(): DnaYaml {
  return DnaYaml.parse(loadYaml(git(REPO_ROOT, ['show', 'HEAD:.wingfoil/dna.yaml'])));
}

describe('task-292 AC 2 — the Claude agent executes as facilitator (committed dna.yaml)', () => {
  // task-341 (approver ruling D1 (a), 2026-11-16) appended `coordinator`; task-385 (dl-248 D6, approver ruling D7) appends
  // `tester`: the pin changes in task-385's red.
  it('AC 2 (T1): team.agents Claude executes_as is developer, reviewer, qa, architect, facilitator, coordinator, tester — and holds no approval authority', () => {
    const claude = (committedDna().team.agents ?? []).find((agent) => agent.name === 'Claude');

    expect(claude).toBeDefined();
    expect(claude!.executes_as).toEqual(['developer', 'reviewer', 'qa', 'architect', 'facilitator', 'coordinator', 'tester']);
    expect(claude!.approval_authority).toBe(false);
  });

  it('AC 2 (T2): without --agent, the selection for role facilitator picks Claude with the claude-code adapter', () => {
    const picked = selectAgent(committedDna(), 'facilitator', undefined);

    // The refusal (when there is one) is the received value, so a failure prints its message.
    expect(picked.ok ? picked.value : picked.error).toMatchObject({ name: 'Claude', adapter: 'claude-code' });
    expect(picked.ok).toBe(true);
  });

  it('AC 2 (T3): with --agent Claude, the selection for role facilitator is accepted', () => {
    const picked = selectAgent(committedDna(), 'facilitator', 'Claude');

    // The refusal (when there is one) is the received value, so a failure prints its message.
    expect(picked.ok ? picked.value : picked.error).toMatchObject({ name: 'Claude', adapter: 'claude-code' });
    expect(picked.ok).toBe(true);
  });
});

/**
 * task-340 AC 5 (red-first; `dl-202` item 1, `spec-002` § "Role binding" Human-only roles, approver rulings D1 (A)
 * and D3) — this repository's committed `dna.yaml` marks `approver`, `product-owner` and `tech-lead` human-only (the
 * roles a person executes), no other role, and raises its `version:` (the `dna update` verb writes, `dl-174`; the pin
 * is "≥" plus the history entry naming task-340, bug-314). `Claude`'s `executes_as` is unchanged (AC 2 (T1) above).
 */
describe('task-340 AC 5 — the committed dna.yaml declares the human-only roles', () => {
  it('approver, product-owner and tech-lead carry human_only: true; no other role declares it true', () => {
    const marked = committedDna()
      .team.roles.filter((role) => (role as { human_only?: unknown }).human_only === true)
      .map((role) => role.name)
      .sort();
    expect(marked).toEqual(['approver', 'product-owner', 'tech-lead']);
  });

  it('every role an agent executes stays agent-executable (none of Claude\'s roles is marked)', () => {
    const claude = (committedDna().team.agents ?? []).find((agent) => agent.name === 'Claude');
    const marked = new Set(committedDna().team.roles.filter((role) => (role as { human_only?: unknown }).human_only === true).map((role) => role.name));
    expect(claude!.executes_as.filter((role) => marked.has(role))).toEqual([]);
  });

  it('`version:` is 2.2 or later, and its history comment names task-340', () => {
    const raw = git(REPO_ROOT, ['show', 'HEAD:.wingfoil/dna.yaml']);
    const match = /^version: "?(\d+\.\d+)"?(.*)$/m.exec(raw);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(2.2);
    expect(match![2]).toContain('task-340');
  });
});

/** A `major.minor` version as one comparable number (`2.10` > `2.9`), as `test/directives/standing-approvals.test.ts`. */
function versionNumber(raw: string): number {
  const match = /^"?(\d+)\.(\d+)"?/.exec(raw);
  if (!match) throw new Error(`not a version: ${raw}`);
  return Number(match[1]) * 1000 + Number(match[2]);
}

/**
 * task-341 AC 1 (red-first; `dl-203` Q3 (a) and D2, `spec-002` § "Role binding" The coordinator role, approver ruling
 * D1 (a) of 2026-11-16) — this repository's committed `dna.yaml` declares `coordinator` as an ordinary role: one
 * `team.roles` entry with a description and no `human_only: true`, executed by the `Claude` agent (its `executes_as`
 * is pinned by task-292's T1 above), and raises its `version:` (two `dna` verb writes, `dl-174`; the pin is "≥" plus
 * the history comment naming task-341, bug-314).
 */
describe('task-341 AC 1 — the committed dna.yaml declares the coordinator role (dl-203 Q3 (a))', () => {
  it('team.roles holds exactly one coordinator entry, with a non-empty description and not human-only', () => {
    const dna = committedDna();
    const entries = dna.team.roles.filter((role) => role.name === 'coordinator');
    expect(entries).toHaveLength(1);
    expect(typeof entries[0]!.description).toBe('string');
    expect((entries[0]!.description ?? '').trim().length).toBeGreaterThan(0);
    expect((entries[0] as { human_only?: unknown }).human_only).not.toBe(true);
    expect(isHumanOnlyRole(dna, 'coordinator')).toBe(false);
  });

  it('without --agent, the selection for role coordinator picks Claude with the claude-code adapter', () => {
    const picked = selectAgent(committedDna(), 'coordinator', undefined);

    // The refusal (when there is one) is the received value, so a failure prints its message.
    expect(picked.ok ? picked.value : picked.error).toMatchObject({ name: 'Claude', adapter: 'claude-code' });
    expect(picked.ok).toBe(true);
  });

  it('with --agent Claude, the selection for role coordinator is accepted', () => {
    const picked = selectAgent(committedDna(), 'coordinator', 'Claude');

    // The refusal (when there is one) is the received value, so a failure prints its message.
    expect(picked.ok ? picked.value : picked.error).toMatchObject({ name: 'Claude', adapter: 'claude-code' });
    expect(picked.ok).toBe(true);
  });

  it('`version:` is 2.5 or later, and its history comment names task-341', () => {
    const raw = git(REPO_ROOT, ['show', 'HEAD:.wingfoil/dna.yaml']);
    const match = /^version: ("?\d+\.\d+"?)(.*)$/m.exec(raw);
    expect(match).not.toBeNull();
    expect(versionNumber(match![1] ?? '')).toBeGreaterThanOrEqual(2005);
    expect(match![2]).toContain('task-341');
  });
});

/**
 * task-385 AC 4 (red-first; `dl-248` D6, D10, approver rulings D7 and D10 at the design gate, 2026-12-03) — this
 * repository's committed `dna.yaml` declares `tester` as an ordinary role: one `team.roles` entry with a description and
 * no `human_only: true`, executed by the `Claude` agent (its `executes_as` is pinned by task-292's T1 above), and raises
 * its `version:` (two `dna` verb writes, `dl-174`); `roles.yaml` binds `tester` to `testing` and `determinism` (two
 * `directive assign` writes). Both pins are "≥" plus the history comment naming task-385 (`bug-314`): `dna.yaml`'s
 * comment is a cumulative list, `roles.yaml`'s newest clause comes before its first `(prev `. Committed files, as above
 * (`git show HEAD:`).
 */
describe('task-385 AC 4 — the committed dna.yaml declares the tester role, roles.yaml binds it (dl-248 D6)', () => {
  it('team.roles holds exactly one tester entry, with a non-empty description and not human-only', () => {
    const dna = committedDna();
    const entries = dna.team.roles.filter((role) => role.name === 'tester');
    expect(entries).toHaveLength(1);
    expect(typeof entries[0]!.description).toBe('string');
    expect((entries[0]!.description ?? '').trim().length).toBeGreaterThan(0);
    expect((entries[0] as { human_only?: unknown }).human_only).not.toBe(true);
    expect(isHumanOnlyRole(dna, 'tester')).toBe(false);
  });

  it('without --agent, the selection for role tester picks Claude with the claude-code adapter', () => {
    const picked = selectAgent(committedDna(), 'tester', undefined);

    // The refusal (when there is one) is the received value, so a failure prints its message.
    expect(picked.ok ? picked.value : picked.error).toMatchObject({ name: 'Claude', adapter: 'claude-code' });
    expect(picked.ok).toBe(true);
  });

  it('with --agent Claude, the selection for role tester is accepted', () => {
    const picked = selectAgent(committedDna(), 'tester', 'Claude');

    // The refusal (when there is one) is the received value, so a failure prints its message.
    expect(picked.ok ? picked.value : picked.error).toMatchObject({ name: 'Claude', adapter: 'claude-code' });
    expect(picked.ok).toBe(true);
  });

  it('dna.yaml `version:` is 2.8 or later, and its history comment names task-385', () => {
    const raw = git(REPO_ROOT, ['show', 'HEAD:.wingfoil/dna.yaml']);
    const match = /^version: ("?\d+\.\d+"?)(.*)$/m.exec(raw);
    expect(match).not.toBeNull();
    expect(versionNumber(match![1] ?? '')).toBeGreaterThanOrEqual(2008);
    expect(match![2]).toContain('task-385');
  });

  it('roles.yaml binds tester to testing and determinism, at 2.2 or later, its newest clause naming task-385', () => {
    const raw = git(REPO_ROOT, ['show', 'HEAD:.wingfoil/roles.yaml']);
    const roles = loadYaml(raw) as { assignments: Record<string, readonly string[]> };
    expect(roles.assignments['tester']).toEqual(['testing', 'determinism']);
    const match = /^version: ("?\d+\.\d+"?)(.*)$/m.exec(raw);
    expect(match).not.toBeNull();
    expect(versionNumber(match![1] ?? '')).toBeGreaterThanOrEqual(2002);
    const comment = match![2] ?? '';
    const cut = comment.indexOf('(prev ');
    expect(cut < 0 ? comment : comment.slice(0, cut)).toContain('task-385');
  });
});
