import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import type { Tier, TierZeroIndex } from '../../../src/core/types.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';

type MemoryChunkInput = Parameters<MemoryStore['insertRaw']>[0];

type DbHarness = {
  db: Database.Database;
  store: MemoryStore;
};

function createHarness(): DbHarness {
  const db = new Database(':memory:');
  runMigrations(db);
  return {
    db,
    store: new MemoryStore(db)
  };
}

function createChunkInput(overrides: Partial<MemoryChunkInput> = {}): MemoryChunkInput {
  return {
    memoryType: 'profile',
    tier: 2,
    scope: { level: 'global' },
    topic: 'topic-default',
    cluster: 'PERSONAL',
    content: 'chunk content',
    rawCharCount: 13,
    compressionStatus: 'failed',
    compressionRetries: 999,
    compressionError: 'should be overwritten',
    embeddingStatus: 'failed',
    accessCount: 88,
    decayScore: 1,
    related: ['rel-1'],
    sourceIngester: 'unit-test',
    metadata: { from: 'test' },
    lastAccessedAt: new Date(0).toISOString(),
    ...overrides
  };
}

describe('MemoryStore', () => {
  const harnesses: DbHarness[] = [];

  afterEach(() => {
    for (const harness of harnesses) {
      harness.db.close();
    }
    harnesses.length = 0;
  });

  it('supports CRUD for a chunk', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const inserted = harness.store.insertRaw(createChunkInput({ topic: 'alpha', tier: 1 }));
    const fetched = harness.store.getById(inserted.id);

    expect(fetched).not.toBeNull();
    expect(fetched?.id).toBe(inserted.id);
    expect(fetched?.topic).toBe('alpha');
    expect(fetched?.tier).toBe(1);
    expect(fetched?.scope).toEqual({ level: 'global', projectId: undefined, sessionId: undefined });
    expect(fetched?.compressionStatus).toBe('pending');
    expect(fetched?.compressionRetries).toBe(0);
    expect(fetched?.compressionError).toBeNull();
    expect(fetched?.compressedContent).toBeNull();
  });

  it('returns null for unknown chunk IDs', () => {
    const harness = createHarness();
    harnesses.push(harness);
    expect(harness.store.getById('missing-id')).toBeNull();
  });

  it('enforces valid compression transition and completes compression', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    harness.store.updateCompressionStatus(chunk.id, 'compressing');
    harness.store.updateCompressed(chunk.id, 'compressed', 10);

    const updated = harness.store.getById(chunk.id);
    expect(updated?.compressionStatus).toBe('complete');
    expect(updated?.compressedContent).toBe('compressed');
    expect(updated?.compressedCharCount).toBe(10);
    expect(updated?.compressedAt).not.toBeNull();
  });

  it('throws on invalid compression transition', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    expect(() => harness.store.updateCompressionStatus(chunk.id, 'complete')).toThrow(
      /Invalid compression status transition/
    );
  });

  it('enforces transition guards for retry vs failed states', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    harness.store.updateCompressionStatus(chunk.id, 'compressing');

    harness.db.prepare<[number, string]>(
      `UPDATE memory_chunks SET compression_retries = ? WHERE id = ?`
    ).run(3, chunk.id);

    expect(() => harness.store.updateCompressionStatus(chunk.id, 'retry_wait')).toThrow(
      /guard blocked/
    );
    expect(() => harness.store.updateCompressionStatus(chunk.id, 'failed')).not.toThrow();
  });

  it('filters chunks by tier', () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.store.insertRaw(createChunkInput({ topic: 'tier-0', tier: 0 }));
    harness.store.insertRaw(createChunkInput({ topic: 'tier-1', tier: 1 }));
    harness.store.insertRaw(createChunkInput({ topic: 'tier-2', tier: 2 }));

    const tierOne = harness.store.getByTier(1);
    expect(tierOne).toHaveLength(1);
    expect(tierOne[0]?.topic).toBe('tier-1');
    expect(tierOne[0]?.tier).toBe(1);
  });

  it('supports exact scope filtering for topic and memory type lookups', () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.store.insertRaw(createChunkInput({
      memoryType: 'project',
      topic: 'alpha',
      scope: { level: 'global' }
    }));
    harness.store.insertRaw(createChunkInput({
      memoryType: 'project',
      topic: 'alpha',
      scope: { level: 'project', projectId: 'repo-a' }
    }));

    const scopedProjects = harness.store.getByMemoryTypeAndTopic('project', 'alpha', {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'exact'
    });

    expect(scopedProjects).toHaveLength(1);
    expect(scopedProjects[0]?.scope).toEqual({
      level: 'project',
      projectId: 'repo-a',
      sessionId: undefined
    });

    const scopedByType = harness.store.getByMemoryType('project', {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'exact'
    });
    expect(scopedByType).toHaveLength(1);
  });

  it('supports visible scope filtering for retrieval-style queries', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const global = harness.store.insertRaw(createChunkInput({
      tier: 1,
      topic: 'global',
      scope: { level: 'global' }
    }));
    const project = harness.store.insertRaw(createChunkInput({
      tier: 1,
      topic: 'project',
      scope: { level: 'project', projectId: 'repo-a' }
    }));
    harness.store.insertRaw(createChunkInput({
      tier: 1,
      topic: 'other-project',
      scope: { level: 'project', projectId: 'repo-b' }
    }));
    const session = harness.store.insertRaw(createChunkInput({
      tier: 1,
      topic: 'session',
      scope: { level: 'session', projectId: 'repo-a', sessionId: 'sess-1' }
    }));

    const projectVisible = harness.store.getByTier(1, {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'visible'
    });
    expect(projectVisible.map((chunk) => chunk.id)).toEqual([global.id, project.id]);

    const sessionVisible = harness.store.getByTier(1, {
      scope: { level: 'session', projectId: 'repo-a', sessionId: 'sess-1' },
      visibility: 'visible'
    });
    expect(sessionVisible.map((chunk) => chunk.id)).toEqual([global.id, project.id, session.id]);
  });

  it('prioritizes lower tier value chunks for pending compression', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const tierTwo = harness.store.insertRaw(createChunkInput({ topic: 'tier-2', tier: 2 }));
    const tierOne = harness.store.insertRaw(createChunkInput({ topic: 'tier-1', tier: 1 }));

    const pending = harness.store.getPendingCompression(10);
    const ids = pending.map((chunk) => chunk.id);
    expect(ids).toEqual([tierOne.id, tierTwo.id]);
  });

  it('returns empty pending list when limit is non-positive', () => {
    const harness = createHarness();
    harnesses.push(harness);
    harness.store.insertRaw(createChunkInput());
    expect(harness.store.getPendingCompression(0)).toEqual([]);
  });

  it('tracks access count and last accessed timestamp', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    harness.store.recordAccess(chunk.id);

    const updated = harness.store.getById(chunk.id);
    expect(updated?.accessCount).toBe(1);
    expect(updated?.lastAccessedAt).not.toBeNull();
  });

  it('detects stale compressing chunks', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    harness.store.updateCompressionStatus(chunk.id, 'compressing');

    const staleTimestamp = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    harness.db.prepare<[string, string]>(
      `UPDATE memory_chunks SET updated_at = ? WHERE id = ?`
    ).run(staleTimestamp, chunk.id);

    const stale = harness.store.getStaleCompressing(60 * 1000);
    expect(stale.map((item) => item.id)).toContain(chunk.id);
  });

  it('throws when batchUpdateTiers is called outside a transaction', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    expect(() =>
      harness.store.batchUpdateTiers([{ id: chunk.id, tier: 1 }])
    ).toThrow(/inside an active transaction/);
  });

  it('throws when upserting tier zero index outside a transaction', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const index: TierZeroIndex = {
      id: 'main',
      content: 'index-content',
      topics: ['one'],
      topicEmbeddings: { one: [1, 0] },
      tokenEstimate: 1,
      updatedAt: new Date().toISOString()
    };

    expect(() => harness.store.upsertTierZeroIndex(index)).toThrow(
      /inside an active transaction/
    );
  });

  it('updates tiers inside a transaction', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput({ tier: 2 }));
    const transaction = harness.db.transaction((updates: Array<{ id: string; tier: Tier }>) => {
      harness.store.batchUpdateTiers(updates);
    });
    transaction([{ id: chunk.id, tier: 1 }]);

    const updated = harness.store.getById(chunk.id);
    expect(updated?.tier).toBe(1);
  });

  it('upserts and fetches tier zero index within a transaction', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const index: TierZeroIndex = {
      id: 'main',
      content: 'index-content',
      topics: ['one', 'two'],
      topicEmbeddings: {
        one: [1, 0],
        two: [0, 1]
      },
      tokenEstimate: 12,
      updatedAt: new Date().toISOString()
    };

    const transaction = harness.db.transaction(() => {
      harness.store.upsertTierZeroIndex(index);
    });
    transaction();

    expect(harness.store.getTierZeroIndex()).toEqual(index);
  });

  it('returns null when tier zero index is absent', () => {
    const harness = createHarness();
    harnesses.push(harness);
    expect(harness.store.getTierZeroIndex()).toBeNull();
  });

  it('filters by memory type', () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.store.insertRaw(createChunkInput({ memoryType: 'profile', topic: 'p1' }));
    harness.store.insertRaw(createChunkInput({ memoryType: 'project', topic: 'proj1' }));
    harness.store.insertRaw(createChunkInput({ memoryType: 'profile', topic: 'p2' }));

    const profileChunks = harness.store.getByMemoryType('profile');
    expect(profileChunks.map((chunk) => chunk.topic)).toEqual(['p1', 'p2']);
  });

  it('deletes existing chunk and returns false for missing chunk', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    expect(harness.store.deleteById(chunk.id)).toBe(true);
    expect(harness.store.deleteById(chunk.id)).toBe(false);
  });

  it('increments retries and throws for unknown IDs', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    harness.store.incrementRetries(chunk.id);
    expect(harness.store.getById(chunk.id)?.compressionRetries).toBe(1);

    expect(() => harness.store.incrementRetries('missing-id')).toThrow(/Memory chunk not found/);
  });

  it('throws when accessing or updating unknown chunk IDs', () => {
    const harness = createHarness();
    harnesses.push(harness);

    expect(() => harness.store.recordAccess('missing-id')).toThrow(/Memory chunk not found/);
    expect(() => harness.store.updateCompressionStatus('missing-id', 'compressing')).toThrow(
      /Memory chunk not found/
    );
    expect(() => harness.store.updateCompressed('missing-id', 'x', 1)).toThrow(
      /Memory chunk not found/
    );
  });

  it('falls back for malformed JSON fields', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput());
    harness.db.prepare<[string, string, number, string]>(
      `UPDATE memory_chunks SET related = ?, metadata = ?, tier = ? WHERE id = ?`
    ).run('{bad-json', '{also-bad', 2, chunk.id);

    const fetched = harness.store.getById(chunk.id);
    expect(fetched?.related).toEqual([]);
    expect(fetched?.metadata).toEqual({});
  });

  it('gets chunks by ids in requested order and skips missing ids', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const a = harness.store.insertRaw(createChunkInput({ topic: 'a' }));
    const b = harness.store.insertRaw(createChunkInput({ topic: 'b' }));

    const found = harness.store.getByIds([b.id, 'missing', a.id]);
    expect(found.map((chunk) => chunk.id)).toEqual([b.id, a.id]);
  });

  it('supports memory type + topic lookup and existing topic checks', () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.store.insertRaw(createChunkInput({ memoryType: 'project', topic: 'alpha' }));
    harness.store.insertRaw(createChunkInput({ memoryType: 'project', topic: 'beta' }));
    harness.store.insertRaw(createChunkInput({ memoryType: 'profile', topic: 'alpha' }));

    const topicChunks = harness.store.getByMemoryTypeAndTopic('project', 'alpha');
    expect(topicChunks).toHaveLength(1);
    expect(topicChunks[0]?.topic).toBe('alpha');

    const existingTopics = harness.store.getExistingTopicsByMemoryType('project', ['alpha', 'gamma']);
    expect(Array.from(existingTopics).sort()).toEqual(['alpha']);
  });

  it('keeps topic existence checks scoped when requested', () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.store.insertRaw(createChunkInput({
      memoryType: 'knowledge',
      topic: 'architecture',
      scope: { level: 'project', projectId: 'repo-a' }
    }));

    const sameScope = harness.store.getExistingTopicsByMemoryType('knowledge', ['architecture'], {
      scope: { level: 'project', projectId: 'repo-a' },
      visibility: 'exact'
    });
    const otherScope = harness.store.getExistingTopicsByMemoryType('knowledge', ['architecture'], {
      scope: { level: 'project', projectId: 'repo-b' },
      visibility: 'exact'
    });

    expect(Array.from(sameScope)).toEqual(['architecture']);
    expect(Array.from(otherScope)).toEqual([]);
  });

  it('supports exact session filtering without projectId through the in-memory guard', () => {
    const harness = createHarness();
    harnesses.push(harness);

    harness.store.insertRaw(createChunkInput({
      memoryType: 'conversation',
      topic: 'deploy',
      scope: { level: 'session', sessionId: 'session-1' }
    }));
    harness.store.insertRaw(createChunkInput({
      memoryType: 'conversation',
      topic: 'deploy',
      scope: { level: 'session', projectId: 'repo-a', sessionId: 'session-1' }
    }));

    const exactSession = harness.store.getByMemoryTypeAndTopic('conversation', 'deploy', {
      scope: { level: 'session', sessionId: 'session-1' },
      visibility: 'exact'
    });
    const exactTopics = harness.store.getExistingTopicsByMemoryType('conversation', ['deploy'], {
      scope: { level: 'session', sessionId: 'session-1' },
      visibility: 'exact'
    });
    const emptyTopics = harness.store.getExistingTopicsByMemoryType('conversation', []);

    expect(exactSession).toHaveLength(2);
    expect(Array.from(exactTopics)).toEqual(['deploy']);
    expect(Array.from(emptyTopics)).toEqual([]);
  });

  it('records access in batch and reports counts by type/pending status', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const profile = harness.store.insertRaw(createChunkInput({ memoryType: 'profile', topic: 'p' }));
    const project = harness.store.insertRaw(createChunkInput({ memoryType: 'project', topic: 'x' }));
    harness.store.updateCompressionStatus(project.id, 'compressing');

    harness.store.recordAccessBatch([profile.id, project.id, profile.id]);

    expect(harness.store.getById(profile.id)?.accessCount).toBe(1);
    expect(harness.store.getById(project.id)?.accessCount).toBe(1);

    const byType = harness.store.countByMemoryType();
    expect(byType.profile).toBe(1);
    expect(byType.project).toBe(1);
    expect(harness.store.countPendingCompression()).toBe(1);
  });

  it('archives chunks in transaction and lists archived entries by most recent first', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const first = harness.store.insertRaw(createChunkInput({ topic: 'first-archive', tier: 2 }));
    const second = harness.store.insertRaw(createChunkInput({ topic: 'second-archive', tier: 1 }));

    expect(() =>
      harness.store.archiveChunks(
        [{
          chunk: first,
          decayScore: 0.001,
          archiveReason: 'stale_zero_access'
        }],
        '2026-03-22T00:00:00.000Z'
      )
    ).toThrow(/inside an active transaction/);

    harness.store.runInTransaction(() => {
      harness.store.archiveChunks(
        [
          {
            chunk: first,
            decayScore: 0.001,
            archiveReason: 'stale_zero_access'
          },
          {
            chunk: second,
            decayScore: 0.002,
            archiveReason: 'stale_zero_access'
          }
        ],
        '2026-03-22T00:00:00.000Z'
      );
    });

    expect(harness.store.getById(first.id)).toBeNull();
    expect(harness.store.getById(second.id)).toBeNull();
    expect(harness.store.countArchived()).toBe(2);

    const archived = harness.store.listArchived(10);
    expect(archived).toHaveLength(2);
    expect(archived.map((chunk) => chunk.id).sort()).toEqual([first.id, second.id].sort());
    expect(archived.every((chunk) => chunk.archiveReason === 'stale_zero_access')).toBe(true);
    const firstArchived = archived.find((chunk) => chunk.id === first.id);
    expect(firstArchived?.decayScore).toBe(0.001);
  });

  it('updates decay scores and pending compression marks in transaction', () => {
    const harness = createHarness();
    harnesses.push(harness);

    const chunk = harness.store.insertRaw(createChunkInput({ topic: 'decay-target' }));

    expect(() =>
      harness.store.batchUpdateDecayScores([{ id: chunk.id, decayScore: 0.22 }], new Date().toISOString())
    ).toThrow(/inside an active transaction/);
    expect(() =>
      harness.store.markChunksPendingCompression([chunk.id], new Date().toISOString())
    ).toThrow(/inside an active transaction/);

    harness.store.runInTransaction(() => {
      harness.store.batchUpdateDecayScores([{ id: chunk.id, decayScore: 0.22 }], '2026-01-01T00:00:00.000Z');
      harness.store.markChunksPendingCompression([chunk.id], '2026-01-01T00:00:00.000Z');
    });

    const updated = harness.store.getById(chunk.id);
    expect(updated?.decayScore).toBe(0.22);
    expect(updated?.compressionStatus).toBe('pending');
  });
});
