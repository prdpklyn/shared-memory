import type {
  MemoryChunk,
  MemoryScope,
  RetrievalResult,
  TierZeroIndex,
  TokenCounter
} from '../../core/types.js';
import { cosineSimilarity } from '../../retrieval/tier-zero-filter.js';
import type { Candidate, CandidateSource, SourceRequest } from '../types.js';

type MaybePromise<T> = T | Promise<T>;

type MemoryRetrievalPipeline = {
  retrieve(query: string, scope?: MemoryScope): Promise<RetrievalResult>;
};

type MemoryVectorIndex = {
  getEmbedding(id: string): MaybePromise<number[] | null>;
};

type MemorySourceOptions = {
  retrievalPipeline: MemoryRetrievalPipeline;
  vectorIndex: MemoryVectorIndex;
  tokenCounter: TokenCounter;
};

function getChunkText(chunk: MemoryChunk): string {
  return chunk.compressedContent ?? chunk.content;
}

function formatChunkContent(chunk: MemoryChunk): string {
  return `[memory/${chunk.memoryType}] topic=${chunk.topic}\n${getChunkText(chunk)}`;
}

function computeDecisionValue(chunk: MemoryChunk): number {
  if (chunk.cluster === 'DECISIONS') {
    return 1;
  }

  if (chunk.memoryType === 'profile' || chunk.memoryType === 'project') {
    return 0.85;
  }

  if (chunk.memoryType === 'knowledge') {
    return 0.7;
  }

  return 0.5;
}

function computeTierZeroSimilarity(queryEmbedding: number[], tierZero: TierZeroIndex): number {
  const embeddings = Object.values(tierZero.topicEmbeddings);
  if (embeddings.length === 0) {
    return 0;
  }

  return Math.max(
    ...embeddings.map((embedding) => cosineSimilarity(queryEmbedding, embedding))
  );
}

function normalizeDecayScores(chunks: MemoryChunk[]): Map<string, number> {
  const maxDecay = Math.max(0, ...chunks.map((chunk) => chunk.decayScore));
  const byId = new Map<string, number>();
  for (const chunk of chunks) {
    byId.set(chunk.id, maxDecay === 0 ? 0 : chunk.decayScore / maxDecay);
  }
  return byId;
}

export class MemorySource implements CandidateSource {
  public readonly name = 'memory-store';
  public readonly sourceType = 'memory' as const;

  private readonly retrievalPipeline: MemoryRetrievalPipeline;
  private readonly vectorIndex: MemoryVectorIndex;
  private readonly tokenCounter: TokenCounter;

  public constructor(options: MemorySourceOptions) {
    this.retrievalPipeline = options.retrievalPipeline;
    this.vectorIndex = options.vectorIndex;
    this.tokenCounter = options.tokenCounter;
  }

  public async generate(request: SourceRequest): Promise<Candidate[]> {
    const result = await this.retrievalPipeline.retrieve(request.query, request.scope);
    const chunks = [...result.tierOne, ...result.tierTwo];
    const normalizedDecay = normalizeDecayScores(chunks);
    const candidates: Candidate[] = [];

    if (result.tierZero !== null) {
      const content = `[memory/tier0] topics=${result.tierZero.topics.join(', ')}\n${result.tierZero.content}`;
      candidates.push({
        id: result.tierZero.id,
        sourceType: this.sourceType,
        content,
        tokenCount: Math.max(1, this.tokenCounter.estimateTokens(content)),
        embedding: null,
        scope: request.scope,
        signals: {
          semanticSimilarity: computeTierZeroSimilarity(request.queryEmbedding, result.tierZero),
          decayScore: 1,
          sessionRecency: 0,
          graphRank: 0,
          decisionValue: 0.85
        },
        provenance: {
          ingestionTime: result.tierZero.updatedAt,
          sourceId: result.tierZero.id
        }
      });
    }

    for (const chunk of chunks) {
      const content = formatChunkContent(chunk);
      const embedding = await Promise.resolve(this.vectorIndex.getEmbedding(chunk.id));
      const semanticSimilarity = embedding === null ? 0 : cosineSimilarity(request.queryEmbedding, embedding);

      candidates.push({
        id: chunk.id,
        sourceType: this.sourceType,
        content,
        tokenCount: Math.max(1, this.tokenCounter.estimateTokens(content)),
        embedding,
        scope: chunk.scope,
        signals: {
          semanticSimilarity,
          decayScore: normalizedDecay.get(chunk.id) ?? 0,
          sessionRecency: 0,
          graphRank: 0,
          decisionValue: computeDecisionValue(chunk)
        },
        provenance: {
          sourceFile: typeof chunk.metadata.source === 'string' ? chunk.metadata.source : undefined,
          ingestionTime: chunk.createdAt,
          lastAccessed: chunk.lastAccessedAt ?? undefined,
          topic: chunk.topic,
          sourceId: chunk.id
        }
      });
    }

    return candidates;
  }
}

export const __internal = Object.freeze({
  computeDecisionValue,
  computeTierZeroSimilarity,
  formatChunkContent,
  normalizeDecayScores
});
