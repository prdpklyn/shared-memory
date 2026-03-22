import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { LocalDeterministicLLMClient } from '../../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../../src/mcp/runtime.js';

type RuntimeHarness = {
  runtime: MemoryRuntime;
};

const harnesses: RuntimeHarness[] = [];
const tempDirs: string[] = [];

function createHarness(options: { projectRoot?: string } = {}): RuntimeHarness {
  const runtime = new MemoryRuntime({
    dbPath: ':memory:',
    llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
    projectRoot: options.projectRoot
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

  for (const directory of tempDirs) {
    rmSync(directory, { recursive: true, force: true });
  }
  tempDirs.length = 0;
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

    const action = runtime.logAction({
      actionType: 'query',
      topic: 'api limits',
      scope: {
        level: 'session',
        projectId: 'alpha',
        sessionId: 'session-1'
      }
    });
    expect(action.scope.sessionId).toBe('session-1');

    const pack = await runtime.packContext({
      query: 'What are the API limits?',
      tokenBudget: 400,
      taskType: 'architecture',
      scope: {
        level: 'session',
        projectId: 'alpha',
        sessionId: 'session-1'
      }
    });
    expect(pack.items.length).toBeGreaterThan(0);
    expect(pack.footer).toContain('memory context');

    const stats = runtime.getStats();
    expect(stats.totalChunks).toBeGreaterThanOrEqual(3);
    expect(stats.sessionActionCount).toBe(1);
    expect(stats.traceCount).toBe(1);
    expect(stats.traceFeedbackCount).toBe(0);
    expect(stats.archivedChunkCount).toBe(0);
    expect(stats.vectorIndexCount).toBeGreaterThan(0);
    expect(stats.hydration.mode).toBe('cold');
    expect(stats.routing.currentDecisions.embedding).toBe('local');
  });

  it('packs scoped context with visible inheritance', async () => {
    const { runtime } = createHarness();

    await runtime.ingestProfile({
      fields: {
        role: 'Global Engineer'
      }
    });
    await runtime.ingestProfile({
      fields: {
        role: 'Project Engineer'
      },
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    const pack = await runtime.packContext({
      query: 'engineer role',
      tokenBudget: 500,
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    expect(pack.items.length).toBeGreaterThanOrEqual(2);
    expect(pack.footer).toContain('project=repo-a');
  });

  it('returns local provider metadata when constructed with explicit local client', () => {
    const { runtime } = createHarness();
    const stats = runtime.getStats();

    expect(runtime.llmProvider).toBe('local');
    expect(stats.llmProvider).toBe('local');
  });

  it('includes graph and convention sources for a project workspace', async () => {
    const root = mkdtempSync(join(tmpdir(), 'runtime-phase2-'));
    tempDirs.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'CLAUDE.md'),
      [
        '# Tests',
        'Always run auth regression tests.',
        '',
        '## Style',
        'Prefer typed helpers.'
      ].join('\n')
    );
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { SessionStore } from './session';",
        '',
        'export function authenticationMiddleware() {',
        '  return SessionStore;',
        '}'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'session.ts'), 'export const SessionStore = true;\n');

    const { runtime } = createHarness({ projectRoot: root });
    const prePackStats = runtime.getStats();
    expect(prePackStats.hydration.mode).toBe('idle');
    expect(prePackStats.graphNodeCount).toBe(0);

    const pack = await runtime.packContext({
      query: 'authentication regression tests',
      tokenBudget: 600,
      taskType: 'bug_fix',
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    expect(pack.items.some((item) => item.candidate.sourceType === 'graph')).toBe(true);
    expect(pack.items.some((item) => item.candidate.sourceType === 'convention')).toBe(true);

    const stats = runtime.getStats();
    expect(stats.graphNodeCount).toBeGreaterThan(0);
    expect(stats.graphEdgeCount).toBeGreaterThan(0);
    expect(stats.hydration.mode).toBe('cold');
    expect(stats.hydration.conventions.fileCount).toBe(1);
    expect(stats.hydration.scope?.projectId).toBe('repo-a');
    expect(stats.routing.hasLocalClient).toBe(true);
    expect(stats.routing.currentDecisions.embedding).toBe('local');
  });

  it('exposes memory.inspect views for summary, candidates, pack, traces, graph, conventions, and archived chunks', async () => {
    const root = mkdtempSync(join(tmpdir(), 'runtime-inspect-'));
    tempDirs.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'CODEX.md'), '# Rules\nPrefer typed helpers.\n');
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { sessionStore } from './session';",
        'export const authEntry = sessionStore;'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'session.ts'), 'export const sessionStore = true;\n');

    const { runtime } = createHarness({ projectRoot: root });
    await runtime.ingestProfile({
      fields: {
        role: 'Platform Engineer'
      },
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    const firstPack = await runtime.packContext({
      query: 'platform auth workflow',
      tokenBudget: 500,
      taskType: 'follow_up',
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });
    const secondPack = await runtime.packContext({
      query: 'typed helpers',
      tokenBudget: 300,
      taskType: 'general',
      scope: {
        level: 'project',
        projectId: 'repo-a'
      }
    });

    const summary = await runtime.inspect({ view: 'summary' });
    expect(summary.view).toBe('summary');
    expect(JSON.stringify(summary.data)).toContain('availableViews');
    expect(JSON.stringify(summary.data)).toContain(firstPack.traceId);
    expect(JSON.stringify(summary.data)).toContain(secondPack.traceId);

    const candidates = await runtime.inspect({ view: 'candidates', traceId: firstPack.traceId });
    expect(JSON.stringify(candidates.data)).toContain('"found":true');
    expect(JSON.stringify(candidates.data)).toContain('selectionReason');

    const packed = await runtime.inspect({ view: 'pack', traceId: firstPack.traceId });
    expect(JSON.stringify(packed.data)).toContain(firstPack.traceId);

    const traces = await runtime.inspect({ view: 'traces' });
    expect(JSON.stringify(traces.data)).toContain(firstPack.traceId);
    expect(JSON.stringify(traces.data)).toContain(secondPack.traceId);

    const graph = await runtime.inspect({ view: 'graph' });
    expect(JSON.stringify(graph.data)).toContain('src/auth.ts');

    const conventions = await runtime.inspect({ view: 'conventions' });
    expect(JSON.stringify(conventions.data)).toContain('Prefer typed helpers');

    const archived = await runtime.inspect({ view: 'archived' });
    expect(JSON.stringify(archived.data)).toContain('"archivedCount":0');
  });

  it('records explicit trace feedback and exposes it through inspect and stats', async () => {
    const { runtime } = createHarness();

    await runtime.ingestProfile({
      fields: {
        role: 'Platform Engineer'
      },
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    const pack = await runtime.packContext({
      query: 'platform engineer',
      tokenBudget: 300,
      taskType: 'follow_up',
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    const evaluation = runtime.evaluateTrace({
      traceId: pack.traceId,
      outcome: 'success',
      turnsToComplete: 2,
      qualitySignal: 0.95
    });

    expect(evaluation.feedback.outcome).toBe('success');
    expect(evaluation.taskType).toBe('follow_up');

    const traces = await runtime.inspect({ view: 'traces', traceId: pack.traceId });
    expect(JSON.stringify(traces.data)).toContain('"outcome":"success"');

    const stats = runtime.getStats();
    expect(stats.traceCount).toBe(1);
    expect(stats.traceFeedbackCount).toBe(1);
    expect(stats.archivedChunkCount).toBe(0);
  });

  it('records an implicit miss when a read action requests files that were not packed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'runtime-implicit-miss-'));
    tempDirs.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'CODEX.md'), '# Rules\nPrefer typed helpers.\n');
    writeFileSync(join(root, 'src', 'auth.ts'), 'export const auth = true;\n');

    const { runtime } = createHarness({ projectRoot: root });

    const pack = await runtime.packContext({
      query: 'typed helpers',
      tokenBudget: 300,
      taskType: 'follow_up',
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    runtime.logAction({
      actionType: 'read',
      files: ['src/unpacked.ts'],
      importance: 0.8,
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    const traces = await runtime.inspect({ view: 'traces', traceId: pack.traceId });
    expect(JSON.stringify(traces.data)).toContain('"outcome":"miss"');
    expect(JSON.stringify(traces.data)).toContain('src/unpacked.ts');

    const stats = runtime.getStats();
    expect(stats.traceFeedbackCount).toBe(1);
    expect(stats.archivedChunkCount).toBe(0);
  });

  it('records an implicit success when a decision lands within a few session turns', async () => {
    const { runtime } = createHarness();

    await runtime.ingestProfile({
      fields: {
        role: 'Platform Engineer'
      },
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    const pack = await runtime.packContext({
      query: 'platform engineer',
      tokenBudget: 300,
      taskType: 'follow_up',
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    runtime.logAction({
      actionType: 'decision',
      topic: 'platform',
      outcome: 'Ship the current follow-up plan',
      importance: 0.9,
      scope: {
        level: 'session',
        projectId: 'repo-a',
        sessionId: 'session-1'
      }
    });

    const traces = await runtime.inspect({ view: 'traces', traceId: pack.traceId });
    expect(JSON.stringify(traces.data)).toContain('"outcome":"success"');
  });

  it('leaves inferred turns empty for global traces when evaluating feedback', async () => {
    const { runtime } = createHarness();

    await runtime.ingestProfile({
      fields: {
        role: 'Global Engineer'
      }
    });

    const pack = await runtime.packContext({
      query: 'global engineer',
      tokenBudget: 200,
      taskType: 'general'
    });

    const evaluation = runtime.evaluateTrace({
      traceId: pack.traceId,
      outcome: 'partial'
    });

    expect(evaluation.feedback.turnsToComplete).toBeUndefined();
  });

  it('rejects invalid log_action scope and empty pack_context queries', async () => {
    const { runtime } = createHarness();

    expect(() =>
      runtime.logAction({
        actionType: 'read',
        scope: { level: 'global' }
      })
    ).toThrow(/session scope/);

    await expect(
      runtime.packContext({
        query: '   '
      })
    ).rejects.toThrow(/non-empty query/);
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

  it('exposes hybrid routing stats when a local client and cloud API key are both available', async () => {
    await withEnv(
      {
        ANTHROPIC_API_KEY: 'test-key'
      },
      () => {
        const runtime = new MemoryRuntime({
          dbPath: ':memory:',
          llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 })
        });
        harnesses.push({ runtime });

        const stats = runtime.getStats();
        expect(stats.llmProvider).toBe('local');
        expect(stats.routing.hasLocalClient).toBe(true);
        expect(stats.routing.hasCloudClient).toBe(true);
        expect(stats.routing.currentDecisions.embedding).toBe('local');
        expect(stats.routing.currentDecisions.question_generation).toBe('cloud');
        expect(stats.routing.currentDecisions.answering).toBe('cloud');
      }
    );
  });
});
