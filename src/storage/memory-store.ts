import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';

import {
  VALID_TRANSITIONS,
  type CompressionStatus,
  type EmbeddingStatus,
  type MemoryChunk,
  type MemoryType,
  type Tier,
  type TierZeroIndex
} from '../core/types.js';

type MemoryChunkRow = {
  id: string;
  memory_type: MemoryType;
  tier: number;
  topic: string;
  cluster: MemoryChunk['cluster'];
  content: string;
  raw_char_count: number;
  compressed_content: string | null;
  compressed_char_count: number | null;
  compression_status: CompressionStatus;
  compression_retries: number;
  compression_error: string | null;
  compressed_at: string | null;
  embedding_status: EmbeddingStatus;
  access_count: number;
  decay_score: number;
  related: string;
  source_ingester: string;
  metadata: string;
  created_at: string;
  updated_at: string;
  last_accessed_at: string | null;
};

type TierZeroIndexRow = {
  id: string;
  content: string;
  topics: string;
  topic_embeddings: string;
  token_estimate: number;
  updated_at: string;
};

type CountByTypeRow = {
  memory_type: MemoryType;
  count: number;
};

type CountRow = {
  count: number;
};

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toTier(value: number): Tier {
  return value as Tier;
}

function mapChunkRow(row: MemoryChunkRow): MemoryChunk {
  return {
    id: row.id,
    memoryType: row.memory_type,
    tier: toTier(row.tier),
    topic: row.topic,
    cluster: row.cluster,
    content: row.content,
    rawCharCount: row.raw_char_count,
    compressedContent: row.compressed_content,
    compressedCharCount: row.compressed_char_count,
    compressionStatus: row.compression_status,
    compressionRetries: row.compression_retries,
    compressionError: row.compression_error,
    compressedAt: row.compressed_at,
    embeddingStatus: row.embedding_status,
    accessCount: row.access_count,
    decayScore: row.decay_score,
    related: parseJson<string[]>(row.related, []),
    sourceIngester: row.source_ingester,
    metadata: parseJson<Record<string, unknown>>(row.metadata, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAccessedAt: row.last_accessed_at
  };
}

function mapTierZeroRow(row: TierZeroIndexRow): TierZeroIndex {
  return {
    id: row.id,
    content: row.content,
    topics: parseJson<string[]>(row.topics, []),
    topicEmbeddings: parseJson<Record<string, number[]>>(row.topic_embeddings, {}),
    tokenEstimate: row.token_estimate,
    updatedAt: row.updated_at
  };
}

function assertActiveTransaction(db: Database.Database, operation: string): void {
  if (!db.inTransaction) {
    throw new Error(`${operation} must be called inside an active transaction`);
  }
}

export class MemoryStore {
  private readonly db: Database.Database;

  public constructor(db: Database.Database) {
    this.db = db;
  }

  public insertRaw(
    chunk: Omit<
      MemoryChunk,
      'id' | 'createdAt' | 'updatedAt' | 'compressedAt' | 'compressedContent' | 'compressedCharCount'
    >
  ): MemoryChunk {
    const now = new Date().toISOString();
    const insertedChunk: MemoryChunk = {
      id: uuidv4(),
      memoryType: chunk.memoryType,
      tier: chunk.tier,
      topic: chunk.topic,
      cluster: chunk.cluster,
      content: chunk.content,
      rawCharCount: chunk.rawCharCount,
      compressedContent: null,
      compressedCharCount: null,
      compressionStatus: 'pending',
      compressionRetries: 0,
      compressionError: null,
      compressedAt: null,
      embeddingStatus: 'pending',
      accessCount: 0,
      decayScore: chunk.decayScore,
      related: [...chunk.related],
      sourceIngester: chunk.sourceIngester,
      metadata: { ...chunk.metadata },
      createdAt: now,
      updatedAt: now,
      lastAccessedAt: null
    };

    this.db.prepare(
      `
      INSERT INTO memory_chunks (
        id,
        memory_type,
        tier,
        topic,
        cluster,
        content,
        raw_char_count,
        compressed_content,
        compressed_char_count,
        compression_status,
        compression_retries,
        compression_error,
        compressed_at,
        embedding_status,
        access_count,
        decay_score,
        related,
        source_ingester,
        metadata,
        created_at,
        updated_at,
        last_accessed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    ).run(
      insertedChunk.id,
      insertedChunk.memoryType,
      insertedChunk.tier,
      insertedChunk.topic,
      insertedChunk.cluster,
      insertedChunk.content,
      insertedChunk.rawCharCount,
      insertedChunk.compressedContent,
      insertedChunk.compressedCharCount,
      insertedChunk.compressionStatus,
      insertedChunk.compressionRetries,
      insertedChunk.compressionError,
      insertedChunk.compressedAt,
      insertedChunk.embeddingStatus,
      insertedChunk.accessCount,
      insertedChunk.decayScore,
      JSON.stringify(insertedChunk.related),
      insertedChunk.sourceIngester,
      JSON.stringify(insertedChunk.metadata),
      insertedChunk.createdAt,
      insertedChunk.updatedAt,
      insertedChunk.lastAccessedAt
    );

    return insertedChunk;
  }

  public updateCompressed(id: string, compressedContent: string, compressedCharCount: number): void {
    const fromStatus = this.assertCompressionTransition(id, 'complete');
    const now = new Date().toISOString();

    const result = this.db.prepare(
      `
      UPDATE memory_chunks
      SET compressed_content = ?,
          compressed_char_count = ?,
          compression_status = 'complete',
          compression_error = NULL,
          compressed_at = ?,
          updated_at = ?
      WHERE id = ?
        AND compression_status = ?
      `
    ).run(compressedContent, compressedCharCount, now, now, id, fromStatus);

    if (result.changes === 0) {
      throw new Error(`Compression status changed concurrently for chunk: ${id}`);
    }
  }

  public updateCompressionStatus(id: string, status: CompressionStatus, error?: string): void {
    const fromStatus = this.assertCompressionTransition(id, status);
    const now = new Date().toISOString();
    const nextError = error ?? null;

    const result = this.db.prepare<[CompressionStatus, string | null, string, string, CompressionStatus]>(
      `
      UPDATE memory_chunks
      SET compression_status = ?,
          compression_error = ?,
          updated_at = ?
      WHERE id = ?
        AND compression_status = ?
      `
    ).run(status, nextError, now, id, fromStatus);

    if (result.changes === 0) {
      throw new Error(`Compression status changed concurrently for chunk: ${id}`);
    }
  }

  public incrementRetries(id: string): void {
    const now = new Date().toISOString();
    const result = this.db.prepare<[string, string]>(
      `
      UPDATE memory_chunks
      SET compression_retries = compression_retries + 1,
          updated_at = ?
      WHERE id = ?
      `
    ).run(now, id);

    if (result.changes === 0) {
      throw new Error(`Memory chunk not found: ${id}`);
    }
  }

  public getById(id: string): MemoryChunk | null {
    const row = this.db.prepare<[string], MemoryChunkRow>(
      `SELECT * FROM memory_chunks WHERE id = ?`
    ).get(id);

    if (!row) {
      return null;
    }

    return mapChunkRow(row);
  }

  public getByTier(tier: Tier): MemoryChunk[] {
    const rows = this.db.prepare<[Tier], MemoryChunkRow>(
      `SELECT * FROM memory_chunks WHERE tier = ? ORDER BY created_at ASC`
    ).all(tier);

    return rows.map((row) => mapChunkRow(row));
  }

  public getByIds(ids: string[]): MemoryChunk[] {
    if (ids.length === 0) {
      return [];
    }

    const uniqueIds = Array.from(new Set(ids));
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = this.db.prepare<unknown[], MemoryChunkRow>(
      `
      SELECT *
      FROM memory_chunks
      WHERE id IN (${placeholders})
      `
    ).all(...uniqueIds);

    const byId = new Map(rows.map((row) => [row.id, mapChunkRow(row)]));
    return uniqueIds
      .map((id) => byId.get(id))
      .filter((chunk): chunk is MemoryChunk => chunk !== undefined);
  }

  public getPendingCompression(limit: number): MemoryChunk[] {
    if (limit <= 0) {
      return [];
    }

    const rows = this.db.prepare<[CompressionStatus, number], MemoryChunkRow>(
      `
      SELECT *
      FROM memory_chunks
      WHERE compression_status = ?
      ORDER BY tier ASC, created_at ASC
      LIMIT ?
      `
    ).all('pending', limit);

    return rows.map((row) => mapChunkRow(row));
  }

  public getRetryWaiting(): MemoryChunk[] {
    const rows = this.db.prepare<[CompressionStatus], MemoryChunkRow>(
      `
      SELECT *
      FROM memory_chunks
      WHERE compression_status = ?
      ORDER BY updated_at ASC
      `
    ).all('retry_wait');

    return rows.map((row) => mapChunkRow(row));
  }

  public getStaleCompressing(staleTimeoutMs: number): MemoryChunk[] {
    const cutoff = new Date(Date.now() - staleTimeoutMs).toISOString();
    const rows = this.db.prepare<[CompressionStatus, string], MemoryChunkRow>(
      `
      SELECT *
      FROM memory_chunks
      WHERE compression_status = ?
        AND updated_at < ?
      ORDER BY updated_at ASC
      `
    ).all('compressing', cutoff);

    return rows.map((row) => mapChunkRow(row));
  }

  public recordAccess(id: string): void {
    const now = new Date().toISOString();
    const result = this.db.prepare<[string, string, string]>(
      `
      UPDATE memory_chunks
      SET access_count = access_count + 1,
          last_accessed_at = ?,
          updated_at = ?
      WHERE id = ?
      `
    ).run(now, now, id);

    if (result.changes === 0) {
      throw new Error(`Memory chunk not found: ${id}`);
    }
  }

  public recordAccessBatch(ids: string[]): void {
    if (ids.length === 0) {
      return;
    }

    const now = new Date().toISOString();
    const uniqueIds = Array.from(new Set(ids));
    const statement = this.db.prepare<[string, string, string]>(
      `
      UPDATE memory_chunks
      SET access_count = access_count + 1,
          last_accessed_at = ?,
          updated_at = ?
      WHERE id = ?
      `
    );

    const updateMany = this.db.transaction((targetIds: string[]) => {
      for (const id of targetIds) {
        statement.run(now, now, id);
      }
    });

    updateMany(uniqueIds);
  }

  public getAllForRebalancing(): MemoryChunk[] {
    const rows = this.db.prepare<[], MemoryChunkRow>(
      `SELECT * FROM memory_chunks ORDER BY id ASC`
    ).all();
    return rows.map((row) => mapChunkRow(row));
  }

  public batchUpdateTiers(updates: Array<{ id: string; tier: Tier }>): void {
    assertActiveTransaction(this.db, 'batchUpdateTiers');

    if (updates.length === 0) {
      return;
    }

    const now = new Date().toISOString();
    const statement = this.db.prepare<[Tier, string, string]>(
      `
      UPDATE memory_chunks
      SET tier = ?,
          updated_at = ?
      WHERE id = ?
      `
    );

    for (const update of updates) {
      statement.run(update.tier, now, update.id);
    }
  }

  public batchUpdateDecayScores(updates: Array<{ id: string; decayScore: number }>, timestamp: string): void {
    assertActiveTransaction(this.db, 'batchUpdateDecayScores');

    if (updates.length === 0) {
      return;
    }

    const statement = this.db.prepare<[number, string, string]>(
      `
      UPDATE memory_chunks
      SET decay_score = ?,
          updated_at = ?
      WHERE id = ?
      `
    );

    for (const update of updates) {
      statement.run(update.decayScore, timestamp, update.id);
    }
  }

  public markChunksPendingCompression(ids: string[], timestamp: string): void {
    assertActiveTransaction(this.db, 'markChunksPendingCompression');

    if (ids.length === 0) {
      return;
    }

    const statement = this.db.prepare<[string, string]>(
      `
      UPDATE memory_chunks
      SET compression_status = 'pending',
          compression_error = NULL,
          updated_at = ?
      WHERE id = ?
      `
    );

    for (const id of ids) {
      statement.run(timestamp, id);
    }
  }

  public upsertTierZeroIndex(index: TierZeroIndex): void {
    assertActiveTransaction(this.db, 'upsertTierZeroIndex');

    this.db.prepare<[string, string, string, string, number, string]>(
      `
      INSERT INTO tier_zero_index (
        id,
        content,
        topics,
        topic_embeddings,
        token_estimate,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        content = excluded.content,
        topics = excluded.topics,
        topic_embeddings = excluded.topic_embeddings,
        token_estimate = excluded.token_estimate,
        updated_at = excluded.updated_at
      `
    ).run(
      index.id,
      index.content,
      JSON.stringify(index.topics),
      JSON.stringify(index.topicEmbeddings),
      index.tokenEstimate,
      index.updatedAt
    );
  }

  public getTierZeroIndex(): TierZeroIndex | null {
    const row = this.db.prepare<[], TierZeroIndexRow>(
      `SELECT * FROM tier_zero_index ORDER BY updated_at DESC LIMIT 1`
    ).get();

    if (!row) {
      return null;
    }

    return mapTierZeroRow(row);
  }

  public getByMemoryType(type: MemoryType): MemoryChunk[] {
    const rows = this.db.prepare<[MemoryType], MemoryChunkRow>(
      `
      SELECT *
      FROM memory_chunks
      WHERE memory_type = ?
      ORDER BY created_at ASC
      `
    ).all(type);

    return rows.map((row) => mapChunkRow(row));
  }

  public getByMemoryTypeAndTopic(type: MemoryType, topic: string): MemoryChunk[] {
    const rows = this.db.prepare<[MemoryType, string], MemoryChunkRow>(
      `
      SELECT *
      FROM memory_chunks
      WHERE memory_type = ?
        AND topic = ?
      ORDER BY created_at ASC
      `
    ).all(type, topic);

    return rows.map((row) => mapChunkRow(row));
  }

  public getExistingTopicsByMemoryType(type: MemoryType, topics: string[]): Set<string> {
    if (topics.length === 0) {
      return new Set();
    }

    const uniqueTopics = Array.from(new Set(topics));
    const placeholders = uniqueTopics.map(() => '?').join(', ');
    const rows = this.db.prepare<unknown[], { topic: string }>(
      `
      SELECT DISTINCT topic
      FROM memory_chunks
      WHERE memory_type = ?
        AND topic IN (${placeholders})
      `
    ).all(type, ...uniqueTopics);

    return new Set(rows.map((row) => row.topic));
  }

  public countPendingCompression(): number {
    const row = this.db.prepare<[], CountRow>(
      `
      SELECT COUNT(*) as count
      FROM memory_chunks
      WHERE compression_status = 'pending'
      `
    ).get();

    return row?.count ?? 0;
  }

  public countByMemoryType(): Record<MemoryType, number> {
    const counts: Record<MemoryType, number> = {
      profile: 0,
      project: 0,
      conversation: 0,
      knowledge: 0
    };

    const rows = this.db.prepare<[], CountByTypeRow>(
      `
      SELECT memory_type, COUNT(*) as count
      FROM memory_chunks
      GROUP BY memory_type
      `
    ).all();

    for (const row of rows) {
      counts[row.memory_type] = row.count;
    }

    return counts;
  }

  public runInTransaction<T>(operation: () => T): T {
    const tx = this.db.transaction(operation);
    return tx();
  }

  public deleteById(id: string): boolean {
    const result = this.db.prepare<[string]>(
      `DELETE FROM memory_chunks WHERE id = ?`
    ).run(id);

    return result.changes > 0;
  }

  private assertCompressionTransition(id: string, nextStatus: CompressionStatus): CompressionStatus {
    const chunk = this.getById(id);
    if (!chunk) {
      throw new Error(`Memory chunk not found: ${id}`);
    }

    const transition = VALID_TRANSITIONS.find(
      (candidate) => candidate.from === chunk.compressionStatus && candidate.to === nextStatus
    );

    if (!transition) {
      throw new Error(
        `Invalid compression status transition: ${chunk.compressionStatus} -> ${nextStatus}`
      );
    }

    if (transition.guard && !transition.guard(chunk)) {
      throw new Error(
        `Compression transition guard blocked: ${chunk.compressionStatus} -> ${nextStatus}`
      );
    }

    if (transition.action) {
      transition.action(chunk);
    }

    return chunk.compressionStatus;
  }
}
