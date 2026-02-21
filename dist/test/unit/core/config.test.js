import { describe, expect, it } from 'vitest';
import { createConfig, DEFAULT_CONFIG } from '../../../src/core/config.js';
describe('config', () => {
    it('exposes the expected defaults', () => {
        expect(DEFAULT_CONFIG).toEqual({
            tokenCounter: {
                model: 'claude-sonnet-4-5',
                charsPerToken: 3.8,
                safetyMargin: 0.1
            },
            tierBudgets: {
                tier0MaxTokens: 50,
                tier1MaxTokens: 500
            },
            compressionWorker: {
                maxConcurrency: 3,
                rateLimitPauseMs: 60000,
                maxRetries: 3,
                staleTimeoutMs: 300000
            },
            rebalancer: {
                decayLambda: 0.1,
                rebalanceIntervalMs: 604800000
            },
            vectorIndex: {
                dimensions: 1536,
                rebuildAfterBatchSize: 10
            },
            embeddingCache: {
                maxSize: 200,
                ttlMs: 3600000
            },
            yaml: {
                indent: 2,
                lineWidth: 120
            }
        });
    });
    it('deep-merges overrides correctly', () => {
        const config = createConfig({
            tokenCounter: { charsPerToken: 2.5 },
            vectorIndex: { dimensions: 1024 }
        });
        expect(config.tokenCounter.charsPerToken).toBe(2.5);
        expect(config.tokenCounter.model).toBe(DEFAULT_CONFIG.tokenCounter.model);
        expect(config.vectorIndex.dimensions).toBe(1024);
        expect(config.vectorIndex.rebuildAfterBatchSize).toBe(DEFAULT_CONFIG.vectorIndex.rebuildAfterBatchSize);
    });
    it('does not clobber sibling nested keys when overriding a single nested key', () => {
        const config = createConfig({
            compressionWorker: { maxConcurrency: 8 }
        });
        expect(config.compressionWorker).toEqual({
            maxConcurrency: 8,
            rateLimitPauseMs: DEFAULT_CONFIG.compressionWorker.rateLimitPauseMs,
            maxRetries: DEFAULT_CONFIG.compressionWorker.maxRetries,
            staleTimeoutMs: DEFAULT_CONFIG.compressionWorker.staleTimeoutMs
        });
    });
});
//# sourceMappingURL=config.test.js.map