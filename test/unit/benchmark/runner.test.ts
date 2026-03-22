import { describe, expect, it } from 'vitest';

import { runBenchmarkSuite } from '../../../src/benchmark/runner.js';

describe('benchmark runner', () => {
  it('loads suite metadata, executes filtered cases, and emits a valid report bundle', async () => {
    const result = await runBenchmarkSuite({
      suitePath: 'benchmarks/fixtures/community-core-suite.example.json',
      caseIds: ['cross-file-debug-01', 'follow-up-01'],
      reportStatus: 'draft',
      nowProvider: () => new Date('2026-03-22T12:00:00.000Z')
    });

    expect(result.suite.suiteId).toBe('community-core-v1');
    expect(result.report.status).toBe('draft');
    expect(result.report.generatedAt).toBe('2026-03-22T12:00:00.000Z');
    expect(result.report.cases).toHaveLength(2);
    expect(result.report.aggregates.overall.casesCompleted).toBe(2);
    expect(result.markdown).toContain('# Benchmark Report');
    expect(result.markdown).toContain('cross-file-debug-01');

    const crossFile = result.report.cases.find((entry) => entry.caseId === 'cross-file-debug-01');
    expect(crossFile?.results.pipeline.traceIds.length).toBe(1);
    expect(crossFile?.results.pipeline.metrics?.fileHitPrecision).toBeDefined();

    const followUp = result.report.cases.find((entry) => entry.caseId === 'follow-up-01');
    expect(followUp?.results.pipeline.metrics?.tokensSentRatioVsBaseline).toBeDefined();
  });

  it('fails fast when requested case ids do not exist', async () => {
    await expect(
      runBenchmarkSuite({
        suitePath: 'benchmarks/fixtures/community-core-suite.example.json',
        caseIds: ['missing-case-id']
      })
    ).rejects.toThrow(/Unknown benchmark case ids/);
  });
});
