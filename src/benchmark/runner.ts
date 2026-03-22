import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';

import { v4 as uuidv4 } from 'uuid';

import { LocalDeterministicLLMClient } from '../mcp/local-llm-client.js';
import { MemoryRuntime } from '../mcp/runtime.js';
import { RetrievalBenchmarkHarness } from './harness.js';
import {
  benchmarkReportSchema,
  loadBenchmarkSuite,
  type BenchmarkCaseDefinition,
  type BenchmarkCategoryDefinition,
  type BenchmarkReport,
  type BenchmarkReportCaseResult,
  type BenchmarkReportMetricValue,
  type BenchmarkSuiteMetadata
} from './contracts.js';
import { renderBenchmarkMarkdown } from './report.js';
import type {
  BenchmarkScenario,
  BenchmarkScenarioComparison,
  BenchmarkScenarioKind
} from './types.js';

export type BenchmarkRunnerOptions = {
  suitePath?: string;
  caseIds?: string[];
  reportStatus?: 'sample' | 'draft' | 'final';
  nowProvider?: () => Date;
};

export type BenchmarkExecutionResult = {
  suite: BenchmarkSuiteMetadata;
  comparisons: BenchmarkScenarioComparison[];
  report: BenchmarkReport;
  markdown: string;
};

type MaterializedFixture = {
  root: string;
  projectId: string;
  caseDefinition: BenchmarkCaseDefinition;
  knowledgeFiles: string[];
  relevantFiles: string[];
  cleanup: () => void;
};

const DEFAULT_SUITE_PATH = 'benchmarks/fixtures/community-core-suite.example.json';
const RUNNER_NAME = 'community-benchmark-runner';
const RUNNER_VERSION = '1.0.0';

const CATEGORY_TO_KIND: Record<string, BenchmarkScenarioKind> = {
  bug_fix: 'bug_fix',
  cross_file_debug: 'cross_file_debug',
  architecture_question: 'architecture_question',
  follow_up: 'follow_up_task',
  cold_start: 'cold_start'
};

const TOKEN_BUDGET_BY_KIND: Record<BenchmarkScenarioKind, number> = {
  bug_fix: 650,
  cross_file_debug: 750,
  architecture_question: 900,
  follow_up_task: 320,
  cold_start: 600
};

const METRIC_DIRECTION: Record<BenchmarkCategoryDefinition['primaryMetric'], 'lower_is_better' | 'higher_is_better'> = {
  turnsToResolution: 'lower_is_better',
  fileHitPrecision: 'higher_is_better',
  answerSpecificity: 'higher_is_better',
  tokensSentRatioVsBaseline: 'lower_is_better',
  timeToFirstUsefulAnswerMs: 'lower_is_better'
};

function normalizeList(values: readonly string[]): string[] {
  return [...new Set(values
    .map((value) => value.trim())
    .filter((value) => value.length > 0))]
    .sort((left, right) => left.localeCompare(right));
}

function toIdentifier(filePath: string): string {
  const base = basename(filePath).replace(/\.[^.]+$/, '');
  const cleaned = base.replace(/[^a-zA-Z0-9]+(.)/g, (_, group: string) => group.toUpperCase());
  const identifier = cleaned.replace(/^[^a-zA-Z_]+/, '');
  return identifier.length > 0 ? identifier : 'fixtureModule';
}

function isCodeFile(filePath: string): boolean {
  return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(extname(filePath).toLowerCase());
}

function isConventionFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  return [
    'CLAUDE.md',
    'AGENTS.md',
    'CODEX.md',
    '.cursorrules',
    '.clinerules',
    '.windsurfrules',
    '.github/copilot-instructions.md'
  ].includes(normalized);
}

function relativeImport(from: string, to: string): string {
  const raw = relative(dirname(from), to).replace(/\\/g, '/').replace(/\.[^.]+$/, '');
  return raw.startsWith('.') ? raw : `./${raw}`;
}

