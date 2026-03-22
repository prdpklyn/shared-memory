import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { loadBenchmarkSuite, parseBenchmarkReport } from '../../../src/benchmark/contracts.js';
import { renderBenchmarkMarkdown } from '../../../src/benchmark/report.js';

describe('benchmark report renderer', () => {
  it('renders markdown from the published report contract', () => {
    const suite = loadBenchmarkSuite('benchmarks/fixtures/community-core-suite.example.json');
    const report = parseBenchmarkReport(
      JSON.parse(readFileSync('benchmarks/reports/sample-report.json', 'utf8'))
    );

    const markdown = renderBenchmarkMarkdown(report, suite);

    expect(markdown).toContain('# Benchmark Report');
    expect(markdown).toContain('community-core-v1@0.1.0');
    expect(markdown).toContain('cross-file-debug-01');
    expect(markdown).toContain('Pipeline wins: 5');
  });

  it('falls back to assessment summaries when suite metadata is omitted', () => {
    const report = parseBenchmarkReport(
      JSON.parse(readFileSync('benchmarks/reports/sample-report.json', 'utf8'))
    );

    const markdown = renderBenchmarkMarkdown(report);

    expect(markdown).toContain('| bug-fix-01 | bug_fix | pipeline | met | Pipeline met the <=5 turns target. |');
    expect(markdown).toContain('## Notes');
  });
});
