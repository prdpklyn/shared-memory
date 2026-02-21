import YAML from 'yaml';

import { abbreviateKey } from './key-dictionary.js';

export const YAML_SERIALIZATION_CONFIG = Object.freeze({
  indent: 2,
  lineWidth: 120,
  minContentWidth: 80
});

export const YAML_DEFAULT_CONFIG = Object.freeze({
  indent: YAML_SERIALIZATION_CONFIG.indent,
  lineWidth: YAML_SERIALIZATION_CONFIG.lineWidth
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function abbreviateUnknown(value: unknown): unknown {
  if (Array.isArray(value)) {
    // Values are preserved exactly; we recurse only to abbreviate keys inside nested objects.
    return value.map((entry) => abbreviateUnknown(entry));
  }

  if (isPlainRecord(value)) {
    return abbreviateKeys(value);
  }

  return value;
}

export function abbreviateKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    result[abbreviateKey(key)] = abbreviateUnknown(value);
  }

  return result;
}

export function serializeYAML(data: unknown): string {
  return YAML.stringify(data, YAML_SERIALIZATION_CONFIG);
}

export function formatForStorage(data: Record<string, unknown>): string {
  return serializeYAML(abbreviateKeys(data));
}
