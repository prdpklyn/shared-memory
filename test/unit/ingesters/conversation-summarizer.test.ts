import Database from 'better-sqlite3';
import YAML from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LLMClient } from '../../../src/compression/llm-client.js';
import { IngesterValidationError } from '../../../src/ingesters/errors.js';
import { ConversationSummarizer } from '../../../src/ingesters/conversation-summarizer.js';
import { runMigrations } from '../../../src/storage/migrator.js';
import { MemoryStore } from '../../../src/storage/memory-store.js';

type SummarizerClient = Pick<LLMClient, 'answerFromContext'>;

type Harness = {
  db: Database.Database;
  store: MemoryStore;
  ingester: ConversationSummarizer;
  answerFromContextMock: ReturnType<typeof vi.fn<SummarizerClient['answerFromContext']>>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseYamlMap(content: string): Record<string, unknown> {
  const parsed: unknown = YAML.parse(content);
  if (!isRecord(parsed)) {
    throw new Error('Expected YAML object');
  }
  return parsed;
}

function createHarness(summary = 'summary-v1'): Harness {
  const db = new Database(':memory:');
  runMigrations(db);

  const store = new MemoryStore(db);
  const answerFromContextMock = vi.fn<SummarizerClient['answerFromContext']>();
  answerFromContextMock.mockResolvedValue(summary);

  return {
    db,
    store,
    answerFromContextMock,
    ingester: new ConversationSummarizer({
      store,
      llmClient: {
        answerFromContext: answerFromContextMock
      }
    })
  };
}

describe('ConversationSummarizer', () => {
  const harnesses: Harness[] = [];

  afterEach(() => {
    for (const harness of harnesses) {
      harness.db.close();
    }
    harnesses.length = 0;
  });

  it('creates a new summarized conversation chunk', async () => {
    const harness = createHarness('Conversation summary');
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      topic: 'deployment-plan',
      messages: [
        { role: 'user', content: 'Need a deployment plan.' },
        { role: 'assistant', content: 'Start with staging, then canary.' }
      ]
    });

    expect(chunk.memoryType).toBe('conversation');
    expect(chunk.tier).toBe(2);
    expect(chunk.cluster).toBe('REFERENCE');
    expect(chunk.compressionStatus).toBe('pending');

    const parsed = parseYamlMap(chunk.content);
    expect(parsed).toMatchObject({
      topic: 'deployment-plan',
      summary: 'Conversation summary',
      messageCount: 2
    });
  });

  it('recursively summarizes existing summary with new messages', async () => {
    const harness = createHarness('Initial summary');
    harnesses.push(harness);

    await harness.ingester.ingest({
      topic: 'pricing',
      messages: [{ role: 'user', content: 'Discuss pricing strategy.' }]
    });

    harness.answerFromContextMock.mockResolvedValueOnce('Merged summary');

    const updated = await harness.ingester.ingest({
      topic: 'pricing',
      messages: [{ role: 'user', content: 'Add enterprise discount options.' }]
    });

    const secondCall = harness.answerFromContextMock.mock.calls[1];
    expect(secondCall?.[1]).toContain('Existing summary:\nInitial summary');
    expect(secondCall?.[1]).toContain('Add enterprise discount options.');

    const parsed = parseYamlMap(updated.content);
    expect(parsed.summary).toBe('Merged summary');

    const topicChunks = harness.store
      .getByMemoryType('conversation')
      .filter((chunk) => chunk.topic === 'pricing');
    expect(topicChunks).toHaveLength(1);
  });

  it('throws for empty messages', async () => {
    const harness = createHarness();
    harnesses.push(harness);

    await expect(
      harness.ingester.ingest({
        topic: 'x',
        messages: []
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('extracts topic from first user message when topic is omitted', async () => {
    const harness = createHarness('Auto topic summary');
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      messages: [
        {
          role: 'assistant',
          content: 'Hello there'
        },
        {
          role: 'user',
          content: 'Build migration checklist for staging rollout and postchecks'
        }
      ]
    });

    expect(chunk.topic).toBe('Build migration checklist for staging rollout and ');
  });

  it('outputs valid YAML content', async () => {
    const harness = createHarness('YAML summary');
    harnesses.push(harness);

    const chunk = await harness.ingester.ingest({
      topic: 'yaml-check',
      messages: [{ role: 'user', content: 'Check YAML output.' }]
    });

    expect(() => parseYamlMap(chunk.content)).not.toThrow();
  });

  it('throws when constructed with invalid topicCharLimit', () => {
    const db = new Database(':memory:');
    runMigrations(db);
    const store = new MemoryStore(db);

    try {
      expect(
        () =>
          new ConversationSummarizer({
            store,
            llmClient: {
              answerFromContext: async () => 'x'
            },
            topicCharLimit: 0
          })
      ).toThrow(IngesterValidationError);
    } finally {
      db.close();
    }
  });

  it('throws when recursive existing summary resolves to empty', async () => {
    const harness = createHarness('unused');
    harnesses.push(harness);

    harness.store.insertRaw({
      memoryType: 'conversation',
      tier: 2,
      scope: { level: 'global' },
      topic: 'broken-topic',
      cluster: 'REFERENCE',
      content: '   ',
      rawCharCount: 3,
      compressionStatus: 'pending',
      compressionRetries: 0,
      compressionError: null,
      embeddingStatus: 'pending',
      accessCount: 0,
      decayScore: 1,
      related: [],
      sourceIngester: 'test',
      metadata: {},
      lastAccessedAt: null
    });

    await expect(
      harness.ingester.ingest({
        topic: 'broken-topic',
        messages: [{ role: 'user', content: 'new message' }]
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('throws when llm returns an empty summary', async () => {
    const harness = createHarness('   ');
    harnesses.push(harness);

    await expect(
      harness.ingester.ingest({
        topic: 'empty-summary',
        messages: [{ role: 'user', content: 'summarize this' }]
      })
    ).rejects.toBeInstanceOf(IngesterValidationError);
  });

  it('does not reuse summaries from a different scope', async () => {
    const harness = createHarness('Global summary');
    harnesses.push(harness);

    await harness.ingester.ingest({
      topic: 'deploy',
      messages: [{ role: 'user', content: 'Discuss deploy plan.' }]
    });

    harness.answerFromContextMock.mockResolvedValueOnce('Scoped summary');

    await harness.ingester.ingest({
      topic: 'deploy',
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      },
      messages: [{ role: 'user', content: 'Session-specific deploy notes.' }]
    });

    const secondCall = harness.answerFromContextMock.mock.calls[1];
    expect(secondCall?.[1]).not.toContain('Existing summary:\nGlobal summary');

    const globalChunks = harness.store.getByMemoryTypeAndTopic('conversation', 'deploy', {
      scope: { level: 'global' },
      visibility: 'exact'
    });
    const sessionChunks = harness.store.getByMemoryTypeAndTopic('conversation', 'deploy', {
      scope: { level: 'session', projectId: 'repo-a', sessionId: 'session-1' },
      visibility: 'exact'
    });

    expect(globalChunks).toHaveLength(1);
    expect(sessionChunks).toHaveLength(1);
  });
});
