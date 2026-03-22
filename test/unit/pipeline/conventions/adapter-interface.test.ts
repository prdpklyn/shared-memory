import { describe, expect, it } from 'vitest';

import {
  buildMarkdownConventionChunks,
  buildPlainTextConventionChunks,
  classifyConventionText,
  normalizeConventionKey,
  priorityToScore
} from '../../../../src/pipeline/conventions/adapter-interface.js';

describe('convention adapter helpers', () => {
  it('classifies constraints, workflow, preferences, context, policy, and reference', () => {
    expect(classifyConventionText('Rules', 'You must run tests.')).toEqual({
      kind: 'constraint',
      priority: 'high'
    });
    expect(classifyConventionText('Release workflow', 'Follow these steps before release.').kind).toBe('workflow');
    expect(classifyConventionText('Style', 'Prefer typed helpers.').kind).toBe('preference');
    expect(classifyConventionText('Architecture', 'Background and overview.').kind).toBe('context');
    expect(classifyConventionText('Security', 'Review permissions carefully.').kind).toBe('policy');
    expect(classifyConventionText('Misc', 'Random note.').kind).toBe('reference');
  });

  it('builds markdown chunks and falls back to plaintext when headings are absent', () => {
    const markdownChunks = buildMarkdownConventionChunks(
      ['# Tests', 'Always run tests.', '', '## Style', 'Prefer typed helpers.'].join('\n'),
      'CLAUDE.md',
      'claude-md'
    );
    expect(markdownChunks).toHaveLength(2);
    expect(markdownChunks[0]?.title).toBe('Tests');

    const plainChunks = buildMarkdownConventionChunks(
      ['Always run tests.', '', '- Prefer typed helpers.'].join('\n'),
      '.cursorrules',
      'cursorrules'
    );
    expect(plainChunks.length).toBeGreaterThanOrEqual(2);
  });

  it('normalizes dedup keys, scores priorities, and splits plaintext bullet groups', () => {
    expect(normalizeConventionKey('  Always   run tests!!! ')).toBe('always run tests');
    expect(priorityToScore('high')).toBe(1);
    expect(priorityToScore('medium')).toBe(0.7);
    expect(priorityToScore('low')).toBe(0.4);

    const chunks = buildPlainTextConventionChunks(
      ['- Never skip tests.', '- Prefer typed helpers.', '', 'Background context.'].join('\n'),
      '.cursorrules',
      'cursorrules'
    );
    expect(chunks).toHaveLength(3);
  });
});
