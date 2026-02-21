import type { MemoryChunk, MemoryFormatterFns, MemoryIngester } from '../core/types.js';
import type { LLMClient } from '../compression/llm-client.js';
import { MemoryStore } from '../storage/memory-store.js';
export type ConversationMessage = {
    role: string;
    content: string;
};
export type ConversationInput = {
    messages: ConversationMessage[];
    topic?: string;
};
type ConversationLLMClient = Pick<LLMClient, 'answerFromContext'>;
type FormatterDependency = Pick<MemoryFormatterFns, 'formatForStorage'>;
export type ConversationSummarizerOptions = {
    store: MemoryStore;
    llmClient: ConversationLLMClient;
    formatter?: FormatterDependency;
    topicCharLimit?: number;
};
export declare class ConversationSummarizer implements MemoryIngester<ConversationInput, MemoryChunk> {
    readonly memoryType = "conversation";
    readonly updateSemantics = "summarize";
    private readonly store;
    private readonly llmClient;
    private readonly formatter;
    private readonly topicCharLimit;
    constructor(options: ConversationSummarizerOptions);
    ingest(input: ConversationInput): Promise<MemoryChunk>;
}
export {};
