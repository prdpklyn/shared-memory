import type { TokenCounter } from '../core/types.js';
import type { MemoryChunk } from '../core/types.js';

import { cosineSimilarity } from './tier-zero-filter.js';

export type ScoredChunk = {
  chunk: MemoryChunk;
  score: number;
  embeddingSimilarity: number;
  accessWeight: number;
};

function getChunkText(chunk: MemoryChunk): string {
  return chunk.compressedContent ?? chunk.content;
}

function compareByScore(left: ScoredChunk, right: ScoredChunk): number {
  if (left.score !== right.score) {
    return right.score - left.score;
  }

  return left.chunk.id.localeCompare(right.chunk.id);
}

export function scoreChunks(
  chunks: MemoryChunk[],
  queryEmbedding: number[],
  chunkEmbeddings: Map<string, number[]>
): ScoredChunk[] {
  if (chunks.length === 0) {
    return [];
  }

  const maxDecayScore = Math.max(0, ...chunks.map((chunk) => chunk.decayScore));

  const scored = chunks.map((chunk) => {
    const chunkEmbedding = chunkEmbeddings.get(chunk.id);
    const embeddingSimilarity =
      chunkEmbedding === undefined ? 0 : cosineSimilarity(queryEmbedding, chunkEmbedding);
    const accessWeight = maxDecayScore === 0 ? 0 : chunk.decayScore / maxDecayScore;
    const score = 0.7 * embeddingSimilarity + 0.3 * accessWeight;

    return {
      chunk,
      score,
      embeddingSimilarity,
      accessWeight
    };
  });

  return scored.sort(compareByScore);
}

export function topK(
  scored: ScoredChunk[],
  k: number,
  maxTokens: number,
  tokenCounter: TokenCounter
): ScoredChunk[] {
  if (scored.length === 0 || k <= 0 || maxTokens <= 0) {
    return [];
  }

  const sorted = [...scored].sort(compareByScore);
  const selected: ScoredChunk[] = [];
  let usedTokens = 0;

  for (const candidate of sorted) {
    if (selected.length >= k) {
      break;
    }

    const candidateTokens = Math.max(0, tokenCounter.estimateTokens(getChunkText(candidate.chunk)));
    if (usedTokens + candidateTokens > maxTokens) {
      continue;
    }

    selected.push(candidate);
    usedTokens += candidateTokens;
  }

  return selected;
}
