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

  it('normalizes non-string compression fields into valid string YAML fields', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: 'content: [\"a\",\"b\"]\nmessageCount: 2\nmeta:\n  x: 1'
          }),
          { status: 200 }
        )
    });

    const compressed = await client.compress('hello world', 'conversation');
    expect(compressed).toContain('content:');
    expect(compressed).toContain('messageCount:');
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

  it('pads embedding vector to expected dimensions when Ollama returns smaller vectors', async () => {
    const client = new OllamaLLMClient({
      expectedEmbeddingDimensions: 5,
      fetchImpl: async () => new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] }), { status: 200 })
    });

    const embedding = await client.generateEmbedding('abc');
    expect(embedding).toEqual([0.1, 0.2, 0.3, 0, 0]);
  });

  it('truncates embedding vector to expected dimensions when Ollama returns larger vectors', async () => {
    const client = new OllamaLLMClient({
      expectedEmbeddingDimensions: 2,
      fetchImpl: async () => new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] }), { status: 200 })
    });

    const embedding = await client.generateEmbedding('abc');
    expect(embedding).toEqual([0.1, 0.2]);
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

  it('throws when normalized compression fields are unsupported types', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: 'content: null'
          }),
          { status: 200 }
        )
    });

    await expect(client.compress('c', 'knowledge')).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when compression YAML is not a mapping object', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: '- one\n- two'
          }),
          { status: 200 }
        )
    });

    await expect(client.compress('c', 'knowledge')).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when compression YAML mapping is empty', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: '{}'
          }),
          { status: 200 }
        )
    });

    await expect(client.compress('c', 'knowledge')).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when compression YAML contains empty keys', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            response: '\"\": value'
          }),
          { status: 200 }
        )
    });

    await expect(client.compress('c', 'knowledge')).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when question generation response is not valid JSON array', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () => new Response(JSON.stringify({ response: '{"bad":true}' }), { status: 200 })
    });

    await expect(client.generateQuestions('content', 2)).rejects.toBeInstanceOf(CompressionError);
  });

  it('throws when question generation response is not JSON', async () => {
    const client = new OllamaLLMClient({
      fetchImpl: async () => new Response(JSON.stringify({ response: 'not-json' }), { status: 200 })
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
