/**
 * task-337 (green, developer's own tests; `spec-016` §2.6 "Usage and model" as amended at `2d193b318`): the branches of
 * the launch's usage sources that the red suites do not reach, driven in process —
 *
 * - `output` on a headless `output: jsonl` run (task-425, `dl-253` (b)): the counts summed over the stream's result events
 *   (the describe of task-425 ACs 3, 4 below), the shipped `claude-code` form;
 * - `output` on a headless `output: json` run, the other legal form: the document's counts; a stdout that is not one JSON document → nothing
 *   and one warning; the document kept beside the forwarding, so every line still reaches the caller;
 * - `transcript` with a session id that is `not-reported` (`session.id: none`) → one warning, then the next source;
 * - `transcript` whose path does not render as an absolute path → one warning, never a read.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchAgent, type AdapterManifest, type LaunchInput } from '../../src/agent';
import type { CoreResult } from '../../src/core/types';
import { withNoticeSink, withOutputSink, withWarningSink } from '../../src/validation/warning';
import { launchFixture } from './helpers/launch-input';

const FIELDS = { input: 'usage.input_tokens', output: 'usage.output_tokens', cache_read: 'usage.cache_read_input_tokens', cache_write: 'usage.cache_creation_input_tokens' };
const TRANSCRIPT = {
  path: '{home}/.t/{launch_dir_slug}/{session_id}.jsonl',
  select: { field: 'type', equals: 'assistant' },
  fields: { input: 'message.usage.input_tokens' },
};
const NONE = { input: 'not-reported', output: 'not-reported', cache_read: 'not-reported', cache_write: 'not-reported' };
const DOCUMENT = { type: 'result', usage: { input_tokens: 7, output_tokens: 8, cache_read_input_tokens: 9, cache_creation_input_tokens: 10 } };

const cleanup: string[] = [];
afterAll(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Outcome {
  readonly record: Record<string, unknown>;
  readonly warnings: string[];
  readonly output: string[];
}

async function launch(root: string, input: LaunchInput): Promise<Outcome> {
  const home = mkdtempSync(join(tmpdir(), 'wf-337-home-'));
  cleanup.push(home);
  const warnings: string[] = [];
  const output: string[] = [];
  const result: CoreResult<unknown> = await withOutputSink(
    (line) => output.push(line),
    () => withNoticeSink(() => undefined, () => withWarningSink((text) => warnings.push(text), () => launchAgent(root, input, { homeDir: home }, () => undefined))),
  );
  if (!result.ok) throw new Error(result.error.message);
  return { record: (result.value as { run: Record<string, unknown> }).run, warnings, output };
}

/** A headless fixture whose agent is `scripts/<script>`, written with `text`. */
function headless(usage: AdapterManifest['usage'], script: string, text: string, output: 'json' | 'jsonl' = 'json'): { root: string; input: LaunchInput } {
  const { root, input } = launchFixture((manifest: AdapterManifest) => ({
    ...manifest,
    launch: { ...manifest.launch, headless: { args: [`scripts/${script}`], output } },
    usage,
  }));
  cleanup.push(root);
  writeFileSync(join(root, 'scripts', script), text);
  return { root, input: { ...input, kind: 'headless' } };
}

describe('task-337 — the output source of a headless output: json run (spec-016 §2.6 output)', () => {
  it("the document's counts, every line still forwarded", async () => {
    const { root, input } = headless({ from: 'output', fields: FIELDS }, 'doc.cjs', `process.stdout.write(${JSON.stringify(JSON.stringify(DOCUMENT, null, 1))} + '\\n');\n`);
    const outcome = await launch(root, input);
    expect(outcome.record).toMatchObject({ model: 'not-reported', tokens: { input: 7, output: 8, cache_read: 9, cache_write: 10 } });
    expect(outcome.warnings).toEqual([]);
    expect(outcome.output.join('\n')).toBe(JSON.stringify(DOCUMENT, null, 1));
  }, 60000);

  it('a stdout that is not one JSON document: nothing, and one warning', async () => {
    const { root, input } = headless({ from: 'output', fields: FIELDS }, 'text.cjs', "process.stdout.write('hello\\n');\n");
    const outcome = await launch(root, input);
    expect(outcome.record).toMatchObject({ model: 'not-reported', tokens: NONE });
    expect(outcome.warnings).toEqual(["adapter 'hand': the headless output is not one JSON document: model and tokens not read from it"]);
  }, 60000);

  it('a value of the wrong type in the document: that count not-reported, one warning naming the headless output', async () => {
    const document = { usage: { ...DOCUMENT.usage, input_tokens: 'seven' } };
    const { root, input } = headless({ from: 'output', fields: FIELDS }, 'wrong.cjs', `process.stdout.write(${JSON.stringify(JSON.stringify(document))});\n`);
    const outcome = await launch(root, input);
    expect(outcome.record).toMatchObject({ tokens: { input: 'not-reported', output: 8, cache_read: 9, cache_write: 10 } });
    expect(outcome.warnings).toEqual(["adapter 'hand': the headless output's input is not a non-negative integer: not read from it"]);
  }, 60000);
});

