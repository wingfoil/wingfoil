/**
 * task-416 AC 5 (`bug-532`; design D5 (b), approved at 7e2ce3aa; `spec-017` §7.2 and §10, as amended) — `wingfoil workflow
 * end` refuses a plan with no `### Retrospective` entry, through the REAL compiled CLI.
 *
 * - red-first: a plan whose `### Retrospective` holds only the template's HTML comment; a plan whose heading was deleted
 *   while its type's template (at `HEAD`) has it; `--dry-run` in both: exit 1, `error: plan <id> has no ### Retrospective
 *   entry` and the hint, no commit, the plan still `active`;
 * - characterization (passes on first run): a line under the heading, `None` included, ends the workflow as before; a
 *   project whose plan template has no such heading (the `wingfoil init` shape) and whose plan has none ends as before.
 *
 * Expected red: the refused cases end the workflow, exit 0.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { runCliEntry } from './helpers/spawn-cli';

const MEMORY_YAML = `version: 1.0
types:
  plan:
    path: "docs/plans/{scope}/{id}.md"
    id_pattern: "{workflow}-{phase}-plan"
    template:
      frontmatter:
        required: [ title, workflow, phase ]
      file: "memory/templates/plan.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

const COMMENT = '<!-- Notes for the retrospective. One line per item; "None" is a valid entry. -->';
const WITH_RETRO = `---\nid: ""\ntype: plan\ntitle: ""\nstatus: draft\nworkflow: ""\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Steps\n\n## Execution Notes\n\n### Retrospective\n\n${COMMENT}\n`;
const WITHOUT_RETRO = '---\nid: ""\ntype: plan\ntitle: ""\nstatus: draft\nworkflow: ""\nphase: ""\nelement: ""\nparent: ""\n---\n\n## Steps\n';

const DNA_YAML = `version: 1.0
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: Alex
      email: alex@example.invalid
      roles: [ developer ]
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ developer ]
  roles:
    - name: developer
paths:
  sources: [ src/ ]
`;

const REPORT = 'name: report\nstartable: true\nphases:\n  - name: note\n    role: developer\n    produces: [ "README.md" ]\n';

const ID = 'report-1-plan';
const PLAN = `docs/plans/report/${ID}.md`;

function writeProject(root: string, template: string): void {
  writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/report.yaml\n');
  writeFixtureFile(root, '.wingfoil/workflows/custom/report.yaml', REPORT);
  writeFixtureFile(root, '.wingfoil/memory.yaml', MEMORY_YAML);
  writeFixtureFile(root, '.wingfoil/memory/templates/plan.md', template);
  writeFixtureFile(root, '.wingfoil/dna.yaml', DNA_YAML);
  writeFixtureFile(root, '.wingfoil/roles.yaml', 'version: 1.0\nassignments:\n  developer: []\nglobal: []\n');
  writeFixtureFile(root, 'README.md', '# Fixture\n');
  commitAll(root, 'fixture');
}

/** Start the run, write `body` after the plan's template text, submit it: the plan is `active`, committed. */
function startAndSubmit(root: string, body: string): void {
  expect(runCliEntry(root, ['workflow', 'start', 'report']).status).toBe(0);
  const path = join(root, PLAN);
  const text = readFileSync(path, 'utf-8');
  // The body goes into the plan's own section, before `## Execution Notes`, so the template's `### Retrospective` stays as written.
  const at = text.indexOf('\n## Execution Notes');
  writeFileSync(path, at < 0 ? `${text}\n${body}\n` : `${text.slice(0, at)}\n${body}\n${text.slice(at)}`);
  const run = runCliEntry(root, ['memory', 'submit', ID]);
  if (run.status !== 0) throw new Error(`memory submit exited ${run.status}: ${run.stderr}`);
}

const head = (root: string): string => git(root, ['rev-parse', 'HEAD']).trim();
const status = (root: string): string => /^status: (.*)$/m.exec(readFileSync(join(root, PLAN), 'utf-8'))?.[1] ?? '';

describe('task-416 AC 5 — workflow end refuses a plan with no ### Retrospective entry (bug-532)', () => {
  let repo: string;
  afterEach(() => removeTempDir(repo));

  describe('a project whose plan template has the heading', () => {
    beforeEach(() => {
      repo = makeTempGitRepo();
      writeProject(repo, WITH_RETRO);
    });

    it('the template comment alone: exit 1, the missing entry named, the hint, no commit, the plan still active', () => {
      startAndSubmit(repo, 'The plan of this run.');
      const before = head(repo);
      const run = runCliEntry(repo, ['workflow', 'end']);
      expect([run.status, run.stdout]).toEqual([1, '']);
      expect(run.stderr).toContain(`error: plan ${ID} has no ### Retrospective entry\n`);
      expect(run.stderr).toContain('hint: write a line under it ("None" counts), commit the plan, then run wingfoil workflow end again');
      expect(head(repo)).toBe(before);
      expect(status(repo)).toBe('active');
    });

    it('--dry-run refuses too: exit 1, nothing written', () => {
      startAndSubmit(repo, 'The plan of this run.');
      const before = head(repo);
      const run = runCliEntry(repo, ['workflow', 'end', '--dry-run']);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(`plan ${ID} has no ### Retrospective entry`);
      expect(head(repo)).toBe(before);
      expect(git(repo, ['status', '--porcelain']).trim()).toBe('');
    });

    it('a heading deleted from the plan while the template has it: refused', () => {
      expect(runCliEntry(repo, ['workflow', 'start', 'report']).status).toBe(0);
      writeFixtureFile(repo, PLAN, readFileSync(join(repo, PLAN), 'utf-8').split('## Execution Notes')[0] + 'The plan of this run.\n');
      expect(runCliEntry(repo, ['memory', 'submit', ID]).status).toBe(0);
      const run = runCliEntry(repo, ['workflow', 'end']);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(`plan ${ID} has no ### Retrospective entry`);
    });

    it.each([['a line of prose', '- design: a rework, no more.'], ['None', 'None']])('characterization — %s under the heading ends the workflow as before', (_label, line) => {
      startAndSubmit(repo, 'The plan of this run.\n\n(entry below)');
      const text = readFileSync(join(repo, PLAN), 'utf-8').replace('### Retrospective\n', `### Retrospective\n\n${line}\n`);
      writeFixtureFile(repo, PLAN, text);
      commitAll(repo, 'write the retrospective entry');
      const run = runCliEntry(repo, ['workflow', 'end']);
      expect([run.status, run.stderr]).toEqual([0, '']);
      expect(git(repo, ['log', '-1', '--format=%s']).trim()).toBe(`wf(plan): finalize ${ID} [active → done]`);
    });
  });

  describe('a project whose plan template has no such heading (the `wingfoil init` shape)', () => {
    beforeEach(() => {
      repo = makeTempGitRepo();
      writeProject(repo, WITHOUT_RETRO);
    });

    it('characterization — a plan with none ends as before: exit 0', () => {
      startAndSubmit(repo, 'The plan of this run.');
      const run = runCliEntry(repo, ['workflow', 'end']);
      expect([run.status, run.stderr]).toEqual([0, '']);
      expect(status(repo)).toBe('done');
    });
  });
});
