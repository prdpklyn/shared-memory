import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const taskTypeSchema = z.enum(['bug_fix', 'architecture', 'follow_up', 'exploration', 'general']);
const scopeSchema = z.object({
  level: z.enum(['global', 'project', 'session']),
  projectId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional()
});

const suiteSchema = z.object({
  schemaVersion: z.string().min(1),
  suiteId: z.string().min(1),
  version: z.string().min(1),
  label: z.string().min(1),
  description: z.string().min(1),
  status: z.enum(['example', 'draft', 'stable']),
  modes: z.array(z.enum(['baseline', 'pipeline'])).min(2),
  categories: z.array(
    z.object({
      id: z.string().min(1),
      taskType: taskTypeSchema,
      primaryMetric: z.enum([
        'turnsToResolution',
        'fileHitPrecision',
        'answerSpecificity',
        'tokensSentRatioVsBaseline',
        'timeToFirstUsefulAnswerMs'
      ]),
      target: z.object({
        operator: z.enum(['lte', 'gte']),
        value: z.number(),
        unit: z.enum(['turns', 'ratio', 'score_5', 'ms'])
      })
    })
  ).min(1),
  cases: z.array(
    z.object({
      id: z.string().min(1),
      category: z.string().min(1),
      taskType: taskTypeSchema,
      scope: scopeSchema,
      title: z.string().min(1),
      prompt: z.string().min(1),
      expectedEvidence: z.object({
        files: z.array(z.string().min(1)).min(1),
        concepts: z.array(z.string().min(1)).min(1)
      })
    })
  ).min(1)
});

const metricValueSchema = z.object({
  turnsToResolution: z.number().nonnegative().optional(),
  fileHitPrecision: z.number().min(0).max(1).optional(),
  fileHitRecall: z.number().min(0).max(1).optional(),
  answerSpecificity: z.number().min(1).max(5).optional(),
  tokensSent: z.number().nonnegative().optional(),
  tokensSentRatioVsBaseline: z.number().nonnegative().optional(),
  timeToFirstUsefulAnswerMs: z.number().nonnegative().optional(),
  retrievalLatencyMs: z.number().nonnegative().optional(),
  wallClockMs: z.number().nonnegative().optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one metric is required.'
});

const reportCaseResultSchema = z.object({
  status: z.enum(['completed', 'failed', 'skipped']),
  metrics: metricValueSchema.optional(),
  notes: z.array(z.string()),
  traceIds: z.array(z.string())
});

const reportSchema = z.object({
  schemaVersion: z.string().min(1),
  reportId: z.string().min(1),
  status: z.enum(['sample', 'draft', 'final']),
  suite: z.object({
    suiteId: z.string().min(1),
    suiteVersion: z.string().min(1),
    label: z.string().min(1)
  }),
  generatedAt: z.string().datetime(),
  runner: z.object({
    name: z.string().min(1),
    version: z.string().min(1),
    kind: z.string().min(1)
  }),
  environment: z.object({
    repository: z.string().min(1),
    commitSha: z.string().min(1),
    provider: z.string().min(1),
    nodeVersion: z.string().min(1),
    notes: z.array(z.string())
  }),
  modes: z.object({
    baseline: z.object({
      description: z.string().min(1),
      usesPackContext: z.boolean()
    }),
    pipeline: z.object({
      description: z.string().min(1),
      usesPackContext: z.boolean()
    })
  }),
  cases: z.array(
    z.object({
      caseId: z.string().min(1),
      taskType: taskTypeSchema,
      category: z.string().min(1),
      results: z.object({
        baseline: reportCaseResultSchema,
        pipeline: reportCaseResultSchema
      }),
      assessment: z.object({
        winner: z.enum(['baseline', 'pipeline', 'tie', 'inconclusive']),
        targetMet: z.boolean(),
        summary: z.string().min(1)
      })
    })
  ).min(1),
  aggregates: z.object({
    overall: z.object({
      casesCompleted: z.number().int().nonnegative(),
      pipelineWins: z.number().int().nonnegative(),
      baselineWins: z.number().int().nonnegative(),
      ties: z.number().int().nonnegative(),
      inconclusive: z.number().int().nonnegative()
    }),
    metrics: z.record(
      z.string(),
      z.object({
        baseline: z.number(),
        pipeline: z.number(),
        direction: z.enum(['lower_is_better', 'higher_is_better'])
      })
    )
  }),
  manualReview: z.object({
    rubricVersion: z.string().min(1),
    reviewedCases: z.array(
      z.object({
        caseId: z.string().min(1),
        reviewer: z.string().min(1),
        scores: z.object({
          answerSpecificity: z.number().min(1).max(5)
        }),
        notes: z.string().min(1)
      })
    )
  })
});

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8'));
}

describe('benchmark doc artifacts', () => {
  it('keeps suite metadata and sample report structurally valid and consistent', () => {
    const suite = suiteSchema.parse(readJson('benchmarks/fixtures/community-core-suite.example.json'));
    const report = reportSchema.parse(readJson('benchmarks/reports/sample-report.json'));

    expect(report.suite.suiteId).toBe(suite.suiteId);
    expect(report.suite.suiteVersion).toBe(suite.version);

    const caseIds = new Set(suite.cases.map((entry) => entry.id));
    const categoryIds = new Set(suite.categories.map((entry) => entry.id));

    expect(caseIds.size).toBe(suite.cases.length);
    expect(categoryIds.size).toBe(suite.categories.length);

    for (const benchmarkCase of suite.cases) {
      if (benchmarkCase.scope.level === 'project' || benchmarkCase.scope.level === 'session') {
        expect(benchmarkCase.scope.projectId).toBeDefined();
      }
      if (benchmarkCase.scope.level === 'session') {
        expect(benchmarkCase.scope.sessionId).toBeDefined();
      }
      expect(categoryIds.has(benchmarkCase.category)).toBe(true);
    }

    for (const reportCase of report.cases) {
      expect(caseIds.has(reportCase.caseId)).toBe(true);
      expect(categoryIds.has(reportCase.category)).toBe(true);
    }

    expect(report.modes.baseline.usesPackContext).toBe(false);
    expect(report.modes.pipeline.usesPackContext).toBe(true);
    expect(report.environment.notes.some((note) => note.includes('sample'))).toBe(true);
  });
});
