import type { DrillResult, Scorecard } from '@flagdrill/core';

/**
 * Serializable run artifact produced by `flagdrill run`
 * and consumed by `flagdrill report`.
 * Must NEVER contain API keys, tokens, or credentials.
 */
export interface FlagdrillRunReport {
  generatedAt: string;
  targetBaseUrl: string;
  featureKey: string;
  scorecard: Scorecard;
  results: DrillResult[];
}
