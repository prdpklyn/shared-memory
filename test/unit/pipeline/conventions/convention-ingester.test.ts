import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { ConventionIngester } from '../../../../src/pipeline/conventions/convention-ingester.js';

describe('ConventionIngester', () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories) {
      rmSync(directory, { recursive: true, force: true });
    }
    directories.length = 0;
  });

  it('parses markdown and plaintext rules and deduplicates identical instructions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'convention-ingester-'));
    directories.push(root);

    mkdirSync(join(root, '.github'), { recursive: true });
    writeFileSync(
      join(root, 'CLAUDE.md'),
      [
        '# Testing',
        'Always run tests before merging.',
        '',
        '## Style',
        'Prefer narrow interfaces.'
      ].join('\n')
    );
    writeFileSync(
      join(root, '.cursorrules'),
      [
        '- Always run tests before merging.',
        '- Avoid broad interfaces.'
      ].join('\n')
    );
    writeFileSync(
      join(root, '.github', 'copilot-instructions.md'),
      [
        '# Workflow',
        'Review generated diffs before shipping.'
      ].join('\n')
    );

    const ingester = new ConventionIngester({ projectRoot: root });
    const chunks = await ingester.collect();

    expect(chunks.length).toBeGreaterThanOrEqual(4);

    const merged = chunks.find((chunk) => chunk.content.includes('Always run tests before merging.'));
    expect(merged).toBeDefined();
    expect(merged?.sourceFiles).toEqual(expect.arrayContaining(['CLAUDE.md', '.cursorrules']));
    expect(merged?.priority).toBe('high');

    const workflow = chunks.find((chunk) => chunk.filePath === '.github/copilot-instructions.md');
    expect(workflow?.kind).toBe('workflow');
  });

  it('caches convention results and reports whether the workspace changed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'convention-ingester-cache-'));
    directories.push(root);

    writeFileSync(
      join(root, 'CODEX.md'),
      [
        '# Rules',
        'Prefer typed helpers.'
      ].join('\n')
    );

    const ingester = new ConventionIngester({ projectRoot: root });

    const first = await ingester.collectWithSummary();
    expect(first.changed).toBe(true);
    expect(first.fileCount).toBe(1);
    expect(first.chunkCount).toBeGreaterThan(0);

    const second = await ingester.collectWithSummary();
    expect(second.changed).toBe(false);
    expect(second.fileCount).toBe(1);
    expect(second.chunkCount).toBe(first.chunkCount);

    writeFileSync(
      join(root, 'CODEX.md'),
      [
        '# Rules',
        'Prefer typed helpers.',
        '',
        '## Tests',
        'Run targeted auth tests.'
      ].join('\n')
    );

    const third = await ingester.collectWithSummary();
    expect(third.changed).toBe(true);
    expect(third.chunkCount).toBeGreaterThan(first.chunkCount);
  });
});
