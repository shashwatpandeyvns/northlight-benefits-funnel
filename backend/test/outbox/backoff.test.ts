import { describe, expect, it } from 'vitest';
import { computeBackoffMs, nextUtcMonthStart } from '../../src/outbox/backoff';

describe('computeBackoffMs', () => {
  it('follows 30s, 1m, 2m ... with zero jitter (random = 0.5)', () => {
    const mid = () => 0.5;
    const secs = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((a) => computeBackoffMs(a, mid) / 1000);
    expect(secs).toEqual([30, 60, 120, 240, 480, 960, 1920, 3840, 7680]);
  });

  it('caps at 6 hours', () => {
    expect(computeBackoffMs(30, () => 0.5)).toBe(6 * 3600 * 1000);
    expect(computeBackoffMs(1000, () => 0.5)).toBe(6 * 3600 * 1000);
  });

  it('stays within +/-20% jitter', () => {
    expect(computeBackoffMs(3, () => 0)).toBe(96_000);
    expect(computeBackoffMs(3, () => 0.999999)).toBeLessThanOrEqual(144_000);
    for (let i = 0; i < 200; i++) {
      const d = computeBackoffMs(4, Math.random);
      expect(d).toBeGreaterThanOrEqual(192_000);
      expect(d).toBeLessThanOrEqual(288_000);
    }
  });

  it('treats attempt < 1 as 1', () => {
    expect(computeBackoffMs(0, () => 0.5)).toBe(30_000);
  });
});

describe('nextUtcMonthStart', () => {
  it('returns the first ms of the next UTC month', () => {
    expect(nextUtcMonthStart(Date.UTC(2026, 10, 14, 10))).toBe(Date.UTC(2026, 11, 1));
    expect(nextUtcMonthStart(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe(Date.UTC(2027, 0, 1));
  });
});
