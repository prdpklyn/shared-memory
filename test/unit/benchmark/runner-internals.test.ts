import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadBenchmarkSuite } from '../../../src/benchmark/contracts.js';
import { __runnerInternal } from '../../../src/benchmark/runner.js';
import type { BenchmarkScenarioComparison } from '../../../src/benchmark/types.js';

const suite = loadBenchmarkSuite('benchmarks/fixtures/community-core-suite.example.json');
const crossFileCase = suite.cases.find((entry) => entry.id === 'cross-file-debug-01');
const followUpCase = suite.cases.find((entry) => entry.id === 'follow-up-01');

describe('benchmark runner internals', () => {
  it('identifies code and convention files and builds stable fixture text', () => {
    expect(crossFileCase).toBeDefined();
    const benchmarkCase = crossFileCase!;

    expect(__runnerInternal.isCodeFile('src/runtime.ts')).toBe(true);
    expect(__runnerInternal.isCodeFile('docs/notes.md')).toBe(false);
    expect(__runnerInternal.isConventionFile('CODEX.md')).toBe(true);
    expect(__runnerInternal.isConventionFile('src/runtime.ts')).toBe(false);
    expect(__runnerInternal.relativeImport('src/mcp/runtime.ts', 'src/pipeline/context-assembler.ts')).toBe('../pipeline/context-assembler');

    const codeFixture = __runnerInternal.buildRelevantFileContent(
      'src/pipeline/scorer.ts',
      benchmarkCase,
      ['src/pipeline/scorer.ts', 'src/pipeline/packer.ts']
    );
    const markdownFixture = __runnerInternal.buildRelevantFileContent(
      'docs/notes.md',
      benchmarkCase,
      ['docs/notes.md']
    );
    const conventionFixture = __runnerInternal.buildRelevantFileContent(
      'CODEX.md',
      benchmarkCase,
      ['CODEX.md']
    );

    expect(codeFixture).toContain('import { packerFixture }');
    expect(codeFixture).toContain(benchmarkCase.prompt);
    expect(markdownFixture).toContain('## Concepts');
    expect(conventionFixture).toContain('## Working style');
    expect(__runnerInternal.buildNoiseFiles(benchmarkCase)).toHaveLength(2);
  });

  it('materializes fixtures and exposes follow-up helpers', () => {
    expect(followUpCase).toBeDefined();
    const benchmarkCase = followUpCase!;
    const fixture = __runnerInternal.materializeFixture(benchmarkCase);

    try {
      expect(fixture.projectId).toBe(benchmarkCase.scope.projectId);
      expect(fixture.knowledgeFiles.some((filePath) => filePath.includes(`docs/history/${benchmarkCase.id}.md`))).toBe(true);
      expect(join(fixture.root, 'CODEX.md')).toContain('CODEX.md');
      expect(__runnerInternal.buildFollowUpHistory(benchmarkCase).content).toContain(benchmarkCase.prompt);
      expect(__runnerInternal.estimateManualBaselineTokens(benchmarkCase)).toBeGreaterThan(0);
    } finally {
      fixture.cleanup();
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it('covers benchmark assessment branches for target met, missed, tie, and inconclusive', () => {
    expect(crossFileCase).toBeDefined();
    const benchmarkCase = crossFileCase!;
    const category = suite.categories.find((entry) => entry.id === 'cross_file_debug');
    expect(category).toBeDefined();

    const makeComparison = (baseline: number | null, pipeline: number | null): BenchmarkScenarioComparison => ({
      scenario: {
        id: benchmarkCase.id,
        kind: 'cross_file_debug',
        name: benchmarkCase.title,
        query: benchmarkCase.prompt,
        taskType: benchmarkCase.taskType,
        primaryMetric: {
          name: 'file_hit_precision',
          status: 'measured',
          baseline,
          pipeline
        }
      },
      baseline: {
        mode: 'baseline',
        expectedFiles: benchmarkCase.expectedEvidence.files,
        returnedFiles: [],
        matchedFiles: [],
        itemCount: 0,
        metrics: {
          tokensSent: 100,
          retrievalLatencyMs: 10,
          timeToFirstUsefulAnswerMs: 10,
          fileHitPrecision: baseline,
          fileHitRecall: baseline,
          matchedFileCount: 0,
          returnedFileCount: 0,
          turnsToResolution: null,
          answerSpecificity: null
        }
      },
      pipeline: {
        mode: 'pipeline',
        expectedFiles: benchmarkCase.expectedEvidence.files,
        returnedFiles: [],
        matchedFiles: [],
        itemCount: 0,
        traceId: 'trace-1',
        metrics: {
          tokensSent: 50,
          retrievalLatencyMs: 8,
          timeToFirstUsefulAnswerMs: 8,
          fileHitPrecision: pipeline,
          fileHitRecall: pipeline,
          matchedFileCount: 0,
          returnedFileCount: 0,
          turnsToResolution: null,
          answerSpecificity: null
        }
      },
      deltas: {
        tokensSent: -50,
        retrievalLatencyMs: -2,
        timeToFirstUsefulAnswerMs: -2,
        fileHitPrecision: baseline === null || pipeline === null ? null : pipeline - baseline,
        fileHitRecall: baseline === null || pipeline === null ? null : pipeline - baseline
      }
    });

    expect(__runnerInternal.buildAssessment(makeComparison(0.4, 0.9), category!, benchmarkCase).winner).toBe('pipeline');
    expect(__runnerInternal.buildAssessment(makeComparison(0.4, 0.7), category!, benchmarkCase).targetMet).toBe(false);
    expect(__runnerInternal.buildAssessment(makeComparison(0.9, 0.4), category!, benchmarkCase).winner).toBe('baseline');
    expect(__runnerInternal.buildAssessment(makeComparison(0.8, 0.8), category!, benchmarkCase).winner).toBe('tie');
    expect(__runnerInternal.buildAssessment(makeComparison(null, null), category!, benchmarkCase).winner).toBe('inconclusive');
  });
});
