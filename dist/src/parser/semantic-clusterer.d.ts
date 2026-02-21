import type { MarkdownSection } from './markdown-parser.js';
import type { SemanticCluster } from '../core/types.js';
export declare const classifySection: (section: MarkdownSection) => SemanticCluster;
export declare const clusterSections: (sections: MarkdownSection[]) => Map<SemanticCluster, MarkdownSection[]>;
