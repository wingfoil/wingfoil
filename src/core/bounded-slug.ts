/**
 * The `{slug}` a new id holds, bounded (`bug-277`, `dl-189`, `task-395`, `spec-001` `{slug}` row, `spec-008` §10): shared by
 * `memory add` and `workflow start`, so the id `start` checks is the id `add` writes.
 */
import { boundedSlug, MAX_SLUG_LENGTH } from '../memory/add';

import { UsageError } from './usage-error';

/**
 * The slug of `title` for a type whose `id_pattern` is `idPattern`. A title whose first word is longer than the bound is a
 * {@link UsageError} (exit 2), only when the pattern holds `{slug}`: elsewhere the title is in no name.
 */
export function slugForId(idPattern: string, title: string): string {
  const bounded = boundedSlug(title);
  if ('slug' in bounded) return bounded.slug;
  if (!idPattern.includes('{slug}')) return '';
  throw new UsageError(
    `invalid flag value: --title starts with a word of ${bounded.tooLong} characters once slugged; the {slug} token holds at most ${MAX_SLUG_LENGTH}`,
  );
}
