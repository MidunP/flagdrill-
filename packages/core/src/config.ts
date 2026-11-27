import { z } from 'zod';

// ─── individual Zod schemas ─────────────────────────────────────────────────

const HttpMethod = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * A single HTTP probe definition.
 * FlagDrill sends this request to the target app and checks the result.
 */
const ProbeSchema = z.object({
  method: HttpMethod.default('GET'),
  /** e.g. "/api/checkout/status" */
  path: z.string().startsWith('/'),
  /** Optional request body (for POST/PUT/PATCH probes). */
  body: z.unknown().optional(),
  expectedStatus: z.number().int().min(100).max(599).default(200),
  /**
   * Fields expected in the JSON response when the feature flag is ON.
   * FlagDrill checks that the response body contains these key-value pairs.
   */
  featureOn: z.record(z.unknown()).optional(),
  /**
   * Fields expected when the feature is OFF or when the flag delivery fails
   * and the app correctly uses a local default.
   */
  featureOff: z.record(z.unknown()).optional(),
  /**
   * What a "safe" response looks like — the minimum acceptable behaviour
   * during an outage or slow API. Used by outage-runtime and outage-startup.
   */
  safeFallback: z.record(z.unknown()).optional(),
});

export type Probe = z.infer<typeof ProbeSchema>;

/** Root Zod schema for flagdrill.config.yml. */
export const FlagdrillConfigSchema = z.object({
  /** The app under test. */
  target: z.object({
    /** Base URL of the app — no trailing slash. e.g. http://localhost:3001 */
    baseUrl: z.string().url(),
    /**
     * Shell command to restart the app.
     * Required only for the outage-startup drill.
     * e.g. "docker compose restart checkout-naive"
     */
    restartCommand: z.string().optional(),
  }),

  flagsmith: z.object({
    /** Direct URL to Flagsmith API — bypasses Toxiproxy. */
    apiUrl: z.string().url().default('http://localhost:8000'),
    /** Numeric project ID returned by `flagdrill seed`. */
    projectId: z.number().int().positive(),
    /** Client-side environment key (returned by seed). Used for reference. */
    environmentKey: z.string().min(1),
    /** Feature flag name under test. */
    featureKey: z.string().min(1),
    /**
     * Remote config key (may be same as featureKey or different
     * if the app reads config from a separate flag).
     */
    remoteConfigKey: z.string().min(1).optional(),
  }),

  toxiproxy: z.object({
    url: z.string().url().default('http://localhost:8474'),
    /** Name of the proxy created by `flagdrill seed`. */
    proxyName: z.string().min(1).default('flagsmith'),
  }),

  /** One or more probes to send on each observation tick. */
  probes: z.array(ProbeSchema).min(1),

  thresholds: z.object({
    /** slow-api drill: PASS only if p95 probe latency is under this value. */
    maxP95LatencyMs: z.number().positive().default(2000),
    /** kill-switch drill: PASS only if the app reflects the flag change within this window. */
    maxTimeToKillSeconds: z.number().positive().default(30),
  }),

  /**
   * When false (default), the flag-missing drill is SKIPPED because
   * deleting a feature affects all environments in the project.
   * Set to true only when targeting a dedicated drill project.
   */
  allowDestructive: z.boolean().default(false),
});

export type FlagdrillConfig = z.infer<typeof FlagdrillConfigSchema>;

/**
 * Parses and validates a plain JS object (from YAML.load) against the schema.
 * Throws a ZodError with field-level messages if validation fails.
 */
export function parseFlagdrillConfig(raw: unknown): FlagdrillConfig {
  return FlagdrillConfigSchema.parse(raw);
}
