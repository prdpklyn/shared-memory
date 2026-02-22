import { afterEach, describe, expect, it } from 'vitest';

import { LocalDeterministicLLMClient } from '../../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../../src/mcp/runtime.js';

type RuntimeHarness = {
  runtime: MemoryRuntime;
};

const harnesses: RuntimeHarness[] = [];

function createHarness(): RuntimeHarness {
  const runtime = new MemoryRuntime({
    dbPath: ':memory:',
    llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 })
  });

  const harness: RuntimeHarness = { runtime };
  harnesses.push(harness);
  return harness;
}

async function withEnv<T>(
  values: Record<string, string | undefined>,
  task: () => Promise<T> | T
): Promise<T> {
  const previous: Record<string, string | undefined> = {};

  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    return await task();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

afterEach(() => {
  for (const harness of harnesses) {
    harness.runtime.close();
  }
  harnesses.length = 0;
});

describe('MemoryRuntime', () => {
  it('rejects ambiguous profile input', async () => {
    const { runtime } = createHarness();

    await expect(
      runtime.ingestProfile({
        field: 'name',
        value: 'Ada',
        fields: {
          timezone: 'UTC'
        }
      })
    ).rejects.toThrow(/either \(field \+ value\) or fields/);
  });

  it('accepts field/value profile input and rejects empty profile payload', async () => {
    const { runtime } = createHarness();

    const inserted = await runtime.ingestProfile({
      field: 'name',
      value: 'Ada'
    });
    expect(inserted.memoryType).toBe('profile');

    await expect(runtime.ingestProfile({})).rejects.toThrow(/either fields or both field and value/);
  });

  it('supports ingest, compression, rebalance, and retrieval end-to-end', async () => {
    const { runtime } = createHarness();

    const profile = await runtime.ingestProfile({
      fields: {
        name: 'Ada Lovelace',
        timezone: 'UTC'
      }
    });
    const project = await runtime.ingestProject({
      projectName: 'alpha',
      update: {
        status: 'active',
        owner: 'Ada'
      }
    });
    const conversation = await runtime.ingestConversation({
      messages: [
        { role: 'user', content: 'Please summarize this sprint update.' },
        { role: 'assistant', content: 'Sprint goals and blockers were discussed.' }
      ]
    });
    const knowledge = await runtime.ingestKnowledge({
      content: '# API\nThe endpoint supports retries.\n\n## Limits\nRate limit is 100 requests per minute.',
      source: 'docs/api.md'
    });

    expect(profile.id).toBeTruthy();
    expect(project.id).toBeTruthy();
    expect(conversation.id).toBeTruthy();
    expect(knowledge.length).toBeGreaterThan(0);

    const compression = await runtime.runCompressionPasses(10);
    expect(compression.processed).toBeGreaterThan(0);
    expect(compression.failed).toBe(0);

    const dryRun = await runtime.rebalance(true);
    expect(dryRun.newTier1TokenEstimate).toBeGreaterThanOrEqual(0);

    const applied = await runtime.rebalance(false);
    expect(applied.newTier1TokenEstimate).toBeGreaterThanOrEqual(0);

    const retrieval = await runtime.retrieve('What are the API limits?');
    expect(retrieval.totalTokenEstimate).toBeGreaterThan(0);
    expect(retrieval.tierOne.length).toBeGreaterThan(0);

    const stats = runtime.getStats();
    expect(stats.totalChunks).toBeGreaterThanOrEqual(3);
    expect(stats.vectorIndexCount).toBeGreaterThan(0);
  });

  it('returns local provider metadata when constructed with explicit local client', () => {
    const { runtime } = createHarness();
    const stats = runtime.getStats();

    expect(runtime.llmProvider).toBe('local');
    expect(stats.llmProvider).toBe('local');
  });

  it('stops compression passes early when there is no work', async () => {
    const { runtime } = createHarness();
    const result = await runtime.runCompressionPasses(5);

    expect(result.passes).toBe(1);
    expect(result.processed).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('selects local provider when MEMORY_LLM_PROVIDER=local even if API key exists', async () => {
    await withEnv(
      {
        MEMORY_LLM_PROVIDER: 'local',
        ANTHROPIC_API_KEY: 'test-key'
      },
      () => {
        const runtime = new MemoryRuntime({ dbPath: ':memory:' });
        harnesses.push({ runtime });
        expect(runtime.llmProvider).toBe('local');
      }
    );
  });

  it('selects anthropic provider when API key exists and provider is not forced local', async () => {
    await withEnv(
      {
        MEMORY_LLM_PROVIDER: undefined,
        ANTHROPIC_API_KEY: 'test-key'
      },
      () => {
        const runtime = new MemoryRuntime({ dbPath: ':memory:' });
        harnesses.push({ runtime });
        expect(runtime.llmProvider).toBe('anthropic');
      }
    );
  });

  it('throws when anthropic provider is forced but API key is absent', async () => {
    await withEnv(
      {
        MEMORY_LLM_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: undefined
      },
      () => {
        expect(() => new MemoryRuntime({ dbPath: ':memory:' })).toThrow(/requires ANTHROPIC_API_KEY/);
      }
    );
  });

  it('selects ollama provider when MEMORY_LLM_PROVIDER=ollama', async () => {
    await withEnv(
      {
        MEMORY_LLM_PROVIDER: 'ollama',
        ANTHROPIC_API_KEY: undefined
      },
      () => {
        const runtime = new MemoryRuntime({ dbPath: ':memory:' });
        harnesses.push({ runtime });
        expect(runtime.llmProvider).toBe('ollama');
      }
    );
  });
});
