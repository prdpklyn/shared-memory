import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import type { ConfigOverrides } from '../core/config.js';
import { RuntimeError } from './errors.js';
import { createMemoryMcpServer } from './server.js';
import { MemoryRuntime } from './runtime.js';

function parseConfigOverrides(raw: string | undefined): ConfigOverrides | undefined {
  if (!raw) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new RuntimeError('CONFIG_ERROR', 'Invalid MEMORY_CONFIG_OVERRIDES JSON', { cause: error });
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RuntimeError('CONFIG_ERROR', 'MEMORY_CONFIG_OVERRIDES must be a JSON object.');
  }

  return parsed as ConfigOverrides;
}

function resolveDbPath(rawPath: string | undefined): string {
  if (!rawPath || rawPath.trim().length === 0) {
    const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT;
    if (pluginRoot && pluginRoot.trim().length > 0) {
      return resolve(homedir(), '.claude', 'plugins', 'data', 'llm-token-memory-optimization', 'memory.sqlite');
    }

    return resolve(process.cwd(), 'data', 'memory.sqlite');
  }

  return resolve(rawPath);
}

export async function startMemoryMcpServer(): Promise<void> {
  const dbPath = resolveDbPath(process.env.MEMORY_DB_PATH);
  mkdirSync(dirname(dbPath), { recursive: true });

  const runtime = new MemoryRuntime({
    dbPath,
    configOverrides: parseConfigOverrides(process.env.MEMORY_CONFIG_OVERRIDES)
  });

  const server = createMemoryMcpServer(runtime);
  const transport = new StdioServerTransport();

  let closing = false;
  const closeGracefully = async (): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;

    try {
      await server.close();
    } finally {
      runtime.close();
    }
  };

  process.on('SIGINT', () => {
    void closeGracefully();
  });
  process.on('SIGTERM', () => {
    void closeGracefully();
  });

  await server.connect(transport);
  // This must go to stderr to avoid corrupting MCP stdio JSON-RPC frames.
  console.error(`MCP server running (db=${dbPath}, llmProvider=${runtime.llmProvider}).`);
}

/* c8 ignore start */
if (import.meta.url === `file://${process.argv[1]}`) {
  startMemoryMcpServer().catch((error) => {
    console.error('Failed to start MCP server:', error);
    process.exit(1);
  });
}
/* c8 ignore stop */
