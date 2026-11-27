import type { Probe } from './config.js';

export interface ProbeResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  body: unknown;
  error?: string;
  matchedExpectation: 'featureOn' | 'featureOff' | 'safeFallback' | 'none';
}

/**
 * Checks if targetObj contains all key-values present in pattern.
 */
function matchesPattern(target: unknown, pattern?: Record<string, unknown>): boolean {
  if (!pattern) return false;
  if (typeof target !== 'object' || target === null) return false;

  const rec = target as Record<string, unknown>;
  for (const [key, expectedVal] of Object.entries(pattern)) {
    if (JSON.stringify(rec[key]) !== JSON.stringify(expectedVal)) {
      return false;
    }
  }
  return true;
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
        'Accept': 'application/json',
        ...(probe.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(probe.body ? { body: JSON.stringify(probe.body) } : {}),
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

    let matched: ProbeResult['matchedExpectation'] = 'none';
    if (matchesPattern(body, probe.featureOn)) {
      matched = 'featureOn';
    } else if (matchesPattern(body, probe.featureOff)) {
      matched = 'featureOff';
    } else if (matchesPattern(body, probe.safeFallback)) {
      matched = 'safeFallback';
    }

    const statusOk = res.status === probe.expectedStatus;
    const ok = statusOk && (matched !== 'none' || (!probe.featureOn && !probe.featureOff && !probe.safeFallback));

    return {
      ok,
      status: res.status,
      latencyMs,
      body,
      matchedExpectation: matched,
      ...(!statusOk ? { error: `HTTP status ${res.status} !== expected ${probe.expectedStatus}` } : {}),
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
    };
  } finally {
    clearTimeout(timer);
  }
}
