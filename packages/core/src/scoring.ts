import type { DrillResult } from './types.js';

export interface Scorecard {
  total: number;
  passed: number;
  failed: number;
  errored: number;
  skipped: number;
  scorePercent: number; // passed / executed (skipped excluded)
  coveragePercent: number; // executed / total * 100
}

/**
 * Computes p-th percentile from an array of numbers.
 * e.g. calculatePercentile(latencies, 95)
 */
export function calculatePercentile(values: number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((percentile / 100) * sorted.length) - 1;
  const clampedIndex = Math.max(0, Math.min(index, sorted.length - 1));
  const val = sorted[clampedIndex];
  return val !== undefined ? val : 0;
}

/**
 * Computes summary scorecard from a collection of drill results.
 */
export function computeScorecard(results: DrillResult[]): Scorecard {
  let passed = 0;
  let failed = 0;
  let errored = 0;
  let skipped = 0;

  for (const r of results) {
    switch (r.status) {
      case 'PASS':
        passed++;
        break;
      case 'FAIL':
        failed++;
        break;
      case 'ERROR':
        errored++;
        break;
      case 'SKIPPED':
        skipped++;
        break;
    }
  }

  const executed = passed + failed + errored;
  const scorePercent = executed > 0 ? Math.round((passed / executed) * 100) : 0;
  const coveragePercent = results.length > 0 ? Math.round((executed / results.length) * 100) : 0;

  return {
    total: results.length,
    passed,
    failed,
    errored,
    skipped,
    scorePercent,
    coveragePercent,
  };
}

/**
 * Exit codes contract:
 * - 0: all executed drills passed (skipped ignored)
 * - 1: at least one FAIL (and no ERROR)
 * - 2: at least one ERROR (FlagDrill or infrastructure broke)
 */
export function determineExitCode(scorecard: Scorecard): 0 | 1 | 2 {
  if (scorecard.errored > 0) return 2;
  if (scorecard.failed > 0) return 1;
  return 0;
}
