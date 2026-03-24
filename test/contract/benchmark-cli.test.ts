import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { runBuildWithLock, runCommand } from './helpers/build-lock.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs) {
    rmSync(directory, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

describe('benchmark CLI packaging', () => {
  it('runs from built output and writes a JSON report', async () => {
    const root = resolve(process.cwd());
    const build = await runBuildWithLock(root);
    expect(build.code).toBe(0);

    expect(existsSync(join(root, 'dist', 'src', 'benchmark', 'main.js'))).toBe(true);

    const outputRoot = mkdtempSync(join(tmpdir(), 'benchmark-cli-'));
    tempDirs.push(outputRoot);
    const outputPath = join(outputRoot, 'report.json');

    const result = await runCommand(
      'node',
      [
        'dist/src/benchmark/main.js',
        '--format', 'json',
        '--case', 'cross-file-debug-01',
        '--output', outputPath
      ],
      root
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('"suiteId": "community-core-v1"');
    expect(existsSync(outputPath)).toBe(true);

    const persisted = JSON.parse(readFileSync(outputPath, 'utf8')) as { cases?: Array<{ caseId?: string }> };
    expect(persisted.cases?.[0]?.caseId).toBe('cross-file-debug-01');
  }, 120_000);
});
