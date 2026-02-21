import { type LLMClient } from '../compression/llm-client.js';
import { type Config, type ConfigOverrides } from '../core/config.js';
import type { MemoryChunk, RetrievalResult } from '../core/types.js';
import { type ConversationInput } from '../ingesters/conversation-summarizer.js';
import { type KnowledgeBaseInput } from '../ingesters/knowledge-base-ingester.js';
import { type ProjectInput } from '../ingesters/project-ingester.js';
import { type RebalanceResult } from '../rebalancer/tier-rebalancer.js';
export type MemoryRuntimeOptions = {
    dbPath?: string;
    configOverrides?: ConfigOverrides;
    llmClient?: LLMClient;
    nowProvider?: () => Date;
};
export type ProfileIngestArgs = {
    field?: string;
    value?: string;
    fields?: Record<string, string>;
};
export type RuntimeStats = {
    llmProvider: 'anthropic' | 'local';
    totalChunks: number;
    byMemoryType: Record<string, number>;
    pendingCompression: number;
    vectorIndexCount: number;
    tierZeroPresent: boolean;
    embeddingCache: {
        size: number;
        hits: number;
        misses: number;
        ratio: number;
    };
};
export type CompressionRunResult = {
    passes: number;
    processed: number;
    failed: number;
};
export declare class MemoryRuntime {
    private readonly db;
    private readonly store;
    private readonly vectorIndex;
    private readonly embeddingCache;
    private readonly compressionWorker;
    private readonly retrievalPipeline;
    private readonly rebalancer;
    private readonly profileIngester;
    private readonly projectIngester;
    private readonly conversationSummarizer;
    private readonly knowledgeBaseIngester;
    readonly llmProvider: 'anthropic' | 'local';
    readonly config: Config;
    private heavyOperationQueue;
    constructor(options?: MemoryRuntimeOptions);
    ingestProfile(args: ProfileIngestArgs): Promise<MemoryChunk>;
    ingestProject(input: ProjectInput): Promise<MemoryChunk>;
    ingestConversation(input: ConversationInput): Promise<MemoryChunk>;
    ingestKnowledge(input: KnowledgeBaseInput): Promise<MemoryChunk[]>;
    retrieve(query: string): Promise<RetrievalResult>;
    runCompressionPasses(passes?: number): Promise<CompressionRunResult>;
    rebalance(dryRun?: boolean): Promise<RebalanceResult>;
    getStats(): RuntimeStats;
    close(): void;
    private runSerializedHeavyOperation;
}
