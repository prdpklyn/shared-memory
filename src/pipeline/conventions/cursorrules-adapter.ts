import { basename } from 'node:path';

import {
  buildMarkdownConventionChunks,
  buildPlainTextConventionChunks,
  type ConventionAdapter,
  type ConventionChunk
} from './adapter-interface.js';

export class CursorrulesAdapter implements ConventionAdapter {
  public readonly name = 'cursorrules';

  public matches(filePath: string): boolean {
    const base = basename(filePath).toLowerCase();
    return base === '.cursorrules'
      || base === '.clinerules'
      || base === '.windsurfrules'
      || filePath.toLowerCase().includes('.cursor/rules/');
  }

  public parse(content: string, filePath: string): ConventionChunk[] {
    if (content.includes('#') || content.includes('##')) {
      return buildMarkdownConventionChunks(content, filePath, this.name);
    }

    return buildPlainTextConventionChunks(content, filePath, this.name);
  }
}
