export { parseFlagdrillConfig, getConfiguredFeatureKeys, FlagdrillConfigSchema } from './config.js';
export type { FlagdrillConfig, Probe } from './config.js';

export { executeProbe, executeAllProbes, matchesPattern } from './probe.js';
export type { MultiProbeResult, ProbeMatches, ProbeResult } from './probe.js';

export { calculatePercentile, computeScorecard, determineExitCode } from './scoring.js';
export type { Scorecard } from './scoring.js';

export { runDrill } from './runner.js';
export type { RunDrillOptions } from './runner.js';

export { redactSecrets, redactSecretString } from './redact.js';

export type {
  Drill,
  DrillContext,
  DrillEvidence,
  DrillMeasurements,
  DrillResult,
  DrillStatus,
  FaultVerification,
} from './types.js';
