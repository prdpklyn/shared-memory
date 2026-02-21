import { v4 as uuidv4 } from 'uuid';
import { VALID_TRANSITIONS } from '../core/types.js';
function parseJson(value, fallback) {
    try {
        return JSON.parse(value);
    }
    catch {
        return fallback;
    }
}
function toTier(value) {
    return value;
}
function mapChunkRow(row) {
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
        related: parseJson(row.related, []),
        sourceIngester: row.source_ingester,
        metadata: parseJson(row.metadata, {}),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastAccessedAt: row.last_accessed_at
    };
}
function mapTierZeroRow(row) {
    return {
        id: row.id,
        content: row.content,
        topics: parseJson(row.topics, []),
        topicEmbeddings: parseJson(row.topic_embeddings, {}),
        tokenEstimate: row.token_estimate,
        updatedAt: row.updated_at
    };
}
function assertActiveTransaction(db, operation) {
    if (!db.inTransaction) {
        throw new Error(`${operation} must be called inside an active transaction`);
    }
}
export class MemoryStore {
    db;
    constructor(db) {
        this.db = db;
    }
    insertRaw(chunk) {
        const now = new Date().toISOString();
        const insertedChunk = {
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
        this.db.prepare(`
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
      `).run(insertedChunk.id, insertedChunk.memoryType, insertedChunk.tier, insertedChunk.topic, insertedChunk.cluster, insertedChunk.content, insertedChunk.rawCharCount, insertedChunk.compressedContent, insertedChunk.compressedCharCount, insertedChunk.compressionStatus, insertedChunk.compressionRetries, insertedChunk.compressionError, insertedChunk.compressedAt, insertedChunk.embeddingStatus, insertedChunk.accessCount, insertedChunk.decayScore, JSON.stringify(insertedChunk.related), insertedChunk.sourceIngester, JSON.stringify(insertedChunk.metadata), insertedChunk.createdAt, insertedChunk.updatedAt, insertedChunk.lastAccessedAt);
        return insertedChunk;
    }
    updateCompressed(id, compressedContent, compressedCharCount) {
        const fromStatus = this.assertCompressionTransition(id, 'complete');
        const now = new Date().toISOString();
        const result = this.db.prepare(`
      UPDATE memory_chunks
      SET compressed_content = ?,
          compressed_char_count = ?,
          compression_status = 'complete',
          compression_error = NULL,
          compressed_at = ?,
          updated_at = ?
      WHERE id = ?
        AND compression_status = ?
      `).run(compressedContent, compressedCharCount, now, now, id, fromStatus);
        if (result.changes === 0) {
            throw new Error(`Compression status changed concurrently for chunk: ${id}`);
        }
    }
    updateCompressionStatus(id, status, error) {
        const fromStatus = this.assertCompressionTransition(id, status);
        const now = new Date().toISOString();
        const nextError = error ?? null;
        const result = this.db.prepare(`
      UPDATE memory_chunks
      SET compression_status = ?,
          compression_error = ?,
          updated_at = ?
      WHERE id = ?
        AND compression_status = ?
      `).run(status, nextError, now, id, fromStatus);
        if (result.changes === 0) {
            throw new Error(`Compression status changed concurrently for chunk: ${id}`);
        }
    }
    incrementRetries(id) {
        const now = new Date().toISOString();
        const result = this.db.prepare(`
      UPDATE memory_chunks
      SET compression_retries = compression_retries + 1,
          updated_at = ?
      WHERE id = ?
      `).run(now, id);
        if (result.changes === 0) {
            throw new Error(`Memory chunk not found: ${id}`);
        }
    }
    getById(id) {
        const row = this.db.prepare(`SELECT * FROM memory_chunks WHERE id = ?`).get(id);
        if (!row) {
            return null;
        }
        return mapChunkRow(row);
    }
    getByTier(tier) {
        const rows = this.db.prepare(`SELECT * FROM memory_chunks WHERE tier = ? ORDER BY created_at ASC`).all(tier);
        return rows.map((row) => mapChunkRow(row));
    }
    getByIds(ids) {
        if (ids.length === 0) {
            return [];
        }
        const uniqueIds = Array.from(new Set(ids));
        const placeholders = uniqueIds.map(() => '?').join(', ');
        const rows = this.db.prepare(`
      SELECT *
      FROM memory_chunks
      WHERE id IN (${placeholders})
      `).all(...uniqueIds);
        const byId = new Map(rows.map((row) => [row.id, mapChunkRow(row)]));
        return uniqueIds
            .map((id) => byId.get(id))
            .filter((chunk) => chunk !== undefined);
    }
    getPendingCompression(limit) {
        if (limit <= 0) {
            return [];
        }
        const rows = this.db.prepare(`
      SELECT *
      FROM memory_chunks
      WHERE compression_status = ?
      ORDER BY tier ASC, created_at ASC
      LIMIT ?
      `).all('pending', limit);
        return rows.map((row) => mapChunkRow(row));
    }
    getStaleCompressing(staleTimeoutMs) {
        const cutoff = new Date(Date.now() - staleTimeoutMs).toISOString();
        const rows = this.db.prepare(`
      SELECT *
      FROM memory_chunks
      WHERE compression_status = ?
        AND updated_at < ?
      ORDER BY updated_at ASC
      `).all('compressing', cutoff);
        return rows.map((row) => mapChunkRow(row));
    }
    recordAccess(id) {
        const now = new Date().toISOString();
        const result = this.db.prepare(`
      UPDATE memory_chunks
      SET access_count = access_count + 1,
          last_accessed_at = ?,
          updated_at = ?
      WHERE id = ?
      `).run(now, now, id);
        if (result.changes === 0) {
            throw new Error(`Memory chunk not found: ${id}`);
        }
    }
    recordAccessBatch(ids) {
        if (ids.length === 0) {
            return;
        }
        const now = new Date().toISOString();
        const uniqueIds = Array.from(new Set(ids));
        const statement = this.db.prepare(`
      UPDATE memory_chunks
      SET access_count = access_count + 1,
          last_accessed_at = ?,
          updated_at = ?
      WHERE id = ?
      `);
        const updateMany = this.db.transaction((targetIds) => {
            for (const id of targetIds) {
                statement.run(now, now, id);
            }
        });
        updateMany(uniqueIds);
    }
    getAllForRebalancing() {
        const rows = this.db.prepare(`SELECT * FROM memory_chunks ORDER BY id ASC`).all();
        return rows.map((row) => mapChunkRow(row));
    }
    batchUpdateTiers(updates) {
        assertActiveTransaction(this.db, 'batchUpdateTiers');
        if (updates.length === 0) {
            return;
        }
        const now = new Date().toISOString();
        const statement = this.db.prepare(`
      UPDATE memory_chunks
      SET tier = ?,
          updated_at = ?
      WHERE id = ?
      `);
        for (const update of updates) {
            statement.run(update.tier, now, update.id);
        }
    }
    batchUpdateDecayScores(updates, timestamp) {
        assertActiveTransaction(this.db, 'batchUpdateDecayScores');
        if (updates.length === 0) {
            return;
        }
        const statement = this.db.prepare(`
      UPDATE memory_chunks
      SET decay_score = ?,
          updated_at = ?
      WHERE id = ?
      `);
        for (const update of updates) {
            statement.run(update.decayScore, timestamp, update.id);
        }
    }
    markChunksPendingCompression(ids, timestamp) {
        assertActiveTransaction(this.db, 'markChunksPendingCompression');
        if (ids.length === 0) {
            return;
        }
        const statement = this.db.prepare(`
      UPDATE memory_chunks
      SET compression_status = 'pending',
          compression_error = NULL,
          updated_at = ?
      WHERE id = ?
      `);
        for (const id of ids) {
            statement.run(timestamp, id);
        }
    }
    upsertTierZeroIndex(index) {
        assertActiveTransaction(this.db, 'upsertTierZeroIndex');
        this.db.prepare(`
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
      `).run(index.id, index.content, JSON.stringify(index.topics), JSON.stringify(index.topicEmbeddings), index.tokenEstimate, index.updatedAt);
    }
    getTierZeroIndex() {
        const row = this.db.prepare(`SELECT * FROM tier_zero_index ORDER BY updated_at DESC LIMIT 1`).get();
        if (!row) {
            return null;
        }
        return mapTierZeroRow(row);
    }
    getByMemoryType(type) {
        const rows = this.db.prepare(`
      SELECT *
      FROM memory_chunks
      WHERE memory_type = ?
      ORDER BY created_at ASC
      `).all(type);
        return rows.map((row) => mapChunkRow(row));
    }
    getByMemoryTypeAndTopic(type, topic) {
        const rows = this.db.prepare(`
      SELECT *
      FROM memory_chunks
      WHERE memory_type = ?
        AND topic = ?
      ORDER BY created_at ASC
      `).all(type, topic);
        return rows.map((row) => mapChunkRow(row));
    }
    getExistingTopicsByMemoryType(type, topics) {
        if (topics.length === 0) {
            return new Set();
        }
        const uniqueTopics = Array.from(new Set(topics));
        const placeholders = uniqueTopics.map(() => '?').join(', ');
        const rows = this.db.prepare(`
      SELECT DISTINCT topic
      FROM memory_chunks
      WHERE memory_type = ?
        AND topic IN (${placeholders})
      `).all(type, ...uniqueTopics);
        return new Set(rows.map((row) => row.topic));
    }
    countPendingCompression() {
        const row = this.db.prepare(`
      SELECT COUNT(*) as count
      FROM memory_chunks
      WHERE compression_status = 'pending'
      `).get();
        return row?.count ?? 0;
    }
    countByMemoryType() {
        const counts = {
            profile: 0,
            project: 0,
            conversation: 0,
            knowledge: 0
        };
        const rows = this.db.prepare(`
      SELECT memory_type, COUNT(*) as count
      FROM memory_chunks
      GROUP BY memory_type
      `).all();
        for (const row of rows) {
            counts[row.memory_type] = row.count;
        }
        return counts;
    }
    runInTransaction(operation) {
        const tx = this.db.transaction(operation);
        return tx();
    }
    deleteById(id) {
        const result = this.db.prepare(`DELETE FROM memory_chunks WHERE id = ?`).run(id);
        return result.changes > 0;
    }
    assertCompressionTransition(id, nextStatus) {
        const chunk = this.getById(id);
        if (!chunk) {
            throw new Error(`Memory chunk not found: ${id}`);
        }
        const transition = VALID_TRANSITIONS.find((candidate) => candidate.from === chunk.compressionStatus && candidate.to === nextStatus);
        if (!transition) {
            throw new Error(`Invalid compression status transition: ${chunk.compressionStatus} -> ${nextStatus}`);
        }
        if (transition.guard && !transition.guard(chunk)) {
            throw new Error(`Compression transition guard blocked: ${chunk.compressionStatus} -> ${nextStatus}`);
        }
        if (transition.action) {
            transition.action(chunk);
        }
        return chunk.compressionStatus;
    }
}
//# sourceMappingURL=memory-store.js.map