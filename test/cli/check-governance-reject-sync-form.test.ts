/**
 * task-385 AC 10 (characterization; `dl-248` D12, `dl-061` A.1, B.1; approver rulings at the design gate, 2026-12-03) —
 * the governance check accepts D12's sync form: after the approver's `wf(task): reject … [in-review → in-progress]` of a
 * task whose `bug:` list names a bug, `tester`'s first action in `red` writes `wf(bug): sync <bug> [in-review →
 * in-progress]` whose body cites the full sha of that reject (`Follows the reject <sha> of <task-id>; red's first action
 * (dl-061 A.1, B.1).`), with no `Approver:` line and the agent's trailer pair as its final paragraph. No check reports a
 * finding on that sync. The positive case in the same `it`: the same sync without the sha gives the one `verb-edge`
 * state finding of `dl-061` B.1.
 *
 * Characterization: the design measured both outcomes against the check as it is today (findings `[]` for the D12 form,
 * that one finding without the sha), so this suite passes before green; it guards D12's form against a later change of
 * the check. Fixture style of `test/cli/check-governance-co-author-identity.test.ts`: a throwaway repository, an
 * identity per commit, and no `scripts/check-governance.cjs` in it (so every commit is gated). Deterministic: fixed
 * text, fixed identities; the sha is read back from the fixture.
 */
import { execFileSync } from 'node:child_process';

import { checkGovernance } from '../../scripts/check-governance.cjs';
import type { GovernanceReport } from '../../scripts/check-governance.cjs';
import { git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const APPROVER = { name: 'Ada Approver', email: 'approver@example.invalid' };
const DEVELOPER = { name: 'Dev Eloper', email: 'developer@example.invalid' };
const TASK = 'task-1-alpha';
const BUG = 'bug-1-one';
const TASK_PATH = `docs/memory/task/${TASK}.md`;
const BUG_PATH = `docs/memory/bug/${BUG}.md`;

/** The task and bug machines of this repository's `memory.yaml`, reduced to their sequences and gates. */
const MEMORY_YAML = `version: 1
types:
  task:
    path: "docs/memory/task/{id}.md"
    amendable: true
    states:
      sequence: [draft, pending, backlog, in-progress, in-review, approved, done]
      gates:
        pending: { reject: draft }
        in-review: { reject: in-progress }
      waiting: [backlog, approved]
  bug:
    path: "docs/memory/bug/{id}.md"
    amendable: true
    states:
      sequence: [draft, open, triaged, planned, in-progress, in-review, resolved, closed]
      gates:
        open: { reject: closed }
        triaged: { reject: closed }
        planned: { reject: closed }
        in-review: { reject: in-progress }
        resolved: { reject: in-progress }
      waiting: [triaged, planned]
      returns: { in-progress: planned }
`;

const DNA = `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: ${APPROVER.name}
      email: ${APPROVER.email}
      roles: [ approver, developer ]
    - name: ${DEVELOPER.name}
      email: ${DEVELOPER.email}
      roles: [ developer ]
  agents:
    - name: Claude
      email: noreply@anthropic.com
      executes_as: [ developer ]
  roles:
    - name: approver
    - name: developer
paths:
  sources: [ src/ ]
`;

const APPROVER_LINE = `Approver: ${APPROVER.name} <${APPROVER.email}> (approver)`;
/** The agent's trailer pair (`git-conventions` §7), the sync's final paragraph. */
const AGENT_TRAILERS = 'Co-Authored-By: Claude <noreply@anthropic.com>\nAI-Model: claude-opus-5-5';
const B1_MESSAGE =
  "in-review → in-progress is a reject edge of the 'bug' machine: the body must cite the approver's reject commit by sha (dl-061 B.1)";

type Who = { readonly name: string; readonly email: string };

const fixtures: string[] = [];
afterAll(() => fixtures.forEach(removeTempDir));

const identityEnv = (author: Who): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_AUTHOR_NAME: author.name,
  GIT_AUTHOR_EMAIL: author.email,
  GIT_COMMITTER_NAME: author.name,
  GIT_COMMITTER_EMAIL: author.email,
});

const taskDoc = (status: string): string =>
  ['---', `id: "${TASK}"`, 'type: task', `title: "Task ${TASK}"`, `status: ${status}`, `bug: [${BUG}]`, '---', '', 'Body.', ''].join('\n');
const bugDoc = (status: string): string => ['---', `id: "${BUG}"`, 'type: bug', `title: "Bug ${BUG}"`, `status: ${status}`, '---', '', 'Body.', ''].join('\n');

/** A throwaway repository holding the configuration, the seed, the approver's reject, and a sync whose body is `syncBody(rejectSha)`. */
function rejectThenSync(syncBody: (rejectSha: string) => string): { root: string; reject: string; sync: string } {
  const root = makeTempGitRepo();
  fixtures.push(root);
  const commit = (message: string, files: Readonly<Record<string, string>>, author: Who): string => {
    for (const [path, content] of Object.entries(files)) writeFixtureFile(root, path, content);
    git(root, ['add', '-A']);
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '--cleanup=whitespace', '-m', message], { cwd: root, encoding: 'utf-8', env: identityEnv(author) });
    return git(root, ['rev-parse', 'HEAD']).trim();
  };
  commit('chore: configure wingfoil', { '.wingfoil/memory.yaml': MEMORY_YAML, '.wingfoil/dna.yaml': DNA }, DEVELOPER);
  commit('docs: seed', { [TASK_PATH]: taskDoc('in-review'), [BUG_PATH]: bugDoc('in-review') }, DEVELOPER);
  const reject = commit(
    `wf(task): reject ${TASK} [in-review → in-progress]\n\n${APPROVER_LINE}\nReason: The tests miss the edge case; fix it before resubmitting.`,
    { [TASK_PATH]: taskDoc('in-progress') },
    APPROVER,
  );
  const sync = commit(`wf(bug): sync ${BUG} [in-review → in-progress]\n\n${syncBody(reject)}\n\n${AGENT_TRAILERS}`, { [BUG_PATH]: bugDoc('in-progress') }, DEVELOPER);
  return { root, reject, sync };
}

function findingsOn(report: GovernanceReport, sha: string): { check: string | undefined; rule: string; message: string }[] {
  return report.findings
    .filter((finding) => finding.sha === sha)
    .map((finding) => ({ check: finding.check as string | undefined, rule: finding.rule, message: finding.message }));
}

describe("task-385 AC 10 — the governance check accepts D12's sync form (dl-248 D12, dl-061 A.1, B.1; characterization)", () => {
  it("the sync citing the reject's full sha gives no finding; the same sync without the sha gives the one verb-edge finding of dl-061 B.1", () => {
    const d12 = rejectThenSync((sha) => `Follows the reject ${sha} of ${TASK}; red's first action (dl-061 A.1, B.1).`);
    expect(d12.reject).toMatch(/^[0-9a-f]{40}$/);
    expect(git(d12.root, ['log', '-1', '--format=%B', d12.sync])).toContain(`Follows the reject ${d12.reject} of ${TASK}`);
    expect(findingsOn(checkGovernance(d12.root), d12.sync)).toEqual([]);

    const bare = rejectThenSync(() => `Follows the reject of ${TASK}; red's first action (dl-061 A.1, B.1).`);
    expect(findingsOn(checkGovernance(bare.root), bare.sync)).toEqual([{ check: 'verb-edge', rule: 'state', message: B1_MESSAGE }]);
  });
});
