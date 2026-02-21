import type { TokenCounter, Tier, RetrievalResult, MemoryChunk, TierZeroIndex } from '../core/types.js';

import type { TierZeroFilter } from './tier-zero-filter.js';
import { scoreChunks, topK, type ScoredChunk } from './relevance-scorer.js';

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

function getChunkText(chunk: MemoryChunk): string {
  return chunk.compressedContent ?? chunk.content;
}

function toPromise<T>(value: MaybePromise<T>): Promise<T> {
  return Promise.resolve(value);
}

function clamp(min: number, value: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function distanceToSimilarity(distance: number): number {
  return clamp(-1, 1 - distance, 1);
}

function buildSimilarityEmbeddings(results: SearchResult[]): Map<string, number[]> {
  const embeddings = new Map<string, number[]>();

  for (const result of results) {
    const similarity = distanceToSimilarity(result.distance);
    const orthogonalComponent = Math.sqrt(Math.max(0, 1 - similarity * similarity));
    embeddings.set(result.id, [similarity, orthogonalComponent]);
  }

  return embeddings;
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

  public async retrieve(query: string): Promise<RetrievalResult> {
    const startedAtMs = Date.now();

    const queryEmbeddingPromise = this.tierZeroFilter.getQueryEmbedding(query);
    const tierZeroPromise = toPromise(this.store.getTierZeroIndex());
    const tierOnePromise = toPromise(this.store.getByTier(1));

    const [queryEmbedding, tierZero, tierOne] = await Promise.all([
      queryEmbeddingPromise,
      tierZeroPromise,
      tierOnePromise
    ]);

    let tierTwo: MemoryChunk[] = [];

    if (tierZero !== null && this.tierZeroFilter.shouldQueryTierTwo(queryEmbedding, tierZero)) {
      const searchResults = await toPromise(this.vectorIndex.search(queryEmbedding, this.config.tier2TopK));
      const uniqueSearchResults = this.uniqueSearchResults(searchResults);
      const tierTwoCandidates = await this.loadTierTwoCandidates(uniqueSearchResults);
      const chunkEmbeddings = buildSimilarityEmbeddings(uniqueSearchResults);
      const scored = this.relevanceScorer(tierTwoCandidates, [1, 0], chunkEmbeddings);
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

  private async loadTierTwoCandidates(results: SearchResult[]): Promise<MemoryChunk[]> {
    const ids = results.map((result) => result.id);
    const chunks = await toPromise(this.store.getByIds(ids));
    return chunks;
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
