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

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      accept: 'application/json'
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

    await runtime.ingestProfile({
      fields: {
        owner: 'community',
        focus: 'dashboard visibility'
      }
    });
    await runtime.ingestKnowledge({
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
        projectId: 'dashboard-fixture'
      }
    });

    runtime.logAction({
      actionType: 'read',
      files: ['src/auth.ts'],
      topic: 'auth flow',
      importance: 0.8,
      scope: {
        level: 'session',
        projectId: 'dashboard-fixture',
        sessionId: 'session-dashboard'
      }
    });

    const firstPack = await runtime.packContext({
      query: 'auth middleware session store',
      tokenBudget: 600,
      taskType: 'bug_fix',
      scope: {
        level: 'session',
        projectId: 'dashboard-fixture',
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
        projectId: 'dashboard-fixture',
        sessionId: 'session-dashboard'
      }
    });

    const server = await startDashboardServer({
      runtime,
      host: '127.0.0.1',
      port: 0
    });
    servers.push(server);

    const indexHtml = await fetchText(`${server.url}/`);
    expect(indexHtml).toContain('Local Dashboard');

    const appJs = await fetchText(`${server.url}/app.js`);
    expect(appJs).toContain('loadDashboard');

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

    const missingTrace = await fetch(`${server.url}/api/pack`);
    expect(missingTrace.status).toBe(400);

    const health = await fetchJson(`${server.url}/api/health`) as { ok: boolean };
    expect(health.ok).toBe(true);

    const missingPath = await fetch(`${server.url}/missing.txt`);
    expect(missingPath.status).toBe(404);

    const wrongMethod = await fetch(`${server.url}/api/summary`, {
      method: 'POST'
    });
    expect(wrongMethod.status).toBe(405);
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
