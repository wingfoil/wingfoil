/**
 * task-410 — what `workflow next` and `workflow show` offer (`spec-017` §6.1), on the compiled `dist/cli.js`:
 *  - AC 4 (`bug-582`): a `memory.add` action declaring an empty `tags` is offered with no `--tags` operand;
 *  - AC 5 (`bug-583`): a value holding a tab or a newline, at the start, inside and at the end, is printed quoted and a
 *    real shell reads it back byte for byte (characterization: passes on its first run);
 *  - AC 6 (`bug-584`): a `run` binding's first element is printed quoted when it holds `=` or is a word a shell reserves,
 *    so that a real shell runs the program the binding names.
 *
 * A newline splits a printed action over several lines, so a command is read from after `[run: ` up to the `]` that ends
 * the action, over as many lines as it takes. Programs named `A=1`, `if`, … are small executables put first on `PATH`.
 * Children run without the agent markers (`test/agent-markers.cjs`). Deterministic: fixed fixture, fixed identity.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withoutAgentMarkers } from '../agent-markers.cjs';
import { commitAll, git, makeTempGitRepo, removeTempDir, writeFixtureFile } from '../storage/helpers/git-fixture';
import { CLI_ENTRY, spawnCapture, type SpawnedRun } from './helpers/spawn-cli';

const TIMEOUT_MS = 120_000;

const TAB_NEWLINE_VALUES = ['a\tb', '\tb', 'a\t', 'a\nb', '\nb', 'a\n'];

/** The 16 words of POSIX's reserved list a binding can name, bash's four extras, and an assignment. */
const FIRST_WORDS = ['A=1', 'if', 'case', 'do', 'done', 'elif', 'else', 'esac', 'fi', 'for', 'in', 'then', 'until', 'while', 'function', 'select', 'time', 'coproc'];

const yamlList = (tokens: readonly string[]): string => tokens.map((token) => `      - ${JSON.stringify(token)}\n`).join('');

const workflow = (name: string, tokens: readonly string[]): string => `name: ${name}\nstartable: true\nphases:\n  - name: step\n    actions:\n${yamlList(tokens)}`;

const SAY = TAB_NEWLINE_VALUES.map((value) => `ops.say(word: "${value}")`);
const FIRST = FIRST_WORDS.map((_word, index) => `ops.first${index}(word: "x")`);
const AFTER = ['ops.after(word: "x")'];
const INTERPOLATED = ['ops.viaprog(prog: "if")'];
const TAGS_EMPTY = [
  'memory.add(type: bug, title: "t1", tags: [])',
  'memory.add(type: bug, title: "t2", tags: [ ])',
  'memory.add(type: bug, title: "t3", tags: [""])',
  'memory.add(type: bug, title: "t4", tags: "")',
];
const TAGS_FILLED = ['memory.add(type: bug, title: "t5", tags: [a, b])', 'memory.add(type: bug, title: "", tags: [a])'];

const bindingsYaml = (): string => {
  const first = FIRST_WORDS.map((word, index) => `  ops.first${index}: { run: [${JSON.stringify(word)}, "{word}"] }\n`).join('');
  return `version: 1.0\nactions:\n  ops.say: { run: [emit, "{word}"] }\n${first}  ops.after: { run: [emit, "A=1", "if", "{word}"] }\n  ops.viaprog: { run: ["{prog}", x] }\n`;
};

const WORKFLOWS: Record<string, readonly string[]> = {
  tabs: SAY,
  firsts: [...FIRST, ...AFTER, ...INTERPOLATED],
  emptytags: TAGS_EMPTY,
  filledtags: TAGS_FILLED,
};

const childEnv = (path: string = process.env['PATH'] ?? ''): NodeJS.ProcessEnv => ({ ...withoutAgentMarkers(process.env), PATH: path }) as NodeJS.ProcessEnv;

function must(cwd: string, args: readonly string[]): SpawnedRun {
  const run = spawnCapture('node', [CLI_ENTRY, ...args], { cwd, env: childEnv() });
  if (run.status !== 0) throw new Error(`wingfoil ${args.join(' ')} exited ${run.status}: ${run.stderr}`);
  return run;
}

function patch(repo: string, path: string, from: string, to: string): void {
  const text = readFileSync(join(repo, path), 'utf-8');
  if (!text.includes(from)) throw new Error(`${path} does not hold: ${from}`);
  writeFixtureFile(repo, path, text.replace(from, to));
}

