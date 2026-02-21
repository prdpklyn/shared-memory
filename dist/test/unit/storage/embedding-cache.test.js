import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmbeddingCache, normalizeEmbeddingCacheKey } from '../../../src/storage/embedding-cache.js';
describe('EmbeddingCache', () => {
    afterEach(() => {
        vi.useRealTimers();
    });
    it('returns embedding on cache hit', () => {
        const cache = new EmbeddingCache({ maxSize: 10, ttlMs: 1000 });
        cache.set('hello', [1, 2, 3]);
        expect(cache.get('hello')).toEqual([1, 2, 3]);
    });
    it('returns null on cache miss', () => {
        const cache = new EmbeddingCache({ maxSize: 10, ttlMs: 1000 });
        expect(cache.get('missing')).toBeNull();
    });
    it('evicts least recently used item when full', () => {
        const cache = new EmbeddingCache({ maxSize: 2, ttlMs: 1000 });
        cache.set('a', [1]);
        cache.set('b', [2]);
        cache.set('c', [3]);
        expect(cache.get('a')).toBeNull();
        expect(cache.get('b')).toEqual([2]);
        expect(cache.get('c')).toEqual([3]);
    });
    it('expires entries using TTL', () => {
        vi.useFakeTimers();
        const cache = new EmbeddingCache({ maxSize: 2, ttlMs: 1000 });
        cache.set('a', [1, 2, 3]);
        vi.advanceTimersByTime(1001);
        expect(cache.get('a')).toBeNull();
        expect(cache.size()).toBe(0);
    });
    it('tracks hit and miss metrics', () => {
        const cache = new EmbeddingCache({ maxSize: 10, ttlMs: 1000 });
        cache.set('x', [9, 9]);
        cache.get('x');
        cache.get('x');
        cache.get('x');
        cache.get('missing-1');
        cache.get('missing-2');
        const stats = cache.hitRate();
        expect(stats.hits).toBe(3);
        expect(stats.misses).toBe(2);
        expect(stats.ratio).toBeCloseTo(0.6, 5);
    });
    it('replaces existing keys and clear resets metrics', () => {
        const cache = new EmbeddingCache({ maxSize: 10, ttlMs: 1000 });
        cache.set('x', [1]);
        cache.set('x', [2]);
        expect(cache.get('x')).toEqual([2]);
        cache.get('missing');
        cache.clear();
        expect(cache.size()).toBe(0);
        expect(cache.hitRate()).toEqual({ hits: 0, misses: 0, ratio: 0 });
    });
    it('normalizes semantically equivalent text keys', () => {
        const cache = new EmbeddingCache({ maxSize: 10, ttlMs: 1000 });
        cache.set('  Hello   WORLD  ', [4, 5]);
        expect(cache.get('hello world')).toEqual([4, 5]);
        expect(cache.size()).toBe(1);
        expect(normalizeEmbeddingCacheKey('  Hello   WORLD  ')).toBe('hello world');
    });
});
//# sourceMappingURL=embedding-cache.test.js.map