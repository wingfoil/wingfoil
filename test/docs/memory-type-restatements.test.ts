/**
 * Memory-type restatements outside the parity gates (task-406, dl-196, spec-021; the reject of 2026-12-27, item 2).
 *
 * Two prose places restate the list of Memory types and are held by no other gate; a type added to `memory.yaml`
 * and missing from either fails here, so the next new type cannot repeat what `retrospective` left behind:
 *
 * - the header of `.wingfoil/memory.yaml`: every type has its own `#   <type> —` entry in the list of what produces
 *   it, and every type with `amendable: true` is named in the paragraph that lists the amendable types;
 * - the reject step of AGENTS.md §5.1 (`memory.reject`, step 1): every type whose machine declares a reject target
 *   is named, in backticks, so the reader finds the target of that type's `reject`.
 *
 * Deterministic: both sides are read from the committed files, in sorted order.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadMemoryYaml } from '../../src/core/loaders';
import { resolveStateMachine } from '../../src/memory/state-machine';

const repoRoot = join(__dirname, '..', '..');
const memoryYaml = loadMemoryYaml(repoRoot);
const types = Object.keys(memoryYaml.types).sort();

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('the header of .wingfoil/memory.yaml restates the types', () => {
  const lines = readFileSync(join(repoRoot, '.wingfoil/memory.yaml'), 'utf8').split('\n');
  const header = lines.slice(0, lines.findIndex((line) => /^version:/.test(line)));

  /** The paragraph that starts at the `amendable` comment and stops at the `Source:` line. */
  const amendableParagraph = (): string => {
    const start = header.findIndex((line) => /^# `amendable`/.test(line));
    const stop = header.findIndex((line, index) => index > start && /^# Source:/.test(line));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(stop).toBeGreaterThan(start);
    return header.slice(start, stop).join('\n');
  };

  it.each(types.map((type) => [type]))('%s has its own entry in the list of what produces each type', (type) => {
    expect(header.some((line) => new RegExp(`^#   ${escape(type)}\\s+—`).test(line))).toBe(true);
  });

  it.each(types.filter((type) => memoryYaml.types[type]?.amendable === true).map((type) => [type]))(
    '%s (amendable: true) is named in the paragraph that lists the amendable types',
    (type) => {
      expect(amendableParagraph()).toMatch(new RegExp(`(?<![\\w-])${escape(type)}(?![\\w-])`));
    },
  );
});

describe('AGENTS.md §5.1, the reject step, restates the reject targets', () => {
  const agents = readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8').split('\n');
  const start = agents.findIndex((line) => /^### `memory\.reject`/.test(line));
  const stop = agents.findIndex((line, index) => index > start && /^2\. Commit message format/.test(line));
  const step = agents.slice(start, stop).join('\n');

  const withReject = types.filter((type) => {
    const gates = resolveStateMachine(memoryYaml, type).gates ?? {};
    return Object.values(gates).some((gate) => gate?.reject !== undefined);
  });

  it('finds the step', () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(stop).toBeGreaterThan(start);
    expect(withReject).toEqual(expect.arrayContaining(['retrospective', 'decision-log', 'task']));
  });

  it.each(withReject.map((type) => [type]))('%s: its reject target is restated (the type is named in backticks)', (type) => {
    expect(step).toContain(`\`${type}\``);
  });

  it.each(withReject.map((type) => [type]))('%s: each of its reject targets appears as `state → target`', (type) => {
    const gates = resolveStateMachine(memoryYaml, type).gates ?? {};
    for (const [state, gate] of Object.entries(gates)) {
      if (gate?.reject === undefined) continue;
      // `open/triaged/planned → closed` groups states: the state may sit anywhere in a `/` list before the arrow.
      const group = new RegExp(`(?:[\\w-]+/)*${escape(state)}(?:/[\\w-]+)* → ${escape(gate.reject)}(?![\\w-])`);
      expect(step).toMatch(group);
    }
  });
});
