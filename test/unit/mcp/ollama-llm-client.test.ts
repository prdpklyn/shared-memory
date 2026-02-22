import { describe, expect, it } from 'vitest';

import { CompressionError, TimeoutError } from '../../../src/compression/llm-client.js';
import { OllamaLLMClient } from '../../../src/mcp/ollama-llm-client.js';

describe('OllamaLLMClient', () => {
  it('parses YAML compression output from /api/generate', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: 'sum: quick summary\nlen: "10"\nmt: profile'
          }),
          { status: 200 }
        )
    });

    const compressed = await client.compress('hello world', 'profile');
    expect(compressed).toContain('sum:');
  });

  it('parses generated questions from JSON array response', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: '["Q1?","Q2?"]'
          }),
          { status: 200 }
        )
    });

    const questions = await client.generateQuestions('content', 2);
    expect(questions).toEqual(['Q1?', 'Q2?']);
  });

  it('returns embedding vector from /api/embeddings', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/embeddings')) {
          return new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] }), { status: 200 });
        }
        return new Response(JSON.stringify({ response: 'sum: ok\nlen: "1"\nmt: profile' }), { status: 200 });
      }
    });

    const embedding = await client.generateEmbedding('abc');
    expect(embedding).toEqual([0.1, 0.2, 0.3]);
  });

  it('throws CompressionError on non-200 responses', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () => new Response('boom', { status: 500, statusText: 'Server Error' })
    });

    await expect(client.answerFromContext('q', 'ctx')).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws TimeoutError on aborted requests', async () => {
    const client = new OllamaLLMClient({
      timeoutMs: 5,
      fetchImpl: async (_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal;
        await new Promise<void>((resolve, reject) => {
          if (!signal) {
            resolve();
            return;
          }
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
        return new Response('{}', { status: 200 });
      }
    });

    await expect(client.answerFromContext('q', 'ctx')).rejects.toBeInstanceOf(TimeoutError);
  });

  it('throws when generate output is empty', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () => new Response(JSON.stringify({ response: '' }), { status: 200 })
    });

    await expect(client.answerFromContext('q', 'ctx')).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when question generation response is not valid JSON array', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () => new Response(JSON.stringify({ response: '{"bad":true}' }), { status: 200 })
    });

    await expect(client.generateQuestions('content', 2)).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when embeddings contain non-finite values', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () => new Response(JSON.stringify({ embedding: [0.1, 'bad', 0.3] }), { status: 200 })
    });

    await expect(client.generateEmbedding('abc')).rejects.toBeInstanceOf(CompressionError);
  });
});
