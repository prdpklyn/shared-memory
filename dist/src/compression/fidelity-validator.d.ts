import type { LLMClient } from './llm-client.js';
export interface FidelityScore {
    score: number;
    questionCount: number;
    correctCount: number;
    mismatches: Array<{
        question: string;
        expected: string;
        actual: string;
    }>;
}
export declare function semanticSimilarity(left: string, right: string): number;
export declare class FidelityValidator {
    private readonly llmClient;
    constructor(llmClient: LLMClient);
    validate(original: string, compressed: string, questionCount?: number): Promise<FidelityScore>;
    validateBatch(pairs: Array<{
        original: string;
        compressed: string;
    }>): Promise<FidelityScore[]>;
}
