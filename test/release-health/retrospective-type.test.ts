/**
 * task-406 (`dl-196` (a), `spec-021`, `bug-362`, `bug-419`) — the `retrospective` Memory type, `retro-{version}`,
 * the template carrying the disposition table, the `capture` / `approve` / `explore` text of `retrospective.yaml`
 * and the lookup `compare.cjs` makes. Written black-box from the acceptance criteria and `spec-021`.
 *
 * Classification (T1, `dl-014`):
 * - AC 1 red-first: the type, its machine, its template, `memory add --type retrospective --set version=…`.
 * - AC 2 red-first: `retro-v0.1`, `retro-v0.2`, `retro-v0.3` read as `type: retrospective` with a `version`.
 * - AC 3 documentation (characterization of the text): `capture` adds the type; `produces:` names the path.
 * - AC 4 red-first: the template carries the disposition table; `compare.cjs` resolves the retrospective through
 *   `types.retrospective.path` and reads its dispositions back.
 * - AC 5 documentation (characterization of the text): `explore` defines the no-previous-retrospective case.
 *
 * Everything reads this repository's configuration as it is in the working tree; determinism (REQ-SYS-07): fixed
 * fixture identity, title and expectations.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { load } from 'js-yaml';

import { CORE_MODULES } from '../../src/core';
import type { CoreFn } from '../../src/core/registry';
import { splitFrontmatter } from '../../src/storage';
import { commitAll, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';

const REPO_ROOT = join(__dirname, '..', '..');
const COMPARE_SCRIPT = join(REPO_ROOT, 'scripts', 'release-health', 'compare.cjs');
const MEMORY_YAML_PATH = '.wingfoil/memory.yaml';
const TEMPLATE_PATH = '.wingfoil/memory/templates/retrospective.md';
const RETRO_YAML_PATH = '.wingfoil/workflows/custom/retrospective.yaml';
const DLS = 'docs/04_memory/design/dls';

const DNA_YAML = `version: 1.1
modules:
  - name: core
    path: src/core
stacks:
  technologies:
    - name: TypeScript
      category: language
team:
  members:
    - name: WingFoil Test
      email: wf-test@example.invalid
      roles: [ approver ]
  roles:
    - name: approver
paths:
  sources: [ src/ ]
`;

type Doc = Record<string, unknown>;

function read(path: string): string {
  return readFileSync(join(REPO_ROOT, path), 'utf-8');
}

function yamlAt(path: string): Doc {
  return load(read(path)) as Doc;
}

function fm(text: string): Doc {
  return load(splitFrontmatter(text).frontmatter ?? '') as Doc;
}

function memoryOperation<T>(name: string): CoreFn<unknown, T> {
  const operation = CORE_MODULES.find((module) => module.name === 'memory')?.operations[name];
  if (!operation) throw new Error(`fixture bug: "${name}" operation not registered on the memory module`);
  return operation.fn as CoreFn<unknown, T>;
}

function retrospectiveType(): Doc {
  const types = (yamlAt(MEMORY_YAML_PATH)['types'] ?? {}) as Record<string, Doc>;
  return (types['retrospective'] ?? {}) as Doc;
}

/** The `capture` phase of retrospective.yaml, as parsed. */
function phase(name: string): Doc {
  const phases = (yamlAt(RETRO_YAML_PATH)['phases'] ?? []) as Doc[];
  const found = phases.find((p) => p['name'] === name);
  if (!found) throw new Error(`no phase ${name}`);
  return found;
}

function flat(text: unknown): string {
  return String(text).replace(/\s+/g, ' ');
}

