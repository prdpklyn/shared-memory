import Anthropic, {
  APIConnectionError as AnthropicAPIConnectionError,
  APIConnectionTimeoutError as AnthropicAPIConnectionTimeoutError,
  APIError as AnthropicSDKAPIError,
  RateLimitError as AnthropicSDKRateLimitError
} from '@anthropic-ai/sdk';
import { parse as parseYaml } from 'yaml';

import type { MemoryType } from '../core/types.js';

const DEFAULT_MODEL = 'claude-sonnet-4-5-20250929';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_EMBEDDING_MODEL = 'claude-embedding-1';
const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
const DEFAULT_RATE_LIMIT_PAUSE_MS = 60_000;

export interface LLMClient {
  compress(content: string, memoryType: MemoryType): Promise<string>;
  generateQuestions(content: string, count: number): Promise<string[]>;
  answerFromContext(question: string, context: string): Promise<string>;
  generateEmbedding(text: string): Promise<number[]>;
}

export class CompressionError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CompressionError';
  }
}

export class RateLimitError extends Error {
  public readonly retryAfterMs: number;

  public constructor(message: string, retryAfterMs = DEFAULT_RATE_LIMIT_PAUSE_MS, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export class TimeoutError extends Error {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TimeoutError';
  }
}

export class APIError extends Error {
  public readonly statusCode: number | null;

  public constructor(message: string, statusCode: number | null = null, options?: ErrorOptions) {
    super(message, options);
    this.name = 'APIError';
    this.statusCode = statusCode;
  }
}

type MessageInput = {
  model: string;
  max_tokens: number;
  messages: Array<{ role: 'user'; content: string }>;
};

export type MessageResponseBlock = {
  type: string;
  text?: string;
};

export type MessageResponse = {
  content: MessageResponseBlock[];
};

export type AnthropicClientLike = {
  messages: {
    create(
      payload: MessageInput,
      options?: {
        timeout?: number;
        signal?: AbortSignal;
      }
    ): Promise<MessageResponse>;
  };
};

export type EmbeddingProvider = (text: string, signal: AbortSignal) => Promise<number[]>;

export type AnthropicLLMClientOptions = {
  apiKey?: string;
  model?: string;
  embeddingModel?: string;
  timeoutMs?: number;
  baseUrl?: string;
  anthropicClient?: AnthropicClientLike;
  fetchImpl?: typeof fetch;
  embeddingProvider?: EmbeddingProvider;
};

type ErrorWithStatus = {
  message?: string;
  status?: unknown;
  headers?: Headers | Record<string, string> | null;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getHeader(
  headers: Headers | Record<string, string> | null | undefined,
  name: string
): string | null {
  if (!headers) {
    return null;
  }

  if (headers instanceof Headers) {
    return headers.get(name);
  }

  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key ? headers[key] ?? null : null;
}

export function parseRetryAfterMs(
  rawRetryAfter: string | null | undefined,
  nowMs = Date.now()
): number | null {
  if (!rawRetryAfter) {
    return null;
  }

  const numericSeconds = Number(rawRetryAfter);
  if (Number.isFinite(numericSeconds) && numericSeconds >= 0) {
    return Math.round(numericSeconds * 1000);
  }

  const absoluteTimestamp = Date.parse(rawRetryAfter);
  if (Number.isNaN(absoluteTimestamp)) {
    return null;
  }

  return Math.max(absoluteTimestamp - nowMs, 0);
}

function parseEmbeddingPayload(payload: unknown): number[] {
  if (isPlainObject(payload) && Array.isArray(payload.embedding)) {
    return validateEmbeddingVector(payload.embedding);
  }

  if (isPlainObject(payload) && Array.isArray(payload.data) && payload.data.length > 0) {
    const first = payload.data[0];
    if (isPlainObject(first) && Array.isArray(first.embedding)) {
      return validateEmbeddingVector(first.embedding);
    }
  }

  throw new CompressionError('Embedding response does not include an embedding vector.');
}

function validateEmbeddingVector(vector: unknown[]): number[] {
  const parsed: number[] = [];

  for (const value of vector) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new CompressionError('Embedding vector contains a non-finite value.');
    }
    parsed.push(value);
  }

  if (parsed.length === 0) {
    throw new CompressionError('Embedding vector is empty.');
  }

  return parsed;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException
      ? error.name === 'AbortError'
      : isPlainObject(error) && typeof error.name === 'string' && error.name === 'AbortError'
  );
}

function hasStatus(error: unknown): error is ErrorWithStatus {
  return isPlainObject(error) && 'status' in error;
}

export function extractTextResponse(message: MessageResponse): string {
  const text = message.content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text?.trim() ?? '')
    .filter((segment) => segment.length > 0)
    .join('\n')
    .trim();

  if (!text) {
    throw new APIError('Anthropic message response did not contain text output.');
  }

  return text;
}

