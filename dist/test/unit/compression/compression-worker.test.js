import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FidelityValidator } from '../../../src/compression/fidelity-validator.js';
import { RateLimitError } from '../../../src/compression/llm-client.js';
import { CompressionWorker } from '../../../src/compression/compression-worker.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';
import { VectorIndex } from '../../../src/storage/vector-index.js';
const VALID_COMPRESSED_YAML = [
    'desc: "compressed summary"',
    'cfg: "retains key constraints"',
    'impl: "keeps procedural details"',
    'spec: "keeps factual details"'
].join('\n');
const BASE_CONFIG = {
    maxConcurrency: 1,
    rateLimitPauseMs: 60_000,
    maxRetries: 3,
    staleTimeoutMs: 5 * 60 * 1000,
    pollIntervalMs: 10
};
function createHarness() {
    const db = new Database(':memory:');
    runMigrations(db);
    return {
        db,
        store: new MemoryStore(db),
        vectorIndex: new VectorIndex(db, {
            dimensions: 3,
            rebuildAfterBatchSize: 10
        })
    };
}
function createChunkInput(overrides = {}) {
    return {
        memoryType: 'profile',
        tier: 2,
        topic: 'topic',
        cluster: 'PERSONAL',
        content: 'chunk-content',
        rawCharCount: 12,
        compressionStatus: 'failed',
        compressionRetries: 10,
        compressionError: 'ignored',
        embeddingStatus: 'failed',
        accessCount: 7,
        decayScore: 1,
        related: [],
        sourceIngester: 'unit-test',
        metadata: {},
        lastAccessedAt: null,
        ...overrides
    };
}
function createLLMClient(overrides = {}) {
    return {
        compress: async (_content, _memoryType) => VALID_COMPRESSED_YAML,
        generateQuestions: async (_content, _count) => ['Q1'],
        answerFromContext: async (_question, _context) => 'A1',
        generateEmbedding: async (_text) => [0.1, 0.2, 0.3],
        ...overrides
    };
}
async function waitForCondition(check, timeoutMs = 500) {
    const start = Date.now();
    while (!check()) {
        if (Date.now() - start > timeoutMs) {
            throw new Error('Timed out waiting for condition');
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}
describe('CompressionWorker', () => {
    const harnesses = [];
    afterEach(async () => {
        for (const harness of harnesses) {
            harness.db.close();
        }
        harnesses.length = 0;
    });
    it('processes pending chunk to complete on happy path', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const chunk = harness.store.insertRaw(createChunkInput({ content: 'happy-path' }));
        const llmClient = createLLMClient();
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const pendingSpy = vi.spyOn(harness.store, 'getPendingCompression');
        const result = await worker.processOnce();
        const updated = harness.store.getById(chunk.id);
        expect(result).toEqual({ processed: 1, failed: 0 });
        expect(pendingSpy).toHaveBeenCalledWith(BASE_CONFIG.maxConcurrency);
        expect(updated?.compressionStatus).toBe('complete');
        expect(updated?.compressedContent).toContain('desc:');
        expect(harness.vectorIndex.count()).toBe(1);
    });
    it('returns zero work when there are no pending chunks', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const llmClient = createLLMClient();
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        await expect(worker.processOnce()).resolves.toEqual({ processed: 0, failed: 0 });
    });
    it('pauses pool on RateLimitError and leaves pending chunks as pending', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const first = harness.store.insertRaw(createChunkInput({ topic: 'first' }));
        const second = harness.store.insertRaw(createChunkInput({ topic: 'second' }));
        let compressCalls = 0;
        const llmClient = createLLMClient({
            compress: async () => {
                compressCalls += 1;
                throw new RateLimitError('too many requests', 1_000);
            }
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const firstPass = await worker.processOnce();
        const firstChunk = harness.store.getById(first.id);
        const secondChunk = harness.store.getById(second.id);
        expect(firstPass).toEqual({ processed: 0, failed: 0 });
        expect(firstChunk?.compressionStatus).toBe('pending');
        expect(secondChunk?.compressionStatus).toBe('pending');
        const secondPass = await worker.processOnce();
        expect(secondPass).toEqual({ processed: 0, failed: 0 });
        expect(compressCalls).toBe(1);
    });
    it('handles rate-limit recovery when chunk cannot be reloaded', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        harness.store.insertRaw(createChunkInput({ topic: 'rl-missing' }));
        const llmClient = createLLMClient({
            compress: async () => {
                throw new RateLimitError('too many requests', 1_000);
            }
        });
        const originalUpdate = MemoryStore.prototype.updateCompressionStatus.bind(harness.store);
        const originalGetById = harness.store.getById.bind(harness.store);
        let returnNullOnce = false;
        vi.spyOn(harness.store, 'updateCompressionStatus').mockImplementation((id, status, error) => {
            originalUpdate(id, status, error);
            if (status === 'compressing') {
                returnNullOnce = true;
            }
        });
        vi.spyOn(harness.store, 'getById').mockImplementation((id) => {
            if (returnNullOnce) {
                returnNullOnce = false;
                return null;
            }
            return originalGetById(id);
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        await expect(worker.processOnce()).resolves.toEqual({ processed: 0, failed: 0 });
    });
    it('moves chunk to retry_wait and increments retries on non-rate-limit failure', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const chunk = harness.store.insertRaw(createChunkInput({ topic: 'retry-case' }));
        const llmClient = createLLMClient({
            compress: async () => {
                throw new Error('transient failure');
            }
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const result = await worker.processOnce();
        const updated = harness.store.getById(chunk.id);
        expect(result).toEqual({ processed: 0, failed: 1 });
        expect(updated?.compressionStatus).toBe('retry_wait');
        expect(updated?.compressionRetries).toBe(1);
    });
    it('handles non-rate-limit failures when chunk disappears before retry state update', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const chunk = harness.store.insertRaw(createChunkInput({ topic: 'missing-after-failure' }));
        const llmClient = createLLMClient({
            compress: async () => {
                throw new Error('transient failure');
            }
        });
        const originalGetById = harness.store.getById.bind(harness.store);
        const originalIncrement = MemoryStore.prototype.incrementRetries.bind(harness.store);
        let returnNullOnce = false;
        vi.spyOn(harness.store, 'incrementRetries').mockImplementation((id) => {
            originalIncrement(id);
            returnNullOnce = true;
        });
        vi.spyOn(harness.store, 'getById').mockImplementation((id) => {
            if (returnNullOnce) {
                returnNullOnce = false;
                return null;
            }
            return originalGetById(id);
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        await expect(worker.processOnce()).resolves.toEqual({ processed: 0, failed: 1 });
        expect(harness.store.getById(chunk.id)?.compressionRetries).toBe(1);
    });
    it('treats invalid YAML compression output as failure path', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const chunk = harness.store.insertRaw(createChunkInput({ topic: 'yaml-fail' }));
        const llmClient = createLLMClient({
            compress: async () => 'not: [valid'
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const result = await worker.processOnce();
        const updated = harness.store.getById(chunk.id);
        expect(result).toEqual({ processed: 0, failed: 1 });
        expect(updated?.compressionStatus).toBe('retry_wait');
    });
    it('moves chunk to failed when max retries threshold is reached', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const chunk = harness.store.insertRaw(createChunkInput({ topic: 'max-retry' }));
        harness.store.incrementRetries(chunk.id);
        harness.store.incrementRetries(chunk.id);
        const llmClient = createLLMClient({
            compress: async () => {
                throw new Error('persistent failure');
            }
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const result = await worker.processOnce();
        const updated = harness.store.getById(chunk.id);
        expect(result).toEqual({ processed: 0, failed: 1 });
        expect(updated?.compressionStatus).toBe('failed');
        expect(updated?.compressionRetries).toBe(3);
    });
    it('recovers stale compressing chunks back to pending', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const chunk = harness.store.insertRaw(createChunkInput({ topic: 'stale' }));
        harness.store.updateCompressionStatus(chunk.id, 'compressing');
        const staleTimestamp = new Date(Date.now() - 6 * 60 * 1000).toISOString();
        harness.db.prepare('UPDATE memory_chunks SET updated_at = ? WHERE id = ?').run(staleTimestamp, chunk.id);
        const llmClient = createLLMClient();
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const recovered = await worker.recoverStale();
        const updated = harness.store.getById(chunk.id);
        expect(recovered).toBe(1);
        expect(updated?.compressionStatus).toBe('pending');
    });
    it('processes Tier 1 chunks before Tier 2 chunks based on store priority order', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const tierTwo = harness.store.insertRaw(createChunkInput({ topic: 'tier-2', tier: 2, content: 'tier-two-content' }));
        const tierOne = harness.store.insertRaw(createChunkInput({ topic: 'tier-1', tier: 1, content: 'tier-one-content' }));
        const compressOrder = [];
        const llmClient = createLLMClient({
            compress: async (content) => {
                compressOrder.push(content);
                return VALID_COMPRESSED_YAML;
            }
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: {
                ...BASE_CONFIG,
                maxConcurrency: 1
            }
        });
        await worker.processOnce();
        expect(compressOrder[0]).toBe('tier-one-content');
        expect(harness.store.getById(tierOne.id)?.compressionStatus).toBe('complete');
        expect(harness.store.getById(tierTwo.id)?.compressionStatus).toBe('pending');
    });
    it('calls recoverStale on startup before polling loop', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const llmClient = createLLMClient();
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const recoverSpy = vi.spyOn(worker, 'recoverStale');
        worker.start();
        await waitForCondition(() => recoverSpy.mock.calls.length > 0);
        await worker.stop();
        expect(recoverSpy).toHaveBeenCalledTimes(1);
    });
    it('start is idempotent when called multiple times', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const llmClient = createLLMClient();
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: BASE_CONFIG
        });
        const recoverSpy = vi.spyOn(worker, 'recoverStale');
        worker.start();
        worker.start();
        await waitForCondition(() => recoverSpy.mock.calls.length > 0);
        await worker.stop();
        expect(recoverSpy).toHaveBeenCalledTimes(1);
    });
    it('stop waits for in-flight work and does not start new work after shutdown', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        const first = harness.store.insertRaw(createChunkInput({ topic: 'first', content: 'first-content' }));
        const second = harness.store.insertRaw(createChunkInput({ topic: 'second', content: 'second-content' }));
        let releaseFirst = () => {
            throw new Error('releaseFirst callback was not initialized');
        };
        let compressCalls = 0;
        const llmClient = createLLMClient({
            compress: async () => {
                compressCalls += 1;
                if (compressCalls === 1) {
                    await new Promise((resolve) => {
                        releaseFirst = resolve;
                    });
                }
                return VALID_COMPRESSED_YAML;
            }
        });
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: {
                ...BASE_CONFIG,
                maxConcurrency: 1,
                pollIntervalMs: 5
            }
        });
        worker.start();
        await waitForCondition(() => compressCalls >= 1);
        const stopPromise = worker.stop();
        releaseFirst();
        await stopPromise;
        expect(compressCalls).toBe(1);
        expect(harness.store.getById(first.id)?.compressionStatus).toBe('complete');
        expect(harness.store.getById(second.id)?.compressionStatus).toBe('pending');
    });
    it('triggers vector index rebuild after large batch when needed', async () => {
        const harness = createHarness();
        harnesses.push(harness);
        for (let index = 0; index < 11; index += 1) {
            harness.store.insertRaw(createChunkInput({
                topic: `chunk-${index}`,
                content: `content-${index}`
            }));
        }
        const llmClient = createLLMClient();
        const worker = new CompressionWorker({
            store: harness.store,
            llmClient,
            validator: new FidelityValidator(llmClient),
            vectorIndex: harness.vectorIndex,
            config: {
                ...BASE_CONFIG,
                maxConcurrency: 11
            }
        });
        const rebuildSpy = vi.spyOn(harness.vectorIndex, 'rebuild');
        const result = await worker.processOnce();
        expect(result).toEqual({ processed: 11, failed: 0 });
        expect(rebuildSpy).toHaveBeenCalledTimes(1);
    });
});
//# sourceMappingURL=compression-worker.test.js.map