function buildProject(): string {
  const repo = makeTempGitRepo();
  git(repo, ['config', 'user.name', 'Demo Dev']);
  git(repo, ['config', 'user.email', 'demo@example.invalid']);
  must(repo, ['init', '--template', 'Scrum', '--no-interactive']);
  patch(repo, '.wingfoil/dna.yaml', '  members: []\n', '  members:\n    - name: Demo Dev\n      email: demo@example.invalid\n      roles: [ approver, developer ]\n');
  const names = Object.keys(WORKFLOWS);
  writeFixtureFile(repo, '.wingfoil/workflows.yaml', `version: 1\nformat: 1\n\ninclude:\n${names.map((name) => `  - workflows/custom/${name}.yaml\n`).join('')}`);
  for (const name of names) writeFixtureFile(repo, `.wingfoil/workflows/custom/${name}.yaml`, workflow(name, WORKFLOWS[name]!));
  writeFixtureFile(repo, '.wingfoil/workflows/bindings.yaml', bindingsYaml());
  commitAll(repo, 'the fixture workflows');
  return repo;
}

/** The printed commands of the `run` bindings, in order, each read up to the `]` that closes its action. */
function runCommands(stdout: string): string[] {
  return stdout
    .split(/^ {4}- /m)
    .filter((chunk) => chunk.startsWith('ops.'))
    .flatMap((chunk) => /\[run: ([\s\S]*?)\](?:\n|$)/.exec(chunk)?.[1] ?? []);
}

/** The printed commands of the `memory.add` actions, in order. */
function addCommands(stdout: string): string[] {
  return stdout
    .split(/^ {4}- /m)
    .filter((chunk) => chunk.startsWith('memory.add'))
    .flatMap((chunk) => /\[wingfoil: ([\s\S]*?)\](?:\n|$)/.exec(chunk)?.[1] ?? []);
}

const PROLOGUE = `emit() { printf '%d\\0' "$#"; for a in "$@"; do printf '%s\\0' "$a"; done; }\n`;

function emitted(stdout: string): string[][] {
  const fields = stdout.split('\0').slice(0, -1);
  const calls: string[][] = [];
  for (let at = 0; at < fields.length; ) {
    const count = Number(fields[at]);
    calls.push(fields.slice(at + 1, at + 1 + count));
    at += 1 + count;
  }
  return calls;
}

