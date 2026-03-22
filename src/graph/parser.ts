import { createHash } from 'node:crypto';
import { basename, extname } from 'node:path';

import { dedupeStrings } from '../pipeline/text-similarity.js';

export const SUPPORTED_GRAPH_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs'
] as const;

export type GraphLanguage = 'typescript' | 'javascript' | 'python' | 'go' | 'rust' | 'unknown';

export interface ParsedGraphFile {
  filePath: string;
  language: GraphLanguage;
  contentHash: string;
  symbols: string[];
  rawImports: string[];
  searchText: string;
}

function hashContent(content: string): string {
  return createHash('sha1').update(content).digest('hex');
}

export function isSupportedGraphFile(filePath: string): boolean {
  return SUPPORTED_GRAPH_EXTENSIONS.includes(extname(filePath).toLowerCase() as (typeof SUPPORTED_GRAPH_EXTENSIONS)[number]);
}

export function detectGraphLanguage(filePath: string): GraphLanguage {
  const extension = extname(filePath).toLowerCase();
  switch (extension) {
    case '.ts':
    case '.tsx':
      return 'typescript';
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.py':
      return 'python';
    case '.go':
      return 'go';
    case '.rs':
      return 'rust';
    default:
      return 'unknown';
  }
}

function collectMatches(content: string, patterns: readonly RegExp[]): string[] {
  const matches: string[] = [];

  for (const pattern of patterns) {
    for (const match of content.matchAll(pattern)) {
      const value = match[1]?.trim();
      if (value) {
        matches.push(value);
      }
    }
  }

  return dedupeStrings(matches);
}

function extractSymbols(content: string, language: GraphLanguage): string[] {
  switch (language) {
    case 'typescript':
    case 'javascript':
      return collectMatches(content, [
        /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
        /(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/g,
        /(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/g,
        /(?:export\s+)?type\s+([A-Za-z_$][\w$]*)/g,
        /(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function)/g
      ]);
    case 'python':
      return collectMatches(content, [
        /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/gm,
        /^\s*class\s+([A-Za-z_]\w*)/gm
      ]);
    case 'go':
      return collectMatches(content, [
        /^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_]\w*)/gm,
        /^\s*type\s+([A-Za-z_]\w*)/gm
      ]);
    case 'rust':
      return collectMatches(content, [
        /^\s*(?:pub\s+)?fn\s+([A-Za-z_]\w*)/gm,
        /^\s*(?:pub\s+)?struct\s+([A-Za-z_]\w*)/gm,
        /^\s*(?:pub\s+)?trait\s+([A-Za-z_]\w*)/gm,
        /^\s*(?:pub\s+)?enum\s+([A-Za-z_]\w*)/gm
      ]);
    default:
      return [];
  }
}

function extractImports(content: string, language: GraphLanguage): string[] {
  switch (language) {
    case 'typescript':
    case 'javascript':
      return collectMatches(content, [
        /(?:import|export)\s+[^'"]*from\s+['"]([^'"]+)['"]/g,
        /import\s+['"]([^'"]+)['"]/g,
        /require\(\s*['"]([^'"]+)['"]\s*\)/g,
        /import\(\s*['"]([^'"]+)['"]\s*\)/g
      ]);
    case 'python':
      return collectMatches(content, [
        /^\s*from\s+([.\w]+)\s+import\s+/gm,
        /^\s*import\s+([A-Za-z0-9_., ]+)/gm
      ]).flatMap((entry) =>
        entry
          .split(',')
          .map((token) => token.trim())
          .filter((token) => token.length > 0)
      );
    case 'go': {
      const singleImports = collectMatches(content, [/^\s*import\s+"([^"]+)"/gm]);
      const blockImports = collectMatches(content, [/^\s*"([^"]+)"\s*$/gm]);
      return dedupeStrings([...singleImports, ...blockImports]);
    }
    case 'rust':
      return collectMatches(content, [/^\s*use\s+([^;]+);/gm]);
    default:
      return [];
  }
}

export function parseGraphFile(filePath: string, content: string): ParsedGraphFile {
  const language = detectGraphLanguage(filePath);
  const symbols = extractSymbols(content, language);
  const rawImports = extractImports(content, language);
  const searchText = [
    basename(filePath),
    filePath,
    symbols.join(' '),
    rawImports.join(' '),
    content.slice(0, 4000)
  ].join('\n');

  return {
    filePath,
    language,
    contentHash: hashContent(content),
    symbols,
    rawImports,
    searchText
  };
}
