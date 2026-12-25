/**
 * task-397 AC 5, AC 6 (red-first; `bug-426`; `spec-017` §7.11 `--plan`, rule 6, §8; design D2 (a), D3 (a), D4 (a)) —
 * `planAdoptions` lists every frontier step whose phase adds a type it created none of, whatever other evidence the
 * phase declares, and carries `missing` — the evidence kinds an adoption of the first candidate would leave
 * unmet — when that adoption alone would not complete the step. Pure, on hand-built snapshots.
 *
 * `missing` is absent from an entry that needs none, so today's entries do not change. A step with `missing` is not
 * counted as adopted: the walk stops on its branch.
 */
import { planAdoptions } from '../../src/workflow/adopt';
import { ADR, CLOSE, el, life, plan, SEED_V1, snapshot } from './helpers/adopt-snapshot';

const RL_1 = { type: 'release-line', id: 'rl-1', status: 'planning' };
const RL_DRAFT = { type: 'release-line', id: 'rl-1', status: 'draft' };
const ADR_1 = { type: 'adr', id: 'adr-1', status: 'accepted' };

const stepsOf = (snap: Parameters<typeof planAdoptions>[0]) => planAdoptions(snap, 'life-1-plan').steps;

/** `life.seed`: adds and submits a release-line, and declares `produces` (a string, or the typed form). */
const seedProducing = (produces: string): string => `${SEED_V1}    produces: [ ${produces} ]\n`;
const PATH = '"docs/planning/{id}.md"';
const TYPED = '{ type: release-line, path: "docs/planning/{id}.md" }';
const UNRELATED = '"docs/notes/readme.md"';

describe('task-397 AC 5 — a step that lacks its creation is listed whatever its produces shape (red-first)', () => {
  it.each([
    ['a string produces naming the created element', seedProducing(PATH)],
    ['the typed produces form', seedProducing(TYPED)],
    ['an unrelated produces', seedProducing(UNRELATED)],
  ])('no candidate, %s: listed with candidates [] and no missing', (_label, phases) => {
    const snap = snapshot([life(phases + CLOSE)], [el('release-line', 'rl-1', 'planning', { version: 'v2' }), plan('life-1-plan', 'life')]);
    const steps = stepsOf(snap);
    expect(steps).toEqual([{ step: 'life.seed', type: 'release-line', candidates: [], recorded: false }]);
    expect('missing' in steps[0]!).toBe(false);
  });

  it('a string produces naming the element is met by the creation: a candidate in planning is listed with no missing, and the walk goes on', () => {
    const snap = snapshot([life(seedProducing(PATH) + ADR + CLOSE)], [el('release-line', 'rl-1', 'planning', { version: 'v1' }), el('adr', 'adr-1', 'accepted'), plan('life-1-plan', 'life')]);
    const steps = stepsOf(snap);
    expect(steps).toEqual([
      { step: 'life.seed', type: 'release-line', candidates: [RL_1], recorded: false },
      { step: 'life.adr@release-line:rl-1', type: 'adr', candidates: [ADR_1], recorded: false },
    ]);
    expect('missing' in steps[0]!).toBe(false);
  });

  it('characterization: created as the only evidence, no candidate: listed, as before', () => {
    const snap = snapshot([life(SEED_V1 + CLOSE)], [el('release-line', 'rl-1', 'planning', { version: 'v2' }), plan('life-1-plan', 'life')]);
    expect(stepsOf(snap)).toEqual([{ step: 'life.seed', type: 'release-line', candidates: [], recorded: false }]);
  });
});

describe('task-397 AC 6 — a candidate that an adoption alone would not complete (red-first)', () => {
  it('one candidate in draft: listed with it and missing ["created"]; the walk stops there, so the step after it is not listed', () => {
    const snap = snapshot([life(seedProducing(PATH) + ADR + CLOSE)], [el('release-line', 'rl-1', 'draft', { version: 'v1' }), el('adr', 'adr-1', 'accepted'), plan('life-1-plan', 'life')]);
    expect(stepsOf(snap)).toEqual([{ step: 'life.seed', type: 'release-line', candidates: [RL_DRAFT], recorded: false, missing: ['created'] }]);
  });

  it('several candidates in draft: listed in id order with missing ["created"]', () => {
    const snap = snapshot(
      [life(seedProducing(PATH) + CLOSE)],
      [el('release-line', 'rl-2', 'draft', { version: 'v1' }), el('release-line', 'rl-1', 'draft', { version: 'v1' }), plan('life-1-plan', 'life')],
    );
    expect(stepsOf(snap)).toEqual([
      { step: 'life.seed', type: 'release-line', candidates: [RL_DRAFT, { type: 'release-line', id: 'rl-2', status: 'draft' }], recorded: false, missing: ['created'] },
    ]);
  });

  it('an unrelated produces: the candidate is listed with missing ["produces"], and the walk stops', () => {
    const snap = snapshot([life(seedProducing(UNRELATED) + ADR + CLOSE)], [el('release-line', 'rl-1', 'planning', { version: 'v1' }), el('adr', 'adr-1', 'accepted'), plan('life-1-plan', 'life')]);
    expect(stepsOf(snap)).toEqual([{ step: 'life.seed', type: 'release-line', candidates: [RL_1], recorded: false, missing: ['produces'] }]);
  });

  it('is pure: two calls answer the same and the snapshot is not mutated', () => {
    const snap = snapshot([life(seedProducing(PATH) + CLOSE)], [el('release-line', 'rl-1', 'draft', { version: 'v1' }), plan('life-1-plan', 'life')]);
    const documents = structuredClone(snap.documents);
    expect(JSON.stringify(planAdoptions(snap, 'life-1-plan'))).toBe(JSON.stringify(planAdoptions(snap, 'life-1-plan')));
    expect(snap.documents).toEqual(documents);
  });
});
