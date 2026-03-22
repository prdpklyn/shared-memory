import { basename } from 'node:path';

import {
  buildMarkdownConventionChunks,
  buildPlainTextConventionChunks,
  type ConventionAdapter,
  type ConventionChunk
} from './adapter-interface.js';

const MATCHED_FILES = new Set([
  'agent.md',
  'memory.md',
  'instructions.md',
  'copilot-instructions.md'
]);

export class GenericAdapter implements ConventionAdapter {
  public readonly name = 'generic';

  public matches(filePath: string): boolean {
    return MATCHED_FILES.has(basename(filePath).toLowerCase());
  }

  public parse(content: string, filePath: string): ConventionChunk[] {
    if (/^\s*#{1,6}\s+/m.test(content) || /^\s*.+\n[=-]{3,}\s*$/m.test(content)) {
      return buildMarkdownConventionChunks(content, filePath, this.name);
    }

    return buildPlainTextConventionChunks(content, filePath, this.name);
  }
}
