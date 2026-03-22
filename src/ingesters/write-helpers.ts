import type { MemoryScope, MemoryType, SemanticCluster, Tier } from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';

type InsertRawInput = Parameters<MemoryStore['insertRaw']>[0];

export type PendingChunkInput = {
  memoryType: MemoryType;
  tier: Tier;
  scope?: MemoryScope;
  topic: string;
  cluster: SemanticCluster;
  content: string;
  related?: string[];
  sourceIngester: string;
  metadata: Record<string, unknown>;
};

export function replaceChunks(store: MemoryStore, chunks: Array<{ id: string }>): void {
  for (const chunk of chunks) {
    store.deleteById(chunk.id);
  }
}

export function buildPendingChunkInput(input: PendingChunkInput): InsertRawInput {
  return {
    memoryType: input.memoryType,
    tier: input.tier,
    scope: input.scope ?? { level: 'global' },
    topic: input.topic,
    cluster: input.cluster,
    content: input.content,
    rawCharCount: input.content.length,
    compressionStatus: 'pending',
    compressionRetries: 0,
    compressionError: null,
    embeddingStatus: 'pending',
    accessCount: 0,
    decayScore: 1,
    related: [...(input.related ?? [])],
    sourceIngester: input.sourceIngester,
    metadata: { ...input.metadata },
    lastAccessedAt: null
  };
}
