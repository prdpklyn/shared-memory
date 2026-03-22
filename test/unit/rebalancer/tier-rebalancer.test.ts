import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTokenCounter } from '../../../src/core/token-counter.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';
import { TierRebalancer, type RebalancerVectorIndex } from '../../../src/rebalancer/tier-rebalancer.js';

type MemoryChunkInput = Parameters<MemoryStore['insertRaw']>[0];

type Harness = {
  db: Database.Database;
  store: MemoryStore;
  vectorIndex: RebalancerVectorIndex;
  rebuildSpy: ReturnType<typeof vi.fn>;
  removeSpy: ReturnType<typeof vi.fn>;
};

function createHarness(): Harness {
  const db = new Database(':memory:');
  runMigrations(db);

  const rebuildSpy = vi.fn();
  const removeSpy = vi.fn();
  const vectorIndex: RebalancerVectorIndex = {
    remove: removeSpy,
    rebuild: rebuildSpy
  };

  return {
    db,
    store: new MemoryStore(db),
    vectorIndex,
    rebuildSpy,
    removeSpy
  };
}

function createChunkInput(overrides: Partial<MemoryChunkInput> = {}): MemoryChunkInput {
  return {
    memoryType: 'knowledge',
    tier: 2,
    scope: { level: 'global' },
    topic: 'default-topic',
    cluster: 'REFERENCE',
    content: 'xxxxxxxxxx',
    rawCharCount: 10,
    compressionStatus: 'complete',
    compressionRetries: 0,
    compressionError: null,
    embeddingStatus: 'complete',
    accessCount: 0,
    decayScore: 1,
    related: [],
    sourceIngester: 'unit-test',
    metadata: {},
    lastAccessedAt: '2026-02-01T00:00:00.000Z',
    ...overrides
  };
}

function createRebalancer(
  harness: Harness,
  tier1MaxTokens: number,
  nowIso = '2026-02-01T00:00:00.000Z'
): TierRebalancer {
  return new TierRebalancer({
    store: harness.store,
    tokenCounter: createTokenCounter({
      model: 'unit-test-model',
      charsPerToken: 1,
      safetyMargin: 0
    }),
    vectorIndex: harness.vectorIndex,
    decayLambda: 0.1,
    tierBudgets: { tier1MaxTokens },
    nowProvider: () => new Date(nowIso)
  });
}

function seedAccessPattern(
  harness: Harness,
  chunkId: string,
  accessCount: number,
  lastAccessedAt: string
): void {
  harness.db.prepare<[number, string, string, string]>(
    `
    UPDATE memory_chunks
    SET access_count = ?,
        last_accessed_at = ?,
        updated_at = ?
    WHERE id = ?
    `
  ).run(accessCount, lastAccessedAt, lastAccessedAt, chunkId);
}

