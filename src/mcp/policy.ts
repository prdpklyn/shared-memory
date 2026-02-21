const DEFAULT_MAX_JSON_CHARS = 40_000;
const DEFAULT_MAX_CHUNK_RESULTS = 50;
const DEFAULT_MAX_TIER_ZERO_PREVIEW_CHARS = 500;
const DEFAULT_MAX_CONTENT_PREVIEW_CHARS = 220;

type IntegerPolicy = {
  defaultValue: number;
  envVar: string;
  min: number;
  max: number;
};

function readIntegerPolicy({ defaultValue, envVar, min, max }: IntegerPolicy): number {
  const raw = process.env[envVar];
  if (!raw) {
    return defaultValue;
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return defaultValue;
  }

  return Math.max(min, Math.min(max, parsed));
}

export const MCP_OUTPUT_POLICY = Object.freeze({
  maxJsonChars: readIntegerPolicy({
    defaultValue: DEFAULT_MAX_JSON_CHARS,
    envVar: 'MEMORY_MCP_MAX_JSON_CHARS',
    min: 1_000,
    max: 2_000_000
  }),
  maxChunkResults: readIntegerPolicy({
    defaultValue: DEFAULT_MAX_CHUNK_RESULTS,
    envVar: 'MEMORY_MCP_MAX_CHUNK_RESULTS',
    min: 1,
    max: 1_000
  }),
  maxTierZeroPreviewChars: readIntegerPolicy({
    defaultValue: DEFAULT_MAX_TIER_ZERO_PREVIEW_CHARS,
    envVar: 'MEMORY_MCP_MAX_TIER_ZERO_PREVIEW_CHARS',
    min: 100,
    max: 20_000
  }),
  maxContentPreviewChars: readIntegerPolicy({
    defaultValue: DEFAULT_MAX_CONTENT_PREVIEW_CHARS,
    envVar: 'MEMORY_MCP_MAX_CONTENT_PREVIEW_CHARS',
    min: 80,
    max: 5_000
  }),
  exposeDebugErrors: process.env.MEMORY_MCP_DEBUG_ERRORS === 'true'
});

export function applyPayloadSizePolicy(payload: Record<string, unknown>): Record<string, unknown> {
  const json = JSON.stringify(payload);
  if (json.length <= MCP_OUTPUT_POLICY.maxJsonChars) {
    return payload;
  }

  return {
    truncated: true,
    reason: 'payload_size_limit',
    maxJsonChars: MCP_OUTPUT_POLICY.maxJsonChars,
    originalJsonChars: json.length,
    message: 'Response payload exceeded configured size. Narrow your query or request fewer items.',
    preview: json.slice(0, MCP_OUTPUT_POLICY.maxJsonChars)
  };
}
