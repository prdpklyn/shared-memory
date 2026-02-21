export function replaceChunks(store, chunks) {
    for (const chunk of chunks) {
        store.deleteById(chunk.id);
    }
}
export function buildPendingChunkInput(input) {
    return {
        memoryType: input.memoryType,
        tier: input.tier,
        topic: input.topic,
        cluster: input.cluster,
        content: input.content,
        rawCharCount: input.content.length,
        compressionStatus: 'pending',
        compressionRetries: 0,
        compressionError: null,
        embeddingStatus: 'pending',
        accessCount: 0,
        decayScore: 1,
        related: [...(input.related ?? [])],
        sourceIngester: input.sourceIngester,
        metadata: { ...input.metadata },
        lastAccessedAt: null
    };
}
//# sourceMappingURL=write-helpers.js.map