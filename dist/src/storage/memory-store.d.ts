import type Database from 'better-sqlite3';
import { type CompressionStatus, type MemoryChunk, type MemoryType, type Tier, type TierZeroIndex } from '../core/types.js';
export declare class MemoryStore {
    private readonly db;
    constructor(db: Database.Database);
    insertRaw(chunk: Omit<MemoryChunk, 'id' | 'createdAt' | 'updatedAt' | 'compressedAt' | 'compressedContent' | 'compressedCharCount'>): MemoryChunk;
    updateCompressed(id: string, compressedContent: string, compressedCharCount: number): void;
    updateCompressionStatus(id: string, status: CompressionStatus, error?: string): void;
    incrementRetries(id: string): void;
    getById(id: string): MemoryChunk | null;
    getByTier(tier: Tier): MemoryChunk[];
    getByIds(ids: string[]): MemoryChunk[];
    getPendingCompression(limit: number): MemoryChunk[];
    getStaleCompressing(staleTimeoutMs: number): MemoryChunk[];
    recordAccess(id: string): void;
    recordAccessBatch(ids: string[]): void;
    getAllForRebalancing(): MemoryChunk[];
    batchUpdateTiers(updates: Array<{
        id: string;
        tier: Tier;
    }>): void;
    batchUpdateDecayScores(updates: Array<{
        id: string;
        decayScore: number;
    }>, timestamp: string): void;
    markChunksPendingCompression(ids: string[], timestamp: string): void;
    upsertTierZeroIndex(index: TierZeroIndex): void;
    getTierZeroIndex(): TierZeroIndex | null;
    getByMemoryType(type: MemoryType): MemoryChunk[];
    getByMemoryTypeAndTopic(type: MemoryType, topic: string): MemoryChunk[];
    getExistingTopicsByMemoryType(type: MemoryType, topics: string[]): Set<string>;
    countPendingCompression(): number;
    countByMemoryType(): Record<MemoryType, number>;
    runInTransaction<T>(operation: () => T): T;
    deleteById(id: string): boolean;
    private assertCompressionTransition;
}
