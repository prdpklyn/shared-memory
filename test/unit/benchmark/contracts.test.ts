import { describe, expect, it } from 'vitest';

import { benchmarkReportSchema, benchmarkSuiteSchema } from '../../../src/benchmark/contracts.js';

describe('benchmark contracts', () => {
  it('rejects invalid suite scopes and unknown categories', () => {
    expect(() =>
      benchmarkSuiteSchema.parse({
        schemaVersion: '1.0',
        suiteId: 'suite',
        version: '0.1.0',
        label: 'Suite',
        description: 'desc',
        status: 'draft',
        modes: ['baseline', 'pipeline'],
        categories: [
          {
            id: 'bug_fix',
            taskType: 'bug_fix',
            primaryMetric: 'turnsToResolution',
            target: {
              operator: 'lte',
              value: 5,
              unit: 'turns'
            }
          }
        ],
        cases: [
          {
            id: 'case-1',
            category: 'missing-category',
            taskType: 'bug_fix',
            scope: {
              level: 'project'
            },
            title: 'Case',
            prompt: 'Prompt',
            expectedEvidence: {
              files: ['src/runtime.ts'],
              concepts: ['scope']
            }
          }
        ]
      })
    ).toThrow();
  });

  it('accepts minimal valid report payloads with at least one metric', () => {
    const parsed = benchmarkReportSchema.parse({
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
      cases: [
        {
          caseId: 'case-1',
          taskType: 'bug_fix',
          category: 'bug_fix',
          results: {
            baseline: {
              status: 'completed',
              metrics: {
                tokensSent: 100
              },
              notes: [],
              traceIds: []
            },
            pipeline: {
              status: 'completed',
              metrics: {
                tokensSent: 50
              },
              notes: [],
              traceIds: ['trace-1']
            }
          },
          assessment: {
            winner: 'pipeline',
            targetMet: true,
            summary: 'Good'
          }
        }
      ],
      aggregates: {
        overall: {
          casesCompleted: 1,
          pipelineWins: 1,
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
    });

    expect(parsed.reportId).toBe('report-1');
  });
});