describe('AC 1 — the `retrospective` type in memory.yaml', () => {
  it('declares retro-{version}, the decision-log machine and the required fields title and version', () => {
    const type = retrospectiveType();
    expect(type['id_pattern']).toBe('retro-{version}');
    const types = yamlAt(MEMORY_YAML_PATH)['types'] as Record<string, Doc>;
    expect(type['states']).toEqual(types['decision-log']?.['states']);
    const template = type['template'] as Doc;
    expect(template['file']).toBe('memory/templates/retrospective.md');
    expect(((template['frontmatter'] as Doc)['required'] as string[]).slice().sort()).toEqual(['title', 'version']);
    expect(type['amendable']).toBe(true);
  });

  it('resolves its path to the decision-log folder (spec-021 §1)', () => {
    expect(retrospectiveType()['path']).toBe(`${DLS}/{id}.md`);
  });

  it('names `reported_by` in its description, as the other types that scaffold it do (spec-021, Consequences)', () => {
    expect(String(retrospectiveType()['description'])).toContain('reported_by');
  });

  it('the template carries ## Release health and ## Consumer feedback, in the order of spec-021 §2, with no `release:` field', () => {
    const text = read(TEMPLATE_PATH);
    const headings = text.split('\n').filter((line) => /^## /.test(line));
    expect(headings).toEqual(['## Context', '## Release health', '## Consumer feedback', '## Decision', '## Rationale', '## Actions']);
    const front = fm(text);
    expect(front['type']).toBe('retrospective');
    expect(Object.keys(front)).toEqual(['id', 'type', 'title', 'status', 'version', 'contributor', 'credit', 'reported_by', 'tmpl_version']);
  });
});

describe('AC 1 — `memory add --type retrospective` allocates retro-<version>', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeTempGitRepo();
    writeFixtureFile(repo, MEMORY_YAML_PATH, read(MEMORY_YAML_PATH));
    writeFixtureFile(repo, TEMPLATE_PATH, read(TEMPLATE_PATH));
    writeFixtureFile(repo, '.wingfoil/dna.yaml', DNA_YAML);
    commitAll(repo, "seed: this repository's memory.yaml and retrospective scaffold");
  });

  afterEach(() => removeTempDir(repo));

  it('--set version=v9.9 gives retro-v9.9 at the type path, with type, version and the template sections', async () => {
    const added = await memoryOperation<{ id: string; path: string }>('memoryAdd')({
      root: repo,
      options: { type: 'retrospective', title: 'Retrospective v9.9', set: ['version=v9.9'] },
    });
    expect(added.ok ? null : added.error.message).toBeNull();
    if (!added.ok) return;
    expect(added.value.id).toBe('retro-v9.9');
    expect(added.value.path).toBe(`${DLS}/retro-v9.9.md`);
    const text = readFileSync(join(repo, added.value.path), 'utf-8');
    expect(fm(text)).toMatchObject({ id: 'retro-v9.9', type: 'retrospective', status: 'draft', version: 'v9.9' });
    expect(text).toContain('## Release health');
    expect(text).toContain('## Consumer feedback');
  });
});

describe('AC 2 — retro-v0.1, retro-v0.2, retro-v0.3 are read as the new type (spec-021 §6)', () => {
  it.each(['v0.1', 'v0.2', 'v0.3'])('retro-%s keeps its id and status ready, type retrospective, version %s', (version) => {
    const front = fm(read(`${DLS}/retro-${version}.md`));
    expect(front).toMatchObject({ id: `retro-${version}`, type: 'retrospective', status: 'ready', version });
  });
});

describe('AC 3 — `capture` adds the retrospective type and `produces:` names its path (characterization of the text)', () => {
  it('runs memory.add(type: retrospective, …) and no longer adds a decision-log', () => {
    const actions = (phase('capture')['actions'] as unknown[]).map(String);
    const add = actions.find((a) => a.startsWith('memory.add'));
    expect(add).toBeDefined();
    expect(add).toContain('type: retrospective');
    expect(add).toContain('version:');
    expect(add).not.toContain('decision-log');
  });

  it('produces the retro-{release.version} path the type resolves, typed', () => {
    const produces = phase('capture')['produces'] as Doc[];
    expect(produces).toEqual([{ type: 'retrospective', path: `${DLS}/{retrospective.id}.md` }]);
  });

  it('its post check lists title and version', () => {
    const post = ((phase('capture')['checks'] as Doc)['post'] as string[]).join(' ');
    expect(post).toMatch(/frontmatter\.required\(fields: \[title, version\]\)/);
  });
});

describe('AC 4 — the disposition table (spec-021 §3, §4)', () => {
  const body = (): string => splitFrontmatter(read(TEMPLATE_PATH)).body;

  function section(text: string, heading: string): string {
    const start = text.indexOf(`\n## ${heading}\n`);
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = text.slice(start + 1);
    const next = rest.indexOf('\n## ', 3);
    return next === -1 ? rest : rest.slice(0, next);
  }

  it('the template carries the disposition table header inside ## Release health', () => {
    expect(section(`\n${body()}`, 'Release health')).toContain('| Proposal | Outcome | Element |\n|---|---|---|');
  });

  it('the template carries the consumer feedback table header inside ## Consumer feedback', () => {
    expect(section(`\n${body()}`, 'Consumer feedback')).toContain('| Note | Outcome | Elements | Target release |');
  });

  it('`capture` declares the table format, or points at spec-021 / report-layout.md', () => {
    expect(flat(phase('capture')['description'])).toMatch(/disposition table|spec-021|report-layout\.md/);
  });
});

