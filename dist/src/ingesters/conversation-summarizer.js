import { formatForStorage } from '../formatter/memory-formatter.js';
import { IngesterValidationError } from './errors.js';
import { assertNonEmptyString, normalizeWhitespace, parseYamlRecord } from './utils.js';
import { buildPendingChunkInput, replaceChunks } from './write-helpers.js';
const DEFAULT_TOPIC_CHAR_LIMIT = 50;
const CONVERSATION_SOURCE_INGESTER = 'conversation-summarizer';
function normalizeMessages(messages) {
    if (messages.length === 0) {
        throw new IngesterValidationError('messages must contain at least one item.', 'messages');
    }
    return messages.map((message, index) => ({
        role: assertNonEmptyString(message.role, `messages[${index}].role`),
        content: assertNonEmptyString(message.content, `messages[${index}].content`)
    }));
}
function extractTopicFromMessages(messages, topicCharLimit) {
    const preferred = messages.find((message) => message.role.toLowerCase() === 'user') ?? messages[0];
    if (!preferred) {
        throw new IngesterValidationError('Unable to infer topic from messages.', 'topic');
    }
    const normalized = normalizeWhitespace(preferred.content);
    if (normalized.length === 0) {
        throw new IngesterValidationError('Unable to infer topic from empty message content.', 'topic');
    }
    return normalized.slice(0, topicCharLimit);
}
function toTranscript(messages) {
    return messages.map((message) => `${message.role}: ${message.content}`).join('\n');
}
function readSummary(chunk) {
    try {
        const parsed = parseYamlRecord(chunk.content, `chunk ${chunk.id}`);
        const summary = parsed.summary;
        if (typeof summary === 'string' && summary.trim().length > 0) {
            return summary.trim();
        }
    }
    catch {
        // Fallback to raw text so recursive summarization still proceeds.
    }
    const fallback = chunk.content.trim();
    if (fallback.length > 0) {
        return fallback;
    }
    throw new IngesterValidationError(`Existing summary in chunk ${chunk.id} is empty.`, 'existingSummary');
}
export class ConversationSummarizer {
    memoryType = 'conversation';
    updateSemantics = 'summarize';
    store;
    llmClient;
    formatter;
    topicCharLimit;
    constructor(options) {
        this.store = options.store;
        this.llmClient = options.llmClient;
        this.formatter = options.formatter ?? { formatForStorage };
        this.topicCharLimit = options.topicCharLimit ?? DEFAULT_TOPIC_CHAR_LIMIT;
        if (!Number.isFinite(this.topicCharLimit) || this.topicCharLimit <= 0) {
            throw new IngesterValidationError('topicCharLimit must be a positive number.', 'topicCharLimit');
        }
    }
    async ingest(input) {
        const messages = normalizeMessages(input.messages);
        const topic = input.topic
            ? assertNonEmptyString(input.topic, 'topic')
            : extractTopicFromMessages(messages, this.topicCharLimit);
        const existingForTopic = this.store.getByMemoryTypeAndTopic(this.memoryType, topic);
        const latestExisting = existingForTopic[existingForTopic.length - 1];
        const existingSummary = latestExisting ? readSummary(latestExisting) : null;
        const transcript = toTranscript(messages);
        const question = existingSummary
            ? 'Update the existing conversation memory summary using the new messages. Keep factual details concise.'
            : 'Summarize this conversation into a concise reusable memory.';
        const context = existingSummary
            ? `Existing summary:\n${existingSummary}\n\nNew messages:\n${transcript}`
            : transcript;
        const generatedSummary = (await this.llmClient.answerFromContext(question, context)).trim();
        if (generatedSummary.length === 0) {
            throw new IngesterValidationError('LLM returned an empty conversation summary.', 'summary');
        }
        const formatted = this.formatter.formatForStorage({
            topic,
            summary: generatedSummary,
            messageCount: messages.length
        });
        replaceChunks(this.store, existingForTopic);
        const inserted = this.store.insertRaw(buildPendingChunkInput({
            memoryType: this.memoryType,
            tier: 2,
            topic,
            cluster: 'REFERENCE',
            content: formatted,
            sourceIngester: CONVERSATION_SOURCE_INGESTER,
            metadata: {
                recursive: existingSummary !== null,
                messageCount: messages.length
            },
            related: []
        }));
        return inserted;
    }
}
//# sourceMappingURL=conversation-summarizer.js.map