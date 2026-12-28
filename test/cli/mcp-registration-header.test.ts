/**
 * task-404 AC 4 and AC 5 (`bug-561`; design gate ruling D3 (a)) — `devHeader(serving, stamped)` of
 * `scripts/check-mcp-registration.cjs`, the header of a failing verdict about the build under development, is exported
 * and each of its three texts is pinned, whole. Starts no server (`bug-601`).
 *
 * - both failing: the build does not serve what it lists, and cannot be shown to be built from this checkout;
 * - stamp only (AC 5): claims only what the check knows, "cannot be shown to be built from this checkout" (true in every
 *   stamp refusal, including a missing stamp), never "is not built from this checkout";
 * - serving only: `The build under development does not serve what it lists:`, unchanged (characterization in spirit; red
 *   only because `devHeader` is not exported yet).
 *
 * The script is imported as a namespace so that a missing export fails these cases, not the type check of the module.
 */
import * as script from '../../scripts/check-mcp-registration.cjs';

type DevHeader = (serving: boolean, stamped: boolean) => string;

function devHeader(serving: boolean, stamped: boolean): string {
  const fn = (script as unknown as { devHeader?: DevHeader }).devHeader;
  if (typeof fn !== 'function') throw new Error('scripts/check-mcp-registration.cjs does not export devHeader');
  return fn(serving, stamped);
}

describe('task-404 AC 4, AC 5 — the headers of the build under development (bug-561)', () => {
  it('both failing: does not serve what it lists, and cannot be shown to be built from this checkout', () => {
    expect(devHeader(true, true)).toBe(
      'The build under development does not serve what it lists, and cannot be shown to be built from this checkout:',
    );
  });

  it('the stamp only: cannot be shown to be built from this checkout, and never says it is not built from it', () => {
    const header = devHeader(false, true);
    expect(header).toBe('The build under development cannot be shown to be built from this checkout:');
    expect(header).not.toContain('is not built from this checkout');
  });

  it('serving only: does not serve what it lists, unchanged', () => {
    expect(devHeader(true, false)).toBe('The build under development does not serve what it lists:');
  });
});
