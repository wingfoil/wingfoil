/**
 * `task-399` (`bug-279`, AC 1–2) — `resolveRunLogPath` refuses a write into an off-limits in-root location
 * (`paths.runs`), with the message naming `dna.yaml paths.runs`.
 */
import { resolveRunLogPath } from '../../src/agent';
import { makeTempGitRepo, removeTempDir } from '../storage/helpers/git-fixture';

const ELEMENT_ID = 'task-001-demo';

const OFF_LIMITS: Array<[string, string]> = [
  ['.git/', '.git/'],
  ['.wingfoil/agents/built-in/', '.wingfoil/agents/built-in/'],
  ['.wingfoil/workflows/built-in/', '.wingfoil/workflows/built-in/'],
  ['.wingfoil/directives/built-in/', '.wingfoil/directives/built-in/'],
  ['.wingfoil/run/', '.wingfoil/run/'],
  ['sub/.git/', '.git/'],
  ['.GIT/', '.git/'],
];

describe('resolveRunLogPath — off-limits in-root locations (REQ-SEC-06, bug-279)', () => {
  let repo = '';
  beforeEach(() => {
    repo = makeTempGitRepo();
  });
  afterEach(() => removeTempDir(repo));

  it.each(OFF_LIMITS)('refuses paths.runs %s', (runs, location) => {
    const result = resolveRunLogPath(repo, [runs], ELEMENT_ID);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('VALIDATION');
    expect(result.error.message).toContain(`it lies in '${location}'`);
    expect(result.error.message).toContain('off-limits');
    expect(result.error.message).toContain('dna.yaml paths.runs');
    expect(result.error.message).toContain('Nothing has been written');
  });

  it.each([['.wingfoil/runs/'], ['docs/runs/'], ['.gitx/'], ['docs/built-in/']])(
    'still accepts paths.runs %s (characterization)',
    (runs) => {
      expect(resolveRunLogPath(repo, [runs], ELEMENT_ID)).toEqual({ ok: true, value: `${runs}${ELEMENT_ID}.jsonl` });
    },
  );
});
