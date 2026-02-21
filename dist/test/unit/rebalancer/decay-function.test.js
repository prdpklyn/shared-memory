import { describe, expect, it } from 'vitest';
import { calculateDecayScore } from '../../../src/rebalancer/decay-function.js';
describe('calculateDecayScore', () => {
    const now = new Date('2026-02-01T00:00:00.000Z');
    it('returns a high score for recent high-access chunks', () => {
        const score = calculateDecayScore(120, '2026-01-31T00:00:00.000Z', now, 0.1);
        expect(score).toBeGreaterThan(100);
    });
    it('returns a medium score for old high-access chunks after decay', () => {
        const score = calculateDecayScore(120, '2026-01-12T00:00:00.000Z', now, 0.1);
        expect(score).toBeGreaterThan(10);
        expect(score).toBeLessThan(30);
    });
    it('returns a low score for recent low-access chunks', () => {
        const score = calculateDecayScore(2, '2026-01-31T00:00:00.000Z', now, 0.1);
        expect(score).toBeGreaterThan(1);
        expect(score).toBeLessThan(2);
    });
    it('returns 1.0 when a chunk was never accessed', () => {
        const score = calculateDecayScore(0, null, now, 0.1);
        expect(score).toBe(1);
    });
    it('applies the minimum floor for very old chunks', () => {
        const score = calculateDecayScore(1, '2010-01-01T00:00:00.000Z', now, 0.2);
        expect(score).toBe(0.01);
    });
    it('disables time decay when lambda is zero', () => {
        const score = calculateDecayScore(55, '2020-01-01T00:00:00.000Z', now, 0);
        expect(score).toBe(55);
    });
    it('decays quickly when lambda is one', () => {
        const score = calculateDecayScore(100, '2026-01-27T00:00:00.000Z', now, 1);
        expect(score).toBeLessThan(1);
        expect(score).toBeGreaterThan(0.01);
    });
    it('throws for negative lambda', () => {
        expect(() => calculateDecayScore(10, '2026-01-31T00:00:00.000Z', now, -0.1)).toThrow(/lambda must be non-negative/);
    });
    it('throws for negative access counts', () => {
        expect(() => calculateDecayScore(-1, '2026-01-31T00:00:00.000Z', now, 0.1)).toThrow(/accessCount must be non-negative/);
    });
    it('throws for non-finite inputs', () => {
        expect(() => calculateDecayScore(Number.NaN, '2026-01-31T00:00:00.000Z', now, 0.1)).toThrow(/accessCount must be a finite number/);
        expect(() => calculateDecayScore(1, '2026-01-31T00:00:00.000Z', now, Number.POSITIVE_INFINITY)).toThrow(/lambda must be a finite number/);
    });
    it('throws for invalid timestamps when lastAccessedAt is provided', () => {
        expect(() => calculateDecayScore(1, 'not-a-date', now, 0.1)).toThrow(/lastAccessedAt must be a valid ISO timestamp/);
    });
});
//# sourceMappingURL=decay-function.test.js.map