import { describe, expect, it } from 'vitest';
import { QUESTIONS } from '@funnel/shared';
import { allEdges, coveringWalks, edgesOf, findWalk, happyWalk, isValidWalk } from '../e2e/support/paths';

describe('generated walks (support for the Playwright routing specs)', () => {
  it('every covering walk is accepted by validateAnswerPath', () => {
    const covering = coveringWalks();
    console.warn('covering walks:', covering.length, 'edges:', allEdges().size);
    expect(covering.every((c) => isValidWalk(c.walk))).toBe(true);
  });

  it('covering walks exercise every option of every question and every routing edge', () => {
    const covering = coveringWalks();
    const covered = new Set(covering.flatMap((c) => edgesOf(c.walk)));
    for (const edge of allEdges()) expect(covered.has(edge)).toBe(true);
    for (const q of QUESTIONS) {
      for (const o of q.options) {
        const hit = covering.some((c) => c.walk.some((s) => s.id === q.id && s.value === o.value));
        expect(hit, `${q.id}=${o.value} not covered`).toBe(true);
      }
    }
    // The set is meant to be small enough to run as separate browser tests.
    expect(covering.length).toBeLessThan(60);
  });

  it('question 6 is covered with all three question-2 answers, for yes and for no', () => {
    const covering = coveringWalks();
    for (const q2 of ['not_working', 'lte_20_hours', 'gt_20_hours']) {
      for (const q6 of ['yes', 'no']) {
        const hit = covering.some((c) => {
          const m = Object.fromEntries(c.walk.map((s) => [s.id, s.value]));
          return m.page_sm72h5 === q2 && m.outofwork === q6;
        });
        expect(hit, `q2=${q2} q6=${q6}`).toBe(true);
      }
    }
  });

  it('attorney = yes is on at least one covering walk and findWalk/happyWalk resolve', () => {
    expect(coveringWalks().some((c) => c.walk.some((s) => s.id === 'attorney' && s.value === 'yes'))).toBe(true);
    expect(findWalk((a) => a.attorney === 'yes').some((s) => s.id === 'attorneyfirm')).toBe(true);
    expect(isValidWalk(happyWalk())).toBe(true);
  });
});
