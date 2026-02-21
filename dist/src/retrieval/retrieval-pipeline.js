import { topK } from './relevance-scorer.js';
function getChunkText(chunk) {
    return chunk.compressedContent ?? chunk.content;
}
function toPromise(value) {
    return Promise.resolve(value);
}
function clamp(min, value, max) {
    return Math.max(min, Math.min(max, value));
}
function distanceToSimilarity(distance) {
    return clamp(-1, 1 - distance, 1);
}
function buildSimilarityEmbeddings(results) {
    const embeddings = new Map();
    for (const result of results) {
        const similarity = distanceToSimilarity(result.distance);
        const orthogonalComponent = Math.sqrt(Math.max(0, 1 - similarity * similarity));
        embeddings.set(result.id, [similarity, orthogonalComponent]);
    }
    return embeddings;
}
function sumTokenEstimates(tokenCounter, texts) {
    let total = 0;
    for (const text of texts) {
        total += tokenCounter.estimateTokens(text);
    }
    return total;
}
export class RetrievalPipeline {
    store;
    vectorIndex;
    tierZeroFilter;
    relevanceScorer;
    tokenCounter;
    config;
    constructor({ store, vectorIndex, tierZeroFilter, relevanceScorer, tokenCounter, config }) {
        this.store = store;
        this.vectorIndex = vectorIndex;
        this.tierZeroFilter = tierZeroFilter;
        this.relevanceScorer = relevanceScorer;
        this.tokenCounter = tokenCounter;
        this.config = config;
    }
    async retrieve(query) {
        const startedAtMs = Date.now();
        const queryEmbeddingPromise = this.tierZeroFilter.getQueryEmbedding(query);
        const tierZeroPromise = toPromise(this.store.getTierZeroIndex());
        const tierOnePromise = toPromise(this.store.getByTier(1));
        const [queryEmbedding, tierZero, tierOne] = await Promise.all([
            queryEmbeddingPromise,
            tierZeroPromise,
            tierOnePromise
        ]);
        let tierTwo = [];
        if (tierZero !== null && this.tierZeroFilter.shouldQueryTierTwo(queryEmbedding, tierZero)) {
            const searchResults = await toPromise(this.vectorIndex.search(queryEmbedding, this.config.tier2TopK));
            const uniqueSearchResults = this.uniqueSearchResults(searchResults);
            const tierTwoCandidates = await this.loadTierTwoCandidates(uniqueSearchResults);
            const chunkEmbeddings = buildSimilarityEmbeddings(uniqueSearchResults);
            const scored = this.relevanceScorer(tierTwoCandidates, [1, 0], chunkEmbeddings);
            const selected = topK(scored, this.config.tier2TopK, this.config.tier2MaxTokens, this.tokenCounter);
            tierTwo = selected.map((entry) => entry.chunk);
            await toPromise(this.store.recordAccessBatch(tierTwo.map((chunk) => chunk.id)));
        }
        const totalTokenEstimate = this.calculateTokenEstimate(tierZero, tierOne, tierTwo);
        return {
            tierZero,
            tierOne,
            tierTwo,
            totalTokenEstimate,
            retrievalLatencyMs: Date.now() - startedAtMs
        };
    }
    uniqueSearchResults(results) {
        const seen = new Set();
        const unique = [];
        for (const result of results) {
            if (seen.has(result.id)) {
                continue;
            }
            seen.add(result.id);
            unique.push(result);
        }
        return unique;
    }
    async loadTierTwoCandidates(results) {
        const ids = results.map((result) => result.id);
        const chunks = await toPromise(this.store.getByIds(ids));
        return chunks;
    }
    calculateTokenEstimate(tierZero, tierOne, tierTwo) {
        const texts = [];
        if (tierZero !== null) {
            texts.push(tierZero.content);
        }
        for (const chunk of tierOne) {
            texts.push(getChunkText(chunk));
        }
        for (const chunk of tierTwo) {
            texts.push(getChunkText(chunk));
        }
        return sumTokenEstimates(this.tokenCounter, texts);
    }
}
//# sourceMappingURL=retrieval-pipeline.js.map