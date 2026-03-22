import type {
  BenchmarkCaseDefinition,
  BenchmarkCategoryDefinition,
  BenchmarkReport,
  BenchmarkSuiteMetadata
} from './contracts.js';

function formatNumber(value: number | undefined, digits = 2): string {
  if (value === undefined || !Number.isFinite(value)) {
    return 'n/a';
  }

  return value.toFixed(digits);
}

function formatPercent(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return 'n/a';
  }

  return `${(value * 100).toFixed(1)}%`;
}

function getCategoryById(
  suite: BenchmarkSuiteMetadata,
  categoryId: string
): BenchmarkCategoryDefinition | undefined {
  return suite.categories.find((category) => category.id === categoryId);
}

function getCaseById(
  suite: BenchmarkSuiteMetadata,
  caseId: string
): BenchmarkCaseDefinition | undefined {
  return suite.cases.find((entry) => entry.id === caseId);
}

function describeMetricValue(caseId: string, report: BenchmarkReport, suite: BenchmarkSuiteMetadata): string {
  const reportCase = report.cases.find((entry) => entry.caseId === caseId);
  const caseDefinition = getCaseById(suite, caseId);
  if (!reportCase || !caseDefinition) {
    return 'n/a';
  }

  const category = getCategoryById(suite, reportCase.category);
  if (!category) {
    return 'n/a';
  }

  switch (category.primaryMetric) {
    case 'fileHitPrecision':
      return `${formatPercent(reportCase.results.baseline.metrics?.fileHitPrecision)} -> ${formatPercent(reportCase.results.pipeline.metrics?.fileHitPrecision)}`;
    case 'tokensSentRatioVsBaseline':
      return `${formatNumber(reportCase.results.pipeline.metrics?.tokensSentRatioVsBaseline)}x`;
    case 'timeToFirstUsefulAnswerMs':
      return `${formatNumber(reportCase.results.baseline.metrics?.timeToFirstUsefulAnswerMs, 0)}ms -> ${formatNumber(reportCase.results.pipeline.metrics?.timeToFirstUsefulAnswerMs, 0)}ms`;
    case 'turnsToResolution':
      return `${formatNumber(reportCase.results.baseline.metrics?.turnsToResolution)} -> ${formatNumber(reportCase.results.pipeline.metrics?.turnsToResolution)}`;
    case 'answerSpecificity':
      return `${formatNumber(reportCase.results.baseline.metrics?.answerSpecificity)} -> ${formatNumber(reportCase.results.pipeline.metrics?.answerSpecificity)}`;
  }
}

export function renderBenchmarkMarkdown(
  report: BenchmarkReport,
  suite?: BenchmarkSuiteMetadata
): string {
  const lines: string[] = [
    '# Benchmark Report',
    '',
    `Suite: ${report.suite.label} (${report.suite.suiteId}@${report.suite.suiteVersion})`,
    `Status: ${report.status}`,
    `Generated: ${report.generatedAt}`,
    `Runner: ${report.runner.name} ${report.runner.version} (${report.runner.kind})`,
    `Provider: ${report.environment.provider}`,
    '',
    '## Summary',
    '',
    `Completed cases: ${report.aggregates.overall.casesCompleted}`,
    `Pipeline wins: ${report.aggregates.overall.pipelineWins}`,
    `Baseline wins: ${report.aggregates.overall.baselineWins}`,
    `Ties: ${report.aggregates.overall.ties}`,
    `Inconclusive: ${report.aggregates.overall.inconclusive}`,
    ''
  ];

  if (Object.keys(report.aggregates.metrics).length > 0) {
    lines.push('## Aggregate Metrics', '');
    lines.push('| Metric | Baseline | Pipeline | Direction |');
    lines.push('|---|---:|---:|---|');

    for (const [metric, aggregate] of Object.entries(report.aggregates.metrics)) {
      lines.push(`| ${metric} | ${formatNumber(aggregate.baseline)} | ${formatNumber(aggregate.pipeline)} | ${aggregate.direction} |`);
    }

    lines.push('');
  }

  lines.push('## Cases', '', '| Case | Category | Winner | Target | Primary Metric |', '|---|---|---|---|---|');
  for (const benchmarkCase of report.cases) {
    const target = benchmarkCase.assessment.targetMet ? 'met' : 'not met';
    const primaryMetric = suite === undefined
      ? benchmarkCase.assessment.summary
      : describeMetricValue(benchmarkCase.caseId, report, suite);
    lines.push(`| ${benchmarkCase.caseId} | ${benchmarkCase.category} | ${benchmarkCase.assessment.winner} | ${target} | ${primaryMetric} |`);
  }

  const pendingManual = report.cases
    .filter((benchmarkCase) => benchmarkCase.assessment.winner === 'inconclusive')
    .map((benchmarkCase) => benchmarkCase.caseId);

  if (pendingManual.length > 0) {
    lines.push('', '## Manual Review Pending', '');
    for (const caseId of pendingManual) {
      lines.push(`- ${caseId}`);
    }
  }

  if (report.environment.notes.length > 0) {
    lines.push('', '## Notes', '');
    for (const note of report.environment.notes) {
      lines.push(`- ${note}`);
    }
  }

  return lines.join('\n');
}
