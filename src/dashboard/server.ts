import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ConfigOverrides } from '../core/config.js';
import { buildMemoryHealthReport } from './health-builder.js';
import { loadKnowledgeBriefing } from './knowledge-builder.js';
import { simulatePackContext } from './simulate-handler.js';
import { buildTimelinePayload } from './timeline-builder.js';
import { parseConfigOverrides, resolveDbPath } from '../mcp/bootstrap.js';
import { MemoryRuntime } from '../mcp/runtime.js';

const DEFAULT_DASHBOARD_HOST = '127.0.0.1';
const DEFAULT_DASHBOARD_PORT = 3030;
const MAX_LIMIT = 100;

export type DashboardServerOptions = {
  runtime?: MemoryRuntime;
  host?: string;
  port?: number;
  dbPath?: string;
  configOverrides?: ConfigOverrides;
  projectRoot?: string;
  projectId?: string;
};

export type StartedDashboardServer = {
  server: Server;
  runtime: MemoryRuntime;
  url: string;
  close: () => Promise<void>;
};

type DashboardLimits = {
  traceLimit: number;
  graphLimit: number;
  conventionLimit: number;
  candidateLimit: number;
};

function clampLimit(raw: string | null, fallback: number): number {
  if (raw === null) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return Math.max(1, Math.min(MAX_LIMIT, parsed));
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0) {
    return DEFAULT_DASHBOARD_PORT;
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid MEMORY_DASHBOARD_PORT: ${raw}`);
  }

  return parsed;
}

function resolvePublicDirectory(): string {
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(moduleDirectory, 'public'),
    join(moduleDirectory, '..', '..', 'src', 'dashboard', 'public'),
    join(process.cwd(), 'src', 'dashboard', 'public')
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(`Dashboard public directory not found. Tried: ${candidates.join(', ')}`);
}

function contentTypeFor(filePath: string): string {
  if (filePath.endsWith('.css')) {
    return 'text/css; charset=utf-8';
  }

  if (filePath.endsWith('.js')) {
    return 'application/javascript; charset=utf-8';
  }

  return 'text/html; charset=utf-8';
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload, null, 2);
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  response.end(body);
}

function sendText(response: ServerResponse, statusCode: number, payload: string): void {
  response.writeHead(statusCode, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store'
  });
  response.end(payload);
}

function readStaticAsset(assetPath: string): string {
  return readFileSync(assetPath, 'utf8');
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  if (chunks.length === 0) {
    return {};
  }

  const body = Buffer.concat(chunks).toString('utf8').trim();
  if (body.length === 0) {
    return {};
  }

  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

function readChunkIdFromBody(body: unknown): string {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Chunk action payload must be a JSON object.');
  }

  const record = body as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  if (id.length === 0) {
    throw new Error('id is required for memory health actions.');
  }

  return id;
}

async function buildSummaryPayload(runtime: MemoryRuntime): Promise<Record<string, unknown>> {
  const summary = await runtime.inspect({ view: 'summary' });
  return {
    generatedAt: new Date().toISOString(),
    stats: runtime.getStats(),
    summary: summary.data
  };
}

async function buildDashboardPayload(
  runtime: MemoryRuntime,
  limits: DashboardLimits
): Promise<Record<string, unknown>> {
  const [summary, traces, weights, graph, conventions] = await Promise.all([
    runtime.inspect({ view: 'summary' }),
    runtime.inspect({ view: 'traces', limit: limits.traceLimit }),
    runtime.inspect({ view: 'weights' }),
    runtime.inspect({ view: 'graph', limit: limits.graphLimit }),
    runtime.inspect({ view: 'conventions', limit: limits.conventionLimit })
  ]);

  return {
    generatedAt: new Date().toISOString(),
    stats: runtime.getStats(),
    summary: summary.data,
    traces: traces.data,
    weights: weights.data,
    graph: graph.data,
    conventions: conventions.data
  };
}

export function createDashboardServer(options: DashboardServerOptions = {}): StartedDashboardServer {
  const ownedRuntime = options.runtime === undefined;
  const runtime = options.runtime ?? new MemoryRuntime({
    dbPath: options.dbPath,
    configOverrides: options.configOverrides,
    projectRoot: options.projectRoot,
    projectId: options.projectId
  });

  const publicDirectory = resolvePublicDirectory();
  const assetCache = new Map<string, string>();

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    try {
      const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
      const pathname = requestUrl.pathname;
      const method = (request.method ?? 'GET').toUpperCase();
      const limits: DashboardLimits = {
        traceLimit: clampLimit(requestUrl.searchParams.get('limit'), 20),
        graphLimit: clampLimit(requestUrl.searchParams.get('limit'), 12),
        conventionLimit: clampLimit(requestUrl.searchParams.get('limit'), 25),
        candidateLimit: clampLimit(requestUrl.searchParams.get('limit'), 25)
      };

      if (pathname === '/api/health') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        sendJson(response, 200, { ok: true, generatedAt: new Date().toISOString() });
        return;
      }

      if (pathname === '/api/dashboard') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        sendJson(response, 200, await buildDashboardPayload(runtime, limits));
        return;
      }

      if (pathname === '/api/summary') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        sendJson(response, 200, await buildSummaryPayload(runtime));
        return;
      }

      if (pathname === '/api/traces') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        const result = await runtime.inspect({ view: 'traces', limit: limits.traceLimit });
        sendJson(response, 200, result.data);
        return;
      }

      if (pathname === '/api/weights') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        const result = await runtime.inspect({ view: 'weights' });
        sendJson(response, 200, result.data);
        return;
      }

      if (pathname === '/api/graph') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        const result = await runtime.inspect({ view: 'graph', limit: limits.graphLimit });
        sendJson(response, 200, result.data);
        return;
      }

      if (pathname === '/api/conventions') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        const result = await runtime.inspect({ view: 'conventions', limit: limits.conventionLimit });
        sendJson(response, 200, result.data);
        return;
      }

      if (pathname === '/api/knowledge') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }

        sendJson(response, 200, await loadKnowledgeBriefing(runtime, {
          graphLimit: limits.graphLimit,
          conventionLimit: limits.conventionLimit
        }));
        return;
      }

      if (pathname === '/api/simulate') {
        if (method !== 'POST') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }

        try {
          sendJson(response, 200, await simulatePackContext(runtime, await readJsonBody(request)));
        } catch (error) {
          sendJson(response, 400, {
            ok: false,
            error: error instanceof Error ? error.message : 'Unable to simulate context packing.'
          });
        }
        return;
      }

      if (pathname === '/api/memory-health') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }

        sendJson(response, 200, await buildMemoryHealthReport(runtime, {
          level: 'project',
          projectId: runtime.projectId
        }));
        return;
      }

      if (pathname === '/api/memory-health/pin' || pathname === '/api/memory-health/archive' || pathname === '/api/memory-health/refresh') {
        if (method !== 'POST') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }

        try {
          const body = await readJsonBody(request);
          const chunkId = readChunkIdFromBody(body);
          const chunk = pathname.endsWith('/pin')
            ? runtime.pinMemoryChunk(chunkId)
            : pathname.endsWith('/archive')
              ? runtime.archiveMemoryChunk(chunkId)
              : runtime.refreshMemoryChunk(chunkId);

          sendJson(response, 200, {
            ok: true,
            action: pathname.split('/').pop(),
            chunkId: chunk.id
          });
        } catch (error) {
          sendJson(response, 400, {
            ok: false,
            error: error instanceof Error ? error.message : 'Unable to update chunk state.'
          });
        }
        return;
      }

      if (pathname === '/api/timeline') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }

        sendJson(response, 200, await buildTimelinePayload(runtime, {
          limit: limits.traceLimit,
          sessionActionLimit: limits.traceLimit,
          traceLimit: limits.traceLimit,
          activeChunkLimit: limits.candidateLimit,
          archivedLimit: limits.traceLimit,
          scope: {
            level: 'project',
            projectId: runtime.projectId
          }
        }));
        return;
      }

      if (pathname === '/api/pack') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        const traceId = requestUrl.searchParams.get('traceId');
        if (traceId === null || traceId.trim().length === 0) {
          sendJson(response, 400, { error: 'traceId is required for /api/pack.' });
          return;
        }

        const result = await runtime.inspect({ view: 'pack', traceId });
        sendJson(response, 200, result.data);
        return;
      }

      if (pathname === '/api/candidates') {
        if (method !== 'GET') {
          sendText(response, 405, 'Method Not Allowed');
          return;
        }
        const traceId = requestUrl.searchParams.get('traceId');
        if (traceId === null || traceId.trim().length === 0) {
          sendJson(response, 400, { error: 'traceId is required for /api/candidates.' });
          return;
        }

        const result = await runtime.inspect({
          view: 'candidates',
          traceId,
          limit: limits.candidateLimit
        });
        sendJson(response, 200, result.data);
        return;
      }

      if (method !== 'GET') {
        sendText(response, 405, 'Method Not Allowed');
        return;
      }

      const assetName = pathname === '/'
        ? 'index-v2.html'
        : pathname === '/legacy' || pathname === '/legacy/'
          ? 'index.html'
          : pathname.replace(/^\//, '');
      const assetPath = join(publicDirectory, assetName);
      if (!existsSync(assetPath)) {
        sendText(response, 404, 'Not Found');
        return;
      }

      const cached = assetCache.get(assetPath) ?? readStaticAsset(assetPath);
      assetCache.set(assetPath, cached);
      response.writeHead(200, {
        'content-type': contentTypeFor(assetPath),
        'cache-control': 'no-store'
      });
      response.end(cached);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected dashboard error.';
      sendJson(response, 500, {
        error: message
      });
    }
  });

  let closePromise: Promise<void> | null = null;

  return {
    server,
    runtime,
    url: '',
    close: async () => {
      if (closePromise !== null) {
        return closePromise;
      }

      closePromise = new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (ownedRuntime) {
            runtime.close();
          }

          if (error) {
            rejectClose(error);
            return;
          }

          resolveClose();
        });
      });

      return closePromise;
    }
  };
}

export async function startDashboardServer(options: DashboardServerOptions = {}): Promise<StartedDashboardServer> {
  const host = options.host ?? DEFAULT_DASHBOARD_HOST;
  const port = options.port ?? DEFAULT_DASHBOARD_PORT;
  const started = createDashboardServer(options);

  await new Promise<void>((resolveStart, rejectStart) => {
    started.server.once('error', rejectStart);
    started.server.listen(port, host, () => {
      started.server.off('error', rejectStart);
      resolveStart();
    });
  });

  const address = started.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Dashboard server did not expose a TCP address.');
  }

  return {
    ...started,
    url: `http://${address.address === '::' ? host : address.address}:${address.port}`
  };
}

export async function startDashboardServerFromEnv(): Promise<StartedDashboardServer> {
  const dbPath = resolveDbPath(process.env.MEMORY_DB_PATH);
  mkdirSync(dirname(dbPath), { recursive: true });

  return startDashboardServer({
    dbPath,
    configOverrides: parseConfigOverrides(process.env.MEMORY_CONFIG_OVERRIDES),
    host: process.env.MEMORY_DASHBOARD_HOST ?? DEFAULT_DASHBOARD_HOST,
    port: parsePort(process.env.MEMORY_DASHBOARD_PORT)
  });
}

/* c8 ignore start */
if (import.meta.url === `file://${process.argv[1]}`) {
  startDashboardServerFromEnv()
    .then(async (started) => {
      console.log(`Dashboard running at ${started.url}`);

      let closing = false;
      const closeGracefully = async (): Promise<void> => {
        if (closing) {
          return;
        }
        closing = true;
        await started.close();
      };

      process.on('SIGINT', () => {
        void closeGracefully();
      });
      process.on('SIGTERM', () => {
        void closeGracefully();
      });
    })
    .catch((error) => {
      console.error('Failed to start dashboard:', error);
      process.exit(1);
    });
}
/* c8 ignore stop */