function buildConventionContent(caseDefinition: BenchmarkCaseDefinition): string {
  return [
    '# Benchmark rules',
    '',
    `Task: ${caseDefinition.title}`,
    '',
    '## Required evidence',
    ...caseDefinition.expectedEvidence.concepts.map((concept) => `- ${concept}`),
    '',
    '## Working style',
    '- Prefer the expected files before unrelated modules.',
    '- Keep answers grounded in concrete file evidence.'
  ].join('\n');
}

function buildMarkdownFixture(filePath: string, caseDefinition: BenchmarkCaseDefinition): string {
  return [
    `# ${caseDefinition.title}`,
    '',
    caseDefinition.prompt,
    '',
    '## Concepts',
    ...caseDefinition.expectedEvidence.concepts.map((concept) => `- ${concept}`),
    '',
    `## File anchor`,
    `This document reinforces ${filePath}.`
  ].join('\n');
}

function buildCodeFixture(
  filePath: string,
  caseDefinition: BenchmarkCaseDefinition,
  neighbors: readonly string[]
): string {
  const codeNeighbors = neighbors
    .filter((candidate) => isCodeFile(candidate))
    .slice(0, 2);
  const imports = codeNeighbors
    .map((candidate) => `import { ${toIdentifier(candidate)}Fixture } from '${relativeImport(filePath, candidate)}';`);
  const identifier = toIdentifier(filePath);

  return [
    ...imports,
    '',
    `// ${caseDefinition.title}`,
    ...caseDefinition.expectedEvidence.concepts.map((concept) => `// ${concept}`),
    `export const ${identifier}Fixture = {`,
    `  file: ${JSON.stringify(filePath)},`,
    `  title: ${JSON.stringify(caseDefinition.title)},`,
    `  prompt: ${JSON.stringify(caseDefinition.prompt)},`,
    `  concepts: ${JSON.stringify(caseDefinition.expectedEvidence.concepts)}`,
    '};',
    '',
    `export function ${identifier}Context() {`,
    imports.length > 0
      ? `  return [${codeNeighbors.map((candidate) => `${toIdentifier(candidate)}Fixture.file`).join(', ')}];`
      : `  return ${JSON.stringify(caseDefinition.expectedEvidence.concepts.join(' | '))};`,
    '}'
  ].join('\n');
}

function buildRelevantFileContent(
  filePath: string,
  caseDefinition: BenchmarkCaseDefinition,
  relevantFiles: readonly string[]
): string {
  if (isConventionFile(filePath)) {
    return buildConventionContent(caseDefinition);
  }

  if (isCodeFile(filePath)) {
    const neighbors = relevantFiles.filter((candidate) => candidate !== filePath);
    return buildCodeFixture(filePath, caseDefinition, neighbors);
  }

  return buildMarkdownFixture(filePath, caseDefinition);
}

function buildNoiseFiles(caseDefinition: BenchmarkCaseDefinition): Array<{ path: string; content: string }> {
  const suffix = caseDefinition.id.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  return [
    {
      path: `src/noise/${suffix}-billing.ts`,
      content: [
        '// unrelated billing flow',
        'export const billingNoise = {',
        "  topic: 'billing invoices',",
        "  note: 'This module is intentionally irrelevant to the benchmark prompt.'",
        '};'
      ].join('\n')
    },
    {
      path: `docs/noise/${suffix}-notes.md`,
      content: [
        '# Unrelated notes',
        '',
        'This markdown file discusses dashboard theming, release email copy, and billing support macros.'
      ].join('\n')
    }
  ];
}

function buildFollowUpHistory(caseDefinition: BenchmarkCaseDefinition): { path: string; content: string } {
  const repeated = Array.from(
    { length: 10 },
    () => `${caseDefinition.prompt} :: ${caseDefinition.expectedEvidence.concepts.join(', ')}`
  );

  return {
    path: `docs/history/${caseDefinition.id}.md`,
    content: [
      `# ${caseDefinition.title} history`,
      '',
      ...repeated
    ].join('\n')
  };
}

