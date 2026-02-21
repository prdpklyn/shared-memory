import type { MarkdownSection } from './markdown-parser.js';
import type { SemanticCluster } from '../core/types.js';

interface ClusterRule {
  cluster: Exclude<SemanticCluster, 'REFERENCE'>;
  patterns: readonly RegExp[];
}

// Classification priority (first match wins, deterministic):
// PROJECTS -> PERSONAL -> ARCHITECTURE -> PATTERNS -> WORKFLOWS ->
// TOOLS -> EXAMPLES -> DECISIONS -> REFERENCE (fallback).
const CLUSTER_RULES: readonly ClusterRule[] = [
  {
    cluster: 'PROJECTS',
    patterns: [
      /\bproject(s)?\b/i,
      /\bmilestone(s)?\b/i,
      /\broadmap\b/i,
      /\bbacklog\b/i,
      /\bsprint(s)?\b/i
    ]
  },
  {
    cluster: 'PERSONAL',
    patterns: [
      /\bfamily\b/i,
      /\bprofile\b/i,
      /\bportfolio\b/i,
      /\binvestment(s)?\b/i,
      /\bpersonal\b/i
    ]
  },
  {
    cluster: 'ARCHITECTURE',
    patterns: [
      /\barchitecture\b/i,
      /\bsystem design\b/i,
      /\btopology\b/i,
      /\bcomponent(s)?\b/i,
      /\boverview\b/i
    ]
  },
  {
    cluster: 'PATTERNS',
    patterns: [
      /\bpattern(s)?\b/i,
      /\bbest practice(s)?\b/i,
      /\banti[- ]?pattern(s)?\b/i,
      /\bidiom(s)?\b/i
    ]
  },
  {
    cluster: 'WORKFLOWS',
    patterns: [
      /\bgetting started\b/i,
      /\bworkflow(s)?\b/i,
      /\bhow to\b/i,
      /\bonboarding\b/i,
      /\btutorial\b/i,
      /\binstallation\b/i,
      /\bsetup\b/i
    ]
  },
  {
    cluster: 'TOOLS',
    patterns: [
      /\bapi(s)?\b/i,
      /\bsdk\b/i,
      /\bcli\b/i,
      /\btool(s)?\b/i,
      /\bcommand(s)?\b/i,
      /\bendpoint(s)?\b/i,
      /```/
    ]
  },
  {
    cluster: 'EXAMPLES',
    patterns: [/\bexample(s)?\b/i, /\bsample(s)?\b/i, /\bdemo(s)?\b/i]
  },
  {
    cluster: 'DECISIONS',
    patterns: [/\bdecision(s)?\b/i, /\badr\b/i, /\brationale\b/i, /\btrade[- ]?off(s)?\b/i]
  }
];

export const classifySection = (section: MarkdownSection): SemanticCluster => {
  const searchableText = `${section.title}\n${section.content}`;

  for (const rule of CLUSTER_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(searchableText))) {
      return rule.cluster;
    }
  }

  return 'REFERENCE';
};

const walkSections = (
  sections: readonly MarkdownSection[],
  visitor: (section: MarkdownSection) => void
): void => {
  for (const section of sections) {
    visitor(section);
    if (section.subsections.length > 0) {
      walkSections(section.subsections, visitor);
    }
  }
};

export const clusterSections = (
  sections: MarkdownSection[]
): Map<SemanticCluster, MarkdownSection[]> => {
  const grouped = new Map<SemanticCluster, MarkdownSection[]>();

  walkSections(sections, (section) => {
    const cluster = classifySection(section);
    const existing = grouped.get(cluster);
    if (existing) {
      existing.push(section);
      return;
    }

    grouped.set(cluster, [section]);
  });

  return grouped;
};
