import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod/v4';

import type { MemoryChunk, TierZeroIndex } from '../core/types.js';
import { serializeRuntimeError } from './errors.js';
import { MCP_OUTPUT_POLICY, applyPayloadSizePolicy } from './policy.js';
import type { MemoryRuntime } from './runtime.js';

type ChunkSummary = {
  id: string;
  memoryType: string;
  tier: number;
  topic: string;
  cluster: string;
  compressionStatus: string;
  compressionRetries: number;
  accessCount: number;
  decayScore: number;
  contentPreview: string;
};

type TierZeroSummary = {
  id: string;
  topics: string[];
  tokenEstimate: number;
  updatedAt: string;
  contentPreview: string;
  content?: string;
} | null;

function toChunkSummary(chunk: MemoryChunk): ChunkSummary {
  const previewSource = chunk.compressedContent ?? chunk.content;
  return {
    id: chunk.id,
    memoryType: chunk.memoryType,
    tier: chunk.tier,
    topic: chunk.topic,
    cluster: chunk.cluster,
    compressionStatus: chunk.compressionStatus,
    compressionRetries: chunk.compressionRetries,
    accessCount: chunk.accessCount,
    decayScore: chunk.decayScore,
    contentPreview: previewSource.slice(0, MCP_OUTPUT_POLICY.maxContentPreviewChars)
  };
}

function toTierZeroSummary(tierZero: TierZeroIndex | null, includeFullContent: boolean): TierZeroSummary {
  if (tierZero === null) {
    return null;
  }

  const summary: Exclude<TierZeroSummary, null> = {
    id: tierZero.id,
    topics: tierZero.topics,
    tokenEstimate: tierZero.tokenEstimate,
    updatedAt: tierZero.updatedAt,
    contentPreview: tierZero.content.slice(0, MCP_OUTPUT_POLICY.maxTierZeroPreviewChars)
  };

  if (includeFullContent) {
    summary.content = tierZero.content;
  }

  return summary;
}

function limitArray<T>(items: readonly T[], limit: number): { items: T[]; total: number; truncated: boolean } {
  const boundedLimit = Math.max(1, Math.min(MCP_OUTPUT_POLICY.maxChunkResults, limit));
  const sliced = items.slice(0, boundedLimit);
  return {
    items: [...sliced],
    total: items.length,
    truncated: items.length > boundedLimit
  };
}

function success<T extends object>(payload: T): CallToolResult {
  const payloadRecord = payload as Record<string, unknown>;
  const bounded = applyPayloadSizePolicy(payloadRecord);
  return {
    content: [{ type: 'text', text: JSON.stringify(bounded, null, 2) }],
    structuredContent: bounded
  };
}

function failure(error: unknown): CallToolResult {
  const serialized = serializeRuntimeError(error, MCP_OUTPUT_POLICY.exposeDebugErrors);
  const payload = {
    error: serialized
  };

  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload
  };
}

async function runSafeToolCall<T extends object>(operation: () => Promise<T>): Promise<CallToolResult> {
  try {
    return success(await operation());
  } catch (error) {
    return failure(error);
  }
}

