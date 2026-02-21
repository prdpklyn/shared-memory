export interface MarkdownSection {
  title: string;
  level: number;
  content: string;
  subsections: MarkdownSection[];
}

interface HeadingMatch {
  title: string;
  level: number;
  consumedLines: number;
}

interface StackEntry {
  section: MarkdownSection;
  contentLines: string[];
}

const ATX_HEADING_REGEX = /^\s{0,3}(#{1,6})[ \t]+(.+?)\s*#*\s*$/;
const SETEXT_H1_REGEX = /^\s{0,3}=+\s*$/;
const SETEXT_H2_REGEX = /^\s{0,3}-+\s*$/;
const FENCE_REGEX = /^\s*```/;

const normalizeContent = (lines: string[]): string => lines.join('\n').trim();

const matchHeading = (
  lines: readonly string[],
  index: number,
  inFencedCodeBlock: boolean
): HeadingMatch | null => {
  if (inFencedCodeBlock) {
    return null;
  }

  const line = lines[index] ?? '';

  const atxMatch = line.match(ATX_HEADING_REGEX);
  if (atxMatch) {
    const level = atxMatch[1]?.length ?? 0;
    const rawTitle = atxMatch[2] ?? '';
    const title = rawTitle.trim();

    if (level > 0 && title.length > 0) {
      return { title, level, consumedLines: 1 };
    }
  }

  const nextLine = lines[index + 1];
  if (!nextLine) {
    return null;
  }

  const title = line.trim();
  if (title.length === 0) {
    return null;
  }

  if (SETEXT_H1_REGEX.test(nextLine)) {
    return { title, level: 1, consumedLines: 2 };
  }

  if (SETEXT_H2_REGEX.test(nextLine)) {
    return { title, level: 2, consumedLines: 2 };
  }

  return null;
};

const closeSectionsForLevel = (
  stack: StackEntry[],
  targetLevel: number,
  forceAll = false
): void => {
  while (stack.length > 0) {
    const current = stack[stack.length - 1] as StackEntry;

    if (!forceAll && current.section.level < targetLevel) {
      break;
    }

    const closed = stack.pop() as StackEntry;

    closed.section.content = normalizeContent(closed.contentLines);
  }
};

export const parseMarkdownSections = (markdown: string): MarkdownSection[] => {
  if (markdown.trim().length === 0) {
    return [];
  }

  const lines = markdown.split(/\r?\n/);
  const roots: MarkdownSection[] = [];
  const stack: StackEntry[] = [];
  const preambleLines: string[] = [];

  let index = 0;
  let inFencedCodeBlock = false;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    const heading = matchHeading(lines, index, inFencedCodeBlock);

    if (heading) {
      closeSectionsForLevel(stack, heading.level);

      const section: MarkdownSection = {
        title: heading.title,
        level: heading.level,
        content: '',
        subsections: []
      };

      const parentEntry = stack[stack.length - 1];
      if (parentEntry) {
        parentEntry.section.subsections.push(section);
      } else {
        roots.push(section);
      }

      stack.push({ section, contentLines: [] });
      index += heading.consumedLines;
      continue;
    }

    if (stack.length > 0) {
      const currentEntry = stack[stack.length - 1];
      currentEntry?.contentLines.push(line);
    } else {
      preambleLines.push(line);
    }

    if (FENCE_REGEX.test(line)) {
      inFencedCodeBlock = !inFencedCodeBlock;
    }

    index += 1;
  }

  closeSectionsForLevel(stack, Number.POSITIVE_INFINITY, true);

  if (roots.length === 0) {
    const rootContent = normalizeContent(preambleLines);
    return [
      {
        title: 'root',
        level: 0,
        content: rootContent,
        subsections: []
      }
    ];
  }

  const preambleContent = normalizeContent(preambleLines);
  if (preambleContent.length > 0) {
    const firstRoot = roots[0];
    if (firstRoot) {
      firstRoot.content =
        firstRoot.content.length > 0
          ? `${preambleContent}\n\n${firstRoot.content}`
          : preambleContent;
    }
  }

  return roots;
};

export const flattenSections = (sections: MarkdownSection[]): MarkdownSection[] => {
  const flattened: MarkdownSection[] = [];

  const walk = (section: MarkdownSection): void => {
    flattened.push(section);
    for (const subsection of section.subsections) {
      walk(subsection);
    }
  };

  for (const section of sections) {
    walk(section);
  }

  return flattened;
};
