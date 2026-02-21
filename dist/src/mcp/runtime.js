import Database from 'better-sqlite3';
import { CompressionWorker } from '../compression/compression-worker.js';
import { FidelityValidator } from '../compression/fidelity-validator.js';
import { AnthropicLLMClient, APIError } from '../compression/llm-client.js';
import { createConfig } from '../core/config.js';
import { createTokenCounter } from '../core/token-counter.js';
import { ConversationSummarizer } from '../ingesters/conversation-summarizer.js';
import { KnowledgeBaseIngester } from '../ingesters/knowledge-base-ingester.js';
import { ProfileIngester } from '../ingesters/profile-ingester.js';
import { ProjectIngester } from '../ingesters/project-ingester.js';
import { TierRebalancer } from '../rebalancer/tier-rebalancer.js';
import { RetrievalPipeline } from '../retrieval/retrieval-pipeline.js';
import { scoreChunks } from '../retrieval/relevance-scorer.js';
import { TierZeroFilter } from '../retrieval/tier-zero-filter.js';
import { EmbeddingCache } from '../storage/embedding-cache.js';
import { MemoryStore } from '../storage/memory-store.js';
import { runMigrations } from '../storage/migrator.js';
import { VectorIndex } from '../storage/vector-index.js';
import { RuntimeError } from './errors.js';
import { LocalDeterministicLLMClient } from './local-llm-client.js';
function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
function resolveProfileInput(args) {
    const hasPair = isNonEmptyString(args.field) || isNonEmptyString(args.value);
    const hasMap = args.fields !== undefined;
    if (hasPair && hasMap) {
        throw new RuntimeError('INVALID_INPUT', 'Provide either (field + value) or fields, not both.');
    }
    if (hasMap) {
        return { fields: args.fields ?? {} };
    }
    if (isNonEmptyString(args.field) && isNonEmptyString(args.value)) {
        return { field: args.field, value: args.value };
    }
    throw new RuntimeError('INVALID_INPUT', 'Profile ingest requires either fields or both field and value.');
}
function chooseLlmProvider(config, explicitClient) {
    if (explicitClient) {
        return {
            client: explicitClient,
            provider: explicitClient instanceof AnthropicLLMClient ? 'anthropic' : 'local'
        };
    }
    const requestedProvider = (process.env.MEMORY_LLM_PROVIDER ?? '').trim().toLowerCase();
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (requestedProvider === 'anthropic') {
        if (!apiKey) {
            throw new APIError('MEMORY_LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY.');
        }
        return {
            client: new AnthropicLLMClient({ apiKey }),
            provider: 'anthropic'
        };
    }
    if (apiKey && requestedProvider !== 'local') {
        return {
            client: new AnthropicLLMClient({ apiKey }),
            provider: 'anthropic'
        };
    }
    return {
        client: new LocalDeterministicLLMClient({
            embeddingDimensions: config.vectorIndex.dimensions
        }),
        provider: 'local'
    };
}
export class MemoryRuntime {
    db;
    store;
    vectorIndex;
    embeddingCache;
    compressionWorker;
    retrievalPipeline;
    rebalancer;
    profileIngester;
    projectIngester;
    conversationSummarizer;
    knowledgeBaseIngester;
    llmProvider;
    config;
    heavyOperationQueue = Promise.resolve();
    constructor(options = {}) {
        this.config = createConfig(options.configOverrides);
        const selectedLlm = chooseLlmProvider(this.config, options.llmClient);
        this.llmProvider = selectedLlm.provider;
        this.db = new Database(options.dbPath ?? ':memory:');
        runMigrations(this.db);
        this.store = new MemoryStore(this.db);
        this.vectorIndex = new VectorIndex(this.db, this.config.vectorIndex);
        this.embeddingCache = new EmbeddingCache(this.config.embeddingCache);
        const tokenCounter = createTokenCounter(this.config.tokenCounter);
        const validator = new FidelityValidator(selectedLlm.client);
        this.compressionWorker = new CompressionWorker({
            store: this.store,
            llmClient: selectedLlm.client,
            validator,
            vectorIndex: this.vectorIndex,
            config: this.config.compressionWorker
        });
        const tierZeroFilter = new TierZeroFilter({
            store: this.store,
            embeddingCache: this.embeddingCache,
            llmClient: selectedLlm.client
        });
        this.retrievalPipeline = new RetrievalPipeline({
            store: this.store,
            vectorIndex: this.vectorIndex,
            tierZeroFilter,
            relevanceScorer: scoreChunks,
            tokenCounter,
            config: {
                tier2TopK: 20,
                tier2MaxTokens: this.config.tierBudgets.tier1MaxTokens
            }
        });
        this.rebalancer = new TierRebalancer({
            store: this.store,
            tokenCounter,
            vectorIndex: this.vectorIndex,
            decayLambda: this.config.rebalancer.decayLambda,
            tierBudgets: {
                tier1MaxTokens: this.config.tierBudgets.tier1MaxTokens
            },
            nowProvider: options.nowProvider
        });
        this.profileIngester = new ProfileIngester({ store: this.store });
        this.projectIngester = new ProjectIngester({ store: this.store });
        this.conversationSummarizer = new ConversationSummarizer({
            store: this.store,
            llmClient: selectedLlm.client
        });
        this.knowledgeBaseIngester = new KnowledgeBaseIngester({ store: this.store });
    }
    async ingestProfile(args) {
        const input = resolveProfileInput(args);
        return this.profileIngester.ingest(input);
    }
    async ingestProject(input) {
        return this.projectIngester.ingest(input);
    }
    async ingestConversation(input) {
        return this.conversationSummarizer.ingest(input);
    }
    async ingestKnowledge(input) {
        return this.knowledgeBaseIngester.ingest(input);
    }
    async retrieve(query) {
        return this.retrievalPipeline.retrieve(query);
    }
    async runCompressionPasses(passes = 1) {
        return this.runSerializedHeavyOperation(async () => {
            const normalizedPasses = Math.max(1, Math.floor(Number.isFinite(passes) ? passes : 1));
            let processed = 0;
            let failed = 0;
            let completedPasses = 0;
            for (let index = 0; index < normalizedPasses; index += 1) {
                const result = await this.compressionWorker.processOnce();
                completedPasses += 1;
                processed += result.processed;
                failed += result.failed;
                if (result.processed === 0 && result.failed === 0) {
                    break;
                }
            }
            return {
                passes: completedPasses,
                processed,
                failed
            };
        });
    }
    async rebalance(dryRun = false) {
        if (dryRun) {
            return this.rebalancer.dryRun();
        }
        return this.runSerializedHeavyOperation(async () => this.rebalancer.rebalance());
    }
    getStats() {
        const byMemoryType = this.store.countByMemoryType();
        const totalChunks = Object.values(byMemoryType).reduce((sum, value) => sum + value, 0);
        const cacheStats = this.embeddingCache.hitRate();
        return {
            llmProvider: this.llmProvider,
            totalChunks,
            byMemoryType,
            pendingCompression: this.store.countPendingCompression(),
            vectorIndexCount: this.vectorIndex.count(),
            tierZeroPresent: this.store.getTierZeroIndex() !== null,
            embeddingCache: {
                size: this.embeddingCache.size(),
                hits: cacheStats.hits,
                misses: cacheStats.misses,
                ratio: cacheStats.ratio
            }
        };
    }
    close() {
        this.db.close();
    }
    runSerializedHeavyOperation(operation) {
        const run = this.heavyOperationQueue.then(operation);
        this.heavyOperationQueue = run.then(() => undefined, () => undefined);
        return run;
    }
}
//# sourceMappingURL=runtime.js.map