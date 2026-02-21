import { cosineSimilarity } from './tier-zero-filter.js';
function getChunkText(chunk) {
    return chunk.compressedContent ?? chunk.content;
}
function compareByScore(left, right) {
    if (left.score !== right.score) {
        return right.score - left.score;
    }
    return left.chunk.id.localeCompare(right.chunk.id);
}
export function scoreChunks(chunks, queryEmbedding, chunkEmbeddings) {
    if (chunks.length === 0) {
        return [];
    }
    const maxDecayScore = Math.max(0, ...chunks.map((chunk) => chunk.decayScore));
    const scored = chunks.map((chunk) => {
        const chunkEmbedding = chunkEmbeddings.get(chunk.id);
        const embeddingSimilarity = chunkEmbedding === undefined ? 0 : cosineSimilarity(queryEmbedding, chunkEmbedding);
        const accessWeight = maxDecayScore === 0 ? 0 : chunk.decayScore / maxDecayScore;
        const score = 0.7 * embeddingSimilarity + 0.3 * accessWeight;
        return {
            chunk,
            score,
            embeddingSimilarity,
            accessWeight
        };
    });
    return scored.sort(compareByScore);
}
export function topK(scored, k, maxTokens, tokenCounter) {
    if (scored.length === 0 || k <= 0 || maxTokens <= 0) {
        return [];
    }
    const sorted = [...scored].sort(compareByScore);
    const selected = [];
    let usedTokens = 0;
    for (const candidate of sorted) {
        if (selected.length >= k) {
            break;
        }
        const candidateTokens = Math.max(0, tokenCounter.estimateTokens(getChunkText(candidate.chunk)));
        if (usedTokens + candidateTokens > maxTokens) {
            continue;
        }
        selected.push(candidate);
        usedTokens += candidateTokens;
    }
    return selected;
}
//# sourceMappingURL=relevance-scorer.js.map