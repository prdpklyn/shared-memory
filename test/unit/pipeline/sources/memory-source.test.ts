import { describe, expect, it, vi } from 'vitest';

import { createTokenCounter } from '../../../../src/core/token-counter.js';
import type { MemoryChunk, TierZeroIndex } from '../../../../src/core/types.js';
import { MemorySource } from '../../../../src/pipeline/sources/memory-source.js';

function createChunk(id: string, overrides: Partial<MemoryChunk> = {}): MemoryChunk {
  const { pinned = false, ...rest } = overrides;
  return {
    id,
    memoryType: 'knowledge',
    tier: 2,
    pinned,
    scope: { level: 'global' },
    topic: `topic-${id}`,
    cluster: 'REFERENCE',
    content: `content-${id}`,
    rawCharCount: `content-${id}`.length,
    compressedContent: null,
    compressedCharCount: null,
    compressionStatus: 'complete',
    compressionRetries: 0,
    compressionError: null,
    compressedAt: null,
    embeddingStatus: 'complete',
    accessCount: 0,
    decayScore: 0.8,
    related: [],
    sourceIngester: 'unit-test',
    metadata: {},
    createdAt: '2026-03-22T00:00:00.000Z',
    updatedAt: '2026-03-22T00:00:00.000Z',
    lastAccessedAt: null,
    ...rest
  };
}

describe('MemorySource', () => {
  it('converts retrieval output into pipeline candidates', async () => {
    const tierZero: TierZeroIndex = {
      id: 'tier-zero',
      content: 'tier zero summary',
      topics: ['auth'],
      topicEmbeddings: { auth: [1, 0] },
      tokenEstimate: 5,
      updatedAt: '2026-03-22T00:00:00.000Z'
    };
    const tierOne = createChunk('tier-one', { tier: 1, scope: { level: 'project', projectId: 'repo-a' } });
    const tierTwo = createChunk('tier-two');

    const source = new MemorySource({
      retrievalPipeline: {
        retrieve: vi.fn(async () => ({
          tierZero,
          tierOne: [tierOne],
          tierTwo: [tierTwo],
          totalTokenEstimate: 20,
          retrievalLatencyMs: 12
        }))
      } as never,
      vectorIndex: {
        getEmbedding: vi.fn((id: string) => (id === 'tier-one' ? [1, 0] : [0.5, 0.5]))
      },
      tokenCounter: createTokenCounter({
        model: 'unit-test',
        charsPerToken: 1,
        safetyMargin: 0
      })
    });

    const candidates = await source.generate({
      query: 'auth summary',
      queryEmbedding: [1, 0],
      scope: { level: 'project', projectId: 'repo-a' },
      tokenBudget: 500,
      taskType: 'general'
    });

    expect(candidates).toHaveLength(3);
    expect(candidates[0]?.id).toBe('tier-zero');
    expect(candidates.find((candidate) => candidate.id === 'tier-one')?.signals.semanticSimilarity).toBeGreaterThan(0.9);
    expect(candidates.find((candidate) => candidate.id === 'tier-one')?.scope.projectId).toBe('repo-a');
  });
});
