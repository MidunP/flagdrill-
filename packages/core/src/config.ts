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
  /** Optional custom HTTP headers (e.g. Authorization, x-user-id). */
  headers: z.record(z.string()).optional(),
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

  flagsmith: z
    .object({
      /** Direct URL to Flagsmith API — bypasses Toxiproxy. */
      apiUrl: z.string().url().default('http://localhost:8000'),
      /** Numeric project ID returned by `flagdrill seed`. */
      projectId: z.number().int().positive(),
      /** Client-side environment key (returned by seed). Used for reference. */
      environmentKey: z.string().min(1),
      /** Primary feature flag name under test. */
      featureKey: z.string().min(1).optional(),
      /** Optional list of additional feature flags to sweep in matrix mode. */
      featureKeys: z.array(z.string().min(1)).min(1).optional(),
      /**
       * Remote config key (may be same as featureKey or different
       * if the app reads config from a separate flag).
       */
      remoteConfigKey: z.string().min(1).optional(),
    })
    .refine(
      (fs) => Boolean(fs.featureKey) || (fs.featureKeys !== undefined && fs.featureKeys.length > 0),
      { message: 'flagsmith.featureKey or flagsmith.featureKeys must be provided' },
    ),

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
    /** bad-config / flag-missing: observation window in seconds per check. */
    observeWindowSeconds: z.number().positive().default(7),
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
 * Recursively expands `${VAR_NAME}` placeholders in string config fields
 * using `env` (defaults to `process.env`).
 */
export function interpolateConfigEnv(
  raw: unknown,
  env: NodeJS.ProcessEnv = process.env,
): unknown {
  if (typeof raw === 'string') {
    return raw.replace(/\$\{([A-Z0-9_]+)\}/gi, (_match, name: string) => {
      const val = env[name];
      if (val === undefined || val === '') {
        throw new Error(`Missing required environment variable "\${${name}}" referenced in config`);
      }
      return val;
    });
  }
  if (Array.isArray(raw)) {
    return raw.map((item) => interpolateConfigEnv(item, env));
  }
  if (typeof raw === 'object' && raw !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = interpolateConfigEnv(v, env);
    }
    return out;
  }
  return raw;
}

/**
 * Parses and validates a plain JS object (from YAML.load) against the schema.
 * Expands `${ENV_VAR}` placeholders first.
 * Throws a ZodError with field-level messages if validation fails.
 */
export function parseFlagdrillConfig(
  raw: unknown,
  env: NodeJS.ProcessEnv = process.env,
): FlagdrillConfig {
  return FlagdrillConfigSchema.parse(interpolateConfigEnv(raw, env));
}

/**
 * Returns the deduplicated list of configured feature keys (preserving order).
 */
export function getConfiguredFeatureKeys(flagsmith: FlagdrillConfig['flagsmith']): string[] {
  const keys: string[] = [];
  if (flagsmith.featureKey) keys.push(flagsmith.featureKey);
  if (flagsmith.featureKeys) keys.push(...flagsmith.featureKeys);
  return [...new Set(keys)];
}
