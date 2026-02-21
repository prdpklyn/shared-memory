import type { LLMClient } from '../compression/llm-client.js';
import type { TierZeroIndex } from '../core/types.js';
import type { EmbeddingCache } from '../storage/embedding-cache.js';
import type { MemoryStore } from '../storage/memory-store.js';
export type TierZeroFilterDependencies = {
    store: MemoryStore;
    embeddingCache: EmbeddingCache;
    llmClient: LLMClient;
};
export declare function cosineSimilarity(a: number[], b: number[]): number;
export declare class TierZeroFilter {
    private readonly store;
    private readonly embeddingCache;
    private readonly llmClient;
    constructor({ store, embeddingCache, llmClient }: TierZeroFilterDependencies);
    shouldQueryTierTwo(queryEmbedding: number[], tierZero: TierZeroIndex, threshold?: number): boolean;
    getQueryEmbedding(query: string): Promise<number[]>;
}
