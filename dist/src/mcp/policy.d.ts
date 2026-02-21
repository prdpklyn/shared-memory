export declare const MCP_OUTPUT_POLICY: Readonly<{
    maxJsonChars: number;
    maxChunkResults: number;
    maxTierZeroPreviewChars: number;
    maxContentPreviewChars: number;
    exposeDebugErrors: boolean;
}>;
export declare function applyPayloadSizePolicy(payload: Record<string, unknown>): Record<string, unknown>;
