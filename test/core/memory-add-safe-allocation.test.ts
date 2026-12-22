/**
 * task-395 (`bug-215`, `bug-229`, `bug-277`, `dl-189`) — `memory add` allocates ids and file names safely, from the
 * approved rulings D1–D7 of the design gate and `spec-001` / `spec-008` as amended:
 *
 * - **AC 1** (red-first): the counter counts only numbers a `{n}` produced (values up to 9999999), through the registered
 *   `memory.memoryAdd` operation — after a `{date}` → `{n}` change the next id is `bug-001-…`.
 * - **AC 2** (red-first, D2 (a), D3 (a), D4 (a)): a value given with `--set` for a field the type declares in `references`
 *   must name a committed, not-`deprecated` element of the referenced type; otherwise exit 1, naming the known values,
 *   before anything is written.
 * - **AC 3** (red-first, D5 (a)): the `{slug}` token holds at most 40 characters, cut at a word boundary, the whole title
 *   kept in `title`; `workflow start` writes the id it checked.
 * - **AC 4** (red-first, D6 (a), D7 (a)): a title whose first word cannot fit is refused (exit 2); a name over 255 bytes
 *   for another reason is refused (exit 1); neither names an absolute path, and nothing is written.
 *
 * Exercises the REAL registered operations in throwaway git repositories. Characterization cases (they pass on the first
 * run) are marked as such. Determinism (REQ-SYS-07): fixed inputs, no wall-clock.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CORE_MODULES, enumerateOperations } from '../../src/core';
import { exitCodeForResult } from '../../src/core/exit-code';
import type { CoreFn } from '../../src/core/registry';
import type { CoreResult } from '../../src/core/types';
import { UsageError } from '../../src/core/usage-error';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const TEMPLATE = '---\nid: ""\ntype: element\ntitle: ""\nstatus: draft\n---\n\n<!-- body -->\n';
const REQUIRED = '        required: [id, type, title, status]';

function typeBlock(name: string, path: string, idPattern: string, extra = ''): string {
  return `  ${name}:
    path: "${path}"
    id_pattern: "${idPattern}"
    template:
      file: "memory/templates/element.md"
      frontmatter:
${REQUIRED}
${extra}`;
}

function memoryYaml(...blocks: string[]): string {
  return `version: 1\ntypes:\n${blocks.join('')}`;
}

const REFERENCES = '    references:\n      release-line: { type: release-line, field: version }\n';

const YAML = memoryYaml(
  typeBlock('bug', 'docs/memory/bugs/{id}.md', 'bug-{n}-{slug}'),
  typeBlock('note', 'docs/memory/notes/{id}.md', 'note-{n}'),
  typeBlock('plan', 'docs/memory/plans/{scope}/{id}.md', 'plan-{n}-{slug}'),
  typeBlock('release-line', 'docs/memory/planning/{id}.md', 'rl-{version}'),
  typeBlock('release', 'docs/memory/planning/rl-{release-line}/{id}.md', '{kind}-{version}', REFERENCES),
);

function seeded(yaml: string = YAML): string {
  const repo = makeTempGitRepo();
  writeFixtureFile(repo, '.wingfoil/memory.yaml', yaml);
  writeFixtureFile(repo, '.wingfoil/memory/templates/element.md', TEMPLATE);
  commitAll(repo, 'seed memory.yaml + template');
  return repo;
}

function line(version: string, status: string): string {
  return `---\nid: "rl-${version}"\ntype: release-line\ntitle: "${version}"\nstatus: ${status}\nversion: "${version}"\n---\n`;
}

function memoryAddFn(): CoreFn<unknown, { id: string; path: string }> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations.memoryAdd;
  if (!operation) throw new Error('fixture bug: "memoryAdd" operation not registered on the memory module');
  return operation.fn as CoreFn<unknown, { id: string; path: string }>;
}

function add(repo: string, type: string, title: string, set?: string[]) {
  return memoryAddFn()({ root: repo, options: { type, title, ...(set ? { set } : {}) } });
}

const repos: string[] = [];
function newRepo(yaml?: string): string {
  const repo = seeded(yaml);
  repos.push(repo);
  return repo;
}
afterEach(() => {
  while (repos.length > 0) removeTempDir(repos.pop() as string);
});

const head = (repo: string): string => git(repo, ['rev-parse', 'HEAD']).trim();

/** The message of a refusal, or a failure of the test when the add succeeded. */
function refusal(result: CoreResult<unknown>): { code: string; message: string } {
  if (result.ok) throw new Error(`expected a refusal, got ${JSON.stringify(result.value)}`);
  return result.error as { code: string; message: string };
}

