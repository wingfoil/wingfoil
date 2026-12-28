/**
 * task-400 AC 5 (`bug-605`; design ruling D2 (a) and D3 (a); `spec-008` §9, `spec-009` §2, `spec-004` §2.1) — one rule
 * for a top-level key `dna.yaml` does not declare: it is **kept as the document holds it and not used**. The loader's
 * warning says so (`<file>: unknown field(s) kept but not used: <paths>`, not "ignored"), `dna show` and the read-only
 * Resource `wingfoil://dna/{section}` read it back as written, and a write of it is refused.
 *
 * Red-first: the warning text, and the sentence "a key the schema does not declare reads back as written" in
 * `dna show --help` and in the Resource template's description. Characterization (pass on first run): the reads of
 * `custom.key` and the refusal of `dna set custom.key`.
 *
 * Through the compiled CLI and an in-process MCP client on a throwaway repository, as `dna-resource-details.test.ts`.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

import { runCliEntry } from '../cli/helpers/spawn-cli';
import { commitAll, git, makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';

import { connectReadOnlyClient } from './helpers/channel-enumeration';

const RULE = 'a key the schema does not declare reads back as written';
const squash = (text: string): string => text.replace(/\s+/g, ' ');

describe('task-400 AC 5 — an undeclared top-level key of dna.yaml follows one rule (bug-605, D2 (a), D3 (a))', () => {
  let root: string;
  let client: Client;

  beforeAll(async () => {
    root = makeTempGitRepo();
    const init = runCliEntry(root, ['init', '--template', 'Scrum']);
    expect({ status: init.status, stderr: init.status === 0 ? '' : init.stderr }).toEqual({ status: 0, stderr: '' });
    const path = join(root, '.wingfoil', 'dna.yaml');
    writeFileSync(path, `${readFileSync(path, 'utf-8')}custom:\n  key: v\n`);
    commitAll(root, 'an undeclared top-level key');
    ({ client } = await connectReadOnlyClient(root));
  });

  afterAll(() => removeTempDir(root));

  it('the load warns that the key is kept but not used, and never calls it ignored', () => {
    const run = runCliEntry(root, ['dna', 'show', 'custom.key']);
    expect(run.stderr).toContain('.wingfoil/dna.yaml: unknown field(s) kept but not used: custom');
    expect(run.stderr).not.toContain('ignored');
  });

  it('dna show --help states the rule', () => {
    const run = runCliEntry(root, ['dna', 'show', '--help']);
    expect(run.status).toBe(0);
    expect(squash(run.stdout)).toContain(RULE);
  });

  it('the description of the Resource template wingfoil://dna/{section} states the rule', async () => {
    const { resourceTemplates } = await client.listResourceTemplates();
    const template = resourceTemplates.find((entry) => entry.uriTemplate === 'wingfoil://dna/{section}');
    expect(template).toBeDefined();
    expect(squash(template?.description ?? '')).toContain(RULE);
  });

  it('characterization: dna show custom.key prints v', () => {
    const run = runCliEntry(root, ['dna', 'show', 'custom.key']);
    expect([run.status, run.stdout.trim()]).toEqual([0, 'v']);
  });

  it('characterization: wingfoil://dna/custom.key returns "v"', async () => {
    const result = await client.readResource({ uri: 'wingfoil://dna/custom.key' });
    const content = result.contents[0]!;
    expect('text' in content ? JSON.parse(content.text) : undefined).toBe('v');
  });

  it('characterization: dna set custom.key is refused and writes nothing', () => {
    const before = git(root, ['rev-parse', 'HEAD']).trim();
    const run = runCliEntry(root, ['dna', 'set', 'custom.key', '--value', 'w']);
    expect(run.status).toBe(1);
    expect(git(root, ['rev-parse', 'HEAD']).trim()).toBe(before);
  });
});
