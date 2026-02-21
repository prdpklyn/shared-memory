import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APIError, AnthropicLLMClient, CompressionError, RateLimitError, TimeoutError, extractTextResponse, parseAndValidateCompressionYaml, parseRetryAfterMs } from '../../../src/compression/llm-client.js';
function loadFixture(filename) {
    const fullPath = path.join(process.cwd(), 'test', 'fixtures', 'compression', filename);
    return readFileSync(fullPath, 'utf8');
}
function createMessageClient(create, timeoutMs = 30_000, fetchImpl) {
    const anthropicClient = {
        messages: {
            create
        }
    };
    return new AnthropicLLMClient({
        apiKey: 'test-key',
        timeoutMs,
        anthropicClient,
        fetchImpl
    });
}
function message(text) {
    return {
        content: [
            {
                type: 'text',
                text
            }
        ]
    };
}
describe('AnthropicLLMClient', () => {
    it('parses Retry-After values from both seconds and date format', () => {
        expect(parseRetryAfterMs('2')).toBe(2_000);
        expect(parseRetryAfterMs('invalid')).toBeNull();
        const now = 1_700_000_000_000;
        const headerDate = new Date(now + 5_000).toUTCString();
        expect(parseRetryAfterMs(headerDate, now)).toBe(5_000);
    });
    it('extractTextResponse throws when no text blocks are present', () => {
        expect(() => extractTextResponse({
            content: [{ type: 'tool_use' }]
        })).toThrow(APIError);
    });
    it('validates compression YAML structure helper', () => {
        expect(parseAndValidateCompressionYaml('desc: "ok"')).toEqual({ desc: 'ok' });
        expect(() => parseAndValidateCompressionYaml('')).toThrow(CompressionError);
        expect(() => parseAndValidateCompressionYaml('- item')).toThrow(CompressionError);
        expect(() => parseAndValidateCompressionYaml('desc: 123')).toThrow(CompressionError);
    });
    it('throws when API key is missing', () => {
        const previous = process.env.ANTHROPIC_API_KEY;
        delete process.env.ANTHROPIC_API_KEY;
        try {
            expect(() => new AnthropicLLMClient({
                anthropicClient: {
                    messages: {
                        create: async () => message('ok')
                    }
                },
                fetchImpl: async () => new Response('{}', { status: 200 })
            })).toThrow(APIError);
        }
        finally {
            if (previous !== undefined) {
                process.env.ANTHROPIC_API_KEY = previous;
            }
        }
    });
    it('returns compressed YAML text for valid fixture response', async () => {
        const fixture = loadFixture('profile-update-response.yaml');
        const client = createMessageClient(async () => message(fixture));
        await expect(client.compress('raw profile content', 'profile')).resolves.toBe(fixture.trim());
    });
    it('throws CompressionError for invalid YAML response', async () => {
        const fixture = loadFixture('malformed-response.txt');
        const client = createMessageClient(async () => message(fixture));
        await expect(client.compress('content', 'conversation')).rejects.toBeInstanceOf(CompressionError);
    });
    it('throws RateLimitError with retryAfterMs on 429 response', async () => {
        const rateLimitCause = Object.assign(new Error('rate limited'), {
            status: 429,
            headers: new Headers({ 'retry-after': '2' })
        });
        const client = createMessageClient(async () => {
            throw rateLimitCause;
        });
        await expect(client.compress('content', 'knowledge')).rejects.toBeInstanceOf(RateLimitError);
        try {
            await client.compress('content', 'knowledge');
            throw new Error('Expected compress to throw RateLimitError');
        }
        catch (error) {
            expect(error).toBeInstanceOf(RateLimitError);
            const typedError = error;
            expect(typedError.retryAfterMs).toBe(2_000);
        }
    });
    it('throws TimeoutError when request exceeds timeout', async () => {
        const client = createMessageClient(async () => new Promise(() => undefined), 10);
        await expect(client.compress('content', 'project')).rejects.toBeInstanceOf(TimeoutError);
    });
    it('throws APIError for network failures', async () => {
        const client = createMessageClient(async () => {
            throw new Error('socket hang up');
        });
        await expect(client.compress('content', 'conversation')).rejects.toBeInstanceOf(APIError);
    });
    it('maps abort-like failures to TimeoutError', async () => {
        const client = createMessageClient(async () => {
            throw { name: 'AbortError' };
        });
        await expect(client.compress('content', 'conversation')).rejects.toBeInstanceOf(TimeoutError);
    });
    it('maps generic status errors to APIError with status code', async () => {
        const client = createMessageClient(async () => {
            throw {
                status: 500,
                message: 'server broke'
            };
        });
        await expect(client.compress('content', 'conversation')).rejects.toMatchObject({
            name: 'APIError',
            statusCode: 500
        });
    });
    it('maps unknown thrown values to APIError', async () => {
        const client = createMessageClient(async () => {
            throw 'bad';
        });
        await expect(client.compress('content', 'conversation')).rejects.toBeInstanceOf(APIError);
    });
    it('normalizes question generation count and validates JSON payload', async () => {
        const client = createMessageClient(async () => message(JSON.stringify([' Q1 ', 'Q2'])));
        await expect(client.generateQuestions('content', 0)).resolves.toEqual(['Q1']);
    });
    it('throws CompressionError on malformed question generation payload', async () => {
        const nonJsonClient = createMessageClient(async () => message('not-json'));
        await expect(nonJsonClient.generateQuestions('content', 2)).rejects.toBeInstanceOf(CompressionError);
        const nonArrayClient = createMessageClient(async () => message(JSON.stringify({ question: 'Q1' })));
        await expect(nonArrayClient.generateQuestions('content', 2)).rejects.toBeInstanceOf(CompressionError);
        const emptyClient = createMessageClient(async () => message('   '));
        await expect(emptyClient.generateQuestions('content', 2)).rejects.toBeInstanceOf(APIError);
        const nonStringClient = createMessageClient(async () => message(JSON.stringify([1, 'Q2'])));
        await expect(nonStringClient.generateQuestions('content', 2)).rejects.toBeInstanceOf(CompressionError);
        const blankStringsClient = createMessageClient(async () => message(JSON.stringify(['   ', '\n'])));
        await expect(blankStringsClient.generateQuestions('content', 2)).rejects.toBeInstanceOf(CompressionError);
    });
    it('trims answer output from context responses', async () => {
        const client = createMessageClient(async () => message('  answer  '));
        await expect(client.answerFromContext('q', 'ctx')).resolves.toBe('answer');
    });
    it('returns embedding vector from embedding endpoint payload', async () => {
        const fetchImpl = async () => new Response(JSON.stringify({
            data: [
                {
                    embedding: [0.1, 0.2, 0.3]
                }
            ]
        }), {
            status: 200,
            headers: {
                'content-type': 'application/json'
            }
        });
        const client = createMessageClient(async () => message('[]'), 30_000, fetchImpl);
        await expect(client.generateEmbedding('embed me')).resolves.toEqual([0.1, 0.2, 0.3]);
    });
    it('maps embedding rate-limit and http errors', async () => {
        const rateLimitedFetch = async () => new Response('{}', {
            status: 429,
            headers: { 'retry-after': '1' }
        });
        const httpErrorFetch = async () => new Response('{}', { status: 500 });
        const rateClient = createMessageClient(async () => message('[]'), 30_000, rateLimitedFetch);
        await expect(rateClient.generateEmbedding('x')).rejects.toBeInstanceOf(RateLimitError);
        const httpClient = createMessageClient(async () => message('[]'), 30_000, httpErrorFetch);
        await expect(httpClient.generateEmbedding('x')).rejects.toBeInstanceOf(APIError);
    });
    it('throws CompressionError for malformed embedding payloads', async () => {
        const malformedPayloadFetch = async () => new Response(JSON.stringify({ data: [{}] }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
        });
        const nonFinitePayloadFetch = async () => new Response(JSON.stringify({
            data: [{ embedding: [1, 'bad'] }]
        }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
        });
        const malformedClient = createMessageClient(async () => message('[]'), 30_000, malformedPayloadFetch);
        await expect(malformedClient.generateEmbedding('x')).rejects.toBeInstanceOf(CompressionError);
        const nonFiniteClient = createMessageClient(async () => message('[]'), 30_000, nonFinitePayloadFetch);
        await expect(nonFiniteClient.generateEmbedding('x')).rejects.toBeInstanceOf(CompressionError);
    });
    it('throws CompressionError for empty embedding vectors', async () => {
        const emptyEmbeddingFetch = async () => new Response(JSON.stringify({
            data: [{ embedding: [] }]
        }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
        });
        const client = createMessageClient(async () => message('[]'), 30_000, emptyEmbeddingFetch);
        await expect(client.generateEmbedding('x')).rejects.toBeInstanceOf(CompressionError);
    });
    it('maps private error branches for abort and generic status', () => {
        const client = createMessageClient(async () => message('ok'));
        const internal = client;
        const abortMapped = internal.mapError({ name: 'AbortError' });
        expect(abortMapped).toBeInstanceOf(TimeoutError);
        const statusMapped = internal.mapError({ status: 503, message: 'downstream unavailable' });
        expect(statusMapped).toBeInstanceOf(APIError);
        expect(statusMapped.statusCode).toBe(503);
    });
});
//# sourceMappingURL=llm-client.test.js.map