/** A refusal that is thrown, not returned: the `UsageError` the CLI maps to exit 2 (spec-006 §1, spec-008 §1). */
async function usageRefusal(call: Promise<unknown>): Promise<UsageError> {
  const outcome = await call.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  if (!('error' in outcome)) throw new Error(`expected a thrown UsageError, got ${JSON.stringify(outcome.value)}`);
  expect(outcome.error).toBeInstanceOf(UsageError);
  return outcome.error as UsageError;
}

describe('AC 1 — the counter ignores a number no {n} produced (task-395, bug-215, D1 (a))', () => {
  it('after a {date} → {n} change the next id is bug-001-numbered-one', async () => {
    const repo = newRepo();
    writeFixtureFile(repo, 'docs/memory/bugs/bug-20261005-dated.md', 'x\n');
    commitAll(repo, 'a bug the old {date} pattern wrote');
    const result = await add(repo, 'bug', 'Numbered one');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.id).toBe('bug-001-numbered-one');
    expect(exitCodeForResult(result)).toBe(0);
  });

  it('a type sharing the folder and the literal prefix with a dated one: item-001-a-bug', async () => {
    const yaml = memoryYaml(
      typeBlock('item', 'docs/memory/shared/{id}.md', 'item-{n}-{slug}'),
      typeBlock('dated', 'docs/memory/shared/{id}.md', 'item-{date}-{slug}'),
    );
    const repo = newRepo(yaml);
    writeFixtureFile(repo, 'docs/memory/shared/item-20261005-other.md', 'x\n');
    commitAll(repo, 'an id of the other type');
    const result = await add(repo, 'item', 'A bug');
    expect(result.ok ? result.value.id : result.error).toBe('item-001-a-bug');
  });

  it('a date beside bug-004 gives bug-005', async () => {
    const repo = newRepo();
    writeFixtureFile(repo, 'docs/memory/bugs/bug-20261005-dated.md', 'x\n');
    writeFixtureFile(repo, 'docs/memory/bugs/bug-004-x.md', 'x\n');
    commitAll(repo, 'a dated bug and bug-004');
    const result = await add(repo, 'bug', 'Next');
    expect(result.ok ? result.value.id : result.error).toBe('bug-005-next');
  });

  it('with 9999999 taken the add is refused (exit 1) and writes nothing', async () => {
    const repo = newRepo();
    writeFixtureFile(repo, 'docs/memory/bugs/bug-9999999-last.md', 'x\n');
    commitAll(repo, 'the last number');
    const before = head(repo);
    const result = await add(repo, 'bug', 'One too many');
    expect(refusal(result).message).toContain('no number left for token {n}: the counter holds at most 9999999');
    expect(exitCodeForResult(result)).toBe(1);
    expect(head(repo)).toBe(before);
  });

  it('characterization: an existing element with a long id is still counted', async () => {
    const repo = newRepo();
    writeFixtureFile(repo, `docs/memory/bugs/bug-005-${'long-'.repeat(40)}x.md`, 'x\n');
    commitAll(repo, 'an old, long id');
    const result = await add(repo, 'bug', 'After the long one');
    expect(result.ok ? result.value.id : result.error).toBe('bug-006-after-the-long-one');
  });
});

