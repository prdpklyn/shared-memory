import { describe, expect, it } from 'vitest';

import type { MarkdownSection } from '../../../src/parser/markdown-parser.js';
import {
  classifySection,
  clusterSections
} from '../../../src/parser/semantic-clusterer.js';

const makeSection = (
  title: string,
  content = '',
  subsections: MarkdownSection[] = [],
  level = 1
): MarkdownSection => ({
  title,
  level,
  content,
  subsections
});

describe('classifySection', () => {
  it('classifies clear title matches', () => {
    expect(classifySection(makeSection('Architecture Overview'))).toBe(
      'ARCHITECTURE'
    );
    expect(classifySection(makeSection('Getting Started'))).toBe('WORKFLOWS');
    expect(classifySection(makeSection('API Reference'))).toBe('TOOLS');
  });

  it('uses first-match priority for multi-match titles', () => {
    expect(classifySection(makeSection('Architecture Best Practices'))).toBe(
      'ARCHITECTURE'
    );
  });

  it('falls back to REFERENCE when nothing matches', () => {
    expect(classifySection(makeSection('Random Title XYZ'))).toBe('REFERENCE');
  });

  it('matches case-insensitively', () => {
    expect(classifySection(makeSection('ARCHITECTURE'))).toBe('ARCHITECTURE');
    expect(classifySection(makeSection('architecture'))).toBe('ARCHITECTURE');
    expect(classifySection(makeSection('Architecture'))).toBe('ARCHITECTURE');
  });

  it('is deterministic for repeated classification of the same section', () => {
    const section = makeSection('Architecture Overview');
    const results = new Set(
      Array.from({ length: 10 }, () => classifySection(section))
    );
    expect(results).toEqual(new Set(['ARCHITECTURE']));
  });

  it('uses content-based fallback for code-heavy sections', () => {
    const section = makeSection(
      'Release Notes',
      ['Context with code example:', '```ts', 'const x = 1;', '```'].join('\n')
    );
    expect(classifySection(section)).toBe('TOOLS');
  });

  it('classifies personal and project-focused content', () => {
    expect(classifySection(makeSection('My Projects'))).toBe('PROJECTS');
    expect(classifySection(makeSection('Family'))).toBe('PERSONAL');
    expect(classifySection(makeSection('Investment Portfolio'))).toBe(
      'PERSONAL'
    );
  });
});

describe('clusterSections', () => {
  it('groups sections by cluster, including nested subsections', () => {
    const architectureSection = makeSection('Architecture Overview', 'top', [
      makeSection('API Reference', 'endpoint list', [], 2),
      makeSection(
        'Unknown Child',
        ['```bash', 'npm run build', '```'].join('\n'),
        [],
        2
      )
    ]);
    const personalSection = makeSection('Family', 'life updates');
    const referenceSection = makeSection('Random Title XYZ', 'misc notes');
    const sections: MarkdownSection[] = [
      architectureSection,
      personalSection,
      referenceSection
    ];

    const clustered = clusterSections(sections);

    expect(clustered.get('ARCHITECTURE')).toEqual([architectureSection]);
    expect(clustered.get('TOOLS')).toEqual([
      architectureSection.subsections[0],
      architectureSection.subsections[1]
    ]);
    expect(clustered.get('PERSONAL')).toEqual([personalSection]);
    expect(clustered.get('REFERENCE')).toEqual([referenceSection]);
  });
});
