import type {
  MemoryChunk,
  MemoryScope,
  MemoryScopeQuery,
  RetrievalResult,
  RetrievalScorerWeights,
  Tier,
  TierZeroIndex,
  TokenCounter
} from '../core/types.js';

import type { TierZeroFilter } from './tier-zero-filter.js';
import { scoreChunks, topK, type ScoredChunk } from './relevance-scorer.js';

type MaybePromise<T> = T | Promise<T>;

type SearchResult = {
  id: string;
  distance: number;
};

export type RetrievalStore = {
  getTierZeroIndex(): MaybePromise<TierZeroIndex | null>;
  getByTier(tier: Tier, query?: MemoryScopeQuery): MaybePromise<MemoryChunk[]>;
  getById(id: string): MaybePromise<MemoryChunk | null>;
  getByIds(ids: string[], query?: MemoryScopeQuery): MaybePromise<MemoryChunk[]>;
  recordAccess(id: string): MaybePromise<void>;
  recordAccessBatch(ids: string[]): MaybePromise<void>;
};

export type RetrievalVectorIndex = {
  search(queryEmbedding: number[], topK: number): MaybePromise<SearchResult[]>;
  getEmbedding(id: string): MaybePromise<number[] | null>;
};

export type RetrievalPipelineConfig = {
  tier2TopK: number;
  tier2MaxTokens: number;
  scorerWeights: RetrievalScorerWeights;
};

export type RetrievalPipelineDependencies = {
  store: RetrievalStore;
  vectorIndex: RetrievalVectorIndex;
  tierZeroFilter: TierZeroFilter;
  relevanceScorer: typeof scoreChunks;
  tokenCounter: TokenCounter;
  config: RetrievalPipelineConfig;
};

function getChunkText(chunk: MemoryChunk): string {
  return chunk.compressedContent ?? chunk.content;
}

function toPromise<T>(value: MaybePromise<T>): Promise<T> {
  return Promise.resolve(value);
}

function sumTokenEstimates(tokenCounter: TokenCounter, texts: string[]): number {
  let total = 0;
  for (const text of texts) {
    total += tokenCounter.estimateTokens(text);
  }
  return total;
}

export class RetrievalPipeline {
  private readonly store: RetrievalStore;
  private readonly vectorIndex: RetrievalVectorIndex;
  private readonly tierZeroFilter: TierZeroFilter;
  private readonly relevanceScorer: typeof scoreChunks;
  private readonly tokenCounter: TokenCounter;
  private readonly config: RetrievalPipelineConfig;

  public constructor({
    store,
    vectorIndex,
    tierZeroFilter,
    relevanceScorer,
    tokenCounter,
    config
  }: RetrievalPipelineDependencies) {
    this.store = store;
    this.vectorIndex = vectorIndex;
    this.tierZeroFilter = tierZeroFilter;
    this.relevanceScorer = relevanceScorer;
    this.tokenCounter = tokenCounter;
    this.config = config;
  }

  public async retrieve(query: string, scope?: MemoryScope): Promise<RetrievalResult> {
    const startedAtMs = Date.now();
    const scopeQuery: MemoryScopeQuery | undefined = scope === undefined
      ? undefined
      : {
        scope,
        visibility: 'visible'
      };

    const queryEmbeddingPromise = this.tierZeroFilter.getQueryEmbedding(query);
    const tierZeroPromise = toPromise(this.store.getTierZeroIndex());
    const tierOnePromise = toPromise(this.store.getByTier(1, scopeQuery));

    const [queryEmbedding, tierZero, tierOne] = await Promise.all([
      queryEmbeddingPromise,
      tierZeroPromise,
      tierOnePromise
    ]);

    let tierTwo: MemoryChunk[] = [];
    const shouldSearchTierTwo = tierZero === null
      || this.tierZeroFilter.shouldQueryTierTwo(queryEmbedding, tierZero);

    if (shouldSearchTierTwo) {
      const searchResults = await toPromise(this.vectorIndex.search(queryEmbedding, this.config.tier2TopK));
      const uniqueSearchResults = this.uniqueSearchResults(searchResults);
      const tierTwoCandidates = await this.loadTierTwoCandidates(uniqueSearchResults, scopeQuery);
      const chunkEmbeddings = await this.loadTierTwoEmbeddings(tierTwoCandidates);
      const scored = this.relevanceScorer(
        tierTwoCandidates,
        queryEmbedding,
        chunkEmbeddings,
        this.config.scorerWeights
      );
      const selected = topK(scored, this.config.tier2TopK, this.config.tier2MaxTokens, this.tokenCounter);

      tierTwo = selected.map((entry) => entry.chunk);
      await toPromise(this.store.recordAccessBatch(tierTwo.map((chunk) => chunk.id)));
    }

    const totalTokenEstimate = this.calculateTokenEstimate(tierZero, tierOne, tierTwo);

    return {
      tierZero,
      tierOne,
      tierTwo,
      totalTokenEstimate,
      retrievalLatencyMs: Date.now() - startedAtMs
    };
  }

  private uniqueSearchResults(results: SearchResult[]): SearchResult[] {
    const seen = new Set<string>();
    const unique: SearchResult[] = [];

    for (const result of results) {
      if (seen.has(result.id)) {
        continue;
      }

      seen.add(result.id);
      unique.push(result);
    }

    return unique;
  }

  private async loadTierTwoCandidates(results: SearchResult[], query?: MemoryScopeQuery): Promise<MemoryChunk[]> {
    const ids = results.map((result) => result.id);
    const chunks = await toPromise(this.store.getByIds(ids, query));
    return chunks;
  }

  private async loadTierTwoEmbeddings(chunks: MemoryChunk[]): Promise<Map<string, number[]>> {
    const entries = await Promise.all(
      chunks.map(async (chunk) => ({
        id: chunk.id,
        embedding: await toPromise(this.vectorIndex.getEmbedding(chunk.id))
      }))
    );

    const byId = new Map<string, number[]>();
    for (const entry of entries) {
      if (entry.embedding !== null) {
        byId.set(entry.id, entry.embedding);
      }
    }

    return byId;
  }

  private calculateTokenEstimate(
    tierZero: TierZeroIndex | null,
    tierOne: MemoryChunk[],
    tierTwo: MemoryChunk[]
  ): number {
    const texts: string[] = [];

    if (tierZero !== null) {
      texts.push(tierZero.content);
    }

    for (const chunk of tierOne) {
      texts.push(getChunkText(chunk));
    }

    for (const chunk of tierTwo) {
      texts.push(getChunkText(chunk));
    }

    return sumTokenEstimates(this.tokenCounter, texts);
  }
}

export type { ScoredChunk };
