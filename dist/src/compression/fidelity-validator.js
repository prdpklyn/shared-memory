function normalizeText(text) {
    return text
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
function toTokenFrequency(text) {
    const map = new Map();
    const normalized = normalizeText(text);
    if (!normalized) {
        return map;
    }
    const tokens = normalized.split(' ');
    for (const token of tokens) {
        const current = map.get(token) ?? 0;
        map.set(token, current + 1);
    }
    return map;
}
export function semanticSimilarity(left, right) {
    const leftFreq = toTokenFrequency(left);
    const rightFreq = toTokenFrequency(right);
    if (leftFreq.size === 0 && rightFreq.size === 0) {
        return 1;
    }
    let dot = 0;
    let leftMagnitude = 0;
    let rightMagnitude = 0;
    for (const value of leftFreq.values()) {
        leftMagnitude += value * value;
    }
    for (const value of rightFreq.values()) {
        rightMagnitude += value * value;
    }
    for (const [token, leftValue] of leftFreq.entries()) {
        const rightValue = rightFreq.get(token) ?? 0;
        dot += leftValue * rightValue;
    }
    if (leftMagnitude === 0 || rightMagnitude === 0) {
        return 0;
    }
    return dot / (Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude));
}
function answersMatch(expected, actual) {
    const normalizedExpected = normalizeText(expected);
    const normalizedActual = normalizeText(actual);
    if (!normalizedExpected || !normalizedActual) {
        return normalizedExpected === normalizedActual;
    }
    if (normalizedExpected === normalizedActual) {
        return true;
    }
    return semanticSimilarity(normalizedExpected, normalizedActual) > 0.8;
}
export class FidelityValidator {
    llmClient;
    constructor(llmClient) {
        this.llmClient = llmClient;
    }
    async validate(original, compressed, questionCount = 10) {
        if (!original.trim()) {
            return {
                score: 0,
                questionCount: 0,
                correctCount: 0,
                mismatches: []
            };
        }
        const questions = await this.llmClient.generateQuestions(original, questionCount);
        if (questions.length === 0) {
            return {
                score: 0,
                questionCount: 0,
                correctCount: 0,
                mismatches: []
            };
        }
        const answerPairs = await Promise.all(questions.map(async (question) => {
            const [actual, expected] = await Promise.all([
                this.llmClient.answerFromContext(question, compressed),
                this.llmClient.answerFromContext(question, original)
            ]);
            return {
                question,
                expected,
                actual
            };
        }));
        const mismatches = [];
        let correctCount = 0;
        for (const pair of answerPairs) {
            if (answersMatch(pair.expected, pair.actual)) {
                correctCount += 1;
            }
            else {
                mismatches.push(pair);
            }
        }
        return {
            score: correctCount / answerPairs.length,
            questionCount: answerPairs.length,
            correctCount,
            mismatches
        };
    }
    async validateBatch(pairs) {
        return Promise.all(pairs.map((pair) => this.validate(pair.original, pair.compressed)));
    }
}
//# sourceMappingURL=fidelity-validator.js.map