function materializeFixture(caseDefinition: BenchmarkCaseDefinition): MaterializedFixture {
  const projectId = caseDefinition.scope.projectId ?? `benchmark-${caseDefinition.id}`;
  const root = mkdtempSync(join(tmpdir(), `benchmark-${caseDefinition.id}-`));
  const relevantFiles = normalizeList(caseDefinition.expectedEvidence.files);
  const knowledgeFiles = [...relevantFiles];
  const generatedFiles = new Map<string, string>();

  generatedFiles.set('package.json', JSON.stringify({ name: projectId, private: true }, null, 2));

  if (!generatedFiles.has('CODEX.md')) {
    generatedFiles.set('CODEX.md', buildConventionContent(caseDefinition));
  }

  for (const filePath of relevantFiles) {
    generatedFiles.set(filePath, buildRelevantFileContent(filePath, caseDefinition, relevantFiles));
  }

  for (const noiseFile of buildNoiseFiles(caseDefinition)) {
    if (generatedFiles.has(noiseFile.path)) {
      continue;
    }
    generatedFiles.set(noiseFile.path, noiseFile.content);
    knowledgeFiles.push(noiseFile.path);
  }

  if (caseDefinition.category === 'follow_up' && caseDefinition.scope.level === 'session') {
    const history = buildFollowUpHistory(caseDefinition);
    generatedFiles.set(history.path, history.content);
    knowledgeFiles.push(history.path);
  }

  for (const [filePath, content] of generatedFiles.entries()) {
    const absolutePath = join(root, filePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, 'utf8');
  }

  return {
    root,
    projectId,
    caseDefinition,
    knowledgeFiles: normalizeList(knowledgeFiles.filter((filePath) => !isConventionFile(filePath))),
    relevantFiles,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
    }
  };
}

function wrapKnowledgeDocument(filePath: string, content: string): string {
  const language = extname(filePath).replace(/^\./, '') || 'text';
  return [
    `# ${filePath}`,
    '',
    `\`\`\`${language}`,
    content,
    '```'
  ].join('\n');
}

async function seedRuntime(
  runtime: MemoryRuntime,
  fixture: MaterializedFixture
): Promise<void> {
  const scope = fixture.caseDefinition.scope;

  for (const filePath of fixture.knowledgeFiles) {
    const absolutePath = join(fixture.root, filePath);
    const content = readFileSync(absolutePath, 'utf8');
    await runtime.ingestKnowledge({
      content: wrapKnowledgeDocument(filePath, content),
      source: filePath,
      scope
    });
  }

  if (scope.projectId !== undefined) {
    await runtime.ingestProject({
      projectName: fixture.caseDefinition.title,
      update: {
        category: fixture.caseDefinition.category,
        prompt: fixture.caseDefinition.prompt,
        concepts: fixture.caseDefinition.expectedEvidence.concepts,
        expectedFiles: fixture.caseDefinition.expectedEvidence.files
      },
      scope: {
        level: 'project',
        projectId: scope.projectId
      }
    });
  }

  if (fixture.caseDefinition.category === 'follow_up' && scope.projectId !== undefined) {
    await runtime.ingestKnowledge({
      content: [
        `# ${fixture.caseDefinition.title} follow-up context`,
        '',
        fixture.caseDefinition.prompt,
        '',
        '## Concepts',
        ...fixture.caseDefinition.expectedEvidence.concepts.map((concept) => `- ${concept}`)
      ].join('\n'),
      source: `docs/follow-up/${fixture.caseDefinition.id}.md`,
      scope: {
        level: 'project',
        projectId: scope.projectId
      }
    });
  }

  await runtime.runCompressionPasses(Math.max(4, fixture.knowledgeFiles.length * 2));

  if (fixture.caseDefinition.category === 'follow_up' && scope.level === 'session') {
    runtime.logAction({
      actionType: 'read',
      files: fixture.relevantFiles,
      topic: fixture.caseDefinition.title,
      importance: 0.8,
      scope
    });
    runtime.logAction({
      actionType: 'decision',
      files: fixture.relevantFiles,
      topic: fixture.caseDefinition.title,
      importance: 0.95,
      outcome: fixture.caseDefinition.expectedEvidence.concepts.join('; '),
      scope
    });
  }
}