describe('AC 4 — compare.cjs resolves retro-<version> through the retrospective type path and reads its dispositions', () => {
  const FIXTURES = join(REPO_ROOT, 'test', 'release-health', 'fixtures', 'compare');
  const roots: string[] = [];
  afterAll(() => roots.forEach(removeTempDir));

  /** A previous-release report listing RH-v0.2-01..02 and a retro-v0.2 laid out as the template says. */
  function root(retroPath: string, memoryYamlText: string): string {
    const dir = makeTempGitRepo();
    roots.push(dir);
    const health = join(dir, 'docs', '08_health');
    mkdirSync(health, { recursive: true });
    mkdirSync(join(dir, '.wingfoil'), { recursive: true });
    writeFileSync(join(dir, '.wingfoil', 'memory.yaml'), memoryYamlText);
    writeFileSync(join(dir, '.wingfoil', 'dna.yaml'), 'version: 1\npaths:\n  health: [ docs/08_health/ ]\n');
    for (const name of ['metrics.yaml', 'release-health.schema.json']) copyFileSync(join(REPO_ROOT, 'docs', '08_health', name), join(health, name));
    for (const version of ['v0.1', 'v0.2', 'v0.3']) copyFileSync(join(FIXTURES, `release-health-${version}.json`), join(health, `release-health-${version}.json`));
    writeFileSync(join(health, 'release-health-v0.2.md'), [
      '# Release health — v0.2',
      '',
      '## Proposals',
      '',
      '### RH-v0.2-01 — Q05 Complexity',
      '',
      '- Finding: Q05 regressed (complex 30 → 36)',
      '- Evidence: the fixture.',
      '- Proposed element: decision-log',
      '- Proposed target release: v0.3',
      '',
      '## Previous proposals',
      '',
    ].join('\n'));
    const target = join(dir, retroPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, [
      '---',
      'id: retro-v0.2',
      'type: retrospective',
      'status: ready',
      'version: "v0.2"',
      '---',
      '',
      '## Release health',
      '',
      '| Proposal | Outcome | Element |',
      '|---|---|---|',
      '| RH-v0.2-01 | element | bug-123-the-complexity-budget |',
      '',
      '## Consumer feedback',
      '',
    ].join('\n'));
    return dir;
  }

  function settled(dir: string): string {
    const result = spawnSync(process.execPath, [COMPARE_SCRIPT, '--release', 'v0.3', '--root', dir], { cwd: dir, encoding: 'utf-8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const text = readFileSync(join(dir, 'docs', '08_health', 'release-health-v0.3.md'), 'utf-8');
    const start = text.indexOf('## Previous proposals');
    return text.slice(start);
  }

  it('a retrospective in a folder of its own, named by types.retrospective.path, is read back with its disposition', () => {
    const memory = read(MEMORY_YAML_PATH).replace(`path: "${DLS}/{id}.md"\n    id_pattern: "retro-{version}"`, 'path: "docs/04_memory/retrospectives/{id}.md"\n    id_pattern: "retro-{version}"');
    expect(memory).toContain('docs/04_memory/retrospectives/{id}.md');
    const dir = root('docs/04_memory/retrospectives/retro-v0.2.md', memory);
    const previous = settled(dir);
    expect(previous).toContain('RH-v0.2-01');
    expect(previous).not.toContain('no disposition recorded');
    expect(previous).toMatch(/\| RH-v0\.2-01 \|[^\n]*bug-123-the-complexity-budget/);
  });

  it('the committed layout (the decision-log folder) reads the retrospective back with its disposition', () => {
    const dir = root(`${DLS}/retro-v0.2.md`, read(MEMORY_YAML_PATH));
    const previous = settled(dir);
    expect(previous).not.toContain('no disposition recorded');
    expect(previous).toMatch(/\| RH-v0\.2-01 \|[^\n]*bug-123-the-complexity-budget/);
  });

  it('falls back on the decision-log path when the project declares no retrospective type (spec-021 §7)', () => {
    const doc = yamlAt(MEMORY_YAML_PATH);
    delete (doc['types'] as Doc)['retrospective'];
    const { dump } = require('js-yaml') as { dump: (value: unknown) => string };
    const dir = root(`${DLS}/retro-v0.2.md`, dump(doc));
    const previous = settled(dir);
    expect(previous).not.toContain('no disposition recorded');
  });
});

describe('AC 5 — `explore` defines the case with no previous retrospective (characterization of the text)', () => {
  it('reads every patch report in the tree when no retrospective document is `ready`, so a proposal is disposed of exactly once', () => {
    const text = flat(phase('explore')['description']);
    expect(text).toMatch(/no previous retrospective|no `?retrospective`? document/i);
    expect(text).toMatch(/every patch report in the tree/);
    expect(text).toMatch(/exactly once|once/);
  });

  it('looks up `retrospective` documents only, no second lookup of decision-logs (spec-021 §5)', () => {
    expect(flat(phase('explore')['description'])).not.toMatch(/decision-log/);
  });
});

describe('`approve` — the type changes in the action, the selection and capture together (spec-021 §5)', () => {
  it('sets the retrospective ready, and no action still names decision-log', () => {
    const actions = (phase('approve')['actions'] as unknown[]).map((a) => JSON.stringify(a));
    expect(actions.some((a) => a.includes('retrospective.set_state'))).toBe(true);
    expect(actions.some((a) => a.includes('decision-log'))).toBe(false);
  });
});
