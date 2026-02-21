import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';

type ProcessResult = {
  code: number | null;
  stdout: string;
  stderr: string;
};

const tempDirs: string[] = [];

function runCommand(command: string, args: string[], cwd: string): Promise<ProcessResult> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(command, args, { cwd, env: process.env });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });

    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    child.on('error', reject);
    child.on('close', (code) => {
      resolveResult({ code, stdout, stderr });
    });
  });
}

async function waitForMessage(stream: NodeJS.ReadableStream, pattern: RegExp, timeoutMs: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      stream.off('data', onData);
      reject(new Error(`Timed out waiting for output: ${pattern.source}`));
    }, timeoutMs);

    const onData = (chunk: unknown): void => {
      const text = String(chunk);
      if (!pattern.test(text)) {
        return;
      }

      clearTimeout(timeout);
      stream.off('data', onData);
      resolve();
    };

    stream.on('data', onData);
  });
}

afterEach(() => {
  for (const directory of tempDirs) {
    rmSync(directory, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

describe('Claude plugin packaging', () => {
  it('includes plugin manifest and MCP config with plugin-root-aware command path', () => {
    const root = resolve(process.cwd());
    const pluginManifest = JSON.parse(
      readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8')
    ) as Record<string, unknown>;
    const mcpConfig = JSON.parse(readFileSync(join(root, '.mcp.json'), 'utf8')) as Record<string, unknown>;

    expect(pluginManifest.name).toBe('llm-token-memory-optimization');
    expect(pluginManifest.version).toBeTypeOf('string');
    expect(pluginManifest.mcpServers).toBe('./.mcp.json');

    expect(mcpConfig.mcpServers).toBeTypeOf('object');
    const centralMemory = (mcpConfig.mcpServers as Record<string, unknown>)['central-memory'] as
      | Record<string, unknown>
      | undefined;

    expect(centralMemory).toBeDefined();
    expect(centralMemory?.command).toBe('node');
    expect(JSON.stringify(centralMemory?.args ?? [])).toContain('${CLAUDE_PLUGIN_ROOT}');
  });

  it('starts successfully from built output with plugin-style environment', async () => {
    const root = resolve(process.cwd());
    const build = await runCommand('npm', ['run', 'build'], root);
    expect(build.code).toBe(0);

    const dataDir = mkdtempSync(join(tmpdir(), 'plugin-smoke-'));
    tempDirs.push(dataDir);
    const dbPath = join(dataDir, 'memory.sqlite');

    const serverProcess = spawn('node', ['dist/src/mcp/main.js'], {
      cwd: root,
      env: {
        ...process.env,
        MEMORY_LLM_PROVIDER: 'local',
        MEMORY_DB_PATH: dbPath,
        CLAUDE_PLUGIN_ROOT: root
      }
    });

    try {
      await waitForMessage(serverProcess.stderr, /MCP server running/, 15_000);
    } finally {
      serverProcess.kill('SIGINT');
      await once(serverProcess, 'close');
    }
  }, 120_000);
});
