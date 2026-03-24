import Database from 'better-sqlite3';

import { CompressionWorker } from '../compression/compression-worker.js';
import { FidelityValidator } from '../compression/fidelity-validator.js';
import { AnthropicLLMClient, APIError, type LLMClient } from '../compression/llm-client.js';
import { createConfig, type Config, type ConfigOverrides } from '../core/config.js';
import { createTokenCounter } from '../core/token-counter.js';
import {
  matchesMemoryScope,
  normalizeMemoryScope,
  type MemoryChunk,
  type MemoryScope,
  type RetrievalResult
} from '../core/types.js';
import { ConversationSummarizer, type ConversationInput } from '../ingesters/conversation-summarizer.js';
import { GraphStore } from '../graph/graph-store.js';
import { IncrementalGraphIndexer } from '../graph/incremental-indexer.js';
import { KnowledgeBaseIngester, type KnowledgeBaseInput } from '../ingesters/knowledge-base-ingester.js';
import { ProfileIngester, type ProfileInput } from '../ingesters/profile-ingester.js';
import { ContextAssembler } from '../pipeline/context-assembler.js';
import { PositionOrderer } from '../pipeline/orderer.js';
import { BudgetPacker } from '../pipeline/packer.js';
import { detectProjectId } from '../pipeline/project-identity.js';
import { AdaptiveScorer } from '../pipeline/scorer.js';
import { SessionLog, SESSION_ACTION_TYPES, type SessionActionInput, type SessionActionRecord, type SessionActionType } from '../pipeline/session-log.js';
import { ConventionIngester } from '../pipeline/conventions/convention-ingester.js';
import { CostRouter, RoutedLLMClient, type CostRouterStats } from '../pipeline/cost-router.js';
import { ContextHydrator, type HydrationStatus } from '../pipeline/hydrator.js';
import { ContextInspector, type InspectRequest, type InspectResult } from '../pipeline/inspector.js';
import { ConventionSource } from '../pipeline/sources/convention-source.js';
import { GraphSource } from '../pipeline/sources/graph-source.js';
import { MemorySource } from '../pipeline/sources/memory-source.js';
import { SessionSource } from '../pipeline/sources/session-source.js';
import { SqliteTraceLogger } from '../pipeline/trace-logger.js';
import { TraceWeightLearner } from '../pipeline/weight-learner.js';
import type {
  OrderedPack,
  ScorerWeights,
  SourceBudgetRatios,
  TaskType,
  TraceFeedbackRecord,
  TraceOutcome
} from '../pipeline/types.js';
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
  projectRoot?: string;
  projectId?: string;
};

export type ProfileIngestArgs = {
  field?: string;
  value?: string;
  fields?: Record<string, string>;
  scope?: MemoryScope;
};

export type RuntimeStats = {
  llmProvider: 'anthropic' | 'local' | 'ollama';
  projectId: string;
  totalChunks: number;
  byMemoryType: Record<string, number>;
  pendingCompression: number;
  sessionActionCount: number;
  traceCount: number;
  traceFeedbackCount: number;
  archivedChunkCount: number;
  vectorIndexCount: number;
  graphNodeCount: number;
  graphEdgeCount: number;
  tierZeroPresent: boolean;
  embeddingCache: {
    size: number;
    hits: number;
    misses: number;
    ratio: number;
  };
  hydration: HydrationStatus;
  routing: CostRouterStats;
};

export type CompressionRunResult = {
  passes: number;
  processed: number;
  failed: number;
};

export type PackContextArgs = {
  query: string;
  tokenBudget?: number;
  taskType?: TaskType;
  scope?: MemoryScope;
  diversityPenalty?: number;
  overlapThreshold?: number;
  sourceBudgetRatios?: Partial<SourceBudgetRatios>;
};

export type LogActionArgs = {
  actionType: SessionActionType;
  files?: string[];
  topic?: string;
  importance?: number;
  outcome?: string;
  scope: MemoryScope;
};

