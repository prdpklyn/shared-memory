import YAML from 'yaml';
const DEFAULT_MAX_SUMMARY_CHARS = 320;
function normalizeWhitespace(text) {
    return text.replace(/\s+/g, ' ').trim();
}
function splitSentences(text) {
    return text
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence.length > 0);
}
function tokenize(text) {
    const tokens = normalizeWhitespace(text.toLowerCase())
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(' ')
        .map((token) => token.trim())
        .filter((token) => token.length > 1);
    return new Set(tokens);
}
function overlapScore(left, right) {
    if (left.size === 0 || right.size === 0) {
        return 0;
    }
    let overlap = 0;
    for (const token of left) {
        if (right.has(token)) {
            overlap += 1;
        }
    }
    return overlap / Math.max(left.size, right.size);
}
function toUInt32(value) {
    return value >>> 0;
}
function fnv1a32(text) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193);
        hash = toUInt32(hash);
    }
    return hash;
}
function xorshift32(seed) {
    let value = toUInt32(seed);
    value ^= toUInt32(value << 13);
    value ^= value >>> 17;
    value ^= toUInt32(value << 5);
    return toUInt32(value);
}
export function buildDeterministicEmbedding(text, dimensions) {
    if (!Number.isInteger(dimensions) || dimensions <= 0) {
        throw new Error('embeddingDimensions must be a positive integer');
    }
    const embedding = [];
    let seed = fnv1a32(text.length === 0 ? '__empty__' : text);
    for (let index = 0; index < dimensions; index += 1) {
        seed = xorshift32(seed + index + 1);
        const normalized = (seed / 0xffffffff) * 2 - 1;
        embedding.push(normalized);
    }
    let magnitude = 0;
    for (const value of embedding) {
        magnitude += value * value;
    }
    if (magnitude === 0) {
        /* c8 ignore next */
        return Array.from({ length: dimensions }, () => 0);
    }
    const inverseMagnitude = 1 / Math.sqrt(magnitude);
    return embedding.map((value) => value * inverseMagnitude);
}
export class LocalDeterministicLLMClient {
    embeddingDimensions;
    maxSummaryChars;
    constructor(options) {
        if (!Number.isInteger(options.embeddingDimensions) || options.embeddingDimensions <= 0) {
            throw new Error('embeddingDimensions must be a positive integer');
        }
        this.embeddingDimensions = options.embeddingDimensions;
        this.maxSummaryChars = options.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS;
    }
    async compress(content, memoryType) {
        const summary = normalizeWhitespace(content).slice(0, this.maxSummaryChars);
        const payload = {
            mt: memoryType,
            sum: summary.length > 0 ? summary : 'EMPTY',
            len: String(content.length)
        };
        return YAML.stringify(payload).trim();
    }
    async generateQuestions(content, count) {
        const normalizedCount = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1));
        const sentences = splitSentences(content);
        if (sentences.length === 0) {
            return Array.from({ length: normalizedCount }, (_, index) => `Q${index + 1}: What is stated?`);
        }
        const questions = [];
        for (let index = 0; index < normalizedCount; index += 1) {
            const sentence = sentences[index % sentences.length] ?? sentences[0] ?? 'content';
            const trimmed = sentence.slice(0, 90);
            questions.push(`Q${index + 1}: What does this state - "${trimmed}"?`);
        }
        return questions;
    }
    async answerFromContext(question, context) {
        const questionTokens = tokenize(question);
        const lines = context
            .split('\n')
            .map((line) => normalizeWhitespace(line))
            .filter((line) => line.length > 0);
        let bestLine = null;
        let bestScore = 0;
        for (const line of lines) {
            const score = overlapScore(questionTokens, tokenize(line));
            if (score > bestScore) {
                bestScore = score;
                bestLine = line;
            }
        }
        if (!bestLine || bestScore <= 0) {
            return 'NOT_FOUND';
        }
        return bestLine.slice(0, 220);
    }
    async generateEmbedding(text) {
        return buildDeterministicEmbedding(text, this.embeddingDimensions);
    }
}
//# sourceMappingURL=local-llm-client.js.map