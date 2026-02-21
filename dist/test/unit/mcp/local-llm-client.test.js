import { describe, expect, it } from 'vitest';
import { parseAndValidateCompressionYaml } from '../../../src/compression/llm-client.js';
import { LocalDeterministicLLMClient, buildDeterministicEmbedding } from '../../../src/mcp/local-llm-client.js';
describe('LocalDeterministicLLMClient', () => {
    it('produces valid compression YAML with non-empty string values', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const compressed = await client.compress('Alpha beta gamma delta.', 'profile');
        const parsed = parseAndValidateCompressionYaml(compressed);
        expect(parsed.mt).toBe('profile');
        expect((parsed.sum ?? '').length).toBeGreaterThan(0);
        expect(parsed.len).toBe('23');
    });
    it('compresses empty content to EMPTY summary sentinel', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const compressed = await client.compress('', 'profile');
        const parsed = parseAndValidateCompressionYaml(compressed);
        expect(parsed.sum).toBe('EMPTY');
    });
    it('creates deterministic embeddings with configured dimensions', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 16 });
        const first = await client.generateEmbedding('same input');
        const second = await client.generateEmbedding('same input');
        const third = await client.generateEmbedding('different input');
        expect(first).toEqual(second);
        expect(first).toHaveLength(16);
        expect(third).not.toEqual(first);
    });
    it('returns NOT_FOUND when context does not match the question', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const answer = await client.answerFromContext('Where is the moon?', 'alpha beta gamma');
        expect(answer).toBe('NOT_FOUND');
    });
    it('returns best matching line when there is overlap', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const answer = await client.answerFromContext('What is the current status?', 'status: green\nowner: team');
        expect(answer).toContain('status: green');
    });
    it('returns NOT_FOUND when question has no tokens', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const answer = await client.answerFromContext('?!', 'something useful');
        expect(answer).toBe('NOT_FOUND');
    });
    it('buildDeterministicEmbedding validates dimensions', () => {
        expect(() => buildDeterministicEmbedding('x', 0)).toThrow(/positive integer/);
    });
    it('constructor validates embeddingDimensions', () => {
        expect(() => new LocalDeterministicLLMClient({ embeddingDimensions: 0 })).toThrow(/positive integer/);
    });
    it('generateQuestions always returns at least one question', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const questions = await client.generateQuestions('', -10);
        expect(questions).toHaveLength(1);
        expect(questions[0]).toContain('Q1');
    });
    it('generateQuestions uses sentence content when provided', async () => {
        const client = new LocalDeterministicLLMClient({ embeddingDimensions: 8 });
        const questions = await client.generateQuestions('First sentence. Second sentence.', 2);
        expect(questions).toHaveLength(2);
        expect(questions[0]).toContain('First sentence');
    });
});
//# sourceMappingURL=local-llm-client.test.js.map