/**
 * task-405 (AC 1, `bug-402`, `spec-022` §1): the two `spec-007` §2 patterns `generic-api-key-assignment` and
 * `dotenv-style-secret-line` no longer block ordinary code and prose: a call, a member access, a constant equal to
 * its own name and a command substitution are not a plausible credential. A bare identifier, a quoted value and a
 * numeric setting still block (the declared departure from AC 1's word "identifier", `spec-022` §1).
 *
 * Black-box: the vectors are the ones `spec-022` §1 lists, each scanned alone through `scanText`. Every vector is
 * given as two halves joined at runtime, so this file holds no line either pattern matches today or after the
 * change (`security-secrets` S1, `dl-122`).
 */
import { scanText } from '../../src/validation/secret-scan';

const join = (parts: readonly string[]): string => parts.join('');

const blockingIds = (line: string): string[] => scanText(`${line}\n`, 'notes.md').blocking.map((f) => f.patternId);

const NARROWED = ['generic-api-key-assignment', 'dotenv-style-secret-line'];

/** `spec-022` §1, "not blocking (bug-402)". */
const NOT_BLOCKING: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['an assignment from a call', ['const secret = ', 'secretScanFailure(source);']],
  ['a constant equal to its own name, quoted, after export', ['export const W_UNRESOLVED_', 'TOKEN', " = '", 'W_UNRESOLVED_', "TOKEN';"]],
  ['a call with a long name', ['const token = ', 'stopTheLineToken();']],
  ['the same code quoted in prose', ['the line `const token = ', 'stopTheLineToken()` in prose']],
  ['a command substitution behind a comment', ['#   GITHUB_AUTH_', 'TOKEN=$(gh auth token) docker run']],
  ['an object literal', ['tokens = ', "{ input: count('input'), output: count('output') };"]],
  ['a short call', ['token = ', 'getToken()']],
  ['a member access', ['const token = ', 'someLongerObjectName.value']],
  ['a constant equal to its own name, unquoted spacing', ['W_UNRESOLVED_', 'TOKEN', " = '", 'W_UNRESOLVED_', "TOKEN'"]],
  ['an exported quoted command substitution', ['export GITHUB_', 'TOKEN="$(gh auth token)"']],
  ['an indented call', ['  token = ', 'getToken()']],
  ['an indented counter from a call', ['    tokens_used = ', 'len(x)']],
];

/** `spec-022` §1, "still blocking". Secret-shaped: only ever built here, at runtime. */
const STILL_BLOCKING: ReadonlyArray<readonly [string, readonly string[], string]> = [
  ['a key assignment with a long value', ['api_key: ', 'AbCdEf1234567890xyz'], 'generic-api-key-assignment'],
  ['a quoted exported constant', ['export const MY_', 'TOKEN', " = '", "aB3dE5fG7hJ9kL1mN3pQ'"], 'generic-api-key-assignment'],
  ['a short dotenv value', ['TOKEN=', 'abcd1234'], 'dotenv-style-secret-line'],
  ['a commented dotenv value', ['# TOKEN=', 'abcdef123'], 'dotenv-style-secret-line'],
  ['a PowerShell assignment', ['$env:API_', 'TOKEN="abcdef123"'], 'dotenv-style-secret-line'],
  ['a declare line', ['declare -x DB_PASS', 'WORD=abcdef123'], 'dotenv-style-secret-line'],
  ['a numeric setting named with a key word', ['max_tokens = ', '4096'], 'dotenv-style-secret-line'],
  ['a quoted dotted value', ['const token = ', "'aB3dE5fG7hJ9kL1mN3pQ.Cl2FMQ.x9Yz1234'"], 'generic-api-key-assignment'],
  ['a quoted value holding a parenthesis', ['password: ', '"aB3dE5fG7hJ9kL1mN3pQ(x"'], 'generic-api-key-assignment'],
  ['a bare identifier of 16 or more characters', ['const token = ', 'someLongerIdentifierName;'], 'generic-api-key-assignment'],
];

describe('the narrowed spec-007 patterns — what is no longer a credential (task-405 AC 1, bug-402, spec-022 §1)', () => {
  it.each(NOT_BLOCKING)('does not block %s', (_what, halves) => {
    const ids = blockingIds(join(halves));
    for (const id of NARROWED) expect(ids).not.toContain(id);
  });

  it('does not block any of them as a whole document either', () => {
    const text = `${NOT_BLOCKING.map(([, halves]) => join(halves)).join('\n')}\n`;
    expect(scanText(text, 'notes.md').blocking).toEqual([]);
  });
});

describe('the narrowed spec-007 patterns — what stays a credential (task-405 AC 1, spec-022 §1)', () => {
  it.each(STILL_BLOCKING)('still blocks %s', (_what, halves, id) => {
    expect(blockingIds(join(halves))).toContain(id);
  });
});
