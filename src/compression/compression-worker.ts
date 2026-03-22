import type { CompressionWorkerConfig, MemoryChunk } from '../core/types.js';
import { MemoryStore } from '../storage/memory-store.js';
import { VectorIndex } from '../storage/vector-index.js';
import { transition } from './compression-state-machine.js';
import { FidelityValidator } from './fidelity-validator.js';
import {
  RateLimitError,
  parseAndValidateCompressionYaml,
  type LLMClient
} from './llm-client.js';

export type CompressionWorkerRuntimeConfig = CompressionWorkerConfig & {
  pollIntervalMs?: number;
};

export type CompressionWorkerOptions = {
  store: MemoryStore;
  llmClient: LLMClient;
  validator: FidelityValidator;
  vectorIndex: VectorIndex;
  config: CompressionWorkerRuntimeConfig;
  onFidelityScore?: (score: number) => void;
};

type ProcessResult = {
  processed: number;
  failed: number;
};

const DEFAULT_POLL_INTERVAL_MS = 5_000;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return 'Unknown compression error';
}

export class CompressionWorker {
  private readonly store: MemoryStore;
  private readonly llmClient: LLMClient;
  private readonly validator: FidelityValidator;
  private readonly vectorIndex: VectorIndex;
  private readonly config: CompressionWorkerRuntimeConfig;
  private readonly onFidelityScore?: (score: number) => void;

  private readonly pollIntervalMs: number;

  private running = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private startupPromise: Promise<void> | null = null;
  private inFlightPass: Promise<ProcessResult> | null = null;
  private pausedUntilMs = 0;

  public constructor(options: CompressionWorkerOptions) {
    this.store = options.store;
    this.llmClient = options.llmClient;
    this.validator = options.validator;
    this.vectorIndex = options.vectorIndex;
    this.config = options.config;
    this.onFidelityScore = options.onFidelityScore;
    this.pollIntervalMs = options.config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  }

  public start(): void {
    if (this.running) {
      return;
    }

    this.running = true;
    this.startupPromise = this.initializeLoop();
  }

  public async stop(): Promise<void> {
    this.running = false;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.startupPromise) {
      await this.startupPromise;
      this.startupPromise = null;
    }

