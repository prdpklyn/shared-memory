import type { CompressionWorkerConfig } from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';
import { VectorIndex } from '../storage/vector-index.js';
import { FidelityValidator } from './fidelity-validator.js';
import { type LLMClient } from './llm-client.js';
export type CompressionWorkerRuntimeConfig = CompressionWorkerConfig & {
    pollIntervalMs?: number;
};
export type CompressionWorkerOptions = {
    store: MemoryStore;
    llmClient: LLMClient;
    validator: FidelityValidator;
    vectorIndex: VectorIndex;
    config: CompressionWorkerRuntimeConfig;
};
type ProcessResult = {
    processed: number;
    failed: number;
};
export declare class CompressionWorker {
    private readonly store;
    private readonly llmClient;
    private readonly validator;
    private readonly vectorIndex;
    private readonly config;
    private readonly pollIntervalMs;
    private running;
    private pollTimer;
    private startupPromise;
    private inFlightPass;
    private pausedUntilMs;
    constructor(options: CompressionWorkerOptions);
    start(): void;
    stop(): Promise<void>;
    processOnce(): Promise<ProcessResult>;
    recoverStale(): Promise<number>;
    private initializeLoop;
    private runScheduledPass;
    private processChunk;
    private handleChunkFailure;
    private resetChunkToPendingAfterRateLimit;
    private pausePool;
}
export {};
