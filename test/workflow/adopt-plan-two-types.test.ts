/**
 * task-397 AC 6 (red-first; `bug-426`; `spec-017` §7.11 `--plan`, `--apply`; design D2 (a), D3 (a), D4 (a)) — a
 * frontier step whose phase adds two types, one candidate each. Adopting the first candidate alone leaves the other
 * type uncreated, so the step is not completed by an adoption: every entry of the step that has a candidate carries
 * `missing`, and the walk stops on its branch (`--apply` skips the step). Pure, on hand-built snapshots.
 *
 * Today `planAdoptions` gives `missing: ["created"]` to the first entry alone, so `--apply` would skip the first
 * candidate and adopt the second, while `spec-017` §7.11 has `--apply` skip such a step.
 */
import { planAdoptions } from '../../src/workflow/adopt';
import { CLOSE, el, life, plan, snapshot } from './helpers/adopt-snapshot';

const BOTH = `  - name: both
    actions:
      - 'memory.add(type: release-line, version: "v1")'
      - 'memory.add(type: adr)'
`;

const RL_1 = { type: 'release-line', id: 'rl-1', status: 'planning' };
const ADR_1 = { type: 'adr', id: 'adr-1', status: 'accepted' };

describe('task-397 AC 6 — a step whose phase adds two types, one candidate each (red-first)', () => {
  it('every entry of the step that has a candidate carries missing ["created"]', () => {
    const snap = snapshot([life(BOTH + CLOSE)], [el('release-line', 'rl-1', 'planning', { version: 'v1' }), el('adr', 'adr-1', 'accepted'), plan('life-1-plan', 'life')]);
    const steps = planAdoptions(snap, 'life-1-plan').steps;
    expect(steps.map((entry) => entry.step)).toEqual(['life.both', 'life.both']);
    const byType = new Map(steps.map((entry) => [entry.type, entry]));
    expect(byType.get('release-line')).toEqual({ step: 'life.both', type: 'release-line', candidates: [RL_1], recorded: false, missing: ['created'] });
    expect(byType.get('adr')).toEqual({ step: 'life.both', type: 'adr', candidates: [ADR_1], recorded: false, missing: ['created'] });
  });
});
