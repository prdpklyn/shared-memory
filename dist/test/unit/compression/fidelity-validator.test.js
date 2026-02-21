import { describe, expect, it } from 'vitest';
import { FidelityValidator, semanticSimilarity } from '../../../src/compression/fidelity-validator.js';
class MockLLMClient {
    questions;
    answerByContext;
    throwOnQuestions;
    constructor(options) {
        this.questions = options.questions ?? [];
        this.answerByContext = options.answerByContext ?? {};
        this.throwOnQuestions = options.throwOnQuestions ?? false;
    }
    async compress(content, memoryType) {
        return `${memoryType}:${content}`;
    }
    async generateQuestions(_content, _count) {
        if (this.throwOnQuestions) {
            throw new Error('question generation failed');
        }
        return this.questions;
    }
    async answerFromContext(question, context) {
        return this.answerByContext[context]?.[question] ?? 'NOT_FOUND';
    }
    async generateEmbedding(text) {
        return [text.length];
    }
}
describe('FidelityValidator', () => {
    it('returns score 1.0 for matching answers', async () => {
        const original = 'ORIGINAL';
        const compressed = 'COMPRESSED';
        const llm = new MockLLMClient({
            questions: ['What is the SLA?', 'Who owns deployment?'],
            answerByContext: {
                [original]: {
                    'What is the SLA?': 'SLA is 1 hour.',
                    'Who owns deployment?': 'Platform team owns deployment.'
                },
                [compressed]: {
                    'What is the SLA?': 'SLA is 1 hour.',
                    'Who owns deployment?': 'Platform team owns deployment.'
                }
            }
        });
        const validator = new FidelityValidator(llm);
        const result = await validator.validate(original, compressed, 2);
        expect(result.score).toBe(1);
        expect(result.correctCount).toBe(2);
        expect(result.questionCount).toBe(2);
        expect(result.mismatches).toEqual([]);
    });
    it('returns score < 1.0 when answers mismatch', async () => {
        const original = 'ORIGINAL';
        const compressed = 'COMPRESSED';
        const llm = new MockLLMClient({
            questions: ['What is the timeout?', 'How many retries?'],
            answerByContext: {
                [original]: {
                    'What is the timeout?': 'Timeout is 30 seconds.',
                    'How many retries?': 'Retries are 3.'
                },
                [compressed]: {
                    'What is the timeout?': 'Timeout is 30 seconds.',
                    'How many retries?': 'Retries are 5.'
                }
            }
        });
        const validator = new FidelityValidator(llm);
        const result = await validator.validate(original, compressed, 2);
        expect(result.score).toBeLessThan(1);
        expect(result.correctCount).toBe(1);
        expect(result.questionCount).toBe(2);
        expect(result.mismatches).toHaveLength(1);
        expect(result.mismatches[0]?.question).toBe('How many retries?');
    });
    it('returns score 0 when original is empty', async () => {
        const llm = new MockLLMClient({
            throwOnQuestions: true
        });
        const validator = new FidelityValidator(llm);
        const result = await validator.validate('   ', 'compressed');
        expect(result.score).toBe(0);
        expect(result.questionCount).toBe(0);
        expect(result.correctCount).toBe(0);
        expect(result.mismatches).toEqual([]);
    });
    it('throws when question generation fails', async () => {
        const llm = new MockLLMClient({
            throwOnQuestions: true
        });
        const validator = new FidelityValidator(llm);
        await expect(validator.validate('original', 'compressed')).rejects.toThrow('question generation failed');
    });
    it('returns zero score when question generation returns no questions', async () => {
        const llm = new MockLLMClient({
            questions: []
        });
        const validator = new FidelityValidator(llm);
        const result = await validator.validate('original', 'compressed');
        expect(result.score).toBe(0);
        expect(result.questionCount).toBe(0);
    });
    it('validates batches in order', async () => {
        const llm = new MockLLMClient({
            questions: ['Q1'],
            answerByContext: {
                originalA: { Q1: 'same' },
                compressedA: { Q1: 'same' },
                originalB: { Q1: 'same' },
                compressedB: { Q1: 'different' }
            }
        });
        const validator = new FidelityValidator(llm);
        const results = await validator.validateBatch([
            { original: 'originalA', compressed: 'compressedA' },
            { original: 'originalB', compressed: 'compressedB' }
        ]);
        expect(results).toHaveLength(2);
        expect(results[0]?.score).toBe(1);
        expect(results[1]?.score).toBeLessThan(1);
    });
    it('computes semantic similarity edge cases', () => {
        expect(semanticSimilarity('', '')).toBe(1);
        expect(semanticSimilarity('token', '')).toBe(0);
        expect(semanticSimilarity('same phrase', 'same phrase')).toBeCloseTo(1, 12);
    });
});
//# sourceMappingURL=fidelity-validator.test.js.map