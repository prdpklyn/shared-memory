import { transition } from './compression-state-machine.js';
import { RateLimitError, parseAndValidateCompressionYaml } from './llm-client.js';
const DEFAULT_POLL_INTERVAL_MS = 5_000;
function toErrorMessage(error) {
    if (error instanceof Error) {
        return error.message;
    }
    return 'Unknown compression error';
}
export class CompressionWorker {
    store;
    llmClient;
    validator;
    vectorIndex;
    config;
    pollIntervalMs;
    running = false;
    pollTimer = null;
    startupPromise = null;
    inFlightPass = null;
    pausedUntilMs = 0;
    constructor(options) {
        this.store = options.store;
        this.llmClient = options.llmClient;
        this.validator = options.validator;
        this.vectorIndex = options.vectorIndex;
        this.config = options.config;
        this.pollIntervalMs = options.config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    }
    start() {
        if (this.running) {
            return;
        }
        this.running = true;
        this.startupPromise = this.initializeLoop();
    }
    async stop() {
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
    async processOnce() {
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
        const runWorker = async () => {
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
                }
                catch (error) {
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
    async recoverStale() {
        const staleChunks = this.store.getStaleCompressing(this.config.staleTimeoutMs);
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
            }
            catch {
                // Skip chunks that cannot transition cleanly; processOnce will not touch them.
            }
        }
        return recoveredCount;
    }
    async initializeLoop() {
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
    async runScheduledPass() {
        /* c8 ignore next */
        if (!this.running || this.inFlightPass) {
            return;
        }
        this.inFlightPass = this.processOnce();
        try {
            await this.inFlightPass;
        }
        finally {
            this.inFlightPass = null;
        }
    }
    async processChunk(chunk) {
        const compressingState = transition(chunk, 'compressing');
        this.store.updateCompressionStatus(chunk.id, compressingState);
        const compressed = await this.llmClient.compress(chunk.content, chunk.memoryType);
        parseAndValidateCompressionYaml(compressed);
        this.store.updateCompressed(chunk.id, compressed, compressed.length);
        const embedding = await this.llmClient.generateEmbedding(compressed);
        this.vectorIndex.upsert(chunk.id, embedding);
        // Keep validator dependency explicit for worker wiring, even when fidelity checks are deferred.
        void this.validator;
    }
    async handleChunkFailure(chunk, error) {
        this.store.incrementRetries(chunk.id);
        const refreshed = this.store.getById(chunk.id);
        if (!refreshed) {
            return;
        }
        const targetState = refreshed.compressionRetries >= this.config.maxRetries
            ? transition(refreshed, 'failed')
            : transition(refreshed, 'retry_wait');
        this.store.updateCompressionStatus(chunk.id, targetState, toErrorMessage(error));
    }
    async resetChunkToPendingAfterRateLimit(chunk, error) {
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
    pausePool(retryAfterMs) {
        const pauseMs = retryAfterMs > 0 ? retryAfterMs : this.config.rateLimitPauseMs;
        this.pausedUntilMs = Date.now() + pauseMs;
    }
}
//# sourceMappingURL=compression-worker.js.map