import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { detectProjectId, resolveProjectScopeForSource } from '../../../src/pipeline/project-identity.js';

describe('project identity', () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories) {
      rmSync(directory, { recursive: true, force: true });
    }
    directories.length = 0;
  });

  it('prefers git remote, then package name, then basename', () => {
    const gitRoot = mkdtempSync(join(tmpdir(), 'project-id-git-'));
    directories.push(gitRoot);
    mkdirSync(join(gitRoot, '.git'), { recursive: true });
    writeFileSync(
      join(gitRoot, '.git', 'config'),
      [
        '[remote "origin"]',
        '  url = git@github.com:example/repo.git'
      ].join('\n')
    );

    const packageRoot = mkdtempSync(join(tmpdir(), 'project-id-package-'));
    directories.push(packageRoot);
    writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: 'pkg-name' }));

    const bareRoot = mkdtempSync(join(tmpdir(), 'project-id-bare-'));
    directories.push(bareRoot);

    expect(detectProjectId(gitRoot)).toMatch(/^git-/);
    expect(detectProjectId(packageRoot)).toBe('pkg-name');
    expect(detectProjectId(bareRoot)).toBe(bareRoot.split('/').pop());
  });

  it('resolves source scope only for project and session requests', () => {
    expect(resolveProjectScopeForSource({ level: 'global' }, 'repo-a')).toBeNull();
    expect(resolveProjectScopeForSource({ level: 'project', projectId: 'repo-a' }, 'fallback')).toEqual({
      level: 'project',
      projectId: 'repo-a'
    });
    expect(resolveProjectScopeForSource({ level: 'session', sessionId: 's-1' }, 'fallback')).toEqual({
      level: 'project',
      projectId: 'fallback'
    });
  });
});
