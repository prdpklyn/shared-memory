export function cosineSimilarity(a, b) {
    if (a.length !== b.length) {
        throw new Error(`Vector dimension mismatch: ${a.length} !== ${b.length}`);
    }
    if (a.length === 0) {
        throw new Error('Cannot compute cosine similarity for empty vectors');
    }
    let dot = 0;
    let magnitudeA = 0;
    let magnitudeB = 0;
    for (let index = 0; index < a.length; index += 1) {
        const valueA = a[index];
        const valueB = b[index];
        if (valueA === undefined || valueB === undefined) {
            throw new Error('Vector values are missing');
        }
        if (!Number.isFinite(valueA) || !Number.isFinite(valueB)) {
            throw new Error('Vector contains non-finite value');
        }
        dot += valueA * valueB;
        magnitudeA += valueA * valueA;
        magnitudeB += valueB * valueB;
    }
    if (magnitudeA === 0 || magnitudeB === 0) {
        return 0;
    }
    const similarity = dot / (Math.sqrt(magnitudeA) * Math.sqrt(magnitudeB));
    return Math.max(-1, Math.min(1, similarity));
}
export class TierZeroFilter {
    store;
    embeddingCache;
    llmClient;
    constructor({ store, embeddingCache, llmClient }) {
        this.store = store;
        this.embeddingCache = embeddingCache;
        this.llmClient = llmClient;
    }
    shouldQueryTierTwo(queryEmbedding, tierZero, threshold = 0.3) {
        void this.store;
        for (const topicEmbedding of Object.values(tierZero.topicEmbeddings)) {
            const similarity = cosineSimilarity(queryEmbedding, topicEmbedding);
            if (similarity > threshold) {
                return true;
            }
        }
        return false;
    }
    async getQueryEmbedding(query) {
        const cachedEmbedding = this.embeddingCache.get(query);
        if (cachedEmbedding !== null) {
            return cachedEmbedding;
        }
        const embedding = await this.llmClient.generateEmbedding(query);
        this.embeddingCache.set(query, embedding);
        return [...embedding];
    }
}
//# sourceMappingURL=tier-zero-filter.js.map