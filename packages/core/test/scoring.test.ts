import { describe, it, expect } from 'vitest';
import { calculatePercentile, computeScorecard, determineExitCode } from '../src/scoring.js';
import type { DrillResult } from '../src/types.js';

describe('calculatePercentile', () => {
  it('handles empty array', () => {
    expect(calculatePercentile([], 95)).toBe(0);
  });

  it('calculates p95 correctly on sorted and unsorted numbers', () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const p95 = calculatePercentile(values, 95);
    expect(p95).toBe(100);

    const unsorted = [100, 20, 80, 40, 50, 10, 70, 30, 90, 60];
    expect(calculatePercentile(unsorted, 95)).toBe(100);
    expect(calculatePercentile(unsorted, 50)).toBe(50);
  });
});

describe('computeScorecard', () => {
  it('calculates percentage excluding skipped drills', () => {
    const results: DrillResult[] = [
      {
        id: 'd1',
        status: 'PASS',
        measurements: { durationMs: 100, probeCount: 5, errorCount: 0 },
        evidence: [],
        remediationHint: '',
      },
      {
        id: 'd2',
        status: 'FAIL',
        measurements: { durationMs: 100, probeCount: 5, errorCount: 2 },
        evidence: [],
        remediationHint: '',
      },
      {
        id: 'd3',
        status: 'SKIPPED',
        measurements: { durationMs: 0, probeCount: 0, errorCount: 0 },
        evidence: [],
        remediationHint: '',
      },
    ];

    const card = computeScorecard(results);
    expect(card.total).toBe(3);
    expect(card.passed).toBe(1);
    expect(card.failed).toBe(1);
    expect(card.skipped).toBe(1);
    // 1 passed out of 2 executed = 50%
    expect(card.scorePercent).toBe(50);
    // 2 executed out of 3 total = 67% coverage
    expect(card.coveragePercent).toBe(67);
  });
});

describe('determineExitCode', () => {
  it('returns 0 when all executed drills pass (even with skipped drills)', () => {
    expect(
      determineExitCode({ total: 2, passed: 1, failed: 0, errored: 0, skipped: 1, scorePercent: 100, coveragePercent: 50 }),
    ).toBe(0);
  });

  it('returns 1 when at least one drill fails and none error', () => {
    expect(
      determineExitCode({ total: 3, passed: 2, failed: 1, errored: 0, skipped: 0, scorePercent: 67, coveragePercent: 100 }),
    ).toBe(1);
  });

  it('returns 2 when at least one drill errors, even if another also failed', () => {
    expect(
      determineExitCode({ total: 3, passed: 1, failed: 1, errored: 1, skipped: 0, scorePercent: 33, coveragePercent: 100 }),
    ).toBe(2);
  });
});
