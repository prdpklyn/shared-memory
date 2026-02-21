import { describe, expect, it, vi } from 'vitest';

import type { LLMClient } from '../../../src/compression/llm-client.js';
import type { TierZeroIndex } from '../../../src/core/types.js';
import { EmbeddingCache } from '../../../src/storage/embedding-cache.js';
import type { MemoryStore } from '../../../src/storage/memory-store.js';
import { TierZeroFilter, cosineSimilarity } from '../../../src/retrieval/tier-zero-filter.js';

function createTierZero(topicEmbeddings: Record<string, number[]>): TierZeroIndex {
  return {
    id: 'tier-zero',
    content: 'tier-zero-summary',
    topics: Object.keys(topicEmbeddings),
    topicEmbeddings,
    tokenEstimate: 12,
    updatedAt: new Date().toISOString()
  };
}

function createFilter(overrides: Partial<LLMClient> = {}): {
  filter: TierZeroFilter;
  llmClient: LLMClient;
} {
  const llmClient: LLMClient = {
    compress: async () => 'desc: compressed',
    generateQuestions: async () => ['Q1'],
    answerFromContext: async () => 'A1',
    generateEmbedding: async () => [0.1, 0.2, 0.3],
    ...overrides
  };

  const filter = new TierZeroFilter({
    store: {} as MemoryStore,
    embeddingCache: new EmbeddingCache({ maxSize: 10, ttlMs: 60_000 }),
    llmClient
  });

  return { filter, llmClient };
}

describe('cosineSimilarity', () => {
  it('returns 1 for identical vectors', () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 10);
  });

  it('returns 0 for orthogonal vectors', () => {
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 10);
  });

  it('returns -1 for opposite vectors', () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 10);
  });

  it('throws on dimension mismatch', () => {
    expect(() => cosineSimilarity([1, 2], [1])).toThrow(/dimension mismatch/i);
  });
});

describe('TierZeroFilter', () => {
  it('returns true when query is similar to at least one topic embedding', () => {
    const { filter } = createFilter();
    const tierZero = createTierZero({
      unrelated: [0, 1, 0],
      relevant: [0.95, 0.05, 0]
    });

    expect(filter.shouldQueryTierTwo([1, 0, 0], tierZero)).toBe(true);
  });

  it('returns false when query is unrelated to all topics', () => {
    const { filter } = createFilter();
    const tierZero = createTierZero({
      topic1: [0, 1, 0],
      topic2: [0, 0, 1]
    });

    expect(filter.shouldQueryTierTwo([1, 0, 0], tierZero)).toBe(false);
  });

  it('uses embedding cache and only calls LLM once for repeated queries', async () => {
    const generateEmbedding = vi.fn(async (_query: string) => [0.4, 0.5, 0.6]);
    const { filter } = createFilter({ generateEmbedding });

    const first = await filter.getQueryEmbedding('repeat-query');
    const second = await filter.getQueryEmbedding('repeat-query');

    expect(first).toEqual([0.4, 0.5, 0.6]);
    expect(second).toEqual([0.4, 0.5, 0.6]);
    expect(generateEmbedding).toHaveBeenCalledTimes(1);
  });

  it('respects threshold boundaries', () => {
    const { filter } = createFilter();
    const query = [1, 0];
    const belowThresholdTierZero = createTierZero({
      topic: [0.29, Math.sqrt(1 - 0.29 * 0.29)]
    });
    const aboveThresholdTierZero = createTierZero({
      topic: [0.31, Math.sqrt(1 - 0.31 * 0.31)]
    });

    expect(filter.shouldQueryTierTwo(query, belowThresholdTierZero, 0.3)).toBe(false);
    expect(filter.shouldQueryTierTwo(query, aboveThresholdTierZero, 0.3)).toBe(true);
  });
});
