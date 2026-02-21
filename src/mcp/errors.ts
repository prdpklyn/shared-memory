import {
  APIError,
  CompressionError,
  RateLimitError,
  TimeoutError
} from '../compression/llm-client.js';

export type RuntimeErrorCode =
  | 'INVALID_INPUT'
  | 'CONFIG_ERROR'
  | 'NOT_FOUND'
  | 'STORAGE_ERROR'
  | 'PROVIDER_ERROR'
  | 'INTERNAL_ERROR';

export class RuntimeError extends Error {
  public readonly code: RuntimeErrorCode;
  public readonly safeMessage: string;
  public readonly details?: Record<string, unknown>;

  public constructor(
    code: RuntimeErrorCode,
    safeMessage: string,
    options?: {
      cause?: unknown;
      details?: Record<string, unknown>;
    }
  ) {
    const baseMessage =
      options?.cause instanceof Error && options.cause.message
        ? `${safeMessage}: ${options.cause.message}`
        : safeMessage;

    super(baseMessage, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'RuntimeError';
    this.code = code;
    this.safeMessage = safeMessage;
    this.details = options?.details;
  }
}

function isRuntimeError(value: unknown): value is RuntimeError {
  return value instanceof RuntimeError;
}

export type SerializedRuntimeError = {
  code: RuntimeErrorCode;
  message: string;
  details?: Record<string, unknown>;
};

export function toRuntimeError(error: unknown, fallbackCode: RuntimeErrorCode = 'INTERNAL_ERROR'): RuntimeError {
  if (isRuntimeError(error)) {
    return error;
  }

  if (
    error instanceof APIError
    || error instanceof CompressionError
    || error instanceof RateLimitError
    || error instanceof TimeoutError
  ) {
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

export function serializeRuntimeError(error: unknown, debug = false): SerializedRuntimeError {
  const runtimeError = toRuntimeError(error);
  const serialized: SerializedRuntimeError = {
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
