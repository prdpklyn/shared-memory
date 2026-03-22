import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/benchmark/runner.js', () => ({
  runBenchmarkSuite: vi.fn()
}));

import { runBenchmarkSuite } from '../../../src/benchmark/runner.js';
import { parseBenchmarkCliArgs, renderBenchmarkHelp, runBenchmarkCli } from '../../../src/benchmark/main.js';

const runBenchmarkSuiteMock = vi.mocked(runBenchmarkSuite);
const tempDirs: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  runBenchmarkSuiteMock.mockReset();

  for (const directory of tempDirs) {
    rmSync(directory, { recursive: true, force: true });
  }
  tempDirs.length = 0;
});

describe('benchmark CLI parsing', () => {
  it('parses benchmark runner arguments', () => {
    const parsed = parseBenchmarkCliArgs([
      '--suite', 'benchmarks/fixtures/community-core-suite.example.json',
      '--case', 'cross-file-debug-01',
      '--case', 'follow-up-01',
      '--format', 'json',
      '--output', 'benchmarks/reports/out.json',
      '--status', 'final'
    ]);

    expect(parsed.suitePath).toContain('community-core-suite.example.json');
    expect(parsed.caseIds).toEqual(['cross-file-debug-01', 'follow-up-01']);
    expect(parsed.format).toBe('json');
    expect(parsed.outputPath).toBe('benchmarks/reports/out.json');
    expect(parsed.reportStatus).toBe('final');
  });

  it('rejects invalid option values and renders help text', () => {
    expect(() => parseBenchmarkCliArgs(['--unknown'])).toThrow(/Unknown argument/);
    expect(() => parseBenchmarkCliArgs(['--format', 'yaml'])).toThrow(/Unsupported format/);
    expect(() => parseBenchmarkCliArgs(['--status', 'broken'])).toThrow(/Unsupported report status/);
    expect(() => parseBenchmarkCliArgs(['--suite'])).toThrow(/--suite requires a value/);
    expect(renderBenchmarkHelp()).toContain('Usage: node dist/src/benchmark/main.js');
  });
});

describe('benchmark CLI execution', () => {
  it('prints help without invoking the runner', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await runBenchmarkCli(['--help']);

    expect(runBenchmarkSuiteMock).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Usage: node dist/src/benchmark/main.js'));
  });

  it('writes JSON output and sends rendered content to stdout', async () => {
    const outputRoot = mkdtempSync(join(tmpdir(), 'benchmark-main-test-'));
    tempDirs.push(outputRoot);
    const outputPath = join(outputRoot, 'report.json');
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

    runBenchmarkSuiteMock.mockResolvedValue({
      suite: {
        schemaVersion: '1.0',
        suiteId: 'suite',
        version: '0.1.0',
        label: 'Suite',
        description: 'desc',
        status: 'draft',
        modes: ['baseline', 'pipeline'],
        categories: [],
        cases: []
      },
      comparisons: [],
      report: {
        schemaVersion: '1.0',
        reportId: 'report-1',
        status: 'draft',
        suite: {
          suiteId: 'suite',
          suiteVersion: '0.1.0',
          label: 'Suite'
        },
        generatedAt: '2026-03-22T12:00:00.000Z',
        runner: {
          name: 'runner',
          version: '1.0.0',
          kind: 'synthetic'
        },
        environment: {
          repository: 'repo',
          commitSha: 'sha',
          provider: 'local',
          nodeVersion: 'v24.0.0',
          notes: []
        },
        modes: {
          baseline: {
            description: 'base',
            usesPackContext: false
          },
          pipeline: {
            description: 'pipe',
            usesPackContext: true
          }
        },
        cases: [],
        aggregates: {
          overall: {
            casesCompleted: 0,
            pipelineWins: 0,
            baselineWins: 0,
            ties: 0,
            inconclusive: 0
          },
          metrics: {}
        },
        manualReview: {
          rubricVersion: '1.0',
          reviewedCases: []
        }
      },
      markdown: '# Benchmark Report'
    });

    await runBenchmarkCli([
      '--format', 'json',
      '--output', outputPath,
      '--case', 'cross-file-debug-01'
    ]);

    expect(runBenchmarkSuiteMock).toHaveBeenCalledWith({
      suitePath: undefined,
      caseIds: ['cross-file-debug-01'],
      reportStatus: 'draft'
    });
    expect(stdoutSpy).toHaveBeenCalled();
    expect(existsSync(outputPath)).toBe(true);
    expect(readFileSync(outputPath, 'utf8')).toContain('"reportId": "report-1"');
  });
});
