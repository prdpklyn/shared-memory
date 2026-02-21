import type { MemoryType } from '../core/types.js';

export class IngesterValidationError extends Error {
  public readonly field?: string;

  public constructor(message: string, field?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'IngesterValidationError';
    this.field = field;
  }
}

export class DuplicateChunkError extends Error {
  public readonly memoryType: MemoryType;
  public readonly topic: string;

  public constructor(topic: string, memoryType: MemoryType, options?: ErrorOptions) {
    super(`Duplicate ${memoryType} chunk topic: "${topic}"`, options);
    this.name = 'DuplicateChunkError';
    this.memoryType = memoryType;
    this.topic = topic;
  }
}
