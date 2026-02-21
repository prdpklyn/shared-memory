import type { MemoryType } from '../core/types.js';
export interface LLMClient {
    compress(content: string, memoryType: MemoryType): Promise<string>;
    generateQuestions(content: string, count: number): Promise<string[]>;
    answerFromContext(question: string, context: string): Promise<string>;
    generateEmbedding(text: string): Promise<number[]>;
}
export declare class CompressionError extends Error {
    constructor(message: string, options?: ErrorOptions);
}
export declare class RateLimitError extends Error {
    readonly retryAfterMs: number;
    constructor(message: string, retryAfterMs?: number, options?: ErrorOptions);
}
export declare class TimeoutError extends Error {
    constructor(message: string, options?: ErrorOptions);
}
export declare class APIError extends Error {
    readonly statusCode: number | null;
    constructor(message: string, statusCode?: number | null, options?: ErrorOptions);
}
type MessageInput = {
    model: string;
    max_tokens: number;
    messages: Array<{
        role: 'user';
        content: string;
    }>;
};
export type MessageResponseBlock = {
    type: string;
    text?: string;
};
export type MessageResponse = {
    content: MessageResponseBlock[];
};
export type AnthropicClientLike = {
    messages: {
        create(payload: MessageInput, options?: {
            timeout?: number;
            signal?: AbortSignal;
        }): Promise<MessageResponse>;
    };
};
export type EmbeddingProvider = (text: string, signal: AbortSignal) => Promise<number[]>;
export type AnthropicLLMClientOptions = {
    apiKey?: string;
    model?: string;
    embeddingModel?: string;
    timeoutMs?: number;
    baseUrl?: string;
    anthropicClient?: AnthropicClientLike;
    fetchImpl?: typeof fetch;
    embeddingProvider?: EmbeddingProvider;
};
export declare function parseRetryAfterMs(rawRetryAfter: string | null | undefined, nowMs?: number): number | null;
export declare function extractTextResponse(message: MessageResponse): string;
export declare function parseCompressionYaml(responseText: string): unknown;
export declare function validateCompressionYamlStructure(parsed: unknown): asserts parsed is Record<string, string>;
export declare function parseAndValidateCompressionYaml(responseText: string): Record<string, string>;
export declare class AnthropicLLMClient implements LLMClient {
    private readonly apiKey;
    private readonly model;
    private readonly embeddingModel;
    private readonly timeoutMs;
    private readonly baseUrl;
    private readonly client;
    private readonly fetchImpl;
    private readonly embeddingProvider;
    constructor(options: AnthropicLLMClientOptions);
    compress(content: string, memoryType: MemoryType): Promise<string>;
    generateQuestions(content: string, count: number): Promise<string[]>;
    answerFromContext(question: string, context: string): Promise<string>;
    generateEmbedding(text: string): Promise<number[]>;
    private requestText;
    private withTimeout;
    private requestEmbeddingFromAnthropic;
    private mapError;
}
export {};
