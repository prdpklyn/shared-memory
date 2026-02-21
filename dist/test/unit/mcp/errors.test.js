import { describe, expect, it } from 'vitest';
import { APIError } from '../../../src/compression/llm-client.js';
import { RuntimeError, serializeRuntimeError, toRuntimeError } from '../../../src/mcp/errors.js';
describe('mcp/errors', () => {
    it('serializes runtime error without debug details by default', () => {
        const error = new RuntimeError('INVALID_INPUT', 'bad input', {
            details: { field: 'name' }
        });
        const serialized = serializeRuntimeError(error);
        expect(serialized).toEqual({
            code: 'INVALID_INPUT',
            message: 'bad input'
        });
    });
    it('includes details when debug mode is enabled', () => {
        const error = new RuntimeError('CONFIG_ERROR', 'invalid config', {
            details: { key: 'MEMORY_CONFIG_OVERRIDES' }
        });
        const serialized = serializeRuntimeError(error, true);
        expect(serialized.code).toBe('CONFIG_ERROR');
        expect(serialized.details?.key).toBe('MEMORY_CONFIG_OVERRIDES');
    });
    it('maps provider errors to PROVIDER_ERROR code', () => {
        const providerError = new APIError('provider unavailable', 503);
        const mapped = toRuntimeError(providerError);
        expect(mapped.code).toBe('PROVIDER_ERROR');
    });
    it('maps unknown values to INTERNAL_ERROR', () => {
        const mapped = toRuntimeError({ unexpected: true });
        expect(mapped.code).toBe('INTERNAL_ERROR');
    });
});
//# sourceMappingURL=errors.test.js.map