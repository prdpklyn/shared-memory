import { describe, expect, it, vi } from 'vitest';

import type { LLMClient } from '../../../src/compression/llm-client.js';
import { createTokenCounter } from '../../../src/core/token-counter.js';
import type { MemoryChunk, TierZeroIndex } from '../../../src/core/types.js';
import { EmbeddingCache } from '../../../src/storage/embedding-cache.js';
import type { MemoryStore } from '../../../src/storage/memory-store.js';
import { scoreChunks } from '../../../src/retrieval/relevance-scorer.js';
import { RetrievalPipeline, type RetrievalStore, type RetrievalVectorIndex } from '../../../src/retrieval/retrieval-pipeline.js';
import { TierZeroFilter } from '../../../src/retrieval/tier-zero-filter.js';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

function createChunk(
  id: string,
  content: string,
  decayScore: number,
  overrides: Partial<MemoryChunk> = {}
): MemoryChunk {
  return {
    id,
    memoryType: 'knowledge',
    tier: 2,
    topic: `topic-${id}`,
    cluster: 'REFERENCE',
    content,
    rawCharCount: content.length,
    compressedContent: null,
    compressedCharCount: null,
    compressionStatus: 'complete',
    compressionRetries: 0,
    compressionError: null,
    compressedAt: null,
    embeddingStatus: 'complete',
    accessCount: 0,
    decayScore,
    related: [],
    sourceIngester: 'unit-test',
    metadata: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastAccessedAt: null,
    ...overrides
  };
}