describe('task-337 — the transcript source that cannot be read (spec-016 §2.6 transcript)', () => {
  it('a session id that is not-reported: one warning, then the next source', async () => {
    const { root, input } = headless({ from: ['transcript', 'output'], fields: FIELDS, transcript: TRANSCRIPT }, 'doc.cjs', `process.stdout.write(${JSON.stringify(JSON.stringify(DOCUMENT))});\n`);
    const outcome = await launch(root, input);
    expect(outcome.record).toMatchObject({ session: 'not-reported', tokens: { input: 7, output: 8, cache_read: 9, cache_write: 10 } });
    expect(outcome.warnings).toEqual(["adapter 'hand': usage.transcript: the session id is not-reported: the transcript is not read"]);
  }, 60000);

  it('a path that does not render as an absolute path: one warning naming no path', async () => {
    const { root, input } = launchFixture((manifest: AdapterManifest) => ({
      ...manifest,
      session: { id: 'assign', assign_args: ['--session-id', '{session_id}'], resume: { supported: false } },
      usage: { from: 'transcript', transcript: { ...TRANSCRIPT, path: '{launch_dir_slug}/{session_id}.jsonl' } },
    }));
    cleanup.push(root);
    const outcome = await launch(root, input);
    expect(outcome.record).toMatchObject({ model: 'not-reported', tokens: NONE });
    expect(outcome.warnings).toEqual(["adapter 'hand': usage.transcript: the path does not render as an absolute path: the transcript is not read"]);
  }, 60000);
});

/**
 * task-425 ACs 3, 4 (red-first; `spec-016` §2.6 `output` under `jsonl` as amended; `dl-253` (b); the approver's design-gate
 * rulings of 2027-01-01, D1 to D3) — the output source of a headless `output: jsonl` run: the counts are the SUMS, over every
 * line that is a JSON object, of the integers at each path of `usage.fields`; a line that is not JSON, or is over 1 MiB, is
 * passed over; a count no line carries is `not-reported`; the model is the distinct strings at its path, sorted and joined
 * with `, `; a value of the wrong type is passed over with one warning per path; a stream with no JSON object line yields
 * nothing and one warning.
 */
const STREAM_FIELDS = { ...FIELDS, model: 'model' };
const result = (usage: Record<string, unknown>, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: 'result', ...extra, usage });
const stream = (lines: readonly string[], finalNewline = true): string =>
  `process.stdout.write(${JSON.stringify(lines.join('\n') + (finalNewline ? '\n' : ''))});\n`;
const PART_1 = { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 };
const PART_2 = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 };
const SUMS = { input: 11, output: 22, cache_read: 33, cache_write: 44 };

