# MCP Integration

This repository now exposes a plugin-ready MCP server for centralized memory and token management.

## Runtime Entry

- Built server entry: `/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js`
- Run built server: `npm run mcp`
- Dev run (build + run): `npm run mcp:dev`

## Plugin Files

- Plugin manifest: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.claude-plugin/plugin.json`
- MCP plugin config: `/Users/thepradeeps/Documents/llm-token-memory-optimization/.mcp.json`

## Exposed Tools

- `memory.ingest_profile`
- `memory.ingest_project`
- `memory.ingest_conversation`
- `memory.ingest_knowledge`
- `memory.run_compression_once`
- `memory.rebalance`
- `memory.retrieve`
- `memory.stats`

## Environment Variables

- `MEMORY_DB_PATH` (optional): shared SQLite path for centralized memory across tools.
- `MEMORY_LLM_PROVIDER` (optional): `local`, `ollama`, or `anthropic`.
- `ANTHROPIC_API_KEY` (required for `anthropic`).
- `OLLAMA_BASE_URL` (optional): Ollama host (default `http://127.0.0.1:11434`).
- `OLLAMA_MODEL` (optional): generation model (for example `gpt-oss:20`).
- `OLLAMA_EMBEDDING_MODEL` (optional): embeddings model (default `nomic-embed-text`).
- `MEMORY_CONFIG_OVERRIDES` (optional): JSON object matching `/Users/thepradeeps/Documents/llm-token-memory-optimization/src/core/config.ts`.
- `MEMORY_MCP_MAX_JSON_CHARS` (optional): output size guard.
- `MEMORY_MCP_MAX_CHUNK_RESULTS` (optional): max chunk count returned per tier.
- `MEMORY_MCP_MAX_TIER_ZERO_PREVIEW_CHARS` (optional): Tier-0 preview bound.
- `MEMORY_MCP_MAX_CONTENT_PREVIEW_CHARS` (optional): chunk preview bound.
- `MEMORY_MCP_DEBUG_ERRORS` (optional): `true` to include debug error details.

## Centralized Multi-LLM Setup

For Codex, Claude Code, OpenCode, and similar MCP clients, point all of them to the same `MEMORY_DB_PATH` so memory/tokens are shared.

Example shared path:

- `/Users/thepradeeps/.llm-central-memory/memory.sqlite`

Then configure each client’s MCP server entry to use:

- command: `node`
- args: `["/Users/thepradeeps/Documents/llm-token-memory-optimization/dist/src/mcp/main.js"]`
- env: `{"MEMORY_DB_PATH":"/Users/thepradeeps/.llm-central-memory/memory.sqlite","MEMORY_LLM_PROVIDER":"ollama","OLLAMA_MODEL":"gpt-oss:20"}`

For full architecture, operations, and scaling notes see:

- `/Users/thepradeeps/Documents/llm-token-memory-optimization/docs/centralized-memory-token-management.md`
