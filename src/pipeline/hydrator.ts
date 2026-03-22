import { normalizeMemoryScope, type MemoryScope } from '../core/types.js';
import type { GraphIndexSummary, IncrementalGraphIndexer } from '../graph/incremental-indexer.js';
import type { EmbeddingCache } from '../storage/embedding-cache.js';
import type { MemoryStore } from '../storage/memory-store.js';
import type {
  ConventionCollectionSummary,
  ConventionIngester
} from './conventions/convention-ingester.js';
import type { SessionLog } from './session-log.js';

export type HydrationMode = 'idle' | 'cold' | 'warm';

export type HydrationStatus = {
  mode: HydrationMode;
  lastHydratedAt: string | null;
  scope: MemoryScope | null;
  graph: GraphIndexSummary;
  conventions: ConventionCollectionSummary;
  warmedEmbeddingCount: number;
  recentSessionActionCount: number;
};

export type ContextHydratorOptions = {
  graphIndexer: IncrementalGraphIndexer;
  conventionIngester: ConventionIngester;
  store: MemoryStore;
  sessionLog: SessionLog;
  embeddingCache: EmbeddingCache;
  warmEmbedding: (text: string) => Promise<number[]>;
  topChunkLimit?: number;
  recentActionLimit?: number;
  nowProvider?: () => Date;
};

const EMPTY_GRAPH_SUMMARY: GraphIndexSummary = {
  indexedFileCount: 0,
  edgeCount: 0,
  lastIndexedAt: null,
  changed: false
};

const EMPTY_CONVENTION_SUMMARY: ConventionCollectionSummary = {
  fileCount: 0,
  chunkCount: 0,
  lastCollectedAt: null,
  changed: false
};

const DEFAULT_TOP_CHUNK_LIMIT = 8;
const DEFAULT_RECENT_ACTION_LIMIT = 10;

function compareIsoTimestamps(left: string | null, right: string | null): number {
  const leftTime = left ? Date.parse(left) : Number.NEGATIVE_INFINITY;
  const rightTime = right ? Date.parse(right) : Number.NEGATIVE_INFINITY;
  return rightTime - leftTime;
}

export class ContextHydrator {
  private readonly graphIndexer: IncrementalGraphIndexer;
  private readonly conventionIngester: ConventionIngester;
  private readonly store: MemoryStore;
  private readonly sessionLog: SessionLog;
  private readonly embeddingCache: EmbeddingCache;
  private readonly warmEmbedding: (text: string) => Promise<number[]>;
  private readonly topChunkLimit: number;
  private readonly recentActionLimit: number;
  private readonly nowProvider: () => Date;

  private status: HydrationStatus = {
    mode: 'idle',
    lastHydratedAt: null,
    scope: null,
    graph: EMPTY_GRAPH_SUMMARY,
    conventions: EMPTY_CONVENTION_SUMMARY,
    warmedEmbeddingCount: 0,
    recentSessionActionCount: 0
  };

  public constructor(options: ContextHydratorOptions) {
    this.graphIndexer = options.graphIndexer;
    this.conventionIngester = options.conventionIngester;
    this.store = options.store;
    this.sessionLog = options.sessionLog;
    this.embeddingCache = options.embeddingCache;
    this.warmEmbedding = options.warmEmbedding;
    this.topChunkLimit = options.topChunkLimit ?? DEFAULT_TOP_CHUNK_LIMIT;
    this.recentActionLimit = options.recentActionLimit ?? DEFAULT_RECENT_ACTION_LIMIT;
    this.nowProvider = options.nowProvider ?? (() => new Date());
  }

  public async ensureHydrated(scope?: MemoryScope): Promise<HydrationStatus> {
    const normalizedScope = normalizeMemoryScope(scope);
    const shouldHydrateProjectContext = normalizedScope.level !== 'global';
    const graph = shouldHydrateProjectContext
      ? await this.graphIndexer.ensureIndexed()
      : EMPTY_GRAPH_SUMMARY;
    const conventions = shouldHydrateProjectContext
      ? await this.conventionIngester.collectWithSummary()
      : {
          ...EMPTY_CONVENTION_SUMMARY,
          chunks: []
        };
    const warmedEmbeddingCount = await this.warmTopChunkEmbeddings(normalizedScope);
    const recentSessionActionCount = this.readRecentActionCount(normalizedScope);

    this.status = {
      mode: this.status.lastHydratedAt === null ? 'cold' : 'warm',
      lastHydratedAt: this.nowProvider().toISOString(),
      scope: normalizedScope,
      graph,
      conventions: {
        fileCount: conventions.fileCount,
        chunkCount: conventions.chunkCount,
        lastCollectedAt: conventions.lastCollectedAt,
        changed: conventions.changed
      },
      warmedEmbeddingCount,
      recentSessionActionCount
    };

    return this.getStatus();
  }

  public getStatus(): HydrationStatus {
    return {
      ...this.status,
      scope: this.status.scope ? { ...this.status.scope } : null,
      graph: { ...this.status.graph },
      conventions: { ...this.status.conventions }
    };
  }

  private async warmTopChunkEmbeddings(scope: MemoryScope): Promise<number> {
    const chunks = [
      ...this.store.getByTier(1, { scope, visibility: 'visible' }),
      ...this.store.getByTier(2, { scope, visibility: 'visible' })
    ];

    const topics = chunks
      .filter((chunk) => chunk.topic.trim().length > 0)
      .sort((left, right) => {
        if (left.accessCount === right.accessCount) {
          const accessComparison = compareIsoTimestamps(left.lastAccessedAt, right.lastAccessedAt);
          if (accessComparison === 0) {
            return right.decayScore - left.decayScore;
          }

          return accessComparison;
        }

        return right.accessCount - left.accessCount;
      })
      .map((chunk) => chunk.topic);

    const uniqueTopics: string[] = [];
    const seenTopics = new Set<string>();

    for (const topic of topics) {
      if (seenTopics.has(topic) || this.embeddingCache.has(topic)) {
        continue;
      }

      seenTopics.add(topic);
      uniqueTopics.push(topic);

      if (uniqueTopics.length >= this.topChunkLimit) {
        break;
      }
    }

    for (const topic of uniqueTopics) {
      await this.warmEmbedding(topic);
    }

    return uniqueTopics.length;
  }

  private readRecentActionCount(scope: MemoryScope): number {
    if (scope.level === 'session' && scope.sessionId !== undefined) {
      return this.sessionLog.listForSession(scope.sessionId, this.recentActionLimit).length;
    }

    return this.sessionLog.list({
      scope,
      visibility: 'visible',
      limit: this.recentActionLimit
    }).length;
  }
}
