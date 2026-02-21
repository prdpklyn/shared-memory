import { describe, expect, it } from 'vitest';
import { createTokenCounter } from '../../../src/core/token-counter.js';
describe('createTokenCounter', () => {
    it('returns 0 tokens for an empty string', () => {
        const counter = createTokenCounter({
            model: 'claude-sonnet-4-5',
            charsPerToken: 3.8,
            safetyMargin: 0.1
        });
        expect(counter.estimateTokens('')).toBe(0);
    });
    it('matches the known calibration for hello world', () => {
        const counter = createTokenCounter({
            model: 'claude-sonnet-4-5',
            charsPerToken: 3.8,
            safetyMargin: 0.1
        });
        expect(counter.estimateTokens('hello world')).toBe(4);
    });
    it('handles budget boundaries (exact, over by one char, under by one char)', () => {
        const counter = createTokenCounter({
            model: 'boundary-model',
            charsPerToken: 1,
            safetyMargin: 0
        });
        expect(counter.fitsInBudget('a'.repeat(10), 10)).toBe(true);
        expect(counter.fitsInBudget('a'.repeat(11), 10)).toBe(false);
        expect(counter.fitsInBudget('a'.repeat(9), 10)).toBe(true);
    });
    it('adapts to different charsPerToken values', () => {
        const fastCounter = createTokenCounter({
            model: 'fast-model',
            charsPerToken: 2.0,
            safetyMargin: 0
        });
        const compactCounter = createTokenCounter({
            model: 'compact-model',
            charsPerToken: 5.0,
            safetyMargin: 0
        });
        expect(fastCounter.estimateTokens('abcdefghij')).toBe(5);
        expect(compactCounter.estimateTokens('abcdefghij')).toBe(2);
    });
    it('calculates remaining budget with clamping for negatives and overages', () => {
        const counter = createTokenCounter({
            model: 'budget-model',
            charsPerToken: 2,
            safetyMargin: 0
        });
        expect(counter.remainingBudget(-100, 10)).toBe(10);
        expect(counter.remainingBudget(10, 5)).toBe(0);
        expect(counter.remainingBudget(8, 10)).toBe(6);
    });
});
//# sourceMappingURL=token-counter.test.js.map