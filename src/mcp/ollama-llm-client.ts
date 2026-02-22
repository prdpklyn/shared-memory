import type { LLMClient } from '../compression/llm-client.js';
import {
  CompressionError,
  parseAndValidateCompressionYaml,
  parseCompressionYaml,
  TimeoutError
} from '../compression/llm-client.js';
import type { MemoryType } from '../core/types.js';
import YAML from 'yaml';

const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MODEL = 'gpt-oss:20b';
const DEFAULT_EMBED_MODEL = 'nomic-embed-text';

type OllamaGenerateResponse = {
  response?: unknown;
};

type OllamaEmbeddingsResponse = {
  embedding?: unknown;
};

export type OllamaLLMClientOptions = {
  baseUrl?: string;
  model?: string;
  embeddingModel?: string;
  expectedEmbeddingDimensions?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

function normalizeBaseUrl(baseUrl: string | undefined): string {
  return (baseUrl ?? DEFAULT_OLLAMA_BASE_URL).trim().replace(/\/+$/, '');
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new CompressionError(`Ollama ${field} response is empty.`);
  }
  return value.trim();
}

function toPromptHeader(title: string, content: string): string {
  return `${title}\n${content.trim()}`;
}

function validateEmbedding(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new CompressionError('Ollama embedding response is missing vector values.');
  }

  const parsed: number[] = [];
  for (const entry of value) {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) {
      throw new CompressionError('Ollama embedding vector contains non-finite values.');
    }
    parsed.push(entry);
  }

  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStringField(value: unknown): string {
  if (typeof value === 'string') {
    const normalized = value.trim();
    if (normalized.length === 0) {
      throw new CompressionError('Ollama compression field cannot be empty.');
    }
    return normalized;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value) || isRecord(value)) {
    const serialized = JSON.stringify(value);
    if (!serialized || serialized.length === 0) {
      throw new CompressionError('Ollama compression field could not be normalized.');
    }
    return serialized;
  }

  throw new CompressionError('Ollama compression field has unsupported value type.');
}

function normalizeCompressionYaml(raw: string): string {
  const parsed = parseCompressionYaml(raw);
  if (!isRecord(parsed)) {
    throw new CompressionError('Ollama compression YAML must be a mapping object.');
  }

  const entries = Object.entries(parsed);
  if (entries.length === 0) {
    throw new CompressionError('Ollama compression YAML cannot be empty.');
  }

  const normalized: Record<string, string> = {};
  for (const [key, value] of entries) {
    const normalizedKey = key.trim();
    if (normalizedKey.length === 0) {
      throw new CompressionError('Ollama compression YAML has an empty key.');
    }
    normalized[normalizedKey] = toStringField(value);
  }

  return YAML.stringify(normalized).trim();
}

function assertNoEmptyYamlKeys(raw: string): void {
  const parsed = parseCompressionYaml(raw);
  if (!isRecord(parsed)) {
    return;
  }

  for (const key of Object.keys(parsed)) {
    if (key.trim().length === 0) {
      throw new CompressionError('Ollama compression YAML has an empty key.');
    }
  }
}

export class OllamaLLMClient implements LLMClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly embeddingModel: string;
  private readonly expectedEmbeddingDimensions: number | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  public constructor(options: OllamaLLMClientOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.model = (options.model ?? DEFAULT_MODEL).trim();
    this.embeddingModel = (options.embeddingModel ?? DEFAULT_EMBED_MODEL).trim();
    this.expectedEmbeddingDimensions = options.expectedEmbeddingDimensions ?? null;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private normalizeEmbeddingDimensions(vector: number[]): number[] {
    const expected = this.expectedEmbeddingDimensions;
    if (!expected || expected <= 0 || vector.length === expected) {
      return vector;
    }

    if (vector.length > expected) {
      return vector.slice(0, expected);
    }

    const padded = [...vector];
    while (padded.length < expected) {
      padded.push(0);
    }
    return padded;
  }

  private async postJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new CompressionError(
          `Ollama request failed (${response.status}): ${errorBody.slice(0, 300) || response.statusText}`
        );
      }

      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new TimeoutError(`Ollama request timed out after ${this.timeoutMs}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async generate(prompt: string): Promise<string> {
    const payload = await this.postJson<OllamaGenerateResponse>('/api/generate', {
      model: this.model,
      prompt,
      stream: false
    });

    return assertString(payload.response, 'generate');
  }

  public async compress(content: string, memoryType: MemoryType): Promise<string> {
    const prompt = toPromptHeader(
      'Return valid YAML mapping with short string values only. No prose, no markdown fences.',
      `memory_type: ${memoryType}\ncontent:\n${content}`
    );
    const output = await this.generate(prompt);
    try {
      parseAndValidateCompressionYaml(output);
      assertNoEmptyYamlKeys(output);
      return output;
    } catch {
      const normalized = normalizeCompressionYaml(output);
      parseAndValidateCompressionYaml(normalized);
      return normalized;
    }
  }

  public async generateQuestions(content: string, count: number): Promise<string[]> {
    const normalizedCount = Math.max(1, Math.floor(Number.isFinite(count) ? count : 1));
    const prompt = toPromptHeader(
      `Generate exactly ${normalizedCount} concise retrieval questions as a JSON array of strings.`,
      `content:\n${content}`
    );
    const output = await this.generate(prompt);

    let parsed: unknown;
    try {
      parsed = JSON.parse(output);
    } catch (error) {
      throw new CompressionError('Ollama question generation did not return valid JSON.', { cause: error });
    }

    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new CompressionError('Ollama question generation returned an empty or invalid array.');
    }

    return parsed
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter((entry) => entry.length > 0)
      .slice(0, normalizedCount);
  }

  public async answerFromContext(question: string, context: string): Promise<string> {
    const prompt = toPromptHeader(
      'Answer the question using ONLY the provided context. Return NOT_FOUND if not answerable.',
      `question:\n${question}\n\ncontext:\n${context}`
    );
    return this.generate(prompt);
  }

  public async generateEmbedding(text: string): Promise<number[]> {
    const payload = await this.postJson<OllamaEmbeddingsResponse>('/api/embeddings', {
      model: this.embeddingModel,
      prompt: text
    });
    const rawEmbedding = validateEmbedding(payload.embedding);
    return this.normalizeEmbeddingDimensions(rawEmbedding);
  }
}