function resolveScenarioKind(categoryId: string): BenchmarkScenarioKind {
  const kind = CATEGORY_TO_KIND[categoryId];
  if (kind === undefined) {
    throw new Error(`Unsupported benchmark category: ${categoryId}`);
  }

  return kind;
}

function getCategoryDefinition(
  suite: BenchmarkSuiteMetadata,
  categoryId: string
): BenchmarkCategoryDefinition {
  const category = suite.categories.find((entry) => entry.id === categoryId);
  if (!category) {
    throw new Error(`Unknown category in suite metadata: ${categoryId}`);
  }

  return category;
}

function createScenario(
  caseDefinition: BenchmarkCaseDefinition
): BenchmarkScenario<MemoryRuntime> {
  const kind = resolveScenarioKind(caseDefinition.category);
  return {
    id: caseDefinition.id,
    kind,
    name: caseDefinition.title,
    query: caseDefinition.prompt,
    taskType: caseDefinition.taskType,
    scope: caseDefinition.scope,
    tokenBudget: TOKEN_BUDGET_BY_KIND[kind],
    expectedFiles: caseDefinition.expectedEvidence.files
  };
}

function buildModeResult(
  comparison: BenchmarkScenarioComparison,
  mode: 'baseline' | 'pipeline',
  caseDefinition: BenchmarkCaseDefinition
): BenchmarkReportCaseResult {
  const run = mode === 'baseline' ? comparison.baseline : comparison.pipeline;
  const baselineTokenDenominator = comparison.baseline.metrics.tokensSent > 0
    ? comparison.baseline.metrics.tokensSent
    : (
        caseDefinition.category === 'follow_up'
          ? estimateManualBaselineTokens(caseDefinition)
          : 0
      );
  const metrics: BenchmarkReportMetricValue = {
    tokensSent: run.metrics.tokensSent,
    retrievalLatencyMs: run.metrics.retrievalLatencyMs,
    timeToFirstUsefulAnswerMs: run.metrics.timeToFirstUsefulAnswerMs
  };

  if (run.metrics.fileHitPrecision !== null) {
    metrics.fileHitPrecision = run.metrics.fileHitPrecision;
  }

  if (run.metrics.fileHitRecall !== null) {
    metrics.fileHitRecall = run.metrics.fileHitRecall;
  }

  if (mode === 'pipeline' && baselineTokenDenominator > 0) {
    metrics.tokensSentRatioVsBaseline = run.metrics.tokensSent / baselineTokenDenominator;
  }

  if (run.metrics.turnsToResolution !== null) {
    metrics.turnsToResolution = run.metrics.turnsToResolution;
  }

  if (run.metrics.answerSpecificity !== null) {
    metrics.answerSpecificity = run.metrics.answerSpecificity;
  }

  const notes = [
    `${run.matchedFiles.length}/${Math.max(1, run.returnedFiles.length)} surfaced files matched expected evidence.`,
    `${run.itemCount} items were returned.`
  ];

  if (caseDefinition.category === 'follow_up' && comparison.baseline.metrics.tokensSent === 0) {
    notes.push('Baseline retrieval returned no session memory; follow-up token ratio uses a conservative manual resend proxy.');
  }

  if (mode === 'pipeline' && run.traceId) {
    notes.push(`Captured traceId ${run.traceId}.`);
  }

  return {
    status: 'completed',
    metrics,
    notes,
    traceIds: run.traceId === undefined ? [] : [run.traceId]
  };
}

