import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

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

afterEach(() => {
  for (const directory of tempDirs) {
    rmSync(directory, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

describe('benchmark CLI packaging', () => {
  it('runs from built output and writes a JSON report', async () => {
    const root = resolve(process.cwd());
    const build = await runCommand('npm', ['run', 'build'], root);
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