export function createMemoryMcpServer(runtime: MemoryRuntime): McpServer {
  const server = new McpServer({
    name: 'llm-token-memory-optimization',
    version: '1.0.0'
  });

  server.registerTool(
    'memory.ingest_profile',
    {
      description: 'Ingest profile memory using merge semantics.',
      inputSchema: {
        field: z.string().min(1).optional(),
        value: z.string().min(1).optional(),
        fields: z.record(z.string(), z.string()).optional()
      }
    },
    async (args) => {
      return runSafeToolCall(async () => {
        const chunk = await runtime.ingestProfile(args);
        return { chunk: toChunkSummary(chunk) };
      });
    }
  );

  server.registerTool(
    'memory.ingest_project',
    {
      description: 'Ingest project memory using append semantics.',
      inputSchema: {
        projectName: z.string().min(1),
        update: z.record(z.string(), z.unknown())
      }
    },
    async (args) => {
      return runSafeToolCall(async () => {
        const chunk = await runtime.ingestProject(args);
        return { chunk: toChunkSummary(chunk) };
      });
    }
  );

  server.registerTool(
    'memory.ingest_conversation',
    {
      description: 'Ingest or refresh summarized conversation memory.',
      inputSchema: {
        messages: z.array(
          z.object({
            role: z.string().min(1),
            content: z.string().min(1)
          })
        ).min(1),
        topic: z.string().min(1).optional()
      }
    },
    async (args) => {
      return runSafeToolCall(async () => {
        const chunk = await runtime.ingestConversation(args);
        return { chunk: toChunkSummary(chunk) };
      });
    }
  );

  server.registerTool(
    'memory.ingest_knowledge',
    {
      description: 'Ingest immutable knowledge-base content from markdown.',
      inputSchema: {
        content: z.string().min(1),
        source: z.string().min(1).optional(),
        maxChunkChars: z.number().int().positive().optional(),
        resultLimit: z.number().int().positive().max(MCP_OUTPUT_POLICY.maxChunkResults).optional()
      }
    },
    async ({ resultLimit, ...args }) => {
      return runSafeToolCall(async () => {
        const chunks = await runtime.ingestKnowledge(args);
        const limited = limitArray(chunks.map((chunk) => toChunkSummary(chunk)), resultLimit ?? 25);

        return {
          chunkCount: chunks.length,
          chunks: limited.items,
          chunksTruncated: limited.truncated
        };
      });
    }
  );

  server.registerTool(
    'memory.run_compression_once',
    {
      description: 'Run one or more compression worker passes.',
      inputSchema: {
        passes: z.number().int().min(1).max(25).optional()
      }
    },
    async ({ passes }) => {
      return runSafeToolCall(async () => runtime.runCompressionPasses(passes ?? 1));
    }
  );

  server.registerTool(
    'memory.rebalance',
    {
      description: 'Apply (or dry-run) tier rebalancing based on decay scoring and token budgets.',
      inputSchema: {
        dryRun: z.boolean().optional()
      }
    },
    async ({ dryRun }) => {
      return runSafeToolCall(async () => runtime.rebalance(dryRun ?? false));
    }
  );

  server.registerTool(
    'memory.retrieve',
    {
      description: 'Run the retrieval pipeline and return tiered memory context for a query.',
      inputSchema: {
        query: z.string().min(1),
        tierOneLimit: z.number().int().positive().max(MCP_OUTPUT_POLICY.maxChunkResults).optional(),
        tierTwoLimit: z.number().int().positive().max(MCP_OUTPUT_POLICY.maxChunkResults).optional(),
        includeTierZeroContent: z.boolean().optional()
      }
    },
    async ({ query, tierOneLimit, tierTwoLimit, includeTierZeroContent }) => {
      return runSafeToolCall(async () => {
        const result = await runtime.retrieve(query);
        const tierOne = limitArray(result.tierOne.map((chunk) => toChunkSummary(chunk)), tierOneLimit ?? 25);
        const tierTwo = limitArray(result.tierTwo.map((chunk) => toChunkSummary(chunk)), tierTwoLimit ?? 25);

        return {
          tierZero: toTierZeroSummary(result.tierZero, includeTierZeroContent ?? false),
          tierOne: tierOne.items,
          tierOneTotal: tierOne.total,
          tierOneTruncated: tierOne.truncated,
          tierTwo: tierTwo.items,
          tierTwoTotal: tierTwo.total,
          tierTwoTruncated: tierTwo.truncated,
          totalTokenEstimate: result.totalTokenEstimate,
          retrievalLatencyMs: result.retrievalLatencyMs
        };
      });
    }
  );

  server.registerTool('memory.stats', { description: 'Return runtime memory pipeline stats.' }, async () =>
    runSafeToolCall(async () => runtime.getStats())
  );

  return server;
}
