import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { runBuildWithLock } from './helpers/build-lock.js';

const tempDirs: string[] = [];

async function waitForMessage(stream: NodeJS.ReadableStream, pattern: RegExp, timeoutMs: number): Promise<void> {
  await new Promise<void>((resolveWait, rejectWait) => {
    const timeout = setTimeout(() => {
      stream.off('data', onData);
      rejectWait(new Error(`Timed out waiting for output: ${pattern.source}`));
    }, timeoutMs);

    const onData = (chunk: unknown): void => {
      const text = String(chunk);
      if (!pattern.test(text)) {
        return;
      }

      clearTimeout(timeout);
      stream.off('data', onData);
      resolveWait();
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

describe('dashboard packaging', () => {
  it('copies dashboard assets into dist and starts from built output', async () => {
    const root = resolve(process.cwd());
    const build = await runBuildWithLock(root);
    expect(build.code).toBe(0);

    expect(existsSync(join(root, 'dist', 'src', 'dashboard', 'public', 'index.html'))).toBe(true);
    expect(existsSync(join(root, 'dist', 'src', 'dashboard', 'public', 'index-v2.html'))).toBe(true);
    expect(existsSync(join(root, 'dist', 'src', 'dashboard', 'public', 'app.js'))).toBe(true);
    expect(existsSync(join(root, 'dist', 'src', 'dashboard', 'public', 'app-shell.js'))).toBe(true);
    expect(existsSync(join(root, 'dist', 'src', 'dashboard', 'public', 'styles.css'))).toBe(true);
    expect(existsSync(join(root, 'dist', 'src', 'dashboard', 'public', 'styles-v2.css'))).toBe(true);

    const dataDir = mkdtempSync(join(tmpdir(), 'dashboard-smoke-'));
    tempDirs.push(dataDir);
    const dbPath = join(dataDir, 'memory.sqlite');

    const dashboardProcess = spawn('node', ['dist/src/dashboard/server.js'], {
      cwd: root,
      env: {
        ...process.env,
        MEMORY_DB_PATH: dbPath,
        MEMORY_LLM_PROVIDER: 'local',
        MEMORY_DASHBOARD_HOST: '127.0.0.1',
        MEMORY_DASHBOARD_PORT: '0'
      }
    });

    try {
      await waitForMessage(dashboardProcess.stdout, /Dashboard running at http:\/\/127\.0\.0\.1:\d+/, 15_000);
    } finally {
      dashboardProcess.kill('SIGINT');
      await once(dashboardProcess, 'close');
    }
  }, 120_000);
});
