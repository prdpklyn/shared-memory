import { parse as parseYaml } from 'yaml';

import {
  normalizeMemoryScope,
  type MemoryChunk,
  type MemoryScope
} from '../core/types.js';
import { IngesterValidationError } from './errors.js';

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneUnknown(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => cloneUnknown(item));
  }

  if (isPlainRecord(value)) {
    const clone: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      clone[key] = cloneUnknown(nested);
    }
    return clone;
  }

  return value;
}

export function deepMergeRecords(
  base: Record<string, unknown>,
  overrides: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(base)) {
    merged[key] = cloneUnknown(value);
  }

  for (const [key, overrideValue] of Object.entries(overrides)) {
    const currentValue = merged[key];
    if (isPlainRecord(currentValue) && isPlainRecord(overrideValue)) {
      merged[key] = deepMergeRecords(currentValue, overrideValue);
      continue;
    }

    merged[key] = cloneUnknown(overrideValue);
  }

  return merged;
}

export function parseYamlRecord(content: string, field = 'content'): Record<string, unknown> {
  let parsed: unknown;

  try {
    parsed = parseYaml(content);
  } catch (error: unknown) {
    throw new IngesterValidationError(
      `Invalid YAML in existing ${field}.`,
      field,
      { cause: error }
    );
  }

  if (!isPlainRecord(parsed)) {
    throw new IngesterValidationError(`Expected ${field} YAML to deserialize into an object.`, field);
  }

  return parsed;
}

export function mergeChunkContentRecords(chunks: readonly MemoryChunk[]): Record<string, unknown> {
  let merged: Record<string, unknown> = {};

  for (const chunk of chunks) {
    const parsed = parseYamlRecord(chunk.content, `chunk ${chunk.id}`);
    merged = deepMergeRecords(merged, parsed);
  }

  return merged;
}

export function assertNonEmptyString(value: string, field: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) {
    throw new IngesterValidationError(`${field} must be a non-empty string.`, field);
  }
  return normalized;
}

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function assertNonEmptyRecord(
  value: Record<string, unknown>,
  field: string
): Record<string, unknown> {
  if (Object.keys(value).length === 0) {
    throw new IngesterValidationError(`${field} must include at least one field.`, field);
  }

  return value;
}

export function normalizeIngesterScope(scope: MemoryScope | undefined): MemoryScope {
  try {
    return normalizeMemoryScope(scope);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Invalid scope.';
    throw new IngesterValidationError(message, 'scope', error instanceof Error ? { cause: error } : undefined);
  }
}
