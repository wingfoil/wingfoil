/**
 * `wingfoil memory types [<type>]` (task-372, `dl-200` (a), `dl-215` (A); `spec-008` §12's `memory types` row,
 * `spec-006` §3's Memory table; design D1 (a), D5 (a)): the types the working tree's `memory.yaml` declares — the
 * values the `wingfoil://memory/{type}` Resources accept — and one type's resolved definition.
 *
 * Without `<type>` it lists every declared type in the file's order, one compact {@link MemoryTypeSummary} each
 * (`type`, `path`, `id_pattern`), or under `--full` each whole {@link MemoryTypeRecord}. With `<type>` it prints that
 * type's whole record alone, and `--full` changes nothing. An undeclared `<type>`, the empty value included, is a
 * usage error (exit `2`), decided before anything else is read, as `memory search --type` refuses one.
 */
import { DEFAULT_STATE_MACHINE, type MemoryTypeEntry, type MemoryYaml, type StateMachine, type TemplateConfig } from '../memory';

import { loadWorkingTreeMemoryYaml } from './memory-show';
import type { CoreFn } from './registry';
import { coreOk } from './types';
import { UsageError } from './usage-error';

/** Which arm of REQ-STATE-08's resolution gave a type its machine: its own `states`, `defaults.states`, or the engine's. */
export type MemoryTypeStatesSource = 'type' | 'defaults' | 'built-in';

/**
 * A type's whole record, its resolved definition (`spec-008` §12): `type`; `path`; `id_pattern`, `name`,
 * `description`, `tags` and `template` as the entry declares them, each omitted when it does not; `amendable`,
 * `false` when absent (`spec-001`); `states`, the machine that applies, and `states_from`, saying which arm — in
 * this key order.
 */
export interface MemoryTypeRecord {
  readonly type: string;
  readonly path: string;
  readonly id_pattern?: string;
  readonly name?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly template?: TemplateConfig;
  readonly amendable: boolean;
  readonly states: StateMachine;
  readonly states_from: MemoryTypeStatesSource;
}

/** A type's compact record (design D5 (a)): the three fields `memory add` needs to place a document. */
export interface MemoryTypeSummary {
  readonly type: string;
  readonly path: string;
  /** `null` when the type declares none. */
  readonly id_pattern: string | null;
}

/** `memory types`' listing: one record per declared type, in `memory.yaml`'s order. */
export interface MemoryTypesListing {
  readonly types: readonly (MemoryTypeSummary | MemoryTypeRecord)[];
}

/** `wingfoil memory types [<type>]` params: the optional type rides the bare positional; `full` is `--full`. */
export interface MemoryTypesParams {
  readonly root: string;
  readonly positional?: string;
  readonly full?: boolean;
}

/** The whole record of the declared type `type` (`spec-008` §12), its keys in the row's order. */
export function memoryTypeRecord(memoryYaml: MemoryYaml, type: string): MemoryTypeRecord {
  const entry = memoryYaml.types[type] as MemoryTypeEntry;
  const defaults = memoryYaml.defaults?.states;
  const [states, statesFrom]: [StateMachine, MemoryTypeStatesSource] =
    entry.states !== undefined ? [entry.states, 'type'] : defaults !== undefined ? [defaults, 'defaults'] : [DEFAULT_STATE_MACHINE, 'built-in'];
  return {
    type,
    path: entry.path,
    ...(entry.id_pattern !== undefined ? { id_pattern: entry.id_pattern } : {}),
    ...(entry.name !== undefined ? { name: entry.name } : {}),
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.tags !== undefined ? { tags: entry.tags } : {}),
    ...(entry.template !== undefined ? { template: entry.template } : {}),
    amendable: entry.amendable === true,
    states,
    states_from: statesFrom,
  };
}

/** The compact record of a whole one (design D5 (a)). */
function compactMemoryType(record: MemoryTypeRecord): MemoryTypeSummary {
  return { type: record.type, path: record.path, id_pattern: record.id_pattern ?? null };
}

/**
 * `memory types` `CoreOperation.fn` (task-372, `mutates: false`, the working tree's `memory.yaml`, `spec-008` §11).
 * A refused `memory.yaml` is refused as every read-only query refuses it.
 */
export const memoryTypesFn: CoreFn<unknown, MemoryTypesListing | MemoryTypeRecord> = async (params) => {
  const { root, positional: type, full } = params as MemoryTypesParams;
  const loaded = loadWorkingTreeMemoryYaml(root);
  if (!loaded.ok) return loaded;
  const memoryYaml = loaded.value;
  const declared = Object.keys(memoryYaml.types);

  if (type !== undefined) {
    if (!declared.includes(type)) {
      throw new UsageError(`invalid argument: <type> '${type}' is not a type memory.yaml declares (declared: ${declared.join(', ')})`);
    }
    return coreOk(memoryTypeRecord(memoryYaml, type));
  }
  const records = declared.map((name) => memoryTypeRecord(memoryYaml, name));
  return coreOk({ types: full === true ? records : records.map(compactMemoryType) });
};
