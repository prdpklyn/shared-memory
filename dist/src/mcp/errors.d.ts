export type RuntimeErrorCode = 'INVALID_INPUT' | 'CONFIG_ERROR' | 'NOT_FOUND' | 'STORAGE_ERROR' | 'PROVIDER_ERROR' | 'INTERNAL_ERROR';
export declare class RuntimeError extends Error {
    readonly code: RuntimeErrorCode;
    readonly safeMessage: string;
    readonly details?: Record<string, unknown>;
    constructor(code: RuntimeErrorCode, safeMessage: string, options?: {
        cause?: unknown;
        details?: Record<string, unknown>;
    });
}
export type SerializedRuntimeError = {
    code: RuntimeErrorCode;
    message: string;
    details?: Record<string, unknown>;
};
export declare function toRuntimeError(error: unknown, fallbackCode?: RuntimeErrorCode): RuntimeError;
export declare function serializeRuntimeError(error: unknown, debug?: boolean): SerializedRuntimeError;
