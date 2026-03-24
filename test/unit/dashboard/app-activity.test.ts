import { describe, expect, it } from 'vitest';

import { buildWeightDriftMarkupForTest } from '../../../src/dashboard/public/app-activity.js';

describe('activity tab weight markup', () => {
  it('shows a useful empty state when there is no drift yet', () => {
    const markup = buildWeightDriftMarkupForTest({
      profiles: {
        bug_fix: {
          semanticSimilarity: 0.3,
          decayScore: 0.1,
          sessionRecency: 0.3,
          graphRank: 0.2,
          decisionValue: 0.1
        }
      },
      driftFromDefaults: {
        bug_fix: {
          semanticSimilarity: 0,
          decayScore: 0,
          sessionRecency: 0,
          graphRank: 0,
          decisionValue: 0
        }
      }
    });

    expect(markup).toContain('No drift yet');
    expect(markup).toContain('default scorer profiles');
  });
});
