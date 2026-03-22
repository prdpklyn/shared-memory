import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { LocalDeterministicLLMClient } from '../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../src/mcp/runtime.js';
import { createMemoryMcpServer } from '../../src/mcp/server.js';

type Harness = {
  runtime: MemoryRuntime;
  server: ReturnType<typeof createMemoryMcpServer>;
  client: Client;
};

const harnesses: Harness[] = [];

async function createHarness(): Promise<Harness> {
  const runtime = new MemoryRuntime({
    dbPath: ':memory:',
    llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 })
  });
  const server = createMemoryMcpServer(runtime);
  const client = new Client({
    name: 'contract-test-client',
    version: '1.0.0'
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport)
  ]);

  const harness: Harness = { runtime, server, client };
  harnesses.push(harness);
  return harness;
}

afterEach(async () => {
  for (const harness of harnesses) {
    await harness.client.close();
    await harness.server.close();
    harness.runtime.close();
  }
  harnesses.length = 0;
});

function extractTextPayload(result: Record<string, unknown>): Record<string, unknown> {
  const base =
    typeof result.toolResult === 'object' && result.toolResult !== null
      ? (result.toolResult as Record<string, unknown>)
      : result;
  const rawContent = base.content;
  const content = Array.isArray(rawContent) ? rawContent : [];
  const first = content.find((item) => {
    if (typeof item !== 'object' || item === null) {
      return false;
    }
    return (item as { type?: string }).type === 'text';
  }) as { text?: string } | undefined;
  const text = first?.text ?? '{}';
  return JSON.parse(text) as Record<string, unknown>;
}