describe('AC 2 — a declared reference field names a known element (task-395, bug-229, D2–D4)', () => {
  const addRelease = (repo: string, releaseLine: string) =>
    add(repo, 'release', 'A release', ['kind=patch', 'version=v0.9.9', `release-line=${releaseLine}`]);

  function withLine(version: string, status: string): string {
    const repo = newRepo();
    writeFixtureFile(repo, `docs/memory/planning/rl-${version}.md`, line(version, status));
    commitAll(repo, `release-line ${version}`);
    return repo;
  }

  it('v9 is refused (exit 1, VALIDATION), naming the known versions; no file, no commit', async () => {
    const repo = withLine('v1', 'active');
    const before = head(repo);
    const result = await addRelease(repo, 'v9');
    const error = refusal(result);
    expect(error.code).toBe('VALIDATION');
    expect(error.message).toContain('--set release-line: no committed release-line has version "v9" (known: v1)');
    expect(exitCodeForResult(result)).toBe(1);
    expect(existsSync(join(repo, 'docs/memory/planning/rl-v9'))).toBe(false);
    expect(head(repo)).toBe(before);
    expect(git(repo, ['status', '--porcelain']).trim()).toBe('');
  });

  it('rl-v1, the id and not the version, is refused too', async () => {
    const repo = withLine('v1', 'active');
    const result = await addRelease(repo, 'rl-v1');
    expect(refusal(result).message).toContain('no committed release-line has version "rl-v1" (known: v1)');
  });

  it('a release-line only in the working tree is not known', async () => {
    const repo = withLine('v1', 'active');
    writeFixtureFile(repo, 'docs/memory/planning/rl-v2.md', line('v2', 'active'));
    const result = await addRelease(repo, 'v2');
    expect(refusal(result).message).toContain('(known: v1)');
  });

  it('a deprecated release-line is not known: the others are listed, sorted and without repeats', async () => {
    const repo = withLine('v1', 'active');
    writeFixtureFile(repo, 'docs/memory/planning/rl-v3.md', line('v3', 'deprecated'));
    writeFixtureFile(repo, 'docs/memory/planning/rl-v0.md', line('v0', 'done'));
    commitAll(repo, 'a deprecated and a done release-line');
    const result = await addRelease(repo, 'v3');
    expect(refusal(result).message).toContain('(known: v0, v1)');
  });

  it('with no release-line committed at all: (known: none)', async () => {
    const repo = newRepo();
    const result = await addRelease(repo, 'v1');
    expect(refusal(result).message).toContain('(known: none)');
  });

  it('characterization: v1 is accepted and written under its release-line folder', async () => {
    const repo = withLine('v1', 'active');
    const result = await addRelease(repo, 'v1');
    expect(result.ok ? result.value.path : result.error).toBe('docs/memory/planning/rl-v1/patch-v0.9.9.md');
  });

  it('characterization: a done release-line is accepted (a patch may belong to it, D4 (a))', async () => {
    const repo = withLine('v1', 'done');
    const result = await addRelease(repo, 'v1');
    expect(result.ok).toBe(true);
  });

  it('characterization: a type with no `references` is not checked', async () => {
    const repo = newRepo();
    const result = await add(repo, 'plan', 'A plan', ['scope=anything']);
    expect(result.ok).toBe(true);
  });

  it('a `references` entry naming a type memory.yaml does not declare fails the load (exit 1)', async () => {
    const yaml = memoryYaml(
      typeBlock('release', 'docs/memory/releases/{id}.md', 'rel-{n}', '    references:\n      release-line: { type: ghost, field: version }\n'),
    );
    const repo = newRepo(yaml);
    const result = await add(repo, 'release', 'Whatever');
    expect(refusal(result).message).toContain("references entry 'release-line' names type 'ghost', which memory.yaml does not declare");
    expect(exitCodeForResult(result)).toBe(1);
  });
});

describe('AC 3 — the slug is bounded at 40 characters, at a word boundary (task-395, bug-277, dl-189, D5 (a))', () => {
  const FIFTY_WORDS = Array.from({ length: 50 }, () => 'word').join(' ');

  it('50 times "word" gives eight words, and the whole title is kept in `title`', async () => {
    const repo = newRepo();
    const result = await add(repo, 'bug', FIFTY_WORDS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.id).toBe('bug-001-word-word-word-word-word-word-word-word');
    expect(readFileSync(join(repo, result.value.path), 'utf-8')).toContain(`title: "${FIFTY_WORDS}"`);
  });

  it('a slug of exactly 40 characters is kept whole; one more character cuts at the last whole word', async () => {
    const repo = newRepo();
    const exact = await add(repo, 'bug', 'aaaa aaaa aaaa aaaa aaaa aaaa aaaa bbbbb');
    expect(exact.ok ? exact.value.id : exact.error).toBe('bug-001-aaaa-aaaa-aaaa-aaaa-aaaa-aaaa-aaaa-bbbbb');
    const over = await add(repo, 'bug', 'aaaa aaaa aaaa aaaa aaaa aaaa aaaa bbbbbb');
    expect(over.ok ? over.value.id : over.error).toBe('bug-002-aaaa-aaaa-aaaa-aaaa-aaaa-aaaa-aaaa');
  });

  it('the same title gives the same id in two repositories (REQ-SYS-07)', async () => {
    const first = await add(newRepo(), 'bug', FIFTY_WORDS);
    const second = await add(newRepo(), 'bug', FIFTY_WORDS);
    expect(first.ok && second.ok ? first.value.id : null).toBe(second.ok ? second.value.id : undefined);
  });

  it('characterization: a short title is unchanged', async () => {
    const result = await add(newRepo(), 'bug', 'Use Redis');
    expect(result.ok ? result.value.id : result.error).toBe('bug-001-use-redis');
  });
});

