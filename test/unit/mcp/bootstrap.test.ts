import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { parseConfigOverrides, resolveDbPath } from '../../../src/mcp/bootstrap.js';

async function withEnv<T>(
  values: Record<string, string | undefined>,
  task: () => Promise<T> | T
): Promise<T> {
  const previous: Record<string, string | undefined> = {};

  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    return await task();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe('mcp bootstrap helpers', () => {
  it('parses config overrides and accepts an empty payload', () => {
    expect(parseConfigOverrides(undefined)).toBeUndefined();
    expect(parseConfigOverrides('')).toBeUndefined();

    const parsed = parseConfigOverrides('{"retrieval":{"scorerWeights":{"semanticSimilarity":0.65}}}');
    expect(parsed?.retrieval?.scorerWeights?.semanticSimilarity).toBe(0.65);
  });

  it('rejects invalid override JSON and non-object payloads', () => {
    expect(() => parseConfigOverrides('{')).toThrow(/Invalid MEMORY_CONFIG_OVERRIDES JSON/);
    expect(() => parseConfigOverrides('[]')).toThrow(/must be a JSON object/);
    expect(() => parseConfigOverrides('null')).toThrow(/must be a JSON object/);
  });

  it('resolves database paths for cwd, plugin installs, and explicit file paths', async () => {
    await withEnv(
      {
        CLAUDE_PLUGIN_ROOT: undefined
      },
      () => {
        expect(resolveDbPath(undefined)).toBe(resolve(process.cwd(), 'data', 'memory.sqlite'));
      }
    );

    await withEnv(
      {
        CLAUDE_PLUGIN_ROOT: '/tmp/plugin-root'
      },
      () => {
        expect(resolveDbPath(undefined)).toBe(
          resolve(homedir(), '.claude', 'plugins', 'data', 'llm-token-memory-optimization', 'memory.sqlite')
        );
      }
    );

    expect(resolveDbPath(join('tmp', '..', 'custom.sqlite'))).toBe(resolve('tmp', '..', 'custom.sqlite'));
  });
});
