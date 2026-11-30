/**
 * Core drill interface and result types.
 * Every drill in packages/drills/ implements the Drill interface.
 */

// ─── result types ───────────────────────────────────────────────────────────

export type DrillStatus = 'PASS' | 'FAIL' | 'ERROR' | 'SKIPPED';

export interface DrillMeasurements {
  /** Wall-clock ms from start of inject() to end of observe(). */
  durationMs: number;
  /** Total number of probe requests sent during observe(). */
  probeCount: number;
  /** Number of probes that returned a non-expected status or threw. */
  errorCount: number;
  /** p95 of probe response times in ms. Only set by slow-api drill. */
  p95LatencyMs?: number;
  /** Seconds from flag change to app reflecting it. Only set by kill-switch. */
  timeToKillSeconds?: number;
}

/** A timestamped observation appended to the drill timeline. */
export interface DrillEvidence {
  /** ISO-8601 timestamp. */
  timestamp: string;
  /** Human-readable event label. */
  event: string;
  /** Optional structured data attached to this event. */
  data?: unknown;
}

/** Result of independent fault verification before observation begins. */
export interface FaultVerification {
  verified: boolean;
  checkedAt: string;
  evidence: string;
}

export interface DrillResult {
  id: string;
  status: DrillStatus;
  measurements: DrillMeasurements;
  /** Ordered timeline of observations collected during the drill. */
  evidence: DrillEvidence[];
  /**
   * Short code-level suggestion for fixing the failure.
   * Rendered in the HTML report as a "What to fix" card.
   */
  remediationHint: string;
}

// ─── drill interface ─────────────────────────────────────────────────────────

export interface DrillContext {
  /** Admin API client (direct to Flagsmith, bypasses Toxiproxy). */
  flagsmithApiUrl: string;
  flagsmithToken: string;
  /** Environment key (client-side). */
  envApiKey: string;
  /** Numeric Flagsmith environment ID (used for Feature Versioning v2 fallback). */
  environmentId?: number;
  projectId: number;
  featureKey: string;
  /** Numeric Flagsmith feature ID (used for Feature Versioning v2 fallback). */
  featureId?: number;
  /** Feature state ID for the flag under test. */
  featureStateId: number;
  /** Toxiproxy control URL. */
  toxiproxyUrl: string;
  proxyName: string;
  /** Target app base URL. */
  targetBaseUrl: string;
  /** All probes from config (passed through for the drill to use). */
  probes: import('./config.js').Probe[];
  /** Thresholds from config. */
  thresholds: {
    maxP95LatencyMs: number;
    maxTimeToKillSeconds: number;
    observeWindowSeconds?: number;
  };
  /** Shell command to restart the app (for outage-startup). */
  restartCommand?: string | undefined;
  allowDestructive: boolean;
}

/**
 * Every drill implements this interface.
 *
 * Lifecycle (always in this order):
 *   setup()   → inject()   → observe()   → restore()
 *
 * Rules:
 * - setup() must run a healthy baseline probe. If it fails, return ERROR.
 * - restore() MUST run even if inject() or observe() throws.
 * - After restore(), the runner re-runs the baseline. If it still fails → ERROR.
 * - Drills run sequentially, never in parallel.
 */
export interface Drill {
  readonly id: string;
  readonly description: string;
  /** Optional pre-flight check. Return a reason string to mark SKIPPED without mutating anything. */
  shouldSkip?(ctx: DrillContext): Promise<string | null> | string | null;
  setup(ctx: DrillContext): Promise<void>;
  inject(ctx: DrillContext): Promise<void>;
  /** Optional independent fault verification step before observation starts. */
  verifyFault?(ctx: DrillContext): Promise<FaultVerification>;
  observe(ctx: DrillContext): Promise<DrillResult>;
  restore(ctx: DrillContext): Promise<void>;
}
