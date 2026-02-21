import Anthropic, { APIConnectionError as AnthropicAPIConnectionError, APIConnectionTimeoutError as AnthropicAPIConnectionTimeoutError, APIError as AnthropicSDKAPIError, RateLimitError as AnthropicSDKRateLimitError } from '@anthropic-ai/sdk';
import { parse as parseYaml } from 'yaml';
const DEFAULT_MODEL = 'claude-sonnet-4-5-20250929';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_EMBEDDING_MODEL = 'claude-embedding-1';
const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
const DEFAULT_RATE_LIMIT_PAUSE_MS = 60_000;
export class CompressionError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = 'CompressionError';
    }
}
export class RateLimitError extends Error {
    retryAfterMs;
    constructor(message, retryAfterMs = DEFAULT_RATE_LIMIT_PAUSE_MS, options) {
        super(message, options);
        this.name = 'RateLimitError';
        this.retryAfterMs = retryAfterMs;
    }
}
export class TimeoutError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = 'TimeoutError';
    }
}
export class APIError extends Error {
    statusCode;
    constructor(message, statusCode = null, options) {
        super(message, options);
        this.name = 'APIError';
        this.statusCode = statusCode;
    }
}
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function getHeader(headers, name) {
    if (!headers) {
        return null;
    }
    if (headers instanceof Headers) {
        return headers.get(name);
    }
    const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
    return key ? headers[key] ?? null : null;
}
export function parseRetryAfterMs(rawRetryAfter, nowMs = Date.now()) {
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
function parseEmbeddingPayload(payload) {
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
function validateEmbeddingVector(vector) {
    const parsed = [];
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
function isAbortError(error) {
    return (error instanceof DOMException
        ? error.name === 'AbortError'
        : isPlainObject(error) && typeof error.name === 'string' && error.name === 'AbortError');
}
function hasStatus(error) {
    return isPlainObject(error) && 'status' in error;
}
export function extractTextResponse(message) {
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
export function parseCompressionYaml(responseText) {
    const normalized = responseText.trim();
    if (!normalized) {
        throw new CompressionError('Compression response is empty.');
    }
    try {
        return parseYaml(normalized);
    }
    catch (error) {
        throw new CompressionError('Compression response is not valid YAML.', { cause: error });
    }
}
export function validateCompressionYamlStructure(parsed) {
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
export function parseAndValidateCompressionYaml(responseText) {
    const parsed = parseCompressionYaml(responseText);
    validateCompressionYamlStructure(parsed);
    return parsed;
}
function normalizeQuestionCount(count) {
    if (!Number.isFinite(count) || count <= 0) {
        return 1;
    }
    return Math.max(1, Math.floor(count));
}
function parseQuestions(raw) {
    const normalized = raw.trim();
    /* c8 ignore next */
    if (!normalized) {
        throw new CompressionError('Question generation returned an empty response.');
    }
    let parsed;
    try {
        parsed = JSON.parse(normalized);
    }
    catch (error) {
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
function buildCompressionPrompt(content, memoryType) {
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
function buildQuestionPrompt(content, count) {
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
function buildAnswerPrompt(question, context) {
    return `Answer the following question using ONLY the context provided. If the answer is not in the context, respond with "NOT_FOUND".

Context:
---
${context}
---

Question: ${question}

Answer concisely (1-2 sentences max).`;
}
export class AnthropicLLMClient {
    apiKey;
    model;
    embeddingModel;
    timeoutMs;
    baseUrl;
    client;
    fetchImpl;
    embeddingProvider;
    constructor(options) {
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
    async compress(content, memoryType) {
        const prompt = buildCompressionPrompt(content, memoryType);
        const rawResponse = await this.requestText(prompt, 2_000);
        parseAndValidateCompressionYaml(rawResponse);
        return rawResponse.trim();
    }
    async generateQuestions(content, count) {
        const normalizedCount = normalizeQuestionCount(count);
        const prompt = buildQuestionPrompt(content, normalizedCount);
        const rawResponse = await this.requestText(prompt, 1_000);
        const questions = parseQuestions(rawResponse);
        return questions.slice(0, normalizedCount);
    }
    async answerFromContext(question, context) {
        const prompt = buildAnswerPrompt(question, context);
        const rawResponse = await this.requestText(prompt, 500);
        return rawResponse.trim();
    }
    async generateEmbedding(text) {
        try {
            return await this.withTimeout((signal) => this.embeddingProvider(text, signal));
        }
        catch (error) {
            throw this.mapError(error);
        }
    }
    async requestText(prompt, maxTokens) {
        try {
            const response = await this.withTimeout((signal) => this.client.messages.create({
                model: this.model,
                max_tokens: maxTokens,
                messages: [
                    {
                        role: 'user',
                        content: prompt
                    }
                ]
            }, {
                timeout: this.timeoutMs,
                signal
            }));
            return extractTextResponse(response);
        }
        catch (error) {
            throw this.mapError(error);
        }
    }
    async withTimeout(task) {
        const controller = new AbortController();
        let timeoutTriggered = false;
        let timeoutHandle = null;
        const timeoutPromise = new Promise((_, reject) => {
            timeoutHandle = setTimeout(() => {
                timeoutTriggered = true;
                controller.abort();
                reject(new TimeoutError(`LLM request timed out after ${this.timeoutMs}ms.`));
            }, this.timeoutMs);
        });
        try {
            return await Promise.race([task(controller.signal), timeoutPromise]);
        }
        catch (error) {
            if (timeoutTriggered || isAbortError(error)) {
                throw new TimeoutError(`LLM request timed out after ${this.timeoutMs}ms.`, { cause: error });
            }
            throw error;
        }
        finally {
            if (timeoutHandle) {
                clearTimeout(timeoutHandle);
            }
        }
    }
    async requestEmbeddingFromAnthropic(text, signal) {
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
        const payload = (await response.json());
        return parseEmbeddingPayload(payload);
    }
    mapError(error) {
        if (error instanceof CompressionError ||
            error instanceof RateLimitError ||
            error instanceof TimeoutError ||
            error instanceof APIError) {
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
            return new APIError(`Anthropic API request failed${error.status ? ` with status ${error.status}` : ''}.`, error.status ?? null, { cause: error });
        }
        /* c8 ignore stop */
        if (isAbortError(error)) {
            return new TimeoutError(`LLM request timed out after ${this.timeoutMs}ms.`, { cause: error });
        }
        if (hasStatus(error) && typeof error.status === 'number') {
            if (error.status === 429) {
                const retryAfter = parseRetryAfterMs(getHeader(error.headers ?? null, 'retry-after'));
                return new RateLimitError(error.message ?? 'LLM request was rate limited.', retryAfter ?? DEFAULT_RATE_LIMIT_PAUSE_MS, { cause: error });
            }
            return new APIError(error.message ?? `LLM request failed with status ${error.status}.`, error.status, { cause: error });
        }
        if (error instanceof Error) {
            return new APIError(error.message, null, { cause: error });
        }
        return new APIError('Unknown LLM client error.');
    }
}
//# sourceMappingURL=llm-client.js.map