describe('TierRebalancer', () => {
  const harnesses: Harness[] = [];

  afterEach(() => {
    for (const harness of harnesses) {
      harness.db.close();
    }
    harnesses.length = 0;
  });

  it('promotes the top decay-score chunks to Tier 1 within budget', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const inserted: Array<{ id: string; accessCount: number }> = [];
    for (let index = 0; index < 10; index += 1) {
      const accessCount = 100 - index;
      const chunk = harness.store.insertRaw(
        createChunkInput({
          topic: `topic-${index}`,
          accessCount,
          content: 'abcdefghij',
          rawCharCount: 10,
          tier: 2
        })
      );
      seedAccessPattern(harness, chunk.id, accessCount, '2026-01-31T00:00:00.000Z');
      inserted.push({ id: chunk.id, accessCount });
    }

    const rebalancer = createRebalancer(harness, 50);
    const result = await rebalancer.rebalance();

    const expectedTierOneIds = inserted
      .sort((left, right) => right.accessCount - left.accessCount)
      .slice(0, 5)
      .map((entry) => entry.id)
      .sort((left, right) => left.localeCompare(right));

    const actualTierOneIds = harness.store
      .getByTier(1)
      .map((chunk) => chunk.id)
      .sort((left, right) => left.localeCompare(right));

    expect(actualTierOneIds).toEqual(expectedTierOneIds);
    expect(result).toEqual({
      promotions: 5,
      demotions: 0,
      unchanged: 5,
      archived: 0,
      newTier1TokenEstimate: 50
    });
    expect(harness.rebuildSpy).toHaveBeenCalledTimes(1);
    expect(harness.removeSpy).not.toHaveBeenCalled();
  });

  it('handles promotion and demotion in the same run', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const lowTierOne = harness.store.insertRaw(
      createChunkInput({
        topic: 'low-tier-one',
        tier: 1,
        accessCount: 1,
        lastAccessedAt: '2025-01-01T00:00:00.000Z'
      })
    );
    const highTierTwo = harness.store.insertRaw(
      createChunkInput({
        topic: 'high-tier-two',
        tier: 2,
        accessCount: 80,
        lastAccessedAt: '2026-01-31T00:00:00.000Z'
      })
    );
    seedAccessPattern(harness, lowTierOne.id, 1, '2025-01-01T00:00:00.000Z');
    seedAccessPattern(harness, highTierTwo.id, 80, '2026-01-31T00:00:00.000Z');

    const rebalancer = createRebalancer(harness, 10);
    const result = await rebalancer.rebalance();

    expect(harness.store.getById(highTierTwo.id)?.tier).toBe(1);
    expect(harness.store.getById(lowTierOne.id)?.tier).toBe(2);
    expect(result.promotions).toBe(1);
    expect(result.demotions).toBe(1);
    expect(result.archived).toBe(0);
  });

  it('enforces Tier 1 token budget and keeps overflow chunks in Tier 2', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const high = harness.store.insertRaw(createChunkInput({ topic: 'high', content: 'aaaaaa', rawCharCount: 6, accessCount: 30 }));
    const medium = harness.store.insertRaw(createChunkInput({ topic: 'medium', content: 'bbbbbb', rawCharCount: 6, accessCount: 20 }));
    const overflow = harness.store.insertRaw(createChunkInput({ topic: 'overflow', content: 'cccccc', rawCharCount: 6, accessCount: 10 }));
    seedAccessPattern(harness, high.id, 30, '2026-01-31T00:00:00.000Z');
    seedAccessPattern(harness, medium.id, 20, '2026-01-31T00:00:00.000Z');
    seedAccessPattern(harness, overflow.id, 10, '2026-01-31T00:00:00.000Z');

    const rebalancer = createRebalancer(harness, 12);
    const result = await rebalancer.rebalance();

    expect(harness.store.getById(high.id)?.tier).toBe(1);
    expect(harness.store.getById(medium.id)?.tier).toBe(1);
    expect(harness.store.getById(overflow.id)?.tier).toBe(2);
    expect(result.newTier1TokenEstimate).toBe(12);
    expect(result.archived).toBe(0);
  });

  it('rolls back all writes when phase 2 fails mid-transaction', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const demoted = harness.store.insertRaw(
      createChunkInput({
        topic: 'demoted',
        tier: 1,
        accessCount: 1,
        decayScore: 1,
        lastAccessedAt: '2020-01-01T00:00:00.000Z'
      })
    );
    const promoted = harness.store.insertRaw(
      createChunkInput({
        topic: 'promoted',
        tier: 2,
        accessCount: 50,
        decayScore: 1,
        lastAccessedAt: '2026-01-31T00:00:00.000Z'
      })
    );
    seedAccessPattern(harness, demoted.id, 1, '2020-01-01T00:00:00.000Z');
    seedAccessPattern(harness, promoted.id, 50, '2026-01-31T00:00:00.000Z');

    const beforePromoted = harness.store.getById(promoted.id);
    const beforeDemoted = harness.store.getById(demoted.id);
    expect(beforePromoted?.tier).toBe(2);
    expect(beforeDemoted?.tier).toBe(1);
    expect(beforePromoted?.decayScore).toBe(1);
    expect(beforeDemoted?.decayScore).toBe(1);

    const upsertSpy = vi
      .spyOn(harness.store, 'upsertTierZeroIndex')
      .mockImplementation(() => {
        throw new Error('forced phase-2 failure');
      });

    const rebalancer = createRebalancer(harness, 10);
    await expect(rebalancer.rebalance()).rejects.toThrow(/forced phase-2 failure/);

    const afterPromoted = harness.store.getById(promoted.id);
    const afterDemoted = harness.store.getById(demoted.id);
    expect(afterPromoted?.tier).toBe(2);
    expect(afterDemoted?.tier).toBe(1);
    expect(afterPromoted?.decayScore).toBe(1);
    expect(afterDemoted?.decayScore).toBe(1);
    expect(harness.rebuildSpy).not.toHaveBeenCalled();

    upsertSpy.mockRestore();
  });

  it('marks promoted chunks for recompression and calls vector index rebuild', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const demoted = harness.store.insertRaw(
      createChunkInput({
        topic: 'demoted',
        tier: 1,
        accessCount: 1,
        lastAccessedAt: '2020-01-01T00:00:00.000Z'
      })
    );
    const promoted = harness.store.insertRaw(
      createChunkInput({
        topic: 'promoted',
        tier: 2,
        accessCount: 80,
        lastAccessedAt: '2026-01-31T00:00:00.000Z'
      })
    );
    seedAccessPattern(harness, demoted.id, 1, '2020-01-01T00:00:00.000Z');
    seedAccessPattern(harness, promoted.id, 80, '2026-01-31T00:00:00.000Z');

    harness.db.prepare<[string]>(`UPDATE memory_chunks SET compression_status = 'complete' WHERE id = ?`).run(
      promoted.id
    );

    const rebalancer = createRebalancer(harness, 10);
    await rebalancer.rebalance();

    expect(harness.store.getById(promoted.id)?.tier).toBe(1);
    expect(harness.store.getById(promoted.id)?.compressionStatus).toBe('pending');
    expect(harness.store.getById(demoted.id)?.tier).toBe(2);
    expect(harness.rebuildSpy).toHaveBeenCalledTimes(1);
    expect(harness.removeSpy).not.toHaveBeenCalled();
  });

  it('dryRun returns a result without mutating database state', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const demoted = harness.store.insertRaw(
      createChunkInput({
        topic: 'demoted',
        tier: 1,
        accessCount: 1,
        decayScore: 1,
        lastAccessedAt: '2020-01-01T00:00:00.000Z'
      })
    );
    const promoted = harness.store.insertRaw(
      createChunkInput({
        topic: 'promoted',
        tier: 2,
        accessCount: 80,
        decayScore: 1,
        lastAccessedAt: '2026-01-31T00:00:00.000Z'
      })
    );
    seedAccessPattern(harness, demoted.id, 1, '2020-01-01T00:00:00.000Z');
    seedAccessPattern(harness, promoted.id, 80, '2026-01-31T00:00:00.000Z');

    const beforePromoted = harness.store.getById(promoted.id);
    const beforeDemoted = harness.store.getById(demoted.id);
    const beforeTierZero = harness.store.getTierZeroIndex();

    const rebalancer = createRebalancer(harness, 10);
    const result = await rebalancer.dryRun();

    const afterPromoted = harness.store.getById(promoted.id);
    const afterDemoted = harness.store.getById(demoted.id);
    const afterTierZero = harness.store.getTierZeroIndex();

    expect(result.promotions).toBe(1);
    expect(result.demotions).toBe(1);
    expect(result.archived).toBe(0);
    expect(afterPromoted).toEqual(beforePromoted);
    expect(afterDemoted).toEqual(beforeDemoted);
    expect(afterTierZero).toEqual(beforeTierZero);
    expect(harness.rebuildSpy).not.toHaveBeenCalled();
  });

  it('handles empty databases without errors', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const rebalancer = createRebalancer(harness, 10);
    const result = await rebalancer.rebalance();

    expect(result).toEqual({
      promotions: 0,
      demotions: 0,
      unchanged: 0,
      archived: 0,
      newTier1TokenEstimate: 0
    });
    expect(harness.rebuildSpy).toHaveBeenCalledTimes(1);
  });

  it('archives stale zero-access chunks with very low decay and removes them from the vector index', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    const archiveCandidate = harness.store.insertRaw(
      createChunkInput({
        topic: 'archive-me',
        tier: 2,
        accessCount: 0,
        decayScore: 1,
        lastAccessedAt: null
      })
    );
    harness.db.prepare<[string, string, string]>(
      `
      UPDATE memory_chunks
      SET created_at = ?,
          updated_at = ?
      WHERE id = ?
      `
    ).run('2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z', archiveCandidate.id);

    const activeChunk = harness.store.insertRaw(
      createChunkInput({
        topic: 'keep-me',
        tier: 2,
        accessCount: 20,
        lastAccessedAt: '2026-01-31T00:00:00.000Z'
      })
    );
    seedAccessPattern(harness, activeChunk.id, 20, '2026-01-31T00:00:00.000Z');

    const rebalancer = createRebalancer(harness, 50, '2026-03-22T00:00:00.000Z');
    const result = await rebalancer.rebalance();

    expect(result.archived).toBe(1);
    expect(harness.store.getById(archiveCandidate.id)).toBeNull();
    expect(harness.store.countArchived()).toBe(1);
    expect(harness.store.listArchived(10)[0]?.id).toBe(archiveCandidate.id);
    expect(harness.removeSpy).toHaveBeenCalledWith(archiveCandidate.id);
    expect(harness.store.getById(activeChunk.id)?.tier).toBe(1);
  });

  it('validates constructor arguments for decay and budget inputs', () => {
    const harness = createHarness();
    harnesses.push(harness);

    expect(
      () =>
        new TierRebalancer({
          store: harness.store,
          tokenCounter: createTokenCounter({
            model: 'x',
            charsPerToken: 1,
            safetyMargin: 0
          }),
          vectorIndex: harness.vectorIndex,
          decayLambda: -1,
          tierBudgets: { tier1MaxTokens: 10 }
        })
    ).toThrow(/decayLambda/);

    expect(
      () =>
        new TierRebalancer({
          store: harness.store,
          tokenCounter: createTokenCounter({
            model: 'x',
            charsPerToken: 1,
            safetyMargin: 0
          }),
          vectorIndex: harness.vectorIndex,
          decayLambda: 0.1,
          tierBudgets: { tier1MaxTokens: -5 }
        })
    ).toThrow(/tier1MaxTokens/);
  });

  it('reuses previous embedding dimensions for new tier-zero topics', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.db.exec('BEGIN TRANSACTION');
    harness.store.upsertTierZeroIndex({
      id: 'tier-zero-index',
      content: 'old',
      topics: ['existing'],
      topicEmbeddings: {
        existing: [0.1, 0.2, 0.3]
      },
      tokenEstimate: 1,
      updatedAt: '2026-01-01T00:00:00.000Z'
    });
    harness.db.exec('COMMIT');

    const chunk = harness.store.insertRaw(
      createChunkInput({
        topic: 'new-topic',
        tier: 2,
        accessCount: 50,
        lastAccessedAt: '2026-01-31T00:00:00.000Z'
      })
    );
    seedAccessPattern(harness, chunk.id, 50, '2026-01-31T00:00:00.000Z');

    const rebalancer = createRebalancer(harness, 100);
    await rebalancer.rebalance();

    const index = harness.store.getTierZeroIndex();
    expect(index?.topicEmbeddings['new-topic']).toEqual([0, 0, 0]);
  });
});
