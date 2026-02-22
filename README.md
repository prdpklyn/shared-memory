# LLM Token Memory Optimization

Centralized memory and token management for multi-LLM workflows, exposed through an MCP server and Claude Code plugin packaging.

## What this gives you

- Shared memory store across tools (Codex, Claude Code, OpenCode, other MCP clients).
- Token-budgeted retrieval (Tier-0, Tier-1, Tier-2).
- Ingestion adapters for profile, project, conversation, and knowledge-base content.
- Compression + rebalancing workflows to keep memory useful and cost-aware.
- Safe MCP boundary policies (typed errors, payload caps, preview truncation).

## Project layout

- Core contracts/config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/core`
- Storage/index/cache: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/storage`
- Compression engine: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/compression`
- Ingestion adapters: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/ingesters`
- Retrieval pipeline: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/retrieval`
- Rebalancer: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/rebalancer`
- MCP runtime/server: `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/mcp`
- Plugin manifests: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`, `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

## Requirements

- Node.js 20+
- npm

## Setup

```bash
cd /Users/thepradeeps/Documents/llm-token-memory-optimization
npm install
npm run typecheck
npm test
npm run build
```

## Run the MCP server

```bash
npm run mcp
```

Dev mode (build then run):

```bash
npm run mcp:dev
```

## Configure shared central memory (recommended)

Use one SQLite path for all MCP clients:

```bash
export MEMORY_DB_PATH=/Users/thepradeeps/.llm-central-memory/memory.sqlite
export MEMORY_LLM_PROVIDER=ollama
export OLLAMA_BASE_URL=http://127.0.0.1:11434
export OLLAMA_MODEL=gpt-oss:20b
# Optional embedding model override:
# export OLLAMA_EMBEDDING_MODEL=nomic-embed-text
```

Make sure the embedding model is installed in Ollama:

```bash
ollama pull nomic-embed-text
```

The runtime normalizes Ollama embedding vectors to the configured index dimension
(`vectorIndex.dimensions`, default `1536`) so mixed model dimensions do not break indexing.

All clients pointed at the same `MEMORY_DB_PATH` share memory and token decisions.

## Claude Code plugin usage

This repo includes Claude plugin manifests:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`
- `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

The plugin config runs:

- command: `node`
- args: `${CLAUDE_PLUGIN_ROOT}/dist/src/mcp/main.js`

Build before using the plugin runtime:

```bash
npm run build
```

## Use from any MCP client

Point the client’s MCP server entry to:

- command: `node`
- args: `[/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js]`
- env: `MEMORY_DB_PATH`, `MEMORY_LLM_PROVIDER`

## Codex Desktop (UI) setup

Use these exact values in the MCP server form:

- Command to launch: `node`
- Arguments: `dist/src/mcp/main.js`
- Working directory: `/Users/thepradeeps/Documents/llm-token-memory-optimization`
- Environment variables:
  - `MEMORY_DB_PATH=/Users/thepradeeps/.llm-central-memory/memory.sqlite`
  - `MEMORY_LLM_PROVIDER=ollama`
  - `OLLAMA_BASE_URL=http://127.0.0.1:11434`
  - `OLLAMA_MODEL=gpt-oss:20b`

Important:
- Do not use only `main.js` as the argument.
- Do not use `/dist/src/mcp/main.js` (leading slash) unless it is a valid absolute path.
- If you set working directory to `/Users/thepradeeps/Documents/llm-token-memory-optimization`, then `dist/src/mcp/main.js` is the correct relative argument.

## Generic MCP config template (other apps)

For any stdio MCP client, use this shape:

```json
{
  "mcpServers": {
    "central-memory": {
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

## App-specific setup snippets

### Claude Code (CLI)

```bash
claude mcp add --transport stdio --scope user \
  --env MEMORY_DB_PATH=/Users/thepradeeps/.llm-central-memory/memory.sqlite \
  --env MEMORY_LLM_PROVIDER=ollama \
  --env OLLAMA_BASE_URL=http://127.0.0.1:11434 \
  --env OLLAMA_MODEL=gpt-oss:20b \
  central-memory -- node /Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "central-memory": {
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

### OpenCode (`~/.config/opencode/opencode.json`)

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "central-memory": {
      "type": "local",
      "command": [
        "node",
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "enabled": true,
      "environment": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json` or `~/.codeium/mcp_config.json`)

```json
{
  "mcpServers": {
    "central-memory": {
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

### VS Code MCP (`.vscode/mcp.json`)

```json
{
  "servers": {
    "central-memory": {
      "type": "stdio",
      "command": "node",
      "args": [
        "/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"
      ],
      "env": {
        "MEMORY_DB_PATH": "/Users/thepradeeps/.llm-central-memory/memory.sqlite",
        "MEMORY_LLM_PROVIDER": "ollama",
        "OLLAMA_BASE_URL": "http://127.0.0.1:11434",
        "OLLAMA_MODEL": "gpt-oss:20b"
      }
    }
  }
}
```

After changing MCP config in any app:

1. Restart the app (or reload window/session).
2. Re-check MCP status/health.
3. Verify `central-memory` exposes tools:
   `memory.ingest_profile`, `memory.ingest_project`, `memory.ingest_conversation`, `memory.ingest_knowledge`, `memory.run_compression_once`, `memory.rebalance`, `memory.retrieve`, `memory.stats`.

## Exposed MCP tools

- `memory.ingest_profile`
- `memory.ingest_project`
- `memory.ingest_conversation`
- `memory.ingest_knowledge`
- `memory.run_compression_once`
- `memory.rebalance`
- `memory.retrieve`
- `memory.stats`

## Environment variables

- `MEMORY_DB_PATH`: SQLite DB path.
- `MEMORY_LLM_PROVIDER`: `local`, `ollama`, or `anthropic`.
- `ANTHROPIC_API_KEY`: required for `anthropic`.
- `OLLAMA_BASE_URL`: Ollama server URL (default `http://127.0.0.1:11434`).
- `OLLAMA_MODEL`: Ollama generation model (for example `gpt-oss:20b`).
- `OLLAMA_EMBEDDING_MODEL`: Ollama embeddings model (default `nomic-embed-text`).
- `MEMORY_CONFIG_OVERRIDES`: JSON config override.
- `MEMORY_MCP_MAX_JSON_CHARS`: response payload cap.
- `MEMORY_MCP_MAX_CHUNK_RESULTS`: max chunk results per tier.
- `MEMORY_MCP_MAX_TIER_ZERO_PREVIEW_CHARS`: Tier-0 preview cap.
- `MEMORY_MCP_MAX_CONTENT_PREVIEW_CHARS`: chunk preview cap.
- `MEMORY_MCP_DEBUG_ERRORS`: `true` to include debug details.

## Typical operational flow

1. Ingest: `memory.ingest_*`
2. Compress: `memory.run_compression_once`
3. Rebalance: `memory.rebalance` (use dry-run first)
4. Retrieve: `memory.retrieve`
5. Inspect: `memory.stats`

## Testing

```bash
npm test
npm run test:unit
npm run test:contract
npm run test:acceptance
```

## Documentation

- MCP runtime and plugin setup: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/mcp-integration.md`
- Centralized architecture and operations: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/centralized-memory-token-management.md`
- Architecture decision log: `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/architecture-log.md`