function getPrimaryMetricValue(
  comparison: BenchmarkScenarioComparison,
  category: BenchmarkCategoryDefinition,
  caseDefinition: BenchmarkCaseDefinition,
  mode: 'baseline' | 'pipeline'
): number | null {
  const run = mode === 'baseline' ? comparison.baseline : comparison.pipeline;

  switch (category.primaryMetric) {
    case 'turnsToResolution':
      return run.metrics.turnsToResolution;
    case 'fileHitPrecision':
      return run.metrics.fileHitPrecision;
    case 'answerSpecificity':
      return run.metrics.answerSpecificity;
    case 'tokensSentRatioVsBaseline':
      if (mode === 'baseline') {
        return 1;
      }

      if (comparison.baseline.metrics.tokensSent > 0) {
        return run.metrics.tokensSent / comparison.baseline.metrics.tokensSent;
      }

      return caseDefinition.category === 'follow_up'
        ? run.metrics.tokensSent / estimateManualBaselineTokens(caseDefinition)
        : null;
    case 'timeToFirstUsefulAnswerMs':
      return run.metrics.timeToFirstUsefulAnswerMs;
  }
}

function compareMetricValues(
  left: number,
  right: number,
  direction: 'lower_is_better' | 'higher_is_better'
): 'baseline' | 'pipeline' | 'tie' {
  if (left === right) {
    return 'tie';
  }

  if (direction === 'lower_is_better') {
    return right < left ? 'pipeline' : 'baseline';
  }

  return right > left ? 'pipeline' : 'baseline';
}

function evaluateTarget(
  value: number,
  target: BenchmarkCategoryDefinition['target']
): boolean {
  return target.operator === 'lte'
    ? value <= target.value
    : value >= target.value;
}

function formatTarget(category: BenchmarkCategoryDefinition): string {
  const symbol = category.target.operator === 'lte' ? '<=' : '>=';
  return `${symbol} ${category.target.value} ${category.target.unit}`;
}

function buildAssessment(
  comparison: BenchmarkScenarioComparison,
  category: BenchmarkCategoryDefinition,
  caseDefinition: BenchmarkCaseDefinition
): {
  winner: 'baseline' | 'pipeline' | 'tie' | 'inconclusive';
  targetMet: boolean;
  summary: string;
} {
  const baselineValue = getPrimaryMetricValue(comparison, category, caseDefinition, 'baseline');
  const pipelineValue = getPrimaryMetricValue(comparison, category, caseDefinition, 'pipeline');

  if (baselineValue === null || pipelineValue === null) {
    return {
      winner: 'inconclusive',
      targetMet: false,
      summary: `Primary metric ${category.primaryMetric} still requires manual review or was not emitted by this runner.`
    };
  }

  const direction = METRIC_DIRECTION[category.primaryMetric];
  const winner = compareMetricValues(baselineValue, pipelineValue, direction);
  const pipelineTargetMet = evaluateTarget(pipelineValue, category.target);

  if (winner === 'pipeline' && pipelineTargetMet) {
    return {
      winner,
      targetMet: true,
      summary: `Pipeline met the ${formatTarget(category)} target for ${category.primaryMetric}.`
    };
  }

  if (winner === 'pipeline') {
    return {
      winner,
      targetMet: false,
      summary: `Pipeline improved ${category.primaryMetric} but missed the ${formatTarget(category)} target.`
    };
  }

  if (winner === 'baseline') {
    return {
      winner,
      targetMet: false,
      summary: `Baseline outperformed pipeline on ${category.primaryMetric}; pipeline missed the ${formatTarget(category)} target.`
    };
  }

  return {
    winner,
    targetMet: pipelineTargetMet,
    summary: `Baseline and pipeline tied on ${category.primaryMetric}.`
  };
}

function average(values: Array<number | null>): number | null {
  const filtered = values.filter((value): value is number => value !== null && Number.isFinite(value));
  if (filtered.length === 0) {
    return null;
  }

  return filtered.reduce((sum, value) => sum + value, 0) / filtered.length;
}

