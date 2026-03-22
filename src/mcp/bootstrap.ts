import { homedir } from 'node:os';
import { resolve } from 'node:path';

import type { ConfigOverrides } from '../core/config.js';
import { RuntimeError } from './errors.js';

export function parseConfigOverrides(raw: string | undefined): ConfigOverrides | undefined {
  if (!raw) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new RuntimeError('CONFIG_ERROR', 'Invalid MEMORY_CONFIG_OVERRIDES JSON', { cause: error });
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RuntimeError('CONFIG_ERROR', 'MEMORY_CONFIG_OVERRIDES must be a JSON object.');
  }

  return parsed as ConfigOverrides;
}

export function resolveDbPath(rawPath: string | undefined): string {
  if (!rawPath || rawPath.trim().length === 0) {
    const pluginRoot = process.env.CLAUDE_PLUGIN_ROOT;
    if (pluginRoot && pluginRoot.trim().length > 0) {
      return resolve(homedir(), '.claude', 'plugins', 'data', 'llm-token-memory-optimization', 'memory.sqlite');
    }

    return resolve(process.cwd(), 'data', 'memory.sqlite');
  }

  return resolve(rawPath);
}