describe('task-425 ACs 3, 4 — the output source of a headless output: jsonl run (spec-016 §2.6 output, jsonl)', () => {
  const run = async (usage: AdapterManifest['usage'], text: string): Promise<Outcome> => {
    const { root, input } = headless(usage, 'stream.cjs', text, 'jsonl');
    return launch(root, input);
  };

  it('two result events: the four counts summed, the other events and a non-JSON line passed over, every line still forwarded', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init' }),
      JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 999 } } }),
      'not json at all',
      result(PART_1),
      JSON.stringify({ type: 'assistant', text: 'between the parts' }),
      result(PART_2),
    ];
    const outcome = await run({ from: 'output', fields: FIELDS }, stream(lines));
    expect(outcome.record).toMatchObject({ model: 'not-reported', tokens: SUMS });
    expect(outcome.warnings).toEqual([]);
    expect(outcome.output.join('\n')).toBe(lines.join('\n'));
  }, 60000);

  it('a system event after the results changes nothing', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream([result(PART_1), result(PART_2), JSON.stringify({ type: 'system', subtype: 'exit' })]));
    expect(outcome.record).toMatchObject({ tokens: SUMS });
    expect(outcome.warnings).toEqual([]);
  }, 60000);

  it('the last line without a final newline is read too', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream([result(PART_1), result(PART_2)], false));
    expect(outcome.record).toMatchObject({ tokens: SUMS });
  }, 60000);

  it('a single result event: its counts', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream([result(PART_2)]));
    expect(outcome.record).toMatchObject({ tokens: { input: 10, output: 20, cache_read: 30, cache_write: 40 } });
  }, 60000);

  it('a count no line carries is not-reported, never 0; the others are summed', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream([result({ input_tokens: 5, output_tokens: 6 }), result({ input_tokens: 1 })]));
    expect(outcome.record).toMatchObject({ tokens: { input: 6, output: 6, cache_read: 'not-reported', cache_write: 'not-reported' } });
    expect(outcome.warnings).toEqual([]);
  }, 60000);

  it('a stream with no result event (its objects carry no usage at the paths): every count not-reported, no warning', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream([JSON.stringify({ type: 'system' }), JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 3 } } })]));
    expect(outcome.record).toMatchObject({ model: 'not-reported', tokens: NONE });
    expect(outcome.warnings).toEqual([]);
  }, 60000);

  it('a result with no usage: every count not-reported, no warning', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream([JSON.stringify({ type: 'result', subtype: 'success' })]));
    expect(outcome.record).toMatchObject({ tokens: NONE });
    expect(outcome.warnings).toEqual([]);
  }, 60000);

  it('only text on stdout, or nothing: every count not-reported and the one warning', async () => {
    const warning = ["adapter 'hand': the headless output has no JSON object line: model and tokens not read from it"];
    for (const text of ["process.stdout.write('hello\\nworld\\n');\n", '']) {
      const outcome = await run({ from: 'output', fields: FIELDS }, text);
      expect(outcome.record).toMatchObject({ model: 'not-reported', tokens: NONE });
      expect(outcome.warnings).toEqual(warning);
    }
  }, 60000);

  it('a line that is a JSON array or a scalar is not an object: passed over, so a stream of them is the no-object case', async () => {
    const outcome = await run({ from: 'output', fields: FIELDS }, stream(['[1,2]', '7', 'null']));
    expect(outcome.record).toMatchObject({ tokens: NONE });
    expect(outcome.warnings).toEqual(["adapter 'hand': the headless output has no JSON object line: model and tokens not read from it"]);
  }, 60000);

  it('a line over 1 MiB before the result is passed over, the stream having no size limit: the result counts', async () => {
    const big = "const big = JSON.stringify({ type: 'assistant', pad: 'x'.repeat(1100000), usage: { input_tokens: 1000 } });\n";
    const text = `${big}process.stdout.write(big + '\\n' + ${JSON.stringify(result(PART_1))} + '\\n' + ${JSON.stringify(result(PART_2))} + '\\n');\n`;
    const outcome = await run({ from: 'output', fields: FIELDS }, text);
    expect(outcome.record).toMatchObject({ tokens: SUMS });
    expect(outcome.warnings).toEqual([]);
  }, 60000);

  it('the model is the distinct strings at its path, sorted and joined; an empty model is passed over silently', async () => {
    const lines = [result(PART_1, { model: 'model-b' }), result(PART_2, { model: 'model-a' }), result(PART_1, { model: 'model-b' }), result(PART_1, { model: '' })];
    const outcome = await run({ from: 'output', fields: STREAM_FIELDS }, stream(lines));
    expect(outcome.record).toMatchObject({ model: 'model-a, model-b' });
    expect(outcome.warnings).toEqual([]);
  }, 60000);

  it('a text and a negative number at a count path: those lines not counted for it, the other lines and paths still counting, one warning per path', async () => {
    const lines = [result({ ...PART_1, input_tokens: 'seven' }), result({ ...PART_1, input_tokens: -3 }), result({ ...PART_2, input_tokens: 5 })];
    const outcome = await run({ from: 'output', fields: FIELDS }, stream(lines));
    expect(outcome.record).toMatchObject({ tokens: { input: 5, output: 24, cache_read: 36, cache_write: 48 } });
    expect(outcome.warnings).toEqual(["adapter 'hand': the headless output's input is not a non-negative integer in a line: that line not counted"]);
  }, 60000);

  it('a model that is not a string: passed over with one warning for the path, however many lines carry it', async () => {
    const lines = [result(PART_1, { model: 7 }), result(PART_2, { model: { name: 'x' } }), result(PART_1, { model: 'model-a' })];
    const outcome = await run({ from: 'output', fields: STREAM_FIELDS }, stream(lines));
    expect(outcome.record).toMatchObject({ model: 'model-a' });
    expect(outcome.warnings).toEqual(["adapter 'hand': the headless output's model is not a string in a line: that line not read"]);
  }, 60000);

  it('AC 4: with the transcript unreadable, [transcript, output] records the summed result events, after the transcript warning', async () => {
    const { root, input } = headless({ from: ['transcript', 'output'], fields: FIELDS, transcript: TRANSCRIPT }, 'stream.cjs', stream([result(PART_1), result(PART_2)]), 'jsonl');
    const outcome = await launch(root, input);
    expect(outcome.record).toMatchObject({ tokens: SUMS });
    expect(outcome.warnings).toEqual(["adapter 'hand': usage.transcript: the session id is not-reported: the transcript is not read"]);
  }, 60000);
});
