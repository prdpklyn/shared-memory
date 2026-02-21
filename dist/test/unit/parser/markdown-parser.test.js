import { describe, expect, it } from 'vitest';
import { flattenSections, parseMarkdownSections } from '../../../src/parser/markdown-parser.js';
const requireSection = (section, title, level) => {
    expect(section).toBeDefined();
    if (!section) {
        throw new Error(`Expected section "${title}" at level ${level}.`);
    }
    expect(section.title).toBe(title);
    expect(section.level).toBe(level);
    return section;
};
describe('parseMarkdownSections', () => {
    it('parses standard #/##/### headings into a nested tree', () => {
        const markdown = [
            '# Architecture',
            'Top-level overview.',
            '',
            '## Setup',
            'Install dependencies.',
            '',
            '### macOS',
            'brew install llm-memory',
            '',
            '## Usage',
            'Run the service.',
            '',
            '# Appendix',
            'Additional notes.'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(2);
        const architecture = requireSection(sections[0], 'Architecture', 1);
        expect(architecture.content).toBe('Top-level overview.');
        expect(architecture.subsections).toHaveLength(2);
        const setup = requireSection(architecture.subsections[0], 'Setup', 2);
        expect(setup.content).toBe('Install dependencies.');
        expect(setup.subsections).toHaveLength(1);
        const macos = requireSection(setup.subsections[0], 'macOS', 3);
        expect(macos.content).toBe('brew install llm-memory');
        expect(macos.subsections).toHaveLength(0);
        const usage = requireSection(architecture.subsections[1], 'Usage', 2);
        expect(usage.content).toBe('Run the service.');
        expect(usage.subsections).toHaveLength(0);
        const appendix = requireSection(sections[1], 'Appendix', 1);
        expect(appendix.content).toBe('Additional notes.');
    });
    it('keeps empty section content as an empty string', () => {
        const markdown = ['# Parent', '## Empty', '## Filled', 'value'].join('\n');
        const sections = parseMarkdownSections(markdown);
        const parent = requireSection(sections[0], 'Parent', 1);
        expect(parent.content).toBe('');
        const empty = requireSection(parent.subsections[0], 'Empty', 2);
        expect(empty.content).toBe('');
        const filled = requireSection(parent.subsections[1], 'Filled', 2);
        expect(filled.content).toBe('value');
    });
    it('returns a single root section when no headings exist', () => {
        const markdown = ['Plain text only.', '', '- bullet one', '- bullet two'].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(1);
        const root = requireSection(sections[0], 'root', 0);
        expect(root.content).toBe(markdown);
        expect(root.subsections).toHaveLength(0);
    });
    it('does not treat headings inside fenced code blocks as real headings', () => {
        const markdown = [
            '# Real Section',
            '```md',
            '# Not a heading',
            '## Also not a heading',
            '```',
            'Outside fence.',
            '## Child',
            'Child body.'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(1);
        const real = requireSection(sections[0], 'Real Section', 1);
        expect(real.content).toContain('# Not a heading');
        expect(real.content).toContain('## Also not a heading');
        expect(real.subsections).toHaveLength(1);
        const child = requireSection(real.subsections[0], 'Child', 2);
        expect(child.content).toBe('Child body.');
    });
    it('nests skipped levels under the closest valid parent', () => {
        const markdown = ['# H1', '### H3', 'Skipped H2 still nests under H1.'].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(1);
        const h1 = requireSection(sections[0], 'H1', 1);
        expect(h1.subsections).toHaveLength(1);
        const h3 = requireSection(h1.subsections[0], 'H3', 3);
        expect(h3.content).toBe('Skipped H2 still nests under H1.');
    });
    it('supports six heading levels with correct tree depth', () => {
        const markdown = [
            '# L1',
            '## L2',
            '### L3',
            '#### L4',
            '##### L5',
            '###### L6',
            'deep content'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        const l1 = requireSection(sections[0], 'L1', 1);
        const l2 = requireSection(l1.subsections[0], 'L2', 2);
        const l3 = requireSection(l2.subsections[0], 'L3', 3);
        const l4 = requireSection(l3.subsections[0], 'L4', 4);
        const l5 = requireSection(l4.subsections[0], 'L5', 5);
        const l6 = requireSection(l5.subsections[0], 'L6', 6);
        expect(l6.content).toBe('deep content');
        expect(l6.subsections).toHaveLength(0);
    });
    it('parses underline headings as H1 (===) and H2 (---)', () => {
        const markdown = [
            'Main Title',
            '===',
            'Lead content.',
            '',
            'Sub Title',
            '---',
            'Nested content.'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(1);
        const main = requireSection(sections[0], 'Main Title', 1);
        expect(main.content).toBe('Lead content.');
        expect(main.subsections).toHaveLength(1);
        const sub = requireSection(main.subsections[0], 'Sub Title', 2);
        expect(sub.content).toBe('Nested content.');
    });
    it('supports unicode section titles', () => {
        const markdown = ['## 日本語のタイトル', '本文です。'].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(1);
        const section = requireSection(sections[0], '日本語のタイトル', 2);
        expect(section.content).toBe('本文です。');
    });
    it('trims trailing whitespace from ATX headings', () => {
        const markdown = ['## Title   ', 'content'].join('\n');
        const sections = parseMarkdownSections(markdown);
        const section = requireSection(sections[0], 'Title', 2);
        expect(section.content).toBe('content');
    });
    it('preserves duplicate headings without deduplication', () => {
        const markdown = ['# Same', 'first', '# Same', 'second'].join('\n');
        const sections = parseMarkdownSections(markdown);
        expect(sections).toHaveLength(2);
        expect(requireSection(sections[0], 'Same', 1).content).toBe('first');
        expect(requireSection(sections[1], 'Same', 1).content).toBe('second');
    });
    it('captures mixed multi-line content between headings', () => {
        const markdown = [
            '# Section',
            'Paragraph one.',
            '',
            '- item 1',
            '- item 2',
            '',
            '```ts',
            'const value = 1;',
            '```',
            '',
            'Final paragraph.',
            '## Next',
            'Next content.'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        const section = requireSection(sections[0], 'Section', 1);
        expect(section.content).toContain('Paragraph one.');
        expect(section.content).toContain('- item 1');
        expect(section.content).toContain('```ts');
        expect(section.content).toContain('const value = 1;');
        expect(section.content).toContain('Final paragraph.');
        expect(section.content).not.toContain('## Next');
        const next = requireSection(section.subsections[0], 'Next', 2);
        expect(next.content).toBe('Next content.');
    });
    it('attaches non-empty preamble content to the first root section', () => {
        const markdown = [
            'Preamble notes that should not be dropped.',
            '',
            '# Main',
            'Main body'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        const main = requireSection(sections[0], 'Main', 1);
        expect(main.content).toBe('Preamble notes that should not be dropped.\n\nMain body');
    });
    it('returns an empty array for an empty document', () => {
        expect(parseMarkdownSections('')).toEqual([]);
        expect(parseMarkdownSections('   \n\n')).toEqual([]);
    });
});
describe('flattenSections', () => {
    it('returns sections in pre-order traversal', () => {
        const markdown = [
            '# One',
            '## Two',
            '### Three',
            '# Four',
            '## Five'
        ].join('\n');
        const sections = parseMarkdownSections(markdown);
        const flattened = flattenSections(sections);
        expect(flattened.map((section) => section.title)).toEqual([
            'One',
            'Two',
            'Three',
            'Four',
            'Five'
        ]);
    });
    it('returns an empty flattened list for empty input', () => {
        expect(flattenSections([])).toEqual([]);
    });
});
//# sourceMappingURL=markdown-parser.test.js.map