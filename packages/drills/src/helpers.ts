import { executeAllProbes, type DrillContext, type DrillEvidence, type Probe, type ProbeResult } from '@flagdrill/core';

export interface EvaluatedTick {
  probeCount: number;
  errorCount: number;
  latencies: number[];
  results: Array<{ probe: Probe; result: ProbeResult }>;
}

/**
 * Evaluates all configured probes against `ctx.targetBaseUrl` and checks each
 * probe against a caller-supplied predicate.
 */
export async function evaluateAllProbes(
  ctx: DrillContext,
  timeoutMs: number,
  isOk: (probe: Probe, res: ProbeResult) => boolean,
): Promise<EvaluatedTick> {
  const multi = await executeAllProbes(ctx.targetBaseUrl, ctx.probes, timeoutMs);
  let errorCount = 0;
  const latencies: number[] = [];

  for (const item of multi.results) {
    latencies.push(item.result.latencyMs);
    if (!isOk(item.probe, item.result)) {
      errorCount++;
    }
  }

  return {
    probeCount: multi.results.length,
    errorCount,
    latencies,
    results: multi.results,
  };
}

/**
 * Polls all configured probes over `thresholds.observeWindowSeconds` (default 7s)
 * and checks that zero server/status errors occur and the final tick serves safe fallback.
 */
export async function observeFallbackWindow(
  ctx: DrillContext,
  label: string,
  evidence: DrillEvidence[],
): Promise<{ probeCount: number; errorCount: number; passedVariant: boolean }> {
  if (ctx.probes.length === 0) {
    throw new Error(`No probe configured for ${ctx.featureKey} observation`);
  }

  const windowMs = (ctx.thresholds.observeWindowSeconds ?? 7) * 1000;
  const intervalMs = 500;
  const start = performance.now();
  let totalProbeCount = 0;
  let totalErrorCount = 0;
  let lastAllMatchedFallback = false;

  while (performance.now() - start < windowMs) {
    const tick = await evaluateAllProbes(ctx, 4000, (probe, res) => {
      return res.status !== 0 && res.status < 500 && res.status === probe.expectedStatus;
    });

    totalProbeCount += tick.probeCount;
    totalErrorCount += tick.errorCount;

    lastAllMatchedFallback = tick.results.every(({ probe, result }) => {
      const serverErr = result.status === 0 || result.status >= 500 || result.status !== probe.expectedStatus;
      return probe.safeFallback ? result.matches.safeFallback : result.matches.featureOff || !serverErr;
    });

    const first = tick.results[0];
    evidence.push({
      timestamp: new Date().toISOString(),
      event: tick.errorCount > 0 ? `${label}_tick_error` : `${label}_tick_ok`,
      data: {
        phase: label,
        probesChecked: tick.probeCount,
        errorsInTick: tick.errorCount,
        status: first?.result.status,
        latencyMs: first?.result.latencyMs,
        matched: first?.result.matchedExpectation,
        allMatchedFallback: lastAllMatchedFallback,
        body: first?.result.body,
        error: first?.result.error,
      },
    });

    await new Promise((r) => setTimeout(r, intervalMs));
  }

  const passedVariant = totalErrorCount === 0 && lastAllMatchedFallback;
  return { probeCount: totalProbeCount, errorCount: totalErrorCount, passedVariant };
}

/**
 * Polls until all configured probes reflect the restored `featureOn` state (or `ok`),
 * up to `maxWaitMs`.
 */
export async function waitForRecovery(ctx: DrillContext, maxWaitMs = 8000): Promise<void> {
  if (ctx.probes.length === 0) return;
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const multi = await executeAllProbes(ctx.targetBaseUrl, ctx.probes, 3000);
    const recovered = multi.results.every(
      ({ probe, result }) => result.matches.featureOn || (!probe.featureOn && result.ok),
    );
    if (recovered) {
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}