    if (this.inFlightPass) {
      await this.inFlightPass;
    }
  }

  public async processOnce(): Promise<ProcessResult> {
    if (Date.now() < this.pausedUntilMs) {
      return { processed: 0, failed: 0 };
    }

    const pendingChunks = this.store.getPendingCompression(this.config.maxConcurrency);
    if (pendingChunks.length === 0) {
      return { processed: 0, failed: 0 };
    }

    let processed = 0;
    let failed = 0;
    let nextIndex = 0;
    let poolPaused = false;

    const workerCount = Math.min(this.config.maxConcurrency, pendingChunks.length);

    const runWorker = async (): Promise<void> => {
      while (true) {
        if (poolPaused || Date.now() < this.pausedUntilMs) {
          return;
        }

        const currentIndex = nextIndex;
        nextIndex += 1;
        const chunk = pendingChunks[currentIndex];

        if (!chunk) {
          return;
        }

        try {
          await this.processChunk(chunk);
          processed += 1;
        } catch (error) {
          if (error instanceof RateLimitError) {
            poolPaused = true;
            this.pausePool(error.retryAfterMs);
            await this.resetChunkToPendingAfterRateLimit(chunk, error);
            return;
          }

          failed += 1;
          await this.handleChunkFailure(chunk, error);
        }
      }
    };

    const workers = Array.from({ length: workerCount }, () => runWorker());
    await Promise.all(workers);

    if (this.vectorIndex.needsRebuild()) {
      this.vectorIndex.rebuild();
    }

    return { processed, failed };
  }

  public async recoverStale(): Promise<number> {
    const staleChunks = this.store.getStaleCompressing(this.config.staleTimeoutMs);
    const retryWaitingChunks = this.store.getRetryWaiting();
    let recoveredCount = 0;

    for (const chunk of staleChunks) {
      try {
        const retryWaitState = transition(chunk, 'retry_wait');
        this.store.updateCompressionStatus(chunk.id, retryWaitState, 'Recovered stale compression state.');

        const updated = this.store.getById(chunk.id);
        if (!updated) {
          continue;
        }

        const pendingState = transition(updated, 'pending');
        this.store.updateCompressionStatus(chunk.id, pendingState);
        recoveredCount += 1;
      } catch {
        // Skip chunks that cannot transition cleanly; processOnce will not touch them.
      }
    }

    for (const chunk of retryWaitingChunks) {
      try {
        const pendingState = transition(chunk, 'pending');
        this.store.updateCompressionStatus(chunk.id, pendingState);
        recoveredCount += 1;
      } catch {
        // Skip chunks that cannot transition cleanly.
      }
    }

    return recoveredCount;
  }

  private async initializeLoop(): Promise<void> {
    await this.recoverStale();

    if (!this.running) {
      return;
    }

    await this.runScheduledPass();

    if (!this.running) {
      return;
    }

    /* c8 ignore next */
    this.pollTimer = setInterval(() => {
      void this.runScheduledPass();
    }, this.pollIntervalMs);
  }

  private async runScheduledPass(): Promise<void> {
    /* c8 ignore next */
    if (!this.running || this.inFlightPass) {
      return;
    }

    this.inFlightPass = this.processOnce();

    try {
      await this.inFlightPass;
    } finally {
      this.inFlightPass = null;
    }
  }

  private async processChunk(chunk: MemoryChunk): Promise<void> {
    const compressingState = transition(chunk, 'compressing');
    this.store.updateCompressionStatus(chunk.id, compressingState);

    const compressed = await this.llmClient.compress(chunk.content, chunk.memoryType);
    parseAndValidateCompressionYaml(compressed);
    const fidelity = await this.validator.validate(chunk.content, compressed);
    this.onFidelityScore?.(fidelity.score);

    if (fidelity.score < this.config.fidelityThreshold) {
      throw new Error(
        `Compression fidelity ${fidelity.score.toFixed(2)} below threshold ${this.config.fidelityThreshold.toFixed(2)}`
      );
    }

    const embedding = await this.llmClient.generateEmbedding(compressed);
    this.vectorIndex.upsert(chunk.id, embedding);
    this.store.updateCompressed(chunk.id, compressed, compressed.length);
  }

  private async handleChunkFailure(chunk: MemoryChunk, error: unknown): Promise<void> {
    this.store.incrementRetries(chunk.id);

    const refreshed = this.store.getById(chunk.id);
    if (!refreshed) {
      return;
    }

    const targetState =
      refreshed.compressionRetries >= this.config.maxRetries
        ? transition(refreshed, 'failed')
        : transition(refreshed, 'retry_wait');

    this.store.updateCompressionStatus(chunk.id, targetState, toErrorMessage(error));

    if (targetState === 'retry_wait') {
      const retryWaitChunk = this.store.getById(chunk.id);
      if (!retryWaitChunk) {
        return;
      }

      const pendingState = transition(retryWaitChunk, 'pending');
      this.store.updateCompressionStatus(chunk.id, pendingState);
    }
  }

  private async resetChunkToPendingAfterRateLimit(
    chunk: MemoryChunk,
    error: RateLimitError
  ): Promise<void> {
    const refreshed = this.store.getById(chunk.id);
    if (!refreshed) {
      return;
    }

    const retryWaitState = transition(refreshed, 'retry_wait');
    this.store.updateCompressionStatus(chunk.id, retryWaitState, toErrorMessage(error));

    const retryWaitChunk = this.store.getById(chunk.id);
    /* c8 ignore next */
    if (!retryWaitChunk) {
      return;
    }

    const pendingState = transition(retryWaitChunk, 'pending');
    this.store.updateCompressionStatus(chunk.id, pendingState);
  }

  private pausePool(retryAfterMs: number): void {
    const pauseMs = retryAfterMs > 0 ? retryAfterMs : this.config.rateLimitPauseMs;
    this.pausedUntilMs = Date.now() + pauseMs;
  }
}
