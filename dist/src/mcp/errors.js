import { APIError, CompressionError, RateLimitError, TimeoutError } from '../compression/llm-client.js';
export class RuntimeError extends Error {
    code;
    safeMessage;
    details;
    constructor(code, safeMessage, options) {
        const baseMessage = options?.cause instanceof Error && options.cause.message
            ? `${safeMessage}: ${options.cause.message}`
            : safeMessage;
        super(baseMessage, options?.cause !== undefined ? { cause: options.cause } : undefined);
        this.name = 'RuntimeError';
        this.code = code;
        this.safeMessage = safeMessage;
        this.details = options?.details;
    }
}
function isRuntimeError(value) {
    return value instanceof RuntimeError;
}
export function toRuntimeError(error, fallbackCode = 'INTERNAL_ERROR') {
    if (isRuntimeError(error)) {
        return error;
    }
    if (error instanceof APIError
        || error instanceof CompressionError
        || error instanceof RateLimitError
        || error instanceof TimeoutError) {
        return new RuntimeError('PROVIDER_ERROR', error.message, { cause: error });
    }
    if (error instanceof Error) {
        return new RuntimeError(fallbackCode, error.message, { cause: error });
    }
    return new RuntimeError(fallbackCode, 'Unexpected runtime error', {
        details: {
            originalType: typeof error
        }
    });
}
export function serializeRuntimeError(error, debug = false) {
    const runtimeError = toRuntimeError(error);
    const serialized = {
        code: runtimeError.code,
        message: runtimeError.safeMessage
    };
    if (debug) {
        serialized.details = {
            message: runtimeError.message,
            ...(runtimeError.details ?? {})
        };
    }
    return serialized;
}
//# sourceMappingURL=errors.js.map