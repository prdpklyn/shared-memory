import Database from 'better-sqlite3';

import { CompressionWorker } from '../compression/compression-worker.js';
import { FidelityValidator } from '../compression/fidelity-validator.js';
import { AnthropicLLMClient, APIError, type LLMClient } from '../compression/llm-client.js';
import { createConfig, type Config, type ConfigOverrides } from '../core/config.js';
import { createTokenCounter } from '../core/token-counter.js';
import type { MemoryChunk, RetrievalResult } from '../core/types.js';
import { ConversationSummarizer, type ConversationInput } from '../ingesters/conversation-summarizer.js';
import { KnowledgeBaseIngester, type KnowledgeBaseInput } from '../ingesters/knowledge-base-ingester.js';
import { ProfileIngester, type ProfileInput } from '../ingesters/profile-ingester.js';
import { ProjectIngester, type ProjectInput } from '../ingesters/project-ingester.js';
import { TierRebalancer, type RebalanceResult } from '../rebalancer/tier-rebalancer.js';
import { RetrievalPipeline } from '../retrieval/retrieval-pipeline.js';
import { scoreChunks } from '../retrieval/relevance-scorer.js';
import { TierZeroFilter } from '../retrieval/tier-zero-filter.js';
import { EmbeddingCache } from '../storage/embedding-cache.js';
import { MemoryStore } from '../storage/memory-store.js';
import { runMigrations } from '../storage/migrator.js';
import { VectorIndex } from '../storage/vector-index.js';
import { RuntimeError } from './errors.js';
import { LocalDeterministicLLMClient } from './local-llm-client.js';
import { OllamaLLMClient } from './ollama-llm-client.js';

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
  llmProvider: 'anthropic' | 'local' | 'ollama';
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

function isNonEmptyString(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function resolveProfileInput(args: ProfileIngestArgs): ProfileInput {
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

function chooseLlmProvider(config: Config, explicitClient?: LLMClient): {
  client: LLMClient;
  provider: 'anthropic' | 'local' | 'ollama';
} {
  if (explicitClient) {
    if (explicitClient instanceof OllamaLLMClient) {
      return {
        client: explicitClient,
        provider: 'ollama'
      };
    }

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

  if (requestedProvider === 'ollama') {
    return {
      client: new OllamaLLMClient({
        baseUrl: process.env.OLLAMA_BASE_URL,
        model: process.env.OLLAMA_MODEL,
        embeddingModel: process.env.OLLAMA_EMBEDDING_MODEL,
        expectedEmbeddingDimensions: config.vectorIndex.dimensions
      }),
      provider: 'ollama'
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
  private readonly db: Database.Database;
  private readonly store: MemoryStore;
  private readonly vectorIndex: VectorIndex;
  private readonly embeddingCache: EmbeddingCache;
  private readonly compressionWorker: CompressionWorker;
  private readonly retrievalPipeline: RetrievalPipeline;
  private readonly rebalancer: TierRebalancer;
  private readonly profileIngester: ProfileIngester;
  private readonly projectIngester: ProjectIngester;
  private readonly conversationSummarizer: ConversationSummarizer;
  private readonly knowledgeBaseIngester: KnowledgeBaseIngester;

  public readonly llmProvider: 'anthropic' | 'local' | 'ollama';
  public readonly config: Config;

  private heavyOperationQueue: Promise<void> = Promise.resolve();

  public constructor(options: MemoryRuntimeOptions = {}) {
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

  public async ingestProfile(args: ProfileIngestArgs): Promise<MemoryChunk> {
    const input = resolveProfileInput(args);
    return this.profileIngester.ingest(input);
  }

  public async ingestProject(input: ProjectInput): Promise<MemoryChunk> {
    return this.projectIngester.ingest(input);
  }

  public async ingestConversation(input: ConversationInput): Promise<MemoryChunk> {
    return this.conversationSummarizer.ingest(input);
  }

  public async ingestKnowledge(input: KnowledgeBaseInput): Promise<MemoryChunk[]> {
    return this.knowledgeBaseIngester.ingest(input);
  }

  public async retrieve(query: string): Promise<RetrievalResult> {
    return this.retrievalPipeline.retrieve(query);
  }

  public async runCompressionPasses(passes = 1): Promise<CompressionRunResult> {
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

  public async rebalance(dryRun = false): Promise<RebalanceResult> {
    if (dryRun) {
      return this.rebalancer.dryRun();
    }

    return this.runSerializedHeavyOperation(async () => this.rebalancer.rebalance());
  }

  public getStats(): RuntimeStats {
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

  public close(): void {
    this.db.close();
  }

  private runSerializedHeavyOperation<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.heavyOperationQueue.then(operation);
    this.heavyOperationQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }
}