function estimateManualBaselineTokens(caseDefinition: BenchmarkCaseDefinition): number {
  const serialized = [
    caseDefinition.prompt,
    ...caseDefinition.expectedEvidence.files,
    ...caseDefinition.expectedEvidence.concepts
  ].join('\n');

  return Math.max(1, Math.ceil(serialized.length / 4));
}

function buildAggregates(
  suite: BenchmarkSuiteMetadata,
  comparisons: BenchmarkScenarioComparison[]
): BenchmarkReport['aggregates'] {
  let pipelineWins = 0;
  let baselineWins = 0;
  let ties = 0;
  let inconclusive = 0;

  const metrics: BenchmarkReport['aggregates']['metrics'] = {};

  for (const comparison of comparisons) {
    const caseDefinition = suite.cases.find((entry) => entry.id === comparison.scenario.id);
    if (!caseDefinition) {
      continue;
    }

    const category = getCategoryDefinition(suite, caseDefinition.category);
    const assessment = buildAssessment(comparison, category, caseDefinition);
    switch (assessment.winner) {
      case 'pipeline':
        pipelineWins += 1;
        break;
      case 'baseline':
        baselineWins += 1;
        break;
      case 'tie':
        ties += 1;
        break;
      case 'inconclusive':
        inconclusive += 1;
        break;
    }
  }

  for (const category of suite.categories) {
    const matching = comparisons.filter((comparison) => {
      const caseDefinition = suite.cases.find((entry) => entry.id === comparison.scenario.id);
      return caseDefinition?.category === category.id;
    });

    const baselineAverage = average(matching.map((comparison) => {
      const caseDefinition = suite.cases.find((entry) => entry.id === comparison.scenario.id);
      return caseDefinition === undefined ? null : getPrimaryMetricValue(comparison, category, caseDefinition, 'baseline');
    }));
    const pipelineAverage = average(matching.map((comparison) => {
      const caseDefinition = suite.cases.find((entry) => entry.id === comparison.scenario.id);
      return caseDefinition === undefined ? null : getPrimaryMetricValue(comparison, category, caseDefinition, 'pipeline');
    }));

    if (baselineAverage === null || pipelineAverage === null) {
      continue;
    }

    metrics[category.primaryMetric] = {
      baseline: baselineAverage,
      pipeline: pipelineAverage,
      direction: METRIC_DIRECTION[category.primaryMetric]
    };
  }

  return {
    overall: {
      casesCompleted: comparisons.length,
      pipelineWins,
      baselineWins,
      ties,
      inconclusive
    },
    metrics
  };
}

function mapComparisonsToReportCases(
  suite: BenchmarkSuiteMetadata,
  comparisons: BenchmarkScenarioComparison[]
): BenchmarkReport['cases'] {
  return comparisons.map((comparison) => {
    const caseDefinition = suite.cases.find((entry) => entry.id === comparison.scenario.id);
    if (!caseDefinition) {
      throw new Error(`Missing suite case definition for ${comparison.scenario.id}`);
    }
    const category = getCategoryDefinition(suite, caseDefinition.category);

    return {
      caseId: comparison.scenario.id,
      taskType: comparison.scenario.taskType,
      category: category.id,
      results: {
        baseline: buildModeResult(comparison, 'baseline', caseDefinition),
        pipeline: buildModeResult(comparison, 'pipeline', caseDefinition)
      },
      assessment: buildAssessment(comparison, category, caseDefinition)
    };
  });
}

