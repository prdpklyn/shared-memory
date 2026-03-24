import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

export type ProcessResult = {
  code: number | null;
  stdout: string;
  stderr: string;
};

const BUILD_LOCK_DIRECTORY = join(tmpdir(), 'llm-token-memory-optimization-build-lock');
const BUILD_LOCK_TIMEOUT_MS = 30_000;
const BUILD_LOCK_RETRY_MS = 100;

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function acquireBuildLock(): Promise<() => void> {
  const deadline = Date.now() + BUILD_LOCK_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      mkdirSync(BUILD_LOCK_DIRECTORY);
      return () => {
        rmSync(BUILD_LOCK_DIRECTORY, { recursive: true, force: true });
      };
    } catch (error) {
      if (!(error instanceof Error) || !String(error.message).includes('EEXIST')) {
        throw error;
      }

      await sleep(BUILD_LOCK_RETRY_MS);
    }
  }

  throw new Error(`Timed out waiting for build lock: ${BUILD_LOCK_DIRECTORY}`);
}

export function runCommand(command: string, args: string[], cwd: string): Promise<ProcessResult> {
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

export async function runBuildWithLock(cwd: string): Promise<ProcessResult> {
  const releaseLock = await acquireBuildLock();

  try {
    return await runCommand('npm', ['run', 'build'], cwd);
  } finally {
    releaseLock();
  }
}
