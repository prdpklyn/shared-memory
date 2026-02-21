import type { MemoryType, SemanticCluster, Tier } from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';
type InsertRawInput = Parameters<MemoryStore['insertRaw']>[0];
export type PendingChunkInput = {
    memoryType: MemoryType;
    tier: Tier;
    topic: string;
    cluster: SemanticCluster;
    content: string;
    related?: string[];
    sourceIngester: string;
    metadata: Record<string, unknown>;
};
export declare function replaceChunks(store: MemoryStore, chunks: Array<{
    id: string;
}>): void;
export declare function buildPendingChunkInput(input: PendingChunkInput): InsertRawInput;
export {};
