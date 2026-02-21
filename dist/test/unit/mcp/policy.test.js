import { describe, expect, it } from 'vitest';
import { MCP_OUTPUT_POLICY, applyPayloadSizePolicy } from '../../../src/mcp/policy.js';
describe('mcp/policy', () => {
    it('keeps payload unchanged when under size limit', () => {
        const payload = { ok: true, message: 'small payload' };
        expect(applyPayloadSizePolicy(payload)).toEqual(payload);
    });
    it('truncates payload when over size limit', () => {
        const oversized = {
            text: 'x'.repeat(MCP_OUTPUT_POLICY.maxJsonChars + 250)
        };
        const bounded = applyPayloadSizePolicy(oversized);
        expect(bounded.truncated).toBe(true);
        expect(bounded.reason).toBe('payload_size_limit');
        expect(typeof bounded.preview).toBe('string');
    });
});
//# sourceMappingURL=policy.test.js.map