export type EvaluateTraceArgs = {
  traceId: string;
  outcome: TraceOutcome;
  missedFiles?: string[];
  turnsToComplete?: number;
  qualitySignal?: number;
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
    return {
      fields: args.fields ?? {},
      scope: args.scope
    };
  }

  if (isNonEmptyString(args.field) && isNonEmptyString(args.value)) {
    return {
      field: args.field,
      value: args.value,
      scope: args.scope
    };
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

type ResolvedLlmClients = {
  primaryClient: LLMClient;
  primaryProvider: 'anthropic' | 'local' | 'ollama';
  localClient?: LLMClient;
  cloudClient?: LLMClient;
};

function resolveLlmClients(config: Config, explicitClient?: LLMClient): ResolvedLlmClients {
  const selected = chooseLlmProvider(config, explicitClient);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  let localClient: LLMClient | undefined;
  let cloudClient: LLMClient | undefined;

  if (explicitClient) {
    if (explicitClient instanceof AnthropicLLMClient) {
      cloudClient = explicitClient;
    } else {
      localClient = explicitClient;
    }
  } else if (selected.provider === 'anthropic') {
    cloudClient = selected.client;
  } else {
    localClient = selected.client;
  }

  if (cloudClient === undefined && apiKey && selected.provider !== 'anthropic') {
    cloudClient = new AnthropicLLMClient({ apiKey });
  }

  return {
    primaryClient: selected.client,
    primaryProvider: selected.provider,
    localClient,
    cloudClient
  };
}

function resolveCompressionWorkerConfig(
  config: Config,
  provider: 'anthropic' | 'local' | 'ollama',
  hasCloudClient: boolean,
  configOverrides?: ConfigOverrides
) {
  const explicitFidelityThreshold = configOverrides?.compressionWorker?.fidelityThreshold;
  if (provider !== 'local' || hasCloudClient || explicitFidelityThreshold !== undefined) {
    return config.compressionWorker;
  }

  return {
    ...config.compressionWorker,
    fidelityThreshold: 0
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
  private readonly contextAssembler: ContextAssembler;
  private readonly contextHydrator: ContextHydrator;
  private readonly contextInspector: ContextInspector;
  private readonly costRouter: CostRouter;
  private readonly scorer: AdaptiveScorer;
  private readonly traceLogger: SqliteTraceLogger;
  private readonly weightLearner: TraceWeightLearner;
  private readonly sessionLog: SessionLog;
  private readonly graphStore: GraphStore;
  private readonly graphIndexer: IncrementalGraphIndexer;
  private readonly profileIngester: ProfileIngester;
  private readonly projectIngester: ProjectIngester;
  private readonly conversationSummarizer: ConversationSummarizer;
  private readonly knowledgeBaseIngester: KnowledgeBaseIngester;

  public readonly llmProvider: 'anthropic' | 'local' | 'ollama';
  public readonly config: Config;
  public readonly projectId: string;

  private heavyOperationQueue: Promise<void> = Promise.resolve();

  public constructor(options: MemoryRuntimeOptions = {}) {
    this.config = createConfig(options.configOverrides);
    const resolvedLlm = resolveLlmClients(this.config, options.llmClient);
    this.llmProvider = resolvedLlm.primaryProvider;

    this.db = new Database(options.dbPath ?? ':memory:');
    runMigrations(this.db);

    this.store = new MemoryStore(this.db);
    const resolvedProjectRoot = options.projectRoot ?? process.cwd();
    this.projectId = options.projectId ?? detectProjectId(resolvedProjectRoot);
    this.vectorIndex = new VectorIndex(this.db, this.config.vectorIndex);
    this.embeddingCache = new EmbeddingCache(this.config.embeddingCache);
    const tokenCounter = createTokenCounter(this.config.tokenCounter);
    this.sessionLog = new SessionLog(this.db);
    this.graphStore = new GraphStore(this.db);
    this.graphIndexer = new IncrementalGraphIndexer({
      projectRoot: resolvedProjectRoot,
      graphStore: this.graphStore,
      nowProvider: options.nowProvider
    });
    const conventionIngester = new ConventionIngester({
      projectRoot: resolvedProjectRoot
    });
    this.costRouter = new CostRouter({
      hasLocalClient: resolvedLlm.localClient !== undefined,
      hasCloudClient: resolvedLlm.cloudClient !== undefined,
      preferLocalCompression: this.llmProvider !== 'anthropic',
      fidelityThreshold: this.config.compressionWorker.fidelityThreshold
    });
    const routedLlmClient = new RoutedLLMClient({
      router: this.costRouter,
      localClient: resolvedLlm.localClient,
      cloudClient: resolvedLlm.cloudClient
    });

    const validator = new FidelityValidator(routedLlmClient);
    this.compressionWorker = new CompressionWorker({
      store: this.store,
      llmClient: routedLlmClient,
      validator,
      vectorIndex: this.vectorIndex,
      config: resolveCompressionWorkerConfig(
        this.config,
        this.llmProvider,
        resolvedLlm.cloudClient !== undefined,
        options.configOverrides
      ),
      onFidelityScore: (score) => this.costRouter.recordFidelityScore(score)
    });

    const tierZeroFilter = new TierZeroFilter({
      store: this.store,
      embeddingCache: this.embeddingCache,
      llmClient: routedLlmClient
    });
    this.scorer = new AdaptiveScorer();
    this.traceLogger = new SqliteTraceLogger(this.db);
    this.weightLearner = new TraceWeightLearner(this.traceLogger);
    let contextInspector: ContextInspector | null = null;

    this.retrievalPipeline = new RetrievalPipeline({
      store: this.store,
      vectorIndex: this.vectorIndex,
      tierZeroFilter,
      relevanceScorer: scoreChunks,
      tokenCounter,
      config: {
        tier2TopK: 20,
        tier2MaxTokens: this.config.tierBudgets.tier1MaxTokens,
        scorerWeights: this.config.retrieval.scorerWeights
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

    this.contextAssembler = new ContextAssembler({
      sources: [
        new MemorySource({
          retrievalPipeline: this.retrievalPipeline,
          vectorIndex: this.vectorIndex,
          tokenCounter
        }),
        new GraphSource({
          projectRoot: resolvedProjectRoot,
          projectId: this.projectId,
          graphStore: this.graphStore,
          graphIndexer: this.graphIndexer,
          tokenCounter
        }),
        new SessionSource({
          sessionLog: this.sessionLog,
          tokenCounter,
          nowProvider: options.nowProvider
        }),
        new ConventionSource({
          conventionIngester,
          tokenCounter,
          projectId: this.projectId
        })
      ],
      scorer: this.scorer,
      packer: new BudgetPacker(),
      orderer: new PositionOrderer(),
      traceLogger: this.traceLogger,
      getQueryEmbedding: async (query) => tierZeroFilter.getQueryEmbedding(query),
      inspectionSink: (snapshot) => {
        contextInspector?.recordAssembly(snapshot);
      }
    });
    this.contextHydrator = new ContextHydrator({
      graphIndexer: this.graphIndexer,
      conventionIngester,
      store: this.store,
      sessionLog: this.sessionLog,
      embeddingCache: this.embeddingCache,
      warmEmbedding: async (text) => tierZeroFilter.getQueryEmbedding(text),
      nowProvider: options.nowProvider
    });
    this.contextInspector = new ContextInspector({
      getRuntimeStats: () => this.getStats() as Record<string, unknown>,
      scorer: this.scorer,
      traceLogger: this.traceLogger,
      graphStore: this.graphStore,
      conventionIngester,
      countArchived: () => this.store.countArchived(),
      listArchived: (limit) => this.store.listArchived(limit),
      ensureProjectHydrated: async () => this.contextHydrator.ensureHydrated({
        level: 'project',
        projectId: this.projectId
      }).then(() => undefined)
    });
    contextInspector = this.contextInspector;

    this.profileIngester = new ProfileIngester({ store: this.store });
    this.projectIngester = new ProjectIngester({ store: this.store });
    this.conversationSummarizer = new ConversationSummarizer({
      store: this.store,
      llmClient: routedLlmClient
    });
    this.knowledgeBaseIngester = new KnowledgeBaseIngester({ store: this.store });

    this.refreshLearnedWeights();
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

  public async retrieve(query: string, scope?: MemoryScope): Promise<RetrievalResult> {
    return this.retrievalPipeline.retrieve(query, scope);
  }

  public async packContext(args: PackContextArgs): Promise<OrderedPack> {
    const query = args.query.trim();
    if (query.length === 0) {
      throw new RuntimeError('INVALID_INPUT', 'pack_context requires a non-empty query.');
    }

    const scope = normalizeMemoryScope(args.scope);

    const defaultBudget = this.config.tierBudgets.tier0MaxTokens + this.config.tierBudgets.tier1MaxTokens;
    const tokenBudget = args.tokenBudget ?? defaultBudget;
    if (!Number.isFinite(tokenBudget) || tokenBudget <= 0) {
      throw new RuntimeError('INVALID_INPUT', 'tokenBudget must be a positive number.');
    }

    await this.contextHydrator.ensureHydrated(scope);

    return this.contextAssembler.assemble({
      query,
      tokenBudget: Math.floor(tokenBudget),
      taskType: args.taskType,
      scope,
      diversityPenalty: args.diversityPenalty,
      overlapThreshold: args.overlapThreshold,
      sourceBudgetRatios: args.sourceBudgetRatios
    });
  }

  public async simulatePackContext(args: PackContextArgs): Promise<OrderedPack> {
    const query = args.query.trim();
    if (query.length === 0) {
      throw new RuntimeError('INVALID_INPUT', 'simulate_context requires a non-empty query.');
    }

    const scope = normalizeMemoryScope(args.scope);

    const defaultBudget = this.config.tierBudgets.tier0MaxTokens + this.config.tierBudgets.tier1MaxTokens;
    const tokenBudget = args.tokenBudget ?? defaultBudget;
    if (!Number.isFinite(tokenBudget) || tokenBudget <= 0) {
      throw new RuntimeError('INVALID_INPUT', 'tokenBudget must be a positive number.');
    }

    await this.contextHydrator.ensureHydrated(scope);

    return this.contextAssembler.assemble({
      query,
      tokenBudget: Math.floor(tokenBudget),
      taskType: args.taskType,
      scope,
      dryRun: true,
      diversityPenalty: args.diversityPenalty,
      overlapThreshold: args.overlapThreshold,
      sourceBudgetRatios: args.sourceBudgetRatios
    });
  }

  public logAction(args: LogActionArgs): SessionActionRecord {
    const scope = normalizeMemoryScope(args.scope);
    if (scope.level !== 'session' || scope.sessionId === undefined) {
      throw new RuntimeError('INVALID_INPUT', 'log_action requires session scope with sessionId.');
    }

    if (!SESSION_ACTION_TYPES.includes(args.actionType)) {
      throw new RuntimeError('INVALID_INPUT', `Unsupported actionType: ${args.actionType}`);
    }

    const files = (args.files ?? []).map((file) => file.trim()).filter((file) => file.length > 0);
    const topic = args.topic?.trim();
    const outcome = args.outcome?.trim();
    const importance = args.importance ?? 0.5;

    if (!Number.isFinite(importance) || importance < 0 || importance > 1) {
      throw new RuntimeError('INVALID_INPUT', 'importance must be between 0 and 1.');
    }

    const action = this.sessionLog.append({
      scope,
      actionType: args.actionType,
      files,
      topic: topic && topic.length > 0 ? topic : undefined,
      importance,
      outcome: outcome && outcome.length > 0 ? outcome : undefined
    });

    if (args.actionType === 'edit' && files.length > 0) {
      this.graphIndexer.markDirty(files);
    }

    this.maybeRecordImplicitTraceFeedback(action);

    return action;
  }

  public evaluateTrace(args: EvaluateTraceArgs): {
    feedback: TraceFeedbackRecord;
    traceId: string;
    taskType: TaskType;
    updatedWeights: ScorerWeights;
  } {
    const trace = this.traceLogger.getById(args.traceId);
    if (trace === null) {
      throw new RuntimeError('INVALID_INPUT', `Unknown traceId: ${args.traceId}`);
    }

    const feedback = this.traceLogger.logFeedback({
      traceId: args.traceId,
      outcome: args.outcome,
      missedFiles: args.missedFiles,
      turnsToComplete: args.turnsToComplete ?? this.inferTurnsToComplete(trace),
      qualitySignal: args.qualitySignal,
      source: 'explicit'
    });

    this.refreshLearnedWeights();

    return {
      feedback,
      traceId: trace.traceId,
      taskType: trace.taskType,
      updatedWeights: this.scorer.getWeights(trace.taskType)
    };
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
      projectId: this.projectId,
      totalChunks,
      byMemoryType,
      pendingCompression: this.store.countPendingCompression(),
      sessionActionCount: this.sessionLog.count(),
      traceCount: this.traceLogger.countTraces(),
      traceFeedbackCount: this.traceLogger.countFeedback(),
      archivedChunkCount: this.store.countArchived(),
      vectorIndexCount: this.vectorIndex.count(),
      graphNodeCount: this.graphStore.countNodes(),
      graphEdgeCount: this.graphStore.countEdges(),
      tierZeroPresent: this.store.getTierZeroIndex() !== null,
      embeddingCache: {
        size: this.embeddingCache.size(),
        hits: cacheStats.hits,
        misses: cacheStats.misses,
        ratio: cacheStats.ratio
      },
      hydration: this.contextHydrator.getStatus(),
      routing: this.costRouter.getStats()
    };
  }

  public async inspect(args: InspectRequest): Promise<InspectResult> {
    return this.contextInspector.inspect(args);
  }

  public listActiveChunks(scope?: MemoryScope): MemoryChunk[] {
    const normalizedScope = scope === undefined ? undefined : normalizeMemoryScope(scope);
    const query = normalizedScope === undefined
      ? undefined
      : {
          scope: normalizedScope,
          visibility: 'visible' as const
        };

    return this.store.getAllForRebalancing()
      .filter((chunk) => matchesMemoryScope(chunk.scope, query));
  }

  public listSessionActions(scope?: MemoryScope, limit?: number): SessionActionRecord[] {
    const normalizedScope = scope === undefined ? undefined : normalizeMemoryScope(scope);
    return this.sessionLog.list(normalizedScope === undefined
      ? { limit }
      : {
          scope: normalizedScope,
          visibility: 'visible',
          limit
        });
  }

  public pinMemoryChunk(id: string): MemoryChunk {
    return this.store.pinChunk(id);
  }

  public archiveMemoryChunk(id: string): MemoryChunk {
    const timestamp = new Date().toISOString();
    const archived = this.store.archiveChunkById(id, timestamp, 'stale_zero_access');
    this.vectorIndex.remove(id);
    this.vectorIndex.rebuild();
    return archived;
  }

  public refreshMemoryChunk(id: string): MemoryChunk {
    return this.store.refreshChunk(id);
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

  private inferTurnsToComplete(trace: { sessionId: string; timestamp: string }): number | undefined {
    if (trace.sessionId.length === 0 || trace.sessionId === 'global') {
      return undefined;
    }

    return this.sessionLog.countSince(trace.sessionId, trace.timestamp);
  }

  private maybeRecordImplicitTraceFeedback(action: SessionActionRecord): void {
    const sessionId = action.scope.sessionId;
    if (sessionId === undefined) {
      return;
    }

    const trace = this.traceLogger.getLastForSession(sessionId);
    if (trace === null || trace.feedback !== null) {
      return;
    }

    if (action.actionType === 'read' && action.files.length > 0) {
      const packedFiles = new Set(trace.packedFiles);
      const missedFiles = action.files.filter((file) => !packedFiles.has(file));
      if (missedFiles.length > 0) {
        this.traceLogger.logFeedback({
          traceId: trace.traceId,
          outcome: 'miss',
          missedFiles,
          turnsToComplete: this.inferTurnsToComplete(trace),
          qualitySignal: Math.max(0.5, action.importance),
          source: 'implicit'
        });
        this.refreshLearnedWeights();
        return;
      }
    }

    if (action.actionType === 'decision' && action.outcome !== undefined) {
      const turnsToComplete = this.inferTurnsToComplete(trace);
      if (turnsToComplete !== undefined && turnsToComplete <= 3) {
        this.traceLogger.logFeedback({
          traceId: trace.traceId,
          outcome: 'success',
          turnsToComplete,
          qualitySignal: Math.max(0.5, action.importance),
          source: 'implicit'
        });
        this.refreshLearnedWeights();
      }
    }
  }

  private refreshLearnedWeights(): void {
    this.scorer.applyLearnedWeights(
      this.weightLearner.computeProfiles(this.scorer.getAllWeights())
    );
  }
}
