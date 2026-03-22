import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { parseConfigOverrides, resolveDbPath } from './bootstrap.js';
import { createMemoryMcpServer } from './server.js';
import { MemoryRuntime } from './runtime.js';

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
