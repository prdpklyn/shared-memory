import type { TokenCounter, Tier, RetrievalResult, MemoryChunk, TierZeroIndex } from '../core/types.js';
import type { TierZeroFilter } from './tier-zero-filter.js';
import { scoreChunks, type ScoredChunk } from './relevance-scorer.js';
type MaybePromise<T> = T | Promise<T>;
type SearchResult = {
    id: string;
    distance: number;
};
export type RetrievalStore = {
    getTierZeroIndex(): MaybePromise<TierZeroIndex | null>;
    getByTier(tier: Tier): MaybePromise<MemoryChunk[]>;
    getById(id: string): MaybePromise<MemoryChunk | null>;
    getByIds(ids: string[]): MaybePromise<MemoryChunk[]>;
    recordAccess(id: string): MaybePromise<void>;
    recordAccessBatch(ids: string[]): MaybePromise<void>;
};
export type RetrievalVectorIndex = {
    search(queryEmbedding: number[], topK: number): MaybePromise<SearchResult[]>;
};
export type RetrievalPipelineConfig = {
    tier2TopK: number;
    tier2MaxTokens: number;
};
export type RetrievalPipelineDependencies = {
    store: RetrievalStore;
    vectorIndex: RetrievalVectorIndex;
    tierZeroFilter: TierZeroFilter;
    relevanceScorer: typeof scoreChunks;
    tokenCounter: TokenCounter;
    config: RetrievalPipelineConfig;
};
export declare class RetrievalPipeline {
    private readonly store;
    private readonly vectorIndex;
    private readonly tierZeroFilter;
    private readonly relevanceScorer;
    private readonly tokenCounter;
    private readonly config;
    constructor({ store, vectorIndex, tierZeroFilter, relevanceScorer, tokenCounter, config }: RetrievalPipelineDependencies);
    retrieve(query: string): Promise<RetrievalResult>;
    private uniqueSearchResults;
    private loadTierTwoCandidates;
    private calculateTokenEstimate;
}
export type { ScoredChunk };
