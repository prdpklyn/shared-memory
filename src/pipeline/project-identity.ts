import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { MemoryScope } from '../core/types.js';

function readFileIfPresent(path: string): string | null {
  if (!existsSync(path)) {
    return null;
  }

  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function detectGitRemoteProjectId(projectRoot: string): string | null {
  const gitConfig = readFileIfPresent(join(projectRoot, '.git', 'config'));
  if (!gitConfig) {
    return null;
  }

  const remoteMatch = gitConfig.match(/\[remote\s+"origin"\][\s\S]*?url\s*=\s*(.+)/);
  const remote = remoteMatch?.[1]?.trim();
  if (!remote) {
    return null;
  }

  return `git-${createHash('sha1').update(remote).digest('hex').slice(0, 12)}`;
}

function detectPackageProjectId(projectRoot: string): string | null {
  const packageJson = readFileIfPresent(join(projectRoot, 'package.json'));
  if (!packageJson) {
    return null;
  }

  try {
    const parsed = JSON.parse(packageJson) as { name?: unknown };
    if (typeof parsed.name === 'string' && parsed.name.trim().length > 0) {
      return parsed.name.trim();
    }
  } catch {
    return null;
  }

  return null;
}

export function detectProjectId(projectRoot: string): string {
  return detectGitRemoteProjectId(projectRoot)
    ?? detectPackageProjectId(projectRoot)
    ?? basename(projectRoot);
}

export function resolveProjectScopeForSource(
  requestScope: MemoryScope,
  fallbackProjectId: string
): MemoryScope | null {
  if (requestScope.level === 'global') {
    return null;
  }

  return {
    level: 'project',
    projectId: requestScope.projectId ?? fallbackProjectId
  };
}
