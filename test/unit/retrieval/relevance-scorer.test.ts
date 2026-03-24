import { describe, expect, it } from 'vitest';

import { createTokenCounter } from '../../../src/core/token-counter.js';
import type { MemoryChunk } from '../../../src/core/types.js';
import { scoreChunks, topK, type ScoredChunk } from '../../../src/retrieval/relevance-scorer.js';

function createChunk(
  id: string,
  content: string,
  decayScore: number,
  overrides: Partial<MemoryChunk> = {}
): MemoryChunk {
  const { pinned = false, ...rest } = overrides;
  return {
    id,
    memoryType: 'knowledge',
    tier: 2,
    pinned,
    scope: { level: 'global' },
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
    ...rest
  };
}

describe('scoreChunks', () => {
  it('ranks chunk with higher embedding similarity above lower similarity', () => {
    const query = [1, 0];
    const highSimilarity = createChunk('high', 'high', 1);
    const lowSimilarity = createChunk('low', 'low', 1);
    const embeddings = new Map<string, number[]>([
      ['high', [1, 0]],
      ['low', [0, 1]]
    ]);

    const scored = scoreChunks([lowSimilarity, highSimilarity], query, embeddings);

    expect(scored[0]?.chunk.id).toBe('high');
    expect(scored[0]?.score).toBeGreaterThan(scored[1]?.score ?? Number.POSITIVE_INFINITY);
  });

  it('uses access weight as tie-breaker when embedding similarity is the same', () => {
    const query = [1, 0];
    const highAccess = createChunk('high-access', 'chunk-a', 10);
    const lowAccess = createChunk('low-access', 'chunk-b', 2);
    const embeddings = new Map<string, number[]>([
      ['high-access', [1, 0]],
      ['low-access', [1, 0]]
    ]);

    const scored = scoreChunks([lowAccess, highAccess], query, embeddings);

    expect(scored[0]?.chunk.id).toBe('high-access');
    expect(scored[0]?.accessWeight).toBeGreaterThan(scored[1]?.accessWeight ?? Number.POSITIVE_INFINITY);
  });

  it('returns empty array for empty input', () => {
    const scored = scoreChunks([], [1, 0], new Map<string, number[]>());
    expect(scored).toEqual([]);
  });

  it('supports configurable scoring weights', () => {
    const query = [1, 0];
    const highSimilarity = createChunk('high-sim', 'chunk-a', 1);
    const highAccess = createChunk('high-access', 'chunk-b', 10);
    const embeddings = new Map<string, number[]>([
      ['high-sim', [1, 0]],
      ['high-access', [0.6, 0.8]]
    ]);

    const similarityWeighted = scoreChunks(
      [highAccess, highSimilarity],
      query,
      embeddings,
      { semanticSimilarity: 0.7, accessDecay: 0.3 }
    );
    const accessWeighted = scoreChunks(
      [highAccess, highSimilarity],
      query,
      embeddings,
      { semanticSimilarity: 0.2, accessDecay: 0.8 }
    );

    expect(similarityWeighted[0]?.chunk.id).toBe('high-sim');
    expect(accessWeighted[0]?.chunk.id).toBe('high-access');
  });
});

describe('topK', () => {
  const tokenCounter = createTokenCounter({
    model: 'unit-test-model',
    charsPerToken: 1,
    safetyMargin: 0
  });

  function scoredChunk(chunk: MemoryChunk, score: number): ScoredChunk {
    return {
      chunk,
      score,
      embeddingSimilarity: score,
      accessWeight: 0
    };
  }

  it('respects token budget and returns only chunks that fit', () => {
    const chunks: ScoredChunk[] = [
      scoredChunk(createChunk('a', 'aaaa', 1), 0.9),
      scoredChunk(createChunk('b', 'bbbb', 1), 0.8),
      scoredChunk(createChunk('c', 'cccc', 1), 0.7)
    ];

    const selected = topK(chunks, 3, 8, tokenCounter);
    const selectedTokens = selected.reduce(
      (sum, item) => sum + tokenCounter.estimateTokens(item.chunk.content),
      0
    );

    expect(selected.map((item) => item.chunk.id)).toEqual(['a', 'b']);
    expect(selectedTokens).toBeLessThanOrEqual(8);
  });

  it('returns empty array when max token budget is zero', () => {
    const chunks: ScoredChunk[] = [scoredChunk(createChunk('a', 'aaaa', 1), 0.9)];
    expect(topK(chunks, 1, 0, tokenCounter)).toEqual([]);
  });
});
