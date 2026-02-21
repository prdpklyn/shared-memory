import type { LLMClient } from '../compression/llm-client.js';
import type { MemoryType } from '../core/types.js';
export type LocalDeterministicLLMClientOptions = {
    embeddingDimensions: number;
    maxSummaryChars?: number;
};
export declare function buildDeterministicEmbedding(text: string, dimensions: number): number[];
export declare class LocalDeterministicLLMClient implements LLMClient {
    private readonly embeddingDimensions;
    private readonly maxSummaryChars;
    constructor(options: LocalDeterministicLLMClientOptions);
    compress(content: string, memoryType: MemoryType): Promise<string>;
    generateQuestions(content: string, count: number): Promise<string[]>;
    answerFromContext(question: string, context: string): Promise<string>;
    generateEmbedding(text: string): Promise<number[]>;
}
