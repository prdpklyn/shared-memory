import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { StartedDashboardServer } from '../../../src/dashboard/server.js';
import { startDashboardServer, startDashboardServerFromEnv } from '../../../src/dashboard/server.js';
import { LocalDeterministicLLMClient } from '../../../src/mcp/local-llm-client.js';
import { MemoryRuntime } from '../../../src/mcp/runtime.js';

const runtimes: MemoryRuntime[] = [];
const servers: StartedDashboardServer[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) {
      await server.close();
    }
  }

  while (runtimes.length > 0) {
    const runtime = runtimes.pop();
    runtime?.close();
  }

  while (tempDirs.length > 0) {
    const directory = tempDirs.pop();
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.headers ?? {})
    }
  });

  expect(response.ok).toBe(true);
  return response.json();
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  expect(response.ok).toBe(true);
  return response.text();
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

describe('dashboard server', () => {
  it('serves static assets and inspect-backed JSON views', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dashboard-server-'));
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

    const runtime = new MemoryRuntime({
      dbPath: ':memory:',
      llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
      projectRoot: root
    });
    runtimes.push(runtime);
    const projectId = runtime.projectId;

    await runtime.ingestProfile({
      fields: {
        owner: 'community',
        focus: 'dashboard visibility'
      }
    });
    const ingestedKnowledge = await runtime.ingestKnowledge({
      content: [
        '# Auth',
        'The auth middleware delegates to SessionStore.',
        '',
        '## Tests',
        'Run auth regression tests before release.'
      ].join('\n'),
      source: 'docs/auth.md',
      scope: {
        level: 'project',
        projectId
      }
    });
    const knowledgeChunkId = ingestedKnowledge[0]?.id;
    expect(knowledgeChunkId).toBeDefined();

    runtime.logAction({
      actionType: 'read',
      files: ['src/auth.ts'],
      topic: 'auth flow',
      importance: 0.8,
      scope: {
        level: 'session',
        projectId,
        sessionId: 'session-dashboard'
      }
    });

    const firstPack = await runtime.packContext({
      query: 'auth middleware session store',
      tokenBudget: 600,
      taskType: 'bug_fix',
      scope: {
        level: 'session',
        projectId,
        sessionId: 'session-dashboard'
      }
    });
    runtime.evaluateTrace({
      traceId: firstPack.traceId,
      outcome: 'success',
      turnsToComplete: 2,
      qualitySignal: 0.9
    });

    const secondPack = await runtime.packContext({
      query: 'what repo rules apply to auth changes?',
      tokenBudget: 700,
      taskType: 'follow_up',
      scope: {
        level: 'session',
        projectId,
        sessionId: 'session-dashboard'
      }
    });

    const server = await startDashboardServer({
      runtime,
      host: '127.0.0.1',
      port: 0
    });
    servers.push(server);

    const rootResponse = await fetch(`${server.url}/`);
    expect(rootResponse.headers.get('content-type')).toContain('text/html');
    const indexHtml = await rootResponse.text();
    expect(indexHtml).toContain('Ask The System Better Questions');

    const legacyResponse = await fetch(`${server.url}/legacy/`);
    expect(legacyResponse.headers.get('content-type')).toContain('text/html');
    const legacyHtml = await legacyResponse.text();
    expect(legacyHtml).toContain('Local Dashboard');

    const legacySlashHtml = await fetchText(`${server.url}/legacy`);
    expect(legacySlashHtml).toContain('Local Dashboard');

    const appShellJs = await fetchText(`${server.url}/app-shell.js`);
    expect(appShellJs).toContain('renderTab');

    const appShellResponse = await fetch(`${server.url}/app-shell.js`);
    expect(appShellResponse.headers.get('content-type')).toContain('application/javascript');

    const stylesResponse = await fetch(`${server.url}/styles-v2.css`);
    expect(stylesResponse.ok).toBe(true);
    expect(stylesResponse.headers.get('content-type')).toContain('text/css');

    const summary = await fetchJson(`${server.url}/api/summary`) as {
      stats: { traceCount: number };
      summary: { availableViews: string[] };
    };
    expect(summary.stats.traceCount).toBeGreaterThanOrEqual(2);
    expect(summary.summary.availableViews).toContain('graph');

    const dashboard = await fetchJson(`${server.url}/api/dashboard`) as {
      traces: { traceCount: number; traces: Array<{ traceId: string }> };
      weights: { profiles: Record<string, unknown> };
      graph: { nodeCount: number };
      conventions: { summary: { fileCount: number } };
    };
    expect(dashboard.traces.traceCount).toBeGreaterThanOrEqual(2);
    expect(dashboard.weights.profiles.follow_up).toBeDefined();
    expect(dashboard.graph.nodeCount).toBeGreaterThan(0);
    expect(dashboard.conventions.summary.fileCount).toBeGreaterThan(0);

    const traces = await fetchJson(`${server.url}/api/traces?limit=5`) as {
      traces: Array<{ traceId: string; hasSnapshot: boolean }>;
    };
    expect(traces.traces.some((trace) => trace.traceId === secondPack.traceId)).toBe(true);
    expect(traces.traces.every((trace) => typeof trace.hasSnapshot === 'boolean')).toBe(true);

    const pack = await fetchJson(
      `${server.url}/api/pack?traceId=${encodeURIComponent(secondPack.traceId)}`
    ) as {
      found: boolean;
      itemCount: number;
      traceId: string;
    };
    expect(pack.found).toBe(true);
    expect(pack.traceId).toBe(secondPack.traceId);
    expect(pack.itemCount).toBeGreaterThan(0);

    const candidates = await fetchJson(
      `${server.url}/api/candidates?traceId=${encodeURIComponent(secondPack.traceId)}&limit=10`
    ) as {
      found: boolean;
      items: Array<{ selectionReasonCode: string }>;
    };
    expect(candidates.found).toBe(true);
    expect(candidates.items.length).toBeGreaterThan(0);
    expect(candidates.items[0]?.selectionReasonCode).toBeTypeOf('string');

    const weights = await fetchJson(`${server.url}/api/weights`) as {
      profiles: Record<string, unknown>;
      driftFromDefaults: Record<string, unknown>;
    };
    expect(weights.profiles.bug_fix).toBeDefined();
    expect(weights.driftFromDefaults.bug_fix).toBeDefined();

    const graph = await fetchJson(`${server.url}/api/graph?limit=5`) as {
      nodeCount: number;
      topFiles: Array<{ filePath: string }>;
    };
    expect(graph.nodeCount).toBeGreaterThan(0);
    expect(graph.topFiles.some((file) => file.filePath === 'src/auth.ts')).toBe(true);

    const conventions = await fetchJson(`${server.url}/api/conventions?limit=5`) as {
      summary: { chunkCount: number };
      chunks: Array<{ filePath: string }>;
    };
    expect(conventions.summary.chunkCount).toBeGreaterThan(0);
    expect(conventions.chunks.some((chunk) => chunk.filePath === 'CLAUDE.md')).toBe(true);

    const knowledge = await fetchJson(`${server.url}/api/knowledge`) as {
      empty: boolean;
      clusters: Array<{ cluster: string }>;
      conventionRules: Array<{ filePath: string }>;
      keyFiles: Array<{ filePath: string }>;
    };
    expect(knowledge.empty).toBe(false);
    expect(knowledge.clusters.length).toBeGreaterThan(0);
    expect(knowledge.conventionRules.some((rule) => rule.filePath === 'CLAUDE.md')).toBe(true);
    expect(knowledge.keyFiles.some((file) => file.filePath === 'src/auth.ts')).toBe(true);

    const knowledgeWrongMethod = await fetch(`${server.url}/api/knowledge`, {
      method: 'POST'
    });
    expect(knowledgeWrongMethod.status).toBe(405);

    const traceCountBeforeSimulation = runtime.getStats().traceCount;
    const simulation = await fetchJson(`${server.url}/api/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({
        query: 'auth middleware session store',
        taskType: 'follow_up',
        tokenBudget: 120
      })
    }) as {
      ok: boolean;
      selected: unknown[];
      summary: { selectedCount: number };
    };
    expect(simulation.ok).toBe(true);
    expect(simulation.selected.length).toBeGreaterThan(0);
    expect(simulation.summary.selectedCount).toBe(simulation.selected.length);
    expect(runtime.getStats().traceCount).toBe(traceCountBeforeSimulation);

    const simulationWrongMethod = await fetch(`${server.url}/api/simulate`);
    expect(simulationWrongMethod.status).toBe(405);

    const invalidSimulation = await fetch(`${server.url}/api/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: '{not-json'
    });
    expect(invalidSimulation.status).toBe(400);
    expect(((await invalidSimulation.json()) as { ok: boolean }).ok).toBe(false);

    const memoryHealth = await fetchJson(`${server.url}/api/memory-health`) as {
      chunks: Array<{ id: string; pinned: boolean }>;
      freshness: { total: number };
    };
    expect(memoryHealth.freshness.total).toBeGreaterThan(0);
    expect(memoryHealth.chunks.some((chunk) => chunk.id === knowledgeChunkId)).toBe(true);

    const memoryHealthWrongMethod = await fetch(`${server.url}/api/memory-health`, {
      method: 'POST'
    });
    expect(memoryHealthWrongMethod.status).toBe(405);

    const pinResult = await fetchJson(`${server.url}/api/memory-health/pin`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ id: knowledgeChunkId })
    }) as {
      ok: boolean;
      action: string;
      chunkId: string;
    };
    expect(pinResult.ok).toBe(true);
    expect(pinResult.action).toBe('pin');
    expect(runtime.listActiveChunks().find((chunk) => chunk.id === knowledgeChunkId)?.pinned).toBe(true);

    const archiveKnowledge = await runtime.ingestKnowledge({
      content: [
        '# Archive me',
        'This chunk will be moved out of active memory by the dashboard.'
      ].join('\n'),
      source: 'docs/archive-me.md',
      scope: {
        level: 'project',
        projectId
      }
    });
    const archiveChunkId = archiveKnowledge[0]?.id;
    expect(archiveChunkId).toBeDefined();

    const archiveResult = await fetchJson(`${server.url}/api/memory-health/archive`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ id: archiveChunkId })
    }) as {
      ok: boolean;
      action: string;
      chunkId: string;
    };
    expect(archiveResult.ok).toBe(true);
    expect(archiveResult.action).toBe('archive');
    expect(runtime.listActiveChunks().some((chunk) => chunk.id === archiveChunkId)).toBe(false);

    const refreshKnowledge = await runtime.ingestKnowledge({
      content: [
        '# Refresh me',
        'This chunk should be reingested through the dashboard refresh action.'
      ].join('\n'),
      source: 'docs/refresh-me.md',
      scope: {
        level: 'project',
        projectId
      }
    });
    const refreshChunkId = refreshKnowledge[0]?.id;
    expect(refreshChunkId).toBeDefined();
    const beforeRefresh = runtime.listActiveChunks().find((chunk) => chunk.id === refreshChunkId);
    expect(beforeRefresh).toBeDefined();
    const beforeRefreshUpdatedAt = beforeRefresh?.updatedAt;

    const refreshResult = await fetchJson(`${server.url}/api/memory-health/refresh`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ id: refreshChunkId })
    }) as {
      ok: boolean;
      action: string;
      chunkId: string;
    };
    expect(refreshResult.ok).toBe(true);
    expect(refreshResult.action).toBe('refresh');
    expect(runtime.listActiveChunks().find((chunk) => chunk.id === refreshChunkId)?.updatedAt)
      .not.toBe(beforeRefreshUpdatedAt);

    const actionWrongMethods = [
      '/api/memory-health/pin',
      '/api/memory-health/archive',
      '/api/memory-health/refresh'
    ] as const;
    for (const path of actionWrongMethods) {
      const response = await fetch(`${server.url}${path}`);
      expect(response.status).toBe(405);
    }

    const missingChunkId = await fetch(`${server.url}/api/memory-health/archive`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({})
    });
    expect(missingChunkId.status).toBe(400);

    const timeline = await fetchJson(`${server.url}/api/timeline`) as {
      entries: Array<{ kind: string }>;
      summary: { totalEntries: number };
    };
    expect(timeline.summary.totalEntries).toBeGreaterThan(0);
    expect(timeline.entries.some((entry) => entry.kind === 'trace')).toBe(true);

    const timelineWrongMethod = await fetch(`${server.url}/api/timeline`, {
      method: 'POST'
    });
    expect(timelineWrongMethod.status).toBe(405);

    const missingTrace = await fetch(`${server.url}/api/pack`);
    expect(missingTrace.status).toBe(400);

    const badSimulation = await fetch(`${server.url}/api/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ query: '' })
    });
    expect(badSimulation.status).toBe(400);

    const health = await fetchJson(`${server.url}/api/health`) as { ok: boolean };
    expect(health.ok).toBe(true);

    const missingPath = await fetch(`${server.url}/missing.txt`);
    expect(missingPath.status).toBe(404);

    const wrongMethod = await fetch(`${server.url}/api/summary`, {
      method: 'POST'
    });
    expect(wrongMethod.status).toBe(405);
  });

  it('returns JSON errors for malformed health actions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dashboard-health-errors-'));
    tempDirs.push(root);

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'CLAUDE.md'),
      [
        '# Tests',
        'Prefer readable errors.',
        '',
        '## Behavior',
        'Keep health actions explicit.'
      ].join('\n')
    );

    const runtime = new MemoryRuntime({
      dbPath: ':memory:',
      llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
      projectRoot: root
    });
    runtimes.push(runtime);

    const chunk = await runtime.ingestKnowledge({
      content: '# Health\nThis chunk exists for malformed body tests.',
      source: 'docs/health.md',
      scope: {
        level: 'project',
        projectId: runtime.projectId
      }
    });
    const chunkId = chunk[0]?.id;
    expect(chunkId).toBeDefined();

    const server = await startDashboardServer({
      runtime,
      host: '127.0.0.1',
      port: 0
    });
    servers.push(server);

    const invalidPin = await fetch(`${server.url}/api/memory-health/pin`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: '{'
    });
    expect(invalidPin.status).toBe(400);

    const missingId = await fetch(`${server.url}/api/memory-health/refresh`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({})
    });
    expect(missingId.status).toBe(400);

    const validArchive = await fetchJson(`${server.url}/api/memory-health/archive`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ id: chunkId })
    }) as {
      ok: boolean;
      action: string;
    };
    expect(validArchive.ok).toBe(true);
    expect(validArchive.action).toBe('archive');
  });

  it('starts from environment configuration and validates invalid dashboard ports', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dashboard-env-'));
    tempDirs.push(root);

    await withEnv(
      {
        MEMORY_DB_PATH: join(root, 'data', 'dashboard.sqlite'),
        MEMORY_CONFIG_OVERRIDES: JSON.stringify({
          retrieval: {
            scorerWeights: {
              semanticSimilarity: 0.65
            }
          }
        }),
        MEMORY_DASHBOARD_HOST: '127.0.0.1',
        MEMORY_DASHBOARD_PORT: '0'
      },
      async () => {
        const server = await startDashboardServerFromEnv();
        servers.push(server);

        const health = await fetchJson(`${server.url}/api/health`) as { ok: boolean };
        expect(health.ok).toBe(true);
      }
    );

    await expect(
      withEnv(
        {
          MEMORY_DASHBOARD_PORT: '70000'
        },
        async () => startDashboardServerFromEnv()
      )
    ).rejects.toThrow(/Invalid MEMORY_DASHBOARD_PORT/);
  });
});