describe('MCP tool contract', () => {
  it('registers expected tool names', async () => {
    const { client } = await createHarness();
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();

    expect(names).toEqual([
      'memory.evaluate_trace',
      'memory.ingest_conversation',
      'memory.ingest_knowledge',
      'memory.ingest_profile',
      'memory.ingest_project',
      'memory.inspect',
      'memory.log_action',
      'memory.pack_context',
      'memory.rebalance',
      'memory.retrieve',
      'memory.run_compression_once',
      'memory.stats'
    ]);
  });

  it('returns structured error with stable code for invalid input', async () => {
    const { client } = await createHarness();
    const result = await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        field: 'name'
      }
    });

    expect(result.isError).toBe(true);
    const payload = extractTextPayload(result as unknown as Record<string, unknown>);
    expect(payload.error).toBeDefined();
    expect(typeof payload.error).toBe('object');
    expect(JSON.stringify(payload.error)).toContain('INVALID_INPUT');
  });

  it('enforces retrieval output bounds and returns summaries', async () => {
    const { client } = await createHarness();

    await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        fields: {
          name: 'Ada Lovelace',
          timezone: 'UTC'
        }
      }
    });
    await client.callTool({
      name: 'memory.ingest_project',
      arguments: {
        projectName: 'alpha',
        update: { status: 'active' }
      }
    });
    await client.callTool({
      name: 'memory.rebalance',
      arguments: {
        dryRun: false
      }
    });

    const retrieval = await client.callTool({
      name: 'memory.retrieve',
      arguments: {
        query: 'project status',
        tierOneLimit: 1,
        tierTwoLimit: 1
      }
    });

    expect(retrieval.isError).toBeFalsy();
    const payload = extractTextPayload(retrieval as unknown as Record<string, unknown>);
    expect(payload.tierOne).toBeDefined();
    expect(payload.tierTwo).toBeDefined();
    expect(payload.tierOneTotal).toBeDefined();
    expect(payload.tierTwoTotal).toBeDefined();
    expect(payload.tierZero).toBeDefined();
  });

  it('accepts scoped ingestion and retrieval calls', async () => {
    const { client } = await createHarness();

    const scopedIngest = await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        fields: {
          role: 'Repo Engineer'
        },
        scope: {
          level: 'project',
          projectId: 'repo-a'
        }
      }
    });

    expect(scopedIngest.isError).toBeFalsy();
    const ingestPayload = extractTextPayload(scopedIngest as unknown as Record<string, unknown>);
    expect(JSON.stringify(ingestPayload.chunk)).toContain('"scope"');
    expect(JSON.stringify(ingestPayload.chunk)).toContain('"projectId":"repo-a"');

    await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        fields: {
          role: 'Global Engineer'
        }
      }
    });

    const retrieval = await client.callTool({
      name: 'memory.retrieve',
      arguments: {
        query: 'engineer role',
        scope: {
          level: 'project',
          projectId: 'repo-a'
        },
        tierOneLimit: 10
      }
    });

    expect(retrieval.isError).toBeFalsy();
    const payload = extractTextPayload(retrieval as unknown as Record<string, unknown>);
    expect(JSON.stringify(payload.tierOne)).toContain('"projectId":"repo-a"');
    expect(JSON.stringify(payload.tierOne)).toContain('"level":"global"');
  });

  it('returns packed context with footer and metadata', async () => {
    const { client } = await createHarness();

    await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        fields: {
          role: 'Platform Engineer'
        }
      }
    });

    const packed = await client.callTool({
      name: 'memory.pack_context',
      arguments: {
        query: 'platform engineer',
        tokenBudget: 300,
        taskType: 'follow_up'
      }
    });

    expect(packed.isError).toBeFalsy();
    const payload = extractTextPayload(packed as unknown as Record<string, unknown>);
    expect(payload.items).toBeDefined();
    expect(payload.footer).toBeDefined();
    expect(JSON.stringify(payload.metadata)).toContain('taskTypeUsed');
  });

  it('returns runtime stats including hydration and routing summaries', async () => {
    const { client } = await createHarness();

    const stats = await client.callTool({
      name: 'memory.stats',
      arguments: {}
    });

    expect(stats.isError).toBeFalsy();
    const payload = extractTextPayload(stats as unknown as Record<string, unknown>);
    expect(payload.projectId).toBeDefined();
    expect(payload.hydration).toBeDefined();
    expect(payload.routing).toBeDefined();
    expect(payload.traceCount).toBeDefined();
    expect(payload.traceFeedbackCount).toBeDefined();
    expect(payload.archivedChunkCount).toBeDefined();
    expect(JSON.stringify(payload.routing)).toContain('currentDecisions');
    expect(JSON.stringify(payload.hydration)).toContain('mode');
  });

  it('returns inspect views for summary and pack state', async () => {
    const { client } = await createHarness();

    await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        fields: {
          role: 'Platform Engineer'
        }
      }
    });

    const firstPacked = await client.callTool({
      name: 'memory.pack_context',
      arguments: {
        query: 'platform engineer',
        tokenBudget: 300,
        taskType: 'follow_up'
      }
    });
    const secondPacked = await client.callTool({
      name: 'memory.pack_context',
      arguments: {
        query: 'engineer',
        tokenBudget: 200,
        taskType: 'general'
      }
    });
    const firstPackPayload = extractTextPayload(firstPacked as unknown as Record<string, unknown>);
    const secondPackPayload = extractTextPayload(secondPacked as unknown as Record<string, unknown>);
    const traceId = typeof firstPackPayload.traceId === 'string' ? firstPackPayload.traceId : undefined;

    const summary = await client.callTool({
      name: 'memory.inspect',
      arguments: {
        view: 'summary'
      }
    });

    expect(summary.isError).toBeFalsy();
    const summaryPayload = extractTextPayload(summary as unknown as Record<string, unknown>);
    expect(JSON.stringify(summaryPayload)).toContain('availableViews');
    expect(JSON.stringify(summaryPayload)).toContain(String(secondPackPayload.traceId));

    const inspectPack = await client.callTool({
      name: 'memory.inspect',
      arguments: {
        view: 'pack',
        traceId
      }
    });

    expect(inspectPack.isError).toBeFalsy();
    const inspectPackPayload = extractTextPayload(inspectPack as unknown as Record<string, unknown>);
    expect(JSON.stringify(inspectPackPayload)).toContain('"view":"pack"');
    expect(JSON.stringify(inspectPackPayload)).toContain('"found":true');

    const inspectCandidates = await client.callTool({
      name: 'memory.inspect',
      arguments: {
        view: 'candidates',
        traceId
      }
    });

    expect(inspectCandidates.isError).toBeFalsy();
    const inspectCandidatesPayload = extractTextPayload(inspectCandidates as unknown as Record<string, unknown>);
    expect(JSON.stringify(inspectCandidatesPayload)).toContain('selectionReason');

    const inspectArchived = await client.callTool({
      name: 'memory.inspect',
      arguments: {
        view: 'archived'
      }
    });

    expect(inspectArchived.isError).toBeFalsy();
    const inspectArchivedPayload = extractTextPayload(inspectArchived as unknown as Record<string, unknown>);
    expect(JSON.stringify(inspectArchivedPayload)).toContain('"archivedCount"');
  });

  it('accepts explicit trace feedback and refreshes trace inspection state', async () => {
    const { client } = await createHarness();

    await client.callTool({
      name: 'memory.ingest_profile',
      arguments: {
        fields: {
          role: 'Platform Engineer'
        },
        scope: {
          level: 'session',
          projectId: 'repo-a',
          sessionId: 'session-1'
        }
      }
    });

    const packed = await client.callTool({
      name: 'memory.pack_context',
      arguments: {
        query: 'platform engineer',
        tokenBudget: 300,
        taskType: 'follow_up',
        scope: {
          level: 'session',
          projectId: 'repo-a',
          sessionId: 'session-1'
        }
      }
    });
    const packedPayload = extractTextPayload(packed as unknown as Record<string, unknown>);
    const traceId = typeof packedPayload.traceId === 'string' ? packedPayload.traceId : undefined;

    const evaluated = await client.callTool({
      name: 'memory.evaluate_trace',
      arguments: {
        traceId,
        outcome: 'success',
        turnsToComplete: 2,
        qualitySignal: 0.9
      }
    });

    expect(evaluated.isError).toBeFalsy();
    const evaluatedPayload = extractTextPayload(evaluated as unknown as Record<string, unknown>);
    expect(JSON.stringify(evaluatedPayload.feedback)).toContain('"outcome":"success"');

    const traces = await client.callTool({
      name: 'memory.inspect',
      arguments: {
        view: 'traces',
        traceId
      }
    });

    expect(traces.isError).toBeFalsy();
    const tracesPayload = extractTextPayload(traces as unknown as Record<string, unknown>);
    expect(JSON.stringify(tracesPayload)).toContain('"outcome":"success"');
  });

  it('records session actions and includes them in packed context', async () => {
    const { client } = await createHarness();

    const logged = await client.callTool({
      name: 'memory.log_action',
      arguments: {
        actionType: 'decision',
        topic: 'scope',
        outcome: 'Use exact writes',
        importance: 0.9,
        scope: {
          level: 'session',
          projectId: 'repo-a',
          sessionId: 'session-1'
        }
      }
    });

    expect(logged.isError).toBeFalsy();

    const packed = await client.callTool({
      name: 'memory.pack_context',
      arguments: {
        query: 'scope decision',
        tokenBudget: 300,
        scope: {
          level: 'session',
          projectId: 'repo-a',
          sessionId: 'session-1'
        }
      }
    });

    expect(packed.isError).toBeFalsy();
    const payload = extractTextPayload(packed as unknown as Record<string, unknown>);
    expect(JSON.stringify(payload.items)).toContain('"sourceType":"session"');
  });

  it('exposes graph and convention context through pack_context for project-scoped workspaces', async () => {
    const root = mkdtempSync(join(tmpdir(), 'contract-phase2-'));

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'CODEX.md'), '# Policy\nAlways run auth checks before merge.\n');
    writeFileSync(
      join(root, 'src', 'auth.ts'),
      [
        "import { SessionStore } from './session';",
        'export function authenticationMiddleware() {',
        '  return SessionStore;',
        '}'
      ].join('\n')
    );
    writeFileSync(join(root, 'src', 'session.ts'), 'export const SessionStore = true;\n');

    try {
      const runtime = new MemoryRuntime({
        dbPath: ':memory:',
        llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
        projectRoot: root
      });
      const server = createMemoryMcpServer(runtime);
      const client = new Client({
        name: 'contract-test-client-phase2',
        version: '1.0.0'
      });

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await Promise.all([
        server.connect(serverTransport),
        client.connect(clientTransport)
      ]);

      harnesses.push({ runtime, server, client });

      const packed = await client.callTool({
        name: 'memory.pack_context',
        arguments: {
          query: 'authentication checks',
          tokenBudget: 500,
          scope: {
            level: 'project',
            projectId: 'repo-a'
          }
        }
      });

      expect(packed.isError).toBeFalsy();
      const payload = extractTextPayload(packed as unknown as Record<string, unknown>);
      expect(JSON.stringify(payload.items)).toContain('"sourceType":"graph"');
      expect(JSON.stringify(payload.items)).toContain('"sourceType":"convention"');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects invalid scoped tool arguments at the MCP boundary', async () => {
    const { client } = await createHarness();

    const result = await client.callTool({
      name: 'memory.ingest_project',
      arguments: {
        projectName: 'alpha',
        update: { status: 'active' },
        scope: {
          level: 'project'
        }
      }
    });

    expect(result.isError).toBe(true);
    const rawContent = Array.isArray(result.content)
      ? result.content.map((item) => ('text' in item ? item.text : '')).join('\n')
      : '';
    expect(rawContent).toContain('projectId');
  });
});
