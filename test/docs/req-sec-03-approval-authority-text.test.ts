/**
 * task-391 / bug-576, AC 2 (red-first for the SARD text): the Rationale of REQ-SEC-03 says that approval authority
 * is the `approver` role and the session check, and that the author of an element may approve it. It no longer
 * claims a self-approval bypass is refused, which no code does.
 *
 * Black-box: reads the SARD file only. Deterministic (REQ-SYS-07): one fixed file, whitespace normalized.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SARD = join(__dirname, '..', '..', 'docs', '02_requirements', '03_sard', '05_security-compliance.md');

/** The REQ-SEC-03 section's Rationale bullet, on one line (text up to the Fit Criterion). */
function rationaleOfReqSec03(): string {
  const text = readFileSync(SARD, 'utf-8');
  const start = text.indexOf('### REQ-SEC-03');
  expect(start).toBeGreaterThanOrEqual(0);
  const section = text.slice(start, text.indexOf('### REQ-SEC-04', start));
  const from = section.indexOf('* **Rationale:**');
  const to = section.indexOf('* **Fit Criterion:**');
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return section.slice(from, to).replace(/\s+/g, ' ').trim();
}

describe('REQ-SEC-03 Rationale states what the authority check does (bug-576)', () => {
  it('AC2: says approval authority is the approver role and the session check, and the author may approve', () => {
    const rationale = rationaleOfReqSec03();
    expect(rationale).toContain(
      'Governance gates. Approval authority is the `approver` role and the session check, and nothing else: ' +
        'no check reads who wrote the element, so an approver may approve an element they added and submitted themselves.',
    );
  });

  it('AC2: no longer claims that a self-approval bypass is refused', () => {
    expect(rationaleOfReqSec03()).not.toContain('no self-approval bypass');
  });
});
