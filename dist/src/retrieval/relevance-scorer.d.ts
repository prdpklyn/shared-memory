import type { TokenCounter } from '../core/types.js';
import type { MemoryChunk } from '../core/types.js';
export type ScoredChunk = {
    chunk: MemoryChunk;
    score: number;
    embeddingSimilarity: number;
    accessWeight: number;
};
export declare function scoreChunks(chunks: MemoryChunk[], queryEmbedding: number[], chunkEmbeddings: Map<string, number[]>): ScoredChunk[];
export declare function topK(scored: ScoredChunk[], k: number, maxTokens: number, tokenCounter: TokenCounter): ScoredChunk[];
