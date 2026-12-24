/**
 * The move record of `workflow rekey --move` (task-396, `bug-388`; `spec-017` §4.8 "The instance's configuration",
 * §7.12): an empty commit, subject `workflow: rekey <instance-id>`, whose final trailer paragraph carries
 * `WingFoil-Instance: <instance-id>` and `WingFoil-Move: <workflow>` and no `WingFoil-Rekey-From`. From it on, the
 * instance is deduced against the workflows `HEAD` holds. Kept apart from `./provenance` so that module's exports stay
 * the adoption and rekey ones.
 */
import type { WalkPosition } from './deduce';
import { INSTANCE_TRAILER, REKEY_FROM_TRAILER, REKEY_SUBJECT_PREFIX } from './provenance';

/** The trailer a move record carries, naming the workflow the instance moved on. */
export const MOVE_TRAILER = 'WingFoil-Move';

/** One move record of the walk: from it on, the instance reads `HEAD`'s workflows as that commit holds them. */
export interface MoveRecord extends WalkPosition {
  readonly instance: string;
  readonly workflow: string;
}

/** The non-blank value of the last `key: value` line of a trailer block, or `null`. */
function trailer(block: string, key: string): string | null {
  let found: string | null = null;
  for (const line of block.split('\n')) {
    const colon = line.indexOf(':');
    if (colon !== -1 && line.slice(0, colon).trim() === key) found = line.slice(colon + 1).trim();
  }
  return found === '' ? null : found;
}

/**
 * The move a walk commit records, or `null`: the subject starts with `workflow: rekey ` and the final trailer
 * paragraph carries non-blank `WingFoil-Instance` and `WingFoil-Move`, and no `WingFoil-Rekey-From`.
 */
export function readMove(position: WalkPosition, subject: string, trailers: string): MoveRecord | null {
  if (!subject.startsWith(REKEY_SUBJECT_PREFIX)) return null;
  const instance = trailer(trailers, INSTANCE_TRAILER);
  const workflow = trailer(trailers, MOVE_TRAILER);
  if (instance === null || workflow === null || trailer(trailers, REKEY_FROM_TRAILER) !== null) return null;
  return { commit: position.commit, position: position.position, instance, workflow };
}
