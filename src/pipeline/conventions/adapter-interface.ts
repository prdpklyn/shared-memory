import { createHash } from 'node:crypto';

import { flattenSections, parseMarkdownSections } from '../../parser/markdown-parser.js';
import { dedupeStrings, normalizeSearchText } from '../text-similarity.js';

export const CONVENTION_KINDS = ['constraint', 'preference', 'workflow', 'context', 'policy', 'reference'] as const;
export type ConventionKind = (typeof CONVENTION_KINDS)[number];

export const CONVENTION_PRIORITIES = ['high', 'medium', 'low'] as const;
export type ConventionPriority = (typeof CONVENTION_PRIORITIES)[number];

export interface ConventionChunk {
  id: string;
  filePath: string;
  sourceFiles: string[];
  format: string;
  title?: string;
  kind: ConventionKind;
  priority: ConventionPriority;
  content: string;
}

export interface ConventionAdapter {
  readonly name: string;
  matches(filePath: string): boolean;
  parse(content: string, filePath: string): ConventionChunk[];
}

function buildConventionChunkId(
  filePath: string,
  format: string,
  kind: ConventionKind,
  priority: ConventionPriority,
  content: string
): string {
  return `convention:${createHash('sha1')
    .update(`${filePath}\n${format}\n${kind}\n${priority}\n${content}`)
    .digest('hex')}`;
}

export function normalizeConventionKey(content: string): string {
  return normalizeSearchText(content);
}

export function classifyConventionText(
  title: string | undefined,
  content: string
): { kind: ConventionKind; priority: ConventionPriority } {
  const signal = `${title ?? ''}\n${content}`.toLowerCase();

  if (/\b(must|never|required|do not|don't|forbidden|always)\b/.test(signal)) {
    return { kind: 'constraint', priority: 'high' };
  }

  if (/\b(policy|security|permission|safety|compliance)\b/.test(signal)) {
    return { kind: 'policy', priority: 'high' };
  }

  if (/\b(workflow|steps|process|release|checklist|runbook|test before)\b/.test(signal)) {
    return { kind: 'workflow', priority: 'medium' };
  }

  if (/\b(prefer|style|naming|format|convention|guideline)\b/.test(signal)) {
    return { kind: 'preference', priority: 'medium' };
  }

  if (/\b(architecture|context|overview|background|why)\b/.test(signal)) {
    return { kind: 'context', priority: 'medium' };
  }

  return { kind: 'reference', priority: 'low' };
}

export function priorityToScore(priority: ConventionPriority): number {
  switch (priority) {
    case 'high':
      return 1;
    case 'medium':
      return 0.7;
    case 'low':
      return 0.4;
  }
}

export function buildMarkdownConventionChunks(
  content: string,
  filePath: string,
  format: string
): ConventionChunk[] {
  const sections = flattenSections(parseMarkdownSections(content));
  if (
    sections.length === 0
    || (sections.length === 1 && sections[0]?.title === 'root' && sections[0]?.level === 0)
  ) {
    return buildPlainTextConventionChunks(content, filePath, format);
  }

  const chunks: Array<ConventionChunk | null> = sections
    .map((section) => {
      const normalizedContent = section.content.trim();
      if (normalizedContent.length === 0 && section.title.trim().length === 0) {
        return null;
      }

      const payload = normalizedContent.length > 0
        ? normalizedContent
        : section.title.trim();
      const classification = classifyConventionText(section.title, payload);

      return {
        id: buildConventionChunkId(filePath, format, classification.kind, classification.priority, payload),
        filePath,
        sourceFiles: [filePath],
        format,
        title: section.title,
        kind: classification.kind,
        priority: classification.priority,
        content: payload
      } satisfies ConventionChunk;
    });

  return chunks.filter((chunk): chunk is ConventionChunk => chunk !== null);
}

export function buildPlainTextConventionChunks(
  content: string,
  filePath: string,
  format: string
): ConventionChunk[] {
  const blocks = content
    .split(/\n\s*\n/g)
    .flatMap((block) => {
      const trimmed = block.trim();
      if (trimmed.length === 0) {
        return [];
      }

      if (/^[-*]\s+/m.test(trimmed)) {
        return trimmed
          .split(/\r?\n/)
          .map((line) => line.replace(/^[-*]\s+/, '').trim())
          .filter((line) => line.length > 0);
      }

      return [trimmed];
    });

  return dedupeStrings(blocks).map((block) => {
    const classification = classifyConventionText(undefined, block);
    return {
      id: buildConventionChunkId(filePath, format, classification.kind, classification.priority, block),
      filePath,
      sourceFiles: [filePath],
      format,
      kind: classification.kind,
      priority: classification.priority,
      content: block
    } satisfies ConventionChunk;
  });
}
