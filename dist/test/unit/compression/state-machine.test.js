import { describe, expect, it } from 'vitest';
import { COMPRESSION_STATUSES } from '../../../src/core/types.js';
import { InvalidTransitionError, getValidNextStates, transition } from '../../../src/compression/compression-state-machine.js';
function createChunk(status, retries = 0) {
    const now = new Date().toISOString();
    return {
        id: 'chunk-1',
        memoryType: 'profile',
        tier: 2,
        topic: 'topic',
        cluster: 'PERSONAL',
        content: 'raw-content',
        rawCharCount: 11,
        compressedContent: null,
        compressedCharCount: null,
        compressionStatus: status,
        compressionRetries: retries,
        compressionError: null,
        compressedAt: null,
        embeddingStatus: 'pending',
        accessCount: 0,
        decayScore: 1,
        related: [],
        sourceIngester: 'unit-test',
        metadata: {},
        createdAt: now,
        updatedAt: now,
        lastAccessedAt: null
    };
}
describe('compression-state-machine transition()', () => {
    it('allows every valid transition', () => {
        expect(transition(createChunk('pending'), 'compressing')).toBe('compressing');
        expect(transition(createChunk('compressing'), 'complete')).toBe('complete');
        expect(transition(createChunk('compressing', 2), 'retry_wait')).toBe('retry_wait');
        expect(transition(createChunk('compressing', 3), 'failed')).toBe('failed');
        expect(transition(createChunk('retry_wait'), 'pending')).toBe('pending');
    });
    it('rejects every explicitly invalid transition', () => {
        const invalidPairs = [
            { from: 'pending', to: 'complete' },
            { from: 'pending', to: 'failed' },
            { from: 'pending', to: 'retry_wait' },
            { from: 'retry_wait', to: 'compressing' },
            { from: 'retry_wait', to: 'complete' },
            { from: 'compressing', to: 'pending' }
        ];
        for (const pair of invalidPairs) {
            expect(() => transition(createChunk(pair.from), pair.to)).toThrow(InvalidTransitionError);
        }
    });
    it('rejects complete -> anything', () => {
        for (const status of COMPRESSION_STATUSES) {
            expect(() => transition(createChunk('complete'), status)).toThrow(InvalidTransitionError);
        }
    });
    it('rejects failed -> anything', () => {
        for (const status of COMPRESSION_STATUSES) {
            expect(() => transition(createChunk('failed'), status)).toThrow(InvalidTransitionError);
        }
    });
    it('enforces guard: compressing -> retry_wait fails at retries=3', () => {
        expect(() => transition(createChunk('compressing', 3), 'retry_wait')).toThrow(InvalidTransitionError);
    });
    it('enforces guard: compressing -> failed fails at retries=2', () => {
        expect(() => transition(createChunk('compressing', 2), 'failed')).toThrow(InvalidTransitionError);
    });
});
describe('compression-state-machine getValidNextStates()', () => {
    it('returns valid next states for known statuses', () => {
        expect(getValidNextStates('pending')).toEqual(['compressing']);
        expect(getValidNextStates('compressing')).toEqual(['complete', 'retry_wait', 'failed']);
        expect(getValidNextStates('complete')).toEqual([]);
    });
});
//# sourceMappingURL=state-machine.test.js.map