function createTierZero(topicEmbeddings: Record<string, number[]>): TierZeroIndex {
  return {
    id: 'tier-zero-index',
    content: 'tier0',
    topics: Object.keys(topicEmbeddings),
    topicEmbeddings,
    tokenEstimate: 5,
    updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

function createLlmClient(generateEmbeddingImpl: (text: string) => Promise<number[]>): LLMClient {
  return {
    compress: async () => 'desc: compressed',
    generateQuestions: async () => ['Q1'],
    answerFromContext: async () => 'A1',
    generateEmbedding: generateEmbeddingImpl
  };
}

function createTokenCounterForTests() {
  return createTokenCounter({
    model: 'unit-test-model',
    charsPerToken: 1,
    safetyMargin: 0
  });
}

describe('RetrievalPipeline', () => {
  it('returns Tier0 + Tier1 + Tier2 when prefilter allows Tier2 search', async () => {
    const tierZero = createTierZero({ topic: [1, 0] });
    const tierOneChunk = createChunk('t1', '1111', 1, { tier: 1 });
    const tierOne = [tierOneChunk];
    const tier2a = createChunk('a', 'aaaa', 10);
    const tier2b = createChunk('b', 'bbb', 5);
    const byId = new Map<string, MemoryChunk>([
      [tier2a.id, tier2a],
      [tier2b.id, tier2b]
    ]);

    const recordAccess = vi.fn(async (_id: string) => undefined);
    const recordAccessBatch = vi.fn(async (_ids: string[]) => undefined);
    const store: RetrievalStore = {
      getTierZeroIndex: vi.fn(async () => tierZero),
      getByTier: vi.fn(async (_tier: 0 | 1 | 2) => tierOne),
      getById: vi.fn(async (id: string) => byId.get(id) ?? null),
      getByIds: vi.fn(async (ids: string[]) => ids.map((id) => byId.get(id) ?? null).filter((chunk): chunk is MemoryChunk => chunk !== null)),
      recordAccess,
      recordAccessBatch
    };

    const search = vi.fn(async (_embedding: number[], _topK: number) => [
      { id: 'a', distance: 0.05 },
      { id: 'b', distance: 0.2 }
    ]);
    const vectorIndex: RetrievalVectorIndex = { search };

    const tierZeroFilter = new TierZeroFilter({
      store: {} as MemoryStore,
      embeddingCache: new EmbeddingCache({ maxSize: 10, ttlMs: 60_000 }),
      llmClient: createLlmClient(async () => [1, 0])
    });

    const pipeline = new RetrievalPipeline({
      store,
      vectorIndex,
      tierZeroFilter,
      relevanceScorer: scoreChunks,
      tokenCounter: createTokenCounterForTests(),
      config: { tier2TopK: 5, tier2MaxTokens: 100 }
    });

    const result = await pipeline.retrieve('find relevant memory');
    const expectedTokenEstimate =
      'tier0'.length + tierOneChunk.content.length + tier2a.content.length + tier2b.content.length;

    expect(result.tierZero).toEqual(tierZero);
    expect(result.tierOne).toEqual(tierOne);
    expect(result.tierTwo.map((chunk) => chunk.id)).toEqual(['a', 'b']);
    expect(result.totalTokenEstimate).toBe(expectedTokenEstimate);
    expect(search).toHaveBeenCalledTimes(1);
    expect(recordAccessBatch).toHaveBeenCalledTimes(1);
    expect(recordAccessBatch).toHaveBeenCalledWith(['a', 'b']);
    expect(recordAccess).not.toHaveBeenCalled();
  });

  it('returns Tier0 + Tier1 only and skips Tier2 search when prefilter says false', async () => {
    const tierZero = createTierZero({ unrelated: [0, 1] });
    const tierOne = [createChunk('t1', '1111', 1, { tier: 1 })];

    const store: RetrievalStore = {
      getTierZeroIndex: vi.fn(async () => tierZero),
      getByTier: vi.fn(async (_tier: 0 | 1 | 2) => tierOne),
      getById: vi.fn(async (_id: string) => null),
      getByIds: vi.fn(async (_ids: string[]) => []),
      recordAccess: vi.fn(async (_id: string) => undefined),
      recordAccessBatch: vi.fn(async (_ids: string[]) => undefined)
    };

    const search = vi.fn(async (_embedding: number[], _topK: number) => [{ id: 'x', distance: 0.1 }]);
    const vectorIndex: RetrievalVectorIndex = { search };

    const tierZeroFilter = new TierZeroFilter({
      store: {} as MemoryStore,
      embeddingCache: new EmbeddingCache({ maxSize: 10, ttlMs: 60_000 }),
      llmClient: createLlmClient(async () => [1, 0])
    });

    const pipeline = new RetrievalPipeline({
      store,
      vectorIndex,
      tierZeroFilter,
      relevanceScorer: scoreChunks,
      tokenCounter: createTokenCounterForTests(),
      config: { tier2TopK: 5, tier2MaxTokens: 100 }
    });

    const result = await pipeline.retrieve('unrelated query');

    expect(result.tierZero).toEqual(tierZero);
    expect(result.tierOne).toEqual(tierOne);
    expect(result.tierTwo).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    expect(store.getByIds).not.toHaveBeenCalled();
    expect(store.getById).not.toHaveBeenCalled();
    expect(store.recordAccess).not.toHaveBeenCalled();
    expect(store.recordAccessBatch).not.toHaveBeenCalled();
  });

  it('starts embedding, Tier0, and Tier1 loading before awaiting any single source', async () => {
    const tierZero = createTierZero({ unrelated: [0, 1] });
    const tierOne = [createChunk('t1', 'tier-one', 1, { tier: 1 })];

    let queryEmbeddingStarted = false;
    let tierZeroStarted = false;
    let tierOneStarted = false;

    const queryEmbeddingDeferred = createDeferred<number[]>();
    const tierZeroDeferred = createDeferred<TierZeroIndex>();
    const tierOneDeferred = createDeferred<MemoryChunk[]>();

    const store: RetrievalStore = {
      getTierZeroIndex: vi.fn(async () => {
        tierZeroStarted = true;
        return tierZeroDeferred.promise;
      }),
      getByTier: vi.fn(async (_tier: 0 | 1 | 2) => {
        tierOneStarted = true;
        return tierOneDeferred.promise;
      }),
      getById: vi.fn(async (_id: string) => null),
      getByIds: vi.fn(async (_ids: string[]) => []),
      recordAccess: vi.fn(async (_id: string) => undefined),
      recordAccessBatch: vi.fn(async (_ids: string[]) => undefined)
    };

    const vectorIndex: RetrievalVectorIndex = {
      search: vi.fn(async () => [])
    };

    const tierZeroFilter = new TierZeroFilter({
      store: {} as MemoryStore,
      embeddingCache: new EmbeddingCache({ maxSize: 10, ttlMs: 60_000 }),
      llmClient: createLlmClient(async () => {
        queryEmbeddingStarted = true;
        return queryEmbeddingDeferred.promise;
      })
    });

    const pipeline = new RetrievalPipeline({
      store,
      vectorIndex,
      tierZeroFilter,
      relevanceScorer: scoreChunks,
      tokenCounter: createTokenCounterForTests(),
      config: { tier2TopK: 5, tier2MaxTokens: 100 }
    });

    const retrievalPromise = pipeline.retrieve('parallel-check');
    await Promise.resolve();

    expect(queryEmbeddingStarted).toBe(true);
    expect(tierZeroStarted).toBe(true);
    expect(tierOneStarted).toBe(true);

    queryEmbeddingDeferred.resolve([1, 0]);
    tierZeroDeferred.resolve(tierZero);
    tierOneDeferred.resolve(tierOne);

    await retrievalPromise;
  });
});