describe('task-410 — what workflow next offers (spec-017 §6.1)', () => {
  let repo: string;
  let bin: string;

  beforeAll(() => {
    repo = buildProject();
    for (const name of Object.keys(WORKFLOWS)) must(repo, ['workflow', 'start', name]);
    bin = mkdtempSync(join(tmpdir(), 'wf-410-bin-'));
    for (const word of FIRST_WORDS) {
      writeFileSync(join(bin, word), '#!/bin/sh\nprintf "ran %s %s\\n" "${0##*/}" "$1"\n');
      chmodSync(join(bin, word), 0o755);
    }
    writeFileSync(join(bin, 'x'), '#!/bin/sh\nprintf "ran x\\n"\n');
    chmodSync(join(bin, 'x'), 0o755);
  }, TIMEOUT_MS);
  afterAll(() => {
    removeTempDir(repo);
    rmSync(bin, { recursive: true, force: true });
  });

  const next = (name: string, ...more: string[]): SpawnedRun => must(repo, ['workflow', 'next', name, ...more]);

  describe('AC 5 (characterization) — a tab or a newline is quoted and arrives byte for byte', () => {
    it('each value is printed in quotes and a real bash receives it whole', () => {
      const commands = runCommands(next('tabs').stdout);
      expect(commands).toHaveLength(TAB_NEWLINE_VALUES.length);
      commands.forEach((command) => expect(command).toMatch(/^emit '[\s\S]*'$/));
      const run = spawnCapture('bash', ['-c', `${PROLOGUE}${commands.join('\n')}\n`], { cwd: repo, env: childEnv() });
      expect([run.status, run.stderr]).toEqual([0, '']);
      expect(emitted(run.stdout)).toEqual(TAB_NEWLINE_VALUES.map((value) => [value]));
    });

    it('the JSON argv holds each value as declared', () => {
      const payload = JSON.parse(next('tabs', '--format', 'json').stdout) as { next: { actions: { binding: { argv: string[] } }[] } };
      expect(payload.next.actions.map((action) => action.binding.argv)).toEqual(TAB_NEWLINE_VALUES.map((value) => ['emit', value]));
    });
  });

  describe('AC 6 (red-first) — a run binding names the command, not an assignment or a keyword', () => {
    it('the first word is quoted when it holds = or is a reserved word', () => {
      const commands = runCommands(next('firsts').stdout);
      expect(commands.slice(0, FIRST_WORDS.length)).toEqual(FIRST_WORDS.map((word) => `'${word}' x`));
    });

    it("A=1 and if after the first position stay bare", () => {
      expect(runCommands(next('firsts').stdout)[FIRST_WORDS.length]).toBe('emit A=1 if x');
    });

    it('a first word filled by interpolation is judged after interpolation', () => {
      expect(runCommands(next('firsts').stdout)[FIRST_WORDS.length + 1]).toBe("'if' x");
    });

    it.each(['bash', 'sh'])('%s runs the program each binding names', (shell) => {
      const commands = runCommands(next('firsts').stdout);
      const own = commands.slice(0, FIRST_WORDS.length);
      FIRST_WORDS.forEach((word, index) => {
        const run = spawnCapture(shell, ['-c', own[index]!], { cwd: repo, env: childEnv(`${bin}:${process.env['PATH'] ?? ''}`) });
        expect([word, run.status, run.stderr, run.stdout]).toEqual([word, 0, '', `ran ${word} x\n`]);
      });
      const viaProg = spawnCapture(shell, ['-c', commands[FIRST_WORDS.length + 1]!], { cwd: repo, env: childEnv(`${bin}:${process.env['PATH'] ?? ''}`) });
      expect([viaProg.status, viaProg.stderr, viaProg.stdout]).toEqual([0, '', 'ran if x\n']);
    });

    it('the JSON argv holds the words unquoted', () => {
      const payload = JSON.parse(next('firsts', '--format', 'json').stdout) as { next: { actions: { binding: { argv: string[] } }[] } };
      const argvs = payload.next.actions.map((action) => action.binding.argv);
      expect(argvs.slice(0, FIRST_WORDS.length)).toEqual(FIRST_WORDS.map((word) => [word, 'x']));
      expect(argvs[FIRST_WORDS.length + 1]).toEqual(['if', 'x']);
    });
  });

  describe('AC 4 — an empty tags adds no --tags operand', () => {
    it.each([['t1'], ['t2'], ['t3'], ['t4']])('workflow next, console: %s is offered without --tags', (title) => {
      const command = addCommands(next('emptytags').stdout).find((entry) => entry.includes(`${title}`));
      expect(command).toBeDefined();
      expect(command).toContain('--type bug');
      expect(command).not.toContain('--tags');
      expect(command).not.toContain('<tags>');
    });

    it('workflow next, JSON argv: no --tags and no placeholder', () => {
      const payload = JSON.parse(next('emptytags', '--format', 'json').stdout) as { next: { actions: { binding: { argv: string[] } }[] } };
      const argvs = payload.next.actions.map((action) => action.binding.argv);
      expect(argvs).toHaveLength(TAGS_EMPTY.length);
      for (const argv of argvs) {
        expect(argv).toContain('--type');
        expect(argv).not.toContain('--tags');
        expect(argv).not.toContain('<tags>');
      }
    });

    it('workflow show offers it without --tags too', () => {
      const shown = must(repo, ['workflow', 'show', 'emptytags']).stdout;
      expect(shown).toContain('memory, add');
      expect(shown).not.toContain('--tags');
    });

    it('(characterization) tags: [a, b] keeps --tags a,b, in next and in show', () => {
      const command = addCommands(next('filledtags').stdout).find((entry) => entry.includes('t5'));
      expect(command).toContain('--tags a,b');
      expect(must(repo, ['workflow', 'show', 'filledtags']).stdout).toContain('--tags, a,b');
    });

    it('(characterization) an empty title keeps its placeholder', () => {
      const payload = JSON.parse(next('filledtags', '--format', 'json').stdout) as { next: { actions: { binding: { argv: string[] } }[] } };
      expect(payload.next.actions[1]!.binding.argv.join(' ')).toContain('--title <title>');
    });
  });
});