function buildReport(
  suite: BenchmarkSuiteMetadata,
  comparisons: BenchmarkScenarioComparison[],
  nowProvider: () => Date,
  status: 'sample' | 'draft' | 'final'
): BenchmarkReport {
  const generatedAt = nowProvider().toISOString();
  const report: BenchmarkReport = {
    schemaVersion: suite.schemaVersion,
    reportId: `${suite.suiteId}-${uuidv4()}`,
    status,
    suite: {
      suiteId: suite.suiteId,
      suiteVersion: suite.version,
      label: suite.label
    },
    generatedAt,
    runner: {
      name: RUNNER_NAME,
      version: RUNNER_VERSION,
      kind: 'synthetic-fixture'
    },
    environment: {
      repository: basename(resolve(process.cwd())),
      commitSha: process.env.GIT_COMMIT_SHA ?? 'working-tree',
      provider: 'local',
      nodeVersion: process.version,
      notes: [
        'Synthetic fixture roots were generated from suite metadata to keep runs isolated.',
        'The runner uses the local deterministic LLM client and an in-memory SQLite database.',
        'turnsToResolution and answerSpecificity remain manual-review metrics in this runner version.'
      ]
    },
    modes: {
      baseline: {
        description: 'Retrieval-oriented path without unified multi-source packing.',
        usesPackContext: false
      },
      pipeline: {
        description: 'Unified context pipeline using memory.pack_context and trace inspection.',
        usesPackContext: true
      }
    },
    cases: mapComparisonsToReportCases(suite, comparisons),
    aggregates: buildAggregates(suite, comparisons),
    manualReview: {
      rubricVersion: '1.0',
      reviewedCases: []
    }
  };

  return benchmarkReportSchema.parse(report);
}

async function executeCase(
  suite: BenchmarkSuiteMetadata,
  caseDefinition: BenchmarkCaseDefinition
): Promise<BenchmarkScenarioComparison> {
  const fixture = materializeFixture(caseDefinition);
  const scenario = createScenario(caseDefinition);

  try {
    const harness = new RetrievalBenchmarkHarness<MemoryRuntime>({
      createRuntime: () => new MemoryRuntime({
        dbPath: ':memory:',
        llmClient: new LocalDeterministicLLMClient({ embeddingDimensions: 1536 }),
        projectRoot: fixture.root,
        projectId: fixture.projectId
      })
    });

    return await harness.compareScenario({
      ...scenario,
      scope: {
        level: caseDefinition.scope.level,
        projectId: caseDefinition.scope.projectId ?? fixture.projectId,
        sessionId: caseDefinition.scope.sessionId
      },
      setup: async (runtime) => seedRuntime(runtime, fixture)
    });
  } finally {
    fixture.cleanup();
  }
}

export async function runBenchmarkSuite(
  options: BenchmarkRunnerOptions = {}
): Promise<BenchmarkExecutionResult> {
  const suite = loadBenchmarkSuite(options.suitePath ?? DEFAULT_SUITE_PATH);
  const nowProvider = options.nowProvider ?? (() => new Date());
  const requestedIds = normalizeList(options.caseIds ?? []);
  const missingIds = requestedIds.filter((id) => !suite.cases.some((entry) => entry.id === id));
  if (missingIds.length > 0) {
    throw new Error(`Unknown benchmark case ids: ${missingIds.join(', ')}`);
  }

  const selectedCases = requestedIds.length === 0
    ? suite.cases
    : suite.cases.filter((entry) => requestedIds.includes(entry.id));

  if (selectedCases.length === 0) {
    throw new Error('No benchmark cases matched the requested filter.');
  }

  const comparisons: BenchmarkScenarioComparison[] = [];
  for (const caseDefinition of selectedCases) {
    comparisons.push(await executeCase(suite, caseDefinition));
  }

  const report = buildReport(suite, comparisons, nowProvider, options.reportStatus ?? 'draft');
  const markdown = renderBenchmarkMarkdown(report, suite);

  return {
    suite,
    comparisons,
    report,
    markdown
  };
}

export const __runnerInternal = Object.freeze({
  normalizeList,
  toIdentifier,
  isCodeFile,
  isConventionFile,
  relativeImport,
  buildConventionContent,
  buildMarkdownFixture,
  buildCodeFixture,
  buildRelevantFileContent,
  buildNoiseFiles,
  buildFollowUpHistory,
  estimateManualBaselineTokens,
  buildAssessment,
  materializeFixture
});
