import type { Probe } from './config.js';

export interface ProbeMatches {
  featureOn: boolean;
  featureOff: boolean;
  safeFallback: boolean;
}

export interface ProbeResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  body: unknown;
  error?: string;
  matchedExpectation: 'featureOn' | 'featureOff' | 'safeFallback' | 'none';
  matches: ProbeMatches;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Recursively checks if `target` contains every key/value in `pattern`
 * regardless of property insertion order or extra fields.
 */
function deepSubsetMatch(target: unknown, pattern: unknown): boolean {
  if (isPlainObject(pattern)) {
    if (!isPlainObject(target)) return false;
    for (const [key, expectedVal] of Object.entries(pattern)) {
      if (!(key in target)) return false;
      if (!deepSubsetMatch(target[key], expectedVal)) return false;
    }
    return true;
  }

  if (Array.isArray(pattern)) {
    if (!Array.isArray(target) || target.length !== pattern.length) return false;
    return pattern.every((item, idx) => deepSubsetMatch(target[idx], item));
  }

  return target === pattern;
}

/**
 * Checks if targetObj contains all key-values present in pattern.
 */
export function matchesPattern(
  target: unknown,
  pattern?: Record<string, unknown>,
): boolean {
  if (!pattern) return false;
  return deepSubsetMatch(target, pattern);
}

export interface MultiProbeResult {
  allOk: boolean;
  anyServerError: boolean;
  maxLatencyMs: number;
  results: Array<{ probe: Probe; result: ProbeResult }>;
}

/**
 * Executes a single HTTP probe against the target app.
 */
export async function executeProbe(
  baseUrl: string,
  probe: Probe,
  timeoutMs = 10000,
): Promise<ProbeResult> {
  const url = `${baseUrl.replace(/\/$/, '')}${probe.path}`;
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: probe.method,
      headers: {
        Accept: 'application/json',
        ...(probe.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(probe.headers ?? {}),
      },
      ...(probe.body !== undefined ? { body: JSON.stringify(probe.body) } : {}),
      signal: controller.signal,
    } as RequestInit);

    const latencyMs = Math.round(performance.now() - start);
    let body: unknown = null;
    const text = await res.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }

    const matches: ProbeMatches = {
      featureOn: matchesPattern(body, probe.featureOn),
      featureOff: matchesPattern(body, probe.featureOff),
      safeFallback: matchesPattern(body, probe.safeFallback),
    };

    let matched: ProbeResult['matchedExpectation'] = 'none';
    if (matches.safeFallback) {
      matched = 'safeFallback';
    } else if (matches.featureOn) {
      matched = 'featureOn';
    } else if (matches.featureOff) {
      matched = 'featureOff';
    }

    const hasExpectations = Boolean(
      probe.featureOn || probe.featureOff || probe.safeFallback,
    );
    const statusOk = res.status === probe.expectedStatus;
    const ok = statusOk && (matched !== 'none' || !hasExpectations);

    return {
      ok,
      status: res.status,
      latencyMs,
      body,
      matchedExpectation: matched,
      matches,
      ...(!statusOk
        ? { error: `HTTP status ${res.status} !== expected ${probe.expectedStatus}` }
        : {}),
    };
  } catch (err: unknown) {
    const latencyMs = Math.round(performance.now() - start);
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 0,
      latencyMs,
      body: null,
      error: message,
      matchedExpectation: 'none',
      matches: { featureOn: false, featureOff: false, safeFallback: false },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes all configured probes sequentially and summarizes aggregate health.
 */
export async function executeAllProbes(
  baseUrl: string,
  probes: Probe[],
  timeoutMs = 10000,
): Promise<MultiProbeResult> {
  const results: Array<{ probe: Probe; result: ProbeResult }> = [];
  let allOk = true;
  let anyServerError = false;
  let maxLatencyMs = 0;

  for (const probe of probes) {
    const result = await executeProbe(baseUrl, probe, timeoutMs);
    results.push({ probe, result });
    if (!result.ok) allOk = false;
    if (result.status === 0 || result.status >= 500 || result.status !== probe.expectedStatus) {
      anyServerError = true;
    }
    if (result.latencyMs > maxLatencyMs) {
      maxLatencyMs = result.latencyMs;
    }
  }

  return { allOk, anyServerError, maxLatencyMs, results };
}
