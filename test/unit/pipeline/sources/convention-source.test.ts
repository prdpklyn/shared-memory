import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createTokenCounter } from '../../../../src/core/token-counter.js';
import { ConventionIngester } from '../../../../src/pipeline/conventions/convention-ingester.js';
import { ConventionSource } from '../../../../src/pipeline/sources/convention-source.js';

describe('ConventionSource', () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories) {
      rmSync(directory, { recursive: true, force: true });
    }
    directories.length = 0;
  });

  it('returns convention candidates for project scope and skips global scope', async () => {
    const root = mkdtempSync(join(tmpdir(), 'convention-source-'));
    directories.push(root);
    writeFileSync(
      join(root, 'CODEX.md'),
      [
        '# Policies',
        'Never skip regression tests.',
        '',
        '## Preferences',
        'Prefer small, typed helpers.'
      ].join('\n')
    );

    const source = new ConventionSource({
      conventionIngester: new ConventionIngester({ projectRoot: root }),
      tokenCounter: createTokenCounter({
        model: 'test-model',
        charsPerToken: 4,
        safetyMargin: 0.1
      }),
      projectId: 'repo-a'
    });

    const projectCandidates = await source.generate({
      query: 'regression tests',
      queryEmbedding: [],
      scope: { level: 'project', projectId: 'repo-a' },
      tokenBudget: 300,
      taskType: 'bug_fix'
    });

    expect(projectCandidates.length).toBeGreaterThan(0);
    expect(projectCandidates[0]?.sourceType).toBe('convention');
    expect(projectCandidates[0]?.provenance.conventionFormat).toBe('codex-md');

    const globalCandidates = await source.generate({
      query: 'regression tests',
      queryEmbedding: [],
      scope: { level: 'global' },
      tokenBudget: 300,
      taskType: 'bug_fix'
    });

    expect(globalCandidates).toEqual([]);
  });
});