export function parseCompressionYaml(responseText: string): unknown {
  const normalized = responseText.trim();
  if (!normalized) {
    throw new CompressionError('Compression response is empty.');
  }

  try {
    return parseYaml(normalized);
  } catch (error) {
    throw new CompressionError('Compression response is not valid YAML.', { cause: error });
  }
}

export function validateCompressionYamlStructure(
  parsed: unknown
): asserts parsed is Record<string, string> {
  if (!isPlainObject(parsed)) {
    throw new CompressionError('Compression YAML must be a mapping object.');
  }

  const keys = Object.keys(parsed);
  if (keys.length === 0) {
    throw new CompressionError('Compression YAML cannot be empty.');
  }

  for (const key of keys) {
    const value = parsed[key];
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new CompressionError(`Compression YAML field "${key}" must be a non-empty string.`);
    }
  }
}

export function parseAndValidateCompressionYaml(responseText: string): Record<string, string> {
  const parsed = parseCompressionYaml(responseText);
  validateCompressionYamlStructure(parsed);
  return parsed;
}

function normalizeQuestionCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) {
    return 1;
  }

  return Math.max(1, Math.floor(count));
}

function parseQuestions(raw: string): string[] {
  const normalized = raw.trim();
  /* c8 ignore next */
  if (!normalized) {
    throw new CompressionError('Question generation returned an empty response.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(normalized);
  } catch (error) {
    throw new CompressionError('Question generation response is not valid JSON.', { cause: error });
  }

  if (!Array.isArray(parsed)) {
    throw new CompressionError('Question generation response must be a JSON array of strings.');
  }

  const questions = parsed
    .map((item) => {
      if (typeof item !== 'string') {
        throw new CompressionError('Question generation response contains a non-string value.');
      }
      return item.trim();
    })
    .filter((item) => item.length > 0);

  if (questions.length === 0) {
    throw new CompressionError('Question generation response did not include usable questions.');
  }

  return questions;
}

function buildCompressionPrompt(content: string, memoryType: MemoryType): string {
  return `You are a memory compression engine. Compress the following content to minimum tokens while preserving ALL:
- Factual claims and numerical values
- Entity relationships (who/what relates to who/what)
- Constraints and limitations
- Actionable details

Output format: valid YAML with abbreviated keys (desc, cfg, impl, spec, etc.).
Values MUST remain natural language — do not abbreviate values.
If content contains repeated structured data (lists of similar items), use pipe-delimited table format:
  [col1, col2, col3] (N)
  val1 | val2 | val3

Memory type: ${memoryType}

Content to compress:
---
${content}
---

Output ONLY valid YAML. No preamble, no explanation, no markdown fences.`;
}

function buildQuestionPrompt(content: string, count: number): string {
  return `Generate ${count} factual questions that test whether the key information in this content has been preserved. Questions should cover:
- Specific facts and numbers
- Relationships between entities
- Constraints and limitations
- Procedures and sequences

Content:
---
${content}
---

Output as a JSON array of strings. No preamble.`;
}

function buildAnswerPrompt(question: string, context: string): string {
  return `Answer the following question using ONLY the context provided. If the answer is not in the context, respond with "NOT_FOUND".

Context:
---
${context}
---

Question: ${question}

Answer concisely (1-2 sentences max).`;
}

export class AnthropicLLMClient implements LLMClient {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly embeddingModel: string;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;
  private readonly client: AnthropicClientLike;
  private readonly fetchImpl: typeof fetch;
  private readonly embeddingProvider: EmbeddingProvider;

  public constructor(options: AnthropicLLMClientOptions) {
    const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new APIError('Missing Anthropic API key. Pass apiKey or set ANTHROPIC_API_KEY.');
    }

    this.apiKey = apiKey;
    this.model = options.model ?? DEFAULT_MODEL;
    this.embeddingModel = options.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.baseUrl = options.baseUrl ?? DEFAULT_ANTHROPIC_BASE_URL;
    this.client = options.anthropicClient ?? new Anthropic({ apiKey: this.apiKey });
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.embeddingProvider =
      options.embeddingProvider ?? ((text, signal) => this.requestEmbeddingFromAnthropic(text, signal));
  }

  public async compress(content: string, memoryType: MemoryType): Promise<string> {
    const prompt = buildCompressionPrompt(content, memoryType);
    const rawResponse = await this.requestText(prompt, 2_000);
    parseAndValidateCompressionYaml(rawResponse);
    return rawResponse.trim();
  }

  public async generateQuestions(content: string, count: number): Promise<string[]> {
    const normalizedCount = normalizeQuestionCount(count);
    const prompt = buildQuestionPrompt(content, normalizedCount);
    const rawResponse = await this.requestText(prompt, 1_000);
    const questions = parseQuestions(rawResponse);
    return questions.slice(0, normalizedCount);
  }

  public async answerFromContext(question: string, context: string): Promise<string> {
    const prompt = buildAnswerPrompt(question, context);
    const rawResponse = await this.requestText(prompt, 500);
    return rawResponse.trim();
  }

  public async generateEmbedding(text: string): Promise<number[]> {
    try {
      return await this.withTimeout((signal) => this.embeddingProvider(text, signal));
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private async requestText(prompt: string, maxTokens: number): Promise<string> {
    try {
      const response = await this.withTimeout((signal) =>
        this.client.messages.create(
          {
            model: this.model,
            max_tokens: maxTokens,
            messages: [
              {
                role: 'user',
                content: prompt
              }
            ]
          },
          {
            timeout: this.timeoutMs,
            signal
          }
        )
      );

      return extractTextResponse(response);
    } catch (error) {
      throw this.mapError(error);
    }
  }

  private async withTimeout<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timeoutTriggered = false;
    let timeoutHandle: NodeJS.Timeout | null = null;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timeoutTriggered = true;
        controller.abort();
        reject(new TimeoutError(`LLM request timed out after ${this.timeoutMs}ms.`));
      }, this.timeoutMs);
    });

    try {
      return await Promise.race([task(controller.signal), timeoutPromise]);
    } catch (error) {
      if (timeoutTriggered || isAbortError(error)) {
        throw new TimeoutError(`LLM request timed out after ${this.timeoutMs}ms.`, { cause: error });
      }
      throw error;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  private async requestEmbeddingFromAnthropic(text: string, signal: AbortSignal): Promise<number[]> {
    const response = await this.fetchImpl(`${this.baseUrl}/v1/embeddings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: this.embeddingModel,
        input: [text]
      }),
      signal
    });

    if (response.status === 429) {
      const retryAfter = parseRetryAfterMs(response.headers.get('retry-after')) ?? DEFAULT_RATE_LIMIT_PAUSE_MS;
      throw new RateLimitError('Anthropic embedding request was rate limited.', retryAfter);
    }

    if (!response.ok) {
      throw new APIError(`Anthropic embedding request failed with HTTP ${response.status}.`, response.status);
    }

    const payload = (await response.json()) as unknown;
    return parseEmbeddingPayload(payload);
  }

  private mapError(error: unknown): Error {
    if (
      error instanceof CompressionError ||
      error instanceof RateLimitError ||
      error instanceof TimeoutError ||
      error instanceof APIError
    ) {
      return error;
    }

    /* c8 ignore start */
    if (error instanceof AnthropicSDKRateLimitError) {
      const retryAfter = parseRetryAfterMs(error.headers.get('retry-after')) ?? DEFAULT_RATE_LIMIT_PAUSE_MS;
      return new RateLimitError('Anthropic request was rate limited.', retryAfter, { cause: error });
    }

    if (error instanceof AnthropicAPIConnectionTimeoutError) {
      return new TimeoutError('Anthropic request timed out.', { cause: error });
    }

    if (error instanceof AnthropicAPIConnectionError) {
      return new APIError('Network error while calling Anthropic API.', null, { cause: error });
    }

    if (error instanceof AnthropicSDKAPIError) {
      if (error.status === 429) {
        const retryAfter = parseRetryAfterMs(error.headers.get('retry-after')) ?? DEFAULT_RATE_LIMIT_PAUSE_MS;
        return new RateLimitError('Anthropic request was rate limited.', retryAfter, { cause: error });
      }

      return new APIError(
        `Anthropic API request failed${error.status ? ` with status ${error.status}` : ''}.`,
        error.status ?? null,
        { cause: error }
      );
    }
    /* c8 ignore stop */

    if (isAbortError(error)) {
      return new TimeoutError(`LLM request timed out after ${this.timeoutMs}ms.`, { cause: error });
    }

    if (hasStatus(error) && typeof error.status === 'number') {
      if (error.status === 429) {
        const retryAfter = parseRetryAfterMs(getHeader(error.headers ?? null, 'retry-after'));
        return new RateLimitError(
          error.message ?? 'LLM request was rate limited.',
          retryAfter ?? DEFAULT_RATE_LIMIT_PAUSE_MS,
          { cause: error as Error }
        );
      }

      return new APIError(
        error.message ?? `LLM request failed with status ${error.status}.`,
        error.status,
        { cause: error as Error }
      );
    }

    if (error instanceof Error) {
      return new APIError(error.message, null, { cause: error });
    }

    return new APIError('Unknown LLM client error.');
  }
}