describe('AC 4 — a name that cannot fit is refused before any write, with no absolute path (task-395, bug-277, D6, D7)', () => {
  it('a first word of 41 letters: exit 2, the WingFoil message, nothing written', async () => {
    const repo = newRepo();
    const before = head(repo);
    // spec-006 §1: a returned CoreError always exits 1; exit 2 is a thrown UsageError (spec-008 §1).
    const thrown = await usageRefusal(add(repo, 'bug', `${'a'.repeat(41)} and more`));
    expect(thrown.message).toBe('invalid flag value: --title starts with a word of 41 characters once slugged; the {slug} token holds at most 40');
    expect(thrown.message).not.toContain(repo);
    expect(head(repo)).toBe(before);
    expect(git(repo, ['status', '--porcelain']).trim()).toBe('');
  });

  it('characterization: a first word of exactly 40 letters is accepted', async () => {
    const result = await add(newRepo(), 'bug', 'a'.repeat(40));
    expect(result.ok ? result.value.id : result.error).toBe(`bug-001-${'a'.repeat(40)}`);
  });

  it('characterization: the same title on a pattern without {slug} is accepted', async () => {
    const result = await add(newRepo(), 'note', 'a'.repeat(300));
    expect(result.ok ? result.value.id : result.error).toBe('note-001');
  });

  it('D7: a --set value that makes a folder name over 255 bytes is refused (exit 1) with no absolute path', async () => {
    const repo = newRepo();
    const before = head(repo);
    const result = await add(repo, 'plan', 'A plan', [`scope=${'v'.repeat(300)}`]);
    const error = refusal(result);
    expect(error.message).toContain('over the limit of 255');
    expect(error.message).not.toContain(repo);
    expect(exitCodeForResult(result)).toBe(1);
    expect(head(repo)).toBe(before);
  });
});

describe('workflow start writes the id it checked (task-395 AC 3, AC 4, D5, D6)', () => {
  const TIDY = 'name: tidy\nstartable: true\nphases:\n  - name: check\n    role: developer\n    produces: [ "README.md" ]\n';
  const DNA = 'version: 1.0\nmodules:\n  - name: core\n    path: src/core\nstacks:\n  technologies:\n    - name: TypeScript\n      category: language\nteam:\n  members:\n    - name: WingFoil Test\n      email: wf-test@example.invalid\n      roles: [ developer ]\n  roles:\n    - name: developer\npaths:\n  sources: [ src/ ]\n';
  const PLAN_TEMPLATE = '---\nid: ""\ntype: plan\ntitle: ""\nstatus: draft\nworkflow: ""\nphase: ""\nelement: ""\n---\n\n## Steps\n';
  const PLAN_YAML = `version: 1.0
types:
  plan:
    path: "docs/plans/{id}.md"
    id_pattern: "plan-{n}-{slug}"
    template:
      frontmatter:
        required: [ title, workflow, phase ]
      file: "memory/templates/plan.md"
    states:
      sequence: [ draft, active, done ]
      waiting: [ active ]
`;

  function project(): string {
    const root = makeTempGitRepo();
    repos.push(root);
    writeFixtureFile(root, '.wingfoil/workflows.yaml', 'version: 1.0\ninclude:\n  - workflows/custom/tidy.yaml\n');
    writeFixtureFile(root, '.wingfoil/workflows/custom/tidy.yaml', TIDY);
    writeFixtureFile(root, '.wingfoil/memory.yaml', PLAN_YAML);
    writeFixtureFile(root, '.wingfoil/memory/templates/plan.md', PLAN_TEMPLATE);
    // The member is whoever git will commit as here (an agent's session overrides the repository's identity).
    const email = process.env['GIT_AUTHOR_EMAIL'] ?? process.env['GIT_COMMITTER_EMAIL'] ?? 'wf-test@example.invalid';
    writeFixtureFile(root, '.wingfoil/dna.yaml', DNA.replace('wf-test@example.invalid', email));
    writeFixtureFile(root, 'README.md', '# Fixture\n');
    commitAll(root, 'fixture');
    return root;
  }

  function start(root: string, title: string): Promise<CoreResult<{ instance: { id: string } }>> {
    const found = enumerateOperations(CORE_MODULES).find((entry) => entry.module.name === 'workflow' && entry.operation.name === 'workflowStart');
    if (found === undefined) throw new Error('workflowStart is not registered');
    return Promise.resolve(found.operation.fn({ root, positional: 'tidy', options: { title } })) as Promise<CoreResult<{ instance: { id: string } }>>;
  }

  it('a long --title gives the bounded id, written at the path that id names', async () => {
    const root = project();
    const result = await start(root, Array.from({ length: 50 }, () => 'word').join(' '));
    expect(result.ok ? result.value.instance.id : result.error).toBe('plan-001-word-word-word-word-word-word-word-word');
    expect(git(root, ['ls-files', 'docs/plans']).trim()).toBe('docs/plans/plan-001-word-word-word-word-word-word-word-word.md');
  });

  it('a first word of 41 letters is refused as memory add refuses it (exit 2), nothing written', async () => {
    const root = project();
    const before = head(root);
    const thrown = await usageRefusal(start(root, 'a'.repeat(41)));
    expect(thrown.message).toContain('--title starts with a word of 41 characters once slugged; the {slug} token holds at most 40');
    expect(head(root)).toBe(before);
  });
});
